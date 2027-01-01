(() => {
  const INSTANCE_KEY = "__pageBenchHeadingFocus";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    EDGE_DARK,
    LABEL_EDGE,
    makeEdgedLine,
    collapseWhitespace,
    describeUnscanned,
    getUnscanned,
    createPulser,
    createRefresher,
    createShell,
    DEFAULT_BUTTON_TEXT,
    getClippingAncestors,
    getElementBounds,
    getOutlineRect,
    getPlaceholderName,
    getVisibleText,
    isElementVisible,
    isInTransparentGroup,
    isRevealedLater,
    isTransparent,
    isVisuallyHidden,
    makeEl,
    setPillText,
    placeBox,
    t,
    tCount,
    addCoverage,
    clipCovered,
    getCovers,
    isInLayer,
    placeLabel,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "heading-focus";

  const REASON_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const LEVEL_COLORS = {
    1: "#cf222e",
    2: "#0969da",
    3: "#1a7f37",
    4: "#8250df",
    5: "#bf5700",
    6: "#57606a",
  };

  let enabled = false;
  let showHeadings = true;
  let showFocus = true;

  let overlayLayer = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let headings = [];
  let focusStops = [];
  let missingH1 = false;
  // The lists that the popup shows. Their indexes must stay valid after a new scan.
  let reported = { headings: [], focus: [] };
  const shell = createShell({
    name: HOST_VALUE,
    tool: "hf",
    title: t("toolHfName", undefined, "Headings & Focus"),
    accent: "#2dd4bf",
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
    collect,
    render: renderOverlay,
  });

  function getAccessibleLabel(el) {
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const parts = [];
      for (const id of labelledBy.split(/\s+/)) {
        const ref = id ? document.getElementById(id) : null;
        if (ref) {
          const t = getVisibleText(ref) || collapseWhitespace(ref.textContent);
          if (t) parts.push(t);
        }
      }
      if (parts.length > 0) return parts.join(" ");
    }

    const ariaLabel = collapseWhitespace(el.getAttribute("aria-label"));
    if (ariaLabel) return ariaLabel;

    if (el.labels && el.labels.length > 0) {
      const labelText = Array.from(el.labels)
        .map((l) => getVisibleText(l))
        .filter(Boolean)
        .join(" ");
      if (labelText) return labelText;
    }

    if (el.tagName === "AREA") {
      const alt = collapseWhitespace(el.getAttribute("alt"));
      if (alt) return alt;
    }

    if (el.tagName === "INPUT") {
      const type = (el.getAttribute("type") || "").toLowerCase();

      if (type === "image") {
        const alt = collapseWhitespace(el.getAttribute("alt"));
        if (alt) return alt;
      } else if (type in DEFAULT_BUTTON_TEXT) {
        const name = collapseWhitespace(el.value) || DEFAULT_BUTTON_TEXT[type];
        if (name) return name;
      }
    }

    const txt = getVisibleText(el);
    if (txt) return txt;

    const title = collapseWhitespace(el.getAttribute("title"));
    if (title) return title;
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return getPlaceholderName(el);
    // The browser shows its own text for an empty <summary>
    return el.tagName === "SUMMARY" ? "Details" : "";
  }

  const NEEDS_NAME = "a, area, button, input, select, textarea, [role]";

  // Selectors of the rules that show an element while it, or something inside it, has the focus
  function getFocusRevealers() {
    const selectors = [];
    const read = (rules) => {
      for (const rule of rules) {
        const { selectorText, style } = rule;
        if (selectorText?.includes(":focus") && style.opacity && style.opacity !== "0") {
          selectors.push(selectorText.replace(/:focus(?:-within|-visible)?/g, ""));
        }
        if (rule.cssRules) read(rule.cssRules);
      }
    };
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
      try {
        read(sheet.cssRules);
      } catch {
        // Stylesheets of other origins cannot be read
      }
    }
    return selectors;
  }

  function appearsOnFocus(el, selectors) {
    const isShown = (node) =>
      selectors.some((selector) => {
        try {
          return node.matches(selector);
        } catch {
          return false;
        }
      });
    for (let node = el; node; node = node.parentElement) if (isShown(node)) return true;
    return false;
  }

  // Focus scrolls a control into view, also inside "overflow: hidden". It stays out of view if its
  // container cannot scroll, has no size, or if the control lies before the start of the container.
  function isOutOfReach(el) {
    let rect = el.getBoundingClientRect();
    for (const { node, overflowX, overflowY } of getClippingAncestors(el)) {
      const box = node.getBoundingClientRect();
      if (node.clientWidth < 2 || node.clientHeight < 2) return true;
      const isRtl = window.getComputedStyle(node).direction === "rtl";
      const isBefore =
        (!isRtl && rect.right - box.left + node.scrollLeft <= 0) ||
        rect.bottom - box.top + node.scrollTop <= 0;
      const isOutX = rect.right <= box.left || rect.left >= box.right;
      const isOutY = rect.bottom <= box.top || rect.top >= box.bottom;
      if ((isOutX && overflowX === "clip") || (isOutY && overflowY === "clip")) return true;
      if (isBefore && (isOutX || isOutY)) return true;
      // After the scroll, the control is somewhere in this container
      if (isOutX || isOutY) rect = box;
    }
    return false;
  }

  // True if nobody can see the control when it gets focus
  function isInvisibleStop(target, getRevealers) {
    // Skip links often appear on focus in many different ways
    if (target.matches('a[href^="#"]')) return false;
    if (isOutOfReach(target)) return true;
    if (!isInTransparentGroup(target)) return false;
    return !isRevealedLater(target, { opacity: true }) && !appearsOnFocus(target, getRevealers());
  }

  let unscannedAreas = describeUnscanned([]);
  // Headings and focus stops in sections that the page has not shown yet
  let pendingCount = 0;

  function collectHeadings() {
    unscannedAreas = getUnscanned();
    const nodes = document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role='heading']");
    const list = [];
    let prevLevel = 0;
    let h1Count = 0;

    for (const el of nodes) {
      if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) continue;
      if (Element.prototype.closest.call(el, "[aria-hidden='true']")) continue;
      if (!isElementVisible(el)) {
        if (isRevealedLater(el)) pendingCount++;
        continue;
      }

      const explicitRole = (el.getAttribute("role") || "").trim().toLowerCase().split(/\s+/)[0];
      if (explicitRole && explicitRole !== "heading") continue;

      let level = 0;
      const tag = el.tagName.toLowerCase();
      const ariaLevelAttr = el.getAttribute("aria-level");
      const parsedAriaLevel = ariaLevelAttr ? Number.parseInt(ariaLevelAttr, 10) : NaN;
      if (Number.isFinite(parsedAriaLevel) && parsedAriaLevel >= 1 && parsedAriaLevel <= 6) {
        level = parsedAriaLevel;
      } else if (/^h[1-6]$/.test(tag)) {
        level = Number.parseInt(tag[1], 10);
      } else {
        level = 2;
      }

      if (level === 1) h1Count++;
      const text = getAccessibleLabel(el);
      let warning = "";
      if (!text) {
        warning = t("labelEmpty", undefined, "Empty");
      } else if (prevLevel > 0 && level > prevLevel + 1) {
        warning = t(
          "labelSkippedHeading",
          [String(prevLevel), String(level)],
          `Skipped h${prevLevel}→h${level}`
        );
      }

      list.push({
        index: list.length,
        el,
        tag,
        level,
        text,
        warning,
      });
      prevLevel = level;
    }

    if (h1Count > 1) {
      for (const item of list) {
        if (item.level === 1 && !item.warning) {
          item.warning = t("labelMultipleH1", [String(h1Count)], `Multiple h1 (${h1Count})`);
        }
      }
    }

    missingH1 = list.length > 0 && h1Count === 0;
    return list;
  }

  // The image that uses the map of an <area>
  function getAreaImage(area) {
    const map = Element.prototype.closest.call(area, "map");
    const name = map?.getAttribute("name");
    if (!name) return null;
    const img = document.querySelector(`img[usemap="#${CSS.escape(name)}"]`);
    return img && isElementVisible(img) ? img : null;
  }

  // An <area> has no box of its own, so its position comes from the image and "coords"
  function getAreaBounds(area) {
    const img = getAreaImage(area);
    const box = (img ?? area).getBoundingClientRect();
    const coords = (area.getAttribute("coords") || "").split(/[\s,;]+/).map(Number);
    const shape = (area.getAttribute("shape") || "rect").toLowerCase();
    if (!img || shape === "default" || coords.length < 3 || !coords.every(Number.isFinite)) {
      return box;
    }
    let xs = coords.filter((_, i) => i % 2 === 0);
    let ys = coords.filter((_, i) => i % 2 === 1);
    if (shape.startsWith("circ")) {
      const [x, y, r] = coords;
      xs = [x - r, x + r];
      ys = [y - r, y + r];
    }
    const style = window.getComputedStyle(img);
    const originX = box.left + img.clientLeft + Number.parseFloat(style.paddingLeft);
    const originY = box.top + img.clientTop + Number.parseFloat(style.paddingTop);
    const left = Math.max(box.left, originX + Math.min(...xs));
    const top = Math.max(box.top, originY + Math.min(...ys));
    const right = Math.min(box.right, originX + Math.max(...xs));
    const bottom = Math.min(box.bottom, originY + Math.max(...ys));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function getStopBounds(el) {
    return el.tagName === "AREA" ? getAreaBounds(el) : getElementBounds(el);
  }

  // Chrome puts scroll containers into the Tab order if nothing inside them can get focus
  function isScroller(el) {
    if (el === document.documentElement || el === document.body) return false;
    if (el.hasAttribute("tabindex")) return false;
    const scrollsY = el.scrollHeight > el.clientHeight;
    const scrollsX = el.scrollWidth > el.clientWidth;
    if (!scrollsY && !scrollsX) return false;
    const { overflowX, overflowY } = window.getComputedStyle(el);
    const canScroll = (value) => value === "auto" || value === "scroll";
    return (scrollsY && canScroll(overflowY)) || (scrollsX && canScroll(overflowX));
  }

  function collectFocusStops() {
    const selector = [
      "a[href]",
      "area[href]",
      "button",
      "input:not([type='hidden'])",
      "select",
      "textarea",
      "summary",
      "iframe",
      "audio[controls]",
      "video[controls]",
      "[tabindex]",
      "[contenteditable='true']",
      "[contenteditable='']",
      "[contenteditable='plaintext-only']",
    ].join(", ");

    // Pre-compute active radio stop per (form, name) group: checked radio wins, else first visible enabled
    const radioWinners = new Map();
    for (const radio of document.querySelectorAll('input[type="radio"][name]')) {
      if (Element.prototype.closest.call(radio, `[${HOST_ATTR}]`)) continue;
      if (radio.matches(":disabled") || Element.prototype.closest.call(radio, "[inert]")) continue;
      if (!isElementVisible(radio)) continue;
      const tabAttr = radio.getAttribute("tabindex");
      const tabIndex = tabAttr !== null ? Number.parseInt(tabAttr, 10) : radio.tabIndex;
      if (!Number.isFinite(tabIndex) || tabIndex < 0) continue;
      const groupScope = radio.form || document;
      let scopeMap = radioWinners.get(groupScope);
      if (!scopeMap) {
        scopeMap = new Map();
        radioWinners.set(groupScope, scopeMap);
      }
      const key = radio.name;
      if (!scopeMap.has(key) || radio.checked) {
        scopeMap.set(key, radio);
      }
    }

    let revealers = null;
    const getRevealers = () => {
      revealers ??= getFocusRevealers();
      return revealers;
    };

    const found = [];
    // An open modal dialog makes everything outside it unreachable with Tab
    const modal = shell.activeModal();

    const candidates = [...(modal ?? document).querySelectorAll("*")];
    if (modal) candidates.unshift(modal);

    for (const el of candidates) {
      const isScrollStop = !el.matches(selector) && isScroller(el);
      if (!isScrollStop && !el.matches(selector)) continue;
      if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) continue;
      if (el.matches(":disabled") || Element.prototype.closest.call(el, "[inert]")) continue;
      const areaImage = el.tagName === "AREA" ? getAreaImage(el) : null;
      if (el.tagName === "AREA" ? !areaImage : !isElementVisible(el)) {
        if (el.tagName !== "AREA" && el.tabIndex >= 0 && isRevealedLater(el)) pendingCount++;
        continue;
      }

      if (
        el.tagName === "INPUT" &&
        (el.getAttribute("type") || "").toLowerCase() === "radio" &&
        el.name
      ) {
        const winner = radioWinners.get(el.form || document)?.get(el.name);
        if (winner && winner !== el) continue;
      }

      const tabAttr = el.getAttribute("tabindex");
      let tabIndex = tabAttr !== null ? Number.parseInt(tabAttr, 10) : el.tabIndex;
      if (isScrollStop) tabIndex = 0;
      // Chrome reports -1 for an editing host, but the Tab key reaches it
      if (
        tabAttr === null &&
        el.hasAttribute("contenteditable") &&
        el.isContentEditable &&
        !el.parentElement?.isContentEditable
      ) {
        tabIndex = 0;
      }
      if (!Number.isFinite(tabIndex) || tabIndex < 0) continue;

      const hiddenAria = Boolean(Element.prototype.closest.call(el, "[aria-hidden='true']"));
      const label = getAccessibleLabel(el);
      const warnings = [];
      if (hiddenAria)
        warnings.push(t("labelAriaHiddenFocusable", undefined, "aria-hidden focusable"));
      if (tabIndex > 0) warnings.push(`tabindex="${tabIndex}"`);
      if (isInvisibleStop(areaImage ?? el, getRevealers))
        warnings.push(t("labelInvisible", undefined, "invisible"));
      if (!label && !hiddenAria && el.matches(NEEDS_NAME))
        warnings.push(t("labelNoName", undefined, "No name"));

      found.push({
        el,
        isScrollStop,
        scrollTarget: areaImage,
        domOrder: found.length,
        tabIndex,
        tag: el.tagName.toLowerCase(),
        label,
        warning: warnings.join(" · "),
      });
    }

    // Descendants follow their container directly, so the last kept stop decides
    const raw = [];
    for (const stop of found.toReversed()) {
      if (stop.isScrollStop && raw.length > 0 && stop.el.contains(raw.at(-1).el)) continue;
      raw.push(stop);
    }

    // Match real browser Tab sequence: positive tabindex ascending first, then 0 in DOM order
    raw.sort((a, b) => {
      const aPos = a.tabIndex > 0;
      const bPos = b.tabIndex > 0;
      if (aPos && bPos) {
        return a.tabIndex !== b.tabIndex ? a.tabIndex - b.tabIndex : a.domOrder - b.domOrder;
      }
      if (aPos) return -1;
      if (bPos) return 1;
      return a.domOrder - b.domOrder;
    });

    return raw.map((item, idx) => ({
      index: idx,
      order: idx + 1,
      el: item.el,
      scrollTarget: item.scrollTarget,
      tag: item.tag,
      tabIndex: item.tabIndex,
      label: item.label,
      warning: item.warning,
    }));
  }

  function buildStyles() {
    return `
      .h-box {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid var(--c);
        border-radius: 3px;
        background: transparent;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .h-badge {
        position: fixed;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 7px;
        border-radius: 4px;
        background: var(--c);
        color: #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        font-weight: 700;
        box-shadow: ${LABEL_EDGE};
        white-space: nowrap;
        pointer-events: none;
      }
      .h-warn, .f-warn {
        background: #fff8c5;
        color: #6e4500;
        padding: 0 5px;
        border-radius: 3px;
        font-size: 11px;
        font-family: ${REASON_FONT};
      }
      .f-svg {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        pointer-events: none;
      }
      .f-badge {
        position: fixed;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 24px;
        height: 24px;
        padding: 0 6px;
        border-radius: 999px;
        background: #0f766e;
        color: #ffffff;
        border: 2px solid #ffffff;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        font-weight: 700;
        box-shadow: 0 0 0 1px ${EDGE_DARK}, 0 2px 8px rgba(0, 0, 0, 0.38);
        transform: translate(-50%, -50%);
        pointer-events: none;
      }
      .f-warn, .f-hint {
        position: fixed;
        border: 1px solid #d97706;
        font-weight: 700;
        line-height: 16px;
        white-space: nowrap;
        box-shadow: ${LABEL_EDGE};
        transform: translateY(-50%);
        pointer-events: none;
      }
      .f-hint {
        padding: 0 5px;
        border-color: #57606a;
        border-radius: 3px;
        background: #ffffff;
        color: #24292f;
        font-size: 11px;
        font-family: ${REASON_FONT};
      }
      .f-badge.is-warn {
        background: #d97706;
      }
      .f-badge.is-invisible {
        border-style: dashed;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    overlayLayer = makeEl("div", "layer");
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([overlayLayer, pulseLayer], "");
  }

  const NUMBER_HEIGHT = 28;
  // Some headers have a small distance from the edge of the window
  const BAR_GAP = 32;
  // Half the width of a number with its padding and border
  const getHalf = ({ f }) => Math.max(12, String(f.order).length * 3.7) + 8;
  // Distance from the middle of a number to its border, in the direction of a line
  const getReach = (position, ux, uy) =>
    Math.min(getHalf(position) / Math.abs(ux), NUMBER_HEIGHT / 2 / Math.abs(uy));

  // Elements with position: fixed and everything inside them. They do not move with the page.
  let fixedLayers = new Map();
  function isInFixedLayer(el) {
    if (!el) return false;
    let isFixed = fixedLayers.get(el);
    if (isFixed === undefined) {
      isFixed =
        window.getComputedStyle(el).position === "fixed" || isInFixedLayer(el.parentElement);
      fixedLayers.set(el, isFixed);
    }
    return isFixed;
  }

  // The area that the user can see by scrolling the page, relative to the viewport
  function getScrollArea(isFixed) {
    const root = document.scrollingElement ?? document.documentElement;
    const { clientWidth, clientHeight, scrollWidth, scrollHeight } = root;
    if (isFixed) return { left: 0, top: 0, right: clientWidth, bottom: clientHeight };
    // A page from right to left starts at its right edge
    const isRtl = window.getComputedStyle(root).direction === "rtl";
    const left = (isRtl ? clientWidth - scrollWidth : 0) - window.scrollX;
    const top = -window.scrollY;
    return { left, top, right: left + scrollWidth, bottom: top + scrollHeight };
  }

  const isOutside = (rect, area) =>
    rect.right <= area.left ||
    rect.left >= area.right ||
    rect.bottom <= area.top ||
    rect.top >= area.bottom;

  // Position for the number of a stop that no scroll can bring into view, such as a skip link above
  // the page: at the nearest edge of the page. The result is null for all other stops.
  function getEdgePosition(f, rect) {
    const el = f.scrollTarget ?? f.el;
    const area = getScrollArea(isInFixedLayer(el));
    if (!isOutside(rect, area)) return null;
    // A stop that is scrolled away inside a container is as far away as the container
    let outer = rect;
    for (const { node } of getClippingAncestors(el)) {
      const box = node.getBoundingClientRect();
      if (isOutside(outer, box)) outer = box;
    }
    if (!isOutside(outer, area)) return null;
    const padX = getHalf({ f }) + 2;
    const padY = NUMBER_HEIGHT / 2 + 2;
    return {
      cx: Math.max(area.left + padX, Math.min(rect.left, area.right - padX)),
      cy: Math.max(area.top + padY, Math.min(rect.top, area.bottom - padY)),
    };
  }

  // Several skip links are often at the same place. Moves their numbers below each other, so that
  // there is space for an arrow between them and for a hint next to each, and away from the numbers
  // of other stops.
  function separateEdgeNumbers(visible, viewportHeight) {
    const placed = visible.filter((position) => !position.isAtEdge);
    for (const position of visible) {
      if (!position.isAtEdge) continue;
      const half = getHalf(position);
      const step = (NUMBER_HEIGHT + 14) * (position.cy < viewportHeight / 2 ? 1 : -1);
      for (let i = 0; i < 8; i++) {
        const cy = position.cy + step * i;
        const isFree = placed.every(
          (other) =>
            Math.abs(other.cx - position.cx) >= half + getHalf(other) + 2 ||
            Math.abs(other.cy - cy) >= NUMBER_HEIGHT
        );
        if (isFree) {
          position.cy = cy;
          break;
        }
      }
      placed.push(position);
    }
  }

  // Skip links are the first stops of a page. The same links in a closed menu are not skip links.
  function isSkipLink(el) {
    if (!el.matches("a[href*='#']") || el.hash.length < 2) return false;
    if (el.href.split("#")[0] !== window.location.href.split("#")[0]) return false;
    return !el.closest("nav, dialog, [role='navigation'], [role='dialog'], [role='menu']");
  }

  function isHiddenUntilFocus(el, rect, isAtEdge) {
    if (el === document.activeElement) return false;
    return isAtEdge || isTransparent(el) || isVisuallyHidden(el, window.getComputedStyle(el), rect);
  }

  // True if a bar at the top or bottom of the window covers the stop only because of the scroll
  // position. A stop behind a dialog, or always behind the bar, is a defect that stays visible.
  function isScrolledUnder(el, rect, covers) {
    const root = document.scrollingElement ?? document.documentElement;
    const canScroll = [document.documentElement, document.body].every(
      (node) => !node || !/hidden|clip/.test(window.getComputedStyle(node).overflowY)
    );
    if (!canScroll || isInLayer(el)) return false;
    const restBelow = root.scrollHeight - root.clientHeight - window.scrollY;
    const vh = window.innerHeight;
    return covers
      .filter((cover) => cover.top < rect.bottom && cover.bottom > rect.top)
      .every((cover) => {
        if (cover.bottom - cover.top > vh / 2) return false;
        if (cover.top <= BAR_GAP) return rect.top + window.scrollY >= cover.bottom;
        return cover.bottom >= vh - BAR_GAP && rect.bottom - restBelow <= cover.top;
      });
  }

  // Layers that must hide a part of the line between two stops. The result is null if the line is
  // completely hidden.
  function getLineCovers(a, b) {
    if (a.inView && b.inView) return [];
    const [shown, other] = a.inView ? [a, b] : [b, a];
    // From a stop in the header to a stop that is behind the same header
    if (isInLayer(shown.target)) return other.isUnderBar ? null : [];
    return getCovers(shown.target, {
      left: Math.min(a.cx, b.cx) - 2,
      top: Math.min(a.cy, b.cy) - 2,
      right: Math.max(a.cx, b.cx) + 2,
      bottom: Math.max(a.cy, b.cy) + 2,
    });
  }

  // Draws the warnings and hints next to the numbers of the focus stops: on the right side, or on the left side,
  // below, or above, if the text does not fit or if a number or another warning is in its way
  function makeReasons(visible, viewportWidth, viewportHeight) {
    const HEIGHT = 18;
    const pen = document.createElement("canvas").getContext("2d");
    pen.font = `700 11px ${REASON_FONT}`;
    const placed = [];

    return visible
      .filter(({ note }) => note)
      .map((position) => {
        const { f, note, cx, cy } = position;
        const width = Math.ceil(pen.measureText(note).width) + 12;
        const gap = getHalf(position) + 2;
        const besideLeft = Math.max(2, Math.min(cx - 14, viewportWidth - width - 2));
        const step = (NUMBER_HEIGHT + HEIGHT) / 2 + 1;
        const places = [
          { left: cx + gap, top: cy },
          { left: cx - gap - width, top: cy },
          { left: besideLeft, top: cy + step },
          { left: besideLeft, top: cy - step },
          // For a neighbor that is a little lower or higher
          { left: besideLeft, top: cy + step + NUMBER_HEIGHT / 2 },
          { left: besideLeft, top: cy - step - NUMBER_HEIGHT / 2 },
        ].filter(
          ({ left, top }) =>
            left >= 0 &&
            left + width <= viewportWidth &&
            top >= HEIGHT / 2 &&
            top + HEIGHT / 2 <= viewportHeight
        );
        const isFree = ({ left, top }) =>
          !visible.some(
            (other) =>
              other !== position &&
              Math.abs(other.cy - top) < (NUMBER_HEIGHT + HEIGHT) / 2 &&
              other.cx + getHalf(other) > left &&
              other.cx - getHalf(other) < left + width
          ) &&
          !placed.some(
            (other) =>
              Math.abs(other.top - top) < HEIGHT &&
              other.left + other.width > left &&
              other.left < left + width
          );
        const place = places.find(isFree) ?? places[0] ?? { left: cx + gap, top: cy };
        placed.push({ ...place, width });

        const reason = makeEl("div", f.warning ? "f-warn" : "f-hint", note);
        reason.style.left = `${place.left}px`;
        reason.style.top = `${place.top}px`;
        return reason;
      });
  }

  function renderOverlay() {
    if (!enabled || !overlayLayer) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fragment = document.createDocumentFragment();

    if (showHeadings) {
      for (const h of headings) {
        if (!h.el.isConnected) continue;
        const rect = getOutlineRect(h.el);
        // In a closed dialog, the box would float over other content. The popup still lists the
        // heading, because screen readers read it, and pages fade in headings during a scroll.
        if (!rect || isTransparent(h.el)) continue;

        const color = LEVEL_COLORS[h.level] || LEVEL_COLORS[6];
        const box = document.createElement("div");
        box.className = "h-box";
        box.style.setProperty("--c", color);
        placeBox(box, rect);

        const badge = document.createElement("div");
        badge.className = "h-badge";
        badge.style.setProperty("--c", color);
        badge.textContent = `H${h.level}`;
        if (h.warning) {
          const w = document.createElement("span");
          w.className = "h-warn";
          w.textContent = h.warning;
          badge.appendChild(w);
        }

        const { visible, minTop } = rect;
        const isSpaceAbove = visible.top - minTop >= 26;
        const badgeLeft = Math.max(4, Math.min(visible.left, vw - 110));
        const badgeTop = Math.max(minTop + 4, visible.top + (isSpaceAbove ? -22 : 2));
        placeLabel(badge, badgeLeft, badgeTop, rect);

        fragment.append(box, badge);
      }
    }

    if (showFocus) {
      const SVG_NS = "http://www.w3.org/2000/svg";
      const positions = [];
      // True until the first stop that is not a skip link
      let isFirst = true;

      for (const f of focusStops) {
        if (!f.el.isConnected) {
          positions.push(null);
          continue;
        }
        const rect = getStopBounds(f.el);
        if (rect.width <= 0 || rect.height <= 0) {
          positions.push(null);
          continue;
        }
        const isSkip = isFirst && isSkipLink(f.el);
        isFirst = isSkip;
        let inView = rect.bottom >= 0 && rect.top <= vh && rect.right >= 0 && rect.left <= vw;
        let cx = inView ? Math.max(12, Math.min(rect.left, vw - 12)) : rect.left;
        let cy = inView ? Math.max(12, Math.min(rect.top, vh - 12)) : rect.top;
        const edge = inView ? null : getEdgePosition(f, rect);
        if (edge) {
          ({ cx, cy } = edge);
          const half = NUMBER_HEIGHT / 2;
          inView = cy + half >= 0 && cy - half <= vh && cx + half >= 0 && cx - half <= vw;
        }
        const target = f.scrollTarget ?? f.el;
        // The stop moves below a sticky header in the same way as it leaves the window
        let isUnderBar = false;
        if (inView && !edge) {
          const { covers, visible, minTop } = addCoverage(target, rect);
          isUnderBar = !visible && isScrolledUnder(target, rect, covers);
          if (isUnderBar) inView = false;
          if (visible && covers.length > 0) {
            cx = Math.max(cx, visible.left);
            if (minTop > 0) cy = Math.max(cy, visible.top, minTop + NUMBER_HEIGHT / 2 + 2);
          }
        }
        const isHidden = isSkip && isHiddenUntilFocus(f.el, rect, Boolean(edge));
        const hint = isHidden ? t("labelHiddenUntilFocus", undefined, "Hidden until focus") : "";
        const note = f.warning || hint;
        positions.push({
          f,
          target,
          cx,
          cy,
          inView,
          isUnderBar,
          isHidden,
          isAtEdge: Boolean(edge),
          note,
        });
      }
      const visible = positions.filter((position) => position?.inView);
      separateEdgeNumbers(visible, vh);

      // Draw SVG connector arrows behind the focus pills
      const svg = document.createElementNS(SVG_NS, "svg");
      // Without a viewBox, one unit is one CSS pixel. innerWidth and innerHeight include the
      // scrollbars, so a viewBox of that size would shrink and move the lines.
      svg.setAttribute("class", "f-svg");

      let prev = null;
      for (const curr of positions) {
        if (!curr) {
          prev = null;
          continue;
        }
        if (prev && (prev.inView || curr.inView)) {
          const dx = curr.cx - prev.cx;
          const dy = curr.cy - prev.cy;
          const dist = Math.hypot(dx, dy);
          const ux = dx / dist;
          const uy = dy / dist;
          // The line starts below the first number. The arrowhead ends before the edge of the next one.
          const startPad = prev.inView ? getReach(prev, ux, uy) - 1 : 0;
          const endPad = curr.inView ? getReach(curr, ux, uy) + 2 : 0;
          const covers = getLineCovers(prev, curr);
          if (covers && dist > startPad + endPad + 4) {
            const isWarn = Boolean(prev.f.warning || curr.f.warning);
            const line = makeEdgedLine(
              [prev.cx + ux * startPad, prev.cy + uy * startPad],
              [curr.cx - ux * endPad, curr.cy - uy * endPad],
              { color: isWarn ? "#d97706" : "#0f766e", dash: isWarn ? "5 4" : "", arrow: true }
            );
            clipCovered(line, 0, 0, covers);
            svg.appendChild(line);
          }
        }
        prev = curr;
      }

      fragment.appendChild(svg);

      // The reasons come before the numbers, so that no reason covers a number
      fragment.append(...makeReasons(visible, document.documentElement.clientWidth || vw, vh));

      for (const curr of visible) {
        const badge = document.createElement("div");
        badge.className = curr.f.warning ? "f-badge is-warn" : "f-badge";
        // The Tab key also reaches controls that nobody can see, such as those in a closed dialog,
        // behind an open one, or outside the visible part of a carousel
        const { target } = curr;
        if (curr.isHidden || isInTransparentGroup(target) || !getOutlineRect(target)) {
          badge.classList.add("is-invisible");
        }
        badge.textContent = String(curr.f.order);
        badge.style.left = `${curr.cx}px`;
        badge.style.top = `${curr.cy}px`;
        fragment.appendChild(badge);
      }
    }

    overlayLayer.replaceChildren(fragment);

    const bits = [];
    if (showHeadings) {
      const count = headings.length;
      bits.push(tCount("hudHeadings", count, "1 heading", `${count} headings`));
    }
    if (showFocus) {
      const count = focusStops.length;
      bits.push(t("hudFocus", [String(count)], `${count} focus`));
    }
    const gaps = { ...unscannedAreas, pending: pendingCount };
    setPillText(hudTextEl, bits, gaps, t("toolHfName", undefined, "Headings & Focus"));
  }

  function collect() {
    pendingCount = 0;
    fixedLayers = new Map();
    headings = collectHeadings();
    focusStops = collectFocusStops();
  }

  function focusItem(kind, index) {
    const item = reported[kind === "focus" ? "focus" : "headings"][index];
    pulser.focus(item?.scrollTarget ?? item?.el);
  }

  const onFocusChange = () => refresher.schedule();

  function enable() {
    if (enabled) {
      ensureHost();
      collect();
      renderOverlay();
      return getStatus();
    }

    enabled = true;
    ensureHost();
    collect();
    renderOverlay();

    refresher.start();
    // A skip link often appears without a transition or a change in the DOM
    document.addEventListener("focusin", onFocusChange, { passive: true });
    document.addEventListener("focusout", onFocusChange, { passive: true });

    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    refresher.stop();
    document.removeEventListener("focusin", onFocusChange);
    document.removeEventListener("focusout", onFocusChange);
    pulser.cancel();

    headings = [];
    focusStops = [];
    missingH1 = false;
    unscannedAreas = describeUnscanned([]);
    pendingCount = 0;
    return getStatus();
  }

  function getStatus() {
    reported = { headings, focus: focusStops };
    return {
      enabled,
      showHeadings,
      showFocus,
      missingH1: enabled ? missingH1 : false,
      ...unscannedAreas,
      pending: enabled ? pendingCount : 0,
      headings: enabled
        ? headings.map(({ index, tag, level, text, warning }) => ({
            index,
            tag,
            level,
            text: text.length > 100 ? `${text.slice(0, 99)}…` : text,
            warning,
          }))
        : [],
      focusStops: enabled
        ? focusStops.map(({ index, order, tag, tabIndex, label, warning }) => ({
            index,
            order,
            tag,
            tabIndex,
            label: label.length > 80 ? `${label.slice(0, 79)}…` : label,
            warning,
          }))
        : [],
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "HF_GET_STATUS") {
      if (enabled) {
        collect();
        refresher.schedule();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "HF_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "HF_SET_OPTIONS") {
      if (typeof message.showHeadings === "boolean") showHeadings = message.showHeadings;
      if (typeof message.showFocus === "boolean") showFocus = message.showFocus;
      if (enabled) renderOverlay();
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "HF_FOCUS_ITEM") {
      if (enabled) focusItem(message.kind, message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
