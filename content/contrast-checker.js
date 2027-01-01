(() => {
  const INSTANCE_KEY = "__pageBenchContrastChecker";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    addRow,
    contrastRatio,
    createHover,
    createPulser,
    createShell,
    DEFAULT_BUTTON_TEXT,
    flatParent,
    getBackgroundAreas,
    isElementVisible,
    isHiddenAtPointer,
    isRevealedLater,
    describeUnscanned,
    isUnscannedArea,
    joinParts,
    loadImageSizes,
    makeEl,
    makePill,
    needsImageSize,
    placeBox,
    placeCard,
    readBackgroundLayers,
    t,
    addCoverage,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "contrast-checker";
  const MAX_SCAN_TEXT_ELEMENTS = 1200;
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "META",
    "LINK",
    "HEAD",
    "TITLE",
    "NOSCRIPT",
    "SVG",
    "PATH",
    "RECT",
    "CIRCLE",
    "ELLIPSE",
    "LINE",
    "POLYGON",
    "POLYLINE",
    "DEFS",
    "SYMBOL",
    "USE",
    "CLIPPATH",
    "MASK",
    "CANVAS",
    "IMG",
    "VIDEO",
    "AUDIO",
    "IFRAME",
    "BR",
    "HR",
    "TEMPLATE",
  ]);

  let enabled = false;
  let outlineEl = null;
  let cardEl = null;
  let pulseLayer = null;

  let activeEl = null;
  let scannedItems = [];
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showOverlay,
    onLeave: hideOverlay,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "contrast",
    title: t("toolContrastName", undefined, "Color Contrast"),
    accent: "#fb7185",
    pulse: "#f43f5e",
    card: { width: 340, keyWidth: 92 },
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
  });

  // Fallback canvas for parsing unusual CSS colors (oklch, hsl, color(), named colors)
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function clampByte(n) {
    return Math.max(0, Math.min(255, Math.round(n)));
  }

  function parseColor(cssColor) {
    if (!cssColor || cssColor === "transparent") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }

    // Fast path for rgb()/rgba()
    const rgbMatch =
      /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/i.exec(
        cssColor.trim()
      );
    if (rgbMatch) {
      return {
        r: clampByte(Number.parseFloat(rgbMatch[1])),
        g: clampByte(Number.parseFloat(rgbMatch[2])),
        b: clampByte(Number.parseFloat(rgbMatch[3])),
        a: rgbMatch[4] !== undefined ? Math.max(0, Math.min(1, Number.parseFloat(rgbMatch[4]))) : 1,
      };
    }

    // Fast path for color(srgb r g b / a)
    const srgbMatch =
      /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)$/i.exec(
        cssColor.trim()
      );
    if (srgbMatch) {
      return {
        r: clampByte(Number.parseFloat(srgbMatch[1]) * 255),
        g: clampByte(Number.parseFloat(srgbMatch[2]) * 255),
        b: clampByte(Number.parseFloat(srgbMatch[3]) * 255),
        a:
          srgbMatch[4] !== undefined
            ? Math.max(0, Math.min(1, Number.parseFloat(srgbMatch[4])))
            : 1,
      };
    }

    // Canvas fallback for oklch/lab/hsl/etc.
    if (!ctx) return { r: 0, g: 0, b: 0, a: 1 };
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillStyle = cssColor;
    ctx.fillRect(0, 0, 1, 1);
    const data = ctx.getImageData(0, 0, 1, 1).data;
    return { r: data[0], g: data[1], b: data[2], a: data[3] / 255 };
  }

  function compositeOver(fg, bg) {
    const a = fg.a + bg.a * (1 - fg.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: clampByte((fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a),
      g: clampByte((fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a),
      b: clampByte((fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a),
      a,
    };
  }

  function resolveDefaultCanvasColor() {
    const rootStyle = window.getComputedStyle(document.documentElement);
    let scheme = (rootStyle.colorScheme || "normal").toLowerCase();
    if (scheme === "normal") {
      const meta = document.querySelector('meta[name="color-scheme" i]');
      if (meta) scheme = (meta.getAttribute("content") || "normal").toLowerCase();
    }
    const tokens = scheme.split(/\s+/).filter(Boolean);
    const hasLight = tokens.includes("light");
    const hasDark = tokens.includes("dark");
    const prefersDark =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const isDarkCanvas = (hasDark && !hasLight) || (hasDark && prefersDark);
    return isDarkCanvas ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  }

  // --- Layers behind the text that are not its ancestors, for example an absolutely positioned
  // hero image or color layer next to the headline ---

  const IMAGE_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "IFRAME", "OBJECT", "EMBED", "SVG"]);
  const BACKDROP_TTL_MS = 1000;
  let backdropCache = { at: Number.NEGATIVE_INFINITY, list: [] };

  async function loadBackgroundSizes() {
    const urls = new Set();
    for (const el of document.querySelectorAll("*")) {
      if (el.hasAttribute(HOST_ATTR)) continue;
      const style = window.getComputedStyle(el);
      if (style.backgroundImage === "none" || !el.checkVisibility()) continue;
      for (const layer of readBackgroundLayers(style)) {
        if (needsImageSize(layer)) urls.add(layer.url);
      }
      if (urls.size >= 50) break;
    }
    await loadImageSizes(urls);
  }

  // True if a background image of the element is behind the text. A thin line, such as an underline
  // that is made of a gradient, does not count.
  function hasImageBehind(el, style, textRects, areas) {
    let found = areas.get(el);
    if (!found) {
      found = getBackgroundAreas(el, style);
      areas.set(el, found);
    }
    if (textRects.length === 0) return found.length > 0;
    return found.some((area) =>
      textRects.some(
        (rect) =>
          Math.min(area.right, rect.right) - Math.max(area.left, rect.left) > 1 &&
          Math.min(area.bottom, rect.bottom) - Math.max(area.top, rect.top) > rect.height / 5
      )
    );
  }
  // All elements that paint a color or an image
  function collectBackdrops() {
    const list = [];
    for (const el of document.querySelectorAll("*")) {
      if (el === document.documentElement || el.hasAttribute(HOST_ATTR)) continue;
      const upperTag = el.tagName.toUpperCase();
      if (el.namespaceURI === "http://www.w3.org/2000/svg" && upperTag !== "SVG") continue;
      const style = window.getComputedStyle(el);
      const color = parseColor(style.backgroundColor);
      const isImage = IMAGE_TAGS.has(upperTag);
      const hasBackgroundImage =
        style.backgroundImage !== "none" && !style.backgroundClip.includes("text");
      if (color.a <= 0 && !isImage && !hasBackgroundImage) continue;
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      list.push({ el, color, isImage, hasBackgroundImage });
    }
    return list;
  }

  function createPaintContext({ reuse = false } = {}) {
    const now = performance.now();
    if (!reuse || now - backdropCache.at > BACKDROP_TTL_MS) {
      backdropCache = { at: now, list: collectBackdrops() };
    }
    return { backdrops: backdropCache.list, rects: new Map(), paths: new Map(), areas: new Map() };
  }

  function createsStackingContext(node, style) {
    if (style.position === "fixed" || style.position === "sticky") return true;
    if (style.zIndex !== "auto") {
      if (style.position !== "static") return true;
      const parent = flatParent(node);
      if (parent && /flex|grid/.test(window.getComputedStyle(parent).display)) return true;
    }
    return (
      Number.parseFloat(style.opacity) < 1 ||
      style.transform !== "none" ||
      style.translate !== "none" ||
      style.scale !== "none" ||
      style.rotate !== "none" ||
      style.filter !== "none" ||
      (style.backdropFilter || "none") !== "none" ||
      style.perspective !== "none" ||
      style.clipPath !== "none" ||
      (style.maskImage || "none") !== "none" ||
      style.mixBlendMode !== "normal" ||
      style.isolation === "isolate" ||
      /layout|paint|strict|content/.test(style.contain) ||
      /transform|opacity|filter|perspective|z-index/.test(style.willChange)
    );
  }

  // The painted layers around an element, from the root to the element
  function getPaintPath(el, paths) {
    const known = paths.get(el);
    if (known) return known;
    const parent = flatParent(el);
    let path = parent ? getPaintPath(parent, paths) : [];
    const style = window.getComputedStyle(el);
    const isContext = createsStackingContext(el, style);
    if (isContext || style.position !== "static") {
      // A positioned element with "z-index: auto" does not hold its positioned descendants together
      const lastContext = path.findLastIndex((layer) => layer.isContext);
      path = [
        ...path.slice(0, lastContext + 1),
        { node: el, z: Number.parseInt(style.zIndex, 10) || 0, isContext },
      ];
    }
    paths.set(el, path);
    return path;
  }

  function isAfterInDocument(a, b) {
    return Boolean(b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  // True if Chrome paints the background of a over b. With ofText, b is the text of the element,
  // otherwise it is the background of the element.
  function isPaintedOver(a, b, paths, { ofText = false } = {}) {
    const pathA = getPaintPath(a, paths);
    const pathB = getPaintPath(b, paths);
    let i = 0;
    while (pathA[i] && pathB[i] && pathA[i].node === pathB[i].node) i++;
    const layerA = pathA[i];
    const layerB = pathB[i];
    if (layerA && layerB) {
      if (layerA.z !== layerB.z) return layerA.z > layerB.z;
      return isAfterInDocument(layerA.node, layerB.node);
    }
    // The background of the element that owns a layer is below everything else in this layer
    if (pathB.at(-1)?.node === b && !ofText && !layerB) return true;
    if (pathA.at(-1)?.node === a && !layerA) return false;
    if (layerA) return layerA.z >= 0;
    if (layerB) return layerB.z < 0;
    if (ofText && !window.getComputedStyle(a).display.startsWith("inline")) return false;
    return isAfterInDocument(a, b);
  }

  // The part of an element that its scrolling or clipping ancestors do not cut off
  function getClippedRect(el, rects) {
    const known = rects.get(el);
    if (known) return known;
    const box = el.getBoundingClientRect();
    const rect = { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
    let position = window.getComputedStyle(el).position;
    if (position === "fixed" && box.height >= window.innerHeight * 0.9) {
      // A fixed background is behind the text at every scroll position
      rect.top = Number.NEGATIVE_INFINITY;
      rect.bottom = Number.POSITIVE_INFINITY;
    }
    for (let node = flatParent(el); node && position !== "fixed"; node = flatParent(node)) {
      if (node === document.body || node === document.documentElement) break;
      const style = window.getComputedStyle(node);
      if (position === "absolute" && style.position === "static") continue;
      position = style.position;
      if (style.overflowX === "visible" && style.overflowY === "visible") continue;
      const clip = node.getBoundingClientRect();
      rect.left = Math.max(rect.left, clip.left);
      rect.top = Math.max(rect.top, clip.top);
      rect.right = Math.min(rect.right, clip.right);
      rect.bottom = Math.min(rect.bottom, clip.bottom);
    }
    rects.set(el, rect);
    return rect;
  }

  // The boxes of the text lines
  function getTextRects(el) {
    if (getFieldText(el)) return [el.getBoundingClientRect()];
    const rects = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...range.getClientRects());
    }
    return rects.filter((rect) => rect.width > 0 && rect.height > 0);
  }

  function getTextCenter(el) {
    if (getFieldText(el)) {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect();
      if (rect.width > 0) return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  }

  // Opacity of a layer, without the ancestors that it shares with the text
  function getOwnOpacity(el, chain) {
    let opacity = 1;
    for (let node = el; node && !chain.includes(node); node = flatParent(node)) {
      opacity *= Number.parseFloat(window.getComputedStyle(node).opacity) || 0;
    }
    return opacity;
  }

  // Returns the layers behind the text, by the ancestor whose background they cover
  function findBackdrops(textEl, chain, textRects, { backdrops, rects, paths, areas }) {
    const byAncestor = new Map();
    const center = getTextCenter(textEl);
    if (!center) return byAncestor;
    const [paintEl] = chain;
    const isBodyOnCanvas =
      parseColor(window.getComputedStyle(document.documentElement).backgroundColor).a === 0;

    const layers = backdrops.filter(({ el }) => {
      if (chain.includes(el)) return false;
      const { left, top, right, bottom } = getClippedRect(el, rects);
      if (center.x < left || center.x > right || center.y < top || center.y > bottom) return false;
      return !isPaintedOver(el, paintEl, paths, { ofText: true });
    });
    layers.sort((a, b) => (isPaintedOver(a.el, b.el, paths) ? -1 : 1));

    for (const layer of layers) {
      const ancestor = chain.find(
        (node) =>
          node === document.documentElement ||
          // Without a background on <html>, Chrome paints the background of <body> on the canvas
          (node === document.body && isBodyOnCanvas) ||
          isPaintedOver(layer.el, node, paths)
      );
      if (!ancestor) continue;
      const color = { ...layer.color, a: layer.color.a * getOwnOpacity(layer.el, chain) };
      const isImage =
        layer.isImage ||
        (layer.hasBackgroundImage &&
          hasImageBehind(layer.el, window.getComputedStyle(layer.el), textRects, areas));
      byAncestor.set(ancestor, [...(byAncestor.get(ancestor) || []), { color, isImage }]);
    }
    return byAncestor;
  }

  // A ::before or ::after that covers most of its element, such as a dark tint over a photo
  function hasPseudoBackdrop(node) {
    if (node.offsetWidth === undefined) return false;
    return ["::before", "::after"].some((pseudo) => {
      const style = window.getComputedStyle(node, pseudo);
      if (style.content === "none" || style.content === "normal") return false;
      if (style.position !== "absolute" && style.position !== "fixed") return false;
      if (Number.parseFloat(style.opacity) === 0 || style.display === "none") return false;
      if (style.backgroundImage === "none" && parseColor(style.backgroundColor).a === 0) {
        return false;
      }
      return (
        Number.parseFloat(style.width) >= node.offsetWidth / 2 &&
        Number.parseFloat(style.height) >= node.offsetHeight / 2
      );
    });
  }

  function resolveEffectiveColors(el, textEl, fgRaw, cachedCanvasColor, paintContext) {
    let fgLayer = { ...fgRaw };
    let bgLayer = { r: 0, g: 0, b: 0, a: 0 };
    let hasBgImage = false;
    let opaqueBackdropReached = false;
    let blended = fgRaw.a < 0.999;

    const chain = [];
    for (let node = el; node?.nodeType === Node.ELEMENT_NODE; node = flatParent(node)) {
      chain.push(node);
    }
    const textRects = getTextRects(textEl);
    const backdrops = findBackdrops(textEl, chain, textRects, paintContext);

    for (const node of chain) {
      const style = window.getComputedStyle(node);
      if (!opaqueBackdropReached && hasPseudoBackdrop(node)) hasBgImage = true;
      for (const layer of backdrops.get(node) || []) {
        if (opaqueBackdropReached) break;
        if (layer.isImage) hasBgImage = true;
        if (layer.color.a <= 0) continue;
        if (layer.color.a < 0.999) blended = true;
        else opaqueBackdropReached = true;
        fgLayer = compositeOver(fgLayer, layer.color);
        bgLayer = compositeOver(bgLayer, layer.color);
      }
      if (
        !opaqueBackdropReached &&
        !hasBgImage &&
        style.backgroundImage !== "none" &&
        hasImageBehind(node, style, textRects, paintContext.areas)
      ) {
        hasBgImage = true;
      }
      const nodeBg = parseColor(style.backgroundColor);
      if (nodeBg.a > 0) {
        if (nodeBg.a < 0.999) blended = true;
        fgLayer = compositeOver(fgLayer, nodeBg);
        bgLayer = compositeOver(bgLayer, nodeBg);
      }
      const op = Number.parseFloat(style.opacity);
      const clampedOp = Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1;
      if (clampedOp < 1) {
        blended = true;
        fgLayer = { ...fgLayer, a: fgLayer.a * clampedOp };
        bgLayer = { ...bgLayer, a: bgLayer.a * clampedOp };
      }
      if (nodeBg.a >= 0.999 && clampedOp >= 0.999) {
        opaqueBackdropReached = true;
      }
    }

    const canvasColor = cachedCanvasColor || resolveDefaultCanvasColor();
    const fgEffective = compositeOver(fgLayer, canvasColor);
    const bgEffective = compositeOver(bgLayer, canvasColor);
    return { fg: fgEffective, bg: bgEffective, hasBgImage, blended };
  }

  function rgbToHex({ r, g, b }) {
    const hex = (n) => clampByte(n).toString(16).padStart(2, "0");
    return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
  }

  function isDisabledControl(el) {
    try {
      if (el.matches(":disabled")) return true;
    } catch {
      // Ignore unsupported pseudo-class
    }
    return Boolean(Element.prototype.closest.call(el, '[aria-disabled="true"], fieldset:disabled'));
  }

  const FIELD_TYPES_WITHOUT_TEXT = new Set([
    "hidden",
    "checkbox",
    "radio",
    "range",
    "color",
    "file",
    "image",
  ]);

  // The text that a form field paints. Its content can be private, so the value of a field that
  // the user can edit is never read.
  function getFieldText(el) {
    if (el.tagName === "SELECT") return { text: "" };
    if (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return null;
    const type = el.tagName === "INPUT" ? el.type : "";
    if (FIELD_TYPES_WITHOUT_TEXT.has(type)) return null;
    if (Object.hasOwn(DEFAULT_BUTTON_TEXT, type)) {
      const text = (el.getAttribute("value") ?? DEFAULT_BUTTON_TEXT[type]).trim();
      return text ? { text } : null;
    }
    const placeholder = (el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    if (placeholder && el.matches(":placeholder-shown")) {
      return { text: placeholder, pseudo: "::placeholder" };
    }
    return { text: "" };
  }

  function hasOwnText(el) {
    return Boolean(getFieldText(el)) || hasDirectText(el);
  }
  function hasDirectText(el) {
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function getDirectTextSample(el) {
    const parts = [];
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.textContent.replace(/\s+/g, " ").trim();
        if (t) parts.push(t);
      }
    }
    const text = parts.join(" ");
    return text.length > 60 ? `${text.slice(0, 59)}…` : text;
  }

  function isTextVisible(el) {
    if (SKIP_TAGS.has((el.tagName || "").toUpperCase())) return false;
    if (Number.parseFloat(window.getComputedStyle(el).fontSize) === 0) return false;
    return isElementVisible(el, { ownBox: true }) && el.checkVisibility({ checkOpacity: true });
  }

  function readForegroundColor(el, style) {
    const isSvgText = el.namespaceURI === "http://www.w3.org/2000/svg";
    if (isSvgText) {
      const fill = (style.fill || "").trim();
      if (/^url\(/i.test(fill)) {
        return { r: 0, g: 0, b: 0, a: 1, unsupportedFill: true };
      }
      if (fill && fill !== "none") {
        const parsed = parseColor(fill);
        const fillOp = Number.parseFloat(style.fillOpacity);
        if (Number.isFinite(fillOp) && fillOp < 1) {
          parsed.a *= Math.max(0, Math.min(1, fillOp));
        }
        return parsed;
      }
    }
    const color = parseColor(isSvgText ? style.color : style.webkitTextFillColor || style.color);
    // Gradient text: a transparent fill shows the background that is clipped to the text
    if (!isSvgText && color.a < 0.999 && isBackgroundClippedToText(el)) {
      return { ...color, unsupportedFill: true };
    }
    return color;
  }

  function isBackgroundClippedToText(el) {
    for (let node = el; node; node = flatParent(node)) {
      if (window.getComputedStyle(node).backgroundClip?.includes("text")) return true;
    }
    return false;
  }

  // Text directly inside a web component is painted where its slot is
  function getPaintingElement(el) {
    if (!el.shadowRoot) return el;
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() && node.assignedSlot) {
        return node.assignedSlot;
      }
    }
    return el;
  }

  function truncateText(text) {
    return text.length > 60 ? `${text.slice(0, 59)}…` : text;
  }

  // The nearest darker or lighter version of the text color that reaches the threshold
  function suggestColor(fg, bg, threshold) {
    for (let step = 1; step <= 255; step++) {
      for (const target of [0, 255]) {
        const mix = (value) => clampByte(value + ((target - value) * step) / 255);
        const color = { r: mix(fg.r), g: mix(fg.g), b: mix(fg.b) };
        const ratio = contrastRatio(color, bg);
        if (ratio >= threshold)
          return { hex: rgbToHex(color), ratio: Math.floor(ratio * 100) / 100 };
      }
    }
    return null;
  }
  function analyzeElement(el, paintContext, cachedCanvasColor = null) {
    const field = getFieldText(el);
    const paintEl = field ? el : getPaintingElement(el);
    const style = window.getComputedStyle(paintEl, field?.pseudo);
    const fontSize = Number.parseFloat(style.fontSize) || 16;
    const weightNum = Number.parseInt(style.fontWeight, 10) || 400;
    const isBold = weightNum >= 700 || style.fontWeight === "bold";
    // WCAG 2.1: >= 18pt (24px) regular, or >= 14pt (~18.66px) bold
    const isLarge = fontSize >= 24 || (isBold && fontSize >= 18.66);

    const fgRaw = readForegroundColor(paintEl, style);
    // The opacity of the element itself counts later, the one of the placeholder does not
    if (field?.pseudo) fgRaw.a *= Number.parseFloat(style.opacity);
    const resolved = resolveEffectiveColors(paintEl, el, fgRaw, cachedCanvasColor, paintContext);
    const fgEffective = resolved.fg;
    const bgEffective = resolved.bg;
    const unsupportedFill = Boolean(fgRaw.unsupportedFill);

    const ratio = unsupportedFill ? null : contrastRatio(fgEffective, bgEffective);
    const aaThreshold = isLarge ? 3.0 : 4.5;
    const aaaThreshold = isLarge ? 4.5 : 7.0;
    const passAA = unsupportedFill ? true : ratio >= aaThreshold;
    const passAAA = unsupportedFill ? true : ratio >= aaaThreshold;

    // A solid color would be a guess for text over images or with transparent layers
    const canSuggest = !passAA && !resolved.hasBgImage && !resolved.blended;

    return {
      el,
      tag: el.tagName.toLowerCase(),
      text: field ? truncateText(field.text) : getDirectTextSample(el),
      isFieldText: field?.text === "",
      isInvisible: Boolean(field) && fgRaw.a === 0,
      suggestion: canSuggest ? suggestColor(fgEffective, bgEffective, aaThreshold) : null,
      fgHex: unsupportedFill ? "url(…)" : rgbToHex(fgEffective),
      bgHex: rgbToHex(bgEffective),
      blended: resolved.blended,
      hasBgImage: resolved.hasBgImage,
      unsupportedFill,
      fontSize: Math.round(fontSize * 10) / 10,
      fontWeight: weightNum,
      isLarge,
      ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
      aaThreshold,
      aaaThreshold,
      passAA,
      passAAA,
      status: unsupportedFill ? "unknown" : passAA ? "ok" : "fail",
    };
  }

  function scanPageContrast() {
    const all = document.querySelectorAll("*");
    const defaultCanvas = resolveDefaultCanvasColor();
    const paintContext = createPaintContext();
    const items = [];
    let checked = 0;
    let failing = 0;
    let truncated = false;
    let skippedGradient = 0;
    const unscanned = [];
    // Text in sections that the page has not shown yet
    let pending = 0;

    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (isUnscannedArea(el)) unscanned.push(el);
      if (truncated) continue;
      if (!hasOwnText(el)) continue;
      if (isDisabledControl(el)) continue;
      if (!isTextVisible(el)) {
        if (isRevealedLater(el, { opacity: true })) pending++;
        continue;
      }

      if (checked >= MAX_SCAN_TEXT_ELEMENTS) {
        truncated = true;
        continue;
      }

      const info = analyzeElement(el, paintContext, defaultCanvas);
      // Some fields hide their text and draw it in another element
      if (info.isInvisible) continue;
      if (info.unsupportedFill) {
        skippedGradient++;
        continue;
      }
      checked++;
      if (!info.passAA) {
        failing++;
        items.push({
          index: items.length,
          el,
          tag: info.tag,
          text: info.text,
          isFieldText: info.isFieldText,
          suggestion: info.suggestion,
          ratio: info.ratio,
          aaThreshold: info.aaThreshold,
          fgHex: info.fgHex,
          bgHex: info.bgHex,
          fontSize: info.fontSize,
          fontWeight: info.fontWeight,
          isLarge: info.isLarge,
          hasBgImage: info.hasBgImage,
        });
      }
    }

    // Worst contrast first
    items.sort((a, b) => a.ratio - b.ratio);
    items.forEach((item, idx) => {
      item.index = idx;
    });

    scannedItems = items;
    return {
      stats: {
        checked,
        failing,
        passing: checked - failing,
        truncated,
        ...describeUnscanned(unscanned),
        pending,
        skippedGradient,
      },
      issues: items.slice(0, 60).map((i) => ({
        index: i.index,
        tag: i.tag,
        text: i.text,
        isFieldText: i.isFieldText,
        suggestion: i.suggestion,
        ratio: i.ratio,
        aaThreshold: i.aaThreshold,
        fgHex: i.fgHex,
        bgHex: i.bgHex,
        fontSize: i.fontSize,
        fontWeight: i.fontWeight,
        isLarge: i.isLarge,
        hasBgImage: i.hasBgImage,
      })),
    };
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.4;
      }
      .grid {
        gap: 5px 10px;
        align-items: center;
      }
      .v {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .pill {
        padding: 2px 8px;
      }
      .outline {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid #1a7f37;
        background: rgba(26, 127, 55, 0.08);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .outline.is-fail {
        border-color: #cf222e;
        background: rgba(207, 34, 46, 0.12);
      }
      .ratio-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 8px;
        margin-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
      }
      .ratio-value {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 20px;
        font-weight: 800;
        color: #ffffff;
        letter-spacing: -0.02em;
      }
      .pills {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .swatch {
        display: inline-block;
        width: 15px;
        height: 15px;
        border-radius: 4px;
        border: 1px solid rgba(255, 255, 255, 0.4);
        flex-shrink: 0;
      }
      .note {
        grid-column: 1 / -1;
        margin-top: 4px;
        font-size: 11.5px;
        color: #e3b341;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    const layer = makeEl("div", "layer");
    outlineEl = makeEl("div", "outline");
    outlineEl.hidden = true;
    cardEl = makeEl("div", "card");
    cardEl.hidden = true;
    layer.append(outlineEl, cardEl);
    pulseLayer = makeEl("div", "layer");
    shell.mount(
      [layer, pulseLayer],
      joinParts(t("hudContrast", undefined, "Contrast"), t("hudHoverText", undefined, "Hover text"))
    );
  }

  function renderCard(info, x, y) {
    if (!cardEl || !outlineEl) return;

    const rect = info.el.getBoundingClientRect();
    outlineEl.classList.toggle("is-fail", !info.passAA);
    placeBox(outlineEl, addCoverage(info.el, rect), 2);
    outlineEl.hidden = false;

    const ratioRow = document.createElement("div");
    ratioRow.className = "ratio-row";

    const ratioVal = document.createElement("span");
    ratioVal.className = "ratio-value";
    ratioVal.textContent = info.unsupportedFill
      ? t("badgeNA", undefined, "N/A")
      : `${info.ratio.toFixed(2)} : 1`;

    const pills = document.createElement("span");
    pills.className = "pills";
    if (info.unsupportedFill) {
      pills.append(makePill(t("ccPatternFill", undefined, "Gradient / pattern fill"), "pill-warn"));
    } else {
      pills.append(
        makePill(
          info.passAA
            ? t("statAaPass", undefined, "AA Pass")
            : t("statAaFail", undefined, "AA Fail"),
          info.passAA ? "pill-ok" : "pill-err"
        ),
        makePill(
          info.passAAA
            ? t("ccAaaPass", undefined, "AAA Pass")
            : t("ccAaaFail", undefined, "AAA Fail"),
          info.passAAA ? "pill-ok" : "pill-warn"
        )
      );
    }
    ratioRow.append(ratioVal, pills);

    const grid = document.createElement("div");
    grid.className = "grid";

    const fgWrap = document.createDocumentFragment();
    const fgSwatch = document.createElement("span");
    fgSwatch.className = "swatch";
    fgSwatch.style.background = info.fgHex;
    fgWrap.append(fgSwatch, document.createTextNode(info.fgHex));
    addRow(grid, "Text", fgWrap);

    const bgWrap = document.createDocumentFragment();
    const bgSwatch = document.createElement("span");
    bgSwatch.className = "swatch";
    bgSwatch.style.background = info.bgHex;
    bgWrap.append(bgSwatch, document.createTextNode(info.bgHex));
    addRow(grid, t("cardBackground", undefined, "Background"), bgWrap);

    addRow(
      grid,
      t("cardFont", undefined, "Font"),
      document.createTextNode(
        `${info.fontSize}px · ${info.fontWeight} · ${info.isLarge ? t("ccLarge", undefined, "Large") : "Normal"}`
      )
    );
    addRow(
      grid,
      t("ccRequired", undefined, "Required"),
      document.createTextNode(`AA ≥ ${info.aaThreshold}:1 · AAA ≥ ${info.aaaThreshold}:1`)
    );
    if (info.suggestion) {
      const { hex, ratio } = info.suggestion;
      const wrap = document.createDocumentFragment();
      const swatch = makeEl("span", "swatch");
      swatch.style.background = hex;
      wrap.append(swatch, document.createTextNode(`${hex} · ${ratio.toFixed(2)}:1`));
      addRow(grid, t("ccPassesAa", undefined, "Passes AA"), wrap);
    }
    const sample = info.isFieldText
      ? t("ccFieldText", undefined, "text in the field")
      : `"${info.text}"`;
    addRow(grid, "Element", document.createTextNode(`<${info.tag}> ${sample}`));

    if (info.hasBgImage) {
      const note = document.createElement("div");
      note.className = "note";
      note.textContent = t(
        "ccOverImage",
        undefined,
        "Over an image, gradient or overlay. The actual ratio may differ."
      );
      grid.appendChild(note);
    }

    cardEl.replaceChildren(ratioRow, grid);
    cardEl.hidden = false;

    placeCard(cardEl, x, y);
  }

  function showOverlay(stack) {
    const target = stack.find((el) => hasOwnText(el) && isTextVisible(el));
    if (target && !isHiddenAtPointer(target, stack)) {
      activeEl = target;
      const paintContext = createPaintContext({ reuse: true });
      const { x, y } = hover.pointer;
      renderCard(analyzeElement(target, paintContext), x, y);
    } else if (activeEl) {
      hideOverlay();
    }
  }

  function hideOverlay() {
    activeEl = null;
    if (outlineEl) outlineEl.hidden = true;
    if (cardEl) cardEl.hidden = true;
  }

  function onScroll() {
    if (!enabled || !activeEl?.isConnected) return;
    const rect = activeEl.getBoundingClientRect();
    placeBox(outlineEl, addCoverage(activeEl, rect), 2);
  }

  function focusIssue(index) {
    pulser.focus(scannedItems[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      return;
    }
    enabled = true;
    ensureHost();

    hover.start();
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll, { passive: true });
  }

  function disable() {
    enabled = false;
    shell.unmount();
    hover.stop();
    pulser.cancel();
    hideOverlay();

    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onScroll);

    scannedItems = [];
    backdropCache = { at: Number.NEGATIVE_INFINITY, list: [] };
    return getStatus();
  }

  function getStatus() {
    if (!enabled) {
      return {
        enabled: false,
        stats: { checked: 0, failing: 0, passing: 0, unscanned: 0, skippedGradient: 0 },
        issues: [],
      };
    }
    const { stats, issues } = scanPageContrast();
    return { enabled: true, stats, issues };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (
      message?.type === "CC_GET_STATUS" ||
      (message?.type === "CC_SET_ENABLED" && message.enabled)
    ) {
      if (message.enabled) enable();
      if (!enabled) {
        sendResponse(getStatus());
        return false;
      }
      (async () => {
        await loadBackgroundSizes();
        sendResponse(getStatus());
      })();
      return true;
    }
    if (message?.type === "CC_SET_ENABLED") {
      sendResponse(disable());
      return false;
    }
    if (message?.type === "CC_FOCUS_ISSUE") {
      if (enabled) focusIssue(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
