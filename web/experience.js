"use strict";

const appearanceKey = "cyrus.appearance.v2";
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const defaultThemes = [
  ["dark", "Dark"], ["light", "Light"], ["system", "System"],
  ["ash", "Ash"], ["onyx", "Onyx"], ["midnight", "Midnight"],
];
const lightThemes = [
  ["orchard-mist", "Orchard Mist", "#52a889", "#a9c376", "#d4df99"],
  ["tangerine-ice", "Tangerine Ice", "#dfa135", "#dd745b"],
  ["drizzle", "Drizzle", "#5383aa", "#9381ba", "#84a9c5"],
  ["spring-bloom", "Spring Bloom", "#d7829f", "#e7c179", "#83b79b"],
  ["first-light", "First Light", "#c5a6de", "#ee927b", "#f0d091"],
  ["sugar-cloud", "Sugar Cloud", "#db91b0", "#9dbaef"],
  ["vinyl-garden", "Vinyl Garden", "#9da5d2", "#98bcab", "#d4cd83"],
  ["sandstone", "Sandstone", "#b48758", "#dbbc82", "#c4c292"],
  ["indigo-notes", "Indigo Notes", "#8b96ce", "#566ba3"],
];
const darkThemes = [
  ["emberlight", "Emberlight", "#d77a61", "#a3466a", "#514674"],
  ["ion-glow", "Ion Glow", "#36a89f", "#4c56d2", "#a64cb2", "#5394d1"],
  ["redwood", "Redwood", "#284e3d", "#689655"],
  ["garnet", "Garnet", "#a94160", "#5d293a"],
  ["blue-hour", "Blue Hour", "#655cb5", "#2f255c"],
  ["rust-valley", "Rust Valley", "#b36b51", "#804452"],
  ["eventide", "Eventide", "#88658d", "#768fbc"],
  ["tidal-pool", "Tidal Pool", "#2f8d94", "#315e87", "#273d61"],
  ["stormglass", "Stormglass", "#36758f", "#5368a6", "#445b80"],
  ["after-hours", "After Hours", "#23a598", "#855cba", "#c14f91"],
  ["hibiscus-fizz", "Hibiscus Fizz", "#ca527f", "#d67c8a", "#f0ab73"],
  ["polar-lights", "Polar Lights", "#338bab", "#489986", "#76c48c", "#7663b4"],
  ["darkroom", "Darkroom", "#a87b58", "#644632"],
  ["indigo-twilight", "Indigo Twilight", "#5049ac", "#392759"],
  ["prism", "Prism", "#6a64d6", "#a54bba", "#d56d97", "#ce9448"],
  ["ocean-drive", "Ocean Drive", "#5e7ad6", "#be5bab", "#e78883"],
];
const colorThemes = new Map([
  ...lightThemes.map(([id, , ...colors]) => [id, { tone: "light", colors }]),
  ...darkThemes.map(([id, , ...colors]) => [id, { tone: "dark", colors }]),
]);
const themeIds = new Set([...defaultThemes.map(([id]) => id), ...colorThemes.keys()]);
const initialCustomTheme = { tone: "dark", colors: ["#406aa2", "#835caf"] };

function validCustomTheme(value) {
  return ["light", "dark"].includes(value?.tone) && Array.isArray(value.colors)
    && value.colors.length >= 1 && value.colors.length <= 5
    && value.colors.every(color => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color));
}

function readAppearance() {
  const defaults = { theme: "dark", layout: "discord", density: "cozy", size: "medium", darkSidebar: false, custom: initialCustomTheme };
  try {
    const saved = JSON.parse(localStorage.getItem(appearanceKey));
    const hasCustom = validCustomTheme(saved?.custom);
    if (themeIds.has(saved?.theme) || (saved?.theme === "custom" && hasCustom)) defaults.theme = saved.theme;
    if (hasCustom) defaults.custom = saved.custom;
    if (typeof saved?.darkSidebar === "boolean") defaults.darkSidebar = saved.darkSidebar;
    if (["discord", "telegram"].includes(saved?.layout)) defaults.layout = saved.layout;
    if (["cozy", "compact"].includes(saved?.density)) defaults.density = saved.density;
    if (["small", "medium", "large"].includes(saved?.size)) defaults.size = saved.size;
  } catch { /* The browser may disable local preferences. */ }
  return defaults;
}

