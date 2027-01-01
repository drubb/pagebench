import { createA11yAudit } from "./tools/a11y.js";
import { createCachingAudit } from "./tools/caching.js";
import { createColorsAudit } from "./tools/colors.js";
import { createFontsInspector } from "./tools/fonts.js";
import { createHeaderInspector } from "./tools/headers.js";
import { checkLinks } from "./tools/link-check.js";
import { createMetaInspector } from "./tools/meta.js";

import { createPageLoadInspector } from "./tools/pageload.js";
import { createRequestsInspector } from "./tools/requests.js";
import { createQuickReset } from "./tools/reset.js";
import { createSecurityAudit } from "./tools/security.js";
import {
  applyI18n,
  frameTarget,
  hasOptionalPermission,
  isHtmlDocument,
  isInjectableUrl,
  OVERLAYS,
  overlayOptionsKey,
  sortToolGrids,
  t,
  tCount,
  toolStateKey,
  wireTablistKeyboard,
} from "./tools/shared.js";
import { createStorageInspector } from "./tools/storage.js";
import { createSvgAudit } from "./tools/svg.js";
import { createTechDetector } from "./tools/tech.js";
import {
  cappedListText,
  countGaps,
  createEmptyState,
  gapsText,
  makeBadge,
  makeEl,
  makeListItem,
  makeSwatch,
  notCheckedText,
  setPill,
  wireTabs,
} from "./tools/ui.js";
import { createVitalsInspector } from "./tools/vitals.js";

const VIEWS = Object.fromEntries(
  Array.from(document.querySelectorAll(".view"), (el) => [el.id.replace("view-", ""), el])
);

const hostPill = document.getElementById("host-pill");
const appVersionEl = document.getElementById("app-version");
const restrictedBanner = document.getElementById("restricted-banner");
const previewBanner = document.getElementById("preview-banner");
const srStatus = document.getElementById("sr-status");

// Dashboard tab controls
const dashTabAudits = document.getElementById("dash-tab-audits");
const dashTabOverlays = document.getElementById("dash-tab-overlays");
const dashPanelAudits = document.getElementById("dash-panel-audits");
const dashPanelOverlays = document.getElementById("dash-panel-overlays");
const dashOverlayDot = document.getElementById("dash-overlay-dot");
const dashboardFooterNote = document.getElementById("dashboard-footer-note");
const toggleNetCache = document.getElementById("toggle-net-cache");
const toggleNetCss = document.getElementById("toggle-net-css");
const toggleNetJs = document.getElementById("toggle-net-js");
const toggleNetImg = document.getElementById("toggle-net-img");
const qtCacheLabel = document.getElementById("qt-cache-label");
const qtCssLabel = document.getElementById("qt-css-label");
const qtJsLabel = document.getElementById("qt-js-label");
const qtImgLabel = document.getElementById("qt-img-label");
const btnQuickReload = document.getElementById("btn-quick-reload");
const viewportBar = document.getElementById("viewport-bar");
const vpPresetSelect = document.getElementById("vp-preset-select");
const vpDimsBadge = document.getElementById("vp-dims-badge");
const btnVpRotate = document.getElementById("btn-vp-rotate");
const btnVpReset = document.getElementById("btn-vp-reset");
let quickReloadNeeded = false;
let viewportErrorNote = "";
let viewportState = null;
let viewportUpdateInFlight = false;
let isPreviewMode = false;
let previewFrameId = 0;
let previewTargetUrl = "";
// One object for all audits. In the preview it follows the frame, which changes on every reload.
let auditTab = null;
let currentDashTab = "audits";

// The Magnifier maps page coordinates to a screenshot of the full tab, which fails in a frame
const PREVIEW_DISABLED_OVERLAYS = new Set(["magnifier"]);
let hasContentSettingsPerm = false;
let lastDashboardTrigger = null;
let overlayToggleInFlight = false;

const DASH_TAB_STORAGE_KEY = "dashboardActiveTab";
const overlayState = Object.fromEntries(Object.keys(OVERLAYS).map((tool) => [tool, false]));

function syncOverlayCard(tool, enabled) {
  overlayState[tool] = Boolean(enabled);
  const card = document.querySelector(`[data-overlay-card="${tool}"]`);
  const btn = document.querySelector(`[data-toggle-overlay="${tool}"]`);
  if (card) card.classList.toggle("is-active", Boolean(enabled));
  if (btn) btn.setAttribute("aria-pressed", String(Boolean(enabled)));
  if (dashOverlayDot) {
    dashOverlayDot.hidden = !Object.values(overlayState).some(Boolean);
  }
}

// Locks the card on the dashboard and the switch in the detail view
function setOverlayDisabled(tool, disabled) {
  const card = document.querySelector(`[data-overlay-card="${tool}"]`);
  const btn = document.querySelector(`[data-toggle-overlay="${tool}"]`);
  if (btn) btn.disabled = Boolean(disabled);
  document.getElementById(`toggle-${OVERLAY_UI[tool].id}-detail`).disabled = Boolean(disabled);
  const moreBtn = card?.querySelector(".tool-more-btn");
  if (moreBtn) moreBtn.disabled = Boolean(disabled && isPreviewMode);
}

function updateDashboardFooterNote() {
  if (!dashboardFooterNote) return;
  if (viewportErrorNote) {
    dashboardFooterNote.textContent = viewportErrorNote;
    dashboardFooterNote.classList.add("is-warn");
    return;
  }
  if (quickReloadNeeded) {
    dashboardFooterNote.textContent = t("footerNoteReload", undefined, "Reload to apply.");
    dashboardFooterNote.classList.add("is-warn");
    return;
  }
  dashboardFooterNote.classList.remove("is-warn");
  dashboardFooterNote.textContent =
    currentDashTab === "overlays"
      ? t("footerNoteOverlays", undefined, "Click card to toggle • ▸ details")
      : t("footerNoteAudits", undefined, "Click any tool to inspect.");
}

function syncViewportUI(state, locked) {
  viewportState = state ?? null;
  const active = Boolean(viewportState?.presetId) && !locked;

  if (viewportBar) {
    viewportBar.classList.toggle("is-active", active);
  }
  if (vpPresetSelect) {
    vpPresetSelect.value = active ? viewportState.presetId : "";
    vpPresetSelect.disabled = Boolean(locked) || viewportUpdateInFlight;
    vpPresetSelect.title = activeTab?.incognito
      ? t("vpIncognito", undefined, "Not available in incognito windows")
      : "";
  }
  if (btnVpRotate) {
    const rotated = Boolean(active && viewportState.rotated);
    btnVpRotate.disabled = !active || viewportUpdateInFlight;
    btnVpRotate.classList.toggle("is-active", rotated);
    btnVpRotate.setAttribute("aria-pressed", String(rotated));
  }
  if (btnVpReset) {
    btnVpReset.hidden = !active;
    btnVpReset.disabled = !active || viewportUpdateInFlight;
  }
  if (vpDimsBadge) {
    // The select shows the size of a preset, but not a rotated or custom size
    const showDims = active && (viewportState.rotated || viewportState.presetId === "custom");
    vpDimsBadge.textContent = showDims ? `${viewportState.width}×${viewportState.height}` : "";
    vpDimsBadge.hidden = !showDims;
  }
}

function updateHostPill() {
  try {
    hostPill.textContent = new URL(previewTargetUrl).hostname;
  } catch {
    hostPill.textContent = t("vpLabel", undefined, "Viewport");
  }
}

async function refreshViewportState() {
  if (!activeTab?.id || activeTab.incognito || (!canInject && !isPreviewMode)) {
    syncViewportUI(null, true);
    return;
  }
  try {
    const res = await chrome.runtime.sendMessage({
      type: "VP_GET_STATE",
      tabId: activeTab.id,
    });
    if (res?.ok) {
      if (res.isPreview && res.target?.frameId > 0) {
        if (isPreviewMode && !previewFrameId) {
          // The popup was opened before the page was loaded in the preview
          init();
          return;
        }
        previewFrameId = res.target.frameId;
        previewTargetUrl = res.target.url || previewTargetUrl;
        if (auditTab) Object.assign(auditTab, { url: previewTargetUrl, frameId: previewFrameId });
        updateHostPill();
      }
      syncViewportUI(res.state, false);
    } else {
      syncViewportUI(null, false);
    }
  } catch (err) {
    console.debug("Failed to read viewport state:", err);
    syncViewportUI(null, false);
  }
}

