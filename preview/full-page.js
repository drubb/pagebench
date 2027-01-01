// Takes a picture of the whole page. The page scrolls inside the frame, and the frame keeps its
// height: a frame as high as the page would stretch parts with "100vh" and change the layout.
import { injectPageHelpers, runInPage } from "../popup/tools/shared.js";
import { openFrame, toPicture, wait } from "./screenshot.js";

// Chrome cannot draw higher pictures, and large ones need 4 bytes of memory for each pixel
const MAX_HEIGHT = 65_000;
const MAX_PIXELS = 120_000_000;

const POLL_MS = 100;
// Longest time for images and animations, for each part of the page
const IMAGE_WAIT_MS = 2000;
const ANIMATION_WAIT_MS = 1000;
// Part of the progress that belongs to the first scroll through the page
const LOAD_SHARE = 0.2;

// A user style with "!important" is stronger than all styles of the page
const PAGE_STYLE = {
  origin: "USER",
  css: `
    html, body {
      scroll-behavior: auto !important;
      scroll-snap-type: none !important;
      overflow-anchor: none !important;
    }
    [data-pagebench-shot="sticky"] { position: relative !important; inset: auto !important; }
    [data-pagebench-shot="fixed"] { opacity: 0 !important; transition: none !important; }
  `,
};

// Runs in the page, so it must not use anything from outside except the page helpers.
// Returns null if the page changed since the command "start".
function controlPage(command, options) {
  const KEY = "__pageBenchShot";
  const MARK = "data-pagebench-shot";
  const { createsFixedContainingBlock, flatParent } = window.__pageBenchShared ?? {};

  if (command === "start") {
    const { body } = document;
    let scroller = document.scrollingElement ?? document.documentElement;
    // With "overflow: auto" on <html> and <body>, the body scrolls instead of the document
    if (
      body &&
      scroller.scrollHeight <= scroller.clientHeight &&
      body.scrollHeight > body.clientHeight &&
      /auto|scroll/.test(getComputedStyle(body).overflowY)
    ) {
      scroller = body;
    }
    const { scrollLeft: left, scrollTop: top } = scroller;
    window[KEY] = { scroller, left, top, hideFixed: false, marked: new Set() };
  }

  const state = window[KEY];
  if (!state) return null;
  const { scroller, marked } = state;

  if (command === "stop") {
    for (const el of marked) el.removeAttribute(MARK);
    scroller.scrollTo({ left: state.left, top: state.top, behavior: "instant" });
    delete window[KEY];
    return true;
  }

  const isOnPage = (el) => {
    for (let node = flatParent(el); node; node = flatParent(node)) {
      if (createsFixedContainingBlock(getComputedStyle(node))) return false;
    }
    return true;
  };
  const sticksToPage = (el) => {
    for (let node = flatParent(el); node && node !== scroller; node = flatParent(node)) {
      if (node === document.body) return true;
      if (/auto|scroll|hidden/.test(getComputedStyle(node).overflow)) return false;
    }
    return true;
  };
  const mark = (el, value) => {
    el.setAttribute(MARK, value);
    marked.add(el);
  };
  const markAll = (root) => {
    for (const el of root.querySelectorAll("*")) {
      if (el.hasAttribute(MARK)) continue;
      if (el.hasAttribute("data-pagebench")) {
        // Hides only the pill, see overlay-shared.js
        if (state.hideFixed) mark(el, "overlay");
        continue;
      }
      const { position, zIndex } = getComputedStyle(el);
      if (position === "sticky" && sticksToPage(el)) mark(el, "sticky");
      // Elements behind the page are backgrounds
      if (position === "fixed" && state.hideFixed && !(Number(zIndex) < 0) && isOnPage(el)) {
        mark(el, "fixed");
      }
      const shadowRoot = el instanceof HTMLElement && chrome.dom.openOrClosedShadowRoot(el);
      if (shadowRoot) markAll(shadowRoot);
    }
  };

  if (command === "scroll") {
    state.hideFixed = options.hideFixed;
    scroller.scrollTo({ left: 0, top: options.top, behavior: "instant" });
  }
  // Again at each step, because pages change their header while they scroll
  markAll(document);

  // An image outside the visible part of the frame does not load, so it must not count
  const isWaitingFor = (img) => {
    if (img.complete || !img.checkVisibility()) return false;
    if (!options.part) return true;
    const { x, y, width, height } = options.part;
    const rect = img.getBoundingClientRect();
    return rect.right > x && rect.left < x + width && rect.bottom > y && rect.top < y + height;
  };
  const isRunning = (animation) =>
    animation.playState === "running" &&
    Number.isFinite(animation.effect?.getComputedTiming().endTime);
  return {
    top: scroller.scrollTop,
    pageHeight: scroller.scrollHeight,
    width: scroller.clientWidth,
    height: scroller.clientHeight,
    hasPendingImages: [...document.images].some(isWaitingFor),
    hasAnimations: document.getAnimations().some(isRunning),
  };
}