let appearance = readAppearance();
let experienceRequest = 0;
const profilePreviews = new Set();

function paintTheme(element, theme, palette) {
  const tone = palette?.tone ?? (theme === "light" || theme === "system" ? "light" : "dark");
  Object.assign(element.dataset, { theme, tone });
  element.toggleAttribute("data-palette", Boolean(palette));
  if (palette) {
    const colors = palette.colors;
    const background = colors.length === 1 ? colors[0] : `linear-gradient(145deg, ${colors.join(", ")})`;
    element.style.setProperty("--palette-background", background);
    element.style.setProperty("--palette-accent", colors[0]);
  } else {
    element.style.removeProperty("--palette-background");
    element.style.removeProperty("--palette-accent");
  }
}

function applyAppearance() {
  const theme = appearance.theme === "system" ? (systemDark.matches ? "dark" : "light") : appearance.theme;
  const root = document.documentElement;
  paintTheme(root, theme, theme === "custom" ? appearance.custom : colorThemes.get(theme));
  root.toggleAttribute("data-dark-sidebar", theme === "light" && appearance.darkSidebar);
  Object.assign(root.dataset, { layout: appearance.layout, density: appearance.density, chatSize: appearance.size });
  syncTitleBar(root);
}

// In the Windows app, tell the window frame our background so its title bar matches the theme.
function syncTitleBar(root) {
  const webview = window.chrome?.webview;
  const channels = getComputedStyle(root).backgroundColor.match(/\d+/g);
  if (!webview || !channels || channels.length < 3) return;
  const [r, g, b] = channels.map(Number);
  const hex = [r, g, b].map(value => value.toString(16).padStart(2, "0")).join("");
  webview.postMessage(`cyrus-titlebar:${hex}:${0.299 * r + 0.587 * g + 0.114 * b < 128 ? 1 : 0}`);
}

function setAppearance(changes) {
  const stick = current && nearBottom();
  appearance = { ...appearance, ...changes };
  try { localStorage.setItem(appearanceKey, JSON.stringify(appearance)); } catch {}
  applyAppearance();
  if (changes.layout && home) renderSidebar();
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
    input.addEventListener("change", () => { if (input.checked) setAppearance({ [key]: value }); });
    const body = node("span", "preference-option-body");
    body.append(node("strong", "", label));
    if (summary) body.append(node("span", "", summary));
    control.append(input, body);
    options.append(control);
  }
  group.append(options);
  return group;
}

function themeSwatch(theme, palette) {
  const swatch = node("span", "theme-swatch");
  swatch.setAttribute("aria-hidden", "true");
  paintTheme(swatch, theme, palette);
  swatch.append(node("span", "theme-swatch-rail"), node("span", "theme-swatch-chat"));
  return swatch;
}

function themeOptions(title, choices) {
  const group = node("fieldset", "preference-group theme-group");
  group.append(node("legend", "", title));
  const options = node("div", "theme-options");
  for (const [value, label] of choices) {
    const control = node("label", "theme-option");
    const input = node("input", "theme-radio");
    input.type = "radio";
    input.name = "theme";
    input.value = value;
    input.checked = appearance.theme === value;
    input.addEventListener("change", () => { if (input.checked) setAppearance({ theme: value }); });
    control.append(input, themeSwatch(value, colorThemes.get(value)), node("span", "theme-option-name", label));
    options.append(control);
  }
  group.append(options);
  return group;
}

