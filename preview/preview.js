import {
  applyI18n,
  isInjectableUrl,
  resolveViewport,
  t,
  VIEWPORT_CUSTOM_ID,
} from "../popup/tools/shared.js";
import { readBreakpoints } from "./breakpoints.js";
import { captureFullPage } from "./full-page.js";
import { captureFrame, copyImage, saveFile } from "./screenshot.js";
import { selectArea } from "./select-area.js";
import { getLayoutSize } from "./viewport-tag.js";

const vpSelect = document.getElementById("vp-select");
const widthInput = document.getElementById("vp-width");
const heightInput = document.getElementById("vp-height");
const bpPanel = document.getElementById("breakpoints");
const bpStatus = document.getElementById("bp-status");
const bpTable = document.getElementById("bp-table");
const bpRows = document.getElementById("bp-rows");
const bpNote = document.getElementById("bp-note");
const btnRotate = document.getElementById("btn-rotate");
const btnFit = document.getElementById("btn-fit");
const noticeViewportTag = document.getElementById("notice-viewport-tag");
const viewportTagText = document.getElementById("viewport-tag-text");
const btnLayoutWidth = document.getElementById("btn-layout-width");
const noticeJs = document.getElementById("notice-js");
const scaleReadout = document.getElementById("scale-readout");
const urlPill = document.getElementById("url-pill");
const btnScreenshot = document.getElementById("btn-screenshot");
const shotOptions = document.getElementById("shot-options");
const noticeScreenshot = document.getElementById("notice-screenshot");
const btnSaveCopy = document.getElementById("btn-save-copy");
const taskBar = document.getElementById("task-bar");
const taskText = document.getElementById("task-text");
const btnCancel = document.getElementById("btn-cancel");
const btnReload = document.getElementById("btn-reload");
const btnExit = document.getElementById("btn-exit");
const canvas = document.getElementById("canvas");
const stage = document.getElementById("stage");
const bezel = document.getElementById("bezel");
const screenBox = document.getElementById("screen");
const pageLayer = document.getElementById("page-layer");
const frame = document.getElementById("preview-frame");

const BEZEL_EXTRA = {
  phone: { w: 32, h: 60 },
  tablet: { w: 40, h: 52 },
  desktop: { w: 24, h: 42 },
};

// Phones and tablets have no wide scrollbars. A user style is weaker than the styles of the page,
// so its own scrollbars stay as they are, also the hidden ones of carousels.
// The track inherits the background color of its element. Without it, dark pages get a white track.
const THIN_SCROLLBARS = {
  origin: "USER",
  css: `
    ::-webkit-scrollbar { width: 6px; height: 6px; background-color: inherit; }
    ::-webkit-scrollbar-thumb { background: #8c8c8c; border-radius: 3px; }
    ::-webkit-scrollbar-corner { background: transparent; }
  `,
};

const SHOT_OPTIONS_STORAGE_KEY = "screenshotOptions";

let currentTabId = null;
let viewport = resolveViewport({ presetId: "phone-std" });
let fitHeight = false;
// Text of the viewport tag, null if the page has none, and undefined until the page is loaded
let viewportTag;
// The user wants the width of the device, although the viewport tag asks for another one
let useDeviceWidth = false;
// Size of the page in the frame, in its own CSS pixels
let layout = { width: viewport.width, height: viewport.height };
let targetUrl = "";
let hasThinScrollbars = false;
let breakpoints = [];
let isCapturing = false;
// AbortController of the running screenshot
let screenshotTask = null;
// Picture that could not be copied to the clipboard
let unsavedPicture = null;
let noticeTimer = 0;

// On macOS, scrollbars usually take no space. A style would change that.
function hasWideScrollbars() {
  const box = document.createElement("div");
  box.style.cssText = "position:absolute;visibility:hidden;width:50px;height:50px;overflow:scroll";
  document.body.append(box);
  const isWide = box.offsetWidth > box.clientWidth;
  box.remove();
  return isWide;
}

