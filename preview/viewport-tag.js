// Phones and tablets lay out a page in the width that its viewport tag asks for, and then scale it
// to the screen. Chrome ignores the tag in a frame, so the preview gives the frame this width.

// Width for pages that do not ask for one
const DEFAULT_WIDTH = 980;
const WIDTH_LIMITS = [1, 10_000];
const SCALE_LIMITS = [0.25, 5];

const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));

function parseTag(content) {
  const pairs = content.toLowerCase().matchAll(/([^\s,;=]+)\s*=\s*([^\s,;=]+)/g);
  return Object.fromEntries(Array.from(pairs, ([, key, value]) => [key, value]));
}

// Returns null if the tag has no usable value
function readWidth(value, screen) {
  if (value === "device-width") return screen.width;
  if (value === "device-height") return screen.height;
  const number = Number.parseFloat(value);
  return number >= 0 ? clamp(number, WIDTH_LIMITS) : null;
}

function readScale(value) {
  if (value === undefined) return null;
  if (value === "yes") return 1;
  if (value.startsWith("device-")) return SCALE_LIMITS[1];
  // Chrome reads other texts as 0, and ignores negative numbers
  const number = Number.parseFloat(value) || 0;
  return number < 0 ? null : clamp(number, SCALE_LIMITS);
}

// Size of the layout in CSS pixels on a screen of this size, with the rules of Chrome.
// content is the text of the last viewport tag, or null if the page has no tag.
export function getLayoutSize(content, screen) {
  const tag = parseTag(content ?? "");
  const maxScale = readScale(tag["maximum-scale"]);
  const initialScale = readScale(tag["initial-scale"]);
  let scale = initialScale ?? maxScale;
  if (scale !== null) {
    scale = Math.min(scale, maxScale ?? scale);
    scale = Math.max(scale, readScale(tag["minimum-scale"]) ?? scale);
  }
  // The layout fills the screen at this scale. It can only be wider.
  const filled = screen.width / (scale ?? SCALE_LIMITS[1]);
  let width = readWidth(tag.width, screen);
  if (width === null && initialScale === null) {
    width = content === null ? Math.max(DEFAULT_WIDTH, screen.width) : DEFAULT_WIDTH;
  }
  width = Math.floor(Math.max(width ?? 0, filled));
  return { width, height: Math.ceil((screen.height * width) / screen.width) };
}
