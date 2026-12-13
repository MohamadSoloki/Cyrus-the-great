"use strict";
// End-to-end encryption for one-to-one direct messages.
// Each browser keeps a P-256 key pair; the server stores only the public half. Two people derive one AES-GCM
// key from their key pair (ECDH + HKDF) and messages travel as "e2e1:" + base64(iv + ciphertext).
// Files, voice messages and group chats are not encrypted.

const E2E = "e2e1:";
const ENCRYPTED_LABEL = "🔒 Encrypted message";
const e2e = { user: null, status: "off", priv: null, pub: null }; // status: off | pending | ready | locked
const e2ePeers = new Map(); // peer id -> { raw, key, changed } or { none: true }
const e2ePlain = new Map(); // ciphertext we produced -> plaintext, so queued messages can show their text
const utf8 = new TextEncoder();

function b64(bytes) {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text);
}
const unb64 = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const unb64url = text => unb64(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));

function keyStore(mode, action) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("cyrus-e2e", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("keys");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = action(open.result.transaction("keys", mode).objectStore("keys"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}

const publicFromJwk = jwk => b64(new Uint8Array([4, ...unb64url(jwk.x), ...unb64url(jwk.y)]));
const importPrivate = jwk => crypto.subtle.importKey("jwk", jwk, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);

async function e2eUse(jwk) {
  e2e.priv = await importPrivate(jwk);
  e2e.pub = publicFromJwk(jwk);
  e2e.status = "ready";
}

async function e2eGenerate(replace) {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  await api("/keys", "PUT", { public_key: publicFromJwk(jwk), replace });
  await keyStore("readwrite", store => store.put(jwk, e2e.user));
  await e2eUse(jwk);
  e2ePeers.clear();
}

async function e2eInit() {
  if (!home || e2e.user === home.user.id) return;
  Object.assign(e2e, { user: home.user.id, status: "pending", priv: null, pub: null });
  e2ePeers.clear();
  if (!crypto?.subtle || !window.indexedDB) { e2e.status = "off"; return; }
  try {
    const jwk = await keyStore("readonly", store => store.get(e2e.user));
    const server = await api(`/keys/${e2e.user}`).then(result => result.public_key, error => error.status === 404 ? null : Promise.reject(error));
    if (jwk && (!server || server === publicFromJwk(jwk))) {
      if (!server) await api("/keys", "PUT", { public_key: publicFromJwk(jwk) });
      await e2eUse(jwk);
    } else if (!jwk && !server) await e2eGenerate(false);
    else { e2e.status = "locked"; toast("Encrypted chats need your key on this device. Open Settings, then Encryption."); }
  } catch { e2e.status = "off"; }
  paintE2e();
}

function numberFor(first, second) {
  return Promise.all([first, second].sort().map(key => unb64(key))).then(async keys => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array([...keys[0], ...keys[1]])));
    const groups = [];
    for (let at = 0; at < 30; at += 5) groups.push(String(digest.slice(at, at + 5).reduce((sum, byte) => sum * 256 + byte, 0) % 100000).padStart(5, "0"));
    return groups.join(" ");
  });
}

// Load a person's public key, remembering the first one we saw so a swapped key is noticed.
async function e2ePeer(id, fresh = false) {
  if (e2e.status !== "ready") return { none: true };
  if (!fresh && e2ePeers.has(id)) return e2ePeers.get(id);
  let peer;
  try {
    const { public_key: raw } = await api(`/keys/${id}`);
    const slot = `cyrus.e2e.peer.${e2e.user}.${id}`;
    let trusted = null;
    try { trusted = localStorage.getItem(slot); if (!trusted) localStorage.setItem(slot, raw); } catch { /* Optional. */ }
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", unb64(raw), { name: "ECDH", namedCurve: "P-256" }, false, []) }, e2e.priv, 256);
    const ids = [e2e.user, id].sort((a, b) => a - b).join(":");
    const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: utf8.encode(ids), info: utf8.encode("cyrus-dm-v1") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    peer = { raw, key, changed: Boolean(trusted) && trusted !== raw, number: await numberFor(raw, e2e.pub) };
  } catch (error) {
    if (error.status !== 404) return { none: true, failed: true };
    peer = { none: true };
  }
  e2ePeers.set(id, peer);
  return peer;
}

function e2eAccept(id) {
  const peer = e2ePeers.get(id);
  if (!peer?.raw) return;
  try { localStorage.setItem(`cyrus.e2e.peer.${e2e.user}.${id}`, peer.raw); } catch { /* Optional. */ }
  peer.changed = false;
  paintE2e();
}

