"use strict";

// Telegram-style messaging: reactions, forwarding, pins, typing, voice messages and mentions.
const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "👎", "😡", "🤔", "👏"];
const MAX_VOICE_SECONDS = 600;

function clock(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/* Reactions */

function reactionChips(thread, item) {
  if (!item.reactions?.length) return null;
  const row = node("div", "reactions");
  for (const reaction of item.reactions) {
    const chip = button("", "reaction-chip", () => react(thread, item, reaction.emoji, !reaction.mine));
    chip.replaceChildren(node("span", "", reaction.emoji), node("span", "", String(reaction.count)));
    chip.setAttribute("aria-pressed", String(reaction.mine));
    chip.setAttribute("aria-label", `${reaction.emoji} ${reaction.count}${reaction.mine ? ", remove your reaction" : ""}`);
    row.append(chip);
  }
  return row;
}

async function react(thread, item, emoji, on) {
  try {
    await api(`/rooms/${thread.room.id}/messages/${item.id}/react`, "POST", { emoji, on });
    await sync(thread);
  } catch (error) { toast(error.message); }
}

let picker = null;

function closePicker() {
  picker?.remove();
  picker = null;
}

function openReactionPicker(thread, item, anchor) {
  closePicker();
  picker = node("div", "reaction-picker");
  picker.setAttribute("role", "menu");
  for (const emoji of REACTIONS) {
    const mine = item.reactions.some(reaction => reaction.emoji === emoji && reaction.mine);
    const choice = button(emoji, "emoji-button", () => { closePicker(); react(thread, item, emoji, !mine); });
    choice.setAttribute("aria-label", `${mine ? "Remove" : "React with"} ${emoji}`);
    picker.append(choice);
  }
  document.body.append(picker);
  const box = anchor.getBoundingClientRect();
  const width = picker.offsetWidth;
  const height = picker.offsetHeight;
  picker.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, box.right - width))}px`;
  picker.style.top = `${box.top - height - 6 < 8 ? box.bottom + 6 : box.top - height - 6}px`;
  picker.firstChild.focus();
}

/* Forwarding */

function forwardMessage(thread, item) {
  // Encrypted conversations never take part in forwarding: the server would copy ciphertext or expose plain text.
  const rows = home.rooms.filter(room => !room.voice && !e2eEncrypted(room)).map(room => {
    const where = home.spaces.find(space => space.id === room.space_id)?.name || "Direct message";
    const row = button(room.name, "forward-row", async () => {
      try {
        await api(`/rooms/${room.id}/forward`, "POST", {
          from_room: thread.room.id, message_id: item.id, nonce: crypto.randomUUID().replaceAll("-", ""),
        });
        $("dialog").close();
        toast(`Forwarded to ${room.name}`);
        if (current?.room.id === room.id) sync(current);
        refreshHome().catch(() => {});
      } catch (error) { toast(error.message); }
    });
    row.replaceChildren(icon(room.space_id ? "hash" : "chat"), node("span", "nav-label", room.name), node("span", "forward-where", where));
    return row;
  });
  const list = node("div", "forward-list");
  list.append(...rows);
  dialog("Forward message", [rows.length ? list : node("p", "", "No conversations to forward to.")]);
}

/* Pins */

async function pinMessage(thread, item) {
  try {
    await api(`/rooms/${thread.room.id}/messages/${item.id}/pin`, "POST", { pinned: !item.pinned });
    await sync(thread);
  } catch (error) { toast(error.message); }
}

async function loadPins(thread) {
  try {
    const pins = await api(`/rooms/${thread.room.id}/pins`, "GET", undefined, thread.controller.signal);
    if (current !== thread) return;
    thread.pins = pins;
    thread.pinIndex = 0;
    renderPinBar(thread);
  } catch { /* The next full reload retries. */ }
}

function applyPins(thread, messages) {
  const pins = thread.pins || [];
  for (const message of messages) {
    const at = pins.findIndex(pin => pin.id === message.id);
    if (message.pinned && message.content !== null) {
      if (at >= 0) pins[at] = message;
      else pins.unshift(message);
    } else if (at >= 0) pins.splice(at, 1);
  }
  thread.pins = pins;
  renderPinBar(thread);
}

function renderPinBar(thread) {
  if (current !== thread) return;
  const pins = thread.pins || [];
  thread.pinIndex = Math.min(thread.pinIndex || 0, Math.max(0, pins.length - 1));
  $("pin-bar").hidden = !pins.length || thread.room.voice;
  if (!pins.length) return;
  const pin = pins[thread.pinIndex];
  $("pin-title").textContent = pins.length > 1 ? `Pinned message ${thread.pinIndex + 1} of ${pins.length}` : "Pinned message";
  $("pin-preview").textContent = (pin.content || pin.file?.name || "").slice(0, 160);
}

function jumpToPin() {
  const thread = current;
  if (!thread?.pins?.length) return;
  jumpTo(thread.pins[thread.pinIndex].id);
  thread.pinIndex = (thread.pinIndex + 1) % thread.pins.length;
  renderPinBar(thread);
}

/* Typing */

function noteTyping(thread) {
  if (!thread || thread.context?.type === "edit" || !$("compose-text").value.trim()) return;
  if (Date.now() - (thread.typingSent || 0) < 3000) return;
  thread.typingSent = Date.now();
  api(`/rooms/${thread.room.id}/typing`, "POST", {}).catch(() => {});
}

async function refreshTyping(thread) {
  try {
    const names = await api(`/rooms/${thread.room.id}/typing`, "GET", undefined, thread.controller.signal);
    if (current !== thread) return;
    thread.typingNames = names;
    $("typing-note").textContent = !names.length ? "" : names.length === 1 ? `${names[0]} is typing…`
      : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : "Several people are typing…";
    clearTimeout(thread.typingTimer);
    if (names.length) thread.typingTimer = setTimeout(() => refreshTyping(thread), 5200);
  } catch { /* Typing is best effort. */ }
}

function clearTyping(thread) {
  clearTimeout(thread.typingTimer);
  $("typing-note").textContent = "";
}

/* Voice messages */

let recorder = null;

function paintRecording() {
  $("recording").hidden = !recorder;
  document.querySelector(".composer-entry").hidden = Boolean(recorder);
  $("recording-time").textContent = recorder ? clock((Date.now() - recorder.started) / 1000) : "0:00";
}

async function startRecording() {
  const thread = current;
  if (!thread || recorder || thread.context?.type === "edit") return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    toast("Cyrus needs microphone access to record a voice message.");
    return;
  }
  if (current !== thread || recorder) { stream.getTracks().forEach(track => track.stop()); return; }
  const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(item => MediaRecorder.isTypeSupported(item));
  const media = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const state = { media, stream, chunks: [], thread, started: Date.now(), send: false };
  recorder = state;
  media.ondataavailable = event => { if (event.data.size) state.chunks.push(event.data); };
  media.onstop = () => {
    clearInterval(state.timer);
    stream.getTracks().forEach(track => track.stop());
    if (recorder === state) recorder = null;
    paintRecording();
    if (state.send) queueVoice(state);
  };
  state.timer = setInterval(() => {
    paintRecording();
    if (Date.now() - state.started >= MAX_VOICE_SECONDS * 1000) stopRecording(true);
  }, 250);
  media.start();
  paintRecording();
}

function stopRecording(send) {
  if (!recorder) return;
  recorder.send = send;
  if (recorder.media.state !== "inactive") recorder.media.stop();
}

async function queueVoice(state) {
  const seconds = Math.min(MAX_VOICE_SECONDS, Math.round((Date.now() - state.started) / 1000));
  if (seconds < 1) { toast("Record a little longer to send a voice message."); return; }
  const mime = (state.media.mimeType || "audio/webm").split(";")[0];
  const extension = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
  const file = new File(state.chunks, `Voice message.${extension}`, { type: mime });
  if (file.size > MAX_ATTACHMENT) { toast("This recording is too large to send."); return; }
  try {
    await enqueueMessage(state.thread.room.id, home.user.id, "", null, file, seconds);
    wakeOutbox();
    if (current === state.thread) { renderTimeline(current); scrollBottom(); }
  } catch { toast("Cyrus could not save this voice message on this device."); }
}

const voiceState = { key: null, audio: null, paint: null, url: null };

// Recorded WebM has no duration or seek index, so load it whole and let the browser scan it once.
async function loadVoice(key, src) {
  const response = await fetch(src);
  if (!response.ok) throw new Error("Cyrus could not play this voice message.");
  const url = URL.createObjectURL(await response.blob());
  const audio = new Audio(url);
  await new Promise((resolve, reject) => {
    audio.addEventListener("loadedmetadata", resolve, { once: true });
    audio.addEventListener("error", () => reject(new Error("Cyrus could not play this voice message.")), { once: true });
  });
  if (audio.duration === Infinity) {
    await new Promise(resolve => { audio.addEventListener("timeupdate", resolve, { once: true }); audio.currentTime = 1e101; });
    audio.currentTime = 0;
  }
  for (const name of ["timeupdate", "play", "pause", "seeked"]) audio.addEventListener(name, () => voiceState.paint?.());
  audio.addEventListener("ended", () => { audio.currentTime = 0; });
  voiceState.audio?.pause();
  voiceState.paint?.();
  if (voiceState.url) URL.revokeObjectURL(voiceState.url);
  Object.assign(voiceState, { key, audio, url });
  return audio;
}

function voicePlayer(room, item) {
  const key = `${room}:${item.id}`;
  const total = item.file.voice_seconds;
  const play = button("Play voice message", "voice-play", toggle, "play");
  const fill = node("div", "voice-fill");
  const track = node("div", "voice-track");
  const label = node("span", "voice-time", clock(total));
  track.append(fill);
  track.tabIndex = 0;
  track.setAttribute("role", "slider");
  track.setAttribute("aria-label", "Voice message position");
  track.setAttribute("aria-valuemin", "0");
  track.setAttribute("aria-valuemax", String(total));
  function paint() {
    const audio = voiceState.key === key ? voiceState.audio : null;
    const time = audio?.currentTime || 0;
    const running = Boolean(audio && !audio.paused);
    fill.style.width = `${Math.min(100, 100 * time / total)}%`;
    track.setAttribute("aria-valuenow", String(Math.round(time)));
    label.textContent = clock(time > 0 ? total - time : total);
    play.replaceChildren(icon(running ? "pause" : "play"));
    play.setAttribute("aria-label", running ? "Pause voice message" : "Play voice message");
    play.title = play.getAttribute("aria-label");
  }
  async function current() {
    voiceState.paint = paint;
    if (voiceState.key !== key) {
      try { await loadVoice(key, `/api/rooms/${room}/messages/${item.id}/file?preview=true`); }
      catch (error) { toast(error.message); return null; }
    }
    voiceState.paint = paint;
    return voiceState.audio;
  }
  async function toggle() {
    const audio = await current();
    if (!audio) return;
    if (audio.paused) audio.play().catch(() => toast("Cyrus could not play this voice message."));
    else audio.pause();
  }
  async function seek(seconds) {
    const audio = await current();
    if (audio) audio.currentTime = Math.max(0, Math.min(total, seconds));
  }
  track.addEventListener("click", event => {
    const box = track.getBoundingClientRect();
    seek(total * (event.clientX - box.left) / box.width);
  });
  track.addEventListener("keydown", event => {
    const step = { ArrowRight: 5, ArrowLeft: -5 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    seek((voiceState.key === key ? voiceState.audio.currentTime : 0) + step);
  });
  if (voiceState.key === key) voiceState.paint = paint;
  paint();
  const wrap = node("div", "voice-player");
  wrap.append(play, track, label);
  return wrap;
}

/* Mentions */

let mentionState = null;

async function mentionCandidates(thread) {
  if (!thread.room.space_id) return [];
  thread.members ??= api(`/spaces/${thread.room.space_id}/members`, "GET", undefined, thread.controller.signal)
    .then(list => list.map(entry => entry.user))
    .catch(() => { thread.members = null; return []; });
  return thread.members;
}

async function updateMentions() {
  const thread = current;
  const input = $("compose-text");
  const caret = input.selectionStart;
  const match = /(?:^|[^A-Za-z0-9_])@([A-Za-z0-9_]{0,24})$/.exec(input.value.slice(0, caret));
  if (!thread || !match) return closeMentions();
  const members = await mentionCandidates(thread);
  if (current !== thread || input.selectionStart !== caret) return;
  const query = match[1].toLowerCase();
  const matches = members.filter(user => user.id !== home.user.id
    && (user.handle.startsWith(query) || user.name.toLowerCase().includes(query))).slice(0, 6);
  if (!matches.length) return closeMentions();
  mentionState = { start: caret - match[1].length - 1, caret, matches, index: 0 };
  renderMentions();
}

function renderMentions() {
  const menu = $("mention-menu");
  menu.hidden = false;
  menu.replaceChildren(...mentionState.matches.map((user, index) => {
    const row = button(user.name, `mention-row${index === mentionState.index ? " active" : ""}`, () => pickMention(index));
    row.setAttribute("role", "option");
    row.addEventListener("mousedown", event => event.preventDefault());
    row.replaceChildren(avatar(user.name, user.id, "mini", user.avatar), node("span", "nav-label", user.name), node("span", "mention-handle", `@${user.handle}`));
    return row;
  }));
}

function pickMention(index) {
  const user = mentionState.matches[index];
  const { start, caret } = mentionState;
  const input = $("compose-text");
  input.setRangeText(`@${user.handle} `, start, caret, "end");
  closeMentions();
  input.dispatchEvent(new Event("input"));
  input.focus();
}

function closeMentions() {
  mentionState = null;
  $("mention-menu").hidden = true;
}

function initChat() {
  $("schedule-button").addEventListener("click", scheduleSend);
  const input = $("compose-text");
  input.addEventListener("input", () => { noteTyping(current); updateMentions(); });
  input.addEventListener("blur", closeMentions);
  input.addEventListener("keydown", event => {
    if (!mentionState) return;
    const last = mentionState.matches.length - 1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      mentionState.index = event.key === "ArrowDown" ? (mentionState.index >= last ? 0 : mentionState.index + 1)
        : (mentionState.index <= 0 ? last : mentionState.index - 1);
      renderMentions();
    } else if (event.key === "Enter" || event.key === "Tab") pickMention(mentionState.index);
    else if (event.key === "Escape") closeMentions();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  $("pin-jump").addEventListener("click", jumpToPin);
  if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) $("record-button").addEventListener("click", startRecording);
  else $("record-button").hidden = true;
  $("recording-cancel").addEventListener("click", () => stopRecording(false));
  $("recording-send").addEventListener("click", () => stopRecording(true));
  document.addEventListener("click", event => {
    if (picker && !picker.contains(event.target) && !event.target.closest?.("[data-picker]")) closePicker();
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape") closePicker(); });
}

function newGroup() {
  formDialog("New group", [
    { label: "Group name", name: "name", max: 60 },
    { label: "People (handles separated by spaces or commas)", name: "handles", max: 400, placeholder: "alice bobby carol" },
  ], "Create group", async values => {
    const handles = values.handles.toLowerCase().split(/[\s,@]+/).filter(Boolean);
    const result = await api("/groups", "POST", { name: values.name, handles });
    await refreshHome();
    await openRoom(result.room_id);
  }, "Add 2 to 9 people. Anyone in the group can add more later.");
}

async function groupDetails(thread, about) {
  about.append(button("Add person", "secondary", () => formDialog("Add person", [{ label: "Handle", name: "handle", max: 24 }], "Add", async values => {
    await api(`/rooms/${thread.room.id}/people`, "POST", { handle: values.handle.replace(/^@/, "") });
    if (current === thread) renderDetails(thread);
  })));
  about.append(button("Leave group", "secondary", () => formDialog("Leave group?", [], "Leave group", async () => {
    await api(`/rooms/${thread.room.id}/leave`, "POST", {});
    await refreshHome();
  }, "You will stop receiving this group's messages. Someone in the group can add you again.", [button("Cancel", "secondary", () => $("dialog").close())])));
  try {
    const people = await api(`/rooms/${thread.room.id}/people`);
    if (!about.isConnected || current !== thread) return;
    const roster = node("section", "detail-block");
    roster.append(node("h3", "", `People · ${people.length}`));
    for (const person of people) {
      const row = node("div", "member-row");
      const meta = node("div", "member-meta");
      meta.append(button(person.name, "member-label member-name", () => openProfile(person.id)), node("span", "member-role", `@${person.handle}`));
      row.append(avatarWithStatus(person.name, person.id, "mini", person.avatar), meta);
      roster.append(row);
    }
    about.after(roster);
  } catch (error) { toast(error.message); }
}

async function showBans(space) {
  try {
    const banned = await api(`/spaces/${space.id}/bans`);
    const list = node("div", "detail-block");
    if (!banned.length) list.append(node("p", "", "Nobody is banned."));
    for (const person of banned) {
      const row = node("div", "member-row");
      const meta = node("div", "member-meta");
      meta.append(node("span", "member-label", person.name), node("span", "member-role", `@${person.handle}`));
      row.append(meta, button("Unban", "secondary", async () => {
        try { await api(`/spaces/${space.id}/bans/${person.id}`, "DELETE"); row.remove(); }
        catch (error) { toast(error.message); }
      }));
      list.append(row);
    }
    dialog("Banned people", [list]);
  } catch (error) { toast(error.message); }
}

/* Threads, link previews, synced drafts and scheduled messages */

function countReply(thread, item) {
  if (item.reply_to && !thread.items.has(item.id)) {
    const parent = thread.items.get(item.reply_to);
    if (parent) parent.replies = (parent.replies || 0) + 1;
  }
}

async function openThread(thread, root) {
  const box = node("div", "thread-view");
  const list = node("ol", "thread-replies");
  const rootCopy = node("div", "thread-root");
  rootCopy.append(node("strong", "", root.user.name), formatText(root.content || root.file?.name || "", root.mentions));
  const form = node("form", "thread-form");
  const input = node("textarea");
  input.rows = 2; input.maxLength = 4000; input.placeholder = "Reply in thread"; input.setAttribute("aria-label", "Reply in thread");
  const error = node("p", "form-error");
  const send = node("button", "primary", "Reply");
  send.type = "submit";
  form.append(input, send);
  box.append(rootCopy, list, form, error);
  dialog(`Thread · ${root.replies} ${root.replies === 1 ? "reply" : "replies"}`, [box]);
  try {
    for (const reply of await api(`/rooms/${thread.room.id}/messages/${root.id}/replies`)) {
      const row = node("li", "thread-reply");
      row.append(node("strong", "", `${reply.user.name} · ${timeFormat.format(new Date(reply.created * 1000))}`), formatText(reply.content || reply.file?.name || "", reply.mentions));
      list.append(row);
    }
  } catch (failure) { error.textContent = failure.message; }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      await enqueueMessage(thread.room.id, home.user.id, await e2eSeal(thread.room, text), root.id, null);
      wakeOutbox();
      $("dialog").close();
    } catch (failure) { error.textContent = failure.message; send.disabled = false; }
  });
  input.focus();
}

const previews = new Map();
function addLinkCard(body, content) {
  const url = /https?:\/\/[^\s<>]+/i.exec(content)?.[0].replace(/[.,!?;:)]+$/, "");
  if (!url) return;
  if (!previews.has(url)) previews.set(url, api(`/preview?url=${encodeURIComponent(url)}`).catch(() => null));
  previews.get(url).then(info => {
    if (!info || !body.isConnected || body.querySelector(".link-card")) return;
    const card = node("a", "link-card");
    card.href = url; card.target = "_blank"; card.rel = "noopener noreferrer";
    card.append(node("span", "link-site", info.site));
    if (info.title) card.append(node("strong", "", info.title));
    if (info.description) card.append(node("span", "link-description", info.description));
    body.append(card);
  });
}

let draftTimer = null;
function saveDraft(room, content) {
  clearTimeout(draftTimer);
  if (e2eEncrypted(room)) return;
  api(`/rooms/${room.id}/draft`, "PUT", { content }).catch(() => {});
}
function scheduleDraft(room, content) {
  clearTimeout(draftTimer);
  if (e2eEncrypted(room)) return;
  draftTimer = setTimeout(() => saveDraft(room, content), 900);
}
// Another device may have left a draft for this conversation.
async function restoreDraft(thread) {
  if ($("compose-text").value || e2eEncrypted(thread.room)) return;
  try {
    const { content } = await api(`/rooms/${thread.room.id}/draft`);
    if (content && current === thread && !$("compose-text").value && !thread.context) {
      $("compose-text").value = content;
      drafts.set(thread.room.id, { ...drafts.get(thread.room.id), content });
      resizeComposer();
    }
  } catch { /* Drafts are a convenience. */ }
}

function defaultSendTime() {
  const when = new Date(Date.now() + 3600_000);
  when.setMinutes(0, 0, 0);
  const pad = number => String(number).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`;
}