async function styleScrollbars(frameId) {
  const change = hasThinScrollbars ? chrome.scripting.insertCSS : chrome.scripting.removeCSS;
  try {
    await change({ target: { tabId: currentTabId, frameIds: [frameId] }, ...THIN_SCROLLBARS });
  } catch (err) {
    // For example an error page, or a frame that is gone
    console.debug("Failed to style the scrollbars of a frame:", err);
  }
}

async function updateScrollbars() {
  const isThin = viewport.group !== "desktop" && hasWideScrollbars();
  if (isThin === hasThinScrollbars || !currentTabId) return;
  hasThinScrollbars = isThin;
  const frames = await chrome.webNavigation.getAllFrames({ tabId: currentTabId });
  for (const { frameId } of frames ?? []) {
    if (frameId !== 0) styleScrollbars(frameId);
  }
}

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, parentFrameId }) => {
  if (tabId !== currentTabId || frameId === 0) return;
  // Each new page in the preview, and in the frames inside it, needs the style again
  if (hasThinScrollbars) styleScrollbars(frameId);
  // The list belongs to the previous page
  if (parentFrameId === 0) bpPanel.hidePopover();
});

// Size that the page has on a real device. Desktop browsers ignore the viewport tag.
function getDeviceLayout({ group, width, height }) {
  if (group === "desktop" || viewportTag === undefined) return { width, height };
  return getLayoutSize(viewportTag, { width, height });
}

function updateViewportTagNotice(deviceLayout) {
  const isSame = deviceLayout.width === viewport.width;
  noticeViewportTag.hidden = isSame;
  if (isSame) return;
  const width = String(deviceLayout.width);
  const reason =
    viewportTag === null
      ? t("vpNoticeNoTag", undefined, "This page has no viewport tag.")
      : t(
          "vpNoticeOtherWidth",
          undefined,
          "With its viewport tag, this page does not use the device width."
        );
  const result = useDeviceWidth
    ? t("vpNoticeRealWidth", [width], `Real phones and tablets show it ${width} px wide.`)
    : t(
        "vpNoticeShownWidth",
        [width],
        `It is shown ${width} px wide, as on real phones and tablets.`
      );
  const text = `${reason} ${result}`;
  // Screen readers read the notice again after each change
  if (viewportTagText.textContent !== text) viewportTagText.textContent = text;
  const other = useDeviceWidth ? width : String(viewport.width);
  const label = t("vpNoticeShowWidth", [other], `Show ${other} px wide`);
  if (btnLayoutWidth.textContent !== label) btnLayoutWidth.textContent = label;
}

function layoutViewport() {
  // The layout must not change between the parts of a screenshot
  if (isCapturing) return;
  const { presetId, group, rotated, width, height } = viewport;
  const extra = BEZEL_EXTRA[group] || BEZEL_EXTRA.desktop;

  bezel.dataset.device = group;
  bezel.dataset.rotated = String(rotated);

  const deviceLayout = getDeviceLayout(viewport);
  layout = useDeviceWidth ? { width, height } : deviceLayout;
  updateViewportTagNotice(deviceLayout);
  const pageScale = width / layout.width;
  screenBox.style.width = `${width}px`;
  screenBox.style.height = `${height}px`;
  frame.style.width = `${layout.width}px`;
  frame.style.height = `${layout.height}px`;
  pageLayer.style.transform = pageScale === 1 ? "" : `scale(${pageScale})`;

  const bezelW = width + extra.w;
  const bezelH = height + extra.h;

  const canvasPad = 80; // 40px horizontal margin on each side, 32px + 48px vertical
  const availW = Math.max(240, canvas.clientWidth - canvasPad);
  const availH = Math.max(240, canvas.clientHeight - canvasPad);
  const ratio = Math.min(1, availW / bezelW, fitHeight ? availH / bezelH : 1);
  const scale = ratio < 1 ? Math.max(0.1, Math.floor(ratio * 1000) / 1000) : 1;

  bezel.style.transform = scale < 1 ? `scale(${scale})` : "";
  bezel.style.setProperty("--zoom", String(1 / (scale * pageScale)));
  bezel.classList.toggle("is-scaled", scale < 1 || pageScale !== 1);
  stage.style.width = `${Math.ceil(bezelW * scale)}px`;
  stage.style.height = `${Math.ceil(bezelH * scale)}px`;

  vpSelect.value = presetId;
  if (document.activeElement !== widthInput) widthInput.value = String(width);
  if (document.activeElement !== heightInput) heightInput.value = String(height);
  btnRotate.classList.toggle("is-active", rotated);
  btnRotate.setAttribute("aria-pressed", String(rotated));
  btnFit.classList.toggle("is-active", fitHeight);
  btnFit.setAttribute("aria-pressed", String(fitHeight));

  const percent = Math.round(scale * pageScale * 100);
  scaleReadout.textContent = percent === 100 ? "" : `${percent}%`;
  markCurrentRange();
}

