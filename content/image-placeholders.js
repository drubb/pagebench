(() => {
  if (globalThis.__pageBenchImagePlaceholdersInstalled) return;
  globalThis.__pageBenchImagePlaceholdersInstalled = true;

  // From overlay-shared.js, which is always injected first
  const { createRestoreCheck, getAddedElements, processInBatches, selectWithin, styleOf, t } =
    window.__pageBenchShared;

  let imgDisabled = false;
  let opSeq = 0;
  const savedImgs = new Map();
  const savedSources = new Map();
  const savedBgs = new Map();
  // The page can clone an element while images are off. The clone has the same ID in
  // data-pb-img-ph, so its original attributes can be found here.
  const recordsById = new Map();
  let nextId = 0;

  // data-pb-img-ph: the ID, then the names of the inline properties that css-disabler.js must keep
  function mark(el, record, keptProps = []) {
    record.id ??= String(++nextId);
    recordsById.set(record.id, record);
    el.setAttribute("data-pb-img-ph", [record.id, ...keptProps].join(" "));
  }

  function findRecord(el) {
    return recordsById.get((el.getAttribute("data-pb-img-ph") || "").split(" ")[0]);
  }

  function escapeXml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function truncateCodePoints(str, maxChars) {
    const chars = Array.from(str);
    if (chars.length <= maxChars) return str;
    return `${chars.slice(0, Math.max(1, maxChars - 1)).join("")}…`;
  }

  function buildPlaceholderDataUrl(w, h, altInfo, isBg = false) {
    const sw = Math.max(1, Math.round(w));
    const sh = Math.max(1, Math.round(h));
    const label = `${sw} × ${sh}`;
    const showLabel = sw >= 42 && sh >= 22;
    const showAlt = !isBg && sw >= 100 && sh >= 58;
    const baseFont = Math.max(10, Math.min(20, Math.round(Math.min(sw, sh) * 0.16)));
    const subFont = Math.max(9, Math.min(13, Math.round(baseFont * 0.72)));

    const bgColor = isBg ? "#e2e8f0" : "#e5e7eb";
    const lineColor = "#cbd5e1";
    const borderColor = "#94a3b8";
    const textColor = "#334155";
    const subColor =
      altInfo?.kind === "missing" ? "#b45309" : altInfo?.kind === "empty" ? "#64748b" : "#475569";

    const cy = showAlt ? sh / 2 - subFont * 0.55 : sh / 2;
    const labelSvg = showLabel
      ? `<text x="50%" y="${cy.toFixed(1)}" dominant-baseline="middle" text-anchor="middle" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="${baseFont}" font-weight="700" fill="${textColor}">${escapeXml(label)}</text>`
      : "";

    let subText = "";
    if (showAlt && altInfo) {
      if (altInfo.kind === "missing") subText = t("placeholderNoAlt", undefined, "no alt");
      else if (altInfo.kind === "empty") subText = 'alt=""';
      else {
        const maxChars = Math.max(10, Math.floor((sw - 20) / (subFont * 0.6)));
        subText = truncateCodePoints(altInfo.text, maxChars);
      }
    }

    const altSvg =
      showAlt && subText
        ? `<text x="50%" y="${(cy + baseFont * 0.95).toFixed(1)}" dominant-baseline="middle" text-anchor="middle" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif" font-size="${subFont}" fill="${subColor}">${escapeXml(subText)}</text>`
        : "";

    const rawSvg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${sw}" height="${sh}" viewBox="0 0 ${sw} ${sh}">`,
      `<rect width="${sw}" height="${sh}" fill="${bgColor}"/>`,
      `<line x1="0" y1="0" x2="${sw}" y2="${sh}" stroke="${lineColor}" stroke-width="1"/>`,
      `<line x1="${sw}" y1="0" x2="0" y2="${sh}" stroke="${lineColor}" stroke-width="1"/>`,
      `<rect x="0.5" y="0.5" width="${Math.max(0, sw - 1)}" height="${Math.max(0, sh - 1)}" fill="none" stroke="${borderColor}" stroke-width="1" stroke-dasharray="4 3"/>`,
      labelSvg,
      altSvg,
      `</svg>`,
    ].join("");

    const safeSvg = typeof rawSvg.toWellFormed === "function" ? rawSvg.toWellFormed() : rawSvg;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(safeSvg)}`;
  }

  function getAltInfo(img) {
    if (!img.hasAttribute("alt")) return { kind: "missing", text: "" };
    const text = (img.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
    if (!text) return { kind: "empty", text: "" };
    return { kind: "text", text };
  }

  // While CSS is off, css-disabler.js keeps the inline style in data-pb-saved-style
  function readInlineStyle(img) {
    const held = img.getAttribute("data-pb-saved-style");
    if (held === null) return { style: styleOf(img), hasAttr: img.hasAttribute("style") };
    const scratch = document.createElement("div");
    scratch.style.cssText = held;
    return { style: scratch.style, hasAttr: held !== "" };
  }

  // Used values of the CSS width/height properties. getBoundingClientRect() would contain the
  // transforms of the page, and the placeholder would then be scaled twice.
  function getUsedCssSize(img) {
    if (!img.offsetWidth || !img.offsetHeight) return { width: 0, height: 0 };
    const st = window.getComputedStyle(img);
    const px = (value) => (value.endsWith("px") ? Number.parseFloat(value) || 0 : 0);
    return { width: px(st.width), height: px(st.height) };
  }

  function replaceSource(srcEl) {
    const record = {
      id: savedSources.get(srcEl)?.id,
      srcset: srcEl.getAttribute("srcset"),
      sizes: srcEl.getAttribute("sizes") ?? savedSources.get(srcEl)?.sizes ?? null,
    };
    savedSources.set(srcEl, record);
    mark(srcEl, record);
    srcEl.removeAttribute("srcset");
    srcEl.removeAttribute("sizes");
  }

  function replaceImg(img) {
    if (img.closest("[data-pagebench]")) return false;
    const w = img.offsetWidth || img.width || img.naturalWidth || 120;
    const h = img.offsetHeight || img.height || img.naturalHeight || 80;
    if (w <= 0 || h <= 0) return false;

    const dataUrl = buildPlaceholderDataUrl(w, h, getAltInfo(img), false);
    const size = getUsedCssSize(img);
    const clonedFrom = savedImgs.has(img) ? null : findRecord(img);
    if (clonedFrom) savedImgs.set(img, { ...clonedFrom, id: undefined });
    const appliedW = !img.style.width && size.width > 0 ? `${Math.round(size.width)}px` : "";
    const appliedH = !img.style.height && size.height > 0 ? `${Math.round(size.height)}px` : "";

    if (!savedImgs.has(img)) {
      const inline = readInlineStyle(img);
      savedImgs.set(img, {
        src: img.getAttribute("src"),
        srcset: img.getAttribute("srcset"),
        sizes: img.getAttribute("sizes"),
        placeholderUrl: dataUrl,
        hadStyleAttr: inline.hasAttr,
        inlineW: inline.style.getPropertyValue("width"),
        inlineWPrio: inline.style.getPropertyPriority("width"),
        inlineH: inline.style.getPropertyValue("height"),
        inlineHPrio: inline.style.getPropertyPriority("height"),
        appliedW,
        appliedH,
      });
    } else {
      // Update tracked placeholderUrl/size on re-apply (e.g. after resize/route change).
      // If the page lazily loaded or updated src/srcset while images were off, keep the new source.
      const existing = savedImgs.get(img);
      const curSrc = img.getAttribute("src");
      if (curSrc && curSrc !== existing.placeholderUrl) {
        existing.src = curSrc;
      }
      const curSrcset = img.getAttribute("srcset");
      if (curSrcset !== null) {
        existing.srcset = curSrcset;
      }
      const curSizes = img.getAttribute("sizes");
      if (curSizes !== null) {
        existing.sizes = curSizes;
      }
      existing.placeholderUrl = dataUrl;
      if (appliedW) existing.appliedW = appliedW;
      if (appliedH) existing.appliedH = appliedH;
    }

    const record = savedImgs.get(img);
    mark(img, record, [
      ...(record.appliedW ? ["width"] : []),
      ...(record.appliedH ? ["height"] : []),
    ]);
    img.removeAttribute("srcset");
    img.removeAttribute("sizes");
    if (appliedW) img.style.width = appliedW;
    if (appliedH) img.style.height = appliedH;
    img.setAttribute("src", dataUrl);
    return true;
  }

  function replaceBg(el) {
    if (Element.prototype.closest.call(el, "[data-pagebench]")) return false;
    const style = styleOf(el);
    if (!style) return false;
    const bg = window.getComputedStyle(el).backgroundImage;
    if (!bg || bg === "none" || !bg.includes("url(")) return false;
    if (bg.includes("data:image/svg+xml") && !savedBgs.has(el)) return false;

    const rect = el.getBoundingClientRect();
    const w = el.offsetWidth ?? rect.width;
    const h = el.offsetHeight ?? rect.height;
    if (w < 8 || h < 8) return false;

    const dataUrl = buildPlaceholderDataUrl(w, h, null, true);
    if (!savedBgs.has(el)) {
      savedBgs.set(el, {
        hadStyleAttr: el.hasAttribute("style"),
        placeholderUrl: dataUrl,
        bgShorthand: style.getPropertyValue("background"),
        bgShorthandPrio: style.getPropertyPriority("background"),
        bgImage: style.getPropertyValue("background-image"),
        bgImagePrio: style.getPropertyPriority("background-image"),
        bgSize: style.getPropertyValue("background-size"),
        bgSizePrio: style.getPropertyPriority("background-size"),
        bgRepeat: style.getPropertyValue("background-repeat"),
        bgRepeatPrio: style.getPropertyPriority("background-repeat"),
        bgPos: style.getPropertyValue("background-position"),
        bgPosPrio: style.getPropertyPriority("background-position"),
      });
    } else {
      savedBgs.get(el).placeholderUrl = dataUrl;
    }

    // An <img> with a CSS background already has the ID of its image record
    const imgRecord = savedImgs.get(el);
    if (imgRecord) imgRecord.bg = savedBgs.get(el);
    else mark(el, savedBgs.get(el));
    // The gradients stay visible if the CSP of the page blocks data: images
    style.backgroundImage = `url("${dataUrl}"), linear-gradient(to top right, transparent calc(50% - 1px), #cbd5e1, transparent calc(50% + 1px)), linear-gradient(#e2e8f0, #e2e8f0)`;
    style.backgroundSize = "100% 100%";
    style.backgroundRepeat = "no-repeat";
    style.backgroundPosition = "center";
    return true;
  }

  // --- Images that the page adds or changes while images are off ---

  // Stops an endless exchange with a page script that always writes its own address again
  const MAX_REPLACEMENTS = 50;
  const replacements = new WeakMap();
  const waitingImgs = new Set();
  const waitingRoots = new Set();
  let flushRafId = 0;

  function isPlaceholder(img) {
    const url = savedImgs.get(img)?.placeholderUrl;
    return Boolean(url) && img.getAttribute("src") === url && !img.hasAttribute("srcset");
  }

  // An address that the page set again gets a placeholder with the size of the new image
  function removeAppliedSize(img) {
    const record = savedImgs.get(img);
    if (!record || isPlaceholder(img)) return;
    if (record.appliedW && img.style.width === record.appliedW) img.style.removeProperty("width");
    if (record.appliedH && img.style.height === record.appliedH) img.style.removeProperty("height");
    record.appliedW = "";
    record.appliedH = "";
  }

  function replaceNewImg(img) {
    if (!img.isConnected || isPlaceholder(img)) return;
    // The size is not known yet. The "load" event brings the image back here.
    if (!img.complete || !(img.currentSrc || img.getAttribute("src"))) return;
    const count = (replacements.get(img) ?? 0) + 1;
    if (count > MAX_REPLACEMENTS) return;
    replacements.set(img, count);
    if (img.parentElement?.tagName === "PICTURE") {
      for (const srcEl of img.parentElement.querySelectorAll("source[srcset]"))
        replaceSource(srcEl);
    }
    removeAppliedSize(img);
    replaceImg(img);
  }

  async function flush() {
    flushRafId = 0;
    const isCurrent = () => imgDisabled;
    const imgs = [...waitingImgs];
    const roots = [...waitingRoots];
    waitingImgs.clear();
    waitingRoots.clear();
    await processInBatches(imgs, replaceNewImg, { isCurrent, batchSize: 80 });
    await processInBatches(selectWithin(roots, "*"), replaceBg, { isCurrent, batchSize: 400 });
  }

  function scheduleFlush() {
    if (!flushRafId && (waitingImgs.size > 0 || waitingRoots.size > 0)) {
      flushRafId = requestAnimationFrame(flush);
    }
  }

  function onImgSettled({ target }) {
    if (!(target instanceof HTMLImageElement) || isPlaceholder(target)) return;
    waitingImgs.add(target);
    scheduleFlush();
  }

  const observer = new MutationObserver((records) => {
    const added = getAddedElements(records);
    for (const root of added) waitingRoots.add(root);
    const changed = records.filter((r) => r.type === "attributes").map((r) => r.target);
    for (const el of [...changed, ...selectWithin(added, "img, picture source[srcset]")]) {
      const img = el.tagName === "SOURCE" ? el.parentElement?.querySelector("img") : el;
      // A <source> without an address is one that this tool already changed
      if (el.tagName === "SOURCE" && !el.hasAttribute("srcset")) continue;
      if (img instanceof HTMLImageElement && !isPlaceholder(img)) waitingImgs.add(img);
    }
    scheduleFlush();
  });

  function startWatching() {
    observer.observe(document, {
      childList: true,
      subtree: true,
      attributeFilter: ["src", "srcset"],
    });
    document.addEventListener("load", onImgSettled, true);
    document.addEventListener("error", onImgSettled, true);
  }

  function stopWatching() {
    observer.disconnect();
    document.removeEventListener("load", onImgSettled, true);
    document.removeEventListener("error", onImgSettled, true);
    cancelAnimationFrame(flushRafId);
    flushRafId = 0;
    waitingImgs.clear();
    waitingRoots.clear();
  }

  async function applyDisable() {
    const myOp = ++opSeq;
    const isCurrent = () => myOp === opSeq;
    imgDisabled = true;
    startWatching();
    let imgCount = 0;
    let bgCount = 0;

    // 1. Handle <picture><source> so browser doesn't override img.src with srcset
    const sources = Array.from(document.querySelectorAll("picture source[srcset]"));
    await processInBatches(sources, replaceSource, { isCurrent, batchSize: 80 });

    // 2. Replace <img> elements with sized SVG placeholders
    const imgs = Array.from(document.querySelectorAll("img"));
    const countImg = (img) => {
      if (replaceImg(img)) imgCount++;
    };
    await processInBatches(imgs, countImg, { isCurrent, batchSize: 80 });

    // 3. Replace CSS background-image url(...) on visible elements
    const allEls = Array.from(document.querySelectorAll("*"));
    const countBg = (el) => {
      if (replaceBg(el)) bgCount++;
    };
    await processInBatches(allEls, countBg, { isCurrent, batchSize: 400 });

    return { disabled: imgDisabled, imgCount, bgCount };
  }

  function restoreStyleProp(style, prop, value, prio) {
    if (value) style.setProperty(prop, value, prio || "");
    else style.removeProperty(prop);
  }

  // Undoes the inline properties of a placeholder with restore(style, keepOriginal). While CSS is
  // off, the original values belong into data-pb-saved-style and not onto the page.
  function restoreInlineStyle(el, hadStyleAttr, restore) {
    const held = el.getAttribute("data-pb-saved-style");
    restore(styleOf(el), held === null);
    if ((!hadStyleAttr || held !== null) && !el.getAttribute("style")) el.removeAttribute("style");
    if (held === null) return;
    const scratch = document.createElement("div");
    scratch.style.cssText = held;
    const before = scratch.style.cssText;
    restore(scratch.style, true);
    if (scratch.style.cssText !== before) {
      el.setAttribute("data-pb-saved-style", scratch.style.cssText);
    }
  }

  function restoreSource(srcEl, prev) {
    srcEl.removeAttribute("data-pb-img-ph");
    if (prev.srcset !== null && !srcEl.hasAttribute("srcset")) {
      srcEl.setAttribute("srcset", prev.srcset);
    }
    if (prev.sizes !== null && !srcEl.hasAttribute("sizes")) {
      srcEl.setAttribute("sizes", prev.sizes);
    }
  }

  function restoreImg(img, prev) {
    img.removeAttribute("data-pb-img-ph");
    // Only restore src/srcset/sizes if the page hasn't replaced our placeholder (e.g. lazy-load)
    if (img.getAttribute("src") === prev.placeholderUrl) {
      if (prev.src === null) img.removeAttribute("src");
      else img.setAttribute("src", prev.src);
    }
    if (!img.hasAttribute("srcset") && prev.srcset !== null) {
      img.setAttribute("srcset", prev.srcset);
    }
    if (!img.hasAttribute("sizes") && prev.sizes !== null) {
      img.setAttribute("sizes", prev.sizes);
    }
    // An empty applied value means that the placeholder did not change this property
    restoreInlineStyle(img, prev.hadStyleAttr, (style, keepOriginal) => {
      if (prev.appliedW && style.getPropertyValue("width") === prev.appliedW) {
        restoreStyleProp(style, "width", keepOriginal ? prev.inlineW : "", prev.inlineWPrio);
      }
      if (prev.appliedH && style.getPropertyValue("height") === prev.appliedH) {
        restoreStyleProp(style, "height", keepOriginal ? prev.inlineH : "", prev.inlineHPrio);
      }
    });
  }

  function restoreBg(el, prev) {
    el.removeAttribute("data-pb-img-ph");
    restoreInlineStyle(el, prev.hadStyleAttr, (style, keepOriginal) => {
      if (!style.getPropertyValue("background-image").includes(prev.placeholderUrl)) return;
      const restore = (prop, value, prio) =>
        restoreStyleProp(style, prop, keepOriginal ? value : "", prio);
      if (prev.bgShorthand) {
        for (const prop of ["image", "size", "repeat", "position"]) {
          style.removeProperty(`background-${prop}`);
        }
        restore("background", prev.bgShorthand, prev.bgShorthandPrio);
      } else {
        restore("background-image", prev.bgImage, prev.bgImagePrio);
        restore("background-size", prev.bgSize, prev.bgSizePrio);
        restore("background-repeat", prev.bgRepeat, prev.bgRepeatPrio);
        restore("background-position", prev.bgPos, prev.bgPosPrio);
      }
    });
  }

  // Elements that the page cloned while images were off. Returns true if one cannot be restored.
  function restoreClones() {
    let failed = false;
    for (const el of document.querySelectorAll("[data-pb-img-ph]")) {
      const record = findRecord(el);
      if (!record) failed = true;
      else if (el.tagName === "SOURCE") restoreSource(el, record);
      else if (!("src" in record)) restoreBg(el, record);
      else {
        restoreImg(el, record);
        if (record.bg) restoreBg(el, record.bg);
      }
    }
    return failed;
  }

  async function applyRestore() {
    const myOp = ++opSeq;
    imgDisabled = false;
    stopWatching();

    // Restore <picture><source> BEFORE <img> so browser picks the right source immediately
    for (const [saved, restore] of [
      [savedSources, restoreSource],
      [savedImgs, restoreImg],
      [savedBgs, restoreBg],
    ]) {
      const completed = await processInBatches(
        Array.from(saved.entries()),
        ([el, prev]) => restore(el, prev),
        { isCurrent: () => myOp === opSeq, batchSize: 80 }
      );
      if (!completed) return { disabled: imgDisabled, needsReload: false };
      saved.clear();
    }
    const needsReload = restoreClones();
    recordsById.clear();

    return { disabled: false, needsReload };
  }

  window.addEventListener(
    "pageshow",
    createRestoreCheck({ tool: "imgToggle", isOn: () => imgDisabled, turnOff: applyRestore })
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "IMG_PH_GET_STATUS") {
      sendResponse({ disabled: imgDisabled });
      return false;
    }

    if (message?.type === "IMG_PH_SET_DISABLED") {
      (async () => {
        try {
          const result = message.disabled ? await applyDisable() : await applyRestore();
          sendResponse({ ok: true, ...result });
        } catch (err) {
          sendResponse({ ok: false, disabled: imgDisabled, error: err?.message });
        }
      })();
      return true;
    }

    return false;
  });
})();
