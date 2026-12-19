"use strict";

const $ = id => document.getElementById(id);
const paths = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  enter: '<path d="M10 17l5-5-5-5m5 5H3m11-8h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  hash: '<path d="M10 3 8 21m8-18-2 18M4 9h16M3 15h16"/>',
  chat: '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2 1.4-5.3a7.5 7.5 0 0 1 7.1-11.7h1A7.5 7.5 0 0 1 20 11.5Z"/><path d="M8 11.5h8"/>',
  search: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15 15 4.5 4.5"/>',
  panel: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M14 5v14"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  send: '<path d="M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5 21 3Z"/>',
  clip: '<path d="m8 13 6-6a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l9-9"/>',
  reply: '<path d="m9 10-5 5 5 5M4 15h11a4 4 0 0 0 4-4V5"/>',
  heart: '<path d="M20.5 9c0 3-4.1 5.9-8.5 9.5C7.6 14.9 3.5 12 3.5 9a4 4 0 0 1 8.5-.9A4 4 0 0 1 20.5 9Z"/>',
  edit: '<path d="m5 15-1 5 5-1L20 8l-4-4L5 15Zm9-9 4 4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 3v7m4-7v7"/>',
  server: '<rect x="4" y="5" width="16" height="6" rx="2"/><rect x="4" y="13" width="16" height="6" rx="2"/><path d="M7.5 8h.1m-.1 8h.1"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-14a3 3 0 0 1 0 6m2 2a4 4 0 0 1 3 4v2"/>',
  settings: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2Z"/><circle cx="12" cy="12" r="3"/>',
  type: '<path d="m3 17 4-10h2l4 10M5 13h6m4 0c0-2 5-2 5 0v4m0-3c-6-2-6 6 0 2"/>',
  code: '<path d="m8 6-5 6 5 6m8-12 5 6-5 6m-2-15-4 18"/>',
  eye: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  speaker: '<path d="M4 10v4h4l5 4V6l-5 4H4Zm13-1a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6"/>',
  mic_off: '<path d="m3 3 18 18M9 10v2a3 3 0 0 0 5 2m1-5V6a3 3 0 0 0-5-2M5 11v1a7 7 0 0 0 12 5m2-5v-1m-7 8v3m-3 0h6"/>',
  headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="5" height="7" rx="2"/><rect x="16" y="13" width="5" height="7" rx="2"/>',
  photo: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="12" cy="12.5" r="3.5"/>',
  pipette: '<path d="m14 6 4 4M3 21l1-4 9.5-9.5 3 3L7 20l-4 1ZM14.5 5.5l1.7-1.7a2 2 0 0 1 2.8 0l1.2 1.2a2 2 0 0 1 0 2.8l-1.7 1.7"/>',
  swap: '<path d="M8 4v16m0 0-3-3m3 3 3-3M16 20V4m0 0-3 3m3-3 3 3"/>',
  reset: '<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>',
  camera: '<rect x="3" y="6" width="12" height="12" rx="2"/><path d="m15 10 6-3v10l-6-3"/>',
  screen: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  address_book: '<rect x="5" y="3" width="14" height="18" rx="2"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17a4 4 0 0 1 8 0M3 8h2m-2 4h2m-2 4h2"/>',
  phone_off: '<path d="M3 15v-3a16 16 0 0 1 18 0v3h-5v-3a12 12 0 0 0-8 0v3H3Z"/>',
  fullscreen: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14a4 4 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  forward: '<path d="m15 5 6 6-6 6M21 11H9a5 5 0 0 0-5 5v3"/>',
  pin: '<path d="M9 3h6l-1 6 3 3H7l3-3-1-6Zm3 9v9"/>',
  play: '<path d="M8 5v14l11-7L8 5Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  update: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4l2-2Zm4 4h4"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  photocam: '<path d="M4 8h3l2-3h6l2 3h3v11H4V8Z"/><circle cx="12" cy="13" r="3.5"/>',
  place: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.800-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
  more: '<circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  chevron_right: '<path d="m9 6 6 6-6 6"/>',
  signal: '<path d="M5 20v-4m5 4v-8m5 8V8m5 12V4"/>',
  bell_off: '<path d="m3 3 18 18M8 5a6 6 0 0 1 10 6v4m-2 2H4l2-2v-6c0-1 .2-2 .6-3M10 21h4"/>',
};

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths[name];
  return svg;
}

for (const el of document.querySelectorAll("[data-icon]")) {
  el.append(icon(el.dataset.icon));
}

function node(tag, className = "", copy = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (copy) element.textContent = copy;
  return element;
}

function button(copy, className, action, symbol) {
  const element = node("button", className, symbol ? "" : copy);
  element.type = "button";
  if (symbol) {
    element.title = copy;
    element.setAttribute("aria-label", copy);
    element.append(icon(symbol));
  }
  element.addEventListener("click", action);
  return element;
}

function avatar(name, id, type = "", revision = null, preview = null) {
  const el = node("span", `avatar ${type}`);
  setAvatar(el, name, id, revision, preview);
  return el;
}

function setAvatar(el, name, id, revision = null, preview = null) {
  el.dataset.tone = String(Number(id) % 5);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] || "").join("").toUpperCase();
  const src = preview || (revision && profileImage(id, "avatar", revision));
  if (el.dataset.src === (src || "") && el.dataset.initials === initials) return;
  el.dataset.src = src || "";
  el.dataset.initials = initials;
  el.textContent = initials;
  if (src) {
    const img = node("img");
    img.alt = "";
    img.hidden = true;
    img.src = src;
    img.addEventListener("load", () => { if (img.parentNode === el) { img.hidden = false; el.replaceChildren(img); } });
    img.addEventListener("error", () => img.remove());
    el.append(img);
  }
  el.setAttribute("aria-hidden", "true");
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function api(path, method = "GET", data, signal) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method, signal,
      headers: data === undefined ? undefined : { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new RequestError(0, "Cyrus is unreachable. Check the connection and try again.");
  }
  if (response.status === 204) return null;
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestError(response.status, value?.error || "Cyrus could not complete that request.");
  }
  if (value && typeof value === "object") await e2eIngest(path, value);
  return value;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
let home = null;
let current = null;
let selectedSpace = null;
let detailsOpen = window.innerWidth > 820;
let authMode = "login";
let joinRequired = false;
let toastTimer;
let navRefresh = null;
const drafts = new Map();

function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 4200);
}

function status(message, offline = false) {
  $("connection").textContent = message;
  $("connection-wrap").classList.toggle("offline", offline);
}

function changeAuth(mode) {
  authMode = mode;
  const creating = mode === "register";
  $("auth-title").textContent = creating ? "Create your account" : "Welcome to Cyrus";
  $("auth-summary").textContent = creating
    ? "Choose a handle to join conversations on this Cyrus instance."
    : "Sign in to your communities and conversations.";
  for (const [id, active] of [["sign-in-tab", !creating], ["register-tab", creating]]) {
    $(id).classList.toggle("active", active);
    $(id).setAttribute("aria-pressed", String(active));
  }
  $("name-field").hidden = !creating;
  const join = creating && joinRequired;
  $("join-field").hidden = !join;
  $("auth-form").elements.join_code.disabled = !join;
  $("auth-form").elements.join_code.required = join;
  $("auth-form").elements.name.required = creating;
  const password = $("auth-form").elements.password;
  password.autocomplete = creating ? "new-password" : "current-password";
  password.minLength = creating ? 8 : 0;
  password.placeholder = creating ? "At least 8 characters" : "Your password";
  $("auth-submit").textContent = creating ? "Create account" : "Sign in";
  $("auth-error").textContent = "";
}

function showAuth() {
  leaveVoice();
  stopThread();
  home = null;
  presence = {};
  navRefresh = null;
  selectedSpace = null;
  drafts.clear();
  outgoing.clear();
  e2e.user = null; // the next sign-in looks at the key again
  if ($("dialog").open) $("dialog").close();
  $("workspace").hidden = true;
  $("auth").hidden = false;
  $("auth-form").reset();
  changeAuth("login");
  window.chrome?.webview?.postMessage("cyrus-ready");
}

function showWorkspace() {
  $("auth").hidden = true;
  $("auth-form").reset();
  $("workspace").hidden = false;
  renderSidebar();
  refreshUpdate();
  window.chrome?.webview?.postMessage("cyrus-ready");
}