async function applyViewportSelection(options, { closeOnSuccess = false } = {}) {
  if (!activeTab?.id || (!canInject && !isPreviewMode) || viewportUpdateInFlight) return;
  viewportUpdateInFlight = true;
  viewportErrorNote = "";
  updateDashboardFooterNote();
  syncViewportUI(viewportState, false);

  try {
    const res = await chrome.runtime.sendMessage({
      type: "VP_SET_PRESET",
      tabId: activeTab.id,
      url: activeTab.url,
      ...options,
    });
    if (res?.ok) {
      syncViewportUI(res.state, false);
      if (res.state) {
        announce(
          t(
            "vpAppliedStatus",
            [String(res.state.width), String(res.state.height)],
            `Viewport set to ${res.state.width} × ${res.state.height}.`
          )
        );
        if (closeOnSuccess) {
          window.close();
          return;
        }
      } else {
        announce(t("vpResetStatus", undefined, "Viewport reset to browser default."));
        if (isPreviewMode) {
          window.close();
          return;
        }
      }
    } else {
      console.warn("Viewport preview update failed:", res?.code, res?.error);
      syncViewportUI(viewportState, false);
      viewportErrorNote = t("vpApplyError", undefined, "Could not update viewport preview.");
      updateDashboardFooterNote();
      announce(viewportErrorNote);
    }
  } catch (err) {
    console.error("Failed to update viewport preset:", err);
    syncViewportUI(viewportState, false);
    viewportErrorNote = t("vpApplyError", undefined, "Could not update viewport preview.");
    updateDashboardFooterNote();
    announce(viewportErrorNote);
  } finally {
    viewportUpdateInFlight = false;
    syncViewportUI(viewportState, activeTab.incognito || (!canInject && !isPreviewMode));
  }
}

function setQuickReloadNeeded(needed) {
  quickReloadNeeded = Boolean(needed);
  if (btnQuickReload) {
    btnQuickReload.classList.toggle("is-needed", quickReloadNeeded);
  }
  updateDashboardFooterNote();
}

function syncQuickToggleUI(input, label, enabled, locked) {
  if (input) {
    input.checked = Boolean(enabled);
    input.disabled = Boolean(locked);
  }
  if (label) {
    label.classList.toggle("is-disabled", !enabled && !locked);
    label.classList.toggle("is-locked", Boolean(locked));
  }
}

// type: message to the service worker. state: name of the value in its answer.
const NET_TOGGLES = {
  cache: {
    input: toggleNetCache,
    label: qtCacheLabel,
    type: "NET_SET_CACHE",
    state: "cacheEnabled",
    name: t("qtNameCache", undefined, "Browser cache"),
  },
  css: {
    input: toggleNetCss,
    label: qtCssLabel,
    type: "NET_SET_CSS",
    state: "cssEnabled",
    name: "CSS",
  },
  js: {
    input: toggleNetJs,
    label: qtJsLabel,
    type: "NET_SET_JS",
    state: "jsEnabled",
    name: "JavaScript",
  },
  img: {
    input: toggleNetImg,
    label: qtImgLabel,
    type: "NET_SET_IMG",
    state: "imgEnabled",
    name: t("qtNameImages", undefined, "Images"),
  },
};

function isNetToggleLocked(kind) {
  if (!isPreviewMode) return !activeTab?.id || !canInject;
  // Chrome applies the JavaScript setting of the top page, which is the extension in a preview
  return kind === "js" || !previewFrameId;
}

async function refreshNetToggles() {
  const available = Boolean(activeTab?.id && (canInject || isPreviewMode));
  if (btnQuickReload) btnQuickReload.disabled = !available;
  if (!available) {
    for (const { input, label } of Object.values(NET_TOGGLES)) {
      syncQuickToggleUI(input, label, true, true);
    }
    return;
  }
  hasContentSettingsPerm = await hasOptionalPermission("contentSettings");
  try {
    const res = await chrome.runtime.sendMessage({
      type: "NET_GET_STATE",
      tabId: activeTab.id,
      url: isPreviewMode ? previewTargetUrl : activeTab.url,
    });
    if (!res?.ok) return;
    for (const [kind, { input, label, state }] of Object.entries(NET_TOGGLES)) {
      syncQuickToggleUI(input, label, res[state], isNetToggleLocked(kind));
    }
  } catch (err) {
    console.debug("Failed to read quick toggle state:", err);
  }
}

async function handleNetToggle(kind, desired) {
  if (isNetToggleLocked(kind)) return;
  const { input, label, type, state, name } = NET_TOGGLES[kind];

  try {
    input.disabled = true;
    const res = await chrome.runtime.sendMessage({
      type,
      tabId: activeTab.id,
      url: activeTab.url,
      frameId: previewFrameId,
      enabled: desired,
    });
    if (res?.ok) {
      const actual = res[state];
      syncQuickToggleUI(input, label, actual, false);
      if (res.needsReload) setQuickReloadNeeded(true);
      const msgKey = actual
        ? res.needsReload
          ? "qtToggleEnabledReload"
          : "qtToggleEnabled"
        : res.needsReload
          ? "qtToggleDisabledReload"
          : "qtToggleDisabled";
      announce(
        t(
          msgKey,
          [name],
          `${name} ${actual ? "enabled" : "disabled"}${res.needsReload ? ". Reload to apply." : "."}`
        )
      );
    } else {
      syncQuickToggleUI(input, label, !desired, false);
      announce(t("qtToggleError", [name], `Could not update ${name.toLowerCase()} setting.`));
    }
  } catch (err) {
    console.error(`Failed to toggle ${kind}:`, err);
    syncQuickToggleUI(input, label, !desired, false);
  } finally {
    input.disabled = isNetToggleLocked(kind);
  }
}

function setDashboardTab(tabName, persist = false) {
  const isOverlays = tabName === "overlays";
  currentDashTab = isOverlays ? "overlays" : "audits";
  dashTabAudits.classList.toggle("is-active", !isOverlays);
  dashTabAudits.setAttribute("aria-selected", String(!isOverlays));
  dashTabOverlays.classList.toggle("is-active", isOverlays);
  dashTabOverlays.setAttribute("aria-selected", String(isOverlays));
  dashTabAudits.tabIndex = isOverlays ? -1 : 0;
  dashTabOverlays.tabIndex = isOverlays ? 0 : -1;
  dashPanelAudits.hidden = isOverlays;
  dashPanelOverlays.hidden = !isOverlays;
  updateDashboardFooterNote();
  if (persist) {
    chrome.storage.local.set({ [DASH_TAB_STORAGE_KEY]: isOverlays ? "overlays" : "audits" });
  }
}

let activeTab = null;
let canInject = false;
let currentView = "dashboard";

// Returns the function that an audit calls to update its status pill on the dashboard
function pillSetter(id) {
  const pill = document.getElementById(`${id}-status-pill`);
  return (label, variant) => setPill(pill, label, variant);
}

// Keys are the names of the views
const AUDITS = {
  headers: createHeaderInspector(pillSetter("headers")),
  security: createSecurityAudit(pillSetter("sec")),
  meta: createMetaInspector(pillSetter("meta")),
  storage: createStorageInspector(pillSetter("storage")),
  requests: createRequestsInspector(pillSetter("req")),
  pageload: createPageLoadInspector(pillSetter("pl")),
  fonts: createFontsInspector(pillSetter("fonts")),
  vitals: createVitalsInspector(pillSetter("vitals")),
  caching: createCachingAudit(pillSetter("cache")),
  a11y: createA11yAudit(pillSetter("a11y")),
  svg: createSvgAudit(pillSetter("svg")),
  reset: createQuickReset(pillSetter("reset")),
  colors: createColorsAudit(pillSetter("colors"), { announce }),
  tech: createTechDetector(pillSetter("tech")),
};

function announce(text) {
  srStatus.textContent = "";
  requestAnimationFrame(() => {
    srStatus.textContent = text;
  });
}

function setView(viewName, triggerEl = null) {
  if (!(viewName in VIEWS)) return;
  if (currentView === "dashboard" && viewName !== "dashboard" && triggerEl) {
    lastDashboardTrigger = triggerEl;
  }
  currentView = viewName;
  document.body.dataset.view = viewName;

  for (const [key, el] of Object.entries(VIEWS)) {
    el.hidden = key !== viewName;
  }

  // Restore focus to the triggering dashboard tile when returning, or focus view heading
  if (viewName === "dashboard" && lastDashboardTrigger && lastDashboardTrigger.isConnected) {
    lastDashboardTrigger.focus({ preventScroll: true });
    lastDashboardTrigger = null;
  } else {
    const heading = VIEWS[viewName].querySelector("h1");
    if (heading) {
      heading.setAttribute("tabindex", "-1");
      heading.focus({ preventScroll: true });
    }
  }

  AUDITS[viewName]?.refresh?.();
  const overlay = Object.keys(OVERLAY_UI).find(
    (tool) => (OVERLAY_UI[tool].view ?? tool) === viewName
  );
  if (overlay && canInject) refreshOverlay(overlay);
  // An audit gets a page without an overlay. init() calls this again after a very early click.
  if (Object.hasOwn(AUDITS, viewName)) disableOverlays();
}

