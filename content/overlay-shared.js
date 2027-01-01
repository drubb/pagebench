// Helpers shared by all overlay scripts. Injected before the overlay script itself.
(() => {
  if (window.__pageBenchShared) return;

  // Text in the language of the browser. Same rules as t() and tCount() in popup/tools/shared.js.
  function t(key, substitutions, fallback) {
    try {
      return chrome.i18n.getMessage(key, substitutions) || fallback;
    } catch {
      // The extension was reloaded, but this script is still on the page
      return fallback;
    }
  }

  function tCount(key, count, one, many, substitutions = [String(count)]) {
    return count === 1 ? t(`${key}One`, substitutions, one) : t(`${key}Many`, substitutions, many);
  }

  // Parts of a pill or badge, for example "Links · 24 · 2 not checked"
  function joinParts(...parts) {
    return parts.filter(Boolean).join(" · ");
  }

  function notCheckedText(count) {
    return count > 0 ? t("pillNotChecked", [String(count)], `${count} not checked`) : "";
  }

  // The text that the browser shows on a button without a value
  const DEFAULT_BUTTON_TEXT = {
    submit: t("browserSubmit", undefined, "Submit"),
    reset: t("browserReset", undefined, "Reset"),
    button: "",
  };

  const HOST_ATTR = "data-pagebench";
  const childrenGetter = Object.getOwnPropertyDescriptor(Element.prototype, "children")?.get;

  // --- Timers ---

  // Like setTimeout(), but returns a cancel function. If JavaScript is off for the page, Chrome
  // runs no timers, not even those of extensions. Animation frames still run there, but not in a
  // hidden tab. So the first of the two wins.
  function startTimer(fn, delay) {
    const endsAt = performance.now() + delay;
    let rafId = 0;
    const cancel = () => {
      clearTimeout(timer);
      cancelAnimationFrame(rafId);
    };
    const finish = () => {
      cancel();
      fn();
    };
    const check = () => {
      if (performance.now() >= endsAt) finish();
      else rafId = requestAnimationFrame(check);
    };
    const timer = setTimeout(finish, delay);
    rafId = requestAnimationFrame(check);
    return cancel;
  }

  // --- Areas that the tools cannot look into (shadow roots and iframes) ---

  // Shadow DOM nodes and direct shadow root children have no parentElement
  function flatParent(el) {
    return el.assignedSlot || el.parentElement || el.getRootNode()?.host || null;
  }

  function isRendered(el) {
    let node = el;
    // checkVisibility() is always false for display: contents, so ask the next ancestor with a box
    while (node && window.getComputedStyle(node).display === "contents") node = flatParent(node);
    if (!node) return false;
    return node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }

  function hasReachableBox(el, width, height) {
    // 1x1 and 0x0 boxes are trackers, not content
    if (width <= 1 || height <= 1) return false;
    const rect = el.getBoundingClientRect();
    if (rect.bottom + window.scrollY <= 0) return false;
    const isRtl = window.getComputedStyle(document.documentElement).direction === "rtl";
    if (!isRtl && rect.right + window.scrollX <= 0) return false;
    return isRendered(el);
  }

  const MAX_SHADOW_NODES = 1000;
  const NON_VISUAL_TAGS = new Set(["STYLE", "SCRIPT", "TEMPLATE", "LINK", "META", "TITLE"]);

  // Widgets such as cookie banners often use a host without a size and fixed content inside it
  function hasVisibleShadowContent(host, depth = 0) {
    const rect = host.getBoundingClientRect();
    if (hasReachableBox(host, rect.width, rect.height)) return true;
    const isContents = window.getComputedStyle(host).display === "contents";
    if (!isContents && !host.checkVisibility()) return false;
    if (isContents && !isRendered(host)) return false;

    if (isContents) {
      for (const node of host.shadowRoot.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) return true;
      }
    }
    const nodes = host.shadowRoot.querySelectorAll("*");
    const max = Math.min(nodes.length, MAX_SHADOW_NODES);
    for (let i = 0; i < max; i++) {
      const node = nodes[i];
      if (NON_VISUAL_TAGS.has(node.tagName)) continue;
      if (node.shadowRoot && depth < 4) {
        if (hasVisibleShadowContent(node, depth + 1)) return true;
        continue;
      }
      const r = node.getBoundingClientRect();
      if (hasReachableBox(node, r.width, r.height)) return true;
    }
    return false;
  }

  function isUnscannedArea(el, { iframes = true } = {}) {
    if (el.hasAttribute(HOST_ATTR)) return false;
    if (el.shadowRoot) return hasVisibleShadowContent(el);
    // clientWidth/clientHeight leave out the default iframe border
    if (iframes && el.tagName === "IFRAME") {
      return hasReachableBox(el, el.clientWidth, el.clientHeight);
    }
    return false;
  }

  const findUnscanned = (options) =>
    [...document.querySelectorAll("*")].filter((el) => isUnscannedArea(el, options));

  const MAX_NAMES = 3;
  const shortenName = (name) => (name.length > 40 ? `${name.slice(0, 39)}…` : name);

  // The count for the status of an overlay, and the names as a text. Browser extensions add shadow
  // roots to every page, and only the name shows this.
  function describeUnscanned(elements) {
    const names = [...new Set(elements.map((el) => shortenName(shortSelector(el))))];
    const rest = names.length > MAX_NAMES ? ", …" : "";
    return {
      unscanned: elements.length,
      unscannedNames: names.slice(0, MAX_NAMES).join(", ") + rest,
    };
  }

  const getUnscanned = (options) => describeUnscanned(findUnscanned(options));

  // Same text as gapsText() in popup/tools/ui.js
  function gapsText({ unscanned = 0, unscannedNames = "", pending = 0 }) {
    const parts = [];
    if (unscanned > 0) {
      parts.push(
        t(
          "overlayUnscannedNote",
          [String(unscanned), unscannedNames],
          `${unscanned} shadow root(s)/iframe(s) not checked (${unscannedNames}).`
        )
      );
    }
    if (pending > 0) {
      parts.push(
        t(
          "overlayPendingNote",
          [String(pending)],
          `Not checked because still hidden: ${pending}. Scroll through the page to show and check them.`
        )
      );
    }
    return parts.join(" ");
  }

  // Text of the pill. The pill has space only for the count of the unchecked elements, so their
  // names are in the tooltip.
  function setPillText(pillText, parts, gaps, fallback = "") {
    const count = gaps.unscanned + (gaps.pending ?? 0);
    pillText.textContent = joinParts(...parts, notCheckedText(count)) || fallback;
    pillText.title = gapsText(gaps);
  }

  // --- Geometry ---

  // Bounds of an element, or of its descendants if the element itself has no size
  // (display: contents, or a wrapper with only fixed/absolute children)
  function getElementBounds(el, depth = 0) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return rect;
    if (depth > 0 && window.getComputedStyle(el).display === "none") return rect;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const child of childrenGetter?.call(el) || []) {
      const r = depth < 4 ? getElementBounds(child, depth + 1) : child.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.left < left) left = r.left;
      if (r.top < top) top = r.top;
      if (r.right > right) right = r.right;
      if (r.bottom > bottom) bottom = r.bottom;
    }
    if (!Number.isFinite(left)) {
      if (window.getComputedStyle(el).display !== "contents") return rect;
      // Only text
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // Content for screen readers only, such as a skip link before it gets focus
  function isVisuallyHidden(el, style, rect) {
    const clips = style.overflowX === "hidden" || style.overflowX === "clip";
    if (rect.width <= 2 && rect.height <= 2 && clips) return true;
    const cls = typeof el.className === "string" ? el.className : "";
    if (
      /(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text|u-visually-hidden)(?=\s|$)/i.test(cls)
    ) {
      return true;
    }
    return (
      style.clip === "rect(0px, 0px, 0px, 0px)" || Boolean(style.clipPath?.includes("inset(50%)"))
    );
  }

  // ownBox: elements without a box of their own (display: contents) do not count
  function isElementVisible(el, { ownBox = false } = {}) {
    if (!el?.isConnected) return false;
    if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    // checkVisibility() is always false for display: contents
    let boxed = el;
    while (boxed && window.getComputedStyle(boxed).display === "contents") {
      boxed = boxed.parentElement;
    }
    if (boxed && !boxed.checkVisibility({ checkVisibilityCSS: true })) return false;
    const bounds = ownBox ? el.getBoundingClientRect() : getElementBounds(el);
    return bounds.width > 0 && bounds.height > 0;
  }

  function isOnScreen(rect) {
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom >= 0 &&
      rect.right >= 0 &&
      rect.top <= window.innerHeight &&
      rect.left <= window.innerWidth
    );
  }

  // --- Visible part of an element ---

  function createsFixedContainingBlock(style) {
    return (
      (style.transform && style.transform !== "none") ||
      (style.perspective && style.perspective !== "none") ||
      (style.filter && style.filter !== "none") ||
      (style.backdropFilter && style.backdropFilter !== "none") ||
      (style.contain && /layout|paint|strict|content/.test(style.contain)) ||
      (style.willChange && /transform|perspective|filter/.test(style.willChange))
    );
  }

  // An overlay asks for the same ancestors many times while it draws. The answers are valid only
  // until the current script ends.
  const ancestorCache = new Map();

  function readAncestor(node) {
    let info = ancestorCache.get(node);
    if (info) return info;
    if (ancestorCache.size === 0) queueMicrotask(() => ancestorCache.clear());
    const style = window.getComputedStyle(node);
    const hasClipBox = style.display !== "inline" && style.display !== "contents";
    info = {
      node,
      position: style.position,
      overflowX: hasClipBox ? style.overflowX : "visible",
      overflowY: hasClipBox ? style.overflowY : "visible",
      isContainer: createsFixedContainingBlock(style),
      isTopLayer: node.matches(":modal, :popover-open"),
      box: null,
      bounds: null,
      visibleRect: null,
      isInFront: null,
    };
    ancestorCache.set(node, info);
    return info;
  }

  // Ancestors that cut off a part of the element. Follows the containing blocks: an ancestor between
  // an absolute or fixed element and its containing block does not clip it, and neither does it clip
  // the content of that element.
  function getClippingAncestors(el) {
    const root = document.documentElement;
    const found = [];
    let { position, isTopLayer } = readAncestor(el);
    for (let node = el.parentElement; node && node !== root; node = node.parentElement) {
      if (isTopLayer) break;
      const info = readAncestor(node);
      if (position === "fixed" && !info.isContainer) continue;
      if (position === "absolute" && info.position === "static" && !info.isContainer) continue;
      const clips = info.overflowX !== "visible" || info.overflowY !== "visible";
      // Without its own value on <html>, the overflow of <body> applies to the viewport
      if (clips && (node !== document.body || readAncestor(root).overflowX !== "visible")) {
        found.push(info);
      }
      ({ position, isTopLayer } = info);
    }
    return found;
  }

  // The part of an element that its ancestors do not cut off, such as a slide of a carousel.
  // Returns null if nothing is left.
  function getVisibleRect(el, rect = getElementBounds(el)) {
    const own = el.getBoundingClientRect();
    // These bounds come from descendants, which can have other containing blocks
    if (own.width <= 0 || own.height <= 0) return rect;
    let { left, top, right, bottom } = rect;
    for (const info of getClippingAncestors(el)) {
      info.box ??= info.node.getBoundingClientRect();
      const { box } = info;
      if (info.overflowX !== "visible") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (info.overflowY !== "visible") {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right - left < 1 || bottom - top < 1) return null;
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  // Fixed and sticky elements. The list stays valid until the next scan of the page.
  let layers = null;
  let layersReadAt = 0;
  // Overlays that follow the pointer do not scan the page again, so the list expires for them
  const LAYERS_TTL_MS = 1000;
  let refresherCount = 0;

  function getLayers() {
    const now = performance.now();
    if (refresherCount === 0 && now - layersReadAt > LAYERS_TTL_MS) layers = null;
    if (!layers) layersReadAt = now;
    layers ??= [...document.querySelectorAll("*")]
      .filter((el) => {
        if (el.hasAttribute(HOST_ATTR)) return false;
        const { position } = window.getComputedStyle(el);
        return position === "fixed" || position === "sticky";
      })
      .map((el) => ({ el, covers: findSolidParts(el) }));
    return layers;
  }

  // The layer itself if it has a solid background, or the outermost parts of it that have one, such
  // as the dialog on a transparent backdrop
  function findSolidParts(layer) {
    if (hidesText(window.getComputedStyle(layer))) return [layer];
    return [...layer.children].flatMap(findSolidParts);
  }

  const isInLayer = (el) => getLayers().some((layer) => layer.el.contains(el));

  // Computed colors contain an alpha value only if they are not opaque
  const isOpaqueColor = (color) => !color.startsWith("rgba(") && !color.includes("/");
  // Page headers are often slightly transparent, or blur what is behind them. Nobody can read the
  // content behind such a header.
  function hidesText({ backgroundColor, backdropFilter }) {
    if (isOpaqueColor(backgroundColor)) return true;
    const alpha = Number.parseFloat(/([\d.]+)\)$/.exec(backgroundColor)?.[1]);
    return alpha >= (backdropFilter?.includes("blur") ? 0.5 : 0.85);
  }

  // A fixed or sticky layer with a solid background, such as a dialog or a page header. Other
  // elements do not count: custom checkboxes often cover the real one.
  function isCoveringLayer(node, el) {
    if (!hidesText(window.getComputedStyle(node))) return false;
    let isLayer = false;
    for (let part = node; part && !part.contains(el); part = flatParent(part)) {
      const { opacity, position } = window.getComputedStyle(part);
      if (Number.parseFloat(opacity) < 1) return false;
      if (position === "fixed" || position === "sticky") isLayer = true;
    }
    return isLayer;
  }

  function findCover(el, x, y) {
    // Most elements are on top, and this check is much faster than the full list
    const top = document.elementFromPoint(x, y);
    if (!top || el.contains(top) || top.contains(el)) return null;
    for (const node of document.elementsFromPoint(x, y)) {
      if (node.hasAttribute(HOST_ATTR)) continue;
      if (el.contains(node) || node.contains(el)) return null;
      if (isCoveringLayer(node, el)) return node;
    }
    return null;
  }

  const isCoveredAt = (el, x, y) => Boolean(findCover(el, x, y));

  // True if nothing behind the element is visible through its background color
  function hidesContentBehind(el) {
    const style = window.getComputedStyle(el);
    if (!isOpaqueColor(style.backgroundColor)) return false;
    if (!/^(?:border|padding)-box$/.test(splitTopLevel(style.backgroundClip).at(-1).trim())) {
      return false;
    }
    for (let node = el; node; node = node.parentElement) {
      const { opacity, mixBlendMode, maskImage } = window.getComputedStyle(node);
      if (Number(opacity) < 1 || mixBlendMode !== "normal" || maskImage !== "none") return false;
    }
    return true;
  }

  // True if an element in the list of createHover() is not visible at the pointer, because an
  // element with a solid background covers it
  function isHiddenAtPointer(el, stack) {
    for (const node of stack) {
      if (el.contains(node)) return false;
      if (hidesContentBehind(node)) return true;
    }
    return false;
  }
  function intersect(a, b) {
    const left = Math.max(a.left, b.left);
    const top = Math.max(a.top, b.top);
    const right = Math.min(a.right, b.right);
    const bottom = Math.min(a.bottom, b.bottom);
    return right > left && bottom > top ? { left, top, right, bottom } : null;
  }

  // The parts of an area that remain next to the covers, as rectangles that do not overlap
  function subtractCovers(area, covers) {
    let parts = [area];
    for (const cover of covers) {
      parts = parts.flatMap((part) => {
        const cut = intersect(part, cover);
        if (!cut) return [part];
        return [
          { ...part, bottom: cut.top },
          { ...part, top: cut.bottom },
          { left: part.left, right: cut.left, top: cut.top, bottom: cut.bottom },
          { left: cut.right, right: part.right, top: cut.top, bottom: cut.bottom },
        ].filter(({ left, top, right, bottom }) => right > left && bottom > top);
      });
    }
    return parts;
  }

  // True if the cover is in front of an element at this point. Without an element: in front of
  // everything there, which is enough for the empty space next to an element.
  function isInFront(cover, el, { left, top, right, bottom }) {
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    // This check is much faster than the full list
    const first = document.elementFromPoint(x, y);
    if (!first) return false;
    if (cover.contains(first)) return isCoveringLayer(cover, el);
    if (!el || el.contains(first) || first.contains(el)) return false;
    for (const node of document.elementsFromPoint(x, y)) {
      if (el.contains(node) || node.contains(el)) return false;
      if (cover.contains(node)) return isCoveringLayer(cover, el);
    }
    return false;
  }

  // Space around an element in which its label can be
  const LABEL_SPACE = 26;

  // Rectangles of the layers in front of an element, such as a sticky header, and in front of the
  // space for its label. The hit test is slow on large pages, so there is only one for each element
  // near a layer. For a line between two elements, a layer with the other element is no cover.
  function getCovers(el, rect, other = null) {
    const screen = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const withLabel = {
      left: rect.left - 2,
      top: rect.top - LABEL_SPACE,
      right: rect.right + 2,
      bottom: rect.bottom + LABEL_SPACE,
    };
    const area = intersect(withLabel, screen);
    if (!area) return [];
    const found = [];
    for (const layer of getLayers()) {
      if (layer.covers.length === 0 || layer.el.contains(el) || el.contains(layer.el)) continue;
      if (other && layer.el.contains(other)) continue;
      for (const cover of layer.covers) {
        const info = readAncestor(cover);
        info.bounds ??= getElementBounds(cover);
        if (!intersect(area, info.bounds)) continue;
        info.visibleRect ??= getVisibleRect(cover, info.bounds) ?? EMPTY_RECT;
        const near = intersect(area, info.visibleRect);
        if (!near) continue;
        const overlap = intersect(near, rect);
        if (overlap ? isInFront(cover, el, overlap) : isLayerInFront(info, screen)) {
          found.push(info.visibleRect);
        }
      }
    }
    return found;
  }

  const EMPTY_RECT = { left: 0, top: 0, right: 0, bottom: 0 };

  function isLayerInFront(info, screen) {
    info.isInFront ??= isInFront(info.node, null, intersect(info.visibleRect, screen));
    return info.isInFront;
  }

  // Adds what placeBox() and placeLabel() need to keep a box and its label behind the covers:
  // covers, visible (the largest part that is not covered, or null), and minTop (the lower edge of
  // the header above this part)
  function addCoverage(el, rect) {
    const { left, top, right, bottom, width, height } = rect;
    const box = { left, top, right, bottom, width, height };
    const covers = getCovers(el, box);
    if (!covers.some((cover) => intersect(cover, box))) {
      const above = covers.filter((cover) => cover.bottom <= top);
      const minTop = Math.max(0, ...above.map((cover) => cover.bottom));
      return { ...box, covers, visible: box, minTop };
    }
    const screen = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const onScreen = intersect(box, screen);
    const getArea = (part) => (part.right - part.left) * (part.bottom - part.top);
    // A line of a few pixels is not enough for a box
    const visible =
      (onScreen ? subtractCovers(onScreen, covers) : [])
        .filter((part) => part.right - part.left >= 4 && part.bottom - part.top >= 4)
        .sort((a, b) => getArea(b) - getArea(a))[0] ?? null;
    const above = visible
      ? covers.filter(
          (cover) =>
            cover.bottom <= visible.top + 1 &&
            cover.left < visible.right &&
            cover.right > visible.left
        )
      : [];
    return { ...box, covers, visible, minTop: Math.max(0, ...above.map((c) => c.bottom)) };
  }

  // Cuts the covered parts out of an element of the overlay. left and top are its position.
  function clipCovered(el, left, top, covers) {
    if (!covers?.length) {
      el.style.clipPath = "";
      return;
    }
    // Only the part in the window counts. A much larger path makes each frame slow.
    const view = {
      left: 0,
      top: 0,
      right: document.documentElement.clientWidth || window.innerWidth,
      bottom: window.innerHeight,
    };
    const path = subtractCovers(view, covers)
      .map((part) => {
        const x = [part.left - left, part.right - left].map((n) => n.toFixed(1));
        const y = [part.top - top, part.bottom - top].map((n) => n.toFixed(1));
        return `M${x[0]} ${y[0]}H${x[1]}V${y[1]}H${x[0]}Z`;
      })
      .join("");
    el.style.clipPath = `path("${path}")`;
    // In an SVG, the path starts at the corner of the SVG and not of the shape
    if (el instanceof SVGElement) el.style.clipPath += " view-box";
  }

  // Where to draw the box of an element, or null if the box would only float over other content
  function getOutlineRect(el, bounds = getElementBounds(el)) {
    if (!isOnScreen(bounds)) return null;
    const rect = getVisibleRect(el, bounds);
    if (!rect || !isOnScreen(rect)) return null;
    const covered = addCoverage(el, rect);
    return covered.visible ? covered : null;
  }

  // --- Names ---

  function collapseWhitespace(str) {
    return (str || "").replace(/\s+/g, " ").trim();
  }

  // Text of the elements in an ID list, such as the value of aria-labelledby
  function getReferencedText(ids) {
    return (ids || "")
      .split(/\s+/)
      .map((id) => collapseWhitespace(id && document.getElementById(id)?.textContent))
      .filter(Boolean)
      .join(" ");
  }

  // Text that an image adds to the name of the link, button or heading around it
  function getImageName(img) {
    return (
      getReferencedText(img.getAttribute("aria-labelledby")) ||
      collapseWhitespace(img.getAttribute("aria-label")) ||
      collapseWhitespace(img.getAttribute("alt")) ||
      collapseWhitespace(img.getAttribute("title"))
    );
  }

  const PLACEHOLDER_TYPES = new Set(
    "text search url tel email password number textarea".split(" ")
  );

  // Chrome uses the placeholder as the name of a text field if there is no better one. An empty
  // <label> also counts as a better one.
  function getPlaceholderName(el) {
    if (!PLACEHOLDER_TYPES.has(el.type) || el.labels?.length > 0) return "";
    return (
      collapseWhitespace(el.getAttribute("placeholder")) ||
      collapseWhitespace(el.getAttribute("aria-placeholder"))
    );
  }

  function isTextHidden(el) {
    if (el.getAttribute("aria-hidden") === "true" || el.hasAttribute("hidden")) return true;
    const style = window.getComputedStyle(el);
    return style.display === "none" || style.visibility === "hidden";
  }

  function getSvgName(svg) {
    return (
      getReferencedText(svg.getAttribute("aria-labelledby")) ||
      collapseWhitespace(svg.getAttribute("aria-label")) ||
      collapseWhitespace(svg.querySelector("title")?.textContent) ||
      Array.from(svg.querySelectorAll("text"))
        .filter((node) => !isTextHidden(node))
        .map((node) => collapseWhitespace(node.textContent))
        .filter(Boolean)
        .join(" ")
    );
  }

  const NO_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE"]);
  const FIELD_TAGS = new Set(["INPUT", "SELECT", "TEXTAREA"]);
  // Chrome uses the title of these elements if they have no other text. It ignores the title of
  // a plain <span> or <i>.
  const TITLE_NAMES =
    "a[href], button, abbr, [tabindex], [role]:not([role='none'], [role='presentation'])";

  // Text that names an element, close to the rules of Chrome. With a skipped element (the control
  // of a label, or the icon of a button), the content of form fields does not count either.
  function getVisibleText(root, skipped = null) {
    let out = "";
    const walk = (node) => {
      if (node === skipped) return;
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.textContent;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || isTextHidden(node)) return;
      const tag = node.tagName.toUpperCase();
      if (NO_TEXT_TAGS.has(tag) || (skipped && FIELD_TAGS.has(tag))) return;
      if (tag === "BR") {
        out += " ";
        return;
      }
      const name =
        tag === "IMG"
          ? getImageName(node)
          : tag === "SVG"
            ? getSvgName(node)
            : collapseWhitespace(node.getAttribute("aria-label"));
      if (name || tag === "IMG" || tag === "SVG") {
        out += ` ${name} `;
        return;
      }
      const { display } = window.getComputedStyle(node);
      const isBlock = !display.startsWith("inline") && display !== "contents";
      if (isBlock) out += " ";
      const start = out.length;
      for (const child of node.childNodes) walk(child);
      if (
        node !== root &&
        !out.slice(start).trim() &&
        Element.prototype.matches.call(node, TITLE_NAMES)
      ) {
        out += ` ${collapseWhitespace(node.getAttribute("title"))} `;
      }
      if (isBlock) out += " ";
    };
    walk(root);
    return collapseWhitespace(out);
  }

  const toWords = (text) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

  // The text that people see on an element, without names of images and labels
  function getPaintedText(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let text = "";
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (!parent.checkVisibility({ visibilityProperty: true })) continue;
      if (parent.closest('[aria-hidden="true"], svg, script, style')) continue;
      const style = window.getComputedStyle(parent);
      if (isVisuallyHidden(parent, style, parent.getBoundingClientRect())) continue;
      text += ` ${walker.currentNode.textContent}`;
    }
    return text;
  }

  // People who use their voice say the visible text, so an aria-label must contain it (WCAG 2.5.3)
  function labelHidesText(el, label) {
    const visible = getPaintedText(el);
    // Single letters and symbols are often icons
    if (!/\p{L}{2}/u.test(visible)) return false;
    // Without spaces, because markup inside a word splits its text
    const join = (text) => toWords(text).join("");
    const name = join(label);
    if (name.includes(join(visible))) return false;
    // A card can have its visible heading as the name, and the rest is then only a description
    const isHeading = (part) =>
      join(part.textContent) === name && join(getPaintedText(part)) === name;
    return !name || !Array.from(el.querySelectorAll("*")).some(isHeading);
  }

  // Not el.id: <input name="id"> shadows it on forms
  function shortSelector(el) {
    let selector = el.tagName.toLowerCase();
    const id = el.getAttribute("id");
    if (id) selector += `#${id}`;
    const classes =
      typeof el.className === "string"
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2)
        : [];
    if (classes.length > 0) selector += `.${classes.join(".")}`;
    return selector;
  }

  // --- Transparent groups ---

  const INTERACTIVE = "a[href], input:not([type='hidden']), select, textarea, button";

  function hasOtherContent(group, el) {
    const isOther = (node) => !el.contains(node);
    if ([...group.querySelectorAll(INTERACTIVE)].some(isOther)) return true;
    if ([...group.querySelectorAll("img")].some((img) => isOther(img) && getImageName(img))) {
      return true;
    }
    const walker = document.createTreeWalker(group, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode;
      if (!text.data.trim() || !isOther(text)) continue;
      const parent = text.parentElement;
      if (parent.closest("option, script, style, [aria-hidden='true']")) continue;
      if (parent.checkVisibility({ checkVisibilityCSS: true })) return true;
    }
    return false;
  }

  // True if nothing of the element is painted, because it or a parent has an opacity of 0
  function isTransparent(el) {
    // checkVisibility() is always false for display: contents
    const boxed = window.getComputedStyle(el).display === "contents" ? flatParent(el) : el;
    return Boolean(boxed) && !boxed.checkVisibility({ checkOpacity: true });
  }

  // Closed dialogs and menus are often only transparent. An element that is transparent itself, or
  // alone in a transparent wrapper, does not count: custom checkboxes, file inputs and links that
  // cover a card work this way.
  function isInTransparentGroup(el, isRelevant = () => true) {
    if (el.checkVisibility({ checkOpacity: true })) return false;
    for (let node = flatParent(el); node; node = flatParent(node)) {
      if (Number.parseFloat(window.getComputedStyle(node).opacity) !== 0) continue;
      if (isRelevant(node) && hasOtherContent(node, el)) return true;
    }
    return false;
  }

  // --- Content that the page hides for now ---

  // Closed dialogs and menus float above the page. A section that a script shows during a scroll
  // already takes up its space.
  function hasOwnPlace(el) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    for (let node = el; node; node = flatParent(node)) {
      const { position } = window.getComputedStyle(node);
      if (position === "absolute" || position === "fixed") return false;
    }
    return true;
  }

  // The same as isInTransparentGroup(), but without the sections that appear during a scroll
  function isInClosedLayer(el) {
    return isInTransparentGroup(el, (group) => !hasOwnPlace(group));
  }

  // True if the element is invisible, but in a part of the page that already takes up its space.
  // opacity: also count transparent elements, for tools that need the painted result.
  function isRevealedLater(el, { opacity = false } = {}) {
    if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`) || !el.checkVisibility()) return false;
    const { width, height } = el.getBoundingClientRect();
    if (width <= 0 || height <= 0) return false;
    const isHidden = (node) => window.getComputedStyle(node).visibility === "hidden";
    if (isHidden(el)) {
      let root = el;
      for (let up = flatParent(root); up && isHidden(up); up = flatParent(up)) root = up;
      return hasOwnPlace(root);
    }
    if (!opacity) return false;
    for (let node = el; node; node = flatParent(node)) {
      if (Number.parseFloat(window.getComputedStyle(node).opacity) === 0) return hasOwnPlace(node);
    }
    return false;
  }

  // Elements that the page added, without the overlays and without elements that are gone again
  function getAddedElements(records) {
    const added = new Set();
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (!(node instanceof Element) || !node.isConnected) continue;
        if (!Element.prototype.closest.call(node, `[${HOST_ATTR}]`)) added.add(node);
      }
    }
    return [...added];
  }

  // The elements themselves and everything in them that matches the selector
  function selectWithin(roots, selector) {
    const found = new Set();
    for (const root of roots) {
      if (Element.prototype.matches.call(root, selector)) found.add(root);
      for (const el of Element.prototype.querySelectorAll.call(root, selector)) found.add(el);
    }
    return [...found];
  }

  // --- Keep an overlay in step with the page ---

  const MIN_SCAN_PAUSE_MS = 250;
  // The pause after a scan grows with the cost of the scan, so that large pages stay usable
  const SCAN_PAUSE_FACTOR = 5;
  // During that pause, the overlay follows the page only if a repaint is cheap
  const CHEAP_RENDER_MS = 8;

  function isOwnNode(node) {
    return node instanceof Element && node.hasAttribute(HOST_ATTR);
  }

  function isPageChange(record) {
    if (isOwnNode(record.target)) return false;
    if (record.type !== "childList") return true;
    return ![...record.addedNodes, ...record.removedNodes].every(isOwnNode);
  }

  // collect() scans the page, render() draws the last result
  function createRefresher({ isEnabled, collect, render }) {
    let rafId = 0;
    let cancelTimer = null;
    let isStale = false;
    let nextScanAt = 0;
    let renderCost = 0;
    let mutationObserver = null;
    let resizeObserver = null;

    function run() {
      rafId = 0;
      if (!isEnabled()) return;
      const startedAt = performance.now();
      const shouldScan = isStale && startedAt >= nextScanAt;
      if (shouldScan) {
        isStale = false;
        layers = null;
        collect();
      }
      const renderedAt = performance.now();
      render();
      const endedAt = performance.now();
      renderCost = endedAt - renderedAt;
      if (shouldScan) {
        const pause = (endedAt - startedAt) * SCAN_PAUSE_FACTOR;
        nextScanAt = endedAt + Math.max(MIN_SCAN_PAUSE_MS, pause);
      }
    }

    function schedule(rescan = false) {
      if (!isEnabled()) return;
      if (rescan) {
        isStale = true;
        const wait = nextScanAt - performance.now();
        if (wait > 0) {
          if (!cancelTimer) {
            cancelTimer = startTimer(() => {
              cancelTimer = null;
              if (isStale) schedule(true);
            }, wait);
          }
          if (renderCost > CHEAP_RENDER_MS) return;
        }
      }
      if (!rafId) rafId = requestAnimationFrame(run);
    }

    const onMove = () => schedule(false);
    const onLayoutChange = () => schedule(true);
    // Events that can move elements without a change in the DOM
    const LAYOUT_EVENTS = ["load", "transitionend", "animationend"];
    let isRunning = false;

    function stop() {
      if (isRunning) refresherCount--;
      isRunning = false;
      cancelAnimationFrame(rafId);
      cancelTimer?.();
      rafId = 0;
      cancelTimer = null;
      isStale = false;
      layers = null;
      nextScanAt = 0;
      renderCost = 0;
      mutationObserver?.disconnect();
      resizeObserver?.disconnect();
      mutationObserver = null;
      resizeObserver = null;
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onLayoutChange);
      for (const type of LAYOUT_EVENTS) window.removeEventListener(type, onLayoutChange, true);
    }

    function start() {
      stop();
      isRunning = true;
      refresherCount++;
      window.addEventListener("scroll", onMove, { passive: true, capture: true });
      window.addEventListener("resize", onLayoutChange, { passive: true });
      for (const type of LAYOUT_EVENTS) {
        window.addEventListener(type, onLayoutChange, { passive: true, capture: true });
      }
      mutationObserver = new MutationObserver((records) => {
        if (records.some(isPageChange)) schedule(true);
      });
      mutationObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
      // The first call only reports the current size
      let isFirstCall = true;
      resizeObserver = new ResizeObserver(() => {
        if (!isFirstCall) schedule(true);
        isFirstCall = false;
      });
      resizeObserver.observe(document.documentElement);
      if (document.body) resizeObserver.observe(document.body);
    }

    return { start, stop, schedule };
  }

  // --- Scroll to an element, then highlight it ---

  // Scrolls to an element and calls back when its position is stable. Returns a cancel function.
  function scrollToElement(el, onSettled) {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({
      behavior: reducedMotion ? "instant" : "smooth",
      block: "center",
      inline: "nearest",
    });

    // "scrollend" is not enough: with nested scroll containers, the inner one ends while the
    // outer one is still moving.
    const startedAt = performance.now();
    let last = el.getBoundingClientRect();
    let stableTicks = 0;
    let cancelTimer = null;
    const check = () => {
      const cur = el.getBoundingClientRect();
      const moved = Math.abs(cur.top - last.top) >= 0.5 || Math.abs(cur.left - last.left) >= 0.5;
      stableTicks = moved ? 0 : stableTicks + 1;
      last = cur;
      if (stableTicks >= 3 || performance.now() - startedAt >= 3000) onSettled();
      else cancelTimer = startTimer(check, 60);
    };
    cancelTimer = startTimer(check, 60);
    return () => cancelTimer();
  }

  function createPulser({ getLayer, isEnabled, getRect, pad = 3 }) {
    let cancelScroll = null;
    let cancelClear = null;

    function cancel() {
      cancelScroll?.();
      cancelScroll = null;
      cancelClear?.();
    }

    function draw(el) {
      const layer = getLayer();
      if (!isEnabled() || !layer || !el.isConnected) return;
      const rect = getRect ? getRect(el) : el.getBoundingClientRect();
      const pulse = makeEl("div", "pulse");
      placeBox(pulse, rect, pad);
      pulse.style.left = `${Math.max(0, rect.left - pad)}px`;
      pulse.style.top = `${Math.max(0, rect.top - pad)}px`;
      layer.replaceChildren(pulse);
      cancelClear = startTimer(() => getLayer()?.replaceChildren(), 1500);
    }

    function focus(el) {
      if (!el?.isConnected) return;
      cancel();
      getLayer()?.replaceChildren();
      cancelScroll = scrollToElement(el, () => draw(el));
    }

    return { focus, cancel };
  }

  // --- Two-tone edge: keeps boxes and lines visible on every background ---

  // A white line next to the color, and a dark line outside. One of them always has a contrast of
  // at least 3:1. The dark line needs an opacity of 60%: with 55%, some medium colors fail.
  const EDGE_DARK = "rgba(13, 17, 23, 0.6)";
  // box-shadow values for boxes with a solid border, and for labels and numbers
  const EDGE = `inset 0 0 0 1px #ffffff, 0 0 0 1px ${EDGE_DARK}`;
  const LABEL_EDGE = `0 0 0 1px #ffffff, 0 0 0 2px ${EDGE_DARK}`;

  // For boxes with a dashed or dotted border: the gaps are white, because the border is white and
  // the colored outline is exactly above it
  function dashedEdge(color, style = "dashed") {
    return `
        border: 2px solid #ffffff;
        outline: 2px ${style} ${color};
        outline-offset: -2px;
        box-shadow: 0 0 0 1px ${EDGE_DARK};`;
  }

  // An SVG line with the same edge. The arrowhead is a part of it, because the edge would not go
  // around a marker.
  function makeEdgedLine([x1, y1], [x2, y2], { color, dash = "", arrow = false }) {
    const WIDTH = 2;
    const SVG_NS = "http://www.w3.org/2000/svg";
    const group = document.createElementNS(SVG_NS, "g");
    const length = Math.hypot(x2 - x1, y2 - y1);
    const ux = length ? (x2 - x1) / length : 0;
    const uy = length ? (y2 - y1) / length : 0;
    const point = (along, across) =>
      `${(x1 + ux * along - uy * across).toFixed(1)} ${(y1 + uy * along + ux * across).toFixed(1)}`;
    // The stroke makes the head 1px larger on each side
    const tip = length - WIDTH / 2;
    const base = arrow ? Math.max(0, tip - 8) : length;
    const line = `M${point(0, 0)}L${point(base, 0)}`;
    const head = arrow ? `M${point(tip, 0)}L${point(base, 4)}L${point(base, -4)}Z` : "";

    const addPath = (d, stroke, width, attributes = {}) => {
      const path = document.createElementNS(SVG_NS, "path");
      const all = { d, stroke, fill: "none", "stroke-width": width, "stroke-linejoin": "round" };
      for (const [name, value] of Object.entries({ ...all, ...attributes })) {
        path.setAttribute(name, value);
      }
      group.appendChild(path);
    };
    addPath(line + head, EDGE_DARK, WIDTH + 4);
    addPath(line + head, "#ffffff", WIDTH + 2);
    addPath(line, color, WIDTH, dash ? { "stroke-dasharray": dash } : {});
    if (head) addPath(head, color, WIDTH, { fill: color });
    return group;
  }

  // Highlight for audits, which have no overlay of their own on the page
  function flashElement(el, color) {
    if (!el?.isConnected) return;
    scrollToElement(el, () => {
      const rect = el.getBoundingClientRect();
      const box = document.createElement("div");
      box.setAttribute(HOST_ATTR, "highlight");
      box.style.cssText = `
        position: fixed;
        left: ${Math.max(0, rect.left - 3)}px;
        top: ${Math.max(0, rect.top - 3)}px;
        width: ${Math.max(12, rect.width + 6)}px;
        height: ${Math.max(12, rect.height + 6)}px;
        border: 3px solid ${color};
        border-radius: 5px;
        box-shadow: ${EDGE}, 0 0 0 5px color-mix(in srgb, ${color} 35%, transparent);
        pointer-events: none;
        z-index: 2147483647;
        transition: opacity 0.35s ease;
      `;
      document.documentElement.appendChild(box);
      startTimer(() => {
        box.style.opacity = "0";
        startTimer(() => box.remove(), 400);
      }, 1100);
    });
  }

  // --- Top layer: keep the overlay above modal dialogs, and keep its buttons usable ---

  const PROXIED_EVENTS = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];

  // getRoot is needed for hosts with a closed shadow root
  function createTopLayer(getHost, getRoot = () => getHost()?.shadowRoot) {
    let observer = null;
    let modals = [];

    function promote() {
      const host = getHost();
      if (!host?.isConnected || typeof host.showPopover !== "function") return;
      try {
        if (host.matches(":popover-open")) host.hidePopover();
        host.showPopover();
      } catch {
        // Fallback to z-index
      }
    }

    // The modal dialog that was opened last
    function activeModal() {
      modals = modals.filter((d) => d.isConnected && d.matches(":modal"));
      return modals.at(-1) ?? null;
    }

    function onDialogChange(records) {
      let opened = false;
      for (const { target } of records) {
        if (target.tagName !== "DIALOG") continue;
        modals = modals.filter((d) => d !== target);
        if (target.matches(":modal")) {
          modals.push(target);
          opened = true;
        }
      }
      if (opened) promote();
    }

    // An open modal dialog makes the overlay inert. Clicks on an overlay button then arrive
    // at the dialog, so they are passed on by position.
    function onPointerEvent(e) {
      if (!e.isTrusted || !activeModal()) return;
      const host = getHost();
      const root = getRoot();
      if (!host || !root || e.composedPath().includes(host)) return;
      const button = Array.from(root.querySelectorAll("button")).find((b) => {
        const r = b.getBoundingClientRect();
        return (
          r.width > 0 &&
          e.clientX >= r.left &&
          e.clientX <= r.right &&
          e.clientY >= r.top &&
          e.clientY <= r.bottom &&
          b.checkVisibility({ checkVisibilityCSS: true })
        );
      });
      if (!button) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "click") button.click();
    }

    function detach() {
      observer?.disconnect();
      observer = null;
      modals = [];
      document.removeEventListener("fullscreenchange", promote);
      for (const type of PROXIED_EVENTS) window.removeEventListener(type, onPointerEvent, true);
    }

    function attach() {
      detach();
      modals = Array.from(document.querySelectorAll("dialog:modal"));
      observer = new MutationObserver(onDialogChange);
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["open"] });
      document.addEventListener("fullscreenchange", promote);
      for (const type of PROXIED_EVENTS) window.addEventListener(type, onPointerEvent, true);
      promote();
    }

    return { attach, detach, activeModal };
  }

  // --- Messages to the service worker ---

  async function sendToWorker(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      // The extension was reloaded or updated, so this script has lost its connection
      return undefined;
    }
  }

  // The back/forward cache can bring back a tool that was switched off in the meantime
  function createRestoreCheck({ tool, isOn, turnOff }) {
    return async (e) => {
      if (!e.persisted || !isOn()) return;
      const state = await sendToWorker({ type: "GET_TOOL_STATE", tool });
      if (state?.enabled === false && isOn()) turnOff();
    };
  }

  // --- Building blocks of the overlay UI ---

  function makeEl(tag, className = "", text = "") {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function makeButton(className, text, label, onClick, title = label) {
    const button = makeEl("button", className, text);
    button.type = "button";
    button.title = title;
    button.setAttribute("aria-label", label);
    button.addEventListener("click", onClick);
    return button;
  }

  function makePill(text, variant = "") {
    return makeEl("span", variant ? `pill ${variant}` : "pill", text);
  }

  // Adds a row to the .grid of a card. The value is a string or a node.
  function addRow(grid, key, value) {
    const cell = makeEl("span", "v");
    cell.append(value);
    grid.append(makeEl("span", "k", key), cell);
  }

  function placeBox(el, rect, pad = 0) {
    el.style.left = `${rect.left - pad}px`;
    el.style.top = `${rect.top - pad}px`;
    el.style.width = `${rect.width + pad * 2}px`;
    el.style.height = `${rect.height + pad * 2}px`;
    // The edge is outside the box
    const edge = pad + 4;
    const withEdge = {
      left: rect.left - edge,
      top: rect.top - edge,
      right: rect.left + rect.width + edge,
      bottom: rect.top + rect.height + edge,
    };
    const touching = rect.covers?.filter((cover) => intersect(cover, withEdge));
    clipCovered(el, rect.left - pad, rect.top - pad, touching);
  }

  // Puts a label at a position next to the box of an element
  function placeLabel(label, left, top, rect) {
    label.style.left = `${left}px`;
    label.style.top = `${top}px`;
    clipCovered(label, left, top, rect.covers);
  }

  // Puts a visible card next to the pointer and keeps it inside the viewport
  function placeCard(card, x, y) {
    const offset = 16;
    const margin = 8;
    const fit = (pointer, size, available) => {
      let start = pointer + offset;
      if (start + size > available - margin) start = pointer - size - offset;
      return Math.max(margin, Math.min(start, available - size - margin));
    };
    // Without the scrollbars
    const { clientWidth, clientHeight } = document.scrollingElement ?? {};
    card.style.left = `${fit(x, card.offsetWidth, clientWidth || window.innerWidth)}px`;
    card.style.top = `${fit(y, card.offsetHeight, clientHeight || window.innerHeight)}px`;
  }

  const FONT_SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  function shellStyles({ accent, pulse }) {
    return `
      :host {
        all: initial !important;
        position: fixed !important;
        inset: 0 !important;
        width: 0 !important;
        height: 0 !important;
        overflow: visible !important;
        margin: 0 !important;
        padding: 0 !important;
        border: 0 !important;
        background: transparent !important;
        pointer-events: none !important;
        font-family: ${FONT_SANS} !important;
        direction: ltr !important;
      }
      :host::backdrop {
        display: none !important;
        background: transparent !important;
      }
      .layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 2147483645;
        font-size: 13px;
        line-height: 1.3;
      }
      .pulse {
        position: fixed;
        box-sizing: border-box;
        border: 3px solid ${pulse};
        border-radius: 5px;
        box-shadow: ${EDGE}, 0 0 0 5px color-mix(in srgb, ${pulse} 38%, transparent);
        pointer-events: none;
        animation: pb-pulse 0.7s ease-in-out 2;
      }
      @keyframes pb-pulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.3; }
      }
      @media (prefers-reduced-motion: reduce) {
        .pulse { animation: none; }
      }
      .hud {
        position: fixed;
        right: 12px;
        bottom: 12px;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        padding: 7px 9px 7px 13px;
        border-radius: 999px;
        background: rgba(20, 24, 30, 0.92);
        color: #f0f4f8;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
        font-size: 13.5px;
        font-weight: 500;
        pointer-events: auto;
        z-index: 2147483647;
      }
      /* Screenshots of a full page show the pill only once, see preview/full-page.js */
      :host([data-pagebench-shot]) .hud {
        visibility: hidden;
      }
      .hud-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: ${accent};
        flex-shrink: 0;
      }
      .hud-close {
        appearance: none;
        border: none;
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        line-height: 1;
        padding: 0;
      }
      .hud-close:hover {
        background: rgba(255, 255, 255, 0.24);
      }
      .hud-close:focus-visible {
        outline: 2px solid #58a6ff;
        outline-offset: 2px;
      }
    `;
  }

  // Card with details about the element under the pointer
  function cardStyles({
    width,
    keyWidth,
    pill = {
      background: "rgba(255, 255, 255, 0.12)",
      color: "#c9d1d9",
      border: "rgba(255, 255, 255, 0.16)",
    },
  }) {
    return `
      .card {
        position: fixed;
        box-sizing: border-box;
        width: ${width + 28}px;
        /* Not 100vw, which also counts the scrollbar of the page */
        max-width: calc(100% - 16px);
        font-size: 13px;
        line-height: 1.3;
        background: rgba(18, 22, 28, 0.96);
        color: #e6edf3;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 8px;
        padding: 12px 13px;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        z-index: 2147483647;
        backdrop-filter: blur(8px);
      }
      .card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding-bottom: 7px;
        margin-bottom: 7px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      }
      .grid {
        display: grid;
        grid-template-columns: ${keyWidth}px minmax(0, 1fr);
        gap: 4px 10px;
        align-items: baseline;
      }
      .k {
        color: #8b949e;
        font-weight: 500;
        white-space: nowrap;
      }
      .v {
        color: #e6edf3;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12.5px;
        word-break: break-word;
      }
      .v-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
      }
      .v-note {
        color: #8b949e;
        font-size: 11.5px;
      }
      .pill {
        display: inline-block;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 700;
        flex-shrink: 0;
        background: ${pill.background};
        color: ${pill.color};
        border: 1px solid ${pill.border};
      }
      .pill-ok {
        background: rgba(46, 160, 67, 0.24);
        color: #56d364;
        border-color: rgba(86, 211, 100, 0.38);
      }
      .pill-warn {
        background: rgba(210, 153, 34, 0.24);
        color: #e3b341;
        border-color: rgba(227, 179, 65, 0.38);
      }
      .pill-err {
        background: rgba(248, 81, 73, 0.24);
        color: #ff7b72;
        border-color: rgba(255, 123, 114, 0.4);
      }
    `;
  }

  // Esc closes these layers of the page, or leaves the full screen
  const ESC_LAYERS =
    "dialog:modal, :is([popover=''], [popover='auto'], [popover='hint']):popover-open";

  // Esc closes the overlay, but the page comes first: it gets the event as usual, and the overlay
  // stays open if the page uses the key itself.
  function createEscapeKey(onEscape) {
    let isForPage = false;

    // Before the scripts of the page, because they can close such a layer during the event
    function onCapture(e) {
      if (e.key !== "Escape") return;
      isForPage = Boolean(document.fullscreenElement || document.querySelector(ESC_LAYERS));
    }

    // After the scripts of the page. The event does not arrive here if they stop it.
    function onBubble(e) {
      if (e.key !== "Escape" || !e.isTrusted || e.repeat) return;
      if (isForPage || e.defaultPrevented || isEditableTarget(e)) return;
      onEscape();
    }

    return {
      attach() {
        window.addEventListener("keydown", onCapture, true);
        window.addEventListener("keydown", onBubble);
      },
      detach() {
        window.removeEventListener("keydown", onCapture, true);
        window.removeEventListener("keydown", onBubble);
      },
    };
  }

  // Host element, shadow root and HUD pill of an overlay, with everything that is needed to close
  // it: the close button, the Esc key, the message to the service worker, and the back/forward cache check.
  // css() returns the styles of the tool. They come last, so they can change the shared ones.
  function createShell({
    name,
    tool,
    title,
    accent,
    pulse = accent,
    card = null,
    css,
    shadowMode = "open",
    disable,
  }) {
    let host = null;
    let root = null;
    const closeLabel = t("overlayClose", [title], `Close ${title}`);
    const topLayer = createTopLayer(
      () => host,
      () => root
    );
    const onPageShow = createRestoreCheck({ tool, isOn: () => Boolean(host), turnOff: disable });

    function close() {
      disable();
      sendToWorker({ type: "TOOL_STATE_CHANGED", tool, enabled: false });
    }

    const escapeKey = createEscapeKey(close);

    // Returns the text element of the HUD pill. Its previous sibling is the colored dot.
    function mount(content, text, controls = []) {
      host = makeEl("div");
      host.setAttribute(HOST_ATTR, name);
      host.setAttribute("popover", "manual");
      root = host.attachShadow({ mode: shadowMode });

      const styles = shellStyles({ accent, pulse }) + (card ? cardStyles(card) : "") + css();
      const hud = makeEl("div", "hud");
      const hudText = makeEl("span", "", text);
      const closeButton = makeButton("hud-close", "×", closeLabel, close, `${closeLabel} (Esc)`);
      hud.append(makeEl("span", "hud-dot"), hudText, ...controls, closeButton);
      root.append(makeEl("style", "", styles), ...content, hud);

      document.documentElement.appendChild(host);
      topLayer.attach();
      escapeKey.attach();
      window.addEventListener("pageshow", onPageShow);
      return hudText;
    }

    function unmount() {
      window.removeEventListener("pageshow", onPageShow);
      escapeKey.detach();
      topLayer.detach();
      host?.remove();
      host = null;
      root = null;
    }

    return {
      mount,
      unmount,
      close,
      isMounted: () => Boolean(host?.isConnected),
      getHost: () => host,
      activeModal: topLayer.activeModal,
    };
  }

  // Follows the pointer, at most once per frame. onMove gets the elements under it, without PageBench.
  function createHover({ isEnabled, onMove, onLeave }) {
    const pointer = { x: 0, y: 0 };
    let rafId = 0;

    function onPointerMove(e) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (!isEnabled()) return;
        const stack = document.elementsFromPoint(pointer.x, pointer.y);
        onMove(stack.filter((el) => !Element.prototype.closest.call(el, `[${HOST_ATTR}]`)));
      });
    }

    function start() {
      document.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
      document.addEventListener("pointerleave", onLeave, { passive: true });
    }

    function stop() {
      cancelAnimationFrame(rafId);
      rafId = 0;
      document.removeEventListener("pointermove", onPointerMove, { capture: true });
      document.removeEventListener("pointerleave", onLeave);
    }

    return { pointer, start, stop };
  }

  // Keyboard shortcuts must not react while the user types
  function isEditableTarget(e) {
    return e
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement && (FIELD_TAGS.has(node.tagName) || node.isContentEditable)
      );
  }

  // --- Changes to many elements of the page ---

  // On a form with a field named "style", form.style is that field
  const styleGetters = [HTMLElement, SVGElement, MathMLElement].map((type) => ({
    type,
    get: Object.getOwnPropertyDescriptor(type.prototype, "style").get,
  }));

  function styleOf(el) {
    return styleGetters.find(({ type }) => el instanceof type)?.get.call(el) ?? el.style;
  }

  // Works through a list in several frames. Returns false if isCurrent() turns false on the way.
  async function processInBatches(items, fn, { isCurrent, batchSize }) {
    for (let i = 0; i < items.length && isCurrent(); i += batchSize) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!isCurrent()) return false;
      for (const item of items.slice(i, i + batchSize)) {
        // One unusual element must not stop the others
        try {
          fn(item);
        } catch (err) {
          console.debug("PageBench skipped an element:", err);
        }
      }
    }
    return isCurrent();
  }

  // --- Size of links, buttons and form controls ---

  // WCAG 2.5.8 (AA) and the recommendation of WCAG 2.5.5 (AAA)
  const AA_MIN = 24;
  const REC_MIN = 44;

  function isOutOfFlow(st) {
    return st.float !== "none" || st.position === "absolute" || st.position === "fixed";
  }

  function isBlockBoundary(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    if (node.tagName === "BR" || node.tagName === "HR") return true;
    const st = window.getComputedStyle(node);
    // Floated and absolutely positioned elements do not break the line around them
    if (isOutOfFlow(st)) return false;
    const d = st.display || "";
    return !d.startsWith("inline") && d !== "contents";
  }

  function collectNonLinkTextLen(root, limit = 6) {
    let len = 0;
    const walk = (node) => {
      if (len >= limit) return;
      if (node.nodeType === Node.TEXT_NODE) {
        len += (node.textContent || "").replace(/\s+/g, " ").trim().length;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (
        node.tagName === "A" ||
        node.tagName === "BUTTON" ||
        node.tagName === "UL" ||
        node.tagName === "OL" ||
        node.tagName === "NAV"
      ) {
        return;
      }
      for (const child of node.childNodes) {
        walk(child);
        if (len >= limit) return;
      }
    };
    walk(root);
    return len;
  }

  function findNearestBlockContainer(el) {
    let cur = el.parentElement;
    while (cur && cur !== document.documentElement) {
      const d = window.getComputedStyle(cur).display || "";
      if (!d.startsWith("inline") && d !== "contents") {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function getBlockInlineRunTextLen(el, blockEl, runCache) {
    let runMap = runCache.get(blockEl);
    if (!runMap) {
      runMap = new Map();
      let currentNodes = [];
      let currentLen = 0;
      const flush = () => {
        for (const n of currentNodes) runMap.set(n, currentLen);
        currentNodes = [];
        currentLen = 0;
      };
      for (const child of blockEl.childNodes) {
        if (isBlockBoundary(child)) {
          flush();
          continue;
        }
        // Text in a floated or absolutely positioned element is not part of the line
        if (child.nodeType === Node.ELEMENT_NODE && isOutOfFlow(window.getComputedStyle(child))) {
          continue;
        }
        currentNodes.push(child);
        if (currentLen < 6) {
          currentLen += collectNonLinkTextLen(child, 6 - currentLen);
        }
      }
      flush();
      runCache.set(blockEl, runMap);
    }
    let direct = el;
    while (direct && direct.parentNode !== blockEl) {
      direct = direct.parentNode;
    }
    return direct ? runMap.get(direct) || 0 : 0;
  }

  // Many themes set links to inline-block. Without padding, border or background, such a link still
  // looks like a part of its sentence, and not like a button.
  function isPlainInlineBlock(el, st) {
    return (
      st.display === "inline-block" &&
      Boolean(el.textContent.trim()) &&
      Number.parseFloat(st.paddingTop) + Number.parseFloat(st.paddingBottom) === 0 &&
      Number.parseFloat(st.borderTopWidth) === 0 &&
      st.backgroundImage === "none" &&
      st.backgroundColor === "rgba(0, 0, 0, 0)"
    );
  }

  function isInlineTextLink(el, runCache) {
    if (el.tagName !== "A") return false;
    // Navigation menus and list-based submenus are NOT inline prose links
    if (
      Element.prototype.closest.call(
        el,
        "nav, [role='navigation'], [role='menu'], [role='menubar']"
      )
    ) {
      return false;
    }
    const st = window.getComputedStyle(el);
    if (st.display !== "inline" && !isPlainInlineBlock(el, st)) return false;
    const block = findNearestBlockContainer(el);
    if (!block) return false;
    return getBlockInlineRunTextLen(el, block, runCache) >= 6;
  }

  function getEffectiveTargetRect(el) {
    const base = el.getBoundingClientRect();
    const isCheckOrRadio =
      (el.tagName === "INPUT" &&
        ((el.getAttribute("type") || "").toLowerCase() === "checkbox" ||
          (el.getAttribute("type") || "").toLowerCase() === "radio")) ||
      el.getAttribute("role") === "checkbox" ||
      el.getAttribute("role") === "radio";
    if (!isCheckOrRadio) return base;

    let left = base.left;
    let top = base.top;
    let right = base.right;
    let bottom = base.bottom;
    const labels = el.labels ? Array.from(el.labels) : [];
    const wrapLabel = Element.prototype.closest.call(el, "label");
    if (wrapLabel && !labels.includes(wrapLabel)) labels.push(wrapLabel);

    for (const lbl of labels) {
      if (!isElementVisible(lbl, { ownBox: true })) continue;
      const lr = lbl.getBoundingClientRect();
      if (lr.width <= 0 || lr.height <= 0) continue;
      if (lr.left < left) left = lr.left;
      if (lr.top < top) top = lr.top;
      if (lr.right > right) right = lr.right;
      if (lr.bottom > bottom) bottom = lr.bottom;
    }
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }

  function isUserAgentDefaultControl(el) {
    if (el.tagName !== "INPUT") return false;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    if (type !== "checkbox" && type !== "radio") return false;
    const st = window.getComputedStyle(el);
    return st.appearance !== "none" && st.webkitAppearance !== "none";
  }

  function distPointToRect(px, py, rect) {
    const dx = Math.max(rect.left - px, 0, px - rect.right);
    const dy = Math.max(rect.top - py, 0, py - rect.bottom);
    return Math.hypot(dx, dy);
  }

  function buildSpatialGrid(allTargets) {
    const cellSize = AA_MIN;
    const grid = new Map();
    for (const target of allTargets) {
      const r = target.rect;
      const minX = Math.floor(r.left / cellSize);
      const maxX = Math.floor(r.right / cellSize);
      const minY = Math.floor(r.top / cellSize);
      const maxY = Math.floor(r.bottom / cellSize);
      // Cap very large containers to avoid filling thousands of cells (rare for undersized checks)
      if ((maxX - minX + 1) * (maxY - minY + 1) > 400) {
        let bucket = grid.get("__large__");
        if (!bucket) {
          bucket = [];
          grid.set("__large__", bucket);
        }
        bucket.push(target);
        continue;
      }
      for (let gx = minX; gx <= maxX; gx++) {
        for (let gy = minY; gy <= maxY; gy++) {
          const key = `${gx},${gy}`;
          let bucket = grid.get(key);
          if (!bucket) {
            bucket = [];
            grid.set(key, bucket);
          }
          bucket.push(target);
        }
      }
    }
    return grid;
  }

  function passesWcagSpacingException(target, grid) {
    const cx = target.rect.left + target.rect.width / 2;
    const cy = target.rect.top + target.rect.height / 2;
    const r = AA_MIN / 2;
    const cellSize = AA_MIN;
    const gx0 = Math.floor(cx / cellSize);
    const gy0 = Math.floor(cy / cellSize);
    const checked = new Set();

    const checkNeighbor = (other) => {
      if (other.el === target.el || checked.has(other)) return true;
      checked.add(other);
      if (distPointToRect(cx, cy, other.rect) < r - 0.01) {
        return false;
      }
      if (other.rect.width < AA_MIN || other.rect.height < AA_MIN) {
        const ocx = other.rect.left + other.rect.width / 2;
        const ocy = other.rect.top + other.rect.height / 2;
        if (Math.hypot(cx - ocx, cy - ocy) < AA_MIN - 0.01) {
          return false;
        }
      }
      return true;
    };

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${gx0 + dx},${gy0 + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (!checkNeighbor(other)) return false;
        }
      }
    }
    const large = grid.get("__large__");
    if (large) {
      for (const other of large) {
        if (!checkNeighbor(other)) return false;
      }
    }
    return true;
  }

  function formatDim(n) {
    const rounded = Math.round(n);
    if (n < AA_MIN && rounded >= AA_MIN) {
      return (Math.floor(n * 10) / 10).toFixed(1);
    }
    return String(rounded);
  }

  // Measures all targets of the page. "small" has the targets below 44px, the worst ones first: "fail"
  // breaks WCAG 2.5.8, "warn" is only below the recommendation or has enough space around it.
  function measureTargets() {
    const selector = [
      "a[href]",
      "button",
      "input:not([type='hidden'])",
      "select",
      "textarea",
      "summary",
      "[role='button']",
      "[role='link']",
      "[role='checkbox']",
      "[role='radio']",
      "[role='switch']",
      "[role='tab']",
      "[role='menuitem']",
      "[role='menuitemcheckbox']",
      "[role='menuitemradio']",
      "[role='option']",
      "[role='treeitem']",
      "[role='slider']",
      "[role='spinbutton']",
      "[role='combobox']",
    ].join(", ");

    const allTargets = [];
    const result = { small: [], exemptInline: 0, exemptSpacing: 0, exemptUa: 0, pending: 0 };
    const runCache = new Map();

    for (const el of document.querySelectorAll(selector)) {
      if (el.matches(":disabled") || Element.prototype.closest.call(el, "[inert]")) continue;
      if (!isElementVisible(el, { ownBox: true }) || isInClosedLayer(el)) {
        if (isRevealedLater(el)) result.pending++;
        continue;
      }
      // Skip links without focus are not targets. A hidden checkbox still has its visible label.
      if (
        !el.labels?.length &&
        isVisuallyHidden(el, window.getComputedStyle(el), el.getBoundingClientRect())
      ) {
        continue;
      }
      allTargets.push({ el, rect: getEffectiveTargetRect(el) });
    }

    const spatialGrid = buildSpatialGrid(allTargets);

    for (const target of allTargets) {
      const { el, rect } = target;
      if (isInlineTextLink(el, runCache)) {
        result.exemptInline++;
        continue;
      }
      if (isUserAgentDefaultControl(el)) {
        result.exemptUa++;
        continue;
      }

      const minSide = Math.min(rect.width, rect.height);
      if (minSide >= REC_MIN) continue;
      let severity = "warn";
      if (minSide < AA_MIN) {
        // WCAG 2.5.8 spacing exception: exempt from AA failure if 24px offset circle clears all other targets
        if (passesWcagSpacingException(target, spatialGrid)) result.exemptSpacing++;
        else severity = "fail";
      }
      result.small.push({
        el,
        w: formatDim(rect.width),
        h: formatDim(rect.height),
        minSide,
        severity,
      });
    }

    result.small.sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === "fail" ? -1 : 1;
      return a.minSide - b.minSide;
    });
    return result;
  }

  function relativeLuminance({ r, g, b }) {
    const toLinear = (v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  }

  // Contrast of two opaque colors after WCAG, from 1 to 21
  function contrastRatio(c1, c2) {
    const l1 = relativeLuminance(c1);
    const l2 = relativeLuminance(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  // Real pixel size of the images that a page uses in CSS or srcset, by address
  const imageSizes = new Map();

  function loadImageSize(url) {
    if (!url) return Promise.resolve({ width: 0, height: 0, failed: true });
    if (imageSizes.has(url)) return Promise.resolve(imageSizes.get(url));
    return new Promise((resolve) => {
      const probe = new Image();
      const finish = (failed) => {
        const size = { width: probe.naturalWidth || 0, height: probe.naturalHeight || 0, failed };
        imageSizes.set(url, size);
        resolve(size);
      };
      probe.decoding = "async";
      probe.onload = () => finish(false);
      probe.onerror = () => finish(true);
      probe.src = url;
    });
  }

  // Loads several sizes, but does not wait longer than 600 ms for slow images
  async function loadImageSizes(urls) {
    const missing = [...urls].filter((url) => !imageSizes.has(url));
    if (missing.length === 0) return;
    let cancelTimeout = null;
    const timeout = new Promise((resolve) => {
      cancelTimeout = startTimer(resolve, 600);
    });
    await Promise.race([Promise.allSettled(missing.map(loadImageSize)), timeout]);
    cancelTimeout();
  }

  // --- Background images ---

  // Splits at commas outside of brackets and quotes
  function splitTopLevel(value) {
    const parts = [];
    let depth = 0;
    let quote = "";
    let start = 0;
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch === "\\") i++;
      else if (quote) quote = ch === quote ? "" : quote;
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (ch === "," && depth === 0) {
        parts.push(value.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(value.slice(start));
    return parts.map((part) => part.trim()).filter(Boolean);
  }

  function readBackgroundLayers(style) {
    if (!style.backgroundImage || style.backgroundImage === "none") return [];
    const read = (property) => splitTopLevel(style[property]);
    const [sizes, repeats, xs, ys, origins, attachments] = [
      "backgroundSize",
      "backgroundRepeat",
      "backgroundPositionX",
      "backgroundPositionY",
      "backgroundOrigin",
      "backgroundAttachment",
    ].map(read);
    return read("backgroundImage").flatMap((image, i) => {
      if (image === "none") return [];
      const at = (list) => list[i % list.length];
      const [sizeX, sizeY = "auto"] = at(sizes).split(/\s+(?![^(]*\))/);
      const repeat = at(repeats);
      const [repeatX, repeatY = repeatX] =
        repeat === "repeat-x"
          ? ["repeat", "no-repeat"]
          : repeat === "repeat-y"
            ? ["no-repeat", "repeat"]
            : repeat.split(" ");
      return {
        url: /^url\("(.*)"\)$/.exec(image)?.[1].replace(/\\(.)/g, "$1") ?? "",
        isGradient: image.includes("gradient("),
        sizeX,
        sizeY,
        repeatX: repeatX !== "no-repeat",
        repeatY: repeatY !== "no-repeat",
        x: at(xs),
        y: at(ys),
        origin: at(origins),
        isFixed: at(attachments) === "fixed",
      };
    });
  }

  // The size of the image file is necessary to know what this layer covers
  function needsImageSize({ url, sizeX, sizeY, repeatX, repeatY, isFixed }) {
    if (!url || isFixed || (repeatX && repeatY) || sizeX === "cover") return false;
    return sizeX === "contain" || sizeX === "auto" || sizeY === "auto";
  }

  function hasBackground({ backgroundImage, backgroundColor }) {
    return backgroundImage !== "none" || !/^rgba\(.*, 0\)$|\/ 0\)$/.test(backgroundColor);
  }

  // Reads "12px", "50%", or "calc(100% - 12px)". NaN for anything else.
  function readLength(value, total) {
    const match = /^(?:calc\()?(?:(-?[\d.]+)%)?(?:\s*([+-])?\s*(-?[\d.]+)px)?\)?$/.exec(value);
    if (!match || (match[1] === undefined && match[3] === undefined)) return Number.NaN;
    const pixels = Number(match[3] ?? 0) * (match[2] === "-" ? -1 : 1);
    return (Number(match[1] ?? 0) / 100) * total + pixels;
  }

  // Size of one tile, or null if it is not known
  function getTileSize(layer, areaW, areaH) {
    if (layer.sizeX === "cover") return { width: areaW, height: areaH };
    let natural = null;
    if (needsImageSize(layer)) {
      const size = imageSizes.get(layer.url);
      if (!size || size.failed || !size.width || !size.height) return null;
      // Chrome reports 300 or 150 for an SVG without a size. As a background, it fills the element.
      if (/\.svg|image\/svg/i.test(layer.url) && (size.width === 300 || size.height === 150))
        return null;
      natural = size;
    }
    if (layer.sizeX === "contain") {
      if (!natural) return { width: areaW, height: areaH };
      const scale = Math.min(areaW / natural.width, areaH / natural.height);
      return { width: natural.width * scale, height: natural.height * scale };
    }
    const width = layer.sizeX === "auto" ? null : readLength(layer.sizeX, areaW);
    const height = layer.sizeY === "auto" ? null : readLength(layer.sizeY, areaH);
    if (!natural) return { width: width ?? areaW, height: height ?? areaH };
    const ratio = natural.width / natural.height;
    return {
      width: width ?? (height === null ? natural.width : height * ratio),
      height: height ?? (width === null ? natural.height : width / ratio),
    };
  }

  // The areas that the background images of an element cover. Without a certain answer, this is
  // the whole element.
  function getBackgroundAreas(el, style) {
    const root = document.documentElement;
    // Chrome paints the background of <html>, or else of <body>, on the whole canvas
    const isCanvas =
      el === root || (el === document.body && !hasBackground(window.getComputedStyle(root)));
    const everywhere = {
      left: Number.NEGATIVE_INFINITY,
      top: Number.NEGATIVE_INFINITY,
      right: Number.POSITIVE_INFINITY,
      bottom: Number.POSITIVE_INFINITY,
    };
    const box = (isCanvas ? root : el).getBoundingClientRect();
    const whole = isCanvas ? everywhere : box;
    const isScaled =
      el.offsetWidth !== undefined && Math.abs(box.width - (isCanvas ? root : el).offsetWidth) > 1;
    const px = (value) => Number.parseFloat(value) || 0;

    return readBackgroundLayers(style).map((layer) => {
      if (layer.isFixed || isScaled || (!layer.url && !layer.isGradient)) return whole;
      const inset = (side) =>
        isCanvas || layer.origin === "border-box"
          ? 0
          : px(style[`border${side}Width`]) +
            (layer.origin === "content-box" ? px(style[`padding${side}`]) : 0);
      const left = box.left + inset("Left");
      const top = box.top + inset("Top");
      const areaW = box.right - inset("Right") - left;
      const areaH = box.bottom - inset("Bottom") - top;
      const tile = getTileSize(layer, areaW, areaH);
      if (!tile) return whole;
      const x = left + readLength(layer.x, areaW - tile.width);
      const y = top + readLength(layer.y, areaH - tile.height);
      const area = {
        left: layer.repeatX ? whole.left : Math.max(whole.left, x),
        right: layer.repeatX ? whole.right : Math.min(whole.right, x + tile.width),
        top: layer.repeatY ? whole.top : Math.max(whole.top, y),
        bottom: layer.repeatY ? whole.bottom : Math.min(whole.bottom, y + tile.height),
      };
      return Object.values(area).some(Number.isNaN) ? whole : area;
    });
  }
  window.__pageBenchShared = {
    DEFAULT_BUTTON_TEXT,
    EDGE,
    EDGE_DARK,
    LABEL_EDGE,
    addCoverage,
    addRow,
    clipCovered,
    collapseWhitespace,
    contrastRatio,
    describeUnscanned,
    createHover,
    createPulser,
    createRefresher,
    createRestoreCheck,
    createShell,
    createsFixedContainingBlock,
    dashedEdge,
    findUnscanned,
    flashElement,
    flatParent,
    getAddedElements,
    getBackgroundAreas,
    getClippingAncestors,
    getCovers,
    getElementBounds,
    getImageName,
    getOutlineRect,
    getPlaceholderName,
    getReferencedText,
    getSvgName,
    getVisibleRect,
    getUnscanned,
    getVisibleText,
    hasBackground,
    hidesContentBehind,
    isCoveredAt,
    isEditableTarget,
    imageSizes,
    isElementVisible,
    isHiddenAtPointer,
    isInClosedLayer,
    isInLayer,
    isInTransparentGroup,
    isOnScreen,
    isRevealedLater,
    isTransparent,
    isUnscannedArea,
    isVisuallyHidden,
    joinParts,
    labelHidesText,
    makeButton,
    loadImageSize,
    loadImageSizes,
    makeEdgedLine,
    makeEl,
    makePill,
    measureTargets,
    needsImageSize,
    placeBox,
    placeCard,
    placeLabel,
    processInBatches,
    readBackgroundLayers,
    selectWithin,
    sendToWorker,
    setPillText,
    shortSelector,
    splitTopLevel,
    startTimer,
    subtractCovers,
    styleOf,
    t,
    tCount,
    toWords,
  };
})();
