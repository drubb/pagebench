// Reads the widths at which the media queries of a page change its layout.
import { fetchStylesheets, VIEWPORT_SIZE_MAX, VIEWPORT_SIZE_MIN } from "../popup/tools/shared.js";

// In media queries, em and rem always use the default font size of the browser
const PX_PER_UNIT = { px: 1, em: 16, rem: 16 };
const LENGTH = String.raw`(\d*\.?\d+)(px|em|rem)`;
const MIN_MAX = new RegExp(String.raw`^(min|max)-width\s*:\s*${LENGTH}$`);
const EXACT = new RegExp(String.raw`^width\s*[:=]\s*${LENGTH}$`);
const WIDTH_FIRST = new RegExp(String.raw`(?<![-\w])width\s*([<>]=?)\s*${LENGTH}`);
const LENGTH_FIRST = new RegExp(String.raw`${LENGTH}\s*([<>]=?)\s*width(?![-\w])`);
const OTHER_MEDIA = /^(?:only\s+)?(?:print|speech|tty|tv|projection|handheld)\b/;
const MIRRORED = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

// Runs in the page without arguments, and in the preview for the stylesheets that it loaded.
// It must not use anything from outside.
export function collectMediaRules(sheets) {
  const media = [];
  const unreadable = [];
  let containers = 0;

  const countStyleRules = (rules) => {
    let count = 0;
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule) count++;
      if (rule.cssRules) count += countStyleRules(rule.cssRules);
    }
    return count;
  };
  const visitRules = (rules) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        media.push({ text: rule.media.mediaText, rules: countStyleRules(rule.cssRules) });
      } else if (rule instanceof CSSContainerRule) {
        containers++;
      }
      if (rule instanceof CSSImportRule) {
        if (rule.styleSheet) visitSheet(rule.styleSheet);
      } else if (rule.cssRules) {
        visitRules(rule.cssRules);
      }
    }
  };
  const visitSheet = (sheet) => {
    // Browser extensions can add stylesheets to a page
    if (sheet.href?.startsWith("chrome-extension://")) return;
    const text = sheet.media.mediaText;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      // Stylesheet of another origin without CORS
      if (sheet.href) unreadable.push({ url: sheet.href, media: text });
      return;
    }
    if (text) media.push({ text, rules: countStyleRules(rules) });
    visitRules(rules);
  };
  for (const sheet of sheets ?? [...document.styleSheets, ...document.adoptedStyleSheets]) {
    visitSheet(sheet);
  }
  return { media, unreadable, containers };
}

// The first whole pixel width on the upper side of each change. "min-width: 768px" and
// "max-width: 767.98px" both change the layout at 768, but "max-width: 768px" at 769.
export function getChangeWidths(mediaText) {
  const widths = new Set();
  const toPx = (value, unit) => Number((value * PX_PER_UNIT[unit]).toFixed(3));
  const addStart = (px) => widths.add(Math.ceil(px));
  const addEnd = (px) => widths.add(Math.floor(px) + 1);
  const addRange = (operator, px) => {
    if (operator === ">=" || operator === "<") addStart(px);
    else addEnd(px);
  };

  for (const query of mediaText.toLowerCase().split(",")) {
    if (OTHER_MEDIA.test(query.trim())) continue;
    for (const [, content] of query.matchAll(/\(([^()]*)\)/g)) {
      const feature = content.trim();
      const minMax = MIN_MAX.exec(feature);
      const exact = EXACT.exec(feature);
      const widthFirst = WIDTH_FIRST.exec(feature);
      const lengthFirst = LENGTH_FIRST.exec(feature);
      if (minMax) addRange(minMax[1] === "min" ? ">=" : "<=", toPx(minMax[2], minMax[3]));
      if (exact) {
        addStart(toPx(exact[1], exact[2]));
        addEnd(toPx(exact[1], exact[2]));
      }
      if (widthFirst) addRange(widthFirst[1], toPx(widthFirst[2], widthFirst[3]));
      if (lengthFirst) {
        addRange(MIRRORED[lengthFirst[3]], toPx(lengthFirst[1], lengthFirst[2]));
      }
    }
  }
  return widths;
}

// Adds up the rules for each width. The preview must be able to show both sides of the change.
export function groupBreakpoints(media) {
  const totals = new Map();
  for (const { text, rules } of media) {
    if (rules === 0) continue;
    for (const width of getChangeWidths(text)) {
      if (width <= VIEWPORT_SIZE_MIN || width > VIEWPORT_SIZE_MAX) continue;
      totals.set(width, (totals.get(width) ?? 0) + rules);
    }
  }
  return Array.from(totals, ([width, rules]) => ({ width, rules })).sort(
    (a, b) => a.width - b.width
  );
}

// isComplete is false if a stylesheet stays unreadable
export async function readBreakpoints(tabId, frameId, pageUrl) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: collectMediaRules,
  });
  const { media, unreadable, containers } = injection.result;
  if (unreadable.length === 0) {
    return { breakpoints: groupBreakpoints(media), containers, isComplete: true };
  }
  const { sheets, isComplete } = await fetchStylesheets(
    unreadable.map(({ url }) => url),
    pageUrl
  );
  for (const { url, sheet } of sheets) {
    sheet.media.mediaText = unreadable.find((entry) => entry.url === url)?.media ?? "";
  }
  const loaded = collectMediaRules(sheets.map(({ sheet }) => sheet));
  return {
    breakpoints: groupBreakpoints([...media, ...loaded.media]),
    containers: containers + loaded.containers,
    isComplete,
  };
}