// Shows between which breakpoints the current width is
function markCurrentRange() {
  if (breakpoints.length === 0) return;
  const { width } = layout;
  const next = breakpoints.findIndex((item) => item.width > width);
  const current = next === -1 ? breakpoints.length - 1 : next - 1;
  const from = String(breakpoints[current]?.width ?? "");
  const to = String((breakpoints[next]?.width ?? 0) - 1);
  if (current === -1) {
    bpStatus.textContent = t("vpBpRangeFirst", [to], `Current range: up to ${to} px`);
  } else if (next === -1) {
    bpStatus.textContent = t("vpBpRangeLast", [from], `Current range: from ${from} px`);
  } else {
    bpStatus.textContent = t("vpBpRange", [from, to], `Current range: ${from} to ${to} px`);
  }
  for (const [index, row] of [...bpRows.rows].entries()) {
    row.classList.toggle("is-current", index === current);
    for (const button of row.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(Number(button.value) === width));
    }
  }
}

function makeBreakpointRow({ width, rules }) {
  const row = document.createElement("tr");
  for (const value of [width - 1, width]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toolbar-btn bp-width";
    button.value = String(value);
    button.textContent = String(value);
    button.title = t("vpBpSetWidth", [String(value)], `Set the width to ${value} px`);
    row.insertCell().append(button);
  }
  row.insertCell().textContent = String(rules);
  return row;
}

// The frame of the page. Frames inside the page have other parents.
async function getPageFrameId() {
  const frames = await chrome.webNavigation.getAllFrames({ tabId: currentTabId });
  return frames.find(({ parentFrameId }) => parentFrameId === 0).frameId;
}

async function loadBreakpoints() {
  breakpoints = [];
  bpTable.hidden = true;
  bpNote.hidden = true;
  bpStatus.textContent = t("vpBpLoading", undefined, "Reading the stylesheets…");
  const url = targetUrl;
  try {
    const result = await readBreakpoints(currentTabId, await getPageFrameId(), url);
    // The page changed in the meantime
    if (url !== targetUrl) return;

    breakpoints = result.breakpoints;
    bpRows.replaceChildren(...breakpoints.map(makeBreakpointRow));
    bpTable.hidden = breakpoints.length === 0;
    bpStatus.textContent = t("vpBpNone", undefined, "The CSS of this page has no breakpoints.");
    markCurrentRange();

    const notes = [];
    if (!result.isComplete) {
      notes.push(
        t(
          "vpBpIncomplete",
          undefined,
          "Some stylesheets could not be read, so breakpoints can be missing."
        )
      );
    }
    if (result.containers > 0) {
      const count = String(result.containers);
      notes.push(
        t(
          "vpBpContainers",
          [count],
          `Container queries: ${count}. They depend on the width of elements, not of the page.`
        )
      );
    }
    bpNote.textContent = notes.join(" ");
    bpNote.hidden = notes.length === 0;
  } catch (err) {
    console.debug("Failed to read the breakpoints:", err);
    bpStatus.textContent = t("vpBpFailed", undefined, "The stylesheets could not be read.");
  }
}

