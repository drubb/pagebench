(() => {
  if (globalThis.__pageBenchCssDisablerInstalled) return;
  globalThis.__pageBenchCssDisablerInstalled = true;

  // From overlay-shared.js, which is always injected first
  const {
    createRestoreCheck,
    getAddedElements,
    processInBatches,
    selectWithin,
    startTimer,
    styleOf,
  } = window.__pageBenchShared;

  const SHEET_RELOAD_TIMEOUT_MS = 5000;

  let cssDisabled = false;
  let opSeq = 0;
  let savedAdoptedSheets = null;
  const savedStyleSheets = new WeakMap();
  // Each link that is switched off, and whether it had a sheet before
  const savedLinks = new Map();
  const savedStyles = new WeakSet();
  let styleAttrNodes = [];
  const loadingLinks = new Set();
  // Links without a sheet, because Chrome blocks all sheets while CSS is off
  const blockedLinks = new WeakSet();
  let stopSheetWait = null;
  // The page was loaded while CSS was off, so Chrome blocked its sheets
  let loadedWithoutCss = false;

  function isLinkActiveStylesheet(link) {
    if (link.disabled) return false;
    const relTokens = (link.getAttribute("rel") || "").toLowerCase().split(/\s+/);
    // Never toggle alternate stylesheets: in Chromium, inactive alternate stylesheets report
    // link.disabled === false and sheet.disabled === false, and toggling disabled=true then false
    // activates them until reload.
    if (relTokens.includes("alternate")) return false;
    // Do not switch off a link that is still loading: a script can wait for its "load" event.
    // onLinkSettled() comes back to it. The exception is a sheet that a restore fetches again.
    if (!link.sheet) return loadingLinks.has(link) || blockedLinks.has(link);
    return !link.sheet.disabled;
  }

  function mergeSheets(saved, current) {
    return Array.from(new Set([...(saved || []), ...current]));
  }

  function disableStyleNodes() {
    for (const link of document.querySelectorAll(
      'link[rel~="stylesheet" i], link[rel~="alternate" i][rel~="stylesheet" i]'
    )) {
      if (!isLinkActiveStylesheet(link)) continue;
      savedLinks.set(link, Boolean(link.sheet) || loadingLinks.has(link));
      link.disabled = true;
    }

    for (const styleEl of document.querySelectorAll("style")) {
      const sheetDisabled = styleEl.sheet
        ? Boolean(styleEl.sheet.disabled)
        : Boolean(styleEl.disabled);
      if (styleEl.disabled || sheetDisabled) continue;
      savedStyles.add(styleEl);
      styleEl.disabled = true;
    }

    for (const sheet of Array.from(document.styleSheets)) {
      try {
        if (sheet.disabled) continue;
        // Never touch an alternate stylesheet link that we intentionally skipped
        if (
          sheet.ownerNode instanceof HTMLLinkElement &&
          /\balternate\b/i.test(sheet.ownerNode.getAttribute("rel") || "") &&
          !savedLinks.has(sheet.ownerNode)
        ) {
          continue;
        }
        if (!savedStyleSheets.has(sheet)) {
          savedStyleSheets.set(sheet, false);
        }
        sheet.disabled = true;
      } catch {
        // Cross-origin sheet access may throw in rare cases
      }
    }

    try {
      if (Array.isArray(document.adoptedStyleSheets) && document.adoptedStyleSheets.length > 0) {
        savedAdoptedSheets = mergeSheets(savedAdoptedSheets, document.adoptedStyleSheets);
        document.adoptedStyleSheets = [];
      }
    } catch {
      // Ignore if adoptedStyleSheets is unsupported or read-only
    }
  }

  // Sheets that only a script of the page or a new load can bring back
  function hasLostSheets() {
    const urls = new Set(Array.from(document.styleSheets, (sheet) => sheet.href));
    // Pages often load a sheet as a preload first and change "rel" when it is there
    const preloads = document.querySelectorAll('link[rel~="preload" i][as="style" i][href]');
    if (Array.from(preloads).some((link) => !urls.has(link.href))) return true;
    return Array.from(document.querySelectorAll("style")).some((styleEl) =>
      Array.from(styleEl.sheet?.cssRules ?? []).some(
        (rule) => rule instanceof CSSImportRule && !rule.styleSheet
      )
    );
  }

  async function restoreStyleNodes() {
    const restoredLinks = [];
    const failedLinks = new Set();

    for (const [link, hadSheet] of savedLinks) {
      if (!link.isConnected) continue;
      link.disabled = false;
      restoredLinks.push(link);
      // The address does not work in this case, so a new load of the page does not help
      if (!hadSheet) link.addEventListener("error", () => failedLinks.add(link), { once: true });
    }
    savedLinks.clear();

    for (const styleEl of document.querySelectorAll("style")) {
      if (savedStyles.delete(styleEl)) styleEl.disabled = false;
    }

    for (const sheet of Array.from(document.styleSheets)) {
      try {
        if (savedStyleSheets.has(sheet)) {
          sheet.disabled = savedStyleSheets.get(sheet);
          savedStyleSheets.delete(sheet);
        }
      } catch {
        // Ignore
      }
    }

    try {
      if (savedAdoptedSheets !== null) {
        // Keep the sheets that the page added while CSS was off
        document.adoptedStyleSheets = mergeSheets(savedAdoptedSheets, document.adoptedStyleSheets);
        savedAdoptedSheets = null;
      }
    } catch {
      // Ignore
    }

    // Restored <link> sheets are fetched again. Wait for them before asking for a reload.
    const loading = restoredLinks.filter((l) => !l.sheet);
    if (loading.length > 0) {
      for (const link of loading) loadingLinks.add(link);
      const settled = loading.map(
        (link) =>
          new Promise((resolve) => {
            link.addEventListener("load", resolve, { once: true });
            link.addEventListener("error", resolve, { once: true });
          })
      );
      let cancelTimeout = null;
      await Promise.race([
        Promise.all(settled),
        new Promise((resolve) => {
          cancelTimeout = startTimer(resolve, SHEET_RELOAD_TIMEOUT_MS);
        }),
        new Promise((resolve) => {
          stopSheetWait = resolve;
        }),
      ]);
      cancelTimeout();
      for (const link of loading) loadingLinks.delete(link);
    }
    const isMissing = (l) => l.isConnected && !l.disabled && !l.sheet && !failedLinks.has(l);
    return restoredLinks.some(isMissing) || (loadedWithoutCss && hasLostSheets());
  }

  function removeInlineStyle(el) {
    if (!el.hasAttribute("data-pb-saved-style")) {
      el.setAttribute("data-pb-saved-style", el.getAttribute("style") || "");
    }
    // The size that image-placeholders.js set belongs to the placeholder, not to the page
    const [, ...placeholderProps] = (el.getAttribute("data-pb-img-ph") || "").split(" ");
    const kept = placeholderProps.map((prop) => [prop, styleOf(el).getPropertyValue(prop)]);
    el.removeAttribute("style");
    for (const [prop, value] of kept) styleOf(el).setProperty(prop, value);
    styleAttrNodes.push(el);
  }

  function onLinkSettled({ type, target }) {
    if (!(target instanceof HTMLLinkElement)) return;
    if (type === "error") blockedLinks.add(target);
    disableStyleNodes();
  }

  // Styles that the page adds while CSS is off. This runs before Chrome paints them. Later changes
  // to the inline style of an element stay, because scripts use them to show and hide content.
  const observer = new MutationObserver((records) => {
    const added = getAddedElements(records);
    // New text in a <style> element creates a new sheet
    const isStyleChange = ({ target }) =>
      (target.localName ?? target.parentNode?.localName) === "style";
    if (records.some(isStyleChange) || selectWithin(added, "style").length > 0) {
      disableStyleNodes();
    }
    for (const el of selectWithin(added, "[style]:not([data-pb-saved-style])")) {
      removeInlineStyle(el);
    }
  });

  function startWatching() {
    observer.observe(document, { childList: true, characterData: true, subtree: true });
    document.addEventListener("load", onLinkSettled, true);
    document.addEventListener("error", onLinkSettled, true);
  }

  function stopWatching() {
    observer.disconnect();
    document.removeEventListener("load", onLinkSettled, true);
    document.removeEventListener("error", onLinkSettled, true);
  }

  async function applyDisable({ isNewPage = false } = {}) {
    // The first call for a page tells whether Chrome blocked the sheets of this page
    if (isNewPage && opSeq === 0) {
      loadedWithoutCss = true;
      for (const link of document.querySelectorAll('link[rel~="stylesheet" i][href]')) {
        if (!link.sheet) blockedLinks.add(link);
      }
    }
    const myOp = ++opSeq;
    cssDisabled = true;
    disableStyleNodes();
    startWatching();
    stopSheetWait?.();
    stopSheetWait = null;

    const inlineNodes = Array.from(document.querySelectorAll("[style]")).filter(
      (el) => !Element.prototype.closest.call(el, "[data-pagebench]")
    );
    styleAttrNodes = [];
    const completed = await processInBatches(inlineNodes, removeInlineStyle, {
      isCurrent: () => myOp === opSeq,
      batchSize: 150,
    });
    if (!completed) return { disabled: cssDisabled, inlineCount: 0, needsReload: false };

    const stamped = document.querySelectorAll("[data-pb-saved-style]");
    return { disabled: true, inlineCount: stamped.length, needsReload: false };
  }

  async function applyRestore() {
    const myOp = ++opSeq;
    cssDisabled = false;
    stopWatching();
    // Do not wait for the sheets here, so that inline styles come back immediately
    const sheetsRestored = restoreStyleNodes();

    const nodes = new Set([
      ...styleAttrNodes,
      ...Array.from(document.querySelectorAll("[data-pb-saved-style]")),
    ]);
    const completed = await processInBatches(
      Array.from(nodes),
      (el) => {
        if (el.hasAttribute("data-pb-saved-style")) {
          const prev = el.getAttribute("data-pb-saved-style");
          const current = (el.getAttribute("style") || "").trim();
          if (current) {
            // Preserve inline style mutations made by the page while CSS was disabled
            const scratch = document.createElement("div");
            scratch.setAttribute("style", current);
            el.setAttribute("style", prev ? `${prev}; ${current}` : current);
            for (let i = 0; i < scratch.style.length; i++) {
              const prop = scratch.style[i];
              const value = scratch.style.getPropertyValue(prop);
              // Empty for parts of a shorthand with var(). The appended text above covers those.
              if (!value) continue;
              styleOf(el).setProperty(prop, value, scratch.style.getPropertyPriority(prop));
            }
          } else if (prev) {
            el.setAttribute("style", prev);
          } else {
            el.removeAttribute("style");
          }
          el.removeAttribute("data-pb-saved-style");
        }
      },
      { isCurrent: () => myOp === opSeq, batchSize: 150 }
    );
    if (completed) {
      styleAttrNodes = [];
    }

    const needsReload = await sheetsRestored;
    // CSS may have been switched off again while the sheets were loading
    return { disabled: cssDisabled, needsReload: needsReload && myOp === opSeq };
  }

  window.addEventListener(
    "pageshow",
    createRestoreCheck({ tool: "css", isOn: () => cssDisabled, turnOff: applyRestore })
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "CSS_GET_STATUS") {
      sendResponse({ disabled: cssDisabled });
      return false;
    }

    if (message?.type === "CSS_SET_DISABLED") {
      (async () => {
        try {
          const result = message.disabled ? await applyDisable(message) : await applyRestore();
          sendResponse({ ok: true, ...result });
        } catch (err) {
          sendResponse({ ok: false, disabled: cssDisabled, error: err?.message });
        }
      })();
      return true;
    }

    return false;
  });
})();
