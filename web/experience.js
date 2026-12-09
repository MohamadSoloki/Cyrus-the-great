"use strict";

const appearanceKey = "cyrus.appearance.v2";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
function readAppearance() {
  const defaults = { theme: "system", density: "cozy", size: "medium" };
  try {
    const saved = JSON.parse(localStorage.getItem(appearanceKey));
    if (["system", "light", "dark"].includes(saved?.theme)) defaults.theme = saved.theme;
    if (["cozy", "compact"].includes(saved?.density)) defaults.density = saved.density;
    if (["small", "medium", "large"].includes(saved?.size)) defaults.size = saved.size;
  } catch { /* The browser may disable local preferences. */ }
  return defaults;
}

let appearance = readAppearance();
let experienceRequest = 0;
const profilePreviews = new Set();

function applyAppearance() {
  const theme = appearance.theme === "system" ? (systemDark.matches ? "dark" : "light") : appearance.theme;
  Object.assign(document.documentElement.dataset, { theme, density: appearance.density, chatSize: appearance.size });
}

function setAppearance(key, value) {
  const stick = current && nearBottom();
  appearance = { ...appearance, [key]: value };
  try { localStorage.setItem(appearanceKey, JSON.stringify(appearance)); } catch {}
  applyAppearance();
  if (stick) scrollBottom();
}

function optionGroup(key, title, choices, description) {
  const group = node("fieldset", "preference-group");
  group.append(node("legend", "", title));
  if (description) group.append(node("p", "preference-copy", description));
  const options = node("div", "preference-options");
  for (const [value, label, summary] of choices) {
    const control = node("label", "preference-option");
    const input = node("input");
    input.type = "radio";
    input.name = key;
    input.value = value;
    input.checked = appearance[key] === value;
    input.addEventListener("change", () => { if (input.checked) setAppearance(key, value); });
    const body = node("span", "preference-option-body");
    body.append(node("strong", "", label));
    if (summary) body.append(node("span", "", summary));
    control.append(input, body);
    options.append(control);
  }
  group.append(options);
  return group;
}

function appearancePanel() {
  const panel = node("section", "settings-section");
  panel.append(
    node("h3", "", "Appearance"),
    optionGroup("theme", "Theme", [["light", "Light", "Bright surfaces"], ["dark", "Dark", "Low-light surfaces"], ["system", "System", "Follow your device"]]),
    optionGroup("density", "Message layout", [["cozy", "Cozy", "Avatars and more space"], ["compact", "Compact", "Tighter text without avatars"]]),
    optionGroup("size", "Chat text size", [["small", "Small"], ["medium", "Default"], ["large", "Large"]]),
    node("p", "preference-copy", "Appearance changes apply immediately and are saved in this browser."),
  );
  return panel;
}

function profileImage(id, kind, revision) {
  return `/api/profiles/${Number(id)}/${kind}?v=${encodeURIComponent(revision)}`;
}

function renderProfileCard(profile, previews = {}) {
  const { user, style, banner } = profile;
  const special = style.enhanced;
  const card = node("section", `identity-card${special ? " identity-enhanced" : ""}`);
  card.dataset.palette = special ? style.palette : "spruce";
  card.dataset.effect = special ? style.effect : "none";
  const header = node("div", "identity-banner");
  const source = previews.banner || (banner && profileImage(user.id, "banner", banner));
  if (special && source) {
    const image = node("img");
    image.alt = "";
    image.src = source;
    header.append(image);
  }
  const portrait = avatar(user.name || user.handle, user.id, "identity-avatar", user.avatar, previews.avatar);
  portrait.dataset.frame = special ? style.frame : "none";
  const body = node("div", "identity-body");
  const identity = node("div", "identity-name");
  identity.append(node("h3", "", user.name || user.handle));
  if (special) identity.append(node("span", "identity-edition", "Enhanced"));
  body.append(identity, node("p", "identity-handle", `@${user.handle}`));
  if (style.pronouns) body.append(node("p", "identity-pronouns", style.pronouns));
  if (style.status) body.append(node("p", "identity-status", style.status));
  if (style.about) {
    const bio = node("div", "identity-bio");
    const text = node("div", "identity-about");
    text.append(formatText(style.about));
    bio.append(node("h4", "", "About me"), text);
    body.append(bio);
  }
  card.append(header, portrait, body);
  return card;
}