const directPeer = room => (room && room.space_id === null && !room.group ? room.peer_id : null);
// True once this device has agreed keys with the other person (synchronous, so it can be used while drawing).
const e2eEncrypted = room => Boolean(directPeer(room)) && Boolean(e2ePeers.get(room.peer_id)?.key);
const roomById = id => home?.rooms.find(room => room.id === id);

// What sending in this room does: "on" (encrypt), "plain" (peer has no key), "locked", "changed", or "off" (not a direct chat).
async function e2eMode(room) {
  const id = directPeer(room);
  if (!id || e2e.status === "off" || e2e.status === "pending") return "off";
  if (e2e.status === "locked") return "locked";
  let peer = await e2ePeer(id);
  // Someone without a key may have set one up since we last looked.
  if (peer.none) peer = await e2ePeer(id, true);
  return peer.failed ? "failed" : peer.none ? "plain" : peer.changed ? "changed" : "on";
}

async function e2eEncrypt(room, text) {
  const peer = await e2ePeer(directPeer(room));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8.encode(`room:${room.id}`) }, peer.key, utf8.encode(text)));
  const cipher = E2E + b64(new Uint8Array([...iv, ...sealed]));
  e2ePlain.set(cipher, text);
  return cipher;
}

// Text ready to send in `room`: encrypted when both sides have keys. Throws a readable error when sending must wait.
async function e2eSeal(room, text) {
  const mode = await e2eMode(room);
  const blocked = {
    locked: "This device does not have your encryption key. Open Settings, then Encryption.",
    changed: `${room.name}'s encryption key changed. Select the lock to review it.`,
    failed: "Cyrus could not check the encryption keys. Try again in a moment (encryption).",
  }[mode];
  if (blocked) throw new Error(blocked);
  return mode === "on" && text ? e2eEncrypt(room, text) : text;
}

async function e2eDecrypt(room, cipher) {
  if (e2ePlain.has(cipher)) return e2ePlain.get(cipher);
  const id = directPeer(room);
  if (!id || e2e.status !== "ready") return null;
  const peer = await e2ePeer(id);
  if (!peer.key) return null;
  try {
    const bytes = unb64(cipher.slice(E2E.length));
    const plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: utf8.encode(`room:${room.id}`) }, peer.key, bytes.slice(12)));
    e2ePlain.set(cipher, plain);
    return plain;
  } catch { return null; }
}

// Text for a ciphertext we already know, or the generic label (used where we cannot wait).
const e2eShow = text => (typeof text === "string" && text.startsWith(E2E) ? e2ePlain.get(text) ?? ENCRYPTED_LABEL : text);

// Called by api() on every response: swap ciphertext for text in place so the rest of the app never sees it.
async function e2eIngest(path, value) {
  const found = [];
  const walk = (node, room) => {
    if (Array.isArray(node)) { for (const item of node) walk(item, room); return; }
    if (!node || typeof node !== "object") return;
    if (typeof node.content === "string" && node.content.startsWith(E2E)) found.push([node, "content", room]);
    if (typeof node.reply_preview === "string" && node.reply_preview.startsWith(E2E)) node.reply_preview = ENCRYPTED_LABEL;
    for (const [key, child] of Object.entries(node)) if (child && typeof child === "object") walk(child, room);
  };
  if (path === "/home") {
    for (const room of value.rooms || []) {
      if (room.last?.text?.startsWith(E2E)) found.push([room.last, "text", room]);
    }
  } else {
    const id = Number(/^\/rooms\/(\d+)\//.exec(path)?.[1]);
    if (id) walk(value, roomById(id));
  }
  for (const [holder, field, room] of found) {
    const plain = room && await e2eDecrypt(room, holder[field]);
    holder[field] = plain ?? ENCRYPTED_LABEL;
    if (plain === null || !room) holder.undecryptable = true;
  }
}

// ---- Interface ----

const LOCK = {
  on: ["🔒", "End-to-end encrypted"],
  plain: ["🔓", "Not encrypted"],
  locked: ["🔑", "Key needed"],
  changed: ["⚠️", "Key changed"],
  failed: ["⚠️", "Encryption unavailable"],
};

async function paintE2e() {
  const lock = $("lock-button");
  const room = current?.room;
  if (!lock) return;
  const direct = Boolean(directPeer(room));
  lock.hidden = !direct;
  if (!direct) { $("compose-text").placeholder = room ? (room.space_id ? `Message #${room.name}` : `Message ${room.name}`) : ""; return; }
  const thread = current;
  const mode = await e2eMode(room);
  if (current !== thread) return;
  lock.hidden = mode === "off";
  if (mode === "off") return;
  lock.textContent = LOCK[mode][0];
  lock.title = LOCK[mode][1];
  lock.setAttribute("aria-label", LOCK[mode][1]);
  $("compose-text").placeholder = mode === "on" ? `Message ${room.name} (encrypted)` : `Message ${room.name}`;
}

async function showE2e() {
  const room = current?.room;
  const mode = await e2eMode(room);
  if (!room || mode === "off") return;
  const peer = await e2ePeer(room.peer_id);
  const body = node("div", "detail-block");
  const copy = {
    on: `Messages between you and ${room.name} are encrypted on your devices. Cyrus cannot read them. Files and voice messages are not encrypted.`,
    plain: `${room.name} has not set up encryption yet, so messages here are not encrypted. They will be as soon as they open a recent version of Cyrus.`,
    locked: "This device does not have your encryption key. Import it from your other device under Settings, Encryption, or start fresh there.",
    failed: "Cyrus could not check the encryption keys just now. Messages will not send until it can. Try again in a moment.",
    changed: `${room.name}'s encryption key changed. This happens when they reset encryption or sign in on a new device without importing their key. Compare the safety number with them before you accept.`,
  }[mode];
  body.append(node("p", "", copy));
  if (peer.number) {
    body.append(node("h3", "", "Safety number"), node("p", "safety-number", peer.number),
      node("p", "preference-copy", "If the same number shows on both your screens, nobody is in the middle."));
  }
  if (mode === "changed") body.append(button("Accept new key", "primary", () => { e2eAccept(room.peer_id); $("dialog").close(); }));
  dialog(`${LOCK[mode][0]} ${LOCK[mode][1]}`, [body]);
}

const ROUNDS = 300000;
async function wrapKey(passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const material = await crypto.subtle.importKey("raw", utf8.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return { salt, key: await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]) };
}

