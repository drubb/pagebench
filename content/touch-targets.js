(() => {
  const INSTANCE_KEY = "__pageBenchTouchTargets";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    LABEL_EDGE,
    describeUnscanned,
    getUnscanned,
    createPulser,
    createRefresher,
    createShell,
    getOutlineRect,
    isInTransparentGroup,
    makeEl,
    measureTargets,
    setPillText,
    placeBox,
    t,
    placeLabel,
  } = window.__pageBenchShared;

  const HOST_VALUE = "touch-targets";

  // Highlighted and listed items. The counts always cover all items.
  const MAX_LISTED = 120;

  let enabled = false;
  let layerEl = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let items = [];
  let failCount = 0;
  let warnCount = 0;
  let exemptInlineCount = 0;
  let exemptSpacingCount = 0;
  let exemptUaCount = 0;
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  const shell = createShell({
    name: HOST_VALUE,
    tool: "touch",
    title: t("toolTouchName", undefined, "Touch Targets"),
    accent: "#f59e0b",
    pulse: "#ffbf00",
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
  });
  const refresher = createRefresher({
    isEnabled: () => enabled,
    collect() {
      items = collectTargets();
    },
    render,
  });

  function shortLabel(el) {
    const aria = (el.getAttribute("aria-label") || "").trim();
    const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
    const name = aria || txt || el.getAttribute("title") || el.getAttribute("name") || "";
    const tag = el.tagName.toLowerCase();
    return name ? `${tag} "${name.slice(0, 32)}"` : tag;
  }

  let unscannedAreas = describeUnscanned([]);
  // Targets in sections that the page has not shown yet
  let pendingCount = 0;

  function collectTargets() {
    const measured = measureTargets();
    exemptInlineCount = measured.exemptInline;
    exemptSpacingCount = measured.exemptSpacing;
    exemptUaCount = measured.exemptUa;
    pendingCount = measured.pending;
    unscannedAreas = getUnscanned();
    failCount = measured.small.filter((item) => item.severity === "fail").length;
    warnCount = measured.small.length - failCount;
    return measured.small
      .slice(0, MAX_LISTED)
      .map((item, index) => ({ ...item, index, label: shortLabel(item.el) }));
  }

  function buildStyles() {
    return `
      .layer {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px;
        line-height: normal;
      }
      .hud {
        font-size: 13px;
      }
      .t-box {
        position: fixed;
        box-sizing: border-box;
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .t-fail {
        border: 2px solid #cf222e;
        background: rgba(207, 34, 46, 0.16);
      }
      .t-warn {
        border: 2px solid #d97706;
        background: rgba(217, 119, 6, 0.12);
      }
      .t-badge {
        position: fixed;
        padding: 1px 5px;
        border-radius: 3px;
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 700;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: ${LABEL_EDGE};
      }
      .t-badge-fail { background: #cf222e; }
      .t-badge-warn { background: #b45309; }
    `;
  }

  function render() {
    if (!enabled || !layerEl) return;
    const vw = window.innerWidth;
    const frag = document.createDocumentFragment();

    for (const item of items) {
      if (!item.el.isConnected) continue;
      const r = getOutlineRect(item.el);
      if (!r || isInTransparentGroup(item.el)) continue;

      const box = document.createElement("div");
      box.className = item.severity === "fail" ? "t-box t-fail" : "t-box t-warn";
      placeBox(box, r);

      const badge = document.createElement("div");
      badge.className = item.severity === "fail" ? "t-badge t-badge-fail" : "t-badge t-badge-warn";
      badge.textContent = `${item.w}×${item.h}`;
      const { visible, minTop } = r;
      const isSpaceAbove = visible.top - minTop >= 20;
      const badgeLeft = Math.max(2, Math.min(visible.left, vw - 52));
      const badgeTop = Math.max(minTop + 2, isSpaceAbove ? visible.top - 17 : visible.bottom + 2);
      placeLabel(badge, badgeLeft, badgeTop, r);

      frag.append(box, badge);
    }

    layerEl.replaceChildren(frag);
    const parts = [`${failCount} <24px`, `${warnCount} <44px`];
    if (failCount + warnCount > MAX_LISTED) {
      parts.push(t("hudFirstMarked", [String(MAX_LISTED)], `first ${MAX_LISTED} marked`));
    }
    setPillText(hudTextEl, parts, { ...unscannedAreas, pending: pendingCount });
  }

  function focusItem(index) {
    pulser.focus(reported[index]?.el);
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    layerEl = makeEl("div", "layer");
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([layerEl, pulseLayer], "");
  }

  function enable() {
    if (enabled) {
      ensureHost();
      items = collectTargets();
      render();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    items = collectTargets();
    render();
    refresher.start();
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    refresher.stop();
    pulser.cancel();
    items = [];
    exemptInlineCount = 0;
    exemptSpacingCount = 0;
    exemptUaCount = 0;
    unscannedAreas = describeUnscanned([]);
    pendingCount = 0;
    return getStatus();
  }

  function getStatus() {
    reported = items;
    if (!enabled) {
      return {
        enabled: false,
        stats: { fail: 0, warn: 0, exempt: 0, unscanned: 0, pending: 0 },
        items: [],
      };
    }
    return {
      enabled: true,
      stats: {
        fail: failCount,
        warn: warnCount,
        exempt: exemptInlineCount + exemptSpacingCount + exemptUaCount,
        exemptInline: exemptInlineCount,
        exemptSpacing: exemptSpacingCount,
        exemptUa: exemptUaCount,
        ...unscannedAreas,
        pending: pendingCount,
      },
      items: items.map(({ index, label, w, h, severity }) => ({
        index,
        label,
        w,
        h,
        severity,
      })),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "TT_GET_STATUS") {
      if (enabled) {
        items = collectTargets();
        render();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "TT_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "TT_FOCUS_ITEM") {
      if (enabled) focusItem(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