function applyState(state) {
  viewport = resolveViewport(state) || viewport;
  fitHeight = Boolean(state.fit);
  viewportTag = state.viewportTag;
  useDeviceWidth = Boolean(state.deviceWidth);
  noticeJs.hidden = !state.jsBlocked;
  layoutViewport();
  updateScrollbars();
}

function setTargetUrl(url) {
  targetUrl = url;
  try {
    const parsed = new URL(url);
    urlPill.textContent = parsed.hostname + (parsed.pathname !== "/" ? parsed.pathname : "");
    urlPill.title = url;
  } catch {
    urlPill.textContent = url;
  }
}

async function sendViewport() {
  if (!currentTabId) return;
  await chrome.runtime.sendMessage({
    type: "VP_SET_PRESET",
    tabId: currentTabId,
    url: window.location.href,
    presetId: viewport.presetId,
    rotated: viewport.rotated,
    width: viewport.width,
    height: viewport.height,
    fit: fitHeight,
    deviceWidth: useDeviceWidth,
  });
}

async function setViewport(options) {
  const next = resolveViewport(options);
  if (!next) return;
  viewport = next;
  layoutViewport();
  updateScrollbars();
  try {
    await sendViewport();
  } catch (err) {
    console.debug("Failed to persist preview size:", err);
  }
}

vpSelect.addEventListener("change", () => {
  // "Custom size" starts from the current size
  setViewport({ presetId: vpSelect.value, width: viewport.width, height: viewport.height });
});

for (const input of [widthInput, heightInput]) {
  input.addEventListener("change", () => {
    const width = Number(widthInput.value) || viewport.width;
    const height = Number(heightInput.value) || viewport.height;
    setViewport({ presetId: VIEWPORT_CUSTOM_ID, width, height });
    // Show the size in use, also if the entry was empty or out of range
    widthInput.value = String(viewport.width);
    heightInput.value = String(viewport.height);
  });
}

bpPanel.addEventListener("toggle", (e) => {
  if (e.newState === "open") loadBreakpoints();
});

bpRows.addEventListener("click", (e) => {
  const button = e.target.closest("button");
  if (!button) return;
  const width = Number(button.value);
  const next = resolveViewport({
    presetId: VIEWPORT_CUSTOM_ID,
    width,
    height: viewport.height,
  });
  // The button must set the width of the page, also if its viewport tag asks for another one
  if (getDeviceLayout(next).width !== width) useDeviceWidth = true;
  setViewport(next);
});

btnRotate.addEventListener("click", () => {
  const { presetId, rotated, width, height } = viewport;
  // A custom size has no base orientation, so rotation swaps its two values
  setViewport({ presetId, rotated: !rotated, width: height, height: width });
});

btnLayoutWidth.addEventListener("click", () => {
  useDeviceWidth = !useDeviceWidth;
  setViewport(viewport);
});

btnFit.addEventListener("click", () => {
  fitHeight = !fitHeight;
  setViewport(viewport);
});

// replace() adds no entry to the tab history. The blank page in between forces a real load, also
// if only the #fragment differs.
// Loads the address again, also if only its fragment is different. The empty page in between must be
// there before the next address starts, or it can replace the page.
let cancelLoadInFrame = null;

function loadInFrame(url) {
  cancelLoadInFrame?.();
  const waiting = new AbortController();
  cancelLoadInFrame = () => waiting.abort();
  const onLoad = () => {
    // The load event can also belong to the page before. A page of another origin has no document here.
    if (frame.contentDocument?.URL !== "about:blank") return;
    waiting.abort();
    frame.contentWindow.location.replace(url);
  };
  frame.addEventListener("load", onLoad, { signal: waiting.signal });
  frame.contentWindow.location.replace("about:blank");
}