// --- Page overlays ---

// Status pill and switch of an overlay, on the dashboard and in its detail view
function showOverlayState(tool, status, label = "", variant = "ok") {
  const enabled = canInject && Boolean(status?.enabled);
  const { id } = OVERLAY_UI[tool];
  const pill = document.getElementById(`${id}-status-pill`);
  syncOverlayCard(tool, enabled);
  document.getElementById(`toggle-${id}-detail`).checked = enabled;
  if (!canInject) setPill(pill, t("badgeNA", undefined, "N/A"), "muted");
  else if (!enabled) setPill(pill, t("badgeOff", undefined, "Off"), "muted");
  else setPill(pill, label || t("badgeOn", undefined, "On"), variant);
}

// Result list of an overlay with its counters, note or hint, and empty state.
// head: more elements that are visible while the overlay is on.
// contents: more elements that the empty state replaces.
function createListPanel(id, { head = [], contents = [] } = {}) {
  const list = document.getElementById(`${id}-list`);
  const note = document.getElementById(`${id}-note`);
  const headEls = ["summary", "hint"]
    .map((part) => document.getElementById(`${id}-${part}`))
    .concat(head)
    .filter(Boolean);
  const empty = createEmptyState(id, [...headEls, ...contents, ...(list ? [list] : [])]);

  function showHead() {
    for (const el of headEls) el.hidden = false;
  }

  // Areas that were not checked, and items that the list leaves out
  function setNote({ stats, shown = 0, total = 0 } = {}) {
    if (!note) return;
    const parts = [];
    if (countGaps(stats) > 0) parts.push(gapsText(stats));
    if (total > shown) parts.push(cappedListText(shown, total));
    note.textContent = parts.join(" ");
    note.hidden = parts.length === 0;
  }

  // The page has no results, but the counters stay visible
  function showNone(title, detail) {
    empty.show(title, detail);
    showHead();
  }

  return {
    setNote,
    showNone,

    // Returns false if there is nothing to list, because the overlay is off or cannot run here
    open(status, offDetail, offTitle = t("emptyOverlayOff", undefined, "Overlay is off")) {
      setNote();
      if (!canInject) {
        empty.showUnavailable(
          t(
            "commonOverlayUnavailableDetail",
            undefined,
            "Browser internal, local file, and extension pages cannot be inspected with overlays."
          )
        );
        return false;
      }
      if (!status?.enabled) {
        empty.show(offTitle, offDetail);
        return false;
      }
      empty.hide();
      showHead();
      return true;
    },

    // Keys are the last part of the element IDs
    setTexts(texts) {
      for (const [part, text] of Object.entries(texts)) {
        document.getElementById(`${id}-${part}`).textContent = String(text);
      }
    },

    showNotChecked(stats) {
      showNone(notCheckedText(countGaps(stats)), gapsText(stats));
    },

    showItems(items, makeItem, noteCounts) {
      empty.hide();
      list.replaceChildren(...items.map(makeItem));
      list.hidden = false;
      setNote(noteCounts);
    },
  };
}

// List item that shows its element on the page. focus: the message to the overlay.
function makeOverlayItem({ focus, ...item }) {
  return makeListItem({ ...item, onClick: () => sendTabMessage(activeTab?.id, focus) });
}

function makeWarningBadge(label, variant = "warn") {
  return makeBadge(label, variant);
}

// Texts for the kinds of links and of overflows. Other kinds, such as "mailto", are technical terms.
const KIND_KEYS = {
  internal: "labelInternal",
  external: "labelExternal",
  anchor: "labelAnchor",
  stub: "labelStub",
  clipped: "labelClipped",
  container: "labelContainer",
  cut: "labelCutText",
  sticky: "labelStickyBroken",
};

function getKindLabel(kind) {
  return Object.hasOwn(KIND_KEYS, kind) ? t(KIND_KEYS[kind], undefined, kind) : kind;
}

// Group of buttons with the attribute data-<name>, one for each number
function createNumberChoice(name, initial, onPick) {
  const buttons = document.querySelectorAll(`[data-${name}]`);
  const numberOf = (btn) => Number.parseInt(btn.getAttribute(`data-${name}`), 10);
  const choice = {
    value: initial,
    set(value) {
      choice.value = value;
      for (const btn of buttons) {
        const isActive = numberOf(btn) === value;
        btn.classList.toggle("is-active", isActive);
        btn.setAttribute("aria-pressed", String(isActive));
      }
    },
  };
  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      choice.set(numberOf(btn));
      onPick();
    });
  }
  return choice;
}

function setChecked(input, value) {
  if (typeof value === "boolean") input.checked = value;
}

const ariaMissingMain = document.getElementById("aria-missing-main");
const ariaPanel = createListPanel("aria", { contents: [ariaMissingMain] });
const imgPanel = createListPanel("img");
const formPanel = createListPanel("form");
const contrastPanel = createListPanel("cc");
const linksTabs = document.getElementById("links-tabs");
const linksCheck = document.getElementById("links-check");
const linksCheckBtn = document.getElementById("links-check-btn");
const linksCheckStatus = document.getElementById("links-check-status");
const linksPanel = createListPanel("links", { head: [linksTabs, linksCheck] });
const overflowPanel = createListPanel("ov");
const touchPanel = createListPanel("touch");
const zindexPanel = createListPanel("zi");

const hfOptHeadings = document.getElementById("hf-opt-headings");
const hfOptFocus = document.getElementById("hf-opt-focus");
const hfMissingH1 = document.getElementById("hf-missing-h1");
const hfHeadingsList = document.getElementById("hf-headings-list");
const hfFocusList = document.getElementById("hf-focus-list");
const hfFirstHeading = document.getElementById("hf-first-heading");
const hfPanel = createListPanel("hf", {
  head: [document.getElementById("hf-options"), document.getElementById("hf-tabs")],
  contents: [hfMissingH1, hfFirstHeading, hfHeadingsList, hfFocusList],
});

const measureStatusText = document.getElementById("measure-status-text");
const htmlCollapseSiblings = document.getElementById("html-collapse-siblings");
const magShowGrid = document.getElementById("mag-show-grid");
const magShowCrosshair = document.getElementById("mag-show-crosshair");
const gridMaxWidth = document.getElementById("grid-max-width");
const gridGutter = document.getElementById("grid-gutter");
const gridShowCenter = document.getElementById("grid-show-center");
const htmlLevel = createNumberChoice("html-level", 1, () => updateOverlayOptions("html"));
const magZoom = createNumberChoice("mag-zoom", 3, () => updateOverlayOptions("magnifier"));
const gridColumns = createNumberChoice("grid-cols", 12, () => updateOverlayOptions("grid"));

let hfActiveTab = "headings";
let linksActiveTab = "all";

function renderAria(status) {
  const landmarks = status?.landmarks ?? [];
  const count = landmarks.length;
  showOverlayState("aria", status, t("pillActiveCount", [String(count)], `${count} active`));
  const offDetail = t(
    "ariaEmptyDetailLong",
    undefined,
    "Turn on the Overlay switch to highlight landmarks and list their tags and ARIA labels."
  );
  if (!ariaPanel.open(status, offDetail)) return;

  ariaPanel.setTexts({
    "total-count": count,
    "labeled-count": landmarks.filter((l) => l.label).length,
    "warn-count":
      landmarks.filter((l) => l.warning).length +
      (status.outsideCount ?? 0) +
      (status.missingMain ? 1 : 0),
  });
  if (count === 0) {
    if (status.unscanned > 0) return ariaPanel.showNotChecked(status);
    return ariaPanel.showNone(
      t("ariaNoneFound", undefined, "No visible ARIA landmarks found"),
      t(
        "ariaNoneFoundDetail",
        undefined,
        "This page has no visible <header>, <nav>, <main>, <aside>, <footer>, <search>, labeled <section>/<form>, or explicit landmark roles."
      )
    );
  }

  ariaPanel.showItems(
    [...landmarks, ...(status.outside ?? []).map((item) => ({ ...item, isOutside: true }))],
    (item) => {
      if (item.isOutside) {
        return makeOverlayItem({
          title: item.selector,
          badges: makeBadge(t("ariaOutside", undefined, "Outside landmarks"), "warn"),
          meta: `"${item.text}"`,
          focus: { type: "ARIA_FOCUS_LANDMARK", index: item.index, outside: true },
        });
      }
      const badges = [makeBadge(item.role, "info")];
      if (item.warning) badges.push(makeWarningBadge(item.warning));
      return makeOverlayItem({
        title: `<${item.tag}>`,
        badges,
        meta: item.label
          ? `${item.labelSource}: "${item.label}"`
          : t("ariaNoLabel", undefined, "No accessible label"),
        focus: { type: "ARIA_FOCUS_LANDMARK", index: item.index },
      });
    },
    {
      stats: status,
      shown: count + (status.outside?.length ?? 0),
      total: count + (status.outsideCount ?? 0),
    }
  );
  ariaMissingMain.hidden = !status.missingMain;
}