async function openProfile(id) {
  if (!home) return;
  const request = ++experienceRequest;
  try {
    const profile = await api(`/profiles/${id}`);
    if (request !== experienceRequest || !home) return;
    const owner = home.user.id === id;
    const actions = node("div", "dialog-buttons identity-actions");
    if (owner) actions.append(
      button("Appearance", "secondary", () => showSettings("appearance")),
      button("Edit profile", "primary", () => showSettings("profile", profile)),
    );
    else actions.append(button("Message", "primary", () => {
      $("dialog").close();
      openDirect(profile.user.handle);
    }));
    dialog(owner ? "Your profile" : "Member profile", [renderProfileCard(profile), actions], "profile-popover");
  } catch (error) {
    if (request === experienceRequest) toast(error.message);
  }
}

function profileField(labelText, name, value, max, kind = "input") {
  const label = node("label", "", labelText);
  const control = node(kind);
  control.name = name;
  control.maxLength = max;
  control.value = value;
  if (kind === "textarea") control.rows = 3;
  if (name === "name") control.required = true;
  label.append(control);
  return label;
}

function profileChoice(labelText, name, value, choices) {
  const field = node("div", "field-label");
  const label = node("label", "standalone-label", labelText);
  const select = node("select");
  select.name = name;
  select.id = `profile-choice-${name}`;
  label.htmlFor = select.id;
  for (const [key,labelName] of choices) {
    const option = node("option", "", labelName);
    option.value = key;
    select.append(option);
  }
  select.value = value;
  field.append(label, select);
  return field;
}

async function cropProfileImage(file, kind) {
  if (file.size > 12_000_000) throw new Error("Choose an image under 12 MB.");
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    throw new Error("Choose a PNG, JPEG, or WebP image.");
  }
  const image = await createImageBitmap(file).catch(() => { throw new Error("Cyrus could not read that image."); });
  try {
    const canvas = node("canvas");
    canvas.width = kind === "avatar" ? 280 : 840;
    canvas.height = kind === "avatar" ? 280 : 300;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    const width = canvas.width / scale;
    const height = canvas.height / scale;
    canvas.getContext("2d").drawImage(image, (image.width - width) / 2, (image.height - height) / 2,
      width, height, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob || blob.size > 900_000) throw new Error("Choose an image with less detail.");
    const encoded = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(",", 2)[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    return { encoded, url: URL.createObjectURL(blob) };
  } finally { image.close(); }
}