// Divides the page into parts that are not higher than "step" or the frame. All values are in pixels of the
// screen. "start" is the position in the page, "scroll" the scroll position, and "offset" the
// position in the frame. The first screen has one scroll position, so that a fixed header or footer
// is in the picture once and complete.
export function planStrips({ pageHeight, viewHeight, step }) {
  const strips = [];
  const firstScreen = Math.min(viewHeight, pageHeight);
  const maxScroll = Math.max(0, pageHeight - viewHeight);
  for (let start = 0; start < pageHeight; ) {
    const isFirst = start < firstScreen;
    const height = Math.min(step, viewHeight, (isFirst ? firstScreen : pageHeight) - start);
    const scroll = isFirst ? 0 : Math.min(start, maxScroll);
    strips.push({ start, height, scroll, offset: start - scroll, isFirst });
    start += height;
  }
  return strips;
}

// isCut is true if the page is longer than the picture can be
export async function captureFullPage({ view, tab, onProgress }) {
  const { signal } = view;
  const target = { tabId: tab.id, frameIds: [tab.frameId] };

  async function control(command, options = {}) {
    signal.throwIfAborted();
    const reply = await runInPage(tab, controlPage, { args: [command, options] });
    if (!reply) throw new Error("The page changed.");
    return reply;
  }

  // Waits until the images are loaded and the animations of the page are at their end
  async function settle(part) {
    const startedAt = performance.now();
    for (;;) {
      await wait(POLL_MS);
      const state = await control("look", { part });
      const elapsed = performance.now() - startedAt;
      const isBusy =
        (state.hasPendingImages && elapsed < IMAGE_WAIT_MS) ||
        (state.hasAnimations && elapsed < ANIMATION_WAIT_MS);
      if (!isBusy) return state;
    }
  }

  await injectPageHelpers(tab);
  await chrome.scripting.insertCSS({ target, ...PAGE_STYLE });
  try {
    return await openFrame(view, async ({ ratio, area, showPart, drawPart }) => {
      const plan = (state, maxHeight = Number.POSITIVE_INFINITY) =>
        planStrips({
          pageHeight: Math.min(maxHeight, Math.floor(state.pageHeight * ratio)),
          viewHeight: Math.floor(state.height * ratio),
          step: area.height,
        });

      // The first scroll makes the page load its later parts, which can change its height
      const firstState = await control("start");
      const width = Math.floor(firstState.width * ratio);
      const maxHeight = Math.min(MAX_HEIGHT, Math.floor(MAX_PIXELS / width));
      const loadStrips = plan(firstState, maxHeight);
      for (const [index, { scroll, offset }] of loadStrips.entries()) {
        onProgress((LOAD_SHARE * index) / loadStrips.length);
        await control("scroll", { top: scroll / ratio, hideFixed: false });
        for (let x = 0; x < width; x += area.width) {
          showPart(x, offset);
          await wait(POLL_MS);
        }
      }
      await control("scroll", { top: 0, hideFixed: false });
      const state = await settle();

      const strips = plan(state, maxHeight);
      const last = strips.at(-1);
      let result = new OffscreenCanvas(width, last.start + last.height);
      const context = result.getContext("2d");
      let end = 0;
      for (const strip of strips) {
        onProgress(LOAD_SHARE + ((1 - LOAD_SHARE) * strip.start) / result.height);
        await control("scroll", { top: strip.scroll / ratio, hideFixed: !strip.isFirst });
        const { top } = await control("look");
        // The page can be shorter now, so that it does not scroll as far as planned
        const offset = strip.start - Math.round(top * ratio);
        const height = Math.min(strip.height, Math.floor(state.height * ratio) - offset);
        if (height <= 0) break;
        const region = { x: 0, y: offset, width, height };
        await drawPart(context, region, { x: 0, y: strip.start }, (part) =>
          settle({
            x: part.x / ratio,
            y: part.y / ratio,
            width: part.width / ratio,
            height: part.height / ratio,
          })
        );
        end = strip.start + height;
      }
      if (end < result.height) {
        const shorter = new OffscreenCanvas(width, end);
        shorter.getContext("2d").drawImage(result, 0, 0);
        result = shorter;
      }
      const isCut = Math.floor(state.pageHeight * ratio) > maxHeight;
      return { ...(await toPicture(result, ratio)), isCut };
    });
  } finally {
    // Not with control(), because the page must be restored also after a cancel
    try {
      await runInPage(tab, controlPage, { args: ["stop", {}] });
      await chrome.scripting.removeCSS({ target, ...PAGE_STYLE });
    } catch (err) {
      console.debug("Failed to restore the page after a screenshot:", err);
    }
  }
}