function renderImages(status) {
  const images = status?.images ?? [];
  const stats = status?.stats ?? { total: images.length, responsive: 0, issues: 0 };
  showOverlayState(
    "img",
    status,
    tCount("pillImgsCount", stats.total, `${stats.total} img`, `${stats.total} imgs`)
  );
  const offDetail = t(
    "imgEmptyDetailLong",
    undefined,
    "Enable Hover Mode to inspect image filename, file size, dimensions, and responsiveness right on the page."
  );
  const offTitle = t("emptyHoverModeOff", undefined, "Hover mode is off");
  if (!imgPanel.open(status, offDetail, offTitle)) return;

  imgPanel.setTexts({
    "total-count": stats.total,
    "responsive-count": stats.responsive,
    "issues-count": stats.issues,
    hint:
      gapsText(stats) ||
      t(
        "imgHint",
        undefined,
        "Hover any image or CSS background image on the page to inspect filename, file size, cache status, intrinsic & extrinsic dimensions, loading strategy, and responsiveness."
      ),
  });
  if (images.length === 0) {
    if (countGaps(stats) > 0) return imgPanel.showNotChecked(stats);
    return imgPanel.showNone(
      t("imgNoneFound", undefined, "No visible images found"),
      t("imgNoneFoundDetail", undefined, "Hover mode stays active if images load dynamically.")
    );
  }
  imgPanel.showItems(images, makeImageItem);
}

function makeImageItem(img) {
  const badges = [];
  if (img.kind === "bg") badges.push(makeBadge(t("imgCssBg", undefined, "CSS bg"), "info"));
  if (img.responsive) badges.push(makeBadge(img.inPicture ? "picture" : "srcset", "ok"));
  if (img.lazy) badges.push(makeBadge("lazy", "muted"));
  if (img.issue) {
    badges.push(makeWarningBadge(img.issue));
  } else if (img.unprobed) {
    badges.push(makeBadge(t("imgNotCheckedYet", undefined, "Not checked yet"), "muted"));
  }
  for (const { label, level } of img.hints ?? []) {
    badges.push(makeWarningBadge(label, level === "warn" ? "warn" : "muted"));
  }

  const extDims = `${img.renderedW}×${img.renderedH}`;
  const intDims = img.naturalW > 0 ? `${img.naturalW}×${img.naturalH}` : "—";
  const parts = [
    t("imgExtrinsic", [extDims], `Extrinsic: ${extDims}`),
    t("imgIntrinsic", [intDims], `Intrinsic: ${intDims}`),
  ];
  if (img.cacheState) parts.push(img.cacheState);
  if (img.kind !== "bg" && img.missingAlt) {
    parts.push(t("imgMissingAlt", undefined, "Missing alt"));
  }
  return makeOverlayItem({
    title: img.filename,
    badges,
    meta: parts.join(" · "),
    focus: { type: "IMG_FOCUS_IMAGE", index: img.index },
  });
}

function getContrastPill({ failing, checked, truncated, ...gaps }) {
  if (failing > 0) return [t("pillFailCount", [String(failing)], `${failing} fail`), "err"];
  if (countGaps(gaps) > 0) return [notCheckedText(countGaps(gaps)), "warn"];
  if (truncated) return [t("cachePartialBadge", [String(checked)], `${checked} checked`), "warn"];
  if (checked === 0)
    return [t("cachePartialBadge", [String(checked)], `${checked} checked`), "muted"];
  return [t("pillAaPass", undefined, "AA pass"), "ok"];
}

function renderContrast(status) {
  const issues = status?.issues ?? [];
  const stats = status?.stats ?? { checked: 0, passing: 0, failing: 0 };
  const { checked, truncated, skippedGradient = 0 } = stats;
  showOverlayState("contrast", status, ...getContrastPill(stats));
  const offDetail = t(
    "ccEmptyDetail",
    undefined,
    "Enable the Overlay switch to inspect text contrast on hover and scan for AA failures."
  );
  if (!contrastPanel.open(status, offDetail)) return;

  const limits = [];
  if (truncated) {
    limits.push(
      t(
        "ccTruncatedNote",
        [String(checked)],
        `Scan capped at ${checked} text elements. Some elements on this page were not checked.`
      )
    );
  }
  if (countGaps(stats) > 0) limits.push(gapsText(stats));
  if (skippedGradient > 0) {
    limits.push(
      t(
        "ccSkippedGradientNote",
        [String(skippedGradient)],
        `${skippedGradient} gradient/pattern text element(s) skipped.`
      )
    );
  }
  contrastPanel.setTexts({
    "checked-count": truncated ? `${checked}+` : checked,
    "passing-count": stats.passing,
    "failing-count": stats.failing,
    hint:
      limits.join(" ") ||
      t(
        "ccHint",
        undefined,
        "Hover any text element on the page to inspect its WCAG AA/AAA ratio and alpha-blended colors. Click a failing item below to locate it."
      ),
  });

  if (issues.length === 0) {
    const title =
      countGaps(stats) > 0
        ? notCheckedText(countGaps(stats))
        : truncated
          ? t("ccNoneFoundPartial", undefined, "No AA failures in scanned elements")
          : t("ccNoneFound", undefined, "No AA contrast failures found");
    const detail =
      limits.join(" ") ||
      t(
        "ccCheckedSummary",
        [String(checked)],
        `Checked ${checked} visible text element(s). Hover any text to verify individually.`
      );
    return contrastPanel.showNone(title, detail);
  }

  contrastPanel.showItems(issues, (item) => {
    const badges = [makeBadge(`${item.ratio.toFixed(2)}:1`, "err")];
    if (item.hasBgImage) badges.push(makeBadge(t("ccBgImg", undefined, "bg img"), "warn"));

    const colors = [item.fgHex, item.bgHex, String(item.fontSize)];
    const meta = document.createDocumentFragment();
    const swatches = makeEl("span", "cc-swatch-pair");
    swatches.append(makeSwatch(item.fgHex), makeSwatch(item.bgHex));
    meta.append(
      swatches,
      item.isLarge
        ? t(
            "ccContrastMetaLarge",
            colors,
            `${item.fgHex} on ${item.bgHex} · ${item.fontSize}px (large)`
          )
        : t("ccContrastMeta", colors, `${item.fgHex} on ${item.bgHex} · ${item.fontSize}px`)
    );
    if (item.suggestion) {
      const { hex, ratio } = item.suggestion;
      meta.append(
        " · ",
        makeSwatch(hex),
        t("ccSuggestion", [hex, ratio.toFixed(2)], `AA with ${hex} (${ratio.toFixed(2)}:1)`)
      );
    }
    const text = item.isFieldText
      ? t("ccFieldText", undefined, "text in the field")
      : `"${item.text}"`;
    return makeOverlayItem({
      title: `<${item.tag}> ${text}`,
      badges,
      meta,
      focus: { type: "CC_FOCUS_ISSUE", index: item.index },
    });
  });
}

// The running check for broken links, or null
let linkCheckRun = null;

function showLinkCheckProgress(done, total) {
  linksCheckStatus.textContent = t(
    "linksCheckProgress",
    [String(done), String(total)],
    `Checked ${done} of ${total} addresses`
  );
}

function renderLinkCheck(counts) {
  linksCheckBtn.textContent = linkCheckRun
    ? t("linksCheckStop", undefined, "Stop")
    : t("linksCheckStart", undefined, "Check for broken links");
  if (linkCheckRun) return;
  const { ok = 0, broken = 0, unknown = 0, skipped = 0 } = counts ?? {};
  linksCheckStatus.textContent =
    ok + broken + unknown + skipped === 0
      ? t("linksCheckIdle", undefined, "Links are not checked yet.")
      : t(
          "linksCheckResult",
          [String(broken), String(ok), String(unknown), String(skipped)],
          `Broken: ${broken} · OK: ${ok} · No clear answer: ${unknown} · Left out: ${skipped}`
        );
}