function customThemeEditor(panel) {
  const section = node("details", "custom-theme");
  section.open = appearance.theme === "custom";
  section.append(node("summary", "", "Custom theme"));
  const draft = { ...appearance.custom, colors: [...appearance.custom.colors] };
  const swatch = themeSwatch("custom", draft);
  const tone = node("select");
  for (const [name, value] of [["Light", "light"], ["Dark", "dark"]]) {
    const option = node("option", "", name);
    option.value = value;
    tone.append(option);
  }
  tone.value = draft.tone;
  const toneLabel = node("label", "custom-tone");
  toneLabel.append(node("span", "", "Base appearance"), tone);
  tone.addEventListener("change", () => {
    draft.tone = tone.value;
    paintTheme(swatch, "custom", draft);
  });
  const colors = node("div", "custom-colors");
  const add = button("Add color", "secondary", () => {
    draft.colors.push("#6b969d");
    renderColors();
    colors.lastElementChild.querySelector("input").focus();
  });
  const remove = button("Remove last color", "secondary", () => {
    draft.colors.pop();
    renderColors();
    if (remove.disabled) colors.lastElementChild.querySelector("input").focus();
  });
  const status = node("span", "custom-theme-status");
  status.setAttribute("role", "status");
  if (appearance.theme === "custom") status.textContent = "Custom theme active";
  const apply = button("Apply custom theme", "primary", () => {
    setAppearance({ theme: "custom", custom: { ...draft, colors: [...draft.colors] } });
    const selected = panel.querySelector('input[name="theme"]:checked');
    if (selected) selected.checked = false;
    status.textContent = "Custom theme applied";
  });
  panel.addEventListener("change", event => {
    if (event.target.name === "theme") status.textContent = "";
  });
  function renderColors() {
    colors.replaceChildren();
    draft.colors.forEach((value, index) => {
      const label = node("label", "custom-color");
      const input = node("input");
      input.type = "color";
      input.value = value;
      input.addEventListener("input", () => {
        draft.colors[index] = input.value;
        paintTheme(swatch, "custom", draft);
      });
      label.append(node("span", "", `Color ${index + 1}`), input);
      colors.append(label);
    });
    add.disabled = draft.colors.length === 5;
    remove.disabled = draft.colors.length === 1;
    paintTheme(swatch, "custom", draft);
  }
  const controls = node("div", "custom-theme-controls");
  controls.append(add, remove, apply, status);
  renderColors();
  section.append(swatch, toneLabel, colors, controls);
  return section;
}

function appearancePanel() {
  const panel = node("section", "settings-section");
  const sidebar = node("label", "sidebar-preference");
  const darkSidebar = node("input");
  darkSidebar.type = "checkbox";
  darkSidebar.checked = appearance.darkSidebar;
  darkSidebar.addEventListener("change", () => setAppearance({ darkSidebar: darkSidebar.checked }));
  const sidebarCopy = node("span", "preference-option-body");
  sidebarCopy.append(node("strong", "", "Dark sidebar"), node("span", "", "For Light or System in light mode"));
  sidebar.append(darkSidebar, sidebarCopy);
  panel.append(
    node("h3", "", "Appearance"),
    themeOptions("Default themes", defaultThemes),
    sidebar,
    themeOptions("Light color themes", lightThemes),
    themeOptions("Dark color themes", darkThemes),
    customThemeEditor(panel),
    optionGroup("layout", "App layout", [["discord", "Discord style", "Communities on the left with channel lists"], ["telegram", "Telegram style", "One chat list with folders and message bubbles"]]),
    optionGroup("density", "Message layout", [["cozy", "Cozy", "Avatars and more space"], ["compact", "Compact", "Tighter text without avatars"]]),
    optionGroup("size", "Chat text size", [["small", "Small"], ["medium", "Default"], ["large", "Large"]]),
    node("p", "preference-copy", "Your appearance is saved on this device."),
  );
  return panel;
}

function profileImage(id, kind, revision) {
  return `/api/profiles/${Number(id)}/${kind}?v=${encodeURIComponent(revision)}`;
}

// `edit` (only in the profile editor) adds hover buttons on the banner and avatar to change or remove the picture.
function renderProfileCard(profile, previews = {}, edit = null) {
  const { user, style, banner } = profile;
  const card = node("section", "identity-card identity-enhanced");
  card.dataset.effect = style.effect;
  if (style.colors) paintProfileColors(card, style.colors);
  const header = node("div", "identity-banner");
  const source = previews.banner || (banner && profileImage(user.id, "banner", banner));
  if (source) {
    const image = node("img");
    image.alt = "";
    image.src = source;
    header.append(image);
  }
  const portrait = avatar(user.name || user.handle, user.id, "identity-avatar", user.avatar, previews.avatar);
  const body = node("div", "identity-body");
  const identity = node("div", "identity-name");
  identity.append(node("h3", "", user.name || user.handle));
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
  if (edit) {
    header.append(imageEditor("banner", "Banner", edit, edit.hasBanner));
    card.insertBefore(imageEditor("avatar", "Avatar", edit, edit.hasAvatar), body);
  }
  return card;
}