function profileEditor(initial) {
  let base = initial;
  const staged = { avatar: null, banner: null };
  const tickets = { avatar: 0, banner: 0 };
  const form = node("form", "profile-form");
  const section = node("section", "settings-section");
  section.append(node("h3", "", "Profiles"));
  const layout = node("div", "profile-editor");
  const fields = node("div", "profile-fields");
  const preview = node("aside", "profile-preview");
  preview.setAttribute("aria-label", "Profile preview");
  const previewCard = node("div");
  preview.append(node("h4", "", "Preview"), previewCard);
  const error = node("p", "form-error");
  error.setAttribute("role", "alert");
  const enhancedFields = node("div", "enhanced-fields");
  const save = node("button", "primary", "Save changes");
  save.type = "submit";
  let pending = 0;
  let submitting = false;
  const toggleSave = () => { save.disabled = submitting || pending > 0; };

  function stage(kind, next) {
    if (staged[kind]?.url) {
      URL.revokeObjectURL(staged[kind].url);
      profilePreviews.delete(staged[kind].url);
    }
    staged[kind] = next;
    if (next?.url) profilePreviews.add(next.url);
  }

  function upload(kind, title) {
    const tile = node("div", "image-setting");
    const label = node("label", "", title);
    const input = node("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp";
    label.append(input);
    const remove = button("Remove", "text-button", () => {
      tickets[kind]++;
      stage(kind, { encoded: "", url: null });
      input.value = "";
      update();
    });
    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;
      const ticket = ++tickets[kind];
      pending++;
      toggleSave();
      error.textContent = "";
      try {
        const result = await cropProfileImage(file, kind);
        if (tickets[kind] === ticket && form.isConnected) { stage(kind, result); update(); }
        else URL.revokeObjectURL(result.url);
      } catch (failure) { if (tickets[kind] === ticket) error.textContent = failure.message; }
      finally { pending--; toggleSave(); }
    });
    tile.append(label, remove);
    return tile;
  }

  fields.append(
    profileChoice("Profile style", "variant", initial.style.enhanced ? "enhanced" : "standard", [["standard", "Standard"], ["enhanced", "Enhanced"]]),
    profileField("Display name", "name", initial.user.name, 50),
    profileField("Pronouns", "pronouns", initial.style.pronouns, 45),
    profileField("Custom status", "status", initial.style.status, 80),
    profileField("About me", "about", initial.style.about, 300, "textarea"),
    upload("avatar", "Avatar image"),
  );
  enhancedFields.append(
    profileChoice("Profile palette", "palette", initial.style.palette, [["spruce", "Spruce"], ["ember", "Ember"], ["tide", "Tide"], ["dusk", "Dusk"]]),
    profileChoice("Avatar frame", "frame", initial.style.frame, [["none", "None"], ["ring", "Halo"], ["offset", "Offset"]]),
    profileChoice("Profile effect", "effect", initial.style.effect, [["none", "None"], ["gleam", "Gleam"], ["drift", "Drift"]]),
    upload("banner", "Banner image"),
  );
  fields.append(enhancedFields);
  layout.append(fields, preview);
  const actions = node("div", "profile-save");
  actions.append(error, save);
  form.append(layout, actions);
  section.append(form);

  function values() {
    const state = form.elements;
    return {
      name: state.name.value.trim(),
      style: { enhanced: state.variant.value === "enhanced", pronouns: state.pronouns.value.trim(),
        status: state.status.value.trim(), about: state.about.value.trim(), palette: state.palette.value,
        frame: state.frame.value, effect: state.effect.value },
    };
  }

  function update() {
    const state = values();
    enhancedFields.hidden = !state.style.enhanced;
    previewCard.replaceChildren(renderProfileCard({
      user: { ...base.user, name: state.name, avatar: staged.avatar ? null : base.user.avatar },
      style: state.style, banner: staged.banner ? null : base.banner,
    }, { avatar: staged.avatar?.url, banner: staged.banner?.url }));
  }
  form.addEventListener("input", update);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submitting || pending) return;
    submitting = true;
    toggleSave();
    error.textContent = "";
    const payload = values();
    if (staged.avatar) payload.avatar_image = staged.avatar.encoded;
    if (staged.banner) payload.banner_image = staged.banner.encoded;
    try {
      const updated = await api("/profile/customization", "PATCH", payload);
      if (home?.user.id === updated.user.id) {
        home.user = updated.user;
        renderSidebar();
        if (current) renderTimeline(current);
      }
      base = updated;
      stage("avatar", null);
      stage("banner", null);
      form.querySelectorAll('input[type="file"]').forEach(input => { input.value = ""; });
      if (form.isConnected) { update(); toast("Profile saved."); }
    } catch (failure) { error.textContent = failure.message; }
    finally { submitting = false; toggleSave(); }
  });
  update();
  return section;
}

function clearPreviews() {
  for (const url of profilePreviews) URL.revokeObjectURL(url);
  profilePreviews.clear();
}

async function showSettings(tab, saved) {
  if (!home) return;
  const request = ++experienceRequest;
  const currentUserId = home.user.id;
  try {
    const profile = saved || await api(`/profiles/${currentUserId}`);
    if (request !== experienceRequest || home?.user.id !== currentUserId) return;
    clearPreviews();
    const content = node("div", "settings-layout");
    const navigation = node("nav", "settings-navigation");
    navigation.setAttribute("aria-label", "Settings sections");
    const panels = { profile: profileEditor(profile), appearance: appearancePanel() };
    const tabs = {};
    for (const [key, name] of [["profile","Profiles"],["appearance","Appearance"]]) {
      tabs[key] = button(name, "settings-tab", () => select(key));
      navigation.append(tabs[key]);
    }
    navigation.append(button("Sign out", "settings-tab signout-button", async () => {
      try { await api("/logout", "POST", {}); showAuth(); }
      catch (error) { toast(error.message); }
    }));
    function select(key) {
      for (const name of Object.keys(tabs)) {
        const active = name === key;
        tabs[name].setAttribute("aria-pressed", String(active));
        panels[name].hidden = !active;
      }
    }
    content.append(navigation, panels.profile, panels.appearance);
    select(tab);
    dialog("User settings", [content], "settings-dialog");
  } catch (error) {
    if (request === experienceRequest) toast(error.message);
  }
}

