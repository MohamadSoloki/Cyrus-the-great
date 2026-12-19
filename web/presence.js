"use strict";
// Online status dots, the status picker, desktop notifications and per-room mute.

let presence = {};
const STATUS_LABELS = { online: "Online", idle: "Idle", dnd: "Do not disturb", invisible: "Invisible", offline: "Offline" };

function storedJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function storeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Optional preference. */ }
}

function presenceOf(id) { return presence[id] || { status: "offline", note: "" }; }

function presenceDot(id) {
  const dot = node("i", "presence-dot");
  dot.dataset.user = String(id);
  paintDot(dot);
  return dot;
}

function paintDot(dot) {
  const { status, note } = presenceOf(dot.dataset.user);
  dot.dataset.status = status;
  dot.title = note ? `${STATUS_LABELS[status]} · ${note}` : STATUS_LABELS[status];
}

function paintPresence() {
  for (const dot of document.querySelectorAll(".presence-dot")) paintDot(dot);
}

function avatarWithStatus(name, id, type, revision) {
  const wrap = node("span", "avatar-wrap");
  wrap.append(avatar(name, id, type, revision), presenceDot(id));
  return wrap;
}

// Notifications are opt-in per device: the browser permission plus this switch.
const notifyEnabled = () => storedJson("cyrus.notify", false) && "Notification" in window && Notification.permission === "granted";
const mutedRooms = () => new Set(storedJson("cyrus.muted", []));
function toggleMute(room) {
  const muted = mutedRooms();
  if (!muted.delete(room)) muted.add(room);
  storeJson("cyrus.muted", [...muted]);
  paintMute();
  renderSidebar();
}

function paintMute() {
  const toggle = $("mute-button");
  if (!toggle || !current) return;
  const muted = mutedRooms().has(current.room.id);
  toggle.setAttribute("aria-pressed", String(muted));
  const label = muted ? "Unmute notifications" : "Mute notifications";
  toggle.title = label;
  toggle.setAttribute("aria-label", label);
  toggle.replaceChildren(icon(muted ? "bell_off" : "bell"));
}

function notificationBody(room) {
  const last = room.last;
  const text = last.kind === "voice" ? "🎤 Voice message" : last.kind === "file" ? `📎 ${last.text}` : last.text;
  return room.space_id === null ? text : `${last.author}: ${text}`;
}

// Called with the old and new /home payloads. Pure bookkeeping plus the notification calls.
function applyHome(previous, next) {
  presence = next.presence || {};
  paintPresence();
  if (!previous) e2eInit().then(async () => {
    await refreshHome();
    // The open chat may have loaded before the key was ready: load it again so it shows text, not labels.
    const id = current?.room.id;
    if (id && e2e.status === "ready" && [...current.items.values()].some(item => item.undecryptable)) { stopThread(); await openRoom(id); }
  }).catch(() => {});
  else paintE2e();
  const muted = mutedRooms();
  const total = next.rooms.reduce((sum, room) => sum + (room.voice || muted.has(room.id) ? 0 : room.unread_count), 0);
  document.title = total ? `(${total > 99 ? "99+" : total}) Cyrus` : "Cyrus";
  if (!previous || !notifyEnabled() || next.user.id !== previous.user.id) return;
  if (presenceOf(next.user.id).status === "dnd") return;
  for (const room of next.rooms) {
    const before = previous.rooms.find(item => item.id === room.id);
    const caller = room.space_id === null && before && !before.voice_users?.length && room.voice_users?.find(person => person.id !== next.user.id);
    if (caller && !room.voice_users.some(person => person.id === next.user.id)) {
      const ring = new Notification(room.group ? room.name : caller.name, { body: `${caller.name} started a call`, tag: `call-${room.id}`, icon: "/cyrus.svg" });
      ring.addEventListener("click", () => { window.focus(); ring.close(); openRoom(room.id); });
    }
    if (!before || room.voice || !room.last || room.last.mine || room.unread_count <= before.unread_count) continue;
    const mention = room.mentions > before.mentions;
    if (muted.has(room.id) && !mention) continue;
    if (current?.room.id === room.id && document.hasFocus() && !document.hidden) continue;
    const alert = new Notification(room.space_id === null ? room.name : `${mention ? "Mention in " : ""}#${room.name}`, {
      body: notificationBody(room), tag: `room-${room.id}`, icon: "/cyrus.svg", silent: false,
    });
    alert.addEventListener("click", () => { window.focus(); alert.close(); openRoom(room.id); });
  }
}

let statusQueue = Promise.resolve();
// Saves run one after another so a quick note edit and status click cannot arrive out of order.
function chooseStatus(status, note) {
  statusQueue = statusQueue.then(async () => {
    try {
      await api("/presence", "PUT", { status, note });
      presence = { ...presence, [home.user.id]: { status, note } };
      paintPresence();
    } catch (error) { toast(error.message); }
  });
  return statusQueue;
}

function statusPanel() {
  const panel = node("section", "settings-section");
  const mine = presenceOf(home.user.id);
  const note = node("input");
  note.maxLength = 80;
  note.placeholder = "What are you up to?";
  note.value = mine.note;
  note.setAttribute("aria-label", "Status note");
  const group = node("fieldset", "preference-group");
  group.append(node("legend", "", "Status"));
  const options = node("div", "preference-options");
  for (const [value, label, summary] of [
    ["online", "Online", "Everyone sees you are around"],
    ["idle", "Idle", "Shown as away"],
    ["dnd", "Do not disturb", "No desktop notifications on this device"],
    ["invisible", "Invisible", "Others see you as offline"],
  ]) {
    const control = node("label", "preference-option");
    const input = node("input");
    input.type = "radio"; input.name = "status"; input.value = value; input.checked = mine.status === value;
    input.addEventListener("change", () => chooseStatus(value, note.value.trim()));
    const body = node("span", "preference-option-body");
    body.append(node("strong", "", label), node("span", "", summary));
    control.append(input, body);
    options.append(control);
  }
  group.append(options);
  note.addEventListener("change", () => chooseStatus(document.querySelector("input[name=status]:checked")?.value || "online", note.value.trim()));

  const alerts = node("label", "sidebar-preference");
  const toggle = node("input");
  toggle.type = "checkbox";
  toggle.checked = notifyEnabled();
  const copy = node("span", "preference-option-body");
  const hint = node("span", "", "Messages, mentions and calls when Cyrus is in the background");
  copy.append(node("strong", "", "Desktop notifications"), hint);
  alerts.append(toggle, copy);
  if (!("Notification" in window)) { toggle.disabled = true; hint.textContent = "This device does not support notifications."; }
  toggle.addEventListener("change", async () => {
    if (!toggle.checked) { storeJson("cyrus.notify", false); return; }
    const answer = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    toggle.checked = answer === "granted";
    storeJson("cyrus.notify", toggle.checked);
    if (answer === "denied") hint.textContent = "Notifications are blocked. Allow them in the browser or system settings.";
    else if (toggle.checked) new Notification("Notifications are on", { body: "You will see new messages here.", icon: "/cyrus.svg" });
  });
  panel.append(node("h3", "", "Status and notifications"), group, node("label", "status-note", "Status note"), note, alerts,
    node("p", "preference-copy", "Notification settings are saved on this device. Mute a single room with the bell in its header."));
  return panel;
}

function initPresence() {
  $("lock-button").addEventListener("click", showE2e);
  $("mute-button").addEventListener("click", () => current && toggleMute(current.room.id));
}