async function launch() {
  try {
    home = await api("/home");
    applyHome(null, home);
    showWorkspace();
    await restoreOutbox(home.user.id);
    const saved = readLastRoom();
    const room = home.rooms.find(item => item.id === saved) || home.rooms[0];
    if (room) await openRoom(room.id);
    else showWelcome();
  } catch (error) {
    showAuth();
    if (error.status !== 401) $("auth-error").textContent = error.message;
  }
}

function readLastRoom() {
  try { return Number(localStorage.getItem(`cyrus.room.${home.user.id}`)); } catch { return 0; }
}

function shareLastRoom(id) {
  try { localStorage.setItem(`cyrus.room.${home.user.id}`, String(id)); } catch { /* Optional preference. */ }
}

function currentSpace() {
  return home?.spaces.find(space => space.id === selectedSpace);
}

function canManage(space) {
  return Boolean(space && space.role !== "member");
}

function navButton(name, active, visual, action, unread = false, count = 0, mentions = 0) {
  const el = button(name, active ? "active" : "", action);
  el.replaceChildren(visual, node("span", "nav-label", name));
  if (active) el.setAttribute("aria-current", "true");
  if (unread) {
    el.append(count ? badge(count, mentions) : node("span", "unread"));
    el.setAttribute("aria-label", `${name}, ${count || ""} unread messages${mentions ? `, ${mentions} mentions` : ""}`);
  }
  return el;
}

function badge(count, mentions = 0) {
  return node("span", mentions ? "badge mention" : "badge", count > 99 ? "99+" : String(count));
}

const dayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function listTime(seconds) {
  const when = new Date(seconds * 1000);
  return when.toDateString() === new Date().toDateString() ? timeFormat.format(when) : dayFormat.format(when);
}

function previewText(last) {
  const body = last.kind === "voice" ? "🎤 Voice message" : last.kind === "file" ? `📎 ${last.text}` : last.text;
  return last.mine ? `You: ${body}` : body;
}

function directRow(item, active) {
  const el = button(item.name, `dm-row${item.id === active ? " active" : ""}`, () => openRoom(item.id));
  const top = node("span", "dm-top");
  top.append(node("span", "nav-label", item.name));
  if (item.last) top.append(node("time", "dm-time", listTime(item.last.created)));
  const bottom = node("span", "dm-bottom");
  bottom.append(node("span", "dm-preview", item.voice_users?.length ? "📞 Call in progress" : item.last ? previewText(item.last) : "No messages yet"));
  if (item.unread_count) bottom.append(badge(item.unread_count, item.mentions));
  const text = node("span", "dm-text");
  text.append(top, bottom);
  el.replaceChildren(item.group ? avatar(item.name, item.id, "nav-icon") : avatarWithStatus(item.name, item.peer_id || item.id, "nav-icon", item.peer_avatar), text);
  if (item.id === active) el.setAttribute("aria-current", "true");
  if (item.unread_count) el.classList.add("has-unread");
  el.setAttribute("aria-label", `${item.name}${item.unread_count ? `, ${item.unread_count} unread` : ""}${item.last ? `. ${previewText(item.last)}` : ""}`);
  return el;
}

function list(id, items, key, create, emptyCopy) {
  const el = $(id);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(...(items.length ? items.map(create) : [node("p", "nav-empty", emptyCopy)]));
}

// Telegram-style layout: one list for every conversation, with folders instead of the community rail.
let tgFolder = "all"; // "all", "direct" or a community id

// Pinned, archived and custom folders for the Telegram layout. They are kept on this device, like muted rooms.
function chatPrefs() {
  const saved = storedJson(`cyrus.chats.${home.user.id}`, {});
  return { pinned: saved.pinned || [], archived: saved.archived || [], folders: saved.folders || [] };
}

function saveChatPrefs(prefs) {
  prefs.folders = prefs.folders.filter(folder => folder.rooms.length);
  storeJson(`cyrus.chats.${home.user.id}`, prefs);
  renderSidebar();
}

const toggled = (list, id) => (list.includes(id) ? list.filter(item => item !== id) : [...list, id]);

function tgRow(item, active) {
  const space = home.spaces.find(entry => entry.id === item.space_id);
  const row = space ? directRow({ ...item, group: true, name: item.voice ? item.name : `# ${item.name}`, space }, active) : directRow(item, active);
  if (space) row.querySelector(".dm-top .nav-label").after(node("span", "tg-space", space.name));
  const flags = node("span", "tg-flags");
  if (mutedRooms().has(item.id)) flags.append(icon("bell_off"));
  if (chatPrefs().pinned.includes(item.id)) flags.append(icon("pin"));
  if (flags.childElementCount) row.querySelector(".dm-bottom").append(flags);
  row.addEventListener("contextmenu", event => { event.preventDefault(); showChatMenu(event.clientX, event.clientY, item); });
  return row;
}

function showChatMenu(x, y, room) {
  const prefs = chatPrefs();
  const { menu, add } = contextMenu();
  const archived = prefs.archived.includes(room.id);
  add(archived ? "Unarchive" : "Archive", () => saveChatPrefs({ ...prefs, archived: toggled(prefs.archived, room.id) }));
  add(prefs.pinned.includes(room.id) ? "Unpin" : "Pin", () => saveChatPrefs({ ...prefs, pinned: toggled(prefs.pinned, room.id) }));
  add(mutedRooms().has(room.id) ? "Unmute" : "Mute", () => toggleMute(room.id));
  if (room.unread_count && room.last) {
    add("Mark as read", async () => {
      try { await api(`/rooms/${room.id}/read`, "POST", { through: room.last.id }); await refreshHome(); }
      catch (error) { toast(error.message); }
    });
  }
  const folder = button("Add to folder", "menu-item", () => folderMenu(menu, room));
  folder.setAttribute("role", "menuitem");
  folder.append(node("span", "menu-more", "›"));
  menu.append(folder);
  if (room.group && room.space_id === null) {
    add("Leave group", () => formDialog("Leave group?", [], "Leave group", async () => {
      await api(`/rooms/${room.id}/leave`, "POST", {});
      await refreshHome();
    }, "You will stop receiving this group's messages. Someone in the group can add you again.", [button("Cancel", "secondary", () => $("dialog").close())]), "danger");
  }
  openContextMenu(menu, x, y);
}

// "Add to folder" swaps the menu's entries for the folders; a checked folder removes the chat again.
function folderMenu(menu, room) {
  const prefs = chatPrefs();
  const change = folders => { closeUserMenu(); saveChatPrefs({ ...prefs, folders }); };
  const entries = prefs.folders.map(folder => {
    const inside = folder.rooms.includes(room.id);
    const entry = button(folder.name, "menu-item", () => change(prefs.folders.map(other => (other.id === folder.id ? { ...other, rooms: toggled(other.rooms, room.id) } : other))));
    entry.setAttribute("role", "menuitemcheckbox");
    entry.setAttribute("aria-checked", String(inside));
    if (inside) entry.append(node("span", "menu-more", "✓"));
    return entry;
  });
  const create = button("New folder…", "menu-item", () => {
    closeUserMenu();
    formDialog("New folder", [{ label: "Name", name: "name", max: 24 }], "Create", async values => {
      const name = values.name.trim();
      if (!name) throw new Error("Enter a folder name.");
      saveChatPrefs({ ...prefs, folders: [...prefs.folders, { id: `f${Date.now()}`, name, rooms: [room.id] }] });
    });
  });
  create.setAttribute("role", "menuitem");
  menu.replaceChildren(...entries, create);
  entries[0]?.focus() ?? create.focus();
}

function tgFolderButton(item, active, unread) {
  const el = button(item.name, `tg-folder${active ? " active" : ""}`, item.action);
  el.title = item.name;
  const visual = item.visual || avatar(item.name, item.id, "nav-icon");
  el.replaceChildren(visual, node("span", "tg-folder-label", item.name));
  if (unread) el.append(badge(unread));
  if (active) el.setAttribute("aria-current", "true");
  return el;
}