function formatInline(value) {
  const output = document.createDocumentFragment();
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\|\|[^|\n]+\|\||\*[^*\n]+\*|https?:\/\/[^\s<>]+)/giu;
  let previous = 0;
  for (const match of value.matchAll(pattern)) {
    const str = match[0];
    output.append(value.slice(previous, match.index));
    previous = match.index + str.length;
    if (/^https?:/i.test(str)) {
      const cleaned = str.replace(/[.,!?;:]+$/, "");
      try {
        const url = new URL(cleaned);
        const link = node("a", "message-link", cleaned);
        link.href = url.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        output.append(link, str.slice(cleaned.length));
      } catch { output.append(str); }
    } else if (str.startsWith("||")) {
      const spoiler = button("Spoiler. Show text", "spoiler", () => {
        const shown = spoiler.getAttribute("aria-pressed") !== "true";
        spoiler.setAttribute("aria-pressed", String(shown));
        spoiler.setAttribute("aria-label", shown ? "Spoiler. Hide text" : "Spoiler. Show text");
        spoiler.textContent = shown ? str.slice(2, -2) : "Spoiler";
      });
      spoiler.textContent = "Spoiler";
      spoiler.setAttribute("aria-label", "Spoiler. Show text");
      spoiler.setAttribute("aria-pressed", "false");
      output.append(spoiler);
    } else {
      const [tag, delimiter] = str.startsWith("**") ? ["strong",2] : str.startsWith("__") ? ["u",2]
        : str.startsWith("~~") ? ["s",2] : str.startsWith("`") ? ["code",1] : ["em",1];
      output.append(node(tag, "", str.slice(delimiter, -delimiter)));
    }
  }
  output.append(value.slice(previous));
  return output;
}

function formatText(value) {
  const output = document.createDocumentFragment();
  const blocks = value.split(/\r?\n/);
  for (let index = 0; index < blocks.length; index++) {
    const line = blocks[index];
    if (/^```[\w-]*\s*$/.test(line)) {
      const end = blocks.findIndex((entry, i) => i > index && entry.trim() === "```");
      if (end > index) {
        const pre = node("pre");
        pre.append(node("code", "", blocks.slice(index + 1, end).join("\n")));
        output.append(pre);
        index = end;
        continue;
      }
    }
    if (line.startsWith("> ")) {
      const quote = node("blockquote");
      quote.append(formatInline(line.slice(2)));
      output.append(quote);
      continue;
    }
    if (/^[-*] /.test(line)) {
      const list = node("ul");
      do {
        const item = node("li");
        item.append(formatInline(blocks[index].slice(2)));
        list.append(item);
        index++;
      } while (index < blocks.length && /^[-*] /.test(blocks[index]));
      index--;
      output.append(list);
      continue;
    }
    output.append(formatInline(line));
    if (index < blocks.length - 1) output.append(node("br"));
  }
  return output;
}