async function toggleLinkCheck() {
  if (linkCheckRun) {
    linkCheckRun.abort();
    return;
  }
  const tabId = activeTab?.id;
  const run = new AbortController();
  linkCheckRun = run;
  renderLinkCheck();
  try {
    const found = await sendTabMessage(tabId, { type: "LINKS_GET_URLS" });
    if (!found) return;
    let isNew = true;
    await checkLinks({
      ...found,
      signal: run.signal,
      async onResults(results, done, total) {
        const message = { type: "LINKS_SET_RESULTS", results, isNew };
        isNew = false;
        const status = await sendTabMessage(tabId, message);
        // The overlay is off or the page is gone
        if (!status?.enabled) return run.abort();
        renderLinks(status);
        showLinkCheckProgress(done, total);
      },
    });
  } finally {
    linkCheckRun = null;
    refreshOverlay("links");
  }
}

linksCheckBtn.addEventListener("click", toggleLinkCheck);
function renderLinks(status) {
  const allLinks = status?.links ?? [];
  const stats = status?.stats ?? { total: allLinks.length, external: 0, issues: 0 };
  const { total } = stats;
  showOverlayState(
    "links",
    status,
    tCount("pillLinksCount", total, `${total} link`, `${total} links`)
  );
  const offDetail = t(
    "linksEmptyDetail",
    undefined,
    "Enable the Overlay switch to highlight links and detect missing text, broken anchors, stubs, and duplicate labels."
  );
  if (!linksPanel.open(status, offDetail)) return;

  linksPanel.setTexts({
    "total-count": total,
    "external-count": stats.external,
    "issues-count": stats.issues,
  });
  renderLinkCheck(status.check);

  const filtered = allLinks.filter((l) => {
    if (linksActiveTab === "issues") return l.status !== "ok";
    if (linksActiveTab === "external") return l.isExternal;
    if (linksActiveTab === "internal") return !l.isExternal && l.kind !== "stub";
    return true;
  });
  if (filtered.length === 0) {
    if (linksActiveTab === "issues") {
      if (countGaps(stats) > 0) return linksPanel.showNotChecked(stats);
      return linksPanel.showNone(
        t("linksNoneIssues", undefined, "No link issues found"),
        t("linksInspectedCount", [String(total)], `Inspected ${total} visible link(s).`)
      );
    }
    linksPanel.setNote({ stats });
    return linksPanel.showNone(
      t("linksNoMatches", undefined, "No matching links"),
      t("linksTryFilter", undefined, "Try another filter tab.")
    );
  }

  linksPanel.showItems(
    filtered,
    (item) =>
      makeOverlayItem({
        title: item.text || t("linksNoText", undefined, "(no link text)"),
        badges: [
          makeBadge(getKindLabel(item.kind), item.isExternal ? "info" : "muted"),
          ...(item.issues ?? []).map((issue) =>
            makeWarningBadge(issue, item.status === "err" ? "err" : "warn")
          ),
        ],
        meta: item.href,
        focus: { type: "LINKS_FOCUS_LINK", index: item.index },
      }),
    { stats }
  );
}

function renderHtml(status) {
  if (canInject && status) OVERLAY_UI.html.options.write(status);
  const level = htmlLevel.value;
  showOverlayState(
    "html",
    status,
    level === 0 ? t("pillHtmlSelf", undefined, "self") : `+${level}p`
  );
}

function renderBox(status) {
  showOverlayState("box", status);
}

function getOverflowPill(viewportCount, pagePx) {
  if (pagePx > 0) return [`+${pagePx}px`, "err"];
  if (viewportCount > 0) {
    return [t("pillOverCount", [String(viewportCount)], `${viewportCount} over`), "err"];
  }
  return [t("commonClean", undefined, "Clean"), "ok"];
}

function renderOverflow(status) {
  const items = status?.items ?? [];
  const stats = status?.stats ?? { viewport: 0, clipped: 0, container: 0 };
  const { unscanned = 0 } = stats;
  const pagePx = status?.pageOverflowPx || 0;
  showOverlayState("overflow", status, ...getOverflowPill(stats.viewport, pagePx));
  const offDetail = t(
    "ovEmptyDetail",
    undefined,
    "Enable the Overlay switch to highlight elements overflowing the viewport or scrolling horizontally."
  );
  if (!overflowPanel.open(status, offDetail)) return;

  overflowPanel.setTexts({
    "page-px": pagePx > 0 ? `+${pagePx}px` : "0px",
    "vp-count": stats.viewport,
    "clipped-count": stats.clipped + stats.container,
    "cut-count": stats.cut + stats.sticky,
  });

  if (items.length === 0) {
    // Page overflow without a listed cause: the cause is in an area that was not checked.
    // Without page overflow, the result is clear, and the unchecked areas are only a note.
    if (pagePx > 0 && unscanned > 0) return overflowPanel.showNotChecked(stats);
    if (pagePx > 0) {
      return overflowPanel.showNone(
        t("ovCauseNotFound", undefined, "Cause of the overflow not found"),
        t(
          "ovCauseNotFoundDetail",
          [String(pagePx)],
          `The page scrolls ${pagePx}px sideways, but no visible element explains it. Check hidden elements in DevTools.`
        )
      );
    }
    return overflowPanel.showNone(
      t("ovNoneFound", undefined, "No horizontal overflow detected"),
      gapsText(stats) ||
        t(
          "ovNoneFoundDetail",
          undefined,
          "Try a smaller size in the Viewport Preview or a narrower browser window."
        )
    );
  }

  const variants = { viewport: "err", clipped: "warn", cut: "warn", sticky: "warn" };
  overflowPanel.showItems(
    items,
    (item) =>
      makeOverlayItem({
        title: item.selector,
        badges: [
          makeBadge(getKindLabel(item.kind), variants[item.kind] ?? "info"),
          ...(item.kind === "sticky" ? [] : [makeBadge(item.label, "muted")]),
        ],
        meta: item.kind === "sticky" ? item.label : undefined,
        focus: { type: "OV_FOCUS_ITEM", index: item.index },
      }),
    {
      stats,
      shown: items.length,
      total: stats.viewport + stats.sticky + stats.cut + stats.clipped + stats.container,
    }
  );
}

function renderMagnifier(status) {
  if (canInject && status) OVERLAY_UI.magnifier.options.write(status);
  showOverlayState("magnifier", status, `${magZoom.value}×`);
}

function renderGrid(status) {
  if (canInject && status) OVERLAY_UI.grid.options.write(status);
  const columns = gridColumns.value;
  showOverlayState("grid", status, t("pillColCount", [String(columns)], `${columns} col`));
}

function renderMeasure(status) {
  const pinned = status?.pinned;
  showOverlayState("measure", status, pinned ? t("pillPinned", undefined, "Pinned") : "");
  measureStatusText.textContent = !canInject
    ? t("commonUnavailableTitle", undefined, "Unavailable on this page")
    : !status?.enabled
      ? t("emptyOverlayOff", undefined, "Overlay is off")
      : pinned
        ? t("measurePinnedLabel", [pinned], `Pinned: ${pinned}`)
        : t("measureClickToPin", undefined, "Overlay is on. Click to pin.");
}

function getTouchPill({ fail, warn, ...gaps }) {
  if (fail > 0) return [t("pillFailCount", [String(fail)], `${fail} fail`), "err"];
  if (warn > 0) return [t("pillSmallCount", [String(warn)], `${warn} small`), "warn"];
  if (countGaps(gaps) > 0) return [notCheckedText(countGaps(gaps)), "warn"];
  return [t("commonPass", undefined, "Pass"), "ok"];
}

// Explains why small targets are not in the list
function getTouchExemptText({ exempt, exemptInline, exemptSpacing, exemptUa }) {
  const reasons = [];
  if (exemptInline > 0) {
    reasons.push(t("touchExemptInlineCount", [String(exemptInline)], `${exemptInline} inline`));
  }
  if (exemptSpacing > 0) {
    reasons.push(t("touchExemptSpacingCount", [String(exemptSpacing)], `${exemptSpacing} spaced`));
  }
  if (exemptUa > 0) {
    reasons.push(
      tCount(
        "touchExemptUaCount",
        exemptUa,
        `${exemptUa} native control`,
        `${exemptUa} native controls`
      )
    );
  }
  if (reasons.length > 0) {
    const text = reasons.join(", ");
    return t("touchExemptBreakdown", [text], `Exempted per WCAG 2.5.8: ${text}.`);
  }
  if (exempt > 0) {
    return t(
      exempt === 1 ? "touchExemptOne" : "touchExemptMany",
      [String(exempt)],
      `${exempt} inline text link${exempt === 1 ? "" : "s"} exempted per WCAG 2.5.8.`
    );
  }
  return "";
}

