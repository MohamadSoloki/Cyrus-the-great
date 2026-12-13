const MAX_ATTACHMENT = 16 * 1024 * 1024;
const outgoing = new Map();
let outboxDatabase;
let outboxTask;
let outboxWake;
let sending = false;

function openOutbox() {
  if (!outboxDatabase) {
    outboxDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open("cyrus-outbox", 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("messages", { keyPath: "nonce" }).createIndex("sender", "sender");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => {
      outboxDatabase = null;
      throw error;
    });
  }
  return outboxDatabase;
}

async function outboxOperation(mode, operation) {
  const db = await openOutbox();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("messages", mode);
    const request = operation(tx.objectStore("messages"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}

async function restoreOutbox(sender) {
  try {
    const entries = await outboxOperation("readonly", store => store.index("sender").getAll(sender));
    if (home?.user.id !== sender) return;
    for (const entry of entries) outgoing.set(entry.nonce, entry);
    if (current && !current.room.voice) renderTimeline(current);
    wakeOutbox();
  } catch {
    if (home?.user.id === sender) toast("Cyrus could not restore the send queue on this device.");
  }
}

async function enqueueMessage(room, sender, content, replyTo, file, voiceSeconds) {
  const entry = {
    room, sender, content, replyTo, file, voiceSeconds,
    nonce: crypto.randomUUID().replaceAll("-", ""),
    created: Date.now(),
  };
  await outboxOperation("readwrite", store => store.add(entry));
  if (home?.user.id === sender) outgoing.set(entry.nonce, entry);
}

function uploadMessage(path, data, file, progress) {
  const form = new FormData();
  form.append("message", JSON.stringify(data));
  form.append("file", file, file.name);
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api${path}/file`);
    request.timeout = 120000;
    request.upload.onprogress = event => {
      if (event.lengthComputable) progress(Math.min(99, Math.round(100 * event.loaded / event.total)));
    };
    request.onload = () => {
      const value = request.response;
      if (request.status >= 200 && request.status < 300 && value?.id) resolve(value);
      else reject(new RequestError(request.status, value?.error || "Cyrus could not send the file."));
    };
    request.onerror = request.ontimeout = () => reject(new RequestError(0, "Connection interrupted."));
    request.responseType = "json";
    request.send(form);
  });
}

function wakeOutbox(delay = 0) {
  clearTimeout(outboxWake);
  outboxWake = setTimeout(flushOutbox, delay);
}

async function flushOutbox() {
  if (sending || !home || !navigator.onLine) return;
  const sender = home.user.id;
  const entries = [...outgoing.values()].filter(item => item.sender === sender && !item.error);
  entries.sort((a, b) => a.created - b.created);
  const entry = entries[0];
  if (!entry) return;
  sending = true;
  outboxTask = entry.nonce;
  repaintOutbox(entry.room);
  let delay = 0;
  let accepted = false;
  try {
    const path = `/rooms/${entry.room}/messages`;
    const data = { content: entry.content, nonce: entry.nonce, reply_to: entry.replyTo, sender, voice_seconds: entry.voiceSeconds };
    const message = entry.file
      ? await uploadMessage(path, data, entry.file, progress => {
          entry.progress = progress;
          const label = $("messages").querySelector(`[data-pending="${entry.nonce}"] .send-state`);
          if (label) label.textContent = `Uploading · ${progress}%`;
        })
      : await sendQueuedText(path, data);
    accepted = true;
    await e2eIngest(path, message);
    outgoing.delete(entry.nonce);
    if (home?.user.id === sender && current?.room.id === entry.room) {
      if (message.content !== null) {
        countReply(current, message);
        current.items.set(message.id, message);
      }
      sync(current);
    }
    await outboxOperation("readwrite", store => store.delete(entry.nonce));
  } catch (error) {
    if (accepted) {
      toast("Message sent. Cyrus could not clear its saved queue entry.");
    } else if (error.status && error.status < 500 && ![401, 408, 429].includes(error.status)) {
      entry.error = error.message;
    } else {
      entry.progress = undefined;
      entry.attempts = (entry.attempts || 0) + 1;
      delay = Math.min(30000, 1000 * 2 ** Math.min(5, entry.attempts));
    }
  } finally {
    outboxTask = null;
    sending = false;
    repaintOutbox(entry.room);
    wakeOutbox(home?.user.id === sender ? delay : 0);
  }
}

async function sendQueuedText(path, data) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try { return await api(path, "POST", data, controller.signal); }
  finally { clearTimeout(timeout); }
}

function repaintOutbox(room) {
  if (current?.room.id !== room || current.room.voice) return;
  const stick = nearBottom();
  renderTimeline(current);
  if (stick) scrollBottom();
}

function pendingMessages(thread) {
  const confirmed = new Set([...thread.items.values()].map(item => item.send_id));
  return [...outgoing.values()].filter(entry => entry.sender === home.user.id
    && entry.room === thread.room.id && !confirmed.has(entry.nonce))
    .sort((a, b) => a.created - b.created);
}

function pendingRow(entry) {
  const row = node("li", "message outgoing-message");
  row.dataset.pending = entry.nonce;
  const user = home.user;
  const body = node("div", "message-body");
  const byline = node("div", "message-byline");
  byline.append(node("strong", "", user.name), node("time", "", timeFormat.format(entry.created)));
  body.append(byline);
  if (entry.content) {
    const copy = node("div", "message-copy");
    copy.append(formatText(e2eShow(entry.content)));
    body.append(copy);
  }
  if (entry.file) body.append(node("div", "attachment-name", entry.file.name));
  const active = outboxTask === entry.nonce;
  const label = entry.error || (active
    ? entry.progress === undefined ? "Sending…" : `Uploading · ${entry.progress}%`
    : entry.attempts ? "Waiting to retry" : "Queued");
  body.append(node("div", "send-state", label));
  if (!active) {
    const actions = node("div", "outbox-actions");
    actions.append(
      button("Retry", "text-button", () => {
        delete entry.error;
        delete entry.attempts;
        repaintOutbox(entry.room);
        wakeOutbox();
      }),
      button("Remove from queue", "text-button", async () => {
        if (outboxTask === entry.nonce) return;
        outgoing.delete(entry.nonce);
        try {
          await outboxOperation("readwrite", store => store.delete(entry.nonce));
        } catch {
          if (home?.user.id === entry.sender) outgoing.set(entry.nonce, entry);
          toast("Cyrus could not remove this message from the queue.");
        }
        repaintOutbox(entry.room);
      }),
    );
    body.append(actions);
  }
  row.append(avatar(user.name, user.id, "", user.avatar), body);
  return row;
}