function hideNotice() {
  clearTimeout(noticeTimer);
  noticeScreenshot.hidden = true;
  noticeScreenshot.textContent = "";
  btnSaveCopy.hidden = true;
  unsavedPicture = null;
}

function showNotice(text, { isError = false, duration = isError ? 4000 : 1500 } = {}) {
  hideNotice();
  noticeScreenshot.textContent = text;
  noticeScreenshot.classList.toggle("is-error", isError);
  noticeScreenshot.hidden = false;
  noticeTimer = setTimeout(hideNotice, duration);
}

// Covers the toolbar, so that nothing changes the preview in the meantime
function showTask(text) {
  taskText.textContent = text;
  taskBar.hidden = false;
  for (const part of document.querySelectorAll(".toolbar-left, .toolbar-right")) part.inert = true;
}

function hideTask() {
  if (taskBar.hidden) return;
  taskBar.hidden = true;
  for (const part of document.querySelectorAll(".toolbar-left, .toolbar-right")) part.inert = false;
  btnScreenshot.focus();
}

function getShotOptions() {
  return Object.fromEntries(new FormData(shotOptions));
}

function showShotOptions() {
  const labelOf = (name) =>
    shotOptions.querySelector(`input[name="${name}"]:checked`).parentElement.textContent.trim();
  const area = labelOf("area");
  const output = labelOf("output");
  btnScreenshot.title = t(
    "vpScreenshotTitle",
    [area, output],
    `Screenshot at full size, without the device frame: ${area}, ${output}`
  );
}

async function loadShotOptions() {
  try {
    const stored = await chrome.storage.local.get(SHOT_OPTIONS_STORAGE_KEY);
    for (const [name, value] of Object.entries(stored[SHOT_OPTIONS_STORAGE_KEY] ?? {})) {
      const inputs = [...shotOptions.querySelectorAll("input")];
      const input = inputs.find((item) => item.name === name && item.value === value);
      if (input) input.checked = true;
    }
  } catch (err) {
    console.debug("Failed to load the screenshot options:", err);
  }
  showShotOptions();
}

shotOptions.addEventListener("change", async () => {
  showShotOptions();
  try {
    await chrome.storage.local.set({ [SHOT_OPTIONS_STORAGE_KEY]: getShotOptions() });
  } catch (err) {
    console.debug("Failed to save the screenshot options:", err);
  }
});

async function capture(area, view) {
  if (area === "visible") {
    return { ...(await captureFrame(view)), ...layout };
  }
  if (area === "select") {
    showTask(t("vpShotSelectHint", undefined, "Drag a box over the page to take a screenshot"));
    const region = await selectArea({
      layer: document.getElementById("select-layer"),
      boxEl: document.getElementById("select-box"),
      sizeEl: document.getElementById("select-size"),
      signal: view.signal,
    });
    hideTask();
    isCapturing = true;
    return captureFrame(view, region);
  }
  const onProgress = (share) => {
    const percent = String(Math.round(share * 100));
    showTask(t("vpShotProgress", [percent], `Screenshot of the full page: ${percent}%`));
  };
  onProgress(0);
  btnCancel.focus();
  const tab = { id: currentTabId, frameId: await getPageFrameId() };
  return captureFullPage({ view, tab, onProgress });
}

async function deliver({ blob, width, height, isCut }, output) {
  const file = { blob, name: `${new URL(targetUrl).hostname}-${width}x${height}.png` };
  if (output === "save") {
    saveFile(file.blob, file.name);
  } else {
    try {
      await copyImage(blob);
    } catch (err) {
      // For example if another window has the focus
      console.debug("Failed to copy a screenshot:", err);
      showNotice(t("vpShotCopyFailed", undefined, "The screenshot could not be copied."), {
        isError: true,
        duration: 30_000,
      });
      unsavedPicture = file;
      btnSaveCopy.hidden = false;
      return;
    }
  }
  const done =
    output === "save"
      ? t("vpScreenshotSaved", undefined, "✓ Screenshot saved")
      : t("vpScreenshotCopied", undefined, "✓ Screenshot copied");
  if (isCut) {
    const cut = t("vpShotCut", undefined, "The page is too long, so its end is missing.");
    showNotice(`${done}. ${cut}`, { duration: 5000 });
  } else {
    showNotice(done);
  }
}