function renderTouch(status) {
  const items = status?.items ?? [];
  const stats = status?.stats ?? { fail: 0, warn: 0, exempt: 0 };
  showOverlayState("touch", status, ...getTouchPill(stats));
  const offDetail = t(
    "touchEmptyDetail",
    undefined,
    "Enable the Overlay switch to highlight small interactive tap targets (WCAG 2.5.8)."
  );
  if (!touchPanel.open(status, offDetail)) return;

  touchPanel.setTexts({
    "fail-count": stats.fail,
    "warn-count": stats.warn,
    "exempt-count": stats.exempt,
  });

  if (items.length === 0) {
    const details = [];
    if (countGaps(stats) > 0) details.push(gapsText(stats));
    const exemptText = getTouchExemptText(stats);
    if (exemptText) details.push(exemptText);
    return touchPanel.showNone(
      countGaps(stats) > 0
        ? notCheckedText(countGaps(stats))
        : t("touchAllPass", undefined, "All tap targets meet 44×44px"),
      details.join(" ") ||
        t("touchNoneUndersized", undefined, "No undersized interactive elements found.")
    );
  }

  touchPanel.showItems(
    items,
    (item) =>
      makeOverlayItem({
        title: item.label,
        badges: makeBadge(`${item.w}×${item.h}`, item.severity === "fail" ? "err" : "warn"),
        focus: { type: "TT_FOCUS_ITEM", index: item.index },
      }),
    { stats, shown: items.length, total: stats.fail + stats.warn }
  );
}

function renderZindex(status) {
  const items = status?.items ?? [];
  const stats = status?.stats ?? { z: 0, sc: 0, highest: null };
  const { highest, unscanned = 0 } = stats;
  showOverlayState(
    "zindex",
    status,
    highest ? t("pillMaxZ", [String(highest)], `max ${highest}`) : ""
  );
  const offDetail = t(
    "ziEmptyDetail",
    undefined,
    "Enable the Overlay switch to highlight z-index layers and stacking contexts."
  );
  if (!zindexPanel.open(status, offDetail)) return;

  zindexPanel.setTexts({
    "z-count": stats.z,
    "sc-count": stats.sc,
    "noeffect-count": stats.noEffect,
    highest: highest ?? "—",
  });
  if (items.length === 0) {
    if (unscanned > 0) return zindexPanel.showNotChecked(stats);
    return zindexPanel.showNone(
      t("ziNoneFound", undefined, "No explicit z-index or stacking contexts"),
      t("ziNoneFoundDetail", undefined, "Everything uses default stacking order.")
    );
  }

  zindexPanel.showItems(
    items,
    (item) => {
      const badges = [];
      if (item.hasZ || item.hasNoEffect) badges.push(makeBadge(`z: ${item.zLabel}`, "info"));
      if (!item.hasZ && item.reason) badges.push(makeBadge("SC", "muted"));
      if (item.hasNoEffect) {
        badges.push(makeBadge(t("ziNoEffect", undefined, "No effect"), "warn"));
      }
      if (item.limit !== null) {
        const limit = String(item.limit);
        badges.push(makeBadge(t("ziLimited", [limit], `Counts as ${limit}`), "warn"));
      }
      const parts = [item.position];
      if (item.reason) parts.push(item.reason);
      if (item.parent) {
        const name = `${item.parent.selector} (z: ${item.parent.z})`;
        parts.push(t("ziInside", [name], `inside ${name}`));
      }
      return makeOverlayItem({
        title: item.selector,
        badges,
        meta: parts.join(" · "),
        focus: { type: "ZI_FOCUS_ITEM", index: item.index },
      });
    },
    { stats, shown: items.length, total: stats.total }
  );
}

function renderHf(status) {
  const headings = status?.headings ?? [];
  const focusStops = status?.focusStops ?? [];
  showOverlayState("hf", status, `${headings.length}h / ${focusStops.length}f`);
  const offDetail = t(
    "hfEmptyDetail",
    undefined,
    "Enable the Overlay switch to inspect heading levels and keyboard tab order."
  );
  if (!hfPanel.open(status, offDetail)) return;

  OVERLAY_UI.hf.options.write(status);
  const warnings = [...headings, ...focusStops].filter((item) => item.warning).length;
  hfPanel.setTexts({
    "headings-count": headings.length,
    "focus-count": focusStops.length,
    "warn-count": warnings + (status.missingH1 ? 1 : 0),
  });

  hfHeadingsList.replaceChildren(
    ...headings.map((h) => {
      const badges = [makeBadge(`H${h.level}`, "info")];
      if (h.warning) badges.push(makeWarningBadge(h.warning));
      return makeOverlayItem({
        title: h.text || t("hfEmptyHeading", undefined, "(empty heading)"),
        badges,
        className: `h-indent-${h.level}`,
        focus: { type: "HF_FOCUS_ITEM", kind: "heading", index: h.index },
      });
    })
  );
  hfFocusList.replaceChildren(
    ...focusStops.map((f) =>
      makeOverlayItem({
        title: `#${f.order} <${f.tag}>`,
        badges: f.warning ? [makeWarningBadge(f.warning)] : [],
        meta: f.label || t("hfNoLabel", undefined, "(no accessible label)"),
        focus: { type: "HF_FOCUS_ITEM", kind: "focus", index: f.index },
      })
    )
  );

  const isFocusTab = hfActiveTab === "focus";
  if ((isFocusTab ? focusStops : headings).length > 0) {
    hfPanel.setNote({ stats: status });
    hfHeadingsList.hidden = isFocusTab;
    hfFocusList.hidden = !isFocusTab;
  } else if (countGaps(status) > 0) {
    hfPanel.showNotChecked(status);
  } else {
    hfPanel.showNone(
      isFocusTab
        ? t("hfNoFocusStops", undefined, "No visible focus stops")
        : t("hfNoHeadings", undefined, "No visible headings"),
      t("hfSwitchTabs", undefined, "Switch tabs or inspect another page.")
    );
  }
  hfMissingH1.hidden = !status.missingH1;
  const firstLevel = headings[0]?.level ?? 1;
  hfFirstHeading.hidden = isFocusTab || status.missingH1 || firstLevel === 1;
  const firstTag = `h${firstLevel}`;
  hfFirstHeading.textContent = t(
    "hfFirstHeading",
    [firstTag],
    `The first heading is an ${firstTag}, and the h1 comes later. This can be correct, for example in a menu.`
  );
}

function renderForms(status) {
  const controls = status?.controls ?? [];
  const stats = status?.stats ?? { forms: 0, fields: controls.length, issues: 0 };
  const { fields } = stats;
  showOverlayState(
    "form",
    status,
    tCount("pillFieldsCount", fields, `${fields} field`, `${fields} fields`)
  );
  const offDetail = t(
    "formEmptyDetailLong",
    undefined,
    "Enable the Overlay switch to highlight form fields and inspect labels, autocomplete, and validation."
  );
  if (!formPanel.open(status, offDetail)) return;

  formPanel.setTexts({
    "forms-count": stats.forms,
    "fields-count": fields,
    "issues-count": stats.issues,
    hint:
      gapsText(stats) ||
      t(
        "formHint",
        undefined,
        "Hover any highlighted field on the page to inspect its label, autocomplete, validation constraints, and parent form."
      ),
  });
  if (controls.length === 0) {
    if (countGaps(stats) > 0) return formPanel.showNotChecked(stats);
    return formPanel.showNone(
      t("formNoneFound", undefined, "No visible form fields found"),
      t(
        "formNoneFoundDetail",
        undefined,
        "This page has no visible input, select, or textarea controls."
      )
    );
  }

  formPanel.showItems(controls, (c) => {
    const { name, label } = c;
    const hasType = c.tag === "input" || c.tag === "button";
    return makeOverlayItem({
      title: `<${c.tag}${hasType ? ` type="${c.type}"` : ""}> ${name}`,
      badges: [
        ...(c.status === "ok" ? [makeBadge(t("commonOk", undefined, "OK"), "ok")] : []),
        ...c.issues.map(({ label: issue, level }) =>
          makeWarningBadge(issue, level === "info" ? "muted" : level)
        ),
      ],
      meta: label
        ? t("formLabelValue", [label], `Label: "${label}"`)
        : t("formNoLabel", undefined, "No label associated"),
      focus: { type: "FORM_FOCUS_CONTROL", index: c.index },
    });
  });
}