function renderTelegram() {
  const prefs = chatPrefs();
  const unreadIn = filter => home.rooms.filter(room => !room.voice && !prefs.archived.includes(room.id) && filter(room)).reduce((sum, room) => sum + (room.unread_count || 0), 0);
  const customFolders = prefs.folders.map(folder => ({ id: folder.id, name: folder.name, visual: icon("folder"), unread: unreadIn(room => folder.rooms.includes(room.id)), action: () => setFolder(folder.id) }));
  const archive = prefs.archived.length ? [{ id: "archive", name: "Archive", visual: icon("archive"), unread: 0, action: () => setFolder("archive") }] : [];
  if (!["all", "direct", "archive"].includes(tgFolder) && !home.spaces.some(space => space.id === tgFolder) && !prefs.folders.some(folder => folder.id === tgFolder)) tgFolder = "all";
  if (tgFolder === "archive" && !archive.length) tgFolder = "all";
  const folders = [
    { id: "all", name: "All", visual: icon("chat"), unread: unreadIn(() => true), action: () => setFolder("all") },
    { id: "direct", name: "Direct", visual: icon("users"), unread: unreadIn(room => room.space_id === null), action: () => setFolder("direct") },
    ...home.spaces.map(space => ({ id: space.id, name: space.name, unread: unreadIn(room => room.space_id === space.id), action: () => setFolder(space.id) })),
    ...customFolders,
    ...archive,
    { id: "new", name: "New", visual: icon("plus"), unread: 0, action: () => $("create-button").click(), tool: true },
    { id: "join", name: "Join", visual: icon("enter"), unread: 0, action: () => $("join-button").click(), tool: true },
  ];
  list("tg-folders", folders, JSON.stringify([folders.map(({ id, name, unread }) => [id, name, unread]), tgFolder]), item => {
    const el = tgFolderButton(item, !item.tool && item.id === tgFolder, item.unread);
    if (item.tool) el.classList.add("tool");
    return el;
  }, "");
  const inFolder = room => {
    if (tgFolder === "archive") return prefs.archived.includes(room.id);
    if (prefs.archived.includes(room.id)) return false;
    if (tgFolder === "all") return true;
    if (tgFolder === "direct") return room.space_id === null;
    const custom = prefs.folders.find(folder => folder.id === tgFolder);
    return custom ? custom.rooms.includes(room.id) : room.space_id === tgFolder;
  };
  const rank = room => { const place = prefs.pinned.indexOf(room.id); return place < 0 ? Infinity : place; };
  const rooms = home.rooms.filter(inFolder)
    .sort((a, b) => rank(a) - rank(b) || (b.last?.created || 0) - (a.last?.created || 0) || b.id - a.id);
  const active = current?.room.id;
  const folderName = { all: "All chats", direct: "Direct", archive: "Archive" }[tgFolder] || prefs.folders.find(folder => folder.id === tgFolder)?.name || home.spaces.find(space => space.id === tgFolder)?.name;
  $("sidebar-title").textContent = folderName;
  list("tg-list", rooms, JSON.stringify([rooms, active, tgFolder, prefs, [...mutedRooms()], rooms.map(room => presenceOf(room.peer_id).status)]), item => tgRow(item, active), "No chats here yet.");
}

function setFolder(id) {
  tgFolder = id;
  renderSidebar();
}

function renderSidebar() {
  if (!home) return;
  const space = currentSpace();
  const rooms = home.rooms.filter(room => room.space_id === selectedSpace);
  const textRooms = rooms.filter(room => !room.voice);
  const voiceRooms = rooms.filter(room => room.voice);
  const directs = home.rooms.filter(room => room.space_id === null)
    .sort((a, b) => (b.last?.created || 0) - (a.last?.created || 0) || b.id - a.id);
  const active = current?.room.id;
  $("profile-name").textContent = home.user.name;
  $("profile-dot").dataset.user = String(home.user.id);
  paintPresence();
  setAvatar($("profile-avatar"), home.user.name, home.user.id, home.user.avatar);
  const unreadSpaces = new Set(home.rooms.filter(room => room.unread && !room.voice).map(room => room.space_id));
  list("space-list", home.spaces, JSON.stringify([home.spaces, selectedSpace, [...unreadSpaces]]), item => {
    const el = navButton(item.name, item.id === selectedSpace, avatar(item.name, item.id, "nav-icon"), () => openSpace(item.id), unreadSpaces.has(item.id));
    el.title = item.name;
    return el;
  }, "");
  $("home-button").classList.toggle("active", !space);
  $("home-button").classList.toggle("has-unread", unreadSpaces.has(null));
  $("sidebar-title").textContent = space ? space.name : "Direct messages";
  $("switch-button").hidden = Boolean(space);
  $("direct-section").hidden = Boolean(space);
  $("room-section").hidden = !space;
  $("voice-section").hidden = !voiceRooms.length;
  $("room-button").hidden = !canManage(space);
  const roomButton = item => {
    const row = navButton(item.name, item.id === active, icon(item.voice ? "speaker" : "hash"), () => openRoom(item.id), item.unread && !item.voice, item.unread_count, item.mentions);
    if (item.voice) row.dataset.room = item.id;
    if (item.voice) row.addEventListener("dblclick", async () => { await openRoom(item.id); joinVoice(false); });
    if (!item.voice_users?.length) return row;
    const group = node("div", "voice-channel");
    const members = node("ul", "voice-members");
    for (const person of item.voice_users) {
      const entry = node("li");
      const who = button(person.name, "voice-member", () => openProfile(person.id));
      who.dataset.user = person.id;
      who.replaceChildren(avatar(person.name, person.id, "mini", person.avatar), node("span", "", person.name));
      who.addEventListener("contextmenu", event => { event.preventDefault(); showUserMenu(event.clientX, event.clientY, person, space); });
      entry.append(who);
      members.append(entry);
    }
    group.append(row, members);
    return group;
  };
  if (space) {
    list("room-list", textRooms, JSON.stringify([textRooms, active]), roomButton, "No rooms yet.");
    list("voice-list", voiceRooms, JSON.stringify([voiceRooms, active]), roomButton, "");
  }
  list("direct-list", directs, JSON.stringify([directs, active, directs.map(room => presenceOf(room.peer_id).status)]), item => directRow(item, active), "No direct messages yet.");
  paintLayout();
}

function paintLayout() {
  const telegram = document.documentElement.dataset.layout === "telegram";
  $("tg-folders").hidden = !telegram;
  $("tg-section").hidden = !telegram;
  if (telegram) $("switch-button").hidden = false;
  if (telegram) {
    for (const id of ["direct-section", "room-section", "voice-section"]) $(id).hidden = true;
    renderTelegram();
    if (!current) setSidebar(true); // On phones the chat list is the home screen.
  }
  // The call bar sits above everything in the Telegram layout so it shows next to any chat.
  const dock = $("voice-dock");
  const slot = telegram ? $("workspace") : document.querySelector(".sidebar-bottom");
  if (dock.parentElement !== slot) {
    if (telegram) slot.insertBefore(dock, slot.querySelector(".app-layout"));
    else slot.prepend(dock);
  }
  $("nav-toggle").replaceChildren(icon(telegram ? "chevron_right" : "menu"));
}

function setSidebar(open) {
  $("sidebar").classList.toggle("open", open);
  $("nav-toggle").setAttribute("aria-expanded", String(open));
  $("nav-toggle").setAttribute("aria-label", open ? "Hide conversations" : "Show conversations");
}

function setDetails(open) {
  detailsOpen = open;
  $("details").hidden = !open || !current;
  $("details-button").setAttribute("aria-expanded", String(open && Boolean(current)));
  if (open && current) renderDetails(current);
}

async function refreshHome() {
  if (!home) return;
  if (navRefresh) return navRefresh;
  const account = home.user.id;
  const refresh = (async () => {
    try {
      const next = await api("/home");
      if (home?.user.id !== account) return;
      const previous = home;
      home = next;
      applyHome(previous, next);
      if (voiceCall && !home.rooms.some(room => room.id === voiceCall.room.id)) leaveVoice("You no longer have access to that voice room.");
      if (current) {
        const room = home.rooms.find(item => item.id === current.room.id);
        if (!room) {
          toast("You no longer have access to that conversation.");
          showWelcome();
          return;
        }
        current.room = room;
      }
      if (!currentSpace()) selectedSpace = null;
      renderSidebar();
      paintVoice();
    } catch (error) {
      if (error.status === 401) showAuth();
      else throw error;
    }
  })();
  navRefresh = refresh;
  try { await refresh; } finally { if (navRefresh === refresh) navRefresh = null; }
}

function openSpace(id) {
  if (current?.room.space_id === id) { setSidebar(false); return; }
  const room = home.rooms.find(item => item.space_id === id);
  if (room) openRoom(room.id);
}

