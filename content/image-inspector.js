(() => {
  const INSTANCE_KEY = "__pageBenchImageInspector";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    dashedEdge,
    addRow,
    createHover,
    createPulser,
    createShell,
    getBackgroundAreas,
    hidesContentBehind,
    imageSizes,
    isElementVisible,
    isRevealedLater,
    describeUnscanned,
    isUnscannedArea,
    joinParts,
    loadImageSize,
    loadImageSizes,
    makeEl,
    makePill,
    placeBox,
    placeCard,
    readBackgroundLayers,
    splitTopLevel,
    t,
    addCoverage,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "image-inspector";
  const SKIP_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "META",
    "LINK",
    "HEAD",
    "TITLE",
    "NOSCRIPT",
    "BR",
    "WBR",
    "TEMPLATE",
  ]);

  let enabled = false;
  let outlineEl = null;
  let cardEl = null;
  let pulseLayer = null;

  let activeTarget = null; // { kind: "img" | "bg", el, src, bgCount }
  let suppressedTitles = []; // [{ el, value }]
  let currentRequestToken = 0;
  let currentItems = [];
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showOverlay,
    onLeave: hideOverlay,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "img",
    title: t("toolImageName", undefined, "Image Inspector"),
    accent: "#a371f7",
    card: {
      width: 360,
      keyWidth: 96,
      pill: {
        background: "rgba(130, 80, 223, 0.3)",
        color: "#d2a8ff",
        border: "rgba(210, 168, 255, 0.35)",
      },
    },
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
    pad: 2,
  });

  // In-memory cache for fetched image metadata (url -> { size, contentType, source, tooLarge })
  const metaCache = new Map();
  // In-memory cache for CSS background-image intrinsic dimensions (url -> { width, height, failed })

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return null;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatRatio(w, h) {
    if (!w || !h) return "—";
    const r = w / h;
    const known = [
      [1, "1:1"],
      [4 / 3, "4:3"],
      [3 / 2, "3:2"],
      [16 / 9, "16:9"],
      [16 / 10, "16:10"],
      [21 / 9, "21:9"],
      [3 / 4, "3:4"],
      [2 / 3, "2:3"],
      [9 / 16, "9:16"],
    ];
    for (const [target, label] of known) {
      if (Math.abs(r - target) / target < 0.03) {
        return label;
      }
    }
    return `${r.toFixed(2)}:1`;
  }

  // How the file size was found. Other values, such as "Content-Length", stay as they are.
  const SIZE_SOURCES = {
    cache: t("imgSizeCache", undefined, "cache"),
    encoded: t("imgSizeEncoded", undefined, "encoded"),
    transfer: t("imgSizeTransfer", undefined, "transfer"),
    decoded: t("imgSizeDecoded", undefined, "decoded"),
  };
  const LOADING = t("cardLoading", undefined, "Loading…");

  function extractFilename(src) {
    if (!src) return t("imgNoSrc", undefined, "(no src)");
    if (src.startsWith("data:")) {
      const mimeMatch = /^data:([^;,]+)/i.exec(src);
      const mime = mimeMatch ? mimeMatch[1] : "data URI";
      return `inline (${mime})`;
    }
    if (src.startsWith("blob:")) {
      return t("imgBlob", undefined, "blob image");
    }
    try {
      const u = new URL(src, document.baseURI);
      const segs = u.pathname.split("/").filter(Boolean);
      const raw = segs.length > 0 ? segs[segs.length - 1] : u.hostname;
      return decodeURIComponent(raw);
    } catch {
      return src.split("/").pop() || src;
    }
  }

  function inferFormat(src, contentType) {
    if (contentType) {
      const ct = contentType.toLowerCase();
      if (ct.includes("svg")) return "SVG";
      if (ct.includes("webp")) return "WEBP";
      if (ct.includes("avif")) return "AVIF";
      if (ct.includes("png")) return "PNG";
      if (ct.includes("jpeg") || ct.includes("jpg")) return "JPEG";
      if (ct.includes("gif")) return "GIF";
      if (ct.includes("icon") || ct.includes("ico")) return "ICO";
    }
    if (src?.startsWith("data:image/")) {
      const m = /^data:image\/([a-z0-9+.-]+)/i.exec(src);
      if (m) return m[1].replace("+xml", "").toUpperCase();
    }
    const clean = (src || "").split(/[?#]/)[0].toLowerCase();
    const extMatch = /\.([a-z0-9]{2,5})$/.exec(clean);
    if (extMatch) {
      const ext = extMatch[1].toUpperCase();
      return ext === "JPG" ? "JPEG" : ext;
    }
    return "IMG";
  }

  const SUPPORTED_IMAGE_TYPES = new Set([
    "image/apng",
    "image/avif",
    "image/bmp",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/svg+xml",
    "image/vnd.microsoft.icon",
    "image/webp",
    "image/x-icon",
  ]);
  const RESOLUTION_UNITS = { dppx: 1, x: 1, dpi: 1 / 96, dpcm: 2.54 / 96 };

  // The option that Chrome uses: the first one, by resolution, that is enough for the screen
  function pickImageSetOption(layer) {
    const inner = /^(?:-webkit-)?image-set\((.*)\)$/is.exec(layer)?.[1];
    if (inner === undefined) return null;
    const options = splitTopLevel(inner).map((text) => {
      const rest = text.replace(/^(?:url\([^"')]*\)|(?:[\w-]+\()?"(?:\\.|[^"\\])*"\)?)/i, "");
      const res = /(\d*\.?\d+)(dppx|dpcm|dpi|x)\b/i.exec(rest);
      return {
        text,
        type: /type\("([^"]*)"\)/i.exec(rest)?.[1] ?? "",
        density: res ? Number(res[1]) * RESOLUTION_UNITS[res[2].toLowerCase()] : 1,
      };
    });
    const usable = options
      .filter(({ type }) => !type || SUPPORTED_IMAGE_TYPES.has(type.toLowerCase()))
      .sort((a, b) => a.density - b.density);
    const dpr = window.devicePixelRatio || 1;
    return usable.find((o) => o.density >= dpr) ?? usable.at(-1) ?? null;
  }

  // One entry for each background layer with an image file: { url, density }
  function getBackgroundLayers(bgValue) {
    if (!bgValue?.includes("url(")) return [];
    const layers = [];
    for (const layer of splitTopLevel(bgValue)) {
      const option = pickImageSetOption(layer);
      const [url] = extractBackgroundUrls(option?.text ?? layer);
      if (url) layers.push({ url, density: option?.density || 1 });
    }
    return layers;
  }

  function extractBackgroundUrls(bgValue) {
    if (!bgValue || bgValue === "none" || !bgValue.includes("url(")) {
      return [];
    }

    const urls = [];
    // Parse url(...) safely, supporting double-quoted, single-quoted, and unquoted URLs (including data URIs)
    const regex = /url\(\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^)'"]+))\s*\)/gi;
    for (const match of bgValue.matchAll(regex)) {
      const raw = (match[1] ?? match[2] ?? match[3] ?? "").trim();
      if (!raw || raw.startsWith("#")) continue; // ignore SVG fragment-only references
      const unescaped = raw.replace(/\\(['"()\\ ])/g, "$1");
      if (unescaped.startsWith("data:") || unescaped.startsWith("blob:")) {
        urls.push(unescaped);
      } else {
        try {
          urls.push(new URL(unescaped, document.baseURI).href);
        } catch {
          urls.push(unescaped);
        }
      }
    }
    return urls;
  }

  function getDataUriSize(src) {
    if (!src?.startsWith("data:")) return null;
    const commaIdx = src.indexOf(",");
    if (commaIdx === -1) return null;
    const header = src.slice(5, commaIdx);
    const body = src.slice(commaIdx + 1);
    if (/;base64/i.test(header)) {
      const clean = body.replace(/\s+/g, "");
      const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
      return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
    }
    try {
      return new TextEncoder().encode(decodeURIComponent(body)).byteLength;
    } catch {
      return new TextEncoder().encode(body).byteLength;
    }
  }

  function getLatestPerfEntry(url) {
    if (!url || !performance?.getEntriesByName) return null;
    const entries = performance.getEntriesByName(url, "resource");
    if (!entries || entries.length === 0) return null;
    return entries[entries.length - 1];
  }

  function getPerformanceSize(url) {
    const entry = getLatestPerfEntry(url);
    if (!entry) return null;
    const contentType = entry.contentType || null;
    if (entry.encodedBodySize > 0) {
      return {
        size: entry.encodedBodySize,
        contentType,
        source: entry.transferSize === 0 ? "cache" : "encoded",
      };
    }
    if (entry.transferSize > 0) {
      return { size: entry.transferSize, contentType, source: "transfer" };
    }
    if (entry.decodedBodySize > 0) {
      return { size: entry.decodedBodySize, contentType, source: "decoded" };
    }
    return null;
  }

  function getCacheStatus(url) {
    if (!url)
      return { label: t("commonUnknown", undefined, "Unknown"), variant: "pill-muted", short: "" };
    if (url.startsWith("data:")) {
      return {
        label: t("imgInline", undefined, "Inline (data URI)"),
        variant: "pill-muted",
        short: "inline",
      };
    }
    if (url.startsWith("blob:")) {
      return {
        label: t("imgInMemory", undefined, "In-memory (blob)"),
        variant: "pill-muted",
        short: "blob",
      };
    }

    const entry = getLatestPerfEntry(url);
    if (!entry) {
      return { label: t("commonUnknown", undefined, "Unknown"), variant: "pill-muted", short: "" };
    }

    // Modern Chrome exposes responseStatus on PerformanceResourceTiming
    if (entry.responseStatus === 304) {
      return {
        label: t("imgCache304", undefined, "Yes (revalidated 304)"),
        variant: "pill-ok",
        short: "304 cache",
      };
    }

    if (entry.transferSize === 0 && (entry.encodedBodySize > 0 || entry.decodedBodySize > 0)) {
      return {
        label: t("imgCacheBrowser", undefined, "Yes (browser cache)"),
        variant: "pill-ok",
        short: t("commonCached", undefined, "cached"),
      };
    }

    if (
      entry.transferSize > 0 &&
      entry.encodedBodySize > 0 &&
      entry.transferSize < entry.encodedBodySize &&
      entry.transferSize <= 350
    ) {
      return {
        label: t("imgCacheRevalidated", undefined, "Yes (revalidated)"),
        variant: "pill-ok",
        short: t("commonCached", undefined, "cached"),
      };
    }

    if (entry.transferSize > 0) {
      return {
        label: t("imgCacheNo", undefined, "No (network)"),
        variant: "pill-muted",
        short: t("commonNetwork", undefined, "network"),
      };
    }

    // Cross-origin without Timing-Allow-Origin zeroes out all byte fields
    if (entry.transferSize === 0 && entry.encodedBodySize === 0 && entry.decodedBodySize === 0) {
      return {
        label: t("imgCacheCrossOrigin", undefined, "Unknown (cross-origin)"),
        variant: "pill-muted",
        short: "",
      };
    }

    return { label: t("commonUnknown", undefined, "Unknown"), variant: "pill-muted", short: "" };
  }

  async function resolveImageMeta(url) {
    if (!url) return { size: null, contentType: null, source: null };

    if (url.startsWith("data:")) {
      const mimeMatch = /^data:([^;,]+)/i.exec(url);
      return {
        size: getDataUriSize(url),
        contentType: mimeMatch ? mimeMatch[1] : null,
        source: "inline",
      };
    }

    const perf = getPerformanceSize(url);
    if (perf && perf.size > 0 && perf.contentType) {
      return { size: perf.size, contentType: perf.contentType, source: perf.source };
    }

    if (metaCache.has(url)) {
      const cached = metaCache.get(url);
      if (perf && perf.size > 0 && cached.size == null) {
        return { ...cached, size: perf.size, source: perf.source };
      }
      return cached;
    }

    try {
      const res = await chrome.runtime.sendMessage({
        type: "FETCH_IMAGE_META",
        url,
      });
      const meta = {
        size: perf?.size ?? res?.size ?? null,
        contentType: perf?.contentType || res?.contentType || null,
        source: perf?.size ? perf.source : (res?.source ?? null),
        tooLarge: Boolean(res?.tooLarge),
      };
      metaCache.set(url, meta);
      return meta;
    } catch {
      return perf
        ? { size: perf.size, contentType: perf.contentType, source: perf.source }
        : { size: null, contentType: null, source: null };
    }
  }

  // WHATWG srcset parser (preserves commas inside URLs such as Cloudinary transforms).
  // Returns { url, width } for each candidate. The width is 0 without a "w" descriptor.
  function parseSrcset(srcset) {
    const candidates = [];
    if (!srcset?.trim()) return candidates;
    const str = srcset.trim();
    let i = 0;
    const len = str.length;
    while (i < len) {
      while (i < len && /[\s,]/.test(str[i])) i++;
      if (i >= len) break;
      const urlStart = i;
      while (i < len && !/\s/.test(str[i])) i++;
      const urlToken = str.slice(urlStart, i);
      candidates.push({ url: urlToken.replace(/,+$/, ""), width: 0 });
      // If URL ends with a comma (no descriptor), continue to next candidate
      if (urlToken.endsWith(",")) continue;
      const descriptorStart = i;
      // Otherwise consume optional descriptor up to next comma
      let parenDepth = 0;
      while (i < len) {
        const ch = str[i];
        if (ch === "(") parenDepth++;
        else if (ch === ")" && parenDepth > 0) parenDepth--;
        else if (ch === "," && parenDepth === 0) {
          i++;
          break;
        }
        i++;
      }
      const width = /(?:^|\s)(\d+)w\b/.exec(str.slice(descriptorStart, i));
      if (width) candidates.at(-1).width = Number(width[1]);
    }
    return candidates;
  }

  // The candidates of the srcset that the browser used, from the <img> or a <source>
  function getUsedCandidates(el) {
    const picture = Element.prototype.closest.call(el, "picture");
    const sources = picture ? [...picture.querySelectorAll("source[srcset]"), el] : [el];
    for (const source of sources) {
      const candidates = parseSrcset(source.getAttribute("srcset"));
      const used = candidates.find(({ url }) => {
        try {
          return new URL(url, document.baseURI).href === el.currentSrc;
        } catch {
          return false;
        }
      });
      if (used) return { candidates, used };
    }
    return null;
  }

  // True if "sizes" promises much more space than the image has, so that the browser loads a file
  // that is larger than necessary. The natural width of such an image is the value of "sizes".
  function hasWrongSizes(el, pictureW, pictureH, objectFit) {
    if (!el.complete || !el.naturalWidth || !el.naturalHeight || pictureW <= 0) return false;
    if (/^\s*auto\b/i.test(el.getAttribute("sizes") || "")) return false;
    const found = getUsedCandidates(el);
    if (!found?.used.width) return false;
    const coverW = (pictureH * el.naturalWidth) / el.naturalHeight;
    const neededW = objectFit === "cover" ? Math.max(pictureW, coverW) : pictureW;
    if (el.naturalWidth < neededW * 1.5 || el.naturalWidth - neededW < 100) return false;
    const neededPixels = neededW * (window.devicePixelRatio || 1);
    return found.candidates.some(
      ({ width }) => width >= neededPixels && width < found.used.width * 0.8
    );
  }

  // True if the space of the image is unknown until its file is loaded
  function lacksReservedSpace(el, computed) {
    if (el.getAttribute("width") && el.getAttribute("height")) return false;
    if (computed.position === "absolute" || computed.position === "fixed") return false;
    if (computed.aspectRatio !== "auto") return false;
    const getHeight = (node) => node?.computedStyleMap?.().get("height")?.toString() ?? "";
    if (getHeight(el) !== "auto") return false;
    const box = Element.prototype.closest.call(el, "picture")?.parentElement ?? el.parentElement;
    return !/px$/.test(getHeight(box)) && window.getComputedStyle(box).aspectRatio === "auto";
  }

  // Hints about the loading. level "warn" counts as an issue, "info" does not.
  function getLoadingHints(el, rect, { isLazy, isSvg, computed, pictureW, pictureH, objectFit }) {
    const hints = [];
    const top = rect.top + window.scrollY;
    const isInFirstView =
      top < window.innerHeight * 0.9 && rect.left < window.innerWidth && rect.right > 0;
    const isLarge = rect.width * rect.height > 40000;
    if (el.loading === "lazy" && isInFirstView && isLarge && window.scrollX === 0) {
      hints.push({
        label: t("labelLazyFirstView", undefined, "Lazy in first view"),
        level: "warn",
      });
    }
    if (!isSvg && hasWrongSizes(el, pictureW, pictureH, objectFit)) {
      hints.push({ label: t("labelWrongSizes", undefined, "Wrong sizes"), level: "warn" });
    }
    if (lacksReservedSpace(el, computed))
      hints.push({ label: t("labelNoDimensions", undefined, "No dimensions"), level: "warn" });
    const isDataUrl = (el.currentSrc || "").startsWith("data:");
    if (!isLazy && !isDataUrl && top > window.innerHeight * 2) {
      hints.push({ label: t("labelNotLazy", undefined, "Not lazy"), level: "info" });
    }
    return hints;
  }

  function detectJsLazyHints(el, kind) {
    const hints = [];
    const attrs =
      kind === "img"
        ? ["data-src", "data-srcset", "data-lazy", "data-lazy-src", "data-original"]
        : ["data-bg", "data-bg-src", "data-background", "data-lazy-bg", "data-lazy"];

    for (const attr of attrs) {
      if (el.hasAttribute(attr)) {
        hints.push(attr);
      }
    }

    const className = typeof el.className === "string" ? el.className : "";
    if (/\blazy(?:load|loaded|loading|-load|-bg|-img)?\b/i.test(className)) {
      hints.push(t("imgLazyClass", undefined, "lazy class"));
    }
    return hints;
  }

  function computeScaleInfo({
    isSvg,
    naturalW,
    naturalH,
    renderedW,
    renderedH,
    dpr,
    complete,
    failed,
    fitMode = "fill",
    isTiled = false,
    isSprite = false,
    isDeferredLazy = false,
  }) {
    if (isSvg) {
      return { status: "ok", label: t("imgVector", undefined, "Vector (SVG)") };
    }
    if (isDeferredLazy) {
      return { status: "muted", label: t("imgDeferred", undefined, "Lazy (deferred)") };
    }
    if (isTiled) {
      return { status: "ok", label: t("imgTiled", undefined, "Tiled pattern") };
    }
    if (isSprite) {
      return { status: "ok", label: t("imgSprite", undefined, "CSS sprite") };
    }
    if (!complete) {
      return { status: "muted", label: LOADING };
    }
    if (failed || naturalW === 0) {
      return { status: "err", label: t("cardUnavailable", undefined, "Unavailable") };
    }
    if (renderedW <= 0 || renderedH <= 0) {
      return { status: "muted", label: t("imgHidden", undefined, "Hidden") };
    }

    const neededW = renderedW * dpr;
    const neededH = renderedH * dpr;
    const wScale = naturalW / neededW;
    const hScale = naturalH / neededH;
    // For cover, the tighter axis determines actual pixel density; for contain/fill, use the limiting fit
    const scale = fitMode === "cover" ? Math.min(wScale, hScale) : Math.max(wScale, hScale);

    if (scale < 0.85) {
      const issue = t("labelUpscaled", undefined, "Upscaled");
      return { status: "warn", issue, label: `${issue} (${(1 / scale).toFixed(1)}×)` };
    }
    if (scale > 2.0 && naturalW * naturalH > 150000) {
      const issue = t("labelOversized", undefined, "Oversized");
      return { status: "warn", issue, label: `${issue} (${scale.toFixed(1)}×)` };
    }
    return {
      status: "ok",
      label: `Optimal (${scale.toFixed(1)}× @${dpr.toFixed(dpr % 1 === 0 ? 0 : 1)}x)`,
    };
  }

  function restoreSuppressedTitles() {
    if (suppressedTitles.length === 0) return;
    for (const { el, value } of suppressedTitles) {
      if (el?.isConnected && !el.hasAttribute("title")) {
        el.setAttribute("title", value);
      }
    }
    suppressedTitles = [];
  }

  function getOriginalTitle(el) {
    for (const entry of suppressedTitles) {
      if (entry.el === el) return entry.value;
    }
    return el.hasAttribute("title") ? el.getAttribute("title") : null;
  }

  function resolveTitleInfo(el) {
    const own = getOriginalTitle(el);
    if (own !== null) {
      return { hasAttr: true, value: own, source: "element" };
    }
    let parent = el.parentElement;
    while (parent && parent !== document.documentElement) {
      const val = getOriginalTitle(parent);
      if (val !== null && val !== "") {
        return {
          hasAttr: true,
          value: val,
          source: `<${parent.tagName.toLowerCase()}>`,
        };
      }
      parent = parent.parentElement;
    }
    return { hasAttr: false, value: null, source: "" };
  }

  function suppressTitlesFor(el, hitStack = []) {
    restoreSuppressedTitles();
    const toSuppress = new Set();

    // Target element and its ancestors (native tooltips inherit from ancestors)
    let node = el;
    while (node && node !== document.documentElement) {
      toSuppress.add(node);
      node = node.parentElement;
    }

    // Any elements sitting over the target at the cursor position (e.g. link scrims)
    for (const hit of hitStack) {
      if (hit?.closest?.(`[${HOST_ATTR}]`)) continue;
      if (hit) toSuppress.add(hit);
    }

    for (const candidate of toSuppress) {
      if (candidate.hasAttribute?.("title")) {
        suppressedTitles.push({
          el: candidate,
          value: candidate.getAttribute("title"),
        });
        candidate.removeAttribute("title");
      }
    }
  }

  // The part of the page that a background image fills. Without repetition, it can be much smaller
  // than its element.
  function getBackgroundRect({ el, src }) {
    const style = window.getComputedStyle(el);
    const index = readBackgroundLayers(style).findIndex(({ url }) => url === src);
    const box = el.getBoundingClientRect();
    if (index < 0) return box;
    // The background of the page has no end, so it counts up to the edges of the page and the window
    const root = document.documentElement;
    const page = root.getBoundingClientRect();
    const area = getBackgroundAreas(el, style)[index];
    const left = Math.max(area.left, Math.min(page.left, 0));
    const top = Math.max(area.top, Math.min(page.top, 0));
    const right = Math.min(area.right, Math.max(page.right, root.clientWidth));
    const bottom = Math.min(area.bottom, Math.max(page.bottom, root.clientHeight));
    return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : box;
  }

  function analyzeTarget(target, bgDimsOverride = null) {
    const { kind, el, src, density = 1, bgCount = 1 } = target;
    const rect = el.getBoundingClientRect();
    const renderedW = Math.round(rect.width);
    const renderedH = Math.round(rect.height);
    const dpr = window.devicePixelRatio || 1;
    const isSvg = /\.svg(?:[?#]|$)/i.test(src) || /^data:image\/svg\+xml/i.test(src);

    const computed = window.getComputedStyle(el);
    const cache = getCacheStatus(src);
    const jsLazyHints = detectJsLazyHints(el, kind);
    const titleInfo = resolveTitleInfo(el);

    if (kind === "img") {
      const srcsetAttr = el.getAttribute("srcset") || "";
      const srcsetCount = parseSrcset(srcsetAttr).length;
      const sizesAttr = el.getAttribute("sizes") || "";
      const pictureEl = Element.prototype.closest.call(el, "picture");
      const pictureSources = pictureEl ? pictureEl.querySelectorAll("source").length : 0;
      const hasPictureSrcset = Boolean(
        pictureEl &&
          Array.from(pictureEl.querySelectorAll("source")).some((s) => s.getAttribute("srcset"))
      );
      const responsive = srcsetCount > 0 || hasPictureSrcset;
      // Use true unscaled pixel dimensions from detached probe when srcset/picture density-corrects naturalWidth
      const probedDims = responsive ? bgDimsOverride || imageSizes.get(src) || null : null;
      const naturalW =
        probedDims && !probedDims.failed && probedDims.width > 0
          ? probedDims.width
          : el.naturalWidth;
      const naturalH =
        probedDims && !probedDims.failed && probedDims.height > 0
          ? probedDims.height
          : el.naturalHeight;
      const objectFit = computed.objectFit || "fill";
      const loadingAttr = el.getAttribute("loading");
      const loading = loadingAttr || "eager";
      const decoding = el.getAttribute("decoding") || "auto";
      const fetchPriority = el.getAttribute("fetchpriority") || "";
      const hasAltAttr = el.hasAttribute("alt");
      const altText = hasAltAttr ? el.getAttribute("alt") : null;
      const isLazy = loadingAttr === "lazy" || jsLazyHints.length > 0;
      const rawSrcAttr = (el.getAttribute("src") || "").trim();
      const loadedSrc = el.currentSrc || src || "";
      const isDeferredLazy =
        jsLazyHints.length > 0 &&
        ((!rawSrcAttr && !loadedSrc) ||
          (rawSrcAttr.startsWith("data:") && naturalW <= 2 && naturalH <= 2) ||
          (el.complete && naturalW === 0 && !loadedSrc));

      // The picture fills the content box, without padding and border
      const px = (value) => Number.parseFloat(value) || 0;
      const insetW =
        px(computed.paddingLeft) +
        px(computed.paddingRight) +
        px(computed.borderLeftWidth) +
        px(computed.borderRightWidth);
      const insetH =
        px(computed.paddingTop) +
        px(computed.paddingBottom) +
        px(computed.borderTopWidth) +
        px(computed.borderBottomWidth);
      const pictureW = Math.max(0, renderedW - insetW);
      const pictureH = Math.max(0, renderedH - insetH);

      // With "none" the picture keeps its own size. "scale-down" does the same if the picture
      // fits into the box, otherwise it works like "contain".
      const fitsBox = el.naturalWidth <= pictureW && el.naturalHeight <= pictureH;
      const keepsOwnSize = objectFit === "none" || (objectFit === "scale-down" && fitsBox);
      const hasBox = pictureW > 0 && pictureH > 0;

      const scale = computeScaleInfo({
        isSvg,
        naturalW,
        naturalH,
        renderedW: keepsOwnSize && hasBox ? el.naturalWidth : pictureW,
        renderedH: keepsOwnSize && hasBox ? el.naturalHeight : pictureH,
        dpr,
        complete: el.complete,
        failed: el.complete && naturalW === 0,
        fitMode: objectFit,
        isDeferredLazy,
      });

      let distorted = false;
      if (
        !isSvg &&
        !isDeferredLazy &&
        naturalW > 0 &&
        naturalH > 0 &&
        pictureW > 0 &&
        pictureH > 0 &&
        (objectFit === "fill" || objectFit === "")
      ) {
        const natR = naturalW / naturalH;
        const renR = pictureW / pictureH;
        if (Math.abs(natR - renR) / natR > 0.12) {
          distorted = true;
        }
      }

      let issue = "";
      if (!isDeferredLazy && naturalW === 0 && el.complete)
        issue = t("labelBroken", undefined, "Broken");
      else if (scale.status === "warn") issue = scale.issue;
      else if (distorted) issue = t("labelDistorted", undefined, "Distorted");
      else if (!hasAltAttr) issue = t("labelNoAlt", undefined, "No alt");
      const hints = getLoadingHints(el, rect, {
        isLazy,
        isSvg,
        computed,
        pictureW,
        pictureH,
        objectFit,
      });

      return {
        kind: "img",
        hints,
        src,
        bgCount: 1,
        filename: extractFilename(src),
        isSvg,
        renderedW,
        renderedH,
        naturalW,
        naturalH,
        scaleStatus: scale.status,
        scaleLabel: scale.label,
        distorted,
        cache,
        loadingAttr,
        loading,
        decoding,
        fetchPriority,
        isLazy,
        jsLazyHints,
        responsive,
        srcsetCount,
        sizesAttr,
        inPicture: Boolean(pictureEl),
        pictureSources,
        objectFit,
        hasAltAttr,
        altText,
        titleInfo,
        issue,
      };
    }

    // CSS background-image
    const cachedDims = bgDimsOverride || imageSizes.get(src) || null;
    const naturalW = cachedDims?.width || 0;
    const naturalH = cachedDims?.height || 0;
    const dimsComplete = Boolean(cachedDims);
    const dimsFailed = Boolean(cachedDims?.failed);

    const bgSize = computed.backgroundSize || "auto";
    const bgRepeat = computed.backgroundRepeat || "repeat";
    const bgPosition = computed.backgroundPosition || "";
    const isResponsiveBg = bgSize === "cover" || bgSize === "contain" || bgSize.includes("%");
    const isAutoBgSize = bgSize === "auto" || bgSize === "auto auto";
    // Only treat as tiled pattern when the tile is actually smaller than the rendered box
    const isTiledBg =
      !isResponsiveBg &&
      isAutoBgSize &&
      bgRepeat !== "no-repeat" &&
      naturalW > 0 &&
      naturalH > 0 &&
      (naturalW < renderedW * 0.9 || naturalH < renderedH * 0.9);
    // CSS sprites use non-zero pixel background-position offsets with auto size and natural dims larger than the box
    const posTokens = (bgPosition || "").trim().split(/\s+/);
    const hasOffsetPos = posTokens.some((tok) => {
      const m = /^(-?\d+(?:\.\d+)?)px$/i.exec(tok);
      return m !== null && Number.parseFloat(m[1]) !== 0;
    });
    const isSpriteBg =
      !isResponsiveBg &&
      isAutoBgSize &&
      hasOffsetPos &&
      naturalW > 0 &&
      naturalH > 0 &&
      (naturalW > renderedW * 1.5 || naturalH > renderedH * 1.5);
    const isLazy = jsLazyHints.length > 0;

    // With "auto" the image keeps its own size. With a fixed background-size such as "50px" or
    // "50px 20px", that size counts, not the box.
    let drawnW = renderedW;
    let drawnH = renderedH;
    if (isAutoBgSize && naturalW > 0 && naturalH > 0) {
      drawnW = naturalW / density;
      drawnH = naturalH / density;
    }
    const fixedSize = /^(\d+(?:\.\d+)?)px(?: (?:(\d+(?:\.\d+)?)px|auto))?$/.exec(bgSize);
    if (fixedSize && naturalW > 0 && naturalH > 0) {
      drawnW = Number(fixedSize[1]);
      drawnH = fixedSize[2] ? Number(fixedSize[2]) : (drawnW * naturalH) / naturalW;
    }

    const scale = computeScaleInfo({
      isSvg,
      naturalW,
      naturalH,
      renderedW: drawnW,
      renderedH: drawnH,
      dpr,
      complete: dimsComplete,
      failed: dimsFailed,
      fitMode: bgSize === "cover" ? "cover" : bgSize === "contain" ? "contain" : "fill",
      isTiled: isTiledBg,
      isSprite: isSpriteBg,
    });

    let issue = "";
    if (dimsFailed) issue = t("labelBroken", undefined, "Broken");
    else if (scale.status === "warn") issue = scale.issue;

    const drawn = getBackgroundRect(target);
    return {
      kind: "bg",
      hints: [],
      src,
      bgCount,
      filename: extractFilename(src),
      isSvg,
      renderedW: Math.round(drawn.width),
      renderedH: Math.round(drawn.height),
      naturalW,
      naturalH,
      scaleStatus: scale.status,
      scaleLabel: scale.label,
      distorted: false,
      cache,
      loadingAttr: null,
      loading: "css-bg",
      decoding: "",
      fetchPriority: "",
      isLazy,
      jsLazyHints,
      responsive: isResponsiveBg,
      srcsetCount: 0,
      sizesAttr: "",
      inPicture: false,
      pictureSources: 0,
      bgSize,
      bgRepeat,
      bgPosition,
      hasAltAttr: true,
      altText: null,
      titleInfo,
      issue,
    };
  }

  // A lazy image that is not loaded yet. A probe would download a file the page may never use.
  function isPendingImage(target) {
    return target.kind === "img" && !target.el.currentSrc;
  }

  function needsDimensionProbe(target) {
    if (!target?.src) return false;
    if (/\.svg(?:[?#]|$)/i.test(target.src) || /^data:image\/svg\+xml/i.test(target.src)) {
      return false;
    }
    if (target.kind === "bg") return true;
    if (target.kind !== "img") return false;
    const el = target.el;
    if (el.getAttribute("srcset")) return true;
    const pictureEl = Element.prototype.closest.call(el, "picture");
    return Boolean(
      pictureEl &&
        Array.from(pictureEl.querySelectorAll("source")).some((s) => s.getAttribute("srcset"))
    );
  }

  function collectRawImageTargets() {
    const items = [];
    const unscanned = [];
    // Images in sections that the page has not shown yet
    let pending = 0;

    // 1. All visible <img> elements
    for (const img of document.querySelectorAll("img")) {
      if (!isElementVisible(img, { ownBox: true })) {
        if (isRevealedLater(img)) pending++;
        continue;
      }
      const src = img.currentSrc || img.getAttribute("src") || "";
      items.push({ kind: "img", el: img, src, bgCount: 1 });
    }

    // 2. Visible elements with CSS background-image url(...) + count unscanned shadow roots / iframes
    const allEls = document.querySelectorAll("*");
    for (let i = 0; i < allEls.length; i++) {
      const el = allEls[i];
      if (isUnscannedArea(el)) unscanned.push(el);
      if (SKIP_TAGS.has(el.tagName) || el.tagName === "IMG") continue;
      if (el.closest(`[${HOST_ATTR}]`)) continue;

      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const layers = getBackgroundLayers(style.backgroundImage);
      if (layers.length === 0) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      items.push({
        kind: "bg",
        el,
        src: layers[0].url,
        density: layers[0].density,
        bgCount: layers.length,
      });
    }

    return { items, unscanned, pending };
  }

  function serializeCollectedImages({ items, unscanned, pending }) {
    currentItems = items;

    let responsive = 0;
    let issues = 0;
    const serialized = items.map((target, index) => {
      const info = analyzeTarget(target);
      const unprobed = needsDimensionProbe(target) && !imageSizes.has(target.src);
      // Without the real size, "Upscaled" and "Oversized" would only be a guess
      if (unprobed && info.scaleStatus === "warn") {
        info.issue = info.distorted
          ? t("labelDistorted", undefined, "Distorted")
          : info.hasAltAttr
            ? ""
            : t("labelNoAlt", undefined, "No alt");
      }
      if (info.responsive) responsive++;
      const hints = info.hints.filter(({ label }) => label !== info.issue);
      if (info.issue || hints.some(({ level }) => level === "warn")) issues++;
      return {
        index,
        kind: info.kind,
        filename: info.filename,
        renderedW: info.renderedW,
        renderedH: info.renderedH,
        naturalW: info.naturalW,
        naturalH: info.naturalH,
        responsive: info.responsive,
        inPicture: info.inPicture,
        lazy: info.isLazy,
        cacheState: info.cache.short,
        missingAlt: info.kind === "img" && !info.hasAltAttr,
        issue: info.issue,
        hints,
        unprobed,
      };
    });

    return {
      images: serialized,
      stats: {
        total: items.length,
        responsive,
        issues,
        ...describeUnscanned(unscanned),
        pending,
      },
    };
  }

  function collectImagesSummary() {
    return serializeCollectedImages(collectRawImageTargets());
  }

  async function collectImagesSummaryAsync() {
    const found = collectRawImageTargets();
    const { items } = found;
    // Probe real unscaled pixel dimensions for srcset/<picture> and CSS background images before building the list
    const urlsToProbe = new Set();
    for (const target of items) {
      if (!needsDimensionProbe(target) || isPendingImage(target)) continue;
      if (imageSizes.has(target.src)) continue;
      urlsToProbe.add(target.src);
      if (urlsToProbe.size >= 50) break;
    }
    await loadImageSizes(urlsToProbe);
    return serializeCollectedImages(found);
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.4;
      }
      .card-head {
        align-items: flex-start;
      }
      .outline {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid #8250df;
        background: rgba(130, 80, 223, 0.10);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
        z-index: 2147483646;
      }
      .outline.is-bg {
        ${dashedEdge("#0969da").trim()}
        background: rgba(9, 105, 218, 0.08);
      }
      .head-pills {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
        padding-top: 1px;
      }
      .filename {
        flex: 1 1 auto;
        min-width: 0;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13.5px;
        font-weight: 700;
        color: #ffffff;
        white-space: normal;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
      .pill-bg {
        background: rgba(9, 105, 218, 0.28);
        color: #79c0ff;
        border-color: rgba(121, 192, 255, 0.38);
      }
      .pill-info {
        background: rgba(56, 139, 253, 0.22);
        color: #79c0ff;
        border-color: rgba(121, 192, 255, 0.35);
      }
      .pill-muted {
        background: rgba(255, 255, 255, 0.1);
        color: #9ba3b0;
        border-color: rgba(255, 255, 255, 0.14);
      }
      .section-sep {
        grid-column: 1 / -1;
        height: 1px;
        background: rgba(255, 255, 255, 0.1);
        margin: 4px 0;
      }
      .hud.offset-up {
        bottom: 58px;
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
      joinParts(
        t("toolImageName", undefined, "Image Inspector"),
        t("hudHoverImage", undefined, "Hover image or bg")
      )
    );
  }

  function addSep(grid) {
    const sep = document.createElement("div");
    sep.className = "section-sep";
    grid.appendChild(sep);
  }

  function makeDimValue(w, h, suffix) {
    const wrap = document.createElement("span");
    if (w > 0 && h > 0) {
      wrap.appendChild(document.createTextNode(`${w} × ${h} px (${formatRatio(w, h)}) `));
    } else {
      wrap.appendChild(document.createTextNode("— "));
    }
    const note = document.createElement("span");
    note.className = "v-note";
    note.textContent = suffix;
    wrap.appendChild(note);
    return wrap;
  }

  function positionCard(x, y) {
    if (!cardEl || cardEl.hidden) return;
    placeCard(cardEl, x, y);
  }

  function updateOutline(target) {
    if (!outlineEl || !target?.el?.isConnected) return;
    const isBackground = target.kind === "bg";
    outlineEl.classList.toggle("is-bg", isBackground);
    const rect = isBackground ? getBackgroundRect(target) : target.el.getBoundingClientRect();
    placeBox(outlineEl, addCoverage(target.el, rect));
    outlineEl.hidden = false;
  }

  function renderCard(info, meta) {
    if (!cardEl) return;

    const head = document.createElement("div");
    head.className = "card-head";

    const fn = document.createElement("span");
    fn.className = "filename";
    fn.textContent = info.filename;

    const headPills = document.createElement("span");
    headPills.className = "head-pills";
    if (info.kind === "bg") {
      headPills.appendChild(makePill(t("imgCssBg", undefined, "CSS bg"), "pill-bg"));
    }
    const formatLabel = inferFormat(info.src, meta?.contentType);
    headPills.appendChild(makePill(formatLabel));
    head.append(fn, headPills);

    const grid = document.createElement("div");
    grid.className = "grid";

    if (info.kind === "bg" && info.bgCount > 1) {
      addRow(
        grid,
        t("imgLayers", undefined, "Layers"),
        t("imgLayerCount", [String(info.bgCount)], `Layer 1 of ${info.bgCount} background images`)
      );
    }

    // File size
    let sizeText = LOADING;
    if (meta === "loading") {
      sizeText = LOADING;
    } else if (meta?.size != null) {
      const formatted = formatBytes(meta.size);
      sizeText = meta.source
        ? `${formatted} (${SIZE_SOURCES[meta.source] ?? meta.source})`
        : formatted;
    } else if (meta?.tooLarge) {
      sizeText = "> 10 MB";
    } else {
      sizeText = t("cardUnavailable", undefined, "Unavailable");
    }
    addRow(grid, t("imgFileSize", undefined, "File size"), sizeText);

    // Browser cache status
    addRow(
      grid,
      t("statCached", undefined, "Cached"),
      makePill(info.cache.label, info.cache.variant)
    );

    addSep(grid);

    // Extrinsic (rendered) & Intrinsic (actual) dimensions
    addRow(
      grid,
      t("imgExtrinsicRow", undefined, "Extrinsic"),
      makeDimValue(info.renderedW, info.renderedH, t("imgRendered", undefined, "rendered"))
    );
    addRow(
      grid,
      t("imgIntrinsicRow", undefined, "Intrinsic"),
      info.naturalW > 0
        ? makeDimValue(info.naturalW, info.naturalH, t("imgActual", undefined, "actual"))
        : info.scaleLabel === LOADING
          ? LOADING
          : "—"
    );

    // Resolution / DPR scaling
    const scaleWrap = document.createElement("span");
    scaleWrap.className = "v-row";
    const scaleVariant =
      info.scaleStatus === "ok"
        ? "pill-ok"
        : info.scaleStatus === "warn"
          ? "pill-warn"
          : info.scaleStatus === "err"
            ? "pill-err"
            : "pill-muted";
    scaleWrap.appendChild(makePill(info.scaleLabel, scaleVariant));
    if (info.distorted) {
      scaleWrap.appendChild(
        makePill(t("imgAspectDistorted", undefined, "Aspect distorted"), "pill-warn")
      );
    }
    addRow(grid, t("imgResolution", undefined, "Resolution"), scaleWrap);

    addSep(grid);

    // Loading / lazy-loading strategy
    const loadWrap = document.createElement("span");
    loadWrap.className = "v-row";
    if (info.kind === "img") {
      if (info.loadingAttr === "lazy") {
        loadWrap.appendChild(makePill('loading="lazy"', "pill-info"));
      } else if (info.loadingAttr === "eager") {
        loadWrap.appendChild(makePill('loading="eager"', "pill-muted"));
      } else {
        loadWrap.appendChild(
          makePill(t("imgDefaultEager", undefined, "default (eager)"), "pill-muted")
        );
      }
      if (info.decoding && info.decoding !== "auto") {
        loadWrap.appendChild(makePill(`decoding="${info.decoding}"`, "pill-muted"));
      }
      if (info.fetchPriority) {
        loadWrap.appendChild(makePill(`priority="${info.fetchPriority}"`, "pill-info"));
      }
      for (const hint of info.jsLazyHints) {
        loadWrap.appendChild(makePill(`JS: ${hint}`, "pill-warn"));
      }
    } else {
      if (info.jsLazyHints.length > 0) {
        for (const hint of info.jsLazyHints) {
          loadWrap.appendChild(makePill(`JS: ${hint}`, "pill-warn"));
        }
      } else {
        loadWrap.appendChild(
          makePill(t("imgBgNotLazy", undefined, "Not lazy (CSS bg)"), "pill-muted")
        );
      }
    }
    addRow(grid, t("imgLoadingRow", undefined, "Loading"), loadWrap);
    if (info.hints.length > 0) {
      const hintWrap = makeEl("span", "v-row");
      hintWrap.append(
        ...info.hints.map(({ label, level }) =>
          makePill(label, level === "warn" ? "pill-warn" : "pill-muted")
        )
      );
      addRow(grid, t("imgHints", undefined, "Hints"), hintWrap);
    }

    // Responsiveness & rendering details
    const respWrap = document.createElement("span");
    respWrap.className = "v-row";
    if (info.kind === "img") {
      if (info.responsive) {
        respWrap.appendChild(makePill(t("statResponsive", undefined, "Responsive"), "pill-ok"));
        if (info.srcsetCount > 0) {
          respWrap.appendChild(document.createTextNode(`srcset (${info.srcsetCount})`));
        }
        if (info.inPicture) {
          respWrap.appendChild(document.createTextNode(`<picture> (${info.pictureSources} src)`));
        }
      } else {
        respWrap.appendChild(makePill(t("imgFixedSrc", undefined, "Fixed src"), "pill-muted"));
      }
      addRow(grid, t("statResponsive", undefined, "Responsive"), respWrap);

      if (info.sizesAttr) {
        const truncatedSizes =
          info.sizesAttr.length > 52 ? `${info.sizesAttr.slice(0, 51)}…` : info.sizesAttr;
        addRow(grid, "sizes", truncatedSizes);
      }

      if (info.objectFit && info.objectFit !== "fill") {
        addRow(grid, "object-fit", info.objectFit);
      }

      // Alt text status
      const altWrap = document.createElement("span");
      altWrap.className = "v-row";
      if (!info.hasAltAttr) {
        altWrap.appendChild(makePill(t("imgAltMissing", undefined, "Missing alt!"), "pill-warn"));
      } else if (info.altText === "") {
        altWrap.appendChild(
          makePill(t("imgDecorative", undefined, 'Decorative (alt="")'), "pill-muted")
        );
      } else {
        const txt = info.altText.length > 48 ? `${info.altText.slice(0, 47)}…` : info.altText;
        altWrap.textContent = `"${txt}"`;
      }
      addRow(grid, t("imgAltText", undefined, "Alt text"), altWrap);
    } else {
      if (info.responsive) {
        respWrap.appendChild(makePill(`bg-size: ${info.bgSize}`, "pill-ok"));
      } else {
        respWrap.appendChild(makePill(`bg-size: ${info.bgSize}`, "pill-muted"));
      }
      addRow(grid, t("statResponsive", undefined, "Responsive"), respWrap);

      const bgMeta = [`repeat: ${info.bgRepeat}`];
      if (info.bgPosition) {
        bgMeta.push(`pos: ${info.bgPosition}`);
      }
      addRow(grid, t("imgCssProps", undefined, "CSS props"), bgMeta.join(" · "));
    }

    // Title attribute (element or inherited from ancestor)
    const titleWrap = document.createElement("span");
    titleWrap.className = "v-row";
    if (!info.titleInfo?.hasAttr) {
      titleWrap.appendChild(makePill(t("imgNoTitle", undefined, "None"), "pill-muted"));
    } else if (info.titleInfo.value === "") {
      titleWrap.appendChild(
        makePill(t("imgEmptyTitle", undefined, 'Empty (title="")'), "pill-muted")
      );
    } else {
      titleWrap.appendChild(document.createTextNode(`"${info.titleInfo.value}"`));
      if (info.titleInfo.source !== "element") {
        const srcNote = document.createElement("span");
        srcNote.className = "v-note";
        srcNote.textContent = t("cardVia", [info.titleInfo.source], `via ${info.titleInfo.source}`);
        titleWrap.appendChild(srcNote);
      }
    }
    addRow(grid, t("imgTitle", undefined, "Title"), titleWrap);

    cardEl.replaceChildren(head, grid);
    cardEl.hidden = false;
  }

  function hideOverlay() {
    restoreSuppressedTitles();
    activeTarget = null;
    currentRequestToken++;
    if (outlineEl) outlineEl.hidden = true;
    if (cardEl) cardEl.hidden = true;
  }

  function findTarget(stack) {
    for (const el of stack) {
      if (el.tagName === "IMG") {
        const src = el.currentSrc || el.getAttribute("src") || "";
        return { kind: "img", el, src, bgCount: 1, hitStack: stack };
      }
      if (SKIP_TAGS.has(el.tagName)) continue;
      const style = window.getComputedStyle(el);
      const layers = getBackgroundLayers(style.backgroundImage);
      if (layers.length > 0) {
        return {
          kind: "bg",
          el,
          src: layers[0].url,
          density: layers[0].density,
          bgCount: layers.length,
          hitStack: stack,
        };
      }
      if (hidesContentBehind(el)) return null;
    }
    return null;
  }

  function showOverlay(stack) {
    const target = findTarget(stack);
    if (target) {
      inspectTarget(target, hover.pointer.x, hover.pointer.y);
    } else if (activeTarget) {
      hideOverlay();
    }
  }

  function isSameTarget(a, b) {
    return Boolean(a && b && a.kind === b.kind && a.el === b.el && a.src === b.src);
  }

  async function inspectTarget(target, x, y) {
    updateOutline(target);
    const same = isSameTarget(activeTarget, target);
    activeTarget = target;

    if (!same) {
      suppressTitlesFor(target.el, target.hitStack);
      const token = ++currentRequestToken;
      const cachedDims = imageSizes.get(target.src) || null;
      const info = analyzeTarget(target, cachedDims);

      const perfMeta = target.src.startsWith("data:")
        ? {
            size: getDataUriSize(target.src),
            contentType: /^data:([^;,]+)/i.exec(target.src)?.[1] || null,
            source: "inline",
          }
        : metaCache.get(target.src) || getPerformanceSize(target.src);

      renderCard(info, perfMeta || "loading");
      positionCard(x, y);

      const needMeta =
        Boolean(target.src) &&
        !target.src.startsWith("data:") &&
        !target.src.startsWith("blob:") &&
        !perfMeta?.contentType;
      const needDims =
        Boolean(target.src) && (target.kind === "bg" || info.responsive) && !cachedDims;

      if (needMeta || needDims) {
        const [resolvedMeta, resolvedDims] = await Promise.all([
          needMeta ? resolveImageMeta(target.src) : Promise.resolve(perfMeta),
          needDims ? loadImageSize(target.src) : Promise.resolve(cachedDims),
        ]);

        if (enabled && token === currentRequestToken && isSameTarget(activeTarget, target)) {
          updateOutline(target);
          const updatedInfo = analyzeTarget(target, resolvedDims);
          renderCard(updatedInfo, resolvedMeta);
          positionCard(hover.pointer.x, hover.pointer.y);
        }
      }
    } else {
      positionCard(x, y);
    }
  }

  function onScroll() {
    if (!enabled || !activeTarget) return;
    if (!activeTarget.el.isConnected) {
      hideOverlay();
      return;
    }
    updateOutline(activeTarget);
  }

  function focusImage(index) {
    pulser.focus(currentItems[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      return getStatus();
    }

    enabled = true;
    ensureHost();

    hover.start();
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll, { passive: true });
    window.addEventListener("pagehide", restoreSuppressedTitles, { passive: true });

    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    hover.stop();
    pulser.cancel();
    hideOverlay();

    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onScroll);
    window.removeEventListener("pagehide", restoreSuppressedTitles);

    currentItems = [];
    return getStatus();
  }

  function getStatus() {
    if (!enabled) {
      return {
        enabled: false,
        images: [],
        stats: { total: 0, responsive: 0, issues: 0, unscanned: 0 },
      };
    }
    const { images, stats } = collectImagesSummary();
    return { enabled: true, images, stats };
  }

  async function getStatusAsync() {
    if (!enabled) {
      return {
        enabled: false,
        images: [],
        stats: { total: 0, responsive: 0, issues: 0, unscanned: 0 },
      };
    }
    const { images, stats } = await collectImagesSummaryAsync();
    if (!enabled) {
      return {
        enabled: false,
        images: [],
        stats: { total: 0, responsive: 0, issues: 0, unscanned: 0 },
      };
    }
    return { enabled: true, images, stats };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "IMG_GET_STATUS") {
      getStatusAsync().then(sendResponse);
      return true;
    }
    if (message?.type === "IMG_SET_ENABLED") {
      if (message.enabled) {
        enable();
        getStatusAsync().then(sendResponse);
        return true;
      }
      sendResponse(disable());
      return false;
    }
    if (message?.type === "IMG_FOCUS_IMAGE") {
      if (enabled) {
        focusImage(message.index);
      }
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