// id: first part of the element IDs in popup.html, such as <id>-status-pill.
// view: name of the detail view, if it is not the name of the overlay.
// render(status): shows the status that the overlay reports, or null if it is off.
// enabledText(status): announcement for overlays that report what they found.
// options: read() returns the values of the controls, write() shows saved values.
const OVERLAY_UI = {
  aria: {
    id: "aria",
    name: t("toolAriaName", undefined, "ARIA Landmarks"),
    render: renderAria,
    enabledText({ landmarks }) {
      const count = landmarks?.length ?? 0;
      return tCount(
        "srAriaEnabled",
        count,
        `ARIA Landmarks enabled. ${count} landmark found.`,
        `ARIA Landmarks enabled. ${count} landmarks found.`
      );
    },
  },
  hf: {
    id: "hf",
    name: t("toolHfName", undefined, "Headings & Focus"),
    render: renderHf,
    options: {
      read: () => ({ showHeadings: hfOptHeadings.checked, showFocus: hfOptFocus.checked }),
      write({ showHeadings, showFocus }) {
        setChecked(hfOptHeadings, showHeadings);
        setChecked(hfOptFocus, showFocus);
      },
    },
  },
  img: {
    id: "img",
    view: "images",
    name: t("toolImageName", undefined, "Image Inspector"),
    render: renderImages,
  },
  form: {
    id: "form",
    view: "forms",
    name: t("toolFormName", undefined, "Form Inspector"),
    render: renderForms,
    enabledText({ stats }) {
      const count = stats?.fields ?? 0;
      return tCount(
        "srFormEnabled",
        count,
        `Form Inspector enabled. ${count} field found.`,
        `Form Inspector enabled. ${count} fields found.`
      );
    },
  },
  contrast: {
    id: "contrast",
    name: t("toolContrastName", undefined, "Color Contrast"),
    render: renderContrast,
    enabledText({ stats }) {
      const count = stats?.failing ?? 0;
      return tCount(
        "srContrastEnabled",
        count,
        `Color Contrast enabled. ${count} AA failure found.`,
        `Color Contrast enabled. ${count} AA failures found.`
      );
    },
  },
  links: {
    id: "links",
    name: t("toolLinksName", undefined, "Link Inspector"),
    render: renderLinks,
    enabledText({ stats }) {
      const count = stats?.total ?? 0;
      return tCount(
        "srLinksEnabled",
        count,
        `Link Inspector enabled. ${count} link found.`,
        `Link Inspector enabled. ${count} links found.`
      );
    },
  },
  html: {
    id: "html",
    name: t("toolHtmlName", undefined, "HTML Inspector"),
    render: renderHtml,
    options: {
      read: () => ({
        parentLevels: htmlLevel.value,
        collapseSiblings: htmlCollapseSiblings.checked,
      }),
      write({ parentLevels, collapseSiblings }) {
        if (typeof parentLevels === "number") htmlLevel.set(parentLevels);
        setChecked(htmlCollapseSiblings, collapseSiblings);
      },
    },
  },
  box: { id: "box", name: t("toolBoxName", undefined, "Box Model"), render: renderBox },
  overflow: {
    id: "ov",
    name: t("toolOverflowName", undefined, "Overflow Finder"),
    render: renderOverflow,
    enabledText({ stats }) {
      const count = stats?.viewport ?? 0;
      return tCount(
        "srOverflowEnabled",
        count,
        `Overflow Finder enabled. ${count} viewport overflow found.`,
        `Overflow Finder enabled. ${count} viewport overflows found.`
      );
    },
  },
  magnifier: {
    id: "mag",
    name: t("toolMagnifierName", undefined, "Magnifier"),
    render: renderMagnifier,
    options: {
      read: () => ({
        zoom: magZoom.value,
        showGrid: magShowGrid.checked,
        showCrosshair: magShowCrosshair.checked,
      }),
      write({ zoom, showGrid, showCrosshair }) {
        if (typeof zoom === "number") magZoom.set(zoom);
        setChecked(magShowGrid, showGrid);
        setChecked(magShowCrosshair, showCrosshair);
      },
    },
  },
  measure: {
    id: "measure",
    name: t("toolMeasureName", undefined, "Measure & Distance"),
    render: renderMeasure,
  },
  grid: {
    id: "grid",
    name: t("toolGridName", undefined, "Grid Guide"),
    render: renderGrid,
    options: {
      read: () => ({
        columns: gridColumns.value,
        maxWidthPx: Number.parseInt(gridMaxWidth.value, 10) || 0,
        gutterPx: Number.parseInt(gridGutter.value, 10) || 24,
        showCenter: gridShowCenter.checked,
      }),
      write({ columns, maxWidthPx, gutterPx, showCenter }) {
        if (typeof columns === "number") gridColumns.set(columns);
        if (typeof maxWidthPx === "number") gridMaxWidth.value = String(maxWidthPx);
        if (typeof gutterPx === "number") gridGutter.value = String(gutterPx);
        setChecked(gridShowCenter, showCenter);
      },
    },
  },
  touch: {
    id: "touch",
    name: t("toolTouchName", undefined, "Touch Targets"),
    render: renderTouch,
  },
  zindex: {
    id: "zi",
    name: t("toolZindexName", undefined, "Z-Index & Stacking"),
    render: renderZindex,
  },
};

async function sendTabMessage(tabId, message) {
  try {
    const opts = previewFrameId > 0 ? { frameId: previewFrameId } : undefined;
    return await chrome.tabs.sendMessage(tabId, message, opts);
  } catch {
    return null;
  }
}

// Sends <PREFIX>_<ACTION> to an overlay. The result is null if its script is not in the page.
function sendToOverlay(tool, action, data = {}) {
  return sendTabMessage(activeTab.id, { type: `${OVERLAYS[tool].prefix}_${action}`, ...data });
}

async function ensureScriptInjected(tool) {
  if (await sendToOverlay(tool, "GET_STATUS")) return;
  await chrome.scripting.executeScript({
    target: frameTarget({ id: activeTab.id, frameId: previewFrameId }),
    files: ["content/overlay-shared.js", OVERLAYS[tool].file],
  });
}

async function disableOverlays(exceptTool) {
  const tools = Object.keys(OVERLAYS).filter((tool) => tool !== exceptTool && overlayState[tool]);
  if (tools.length === 0) return;
  await chrome.storage.session.set(
    Object.fromEntries(tools.map((tool) => [toolStateKey(tool, activeTab.id), false]))
  );
  await Promise.all(tools.map((tool) => sendToOverlay(tool, "SET_ENABLED", { enabled: false })));
  for (const tool of tools) OVERLAY_UI[tool].render(null);
}

async function refreshOverlay(tool) {
  const { render, options } = OVERLAY_UI[tool];
  if (!activeTab?.id || !canInject) {
    render(null);
    return;
  }
  if (options) {
    const key = overlayOptionsKey(tool, activeTab.id);
    const saved = await chrome.storage.session.get(key);
    if (saved[key]) options.write(saved[key]);
  }
  render(await sendToOverlay(tool, "GET_STATUS"));
}

async function updateOverlayOptions(tool) {
  if (!activeTab?.id) return;
  const { render, options } = OVERLAY_UI[tool];
  const values = options.read();
  await chrome.storage.session.set({ [overlayOptionsKey(tool, activeTab.id)]: values });
  if (!canInject) return;
  const status = await sendToOverlay(tool, "SET_OPTIONS", values);
  if (status) render(status);
}

async function toggleOverlay(tool, desired) {
  const { name, render, options, enabledText } = OVERLAY_UI[tool];
  if (!activeTab?.id || !canInject) {
    render(null);
    return;
  }
  setOverlayDisabled(tool, true);
  try {
    if (desired) await disableOverlays(tool);
    await ensureScriptInjected(tool);
    if (options) await sendToOverlay(tool, "SET_OPTIONS", options.read());
    const status = await sendToOverlay(tool, "SET_ENABLED", { enabled: desired });
    if (!status) throw new Error("The overlay script did not answer.");
    await chrome.storage.session.set({
      [toolStateKey(tool, activeTab.id)]: Boolean(status.enabled),
    });
    render(status);
    if (!status.enabled) announce(t("srOverlayDisabled", [name], `${name} disabled.`));
    else if (enabledText) announce(enabledText(status));
    else announce(t("srOverlayEnabled", [name], `${name} enabled.`));
  } catch (err) {
    console.error(`Failed to toggle ${name}:`, err);
    render(null);
    announce(t("srOverlayToggleError", [name], `Could not toggle ${name} on this page.`));
  } finally {
    setOverlayDisabled(tool, !canInject);
  }
}

// Wire navigation buttons
for (const btn of document.querySelectorAll("[data-open-view]")) {
  btn.addEventListener("click", () => {
    setView(btn.dataset.openView, btn);
  });
}

// Wire arrow-key roving tabindex on all role="tablist" bars
for (const tablist of document.querySelectorAll('[role="tablist"]')) {
  wireTablistKeyboard(tablist);
}

// Wire dashboard tabs
for (const tabBtn of document.querySelectorAll("[data-dash-tab]")) {
  tabBtn.addEventListener("click", () => {
    setDashboardTab(tabBtn.dataset.dashTab, true);
  });
}