async function e2eExport(passphrase) {
  const jwk = await keyStore("readonly", store => store.get(e2e.user));
  const { salt, key } = await wrapKey(passphrase);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, utf8.encode(JSON.stringify(jwk))));
  return `cyrus-key1:${b64(new Uint8Array([...salt, ...iv, ...sealed]))}`;
}

async function e2eImport(blob, passphrase) {
  const bytes = unb64(blob.trim().replace(/^cyrus-key1:/, ""));
  const material = await crypto.subtle.importKey("raw", utf8.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: bytes.slice(0, 16), iterations: ROUNDS }, material, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  let jwk;
  try { jwk = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(16, 28) }, key, bytes.slice(28)))); }
  catch { throw new Error("The passphrase or the key text is wrong."); }
  const server = await api(`/keys/${e2e.user}`).then(result => result.public_key, () => null);
  if (server && server !== publicFromJwk(jwk)) throw new Error("That key belongs to an older encryption setup for this account.");
  await keyStore("readwrite", store => store.put(jwk, e2e.user));
  await e2eUse(jwk);
  e2ePeers.clear();
}

function encryptionPanel() {
  const panel = node("section", "settings-section");
  const state = { ready: "On. This device holds your key.", locked: "This device does not have your key yet.", off: "Not available here. Open Cyrus on localhost or over HTTPS.", pending: "Starting…" }[e2e.status];
  const secret = node("input");
  secret.type = "password"; secret.autocomplete = "off"; secret.placeholder = "Passphrase"; secret.setAttribute("aria-label", "Passphrase");
  const blob = node("textarea");
  blob.rows = 4; blob.placeholder = "cyrus-key1:…"; blob.setAttribute("aria-label", "Key text");
  const error = node("p", "form-error");
  const actions = node("div", "dialog-buttons");
  if (e2e.status === "ready") {
    actions.append(button("Export key", "secondary", async () => {
      error.textContent = "";
      if (secret.value.length < 8) { error.textContent = "Use a passphrase of at least 8 characters."; return; }
      blob.value = await e2eExport(secret.value);
      blob.select();
    }));
  }
  if (e2e.status === "locked") {
    actions.append(button("Import key", "primary", async () => {
      error.textContent = "";
      try { await e2eImport(blob.value, secret.value); toast("Encryption key imported."); await paintE2e(); $("dialog").close(); }
      catch (failure) { error.textContent = failure.message; }
    }));
  }
  if (e2e.status === "ready" || e2e.status === "locked") {
    actions.append(button("Start fresh", "secondary danger", () => formDialog("Reset encryption?", [], "Reset encryption", async () => {
      await e2eGenerate(true);
      await paintE2e();
    }, "You get a new key. Encrypted messages you already have can no longer be read on any device, and your contacts must accept your new key.", [button("Cancel", "secondary", () => showSettings("encryption"))])));
  }
  panel.append(node("h3", "", "Encryption"), node("p", "", `Direct messages between two people are end-to-end encrypted. Status: ${state}`),
    node("p", "preference-copy", "Your key lives in this browser. To read your chats on another device, export it here with a passphrase and import it there."),
    secret, blob, error, actions);
  return panel;
}
