(() => {
  const INSTANCE_KEY = "__pageBenchZIndexInspector";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    LABEL_EDGE,
    dashedEdge,
    createPulser,
    createRefresher,
    createShell,
    getElementBounds,
    getVisibleRect,
    isOnScreen,
    isTransparent,
    describeUnscanned,
    isUnscannedArea,
    makeEl,
    setPillText,
    placeBox,
    shortSelector,
    t,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "zindex-inspector";
  const SKIP_TAGS = new Set([
    "HTML",
    "HEAD",
    "META",
    "LINK",
    "SCRIPT",
    "STYLE",
    "TITLE",
    "NOSCRIPT",
    "TEMPLATE",
  ]);

  let enabled = false;
  let layerEl = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let items = [];
  let totalStats = { z: 0, sc: 0, highest: null, truncated: false };
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  const shell = createShell({
    name: HOST_VALUE,
    tool: "zindex",
    title: t("toolZindexName", undefined, "Z-Index & Stacking"),
    accent: "#a78bfa",
    pulse: "#f43f5e",
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
    getRect: getElementBounds,
  });
  const refresher = createRefresher({
    isEnabled: () => enabled,
    collect() {
      items = collectStacking();
    },
    render,
  });

  function isEffectiveZIndex(el, style) {
    if (style.zIndex === "auto") return false;
    if (style.position !== "static") return true;
    let parent = el.parentElement;
    while (parent && window.getComputedStyle(parent).display === "contents") {
      parent = parent.parentElement;
    }
    if (!parent) return false;
    const pDisplay = window.getComputedStyle(parent).display;
    return (
      pDisplay === "flex" ||
      pDisplay === "inline-flex" ||
      pDisplay === "grid" ||
      pDisplay === "inline-grid"
    );
  }

  function detectStackingReason(_el, style, hasZ) {
    if (style.position === "fixed" || style.position === "sticky") {
      return `position: ${style.position}`;
    }
    if (hasZ) return "z-index";
    if (Number.parseFloat(style.opacity) < 1) return `opacity: ${style.opacity}`;
    const isTransformableBox = style.display !== "inline";
    if (isTransformableBox && style.transform && style.transform !== "none") return "transform";
    if (
      isTransformableBox &&
      ((style.translate && style.translate !== "none") ||
        (style.rotate && style.rotate !== "none") ||
        (style.scale && style.scale !== "none"))
    ) {
      return t("ziIndividualTransform", undefined, "transform (individual)");
    }
    if (isTransformableBox && style.transformStyle === "preserve-3d") {
      return "transform-style: preserve-3d";
    }
    if (style.filter && style.filter !== "none") return "filter";
    if (style.backdropFilter && style.backdropFilter !== "none") return "backdrop-filter";
    if (style.clipPath && style.clipPath !== "none") return "clip-path";
    if (
      (style.maskImage && style.maskImage !== "none") ||
      (style.webkitMaskImage && style.webkitMaskImage !== "none") ||
      (style.mask && style.mask !== "none")
    ) {
      return "mask";
    }
    if (style.perspective && style.perspective !== "none") return "perspective";
    if (style.isolation === "isolate") return "isolation";
    if (style.mixBlendMode && style.mixBlendMode !== "normal") return "mix-blend";
    if (style.contain && /layout|paint|strict|content/.test(style.contain)) return "contain";
    if (style.contentVisibility === "auto" || style.contentVisibility === "hidden") {
      return `content-visibility: ${style.contentVisibility}`;
    }
    if (style.offsetPath && style.offsetPath !== "none") return "offset-path";
    if (style.viewTransitionName && style.viewTransitionName !== "none") {
      return "view-transition";
    }
    if (
      style.willChange &&
      /\b(?:transform|translate|rotate|scale|opacity|filter|backdrop-filter|clip-path|mask|mask-image|perspective|isolation|mix-blend-mode|contain|offset-path)\b/.test(
        style.willChange
      )
    ) {
      return "will-change";
    }
    return "";
  }

  const MAX_LISTED = 80;
  const RESERVED_ROWS = 20;
  // Values from here on usually mean "above everything else"
  const HIGH_Z = 100;

  // The outermost context with a lower value decides how far up the element can get
  function getLimit(parent, z, contexts) {
    let limit = null;
    for (let node = parent; node; node = contexts.get(node).parent) {
      if (contexts.get(node).z < z) limit = contexts.get(node).z;
    }
    return limit;
  }
  function collectStacking() {
    const found = [];
    const unscanned = [];
    // Stacking context around each element, and the data of each context
    const nearest = new Map();
    const contexts = new Map();
    for (const el of document.querySelectorAll("*")) {
      if (isUnscannedArea(el)) unscanned.push(el);
      if (SKIP_TAGS.has(el.tagName) || el.tagName === "BODY") continue;
      if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) continue;

      const style = window.getComputedStyle(el);
      if (style.display === "none") continue;
      const hasZ = isEffectiveZIndex(el, style);
      const zNum = hasZ ? Number.parseInt(style.zIndex, 10) : null;
      const reason = detectStackingReason(el, style, hasZ);
      const parent = nearest.get(el.parentElement) ?? null;
      nearest.set(el, reason ? el : parent);
      if (reason) contexts.set(el, { parent, z: zNum ?? 0 });
      const hasNoEffect = !hasZ && style.zIndex !== "auto";
      if (!hasZ && !reason && !hasNoEffect) continue;

      if (style.visibility === "hidden") continue;
      const bounds = getElementBounds(el);
      if (bounds.width <= 0 || bounds.height <= 0) continue;
      // Closed dialogs often stay in place. A transparent layer that takes clicks is worth a box.
      if (style.pointerEvents === "none" && isTransparent(el)) continue;

      // Only include meaningful explicit z-index or key stacking contexts
      found.push({
        index: 0,
        el,
        selector: shortSelector(el),
        position: style.position,
        hasZ,
        zIndex: hasZ ? zNum : null,
        zLabel: hasZ || hasNoEffect ? style.zIndex : "auto",
        reason,
        hasNoEffect,
        parent: parent && { selector: shortSelector(parent), z: contexts.get(parent).z },
        limit: hasZ && zNum >= HIGH_Z ? getLimit(parent, zNum, contexts) : null,
      });
    }

    // Explicit numeric z-index first (highest to lowest), then values without an effect, then
    // stacking contexts
    found.sort((a, b) => {
      if (a.hasZ !== b.hasZ) return a.hasZ ? -1 : 1;
      if (a.hasNoEffect !== b.hasNoEffect) return a.hasNoEffect ? -1 : 1;
      if (a.hasZ && b.hasZ) return b.zIndex - a.zIndex;
      return a.selector.localeCompare(b.selector);
    });

    const totalZ = found.filter((i) => i.hasZ);
    totalStats = {
      z: totalZ.length,
      sc: found.filter((i) => !i.hasZ && i.reason).length,
      noEffect: found.filter((i) => i.hasNoEffect).length,
      total: found.length,
      highest: totalZ.length > 0 ? totalZ[0].zLabel : null,
      truncated: found.length > 80,
      ...describeUnscanned(unscanned),
    };

    // Values without an effect come late, so some rows are reserved for them
    const noEffect = found.filter((i) => i.hasNoEffect).slice(0, RESERVED_ROWS);
    const others = found.filter((i) => !noEffect.includes(i));
    const listed = new Set([...others.slice(0, MAX_LISTED - noEffect.length), ...noEffect]);
    const capped = found.filter((i) => listed.has(i));
    capped.forEach((item, idx) => {
      item.index = idx;
    });
    return capped;
  }

  function buildStyles() {
    return `
      .layer {
        font-size: 12px;
      }
      .box {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid #8b5cf6;
        background: rgba(139, 92, 246, 0.06);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .box.is-sc {
        ${dashedEdge("#64748b").trim()}
        background: transparent;
      }
      .box.is-high {
        border-color: #e11d48;
        background: rgba(225, 29, 72, 0.08);
      }
      .badge {
        position: fixed;
        padding: 2px 7px;
        border-radius: 4px;
        background: #7c3aed;
        color: #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        font-weight: 700;
        box-shadow: ${LABEL_EDGE};
        white-space: nowrap;
        pointer-events: none;
      }
      .badge.is-sc {
        background: #475569;
        font-weight: 600;
      }
      .badge.is-high {
        background: #be123c;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    layerEl = makeEl("div", "layer");
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([layerEl, pulseLayer], "Z-Index");
  }

  function render() {
    if (!enabled || !layerEl) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const frag = document.createDocumentFragment();

    for (const item of items) {
      if (!item.el.isConnected || !(item.hasZ || item.reason)) continue;
      // Covered elements keep their box, because the order of the layers is what this tool shows
      const rect = getVisibleRect(item.el);
      if (!rect || !isOnScreen(rect)) continue;

      const isHigh = item.hasZ && item.zIndex >= 1000;
      const box = document.createElement("div");
      box.className = isHigh ? "box is-high" : item.hasZ ? "box" : "box is-sc";
      placeBox(box, rect);

      const badge = document.createElement("div");
      badge.className = isHigh ? "badge is-high" : item.hasZ ? "badge" : "badge is-sc";
      badge.textContent = item.hasZ ? `z:${item.zLabel} · ${item.position}` : `SC · ${item.reason}`;
      badge.style.left = `${Math.max(4, Math.min(rect.left + 2, vw - 150))}px`;
      badge.style.top = `${Math.max(4, Math.min(rect.top + 2, vh - 24))}px`;

      frag.append(box, badge);
    }

    layerEl.replaceChildren(frag);
    setPillText(hudTextEl, ["Z-Index", `${totalStats.z} z / ${totalStats.sc} SC`], totalStats);
  }

  function focusItem(index) {
    pulser.focus(reported[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      items = collectStacking();
      render();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    items = collectStacking();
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
    totalStats = { z: 0, sc: 0, highest: null, truncated: false, unscanned: 0 };
    return getStatus();
  }

  function getStatus() {
    reported = items;
    if (!enabled) {
      return {
        enabled: false,
        stats: { z: 0, sc: 0, highest: null, truncated: false, unscanned: 0 },
        items: [],
      };
    }
    return {
      enabled: true,
      stats: { ...totalStats },
      items: items.map((i) => ({
        index: i.index,
        selector: i.selector,
        position: i.position,
        hasZ: i.hasZ,
        zLabel: i.zLabel,
        reason: i.reason,
        hasNoEffect: i.hasNoEffect,
        parent: i.parent,
        limit: i.limit,
      })),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "ZI_GET_STATUS") {
      if (enabled) {
        items = collectStacking();
        render();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "ZI_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "ZI_FOCUS_ITEM") {
      if (enabled) focusItem(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