// Wire click-to-toggle overlay cards on the dashboard
for (const btn of document.querySelectorAll("[data-toggle-overlay]")) {
  btn.addEventListener("click", async () => {
    if (overlayToggleInFlight) return;
    const tool = btn.dataset.toggleOverlay;
    overlayToggleInFlight = true;
    try {
      const desired = !overlayState[tool];
      await toggleOverlay(tool, desired);
      if (desired && overlayState[tool]) {
        window.close();
      }
    } finally {
      overlayToggleInFlight = false;
    }
  });
}

// Wire detail-view toggle switches
for (const [tool, { id }] of Object.entries(OVERLAY_UI)) {
  const toggle = document.getElementById(`toggle-${id}-detail`);
  toggle.addEventListener("change", () => toggleOverlay(tool, toggle.checked));
}

// Wire the options of the overlays
const OPTION_INPUTS = {
  hf: [hfOptHeadings, hfOptFocus],
  html: [htmlCollapseSiblings],
  magnifier: [magShowGrid, magShowCrosshair],
  grid: [gridMaxWidth, gridGutter, gridShowCenter],
};
for (const [tool, inputs] of Object.entries(OPTION_INPUTS)) {
  for (const input of inputs) input.addEventListener("change", () => updateOverlayOptions(tool));
}

wireTabs("hf-tab", (tab) => {
  hfActiveTab = tab;
  refreshOverlay("hf");
});
wireTabs("links-tab", (tab) => {
  linksActiveTab = tab;
  refreshOverlay("links");
});

toggleNetCache.addEventListener("change", () => {
  handleNetToggle("cache", toggleNetCache.checked);
});
toggleNetCss.addEventListener("change", () => {
  handleNetToggle("css", toggleNetCss.checked);
});
toggleNetJs.addEventListener("change", () => {
  const desired = toggleNetJs.checked;
  if (!hasContentSettingsPerm) {
    // Request optional contentSettings synchronously inside the user gesture (before any await)
    const reqPromise = chrome.permissions.request({ permissions: ["contentSettings"] });
    (async () => {
      try {
        const granted = await reqPromise;
        hasContentSettingsPerm = Boolean(granted);
        if (!granted) {
          syncQuickToggleUI(toggleNetJs, qtJsLabel, !desired, false);
          announce(
            t(
              "qtJsPermRequired",
              undefined,
              "JavaScript toggle requires the optional contentSettings permission."
            )
          );
          return;
        }
        await handleNetToggle("js", desired);
      } catch {
        syncQuickToggleUI(toggleNetJs, qtJsLabel, !desired, false);
        announce(
          t("qtJsPermError", undefined, "Could not request JavaScript content settings permission.")
        );
      }
    })();
    return;
  }
  handleNetToggle("js", desired);
});
toggleNetImg.addEventListener("change", () => {
  handleNetToggle("img", toggleNetImg.checked);
});
vpPresetSelect?.addEventListener("change", () => {
  const nextId = vpPresetSelect.value;
  applyViewportSelection(
    { presetId: nextId, width: viewportState?.width, height: viewportState?.height },
    { closeOnSuccess: Boolean(nextId) }
  );
});
btnVpRotate?.addEventListener("click", () => {
  if (!viewportState?.presetId) return;
  const { presetId, rotated, width, height } = viewportState;
  // A custom size has no base orientation, so rotation swaps its two values
  applyViewportSelection({ presetId, rotated: !rotated, width: height, height: width });
});
btnVpReset?.addEventListener("click", () => {
  applyViewportSelection({ presetId: "" });
});
btnQuickReload.addEventListener("click", async () => {
  if (!activeTab?.id || (!canInject && !isPreviewMode)) return;
  try {
    setQuickReloadNeeded(false);
    await chrome.tabs.reload(activeTab.id, {
      bypassCache: !toggleNetCache.checked,
    });
    window.close();
  } catch (err) {
    console.error("Failed to reload tab:", err);
  }
});

// Sync if state changes externally (e.g. dismissed via in-page close button)
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "session" || !activeTab?.id) return;
  if (
    `netCacheOff:${activeTab.id}` in changes ||
    `netCssOff:${activeTab.id}` in changes ||
    `netImgOff:${activeTab.id}` in changes
  ) {
    refreshNetToggles();
  }
  if (`vp:${activeTab.id}` in changes) {
    refreshViewportState();
  }
  for (const [tool, { options }] of Object.entries(OVERLAYS)) {
    const isChanged =
      toolStateKey(tool, activeTab.id) in changes ||
      (options && overlayOptionsKey(tool, activeTab.id) in changes);
    if (isChanged) refreshOverlay(tool);
  }
});

async function init() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab ?? null;
    const previewPrefix = chrome.runtime.getURL("preview/preview.html");
    isPreviewMode = Boolean(activeTab?.id && activeTab?.url?.startsWith(previewPrefix));
    previewFrameId = 0;
    previewTargetUrl = "";

    if (isPreviewMode && activeTab?.id) {
      const vpRes = await chrome.runtime
        .sendMessage({ type: "VP_GET_STATE", tabId: activeTab.id })
        .catch(() => null);
      if (vpRes?.ok && vpRes.target?.frameId > 0) {
        previewFrameId = vpRes.target.frameId;
        previewTargetUrl = vpRes.target.url || "";
      }
      if (!previewTargetUrl && activeTab.url) {
        try {
          previewTargetUrl = new URL(activeTab.url).searchParams.get("url") || "";
        } catch {
          previewTargetUrl = "";
        }
      }
    }

    canInject = Boolean(
      activeTab?.id && (isInjectableUrl(activeTab.url) || (isPreviewMode && previewFrameId > 0))
    );

    const isHtml = !canInject || isPreviewMode || (await isHtmlDocument(activeTab));
    if (!isHtml) {
      canInject = false;
      restrictedBanner.textContent = t(
        "notHtmlBanner",
        undefined,
        "This file is not an HTML page. Page overlays, quick toggles, and the Viewport Preview are not available here."
      );
    }

    if (isPreviewMode) {
      updateHostPill();
      hostPill.hidden = false;
      restrictedBanner.hidden = true;
      if (previewBanner) previewBanner.hidden = false;
    } else if (activeTab?.url && canInject) {
      try {
        hostPill.textContent = new URL(activeTab.url).hostname;
        hostPill.hidden = false;
      } catch {
        hostPill.hidden = true;
      }
      restrictedBanner.hidden = true;
      if (previewBanner) previewBanner.hidden = true;
    } else {
      hostPill.textContent = isHtml
        ? t("restrictedPage", undefined, "Restricted page")
        : new URL(activeTab.url).hostname;
      hostPill.hidden = false;
      restrictedBanner.hidden = false;
      if (previewBanner) previewBanner.hidden = true;
    }

    for (const btn of document.querySelectorAll("#dash-panel-audits .tool-tile")) {
      btn.disabled = isPreviewMode && !canInject;
    }

    for (const tool of Object.keys(overlayState)) {
      const disabled = !canInject || (isPreviewMode && PREVIEW_DISABLED_OVERLAYS.has(tool));
      setOverlayDisabled(tool, disabled);
    }

    if (isPreviewMode) {
      setDashboardTab("overlays", false);
    } else {
      try {
        const savedTab = await chrome.storage.local.get(DASH_TAB_STORAGE_KEY);
        if (savedTab[DASH_TAB_STORAGE_KEY] === "overlays") {
          setDashboardTab("overlays", false);
        } else {
          setDashboardTab("audits", false);
        }
      } catch {
        setDashboardTab("audits", false);
      }
    }

    auditTab =
      isPreviewMode && previewFrameId > 0 && previewTargetUrl
        ? { ...activeTab, url: previewTargetUrl, frameId: previewFrameId }
        : activeTab;

    await Promise.all([
      ...Object.values(AUDITS).map((audit) => audit.load(auditTab)),
      ...Object.keys(OVERLAYS).map(refreshOverlay),
      refreshNetToggles(),
      refreshViewportState(),
    ]);

    if (currentView !== "dashboard") {
      setView(currentView);
    }
  } catch (err) {
    console.error("Failed to initialize PageBench popup:", err);
  }
}

applyI18n(document);
sortToolGrids(document);
for (const btn of document.querySelectorAll(".tool-card-overlay .tool-more-btn")) {
  const toolName = btn
    .closest(".tool-card-overlay")
    ?.querySelector(".tool-name")
    ?.textContent?.trim();
  if (toolName) {
    btn.setAttribute(
      "aria-label",
      t("commonOpenDetailsAria", [toolName], `Open ${toolName} details`)
    );
  }
}
const manifestVersion = chrome.runtime?.getManifest?.()?.version;
if (appVersionEl && manifestVersion) {
  appVersionEl.textContent = `v${manifestVersion}`;
  appVersionEl.hidden = false;
}
init();