function stopThread() {
  if (!current) return;
  const thread = current;
  current = null;
  clearTimeout(thread.retry);
  clearTimeout(thread.readTimer);
  clearTyping(thread);
  stopRecording(false);
  $("pin-bar").hidden = true;
  thread.controller.abort();
  if (thread.socket) thread.socket.close();
}

function showWelcome() {
  stopThread();
  selectedSpace = null;
  $("thread").hidden = true;
  $("welcome").hidden = false;
  $("details").hidden = true;
  paintVoice();
  status("Ready");
  renderSidebar();
}

async function openRoom(id) {
  if (current?.room.id === id) { setSidebar(false); return; }
  const room = home?.rooms.find(item => item.id === id);
  if (!room) return;
  stopThread();
  const thread = {
    room, controller: new AbortController(), items: new Map(), revision: null, older: false,
    socket: null, retry: null, delay: 500, readTimer: null, lastRead: 0,
    syncing: false, pendingSync: false, loadingOlder: false, context: null, sendPending: false, readThrough: null,
  };
  current = thread;
  selectedSpace = room.space_id;
  shareLastRoom(id);
  $("thread").hidden = false;
  $("welcome").hidden = true;
  $("thread-name").textContent = room.name;
  paintMute();
  $("thread-context").textContent = currentSpace()?.name || (room.group ? "Group" : "Direct message");
  $("thread-icon").replaceChildren(icon(room.voice ? "speaker" : room.space_id ? "hash" : "chat"));
  $("voice-stage").hidden = true;
  $("timeline").hidden = room.voice;
  $("composer").parentElement.hidden = room.voice;
  $("search-button").hidden = room.voice;
  if (room.voice) {
    setDetails(detailsOpen);
    setSidebar(false);
    renderSidebar();
    status("Ready");
    paintVoice();
    return;
  }
  $("intro-icon").replaceChildren(icon(room.space_id ? "hash" : "chat"));
  $("intro-title").textContent = room.space_id ? `#${room.name}` : room.name;
  $("intro-summary").textContent = room.topic || (room.space_id ? "This is the beginning of the room." : "This is the beginning of your direct conversation.");
  $("compose-text").placeholder = room.space_id ? `Message #${room.name}` : `Message ${room.name}`;
  $("compose-text").value = drafts.get(id)?.content || "";
  $("composer-error").textContent = "";
  $("send-button").disabled = false;
  refreshComposer();
  restoreDraft(thread);
  renderTimeline(thread);
  setDetails(detailsOpen);
  setSidebar(false);
  renderSidebar();
  paintVoice();
  paintE2e();
  status("Connecting");
  connect(thread);
  await sync(thread);
}