btnScreenshot.addEventListener("click", async () => {
  if (screenshotTask || !targetUrl) return;
  screenshotTask = new AbortController();
  const { signal } = screenshotTask;
  const { area, output } = getShotOptions();
  // The button stays enabled, because a disabled button loses the keyboard focus
  btnScreenshot.setAttribute("aria-busy", "true");
  hideNotice();
  bpPanel.hidePopover();
  shotOptions.hidePopover();
  // The user selects an area in the normal preview
  isCapturing = area !== "select";
  try {
    const picture = await capture(area, { canvas, stage, frame, signal });
    hideTask();
    await deliver(picture, output);
  } catch (err) {
    hideTask();
    if (!signal.aborted) {
      console.debug("Failed to take a screenshot:", err);
      showNotice(
        t("vpScreenshotFailed", undefined, "Screenshot failed. Keep this tab open and try again."),
        { isError: true }
      );
    }
  } finally {
    screenshotTask = null;
    isCapturing = false;
    btnScreenshot.removeAttribute("aria-busy");
    layoutViewport();
  }
});

btnCancel.addEventListener("click", () => screenshotTask?.abort());

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !taskBar.hidden) screenshotTask?.abort();
});

btnSaveCopy.addEventListener("click", () => {
  const { blob, name } = unsavedPicture;
  saveFile(blob, name);
  showNotice(t("vpScreenshotSaved", undefined, "✓ Screenshot saved"));
});

btnReload.addEventListener("click", () => {
  // targetUrl follows links and pushState in the frame. frame.src keeps the first page.
  if (targetUrl) loadInFrame(targetUrl);
});

btnExit.addEventListener("click", async () => {
  if (currentTabId) {
    try {
      await chrome.runtime.sendMessage({ type: "VP_RESET", tabId: currentTabId });
      return;
    } catch {
      // Fallback below
    }
  }
  if (isInjectableUrl(targetUrl)) {
    window.location.href = targetUrl;
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "session" || !currentTabId) return;
  const change = changes[`vp:${currentTabId}`];
  const next = change?.newValue;
  if (!next) return;
  if (next.retryReady && !change.oldValue?.retryReady && isInjectableUrl(next.retryUrl)) {
    loadInFrame(next.retryUrl);
  }
  if (isInjectableUrl(next.url)) setTargetUrl(next.url);
  applyState(next);
});

const resizeObserver = new ResizeObserver(() => layoutViewport());
resizeObserver.observe(canvas);

async function init() {
  applyI18n(document);
  loadShotOptions();

  const params = new URLSearchParams(window.location.search);
  const urlParam = params.get("url") || "";

  try {
    const tab = await chrome.tabs.getCurrent();
    currentTabId = tab?.id ?? null;
  } catch {
    currentTabId = null;
  }

  let initialState = null;
  if (currentTabId) {
    try {
      const stored = await chrome.storage.session.get(`vp:${currentTabId}`);
      initialState = stored[`vp:${currentTabId}`] ?? null;
    } catch {
      initialState = null;
    }
  }

  applyState(
    initialState || {
      presetId: params.get("preset") || "phone-std",
      rotated: params.get("rotated") === "1",
      width: params.get("width"),
      height: params.get("height"),
    }
  );

  const initialUrl = [initialState?.url, urlParam].find((url) => isInjectableUrl(url));
  if (!initialUrl) return;
  setTargetUrl(initialUrl);
  // Ensure the framing rules are active before loading the iframe
  // (handles tab reloads, Back/Forward navigation, and extension reloads).
  try {
    await sendViewport();
  } catch (err) {
    console.debug("Failed to ensure preview framing rules:", err);
  }
  frame.src = initialUrl;
}

init();