function insertFormatting(type) {
  const input = $("compose-text");
  const { selectionStart: start, selectionEnd: end, value } = input;
  const selected = value.slice(start, end);
  const token = { bold:"**", italic:"*", code:"`", spoiler:"||", quote:"> " }[type];
  if (type === "quote") {
    const lineStart = value.lastIndexOf("\n", Math.max(-1, start - 1)) + 1;
    const block = value.slice(lineStart, end).split("\n").map(line => token + line).join("\n");
    if (value.length - (end - lineStart) + block.length > input.maxLength) return;
    input.setRangeText(block, lineStart, end, "end");
  } else {
    if (value.length + token.length * 2 > input.maxLength) return;
    input.setRangeText(token + selected + token, start, end, "end");
    input.setSelectionRange(start + token.length, end + token.length);
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

function quickSwitch() {
  if (!home || $("dialog").open) return;
  const label = node("label", "", "Find a room or direct message");
  const input = node("input");
  input.type = "search";
  input.placeholder = "Search conversations";
  label.append(input);
  const results = node("div", "jump-results");
  const update = () => {
    const query = input.value.trim().toLocaleLowerCase();
    const output = home.rooms.map(room => {
      const community = home.spaces.find(space => space.id === room.space_id);
      return { id:room.id, name:room.name, group:community?.name || "Direct message", direct:!community, voice:room.voice, unread:room.unread && !room.voice };
    }).filter(room => `${room.name} ${room.group}`.toLocaleLowerCase().includes(query)).slice(0, 12);
    results.replaceChildren(...output.map(room => {
      const item = button("", "jump-result", () => { $("dialog").close(); openRoom(room.id); });
      item.append(icon(room.voice ? "speaker" : room.direct ? "chat" : "hash"), node("strong", "", room.name), node("span", "", room.group));
      if (room.unread) item.append(node("i", "unread"));
      return item;
    }));
    if (!output.length) results.append(node("p", "preference-copy", "No conversations match."));
  };
  input.addEventListener("input", update);
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") results.querySelector("button")?.click();
    if (event.key === "ArrowDown") { event.preventDefault(); results.querySelector("button")?.focus(); }
  });
  results.addEventListener("keydown", event => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const neighbor = event.key === "ArrowDown" ? event.target.nextElementSibling : event.target.previousElementSibling;
    (neighbor || input).focus();
  });
  update();
  dialog("Jump to conversation", [label, results]);
  input.focus();
}

function initExperience() {
  applyAppearance();
  systemDark.addEventListener("change", () => { if (appearance.theme === "system") applyAppearance(); });
  $("dialog").addEventListener("close", clearPreviews);
  $("update-button").addEventListener("click", showUpdate);
  setInterval(() => { if (!document.hidden) refreshUpdate(); }, 5 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshUpdate(); });
  $("format-toggle").addEventListener("click", () => {
    const show = $("formatting").hidden;
    $("formatting").hidden = !show;
    $("format-toggle").setAttribute("aria-expanded", String(show));
    $("format-toggle").setAttribute("aria-label", show ? "Hide formatting" : "Show formatting");
  });
  $("formatting").addEventListener("pointerdown", event => {
    if (event.target.closest("[data-format]")) event.preventDefault();
  });
  $("formatting").addEventListener("click", event => {
    const control = event.target.closest("[data-format]");
    if (control) insertFormatting(control.dataset.format);
  });
  $("timeline").addEventListener("keydown", event => {
    if (event.target === $("timeline") && event.key === "ArrowUp") {
      const message = $("messages").querySelector(".message:last-child");
      if (message) { event.preventDefault(); message.focus(); }
    }
  });
  document.addEventListener("keydown", event => {
    if (!home || $("dialog").open || event.isComposing) return;
    const shortcut = event.ctrlKey || event.metaKey;
    if (shortcut && event.key.toLowerCase() === "k") { event.preventDefault(); quickSwitch(); }
    if (shortcut && event.shiftKey && event.key.toLowerCase() === "f" && current && !current.room.voice) { event.preventDefault(); showSearch(); }
    if (shortcut && ["b","i"].includes(event.key.toLowerCase()) && event.target === $("compose-text")) {
      event.preventDefault();
      insertFormatting(event.key.toLowerCase() === "b" ? "bold" : "italic");
    }
  });
}

let updateInfo = null;
let updateRequest = null;
let applyingUpdate = false;

function updateIndicator(info) {
  const control = $("update-button");
  control.hidden = !home || !info || info.state === "disabled";
  const ready = info?.state === "available";
  const caption = ready ? `Update to Cyrus ${info.version} and restart` : "Cyrus updates";
  control.classList.toggle("update-ready", ready);
  control.setAttribute("aria-label", caption);
  control.title = caption;
}