// Two colors run top to bottom behind the whole card; text switches between light and dark to stay readable.
function paintProfileColors(card, [top, bottom]) {
  card.classList.add("identity-colored");
  card.style.setProperty("--card-top", top);
  card.style.setProperty("--card-bottom", bottom);
  card.style.setProperty("--aside", mixHex(top, bottom, 0.35));
  card.dataset.tone = isLightColor(mixHex(top, bottom, 0.5)) ? "light" : "dark";
}

const colorPairs = [["#5865f2", "#1e1f4a"], ["#f4a476", "#622e32"], ["#82d5d9", "#23475c"], ["#e7aadb", "#49365f"], ["#98cbb1", "#244e41"], ["#ffd166", "#7a3e00"]];

function imageEditor(kind, name, edit, hasImage) {
  const overlay = node("div", `image-edit image-edit-${kind}`);
  overlay.append(button(`Change ${name.toLowerCase()} picture`, "image-edit-choose", () => edit.choose(kind), "photo"));
  if (hasImage) overlay.append(button(`Remove ${name.toLowerCase()} picture`, "image-edit-clear", () => edit.clear(kind), "trash"));
  return overlay;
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

  // Profile colors: a top and a bottom color, edited one at a time with the picker.
  let colors = initial.style.colors ? [...initial.style.colors] : null;
  const fallback = ["#244e41", "#1d1e22"];
  let side = 0;
  const colorBlock = node("div", "profile-colors");
  const sideBar = node("div", "color-sides");
  const chips = [];
  const sideButtons = ["Top color", "Bottom color"].map((name, index) => {
    const choose = button(name, "color-side", () => { side = index; showSide(); });
    const chip = node("span", "color-chip");
    chips.push(chip);
    choose.prepend(chip);
    return choose;
  });
  const colorEditor = colorPicker((colors || fallback)[0], color => {
    colors ??= [...fallback];
    colors[side] = color;
    update();
  });
  function showSide() {
    sideButtons.forEach((choose, index) => choose.setAttribute("aria-pressed", String(index === side)));
    colorEditor.set((colors || fallback)[side]);
  }
  const presets = node("div", "color-presets");
  for (const pair of colorPairs) {
    const preset = button(`Use ${pair[0]} to ${pair[1]}`, "color-preset", () => { colors = [...pair]; showSide(); update(); });
    preset.textContent = "";
    preset.style.background = `linear-gradient(${pair[0]}, ${pair[1]})`;
    presets.append(preset);
  }
  sideBar.append(...sideButtons,
    button("Swap top and bottom colors", "color-tool", () => { if (colors) { colors.reverse(); showSide(); update(); } }, "swap"),
    button("Use the default colors", "color-tool", () => { colors = null; showSide(); update(); }, "reset"));
  colorBlock.append(node("h4", "", "Profile colors"), sideBar, colorEditor.element, presets);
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

  const picker = node("input");
  picker.type = "file";
  picker.accept = "image/png,image/jpeg,image/webp";
  picker.hidden = true;
  let picking = null;
  picker.addEventListener("change", async () => {
    const file = picker.files[0];
    const kind = picking;
    picker.value = "";
    if (!file || !kind) return;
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
  const edit = {
    choose: kind => { picking = kind; picker.click(); },
    clear: kind => { tickets[kind]++; stage(kind, { encoded: "", url: null }); update(); },
  };

  fields.append(
    profileField("Display name", "name", initial.user.name, 50),
    profileField("Pronouns", "pronouns", initial.style.pronouns, 45),
    profileField("Custom status", "status", initial.style.status, 80),
    profileField("About me", "about", initial.style.about, 300, "textarea"),
  );
  enhancedFields.append(
    colorBlock,
    profileChoice("Profile effect", "effect", initial.style.effect, [["none", "None"], ["gleam", "Gleam"], ["drift", "Drift"]]),
  );
  fields.append(enhancedFields);
  layout.append(fields, preview, picker);
  const actions = node("div", "profile-save");
  actions.append(error, save);
  form.append(layout, actions);
  section.append(form);

  function values() {
    const state = form.elements;
    return {
      name: state.name.value.trim(),
      style: { pronouns: state.pronouns.value.trim(), status: state.status.value.trim(),
        about: state.about.value.trim(), colors, effect: state.effect.value },
    };
  }

  function update() {
    const state = values();
    chips.forEach((chip, index) => { chip.style.background = (colors || fallback)[index]; });
    previewCard.replaceChildren(renderProfileCard({
      user: { ...base.user, name: state.name, avatar: staged.avatar ? null : base.user.avatar },
      style: state.style, banner: staged.banner ? null : base.banner,
    }, { avatar: staged.avatar?.url, banner: staged.banner?.url }, {
      ...edit,
      hasAvatar: staged.avatar ? Boolean(staged.avatar.url) : Boolean(base.user.avatar),
      hasBanner: staged.banner ? Boolean(staged.banner.url) : Boolean(base.banner),
    }));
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
      if (form.isConnected) { update(); toast("Profile saved."); }
    } catch (failure) { error.textContent = failure.message; }
    finally { submitting = false; toggleSave(); }
  });
  update();
  showSide();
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
    const panels = { profile: profileEditor(profile), appearance: appearancePanel(), status: statusPanel(), encryption: encryptionPanel() };
    const tabs = {};
    for (const [key, name] of [["profile","Profiles"],["status","Status & alerts"],["encryption","Encryption"],["appearance","Appearance"]]) {
      tabs[key] = button(name, "settings-tab", () => select(key));
      navigation.append(tabs[key]);
    }
    if (updateInfo && updateInfo.state !== "disabled") navigation.append(button("Cyrus updates", "settings-tab", showUpdate));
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
    content.append(navigation, panels.profile, panels.status, panels.encryption, panels.appearance);
    select(tab);
    dialog("User settings", [content], "settings-dialog");
  } catch (error) {
    if (request === experienceRequest) toast(error.message);
  }
}

