(() => {
  const INSTANCE_KEY = "__pageBenchOverflowFinder";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    LABEL_EDGE,
    dashedEdge,
    createPulser,
    createRefresher,
    createsFixedContainingBlock,
    createShell,
    getClippingAncestors,
    getOutlineRect,
    describeUnscanned,
    isUnscannedArea,
    isVisuallyHidden,
    makeEl,
    setPillText,
    shortSelector,
    t,
    tCount,
    clipCovered,
    placeLabel,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "overflow-finder";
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
    "BR",
    "WBR",
  ]);
  const CLIP_VALUES = new Set(["hidden", "clip", "auto", "scroll"]);
  // Highlighted and listed items. The counts always cover all items.
  const MAX_LISTED = 80;

  let enabled = false;
  let layerEl = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let items = [];
  const NO_COUNTS = { viewport: 0, sticky: 0, cut: 0, clipped: 0, container: 0 };
  let kindCounts = { ...NO_COUNTS };
  let pageOverflowPx = 0;
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  const shell = createShell({
    name: HOST_VALUE,
    tool: "overflow",
    title: t("toolOverflowName", undefined, "Overflow Finder"),
    accent: "#f87171",
    pulse: "#ef4444",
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
      items = scanOverflow();
    },
    render,
  });

  // True if the element, or an ancestor, is fixed to the viewport. Inside a transformed ancestor,
  // "fixed" behaves like "absolute".
  function isFixedToViewport(el, elStyle) {
    let fixed = elStyle.position === "fixed";
    let node = el.parentElement;
    while (node && node !== document.documentElement) {
      const st = window.getComputedStyle(node);
      if (fixed && createsFixedContainingBlock(st)) fixed = false;
      if (st.position === "fixed") fixed = true;
      node = node.parentElement;
    }
    return fixed;
  }

  function isViewportClipped() {
    const htmlOverflow = window.getComputedStyle(document.documentElement).overflowX;
    const bodyOverflow = document.body
      ? window.getComputedStyle(document.body).overflowX
      : "visible";
    // Without its own value on <html>, the overflow of <body> applies to the viewport
    const viewportOverflow = htmlOverflow === "visible" ? bodyOverflow : htmlOverflow;
    return viewportOverflow === "hidden" || viewportOverflow === "clip";
  }

  function isHorizontallyClippedByAncestor(el, elStyle) {
    for (const { overflowX } of getClippingAncestors(el)) {
      if (CLIP_VALUES.has(overflowX)) return true;
    }
    return !isFixedToViewport(el, elStyle) && isViewportClipped();
  }

  let unscannedAreas = describeUnscanned([]);

  // Text and pseudo-elements that stick out of an element have no box of their own
  function getContentOverflow(el, style, rect, { vw, scrollX, isRtl }) {
    if (style.overflowX !== "visible" || el.clientWidth === 0) return 0;
    if (el.scrollWidth <= el.clientWidth + 1) return 0;
    const over = isRtl
      ? el.scrollWidth - (rect.right + scrollX)
      : rect.left + scrollX + el.scrollWidth - vw;
    return over > 1 ? Math.round(over) : 0;
  }

  // Size of the own text that the box cuts off, without text that ends with "…" on purpose
  function getCutText(el, style, rect) {
    const clips = (value) => value === "hidden" || value === "clip";
    const clipsX = clips(style.overflowX);
    const clipsY = clips(style.overflowY);
    if (!clipsX && !clipsY) return 0;
    if (style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none") return 0;
    if (Number.parseFloat(style.fontSize) === 0 || el.clientWidth < 8 || el.clientHeight < 8)
      return 0;
    if (!el.checkVisibility({ checkOpacity: true })) return 0;
    let cut = 0;
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      // Text far outside is hidden on purpose, for example behind a logo
      const isOutside =
        text.left >= rect.right ||
        text.right <= rect.left ||
        text.top >= rect.bottom ||
        text.bottom <= rect.top;
      if (isOutside) return 0;
      // Lines are often a little higher than their box, but no letter is lost
      const minY = Number.parseFloat(style.fontSize) / 2;
      const overX = clipsX ? Math.max(text.right - rect.right, rect.left - text.left) : 0;
      const overY = clipsY ? text.bottom - rect.bottom : 0;
      if (overX > 2) cut = Math.max(cut, overX);
      if (overY > minY) cut = Math.max(cut, overY);
    }
    return Math.round(cut);
  }

  // "position: sticky" does nothing without "top" or "bottom", or in a box that clips or scrolls
  // but always has the height of its content
  function getStickyProblem(el, style) {
    if (style.position !== "sticky" || !document.body) return null;
    // Sticky columns of tables only work while the table is wide enough
    if (style.left !== "auto" || style.right !== "auto") return null;
    if (style.top === "auto" && style.bottom === "auto")
      return t("labelStickyNoInset", undefined, "no top or bottom");
    const usesBody = window.getComputedStyle(document.documentElement).overflowX === "visible";
    for (let node = el.parentElement; node; node = node.parentElement) {
      if (node === document.documentElement || (node === document.body && usesBody)) return null;
      const { overflowX, overflowY, maxHeight } = window.getComputedStyle(node);
      const scrolls = (value) => value !== "visible" && value !== "clip";
      if (!scrolls(overflowX) && !scrolls(overflowY)) continue;
      const height = node.computedStyleMap?.().get("height")?.toString();
      const hasOwnHeight = height !== "auto" || maxHeight !== "none";
      if (hasOwnHeight || node.scrollHeight > node.clientHeight + 1) return null;
      const name = shortSelector(node);
      return t("labelStickyOverflow", [name], `overflow of ${name}`);
    }
    return null;
  }
  function sideLabel(side, amount) {
    return side === "left"
      ? t("labelOverLeft", [String(amount)], `+${amount}px left`)
      : t("labelOverRight", [String(amount)], `+${amount}px right`);
  }
  function scanOverflow() {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const scrollX = window.scrollX || 0;
    const isRtl = window.getComputedStyle(document.documentElement).direction === "rtl";
    // scrollWidth also counts content that the viewport clips and the user cannot scroll to
    pageOverflowPx = isViewportClipped()
      ? 0
      : Math.max(0, Math.round(document.documentElement.scrollWidth - vw));

    const found = [];
    const withContentOverflow = [];
    const all = document.querySelectorAll("*");
    const unscanned = [];

    for (const el of all) {
      // The content of an iframe cannot widen the page, so only shadow roots matter here
      if (isUnscannedArea(el, { iframes: false })) unscanned.push(el);
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) continue;

      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (isVisuallyHidden(el, style, rect)) continue;
      // Ignore inert subtrees; ignore aria-hidden only inside fixed ancestors (closed off-screen drawers)
      if (Element.prototype.closest.call(el, "[inert]")) continue;

      const isFixed = isFixedToViewport(el, style);
      if (isFixed && Element.prototype.closest.call(el, '[aria-hidden="true"]')) continue;
      // Fixed elements do not widen the page. Fully outside, they are closed drawers.
      if (isFixed && (rect.left >= vw || rect.right <= 0)) continue;
      const docLeft = isFixed ? rect.left : rect.left + scrollX;
      const docRight = isFixed ? rect.right : rect.right + scrollX;

      // In LTR documents, elements positioned off-canvas to the left (e.g. skip links) do not create horizontal scroll
      const rightOver = isRtl ? 0 : docRight - vw;
      const leftOver = isRtl ? -docLeft : 0;
      const maxEdgeOver = Math.max(rightOver, leftOver);

      const base = { index: 0, el, selector: shortSelector(el), side: "", viewportW: vw };
      const stickyProblem = getStickyProblem(el, style);
      if (stickyProblem) {
        found.push({
          ...base,
          kind: "sticky",
          amount: 0,
          label: stickyProblem,
          elementW: Math.round(rect.width),
        });
      }
      const cutText = getCutText(el, style, rect);

      if (maxEdgeOver > 1 && el !== document.body) {
        const clipped = isHorizontallyClippedByAncestor(el, style);
        const side = rightOver >= leftOver ? "right" : "left";
        const amount = Math.round(maxEdgeOver);
        found.push({
          index: 0,
          el,
          selector: shortSelector(el),
          kind: clipped ? "clipped" : "viewport",
          side,
          amount,
          label: sideLabel(side, amount),
          elementW: Math.round(rect.width),
          viewportW: vw,
        });
        continue;
      }

      if (cutText > 0) {
        found.push({
          ...base,
          kind: "cut",
          amount: cutText,
          label: t("labelCutAmount", [String(cutText)], `+${cutText}px text`),
          elementW: Math.round(rect.width),
        });
        continue;
      }
      const contentOver = isFixed ? 0 : getContentOverflow(el, style, rect, { vw, scrollX, isRtl });
      if (contentOver > 0) {
        withContentOverflow.push({
          el,
          style,
          amount: contentOver,
          side: isRtl ? "left" : "right",
        });
        continue;
      }
      if (el === document.body) continue;

      // Also detect internal horizontal scroll/clip containers
      if (CLIP_VALUES.has(style.overflowX) && el.scrollWidth > el.clientWidth + 1) {
        const amount = Math.round(el.scrollWidth - el.clientWidth);
        found.push({
          index: 0,
          el,
          selector: shortSelector(el),
          kind: "container",
          side: style.overflowX,
          amount,
          label: t("labelOverScroll", [String(amount)], `+${amount}px scroll`),
          elementW: el.scrollWidth,
          viewportW: el.clientWidth,
        });
      }
    }

    unscannedAreas = describeUnscanned(unscanned);

    // Content that sticks out counts for all ancestors too. List only the innermost element, and
    // only if no listed element inside it explains the width.
    for (const { el, style, amount, side } of withContentOverflow) {
      const explains = (other) =>
        other.el !== el && other.amount >= amount - 1 && Node.prototype.contains.call(el, other.el);
      if (withContentOverflow.some(explains) || found.some(explains)) continue;
      found.push({
        index: 0,
        el,
        selector: shortSelector(el),
        kind: isHorizontallyClippedByAncestor(el, style) ? "clipped" : "viewport",
        side,
        amount,
        label: sideLabel(side, amount),
        elementW: el.scrollWidth,
        viewportW: vw,
      });
    }

    // Prioritize unclipped viewport offenders first, then largest px overflow
    found.sort((a, b) => {
      const rank = { viewport: 0, sticky: 1, cut: 2, clipped: 3, container: 4 };
      if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
      return b.amount - a.amount;
    });

    for (const kind of Object.keys(NO_COUNTS)) {
      kindCounts[kind] = found.filter((i) => i.kind === kind).length;
    }

    const capped = found.slice(0, MAX_LISTED);
    capped.forEach((item, idx) => {
      item.index = idx;
    });
    return capped;
  }

  function buildStyles() {
    return `
      .box {
        position: fixed;
        box-sizing: border-box;
        ${dashedEdge("#cf222e").trim()}
        background: rgba(207, 34, 46, 0.08);
        border-radius: 3px;
        pointer-events: none;
      }
      .box.is-clipped {
        outline: 2px dotted #d97706;
        background: rgba(217, 119, 6, 0.07);
      }
      .box.is-container {
        outline-color: #0969da;
        background: rgba(9, 105, 218, 0.05);
      }
      .badge {
        position: fixed;
        padding: 2px 7px;
        border-radius: 4px;
        background: #cf222e;
        color: #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        font-weight: 700;
        box-shadow: ${LABEL_EDGE};
        white-space: nowrap;
        pointer-events: none;
      }
      .badge.is-clipped {
        background: #b45309;
      }
      .badge.is-container {
        background: #0969da;
      }
      .hud-dot.is-clean {
        background: #4ade80;
      }
    `;
  }

  let hudDotEl = null;

  function ensureHost() {
    if (shell.isMounted()) return;
    layerEl = makeEl("div", "layer");
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([layerEl, pulseLayer], "");
    hudDotEl = hudTextEl.previousElementSibling;
  }

  function render() {
    if (!enabled || !layerEl) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const frag = document.createDocumentFragment();

    for (const item of items) {
      if (!item.el.isConnected) continue;
      const rect = getOutlineRect(item.el, item.el.getBoundingClientRect());
      if (!rect) continue;

      const kindClass = { viewport: "", container: " is-container" }[item.kind] ?? " is-clipped";
      const box = document.createElement("div");
      box.className = `box${kindClass}`;
      box.style.left = `${Math.max(0, rect.left)}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${Math.min(vw - Math.max(0, rect.left), rect.right - Math.max(0, rect.left))}px`;
      box.style.height = `${rect.height}px`;
      clipCovered(box, Math.max(0, rect.left), rect.top, rect.covers);

      const badge = document.createElement("div");
      badge.className = `badge${kindClass}`;
      badge.textContent =
        item.kind === "sticky"
          ? `${item.selector} · ${t("labelStickyBroken", undefined, "sticky has no effect")}: ${item.label}`
          : `${item.selector} · ${item.label}`;
      const { visible, minTop } = rect;
      const badgeLeft = Math.max(4, Math.min(visible.left + 2, vw - 180));
      const badgeTop = Math.max(minTop + 4, Math.min(visible.top + 2, vh - 26));
      placeLabel(badge, badgeLeft, badgeTop, rect);

      frag.append(box, badge);
    }

    layerEl.replaceChildren(frag);
    const vpCount = kindCounts.viewport;
    if (hudDotEl) {
      hudDotEl.classList.toggle(
        "is-clean",
        pageOverflowPx === 0 && vpCount === 0 && unscannedAreas.unscanned === 0
      );
    }
    if (hudTextEl) {
      const { sticky, cut, clipped, container } = kindCounts;
      const total = vpCount + sticky + cut + clipped + container;
      const inner = clipped + container;
      const result =
        pageOverflowPx > 0
          ? t(
              "hudPageOver",
              [String(pageOverflowPx), String(vpCount)],
              `+${pageOverflowPx}px page (${vpCount} culprits)`
            )
          : vpCount > 0
            ? tCount("hudElements", vpCount, "1 element", `${vpCount} elements`)
            : t("hudNoOverflow", [String(inner)], `None (${inner} scroll/clip)`);
      const parts = [
        "Overflow",
        result,
        cut > 0 && t("hudCutText", [String(cut)], `${cut} text cut off`),
        sticky > 0 && `${sticky} sticky`,
        total > MAX_LISTED &&
          t("hudFirstMarked", [String(MAX_LISTED)], `first ${MAX_LISTED} marked`),
      ];
      setPillText(hudTextEl, parts, unscannedAreas);
    }
  }

  function focusItem(index) {
    pulser.focus(reported[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      items = scanOverflow();
      render();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    items = scanOverflow();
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
    kindCounts = { ...NO_COUNTS };
    pageOverflowPx = 0;
    unscannedAreas = describeUnscanned([]);
    return getStatus();
  }

  function getStatus() {
    reported = items;
    if (!enabled) {
      return {
        enabled: false,
        pageOverflowPx: 0,
        stats: { ...NO_COUNTS, unscanned: 0 },
        items: [],
      };
    }
    return {
      enabled: true,
      pageOverflowPx,
      stats: {
        ...kindCounts,
        ...unscannedAreas,
      },
      items: items.map((i) => ({
        index: i.index,
        selector: i.selector,
        kind: i.kind,
        label: i.label,
        amount: i.amount,
        side: i.side,
      })),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "OV_GET_STATUS") {
      if (enabled) {
        items = scanOverflow();
        render();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "OV_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "OV_FOCUS_ITEM") {
      if (enabled) focusItem(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