async function refreshUpdate(force = false) {
  if (!home || applyingUpdate) return updateInfo;
  if (updateRequest) return updateRequest;
  const account = home.user.id;
  const request = api(force ? "/update?force=true" : "/update")
    .then(info => {
      if (home?.user.id === account) {
        updateInfo = info;
        updateIndicator(info);
      }
      return info;
    })
    .catch(() => updateInfo);
  updateRequest = request;
  try { return await request; }
  finally { if (updateRequest === request) updateRequest = null; }
}

function showUpdate() {
  if (updateInfo?.state === "available") installUpdate(updateInfo);
  else if (updateInfo) renderUpdate(updateInfo);
}

function renderUpdate(info) {
  const head = node("div", "update-heading");
  const visual = node("span", `update-symbol${info.state === "available" ? " ready" : ""}`);
  visual.append(icon("update"));
  const titles = node("div");
  titles.append(node("strong", "", ( {
    available: `Cyrus ${info.version} is ready`,
    current: "Cyrus is up to date",
    no_release: "No releases are available",
    no_package: `Cyrus ${info.version} was released`,
    restarting: "Cyrus is restarting",
    unavailable: "Couldn’t check for updates",
  } )[info.state] || "Cyrus updates"));
  titles.append(node("p", "update-version", `Installed version ${info.current}`));
  head.append(visual, titles);
  const copy = node("p", "update-copy", ( {
    available: "Cyrus will download the verified Windows package and restart. Your accounts and messages stay on this device.",
    no_package: "The release needs a verified Windows ZIP before Cyrus can install it.",
    unavailable: "Check your internet connection and try again.",
    restarting: "This window will reconnect when Cyrus is ready.",
  } )[info.state] || "");
  const actions = node("div", "dialog-buttons");
  const releases = node("a", "text-button", "Release notes");
  releases.href = "https://github.com/MohamadSoloki/Cyrus-the-great/releases";
  releases.target = "_blank";
  releases.rel = "noopener noreferrer";
  actions.append(releases);
  if (info.state === "available") {
    actions.append(button("Update and restart", "primary", () => installUpdate(info)));
  } else if (info.state !== "restarting") {
    const check = button("Check for updates", "secondary", async () => {
      check.disabled = true;
      check.textContent = "Checking…";
      const refreshed = await refreshUpdate(true);
      if ($("dialog").open && check.isConnected) renderUpdate(refreshed || info);
    });
    actions.append(check);
  }
  dialog("Cyrus updates", copy.textContent ? [head, copy, actions] : [head, actions], "update-dialog");
  if (info.state === "restarting") waitForUpdate(info.version);
}

async function installUpdate(info) {
  if (applyingUpdate) return;
  applyingUpdate = true;
  const busy = node("div", "update-progress", `Downloading and verifying Cyrus ${info.version}…`);
  busy.setAttribute("role", "status");
  dialog("Updating Cyrus", [busy], "update-dialog");
  try {
    const result = await api("/update/install", "POST", { version: info.version });
    updateInfo = result;
    updateIndicator(result);
    if ($("dialog").open && busy.isConnected) renderUpdate(result);
    else waitForUpdate(result.version);
  } catch (error) {
    applyingUpdate = false;
    if ($("dialog").open && busy.isConnected) {
      renderUpdate(info);
      const detail = node("p", "form-error", error.message);
      detail.setAttribute("role", "alert");
      $("dialog-content").append(detail);
    } else toast(error.message);
  }
}

let waitingForUpdate = false;
async function waitForUpdate(version) {
  if (waitingForUpdate) return;
  waitingForUpdate = true;
  const until = Date.now() + 53000;
  while (Date.now() < until) {
    await new Promise(resolve => setTimeout(resolve, 750));
    try {
      const response = await fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(1300) });
      if (response.ok && (await response.json()).version === version) {
        location.reload();
        return;
      }
    } catch { /* The local process can be offline during the restart. */ }
  }
  applyingUpdate = false;
  waitingForUpdate = false;
  if ($("dialog").open && $("dialog").classList.contains("update-dialog")) {
    const failure = node("p", "update-copy", "Cyrus could not confirm the restart. Reopen Cyrus from its application folder to check the installed version.");
    dialog("Update status", [failure], "update-dialog");
  } else toast("Cyrus could not confirm the update restart.");
  refreshUpdate(true);
}