function formatInline(value, mentions = []) {
  const output = document.createDocumentFragment();
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\|\|[^|\n]+\|\||\*[^*\n]+\*|(?<![A-Za-z0-9_])@[A-Za-z0-9_]{3,24}|https?:\/\/[^\s<>]+)/giu;
  let previous = 0;
  for (const match of value.matchAll(pattern)) {
    const str = match[0];
    output.append(value.slice(previous, match.index));
    previous = match.index + str.length;
    if (str.startsWith("@")) {
      const handle = str.slice(1).toLowerCase();
      if (!mentions.includes(handle)) { output.append(str); continue; }
      output.append(node("span", handle === home?.user.handle ? "mention-tag me" : "mention-tag", str));
    } else if (/^https?:/i.test(str)) {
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

function formatText(value, mentions = []) {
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
      quote.append(formatInline(line.slice(2), mentions));
      output.append(quote);
      continue;
    }
    if (/^[-*] /.test(line)) {
      const list = node("ul");
      do {
        const item = node("li");
        item.append(formatInline(blocks[index].slice(2), mentions));
        list.append(item);
        index++;
      } while (index < blocks.length && /^[-*] /.test(blocks[index]));
      index--;
      output.append(list);
      continue;
    }
    output.append(formatInline(line, mentions));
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

// A new version opens a prompt once per launch; closing the app and opening it again asks again.
let updatePrompted = false;

function updateIndicator(info) {
  if (!home || info?.state !== "available" || updatePrompted || applyingUpdate || $("dialog").open) return;
  updatePrompted = true;
  const head = node("div", "update-heading");
  const visual = node("span", "update-symbol ready");
  visual.append(icon("update"));
  const titles = node("div");
  titles.append(node("strong", "", `Cyrus ${info.version} is ready`), node("p", "update-version", `Installed version ${info.current}`));
  head.append(visual, titles);
  const copy = node("p", "update-copy", "Cyrus will download the verified package and restart. Your accounts and messages stay on this device.");
  const actions = node("div", "dialog-buttons");
  actions.append(button("Later", "secondary", () => $("dialog").close()), button("Update now", "primary update-now", () => installUpdate(info)));
  dialog("Update available", [head, copy, actions], "update-dialog");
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

// Right-click menu for a person: profile, mention, message, personal volume and, for managers, role and permissions.
function closeUserMenu() {
  document.querySelector(".context-menu")?.remove();
}

async function mentionUser(user) {
  const here = current?.room;
  if (here?.voice) {
    const text = home.rooms.find(room => room.space_id === here.space_id && !room.voice);
    if (text) await openRoom(text.id);
  }
  const box = $("compose-text");
  box.value += `${box.value && !/\s$/.test(box.value) ? " " : ""}@${user.handle} `;
  box.dispatchEvent(new Event("input"));
  box.focus();
}

// Floating menu at a point: stays inside the window, moves with the arrow keys, closes on Escape, outside click or blur.
function openContextMenu(menu, x, y) {
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  document.body.append(menu);
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, innerWidth - box.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, innerHeight - box.height - 4))}px`;
  menu.querySelector("button")?.focus();
  const close = event => {
    if (event.type === "keydown" && event.key !== "Escape") {
      const items = [...menu.querySelectorAll("button")];
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (step) { event.preventDefault(); items[(items.indexOf(document.activeElement) + step + items.length) % items.length]?.focus(); }
      return;
    }
    if ((event.type === "pointerdown" && menu.contains(event.target)) || (event.type === "blur" && event.target !== window)) return;
    closeUserMenu();
    for (const name of ["pointerdown", "keydown", "resize", "blur"]) removeEventListener(name, close, true);
  };
  for (const name of ["pointerdown", "keydown", "resize", "blur"]) addEventListener(name, close, true);
}

// A menu with an add(label, action, className) helper; actions close the menu first.
function contextMenu() {
  closeUserMenu();
  const menu = node("div", "context-menu");
  menu.setAttribute("role", "menu");
  const add = (label, action, className = "") => {
    const entry = button(label, `menu-item ${className}`, () => { closeUserMenu(); action(); });
    entry.setAttribute("role", "menuitem");
    menu.append(entry);
    return entry;
  };
  return { menu, add };
}

async function showUserMenu(x, y, user, space) {
  closeUserMenu();
  const self = user.id === home.user.id;
  let member = null;
  if (!self && canManage(space)) {
    try { member = (await api(`/spaces/${space.id}/members`)).find(item => item.user.id === user.id); } catch { /* the menu works without it */ }
    if (member && (member.role === "owner" || (space.role === "moderator" && member.role !== "member"))) member = null;
  }
  const menu = node("div", "context-menu");
  menu.setAttribute("role", "menu");
  const add = (label, action, className = "") => {
    const entry = button(label, `menu-item ${className}`, () => { closeUserMenu(); action(); });
    entry.setAttribute("role", "menuitem");
    menu.append(entry);
  };
  add("Profile", () => openProfile(user.id));
  add("Mention", () => mentionUser(user));
  if (self) {
    add("Edit profile", () => showSettings("profile"));
  } else {
    add("Message", () => openDirect(user.handle));
    const row = node("label", "menu-volume");
    const slider = node("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.value = String(volumeFor(user.id));
    slider.addEventListener("input", () => {
      voiceVolumes[user.id] = Number(slider.value);
      try { localStorage.setItem("cyrus.voice.volumes", JSON.stringify(voiceVolumes)); } catch { /* volume is only a convenience */ }
      for (const peer of voiceCall?.peers.values() ?? []) if (peer.member.user.id === user.id) applyPeerAudio(peer);
    });
    row.append(node("span", "", "User volume"), slider);
    menu.append(row);
  }
  if (member) add("Roles and permissions", () => manageMember(space, member), "danger");
  openContextMenu(menu, x, y);
}
