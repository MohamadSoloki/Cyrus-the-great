// Color helpers and the color picker used for profile colors.

function hexToRgb(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex([r, g, b]) {
  return `#${[r, g, b].map(channel => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
}

function mixHex(a, b, amount) {
  const [from, to] = [hexToRgb(a), hexToRgb(b)];
  return rgbToHex(from.map((channel, index) => channel + (to[index] - channel) * amount));
}

function isLightColor(hex) {
  const [r, g, b] = hexToRgb(hex).map(channel => {
    const unit = channel / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4;
}

function hsvToRgb(h, s, v) {
  const channel = n => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [channel(5), channel(3), channel(1)];
}

function rgbToHsv([r, g, b]) {
  const [red, green, blue] = [r / 255, g / 255, b / 255];
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  let hue = 0;
  if (delta) {
    if (max === red) hue = ((green - blue) / delta + 6) % 6;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
  }
  return [hue * 60, max ? delta / max : 0, max];
}

const colorSwatches = ["#111214", "#4f545c", "#1e2a4a", "#1f4d33", "#4d4a1f", "#5c1f2b", "#3b2a5c", "#e3e5e8"];

// A saturation/brightness square, a hue slider, a hex field, an eyedropper where the browser has one and swatches.
// Returns { element, set(hex) }; onChange gets every new color as "#rrggbb".
function colorPicker(start, onChange) {
  let [hue, saturation, value] = rgbToHsv(hexToRgb(start));
  const element = node("div", "color-picker");
  const area = node("div", "color-area");
  area.tabIndex = 0;
  area.setAttribute("aria-label", "Color saturation and brightness. Use the arrow keys.");
  const thumb = node("span", "color-thumb");
  area.append(thumb);
  const slider = node("input", "color-hue");
  slider.type = "range";
  slider.min = "0";
  slider.max = "360";
  slider.setAttribute("aria-label", "Hue");
  const hexRow = node("label", "color-hex", "#");
  const hex = node("input");
  hex.maxLength = 6;
  hex.autocomplete = "off";
  hex.spellcheck = false;
  hex.setAttribute("aria-label", "Hex color");
  hexRow.append(hex);
  if (window.EyeDropper) {
    hexRow.append(button("Pick a color from the screen", "color-dropper", async () => {
      try { change(rgbToHex(hexToRgb((await new EyeDropper().open()).sRGBHex)), true); } catch { /* canceled */ }
    }, "pipette"));
  }
  const swatches = node("div", "color-swatches");
  for (const color of colorSwatches) {
    const swatch = button(color, "color-swatch", () => change(color, true));
    swatch.textContent = "";
    swatch.style.background = color;
    swatches.append(swatch);
  }
  element.append(area, slider, hexRow, swatches);

  function paint() {
    const color = rgbToHex(hsvToRgb(hue, saturation, value));
    area.style.setProperty("--hue", `hsl(${hue} 100% 50%)`);
    thumb.style.left = `${saturation * 100}%`;
    thumb.style.top = `${(1 - value) * 100}%`;
    thumb.style.background = color;
    slider.value = String(Math.round(hue));
    if (document.activeElement !== hex) hex.value = color.slice(1);
    return color;
  }
  function change(color, fromColor) {
    if (fromColor) [hue, saturation, value] = rgbToHsv(hexToRgb(color));
    onChange(paint());
  }
  function pick(event) {
    const box = area.getBoundingClientRect();
    saturation = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    value = 1 - Math.min(1, Math.max(0, (event.clientY - box.top) / box.height));
    change(null, false);
  }
  area.addEventListener("pointerdown", event => { area.setPointerCapture(event.pointerId); pick(event); });
  area.addEventListener("pointermove", event => { if (area.hasPointerCapture(event.pointerId)) pick(event); });
  area.addEventListener("keydown", event => {
    const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[event.key];
    if (!step) return;
    event.preventDefault();
    saturation = Math.min(1, Math.max(0, saturation + step[0]));
    value = Math.min(1, Math.max(0, value + step[1]));
    change(null, false);
  });
  slider.addEventListener("input", () => { hue = Number(slider.value); change(null, false); });
  hex.addEventListener("input", () => {
    if (/^[0-9a-f]{6}$/i.test(hex.value)) change(`#${hex.value.toLowerCase()}`, true);
  });
  hex.addEventListener("blur", paint);
  paint();
  return { element, set(color) { [hue, saturation, value] = rgbToHsv(hexToRgb(color)); paint(); } };
}