function scheduleSend() {
  const thread = current;
  const content = $("compose-text").value.trim();
  if (!thread || thread.context?.type === "edit") return;
  if (!content) { toast("Write the message first, then choose when it sends."); return; }
  formDialog("Schedule send", [{ label: "Send at", name: "when", type: "datetime-local", value: defaultSendTime(), max: 40 }], "Schedule", async values => {
    const sendAt = Math.floor(new Date(values.when).getTime() / 1000);
    if (!Number.isFinite(sendAt)) throw new Error("Choose a date and time.");
    await api(`/rooms/${thread.room.id}/scheduled`, "POST", { content: await e2eSeal(thread.room, content), send_at: sendAt, reply_to: thread.context?.item.id ?? null });
    drafts.delete(thread.room.id);
    saveDraft(thread.room, "");
    thread.context = null;
    if (current === thread) { $("compose-text").value = ""; refreshComposer(); }
    toast("Message scheduled.");
  }, "Cyrus sends it for you at that time, even if you are offline.");
}

async function showScheduled() {
  try {
    const items = await api("/scheduled");
    const box = node("div", "detail-block");
    if (!items.length) box.append(node("p", "", "Nothing is scheduled."));
    for (const item of items) {
      const row = node("div", "member-row");
      const meta = node("div", "member-meta");
      meta.append(node("span", "member-label", e2eShow(item.content)), node("span", "member-role", `${roomById(item.room_id)?.name || "Conversation"} · ${dateFormat.format(new Date(item.send_at * 1000))} ${timeFormat.format(new Date(item.send_at * 1000))}`));
      row.append(meta, button("Cancel", "secondary", async () => {
        try { await api(`/scheduled/${item.id}`, "DELETE"); row.remove(); }
        catch (failure) { toast(failure.message); }
      }));
      box.append(row);
    }
    dialog("Scheduled messages", [box]);
  } catch (failure) { toast(failure.message); }
}