function connect(thread) {
  if (current !== thread) return;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}/api/rooms/${thread.room.id}/live`);
  thread.socket = socket;
  socket.addEventListener("open", () => {
    if (current !== thread) return;
    const resumed = thread.delay > 500;
    thread.delay = 500;
    status("Connected");
    if (resumed) refreshHome().catch(() => {});
    sync(thread);
    wakeOutbox();
  });
  socket.addEventListener("message", event => {
    if (current !== thread) return;
    if (event.data === "typing") { refreshTyping(thread); return; }
    if (event.data === "refresh") {
      refreshHome().then(() => { if (!$("details").hidden && current === thread) renderDetails(thread); }).catch(() => {});
    }
    sync(thread);
  });
  socket.addEventListener("close", event => {
    if (current !== thread) return;
    thread.socket = null;
    status("Reconnecting", true);
    if (event.code === 1008) refreshHome().catch(() => {});
    thread.retry = setTimeout(() => connect(thread), thread.delay);
    thread.delay = Math.min(8000, thread.delay * 2);
  });
}

function nearBottom() {
  const timeline = $("timeline");
  return timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 72;
}

function scrollBottom() {
  $("timeline").scrollTop = $("timeline").scrollHeight;
}

function scheduleRead(thread) {
  if (current !== thread || document.hidden || !nearBottom()) return;
  clearTimeout(thread.readTimer);
  thread.readTimer = setTimeout(async () => {
    if (current !== thread || document.hidden || !nearBottom()) return;
    const latest = Math.max(0, ...thread.items.keys());
    if (latest <= thread.lastRead) return;
    try {
      await api(`/rooms/${thread.room.id}/read`, "POST", { through: latest });
      thread.lastRead = latest;
      if (current !== thread) return;
      Object.assign(thread.room, { unread: false, unread_count: 0, mentions: 0 });
      renderSidebar();
    } catch { /* The next scroll or connection update can retry. */ }
  }, 300);
}

async function sync(thread) {
  if (current !== thread) return;
  if (thread.syncing || thread.loadingOlder) { thread.pendingSync = true; return; }
  thread.syncing = true;
  const path = `/rooms/${thread.room.id}`;
  try {
    do {
      thread.pendingSync = false;
      const initial = thread.revision === null;
      let payload = initial ? null : await api(`${path}/events?after=${thread.revision}`, "GET", undefined, thread.controller.signal);
      if (current !== thread) return;
      if (!initial && !payload.reset && payload.revision === thread.revision && payload.read_through === thread.readThrough) continue;
      const stick = initial || nearBottom();
      const previousNewest = Math.max(0, ...thread.items.keys());
      const reload = initial || payload.reset;
      if (reload) {
        payload = await api(`${path}/history`, "GET", undefined, thread.controller.signal);
        if (current !== thread) return;
        thread.items.clear();
        thread.older = payload.older;
      }
      const minimum = thread.older && thread.items.size ? Math.min(...thread.items.keys()) : 0;
      const changes = new Map(payload.messages.map(item => [item.id, item]));
      for (const item of payload.messages) {
        if (item.content === null) thread.items.delete(item.id);
        else if (item.id >= minimum) {
          if (!reload) countReply(thread, item);
          thread.items.set(item.id, item);
        }
      }
      for (const item of thread.items.values()) {
        const reply = changes.get(item.reply_to);
        if (reply) item.reply_preview = reply.content === null ? null : (reply.content || reply.file?.name)?.slice(0, 120);
      }
      if (reload) loadPins(thread);
      else applyPins(thread, payload.messages);
      if (thread.typingNames?.length) refreshTyping(thread);
      thread.revision = payload.revision;
      thread.readThrough = payload.read_through;
      renderTimeline(thread);
      if (stick) scrollBottom();
      scheduleRead(thread);
      if (!initial && payload.messages.some(item => item.id > previousNewest)) {
        refreshHome().catch(() => {});
        if (payload.messages.some(item => item.id > previousNewest && item.user.id !== home.user.id)) {
          $("announce").textContent = `New message in ${thread.room.name}.`;
        }
      }
    } while (thread.pendingSync && current === thread);
  } catch (error) {
    if (current !== thread || error.name === "AbortError") return;
    if (error.status === 401) showAuth();
    else if (error.status === 404) refreshHome().catch(() => {});
    else status("Reconnecting", true);
  } finally { thread.syncing = false; }
}

async function olderMessages(thread) {
  if (thread !== current || !thread.older || !thread.items.size || thread.syncing || thread.loadingOlder) return;
  const control = $("older-button");
  control.disabled = true;
  thread.loadingOlder = true;
  try {
    const before = Math.min(...thread.items.keys());
    const data = await api(`/rooms/${thread.room.id}/history?before=${before}`, "GET", undefined, thread.controller.signal);
    if (thread !== current) return;
    const timeline = $("timeline");
    const height = timeline.scrollHeight;
    const scroll = timeline.scrollTop;
    for (const item of data.messages) thread.items.set(item.id, item);
    thread.older = data.older;
    renderTimeline(thread);
    timeline.scrollTop = scroll + timeline.scrollHeight - height;
  } catch (error) {
    if (error.name !== "AbortError") toast(error.message);
  } finally {
    thread.loadingOlder = false;
    control.disabled = false;
    sync(thread);
  }
}

let openActions = null; // message whose actions are shown on touch screens

function messageRow(thread, item, grouped) {
  const entry = node("li", grouped ? "message grouped" : "message");
  entry.dataset.id = item.id;
  entry.tabIndex = -1;
  const body = node("div", "message-body");
  const byline = node("div", "message-byline");
  const stamp = new Date(item.created * 1000);
  if (grouped) entry.setAttribute("aria-label", `Message from ${item.user.name} at ${timeFormat.format(stamp)}`);
  const time = node("time", "", timeFormat.format(stamp));
  time.dateTime = stamp.toISOString();
  byline.append(button(item.user.name, "message-author", () => openProfile(item.user.id)), time);
  if (item.edited) byline.append(node("span", "edited", "edited"));
  if (!thread.room.space_id && item.user.id === home.user.id) {
    const read = thread.readThrough >= item.id;
    byline.append(node("span", "send-state", read ? "Read" : "Sent"));
  }
  body.append(byline);
  if (item.forwarded) body.append(node("div", "forwarded", `Forwarded from ${item.forwarded}`));
  if (item.reply_to) {
    const parent = thread.items.get(item.reply_to);
    const preview = button("Go to original message", "reply-preview", () => jumpTo(item.reply_to), "reply");
    preview.append(node("span", "", parent?.content || item.reply_preview || "Original message unavailable"));
    body.append(preview);
  }
  if (item.content) {
    const copy = node("div", "message-copy");
    copy.append(formatText(item.content, item.mentions));
    body.append(copy);
    if (!e2eEncrypted(thread.room)) addLinkCard(body, item.content);
  }
  if (item.replies > 0) body.append(button(`${item.replies} ${item.replies === 1 ? "reply" : "replies"}`, "thread-link", () => openThread(thread, item)));
  if (item.file) body.append(attachmentCard(thread.room.id, item));
  const chips = reactionChips(thread, item);
  if (chips) body.append(chips);
  const actions = node("div", "message-actions");
  const reactButton = button("Add reaction", "small-icon", event => openReactionPicker(thread, item, event.currentTarget), "smile");
  reactButton.dataset.picker = "1";
  if (item.mentions?.includes(home.user.handle) && item.user.id !== home.user.id) entry.classList.add("mentioned");
  actions.append(
    button("Reply to message", "small-icon", () => setContext("reply", item), "reply"),
    reactButton,
    ...(e2eEncrypted(thread.room) || item.undecryptable ? [] : [button("Forward message", "small-icon", () => forwardMessage(thread, item), "forward")]),
  );
  if (!thread.room.space_id || canManage(currentSpace())) {
    actions.append(button(item.pinned ? "Unpin message" : "Pin message", "small-icon", () => pinMessage(thread, item), "pin"));
  }
  const own = item.user.id === home.user.id;
  entry.classList.toggle("own", own);
  if (own) actions.append(button("Edit message", "small-icon", () => setContext("edit", item), "edit"));
  if (own || canManage(currentSpace())) actions.append(button("Delete message", "small-icon", () => confirmDelete(thread, item), "trash"));
  const user = item.user.id === home.user.id ? home.user : item.user;
  const portrait = button(`Open profile for ${user.name}`, "message-portrait", () => openProfile(user.id));
  portrait.setAttribute("aria-label", `Open profile for ${user.name}`);
  portrait.replaceChildren(avatar(user.name, user.id, "", user.avatar));
  if (openActions === item.id) entry.classList.add("actions-open");
  entry.addEventListener("click", event => {
    if (!matchMedia("(pointer: coarse)").matches || event.target.closest("button, a, input, textarea, .voice-player")) return;
    const open = openActions !== item.id;
    document.querySelectorAll(".message.actions-open").forEach(row => row.classList.remove("actions-open"));
    openActions = open ? item.id : null;
    entry.classList.toggle("actions-open", open);
  });
  entry.append(portrait, body, actions);
  entry.addEventListener("keydown", event => {
    if (event.target !== entry || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "r") { event.preventDefault(); setContext("reply", item); }
    if (event.key === "e" && own) { event.preventDefault(); setContext("edit", item); }
    if (event.key === "Escape") $("compose-text").focus();
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? "nextElementSibling" : "previousElementSibling";
      let next = entry[direction];
      if (next?.classList.contains("day-divider")) next = next[direction];
      next?.focus();
    }
  });
  return entry;
}

function attachmentCard(room, item) {
  const file = item.file;
  if (file.voice_seconds) return voicePlayer(room, item);
  const path = `/api/rooms/${room}/messages/${item.id}/file`;
  const card = node("div", "attachment-card");
  if (file.image_type) {
    const image = node("img", "attachment-preview");
    image.alt = file.name;
    image.src = `${path}?preview=true`;
    image.loading = "lazy";
    image.addEventListener("error", () => { image.hidden = true; });
    card.append(image);
  }
  const link = node("a", "attachment-download", file.name);
  link.href = path;
  link.download = file.name;
  link.setAttribute("aria-label", `Download ${file.name}`);
  const size = file.size < 1024 ? `${file.size} B` : file.size < 1024 * 1024
    ? `${(file.size / 1024).toFixed(1)} KiB` : `${(file.size / (1024 * 1024)).toFixed(1)} MiB`;
  link.prepend(icon("update"));
  card.append(link, node("span", "attachment-size", size));
  return card;
}

function renderTimeline(thread) {
  if (current !== thread) return;
  const list = $("messages");
  const focus = document.activeElement;
  const focusedRow = focus?.closest(".message");
  const focusedLabel = focusedRow && focus.getAttribute("aria-label");
  const output = document.createDocumentFragment();
  const messages = [...thread.items.values()].sort((a, b) => a.id - b.id);
  let date;
  let previous;
  for (const item of messages) {
    const next = dateFormat.format(new Date(item.created * 1000));
    if (next !== date) {
      output.append(node("li", "day-divider", next));
      date = next;
      previous = null;
    }
    const grouped = Boolean(previous && previous.user.id === item.user.id && item.created - previous.created < 420 && !item.reply_to && !item.edited);
    output.append(messageRow(thread, item, grouped));
    previous = item;
  }
  for (const entry of pendingMessages(thread)) output.append(pendingRow(entry));
  $("older-wrap").hidden = !thread.older;
  $("room-intro").hidden = thread.older;
  list.replaceChildren(output);
  if (focusedLabel) {
    const replacement = [...list.querySelectorAll(`[data-id="${focusedRow.dataset.id}"] button`)]
      .find(el => el.getAttribute("aria-label") === focusedLabel);
    replacement?.focus({ preventScroll: true });
  }
}

function jumpTo(id) {
  const row = $("messages").querySelector(`[data-id="${id}"]`);
  if (!row) {
    toast("This message is outside the loaded history.");
    return;
  }
  row.scrollIntoView({ block: "center" });
  row.classList.add("mark");
  setTimeout(() => row.classList.remove("mark"), 2200);
}

function resizeComposer() {
  const input = $("compose-text");
  input.rows = 1;
  const currentLines = Math.round((input.scrollHeight - 16) / 20.3);
  input.rows = Math.max(1, Math.min(5, currentLines));
}

function refreshComposer() {
  const context = current?.context;
  const file = context?.type === "edit" ? null : drafts.get(current?.room.id)?.file;
  $("attachment-draft").hidden = !file;
  $("attachment-draft-name").textContent = file?.name || "";
  $("attach-button").disabled = $("record-button").disabled = $("schedule-button").disabled = context?.type === "edit";
  $("composer-context").hidden = !context;
  $("composer-context-text").textContent = !context ? "" : context.type === "edit"
    ? "Editing your message"
    : `Replying to ${context.item.user.name}`;
  $("send-label").textContent = context?.type === "edit" ? "Save" : "Send";
  resizeComposer();
}

function setContext(type, item) {
  if (!current || current.sendPending) return;
  current.context = { type, item };
  if (type === "edit") $("compose-text").value = item.content;
  else $("compose-text").value = drafts.get(current.room.id)?.content || "";
  refreshComposer();
  $("compose-text").focus();
}

function clearContext() {
  if (!current || current.sendPending) return;
  const editing = current.context?.type === "edit";
  current.context = null;
  if (editing) $("compose-text").value = drafts.get(current.room.id)?.content || "";
  refreshComposer();
}

async function sendMessage(event) {
  event.preventDefault();
  const thread = current;
  const content = $("compose-text").value.trim();
  const context = thread?.context;
  const draft = drafts.get(thread?.room.id);
  const file = context?.type === "edit" ? null : draft?.file;
  if (!thread || thread.sendPending || (!content && !file)) return;
  thread.sendPending = true;
  $("send-button").disabled = true;
  $("composer-error").textContent = "";
  const path = `/rooms/${thread.room.id}/messages`;
  try {
    const sealed = await e2eSeal(thread.room, content);
    if (context?.type === "edit") {
      await api(`${path}/${context.item.id}`, "PATCH", { content: sealed });
    } else {
      const replyTo = context?.item.id ?? null;
      await enqueueMessage(thread.room.id, home.user.id, sealed, replyTo, file);
      if (drafts.get(thread.room.id) === draft) drafts.delete(thread.room.id);
      saveDraft(thread.room, "");
      wakeOutbox();
    }
    thread.context = null;
    if (thread !== current) return;
    $("compose-text").value = drafts.get(thread.room.id)?.content || "";
    refreshComposer();
    if (context?.type === "edit") await sync(thread);
    else { renderTimeline(thread); scrollBottom(); }
  } catch (error) {
    if (current === thread) $("composer-error").textContent = context?.type === "edit" || error.message.includes("encryption")
      ? error.message : "Cyrus could not save this message on this device. Try sending again.";
  } finally {
    thread.sendPending = false;
    if (current === thread) {
      $("send-button").disabled = false;
      $("compose-text").focus();
    }
  }
}

function dialog(title, children, presentation = "") {
  $("dialog-title").textContent = title;
  $("dialog").className = presentation;
  $("dialog-content").replaceChildren(...children);
  if (! $("dialog").open) $("dialog").showModal();
}

function formDialog(title, fields, label, action, description, extra = []) {
  const form = node("form");
  if (description) form.append(node("p", "dialog-description", description));
  for (const field of fields) {
    if (field.options) {
      form.append(profileChoice(field.label, field.name, field.options[0][0], field.options));
      continue;
    }
    const wrapper = node("label", "", field.label);
    const input = node("input");
    input.name = field.name;
    input.maxLength = field.max || 160;
    input.required = !field.optional;
    input.placeholder = field.placeholder || "";
    input.value = field.value || "";
    input.autocomplete = "off";
    if (field.type) input.type = field.type;
    if (field.pattern) input.pattern = field.pattern;
    wrapper.append(input);
    form.append(wrapper);
  }
  const error = node("p", "form-error");
  error.setAttribute("role", "alert");
  const submit = node("button", "primary", label);
  submit.type = "submit";
  const actions = node("div", "dialog-buttons");
  actions.append(...extra, submit);
  form.append(error, actions);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      await action(Object.fromEntries(new FormData(form)));
      if ($("dialog-content").contains(form)) $("dialog").close();
    } catch (failure) { error.textContent = failure.message; }
    finally { submit.disabled = false; }
  });
  dialog(title, [form]);
  (form.querySelector("input") || submit).focus();
}

function confirmDelete(thread, item) {
  formDialog("Delete message?", [], "Delete message", async () => {
    await api(`/rooms/${thread.room.id}/messages/${item.id}`, "DELETE");
    if (thread.context?.item.id === item.id && current === thread) clearContext();
    await sync(thread);
  }, "This removes the message for everyone in the conversation.",
  [button("Cancel", "secondary", () => $("dialog").close())]);
}

function actionRow(label, symbol, action) {
  const row = node("button", "action-row");
  row.type = "button";
  row.append(icon(symbol), node("span", "action-label", label), icon("chevron_right"));
  row.addEventListener("click", action);
  return row;
}

async function renderDetails(thread) {
  if (!current || current !== thread || $("details").hidden) return;
  const space = currentSpace();
  const about = node("section", "detail-block");
  about.append(node("h3", "", space ? "About this room" : thread.room.group ? "About this group" : "About this chat"),
    node("p", "detail-copy", thread.room.topic || (space ? "No topic has been set." : thread.room.group ? "Only the people listed here can see this group." : `Only you and ${thread.room.name} can see this conversation.`)));
  $("details-content").replaceChildren(about);
  const actions = node("div", "action-list");
  if (!thread.room.voice) {
    actions.append(actionRow("Shared files", "file", () => showSharedFiles(thread)), actionRow("Scheduled messages", "clock", showScheduled));
  }
  about.append(actions);
  if (!space) {
    if (thread.room.group) groupDetails(thread, about);
    if (thread.room.peer_id) actions.append(actionRow("View profile", "users", () => openProfile(thread.room.peer_id)));
    return;
  }
  const block = node("section", "detail-block");
  const access = node("div", "access-line");
  access.append(node("span", `role-chip role-${space.role}`, space.role), node("p", "detail-copy", ({
    owner: "Manage rooms, invitations, members and exports.",
    moderator: "Manage rooms and invitations, and moderate messages.",
    member: "Read, post and react in community rooms.",
  })[space.role]));
  block.append(node("h3", "", "Your access"), access);
  const tools = node("div", "action-list");
  if (canManage(space)) tools.append(actionRow("Create invitation", "link", () => invite(space)), actionRow("Banned people", "ban", () => showBans(space)));
  if (space.role === "owner") {
    const link = node("a", "action-row");
    link.href = `/api/spaces/${space.id}/export`;
    link.download = "";
    link.append(icon("update"), node("span", "action-label", "Export community"));
    tools.append(link);
  }
  if (tools.children.length) block.append(tools);
  $("details-content").append(block);
  try {
    const members = await api(`/spaces/${space.id}/members`);
    if (!block.isConnected || current !== thread) return;
    const roster = node("section", "detail-block");
    roster.append(node("h3", "", `Members · ${members.length}`));
    for (const member of members) {
      const row = node("div", "member-row");
      const meta = node("div", "member-meta");
      meta.append(button(member.user.name, "member-label member-name", () => openProfile(member.user.id)), node("span", "member-role", member.timeout ? `${member.role} · timed out` : member.role));
      row.append(avatarWithStatus(member.user.name, member.user.id, "mini", member.user.avatar), meta);
      if (member.user.id !== home.user.id) {
        row.append(button(`Message ${member.user.name}`, "small-icon", () => openDirect(member.user.handle), "chat"));
        if (member.role !== "owner" && (space.role === "owner" || (space.role === "moderator" && member.role === "member"))) {
          row.append(button(`Manage ${member.user.name}`, "small-icon", () => manageMember(space, member), "edit"));
        }
      }
      roster.append(row);
    }
    $("details-content").append(roster);
  } catch (error) {
    if (block.isConnected) block.append(node("p", "form-error", error.message));
  }
}

function showSharedFiles(thread) {
  const content = node("div", "shared-files");
  const status = node("p", "detail-copy");
  status.setAttribute("role", "status");
  let before;
  const more = button("Load older files", "secondary", load);
  more.hidden = true;
  async function load() {
    more.disabled = true;
    status.textContent = "Loading files…";
    try {
      const path = `/rooms/${thread.room.id}/files`;
      const page = await api(before ? `${path}?before=${before}` : path);
      if (!content.isConnected) return;
      for (const message of [...page.messages].reverse()) {
        content.append(attachmentCard(thread.room.id, message));
      }
      if (page.messages.length) before = page.messages[0].id;
      status.textContent = before ? "" : "No files have been shared in this conversation.";
      more.hidden = !page.older;
    } catch (error) {
      status.textContent = error.message;
      more.hidden = false;
    } finally { more.disabled = false; }
  }
  dialog("Shared files", [content, status, more]);
  load();
}

function createCommunity() {
  formDialog("Create a community", [{ name: "name", label: "Community name", max: 60, placeholder: "e.g. Studio North" }],
    "Create community", async data => {
      const result = await api("/spaces", "POST", data);
      await refreshHome();
      await openRoom(result.room_id);
    }, "Your community starts with a general room. Invite others from the room details.");
}

function joinCommunity() {
  formDialog("Join a community", [{ name: "code", label: "Invitation code", max: 32, pattern: "[A-Fa-f0-9]{32}", placeholder: "Paste a 32-character code" }],
    "Join community", async data => {
      const result = await api("/spaces/join", "POST", data);
      await refreshHome();
      await openRoom(result.room_id);
    }, "Ask a community owner or moderator for an invitation.");
}

function createRoom() {
  const space = currentSpace();
  if (!canManage(space)) return;
  formDialog("Create a room", [
    { name: "kind", label: "Room type", options: [["text", "Text"], ["voice", "Voice"]] },
    { name: "name", label: "Room name", max: 40, pattern: "[a-z0-9\\-]+", placeholder: "e.g. project-notes" },
    { name: "topic", label: "Topic (optional)", optional: true, placeholder: "What is this room for?" },
  ], "Create room", async data => {
    const { kind, ...room } = data;
    const result = await api(`/spaces/${space.id}/rooms`, "POST", { ...room, voice: kind === "voice" });
    await refreshHome();
    await openRoom(result.room_id);
  });
}

async function openDirect(handle) {
  try {
    const result = await api("/direct", "POST", { handle });
    await refreshHome();
    await openRoom(result.room_id);
  } catch (error) { toast(error.message); }
}

function directMessage() {
  formDialog("New direct message", [{ name: "handle", label: "Cyrus handle", max: 24, placeholder: "e.g. alex" }],
    "Open conversation", async data => {
      const result = await api("/direct", "POST", data);
      await refreshHome();
      await openRoom(result.room_id);
    }, "Enter the handle of someone on this Cyrus instance.");
}

async function invite(space) {
  try {
    const result = await api(`/spaces/${space.id}/invite`, "POST", {});
    const note = node("p", "", `Share this code with someone on this Cyrus instance. It expires on ${dateFormat.format(new Date(result.expires * 1000))}.`);
    const label = node("label", "field-label", "Invitation code");
    const field = node("input");
    field.value = result.code;
    field.readOnly = true;
    label.append(field);
    const actions = node("div", "dialog-buttons");
    actions.append(button("Copy code", "primary", async () => {
      try { await navigator.clipboard.writeText(result.code); toast("Invitation copied."); }
      catch { field.select(); toast("Copy the selected invitation code."); }
    }));
    dialog("Invite to community", [note, label, actions]);
    field.select();
  } catch (error) { toast(error.message); }
}

function manageMember(space, member) {
  const form = node("form");
  const desc = node("p", "dialog-description", `@${member.user.handle} · ${member.role}`);
  form.append(desc);
  let select;
  if (space.role === "owner") {
    const field = node("div", "field-label");
    const label = node("label", "", "Role");
    label.htmlFor = "member-role-select";
    label.className = "standalone-label";
    select = node("select");
    select.id = label.htmlFor;
    for (const role of ["member", "moderator"]) {
      const option = node("option", "", role[0].toUpperCase() + role.slice(1));
      option.value = role;
      select.append(option);
    }
    select.value = member.role;
    field.append(label, select);
    form.append(field);
  }
  const error = node("p", "form-error");
  error.setAttribute("role", "alert");
  const actions = node("div", "dialog-buttons");
  if (select) {
    const save = node("button", "primary", "Save role");
    save.type = "submit";
    actions.append(save);
  }
  const route = `/spaces/${space.id}/members/${member.user.id}`;
  const finish = async () => {
    $("dialog").close();
    await refreshHome();
    if (current) renderDetails(current);
  };
  actions.prepend(button("Remove access", "secondary danger", () => {
    formDialog(`Remove ${member.user.name}?`, [], "Remove access", async () => {
      await api(route, "DELETE");
      await finish();
    }, "They will lose access to this community. Existing invitation codes will also expire.",
    [button("Cancel", "secondary", () => manageMember(space, member))]);
  }));
  const back = () => manageMember(space, member);
  actions.prepend(
    button("Ban", "secondary danger", () => formDialog(`Ban ${member.user.name}?`, [], "Ban", async () => {
      await api(`${route}/ban`, "POST", {});
      await finish();
    }, "They lose access now and cannot rejoin with an invitation until a moderator lifts the ban.", [button("Cancel", "secondary", back)])),
    button(member.timeout ? "Change timeout" : "Timeout", "secondary", () => formDialog(`Timeout ${member.user.name}`, [
      { name: "minutes", label: "Duration", options: [["5", "5 minutes"], ["60", "1 hour"], ["1440", "1 day"], ["10080", "7 days"], ["0", "Lift timeout"]] },
    ], "Apply", async values => {
      await api(`${route}/timeout`, "POST", { minutes: Number(values.minutes) });
      await finish();
    }, "They can read but not post in this community's rooms until it ends.", [button("Cancel", "secondary", back)])),
  );
  form.append(error, actions);
  form.addEventListener("submit", async e => {
    e.preventDefault();
    if (!select) return;
    try { await api(route, "PATCH", { role: select.value }); await finish(); }
    catch (failure) { error.textContent = failure.message; }
  });
  dialog("Manage member", [form]);
}

function showSearch() {
  const thread = current;
  if (!thread) return;
  const form = node("form");
  const label = node("label", "", "Search");
  const scope = node("select");
  scope.setAttribute("aria-label", "Search where");
  for (const [value, name] of [["here", "This conversation"], ["all", "All conversations"]]) scope.append(Object.assign(node("option", "", name), { value }));
  const query = node("input");
  query.maxLength = 120;
  query.required = true;
  query.type = "search";
  label.append(scope, query);
  const submit = node("button", "primary", "Search");
  submit.type = "submit";
  const results = node("div", "search-results");
  results.setAttribute("aria-live", "polite");
  form.append(label, submit, results);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!query.value.trim()) return;
    submit.disabled = true;
    try {
      const everywhere = scope.value === "all";
      const found = await api(everywhere ? `/search?q=${encodeURIComponent(query.value.trim())}` : `/rooms/${thread.room.id}/search?q=${encodeURIComponent(query.value.trim())}`);
      // Encrypted messages are searched here, in the messages already loaded, because the server cannot read them.
      const needle = query.value.trim().toLowerCase();
      const local = directPeer(thread.room) && !everywhere ? [...thread.items.values()].filter(item => item.content?.toLowerCase().includes(needle) && !found.some(match => match.id === item.id)) : [];
      const matches = [...found, ...local].sort((a, b) => b.id - a.id);
      results.replaceChildren();
      if (!matches.length) results.append(node("p", "dialog-description", "No matching messages."));
      for (const match of matches) {
        const element = button("", "search-result", () => {
          $("dialog").close();
          if (match.room_id !== thread.room.id) { openRoom(match.room_id).then(() => { if (current?.room.id === match.room_id) jumpTo(match.id); }); return; }
          if (current !== thread) return;
          if (!thread.items.has(match.id)) {
            formDialog("Message", [], "Close", async () => {},
              `${match.user.name} · ${dateFormat.format(new Date(match.created * 1000))}\n${match.content}`);
          } else jumpTo(match.id);
        });
        const where = everywhere ? `${roomById(match.room_id)?.name || "Conversation"} · ` : "";
        element.append(node("strong", "", `${where}${match.user.name} · ${dateFormat.format(new Date(match.created * 1000))}`),
          node("span", "", (match.content || match.file?.name || "").slice(0, 170)));
        results.append(element);
      }
    } catch (error) { results.replaceChildren(node("p", "form-error", error.message)); }
    finally { submit.disabled = false; }
  });
  dialog("Search messages", [form]);
  query.focus();
}

// A server started with CYRUS_JOIN_CODE only lets invited people create accounts.
fetch("/health").then(response => response.json()).then(info => { joinRequired = Boolean(info.join_code); changeAuth(authMode); }).catch(() => {});
$("sign-in-tab").addEventListener("click", () => changeAuth("login"));
$("register-tab").addEventListener("click", () => changeAuth("register"));
$("auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("auth-error").textContent = "";
  $("auth-submit").disabled = true;
  const mode = authMode;
  try {
    const form = Object.fromEntries(new FormData(event.currentTarget));
    await api(`/${mode}`, "POST", form);
    e2ePassword = form.password;
    await launch();
  } catch (error) { $("auth-error").textContent = error.message; }
  finally { e2ePassword = null; $("auth-submit").disabled = false; }
});
$("home-button").addEventListener("click", showWelcome);
$("profile-button").addEventListener("click", () => { if (home) openProfile(home.user.id); });
$("settings-button").addEventListener("click", () => showSettings("profile"));
$("switch-button").addEventListener("click", quickSwitch);
$("join-button").addEventListener("click", joinCommunity);
$("create-button").addEventListener("click", createCommunity);
$("room-button").addEventListener("click", createRoom);
$("direct-button").addEventListener("click", directMessage);
$("group-button").addEventListener("click", newGroup);
$("call-button").addEventListener("click", () => joinVoice(false));
$("nav-toggle").addEventListener("click", () => setSidebar(!$("sidebar").classList.contains("open")));
document.querySelector(".app-layout").addEventListener("click", event => { if (event.target === event.currentTarget) setSidebar(false); });
$("details-button").addEventListener("click", () => setDetails(!detailsOpen));

// Telegram layout: details and the notification switch live behind a three-dot button.
$("more-button").addEventListener("click", () => {
  if (!current) return;
  const box = $("more-button").getBoundingClientRect();
  const { menu, add } = contextMenu();
  add(detailsOpen ? "Hide details" : "Conversation details", () => setDetails(!detailsOpen));
  add(mutedRooms().has(current.room.id) ? "Unmute notifications" : "Mute notifications", () => toggleMute(current.room.id));
  openContextMenu(menu, box.right - 210, box.bottom + 4);
});

// Telegram layout: drag the border between the chat list and the chat to size the list. The width is kept on this device.
const listWidth = { min: 260, max: 560, key: "cyrus.listwidth" };
function setListWidth(width, save = true) {
  const room = innerWidth - 420 - ($("details").hidden ? 0 : $("details").offsetWidth);
  const value = Math.round(Math.max(listWidth.min, Math.min(listWidth.max, room, width)));
  document.documentElement.style.setProperty("--list-width", `${value}px`);
  $("list-resizer").setAttribute("aria-valuenow", String(value));
  if (save) storeJson(listWidth.key, value);
}
setListWidth(storedJson(listWidth.key, 312), false);
$("list-resizer").addEventListener("pointerdown", event => {
  event.preventDefault();
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  handle.classList.add("dragging");
  const left = $("workspace").querySelector(".app-layout").getBoundingClientRect().left;
  const move = move => setListWidth(move.clientX - left);
  const stop = () => { handle.classList.remove("dragging"); handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", stop); handle.removeEventListener("pointercancel", stop); };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
});
$("list-resizer").addEventListener("dblclick", () => setListWidth(312));
$("list-resizer").addEventListener("keydown", event => {
  const step = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
  if (step) { event.preventDefault(); setListWidth(Number($("list-resizer").getAttribute("aria-valuenow")) + step); }
});
$("close-details").addEventListener("click", () => setDetails(false));
$("dialog-close").addEventListener("click", () => $("dialog").close());
$("search-button").addEventListener("click", showSearch);
$("older-button").addEventListener("click", () => { if (current) olderMessages(current); });
$("cancel-context").addEventListener("click", clearContext);
$("timeline").addEventListener("scroll", () => { if (current) scheduleRead(current); });
$("composer").addEventListener("submit", sendMessage);
// On phones the paperclip opens a sheet of attachment kinds; on larger screens it opens the file picker directly.
function pickFile(accept) {
  $("attachment-input").accept = accept;
  $("attachment-input").click();
}

function draftText(text) {
  const field = $("compose-text");
  field.value = field.value ? `${field.value}\n${text}` : text;
  field.dispatchEvent(new Event("input"));
  field.focus();
}

function sharePlace() {
  if (!navigator.geolocation) { toast("This device cannot share a location."); return; }
  toast("Finding your location…");
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    const lat = coords.latitude.toFixed(5), lon = coords.longitude.toFixed(5);
    draftText(`📍 https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`);
  }, () => toast("Allow location access to share where you are."), { enableHighAccuracy: true, timeout: 15000 });
}

function takePhoto() {
  if (!navigator.mediaDevices) { toast("This device cannot open the camera."); return; }
  navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } }).then(stream => {
    const video = node("video", "camera-preview");
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    video.play();
    const stop = () => stream.getTracks().forEach(track => track.stop());
    $("dialog").addEventListener("close", stop, { once: true });
    const shoot = button("Take photo", "primary", () => {
      const canvas = node("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      canvas.toBlob(blob => {
        stop();
        $("dialog").close();
        if (blob) attachFile(new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg" }));
      }, "image/jpeg", 0.9);
    });
    const actions = node("div", "dialog-buttons");
    actions.append(shoot);
    dialog("Camera", [video, actions]);
  }, () => toast("Allow camera access to take a photo."));
}

async function shareContact() {
  const people = home.rooms.filter(room => room.space_id === null && !room.group && room.peer_id);
  if (!people.length) { toast("Start a direct chat first, then you can share that person."); return; }
  const rows = people.map(room => button(room.name, "secondary contact-row", async () => {
    try {
      const { user } = await api(`/profiles/${room.peer_id}`);
      $("dialog").close();
      draftText(`👤 ${user.name} · @${user.handle}`);
    } catch { toast("Could not load that contact."); }
  }));
  const list = node("div", "contact-list");
  list.append(...rows);
  dialog("Share a contact", [list]);
}

function attachSheet() {
  const choices = [
    ["Gallery", "photo", () => pickFile("image/*,video/*")],
    ["File", "file", () => pickFile("")],
    ["Camera", "photocam", takePhoto],
    ["Location", "place", sharePlace],
    ["Contact", "person", shareContact],
  ];
  const grid = node("div", "attach-grid");
  for (const [label, symbol, action] of choices) {
    const choice = button(label, "attach-choice", () => { $("dialog").close(); action(); });
    choice.replaceChildren(icon(symbol), node("span", "", label));
    grid.append(choice);
  }
  dialog("Attach", [grid], "sheet");
}

$("attach-button").addEventListener("click", () => {
  if (matchMedia("(max-width: 600px)").matches) attachSheet();
  else pickFile("");
});
function attachFile(file) {
  if (!current || !file || current.context?.type === "edit") return;
  $("composer-error").textContent = "";
  if (file.size > MAX_ATTACHMENT) {
    $("composer-error").textContent = "Files can be up to 16 MiB.";
    return;
  }
  drafts.set(current.room.id, { ...drafts.get(current.room.id), file });
  refreshComposer();
}

$("attachment-input").addEventListener("change", event => {
  const file = event.target.files[0];
  event.target.value = "";
  attachFile(file);
});

// Dropping a file on the window attaches it to the conversation that is open. The default is always cancelled
// so the browser never navigates away to the dropped file.
{
  let depth = 0;
  const carriesFiles = event => [...(event.dataTransfer?.types || [])].includes("Files");
  const canAttach = () => Boolean(current && !current.room.voice && current.context?.type !== "edit" && !$("workspace").hidden);
  const hide = () => { depth = 0; $("drop-overlay").hidden = true; };
  addEventListener("dragenter", event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth++;
    if (canAttach()) {
      $("drop-overlay-name").textContent = current.room.space_id ? `#${current.room.name}` : current.room.name;
      $("drop-overlay").hidden = false;
    }
  });
  addEventListener("dragover", event => { if (carriesFiles(event)) { event.preventDefault(); event.dataTransfer.dropEffect = canAttach() ? "copy" : "none"; } });
  addEventListener("dragleave", event => { if (carriesFiles(event) && --depth <= 0) hide(); });
  addEventListener("drop", event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    hide();
    if (!canAttach()) { toast("Open a text conversation to attach a file."); return; }
    const files = [...event.dataTransfer.files];
    if (files.length > 1) toast("Only one file can be attached at a time. Using the first.");
    attachFile(files[0]);
    $("compose-text").focus();
  });
}
$("remove-attachment").addEventListener("click", () => {
  if (!current) return;
  drafts.set(current.room.id, { ...drafts.get(current.room.id), file: null });
  refreshComposer();
  $("attach-button").focus();
});

for (const [action, listener] of Object.entries({ create: createCommunity, join: joinCommunity, direct: directMessage })) {
  $("welcome").querySelector(`[data-action="${action}"]`).addEventListener("click", listener);
}
$("compose-text").addEventListener("input", () => {
  if (!current) return;
  resizeComposer();
  if (current.context?.type !== "edit") {
    const previous = drafts.get(current.room.id);
    drafts.set(current.room.id, { ...previous, content: $("compose-text").value });
    scheduleDraft(current.room, $("compose-text").value);
  }
});
$("compose-text").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $("composer").requestSubmit();
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && home) {
    refreshHome().catch(() => {});
    if (current) { sync(current); scheduleRead(current); }
  }
});
window.addEventListener("online", () => { if (current) sync(current); wakeOutbox(); });
let hiddenTicks = 0;
// Hidden windows still poll (every 4th tick) so notifications and presence keep working.
setInterval(() => { if (home && (!document.hidden || ++hiddenTicks % 4 === 0)) refreshHome().catch(() => {}); }, 8000);
initExperience();
initVoice();
initChat();
initPresence();
launch();
