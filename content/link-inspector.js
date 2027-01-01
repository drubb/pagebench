(() => {
  const INSTANCE_KEY = "__pageBenchLinkInspector";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    dashedEdge,
    addRow,
    collapseWhitespace,
    describeUnscanned,
    getUnscanned,
    createHover,
    createPulser,
    createRefresher,
    createShell,
    getOutlineRect,
    getReferencedText,
    getVisibleText,
    isElementVisible,
    isInClosedLayer,
    isHiddenAtPointer,
    isInTransparentGroup,
    isRevealedLater,
    labelHidesText,
    makeEl,
    makePill,
    setPillText,
    placeBox,
    placeCard,
    t,
    toWords,
  } = window.__pageBenchShared;

  const HOST_VALUE = "link-inspector";

  let enabled = false;
  let outlinesLayer = null;
  let cardEl = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let links = [];
  let activeLink = null;
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showCard,
    onLeave: hideCard,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "links",
    title: t("toolLinksName", undefined, "Link Inspector"),
    accent: "#38bdf8",
    card: { width: 360, keyWidth: 78 },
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
      links = collectLinks();
      unscannedAreas = getUnscanned();
    },
    render: renderAll,
  });

  let unscannedAreas = describeUnscanned([]);
  // Links in sections that the page has not shown yet
  let pendingCount = 0;
  // Results of the check for broken links, which the user starts in the popup:
  // address without hash -> { state: "ok" | "broken" | "unknown" | "skipped", status }
  const linkResults = new Map();

  function getLinkText(el) {
    const labelledBy = getReferencedText(el.getAttribute("aria-labelledby"));
    if (labelledBy) return { text: labelledBy, source: "aria-labelledby", weak: false };

    const ariaLabel = collapseWhitespace(el.getAttribute("aria-label"));
    if (ariaLabel) return { text: ariaLabel, source: "aria-label", weak: false };

    const text = getVisibleText(el);
    if (text) return { text, source: t("linksContent", undefined, "content"), weak: false };

    const title = collapseWhitespace(el.getAttribute("title"));
    if (title) return { text: title, source: "title", weak: true };

    return { text: "", source: "missing", weak: false };
  }

  // Text that says nothing about the target when a screen reader lists all links
  const VAGUE_TEXTS = new Set([
    "click here",
    "click",
    "here",
    "more",
    "read more",
    "learn more",
    "see more",
    "show more",
    "find out more",
    "details",
    "more details",
    "more info",
    "more information",
    "link",
    "this link",
    "continue",
    "continue reading",
    "this page",
    "hier",
    "hier klicken",
    "klicken sie hier",
    "klick hier",
    "mehr",
    "mehr lesen",
    "mehr erfahren",
    "mehr anzeigen",
    "mehr infos",
    "mehr informationen",
    "weiter",
    "weiterlesen",
    "weitere infos",
    "weitere informationen",
    "zum artikel",
    "jetzt lesen",
    "lesen sie mehr",
  ]);

  function isVagueText(el, text) {
    if (el.hasAttribute("aria-describedby")) return false;
    return VAGUE_TEXTS.has(toWords(text).join(" "));
  }

  function withoutHash(url) {
    return url.split("#")[0];
  }

  // With <base href>, "#section" can lead to another page
  function staysOnPage(href) {
    try {
      return withoutHash(new URL(href, document.baseURI).href) === withoutHash(document.URL);
    } catch {
      return true;
    }
  }

  function classifyLink(rawHref) {
    const trimmed = rawHref.trim();
    const lower = trimmed.toLowerCase();

    if (
      trimmed === "" ||
      (trimmed === "#" && staysOnPage(trimmed)) ||
      lower.startsWith("javascript:")
    ) {
      return { kind: "stub", resolved: trimmed || t("commonEmpty", undefined, "(empty)") };
    }
    if (lower.startsWith("mailto:")) {
      return { kind: "mailto", resolved: trimmed };
    }
    if (lower.startsWith("tel:")) {
      return { kind: "tel", resolved: trimmed };
    }
    if (lower.startsWith("sms:")) {
      return { kind: "sms", resolved: trimmed };
    }
    if (trimmed.startsWith("#") && staysOnPage(trimmed)) {
      return { kind: "anchor", resolved: trimmed };
    }

    try {
      const url = new URL(trimmed, document.baseURI);
      if (url.origin === window.location.origin) {
        if (
          url.pathname === window.location.pathname &&
          url.search === window.location.search &&
          url.hash
        ) {
          return { kind: "anchor", resolved: url.hash };
        }
        return { kind: "internal", resolved: url.href };
      }
      return { kind: "external", resolved: url.href };
    } catch {
      return { kind: "stub", resolved: trimmed };
    }
  }

  function collectLinks() {
    const els = document.querySelectorAll("a[href]");
    const items = [];
    const textToUrls = new Map();
    pendingCount = 0;

    for (const el of els) {
      if (!isElementVisible(el) || isInClosedLayer(el)) {
        if (isRevealedLater(el)) pendingCount++;
        continue;
      }

      const rawHref = el.getAttribute("href") || "";
      const { kind, resolved } = classifyLink(rawHref);
      const nameInfo = getLinkText(el);
      const target = (el.getAttribute("target") || "").trim();
      const relTokens = (el.getAttribute("rel") || "").toLowerCase().split(/\s+/).filter(Boolean);
      const hasDownload = el.hasAttribute("download");
      const downloadName = el.getAttribute("download") || "";

      // Screen readers skip these links, so they need no text. An example is a second link that
      // makes a whole tile clickable.
      const isHidden = Boolean(Element.prototype.closest.call(el, '[aria-hidden="true"]'));

      const issues = [];
      let status = "ok";

      if (isHidden) {
        // No check of the text
      } else if (!nameInfo.text) {
        issues.push({ label: t("labelMissingText", undefined, "Missing text"), level: "err" });
        status = "err";
      } else if (nameInfo.weak) {
        issues.push({ label: t("labelTitleOnly", undefined, "title-only"), level: "warn" });
        if (status === "ok") status = "warn";
      }

      const addWarning = (label) => {
        issues.push({ label, level: "warn" });
        if (status === "ok") status = "warn";
      };
      if (!isHidden && isVagueText(el, nameInfo.text))
        addWarning(t("labelVagueText", undefined, "Vague text"));
      const hasLabel = nameInfo.source.startsWith("aria-label");
      if (!isHidden && hasLabel && labelHidesText(el, nameInfo.text))
        addWarning(t("labelLabelDiffers", undefined, "Label differs from text"));
      if (kind === "stub") addWarning(t("labelStubLink", undefined, "Stub link"));
      if (window.location.protocol === "https:" && /^http:/i.test(resolved)) {
        addWarning(t("labelInsecureHttp", undefined, "Insecure http"));
      }
      const result = linkResults.get(withoutHash(resolved));
      if (result?.state === "broken") {
        issues.push({ label: `HTTP ${result.status}`, level: "err" });
        status = "err";
      }

      if (kind === "anchor") {
        // ":~:text=" is an instruction for the browser, not a part of the id
        let frag = resolved.slice(1).split(":~:")[0];
        try {
          frag = decodeURIComponent(frag);
        } catch {
          // Keep raw fragment for malformed percent-encoding (e.g. #100%off)
        }
        // Skip SPA hash routes (#/..., #!...) and #top
        if (
          frag &&
          frag.toLowerCase() !== "top" &&
          !frag.startsWith("/") &&
          !frag.startsWith("!")
        ) {
          const exists =
            Boolean(document.getElementById(frag)) ||
            Boolean(document.querySelector(`a[name="${CSS.escape(frag)}"]`));
          if (!exists) {
            issues.push({
              label: t("labelBrokenAnchor", undefined, "Broken #anchor"),
              level: "err",
            });
            status = "err";
          }
        }
      }

      if (
        !isHidden &&
        nameInfo.text &&
        (kind === "internal" || kind === "external" || kind === "anchor")
      ) {
        const normText = nameInfo.text.toLowerCase();
        const urlSet = textToUrls.get(normText) || new Set();
        urlSet.add(resolved);
        textToUrls.set(normText, urlSet);
      }

      items.push({
        index: items.length,
        el,
        rawHref,
        resolved,
        kind: hasDownload ? "download" : kind,
        isExternal: kind === "external",
        nameInfo,
        isHidden,
        target,
        relTokens,
        hasDownload,
        downloadName,
        issues,
        status,
      });
    }

    // Annotate duplicate accessible link text pointing to different URLs
    for (const item of items) {
      if (item.isHidden || !item.nameInfo.text) continue;
      if (item.kind !== "internal" && item.kind !== "external" && item.kind !== "anchor") continue;
      const urls = textToUrls.get(item.nameInfo.text.toLowerCase());
      if (urls && urls.size > 1) {
        item.issues.push({ label: t("labelDupText", undefined, "Dup text"), level: "warn" });
        if (item.status === "ok") item.status = "warn";
      }
    }

    return items;
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.4;
      }
      .card-head {
        flex-wrap: wrap;
      }
      .v {
        overflow-wrap: anywhere;
      }
      .outline {
        position: fixed;
        box-sizing: border-box;
        border: 1.5px solid #0969da;
        background: rgba(9, 105, 218, 0.06);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .outline.is-external {
        ${dashedEdge("#8250df").trim()}
        background: rgba(130, 80, 223, 0.06);
      }
      .outline.is-warn {
        border-color: #d97706;
        border-width: 2px;
        background: rgba(217, 119, 6, 0.10);
      }
      .outline.is-err {
        border-color: #cf222e;
        border-width: 2px;
        background: rgba(207, 34, 46, 0.12);
      }
      .pill-int {
        background: rgba(56, 139, 253, 0.24);
        color: #79c0ff;
        border-color: rgba(121, 192, 255, 0.38);
      }
      .pill-ext {
        background: rgba(130, 80, 223, 0.28);
        color: #d2a8ff;
        border-color: rgba(210, 168, 255, 0.38);
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    outlinesLayer = makeEl("div", "layer");
    cardEl = makeEl("div", "card");
    cardEl.hidden = true;
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([outlinesLayer, cardEl, pulseLayer], "");
  }

  function renderOutlines() {
    if (!enabled || !outlinesLayer) return;

    const fragment = document.createDocumentFragment();

    for (const item of links) {
      if (!item.el.isConnected) continue;
      const rect = getOutlineRect(item.el);
      if (!rect || isInTransparentGroup(item.el)) continue;

      const box = document.createElement("div");
      if (item.status === "err") box.className = "outline is-err";
      else if (item.status === "warn") box.className = "outline is-warn";
      else if (item.isExternal) box.className = "outline is-external";
      else box.className = "outline";

      placeBox(box, rect, 1);
      fragment.appendChild(box);
    }

    outlinesLayer.replaceChildren(fragment);
    renderHudText();
  }

  function renderHudText() {
    setPillText(hudTextEl, ["Links", String(links.length)], {
      ...unscannedAreas,
      pending: pendingCount,
    });
  }

  function renderCard(item, x, y) {
    if (!cardEl) return;

    const head = document.createElement("div");
    head.className = "card-head";

    const kindMap = {
      internal: { label: t("linksInternal", undefined, "Internal"), cls: "pill-int" },
      external: { label: t("statExternal", undefined, "External"), cls: "pill-ext" },
      anchor: { label: t("linksAnchor", undefined, "Anchor"), cls: "pill-int" },
      mailto: { label: "Mailto", cls: "pill-int" },
      tel: { label: "Tel", cls: "pill-int" },
      download: { label: "Download", cls: "pill-ok" },
      stub: { label: t("linksStub", undefined, "Stub"), cls: "pill-warn" },
    };
    const kInfo = kindMap[item.kind] || { label: item.kind, cls: "" };
    head.appendChild(makePill(kInfo.label, kInfo.cls));

    const issuePills = document.createElement("span");
    issuePills.className = "v-row";
    if (item.issues.length === 0) {
      issuePills.appendChild(makePill("OK", "pill-ok"));
    } else {
      for (const iss of item.issues) {
        issuePills.appendChild(makePill(iss.label, iss.level === "err" ? "pill-err" : "pill-warn"));
      }
    }
    head.appendChild(issuePills);

    const grid = document.createElement("div");
    grid.className = "grid";

    addRow(grid, "href", item.resolved);

    const textWrap = document.createElement("span");
    textWrap.className = "v-row";
    if (item.isHidden)
      textWrap.appendChild(makePill(t("linksHidden", undefined, "Hidden from screen readers")));
    if (!item.nameInfo.text) {
      if (!item.isHidden)
        textWrap.appendChild(makePill(t("cardMissing", undefined, "Missing!"), "pill-err"));
    } else {
      const text =
        item.nameInfo.text.length > 70 ? `${item.nameInfo.text.slice(0, 69)}…` : item.nameInfo.text;
      textWrap.appendChild(document.createTextNode(`"${text}"`));
      const src = document.createElement("span");
      src.className = "v-note";
      const { source, weak } = item.nameInfo;
      src.textContent = weak
        ? t("cardViaWeak", [source], `via ${source} (weak)`)
        : t("cardVia", [source], `via ${source}`);
      textWrap.appendChild(src);
    }
    addRow(grid, "Text", textWrap);

    if (item.target) {
      addRow(grid, "target", item.target);
    }
    if (item.relTokens.length > 0) {
      const relWrap = document.createElement("span");
      relWrap.className = "v-row";
      for (const tok of item.relTokens) {
        relWrap.appendChild(makePill(tok));
      }
      addRow(grid, "rel", relWrap);
    }
    if (item.hasDownload) {
      addRow(
        grid,
        "download",
        item.downloadName || t("linksDefaultName", undefined, "(default filename)")
      );
    }

    cardEl.replaceChildren(head, grid);
    cardEl.hidden = false;

    placeCard(cardEl, x, y);
  }

  function showCard(stack) {
    let found = null;
    for (const el of stack) {
      const anchor = Element.prototype.closest.call(el, "a[href]");
      found = anchor && links.find((l) => l.el === anchor);
      if (found) break;
    }
    if (found && !isHiddenAtPointer(found.el, stack)) {
      activeLink = found;
      renderCard(found, hover.pointer.x, hover.pointer.y);
    } else if (activeLink) {
      hideCard();
    }
  }

  function hideCard() {
    activeLink = null;
    if (cardEl) cardEl.hidden = true;
  }

  function renderAll() {
    renderOutlines();
    if (!activeLink || cardEl?.hidden) return;
    const refreshed = links.find((l) => l.el === activeLink.el);
    if (refreshed) {
      activeLink = refreshed;
      renderCard(refreshed, hover.pointer.x, hover.pointer.y);
    } else {
      hideCard();
    }
  }

  function focusLink(index) {
    pulser.focus(reported[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      links = collectLinks();
      renderOutlines();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    links = collectLinks();
    renderOutlines();

    hover.start();
    refresher.start();
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    refresher.stop();
    hover.stop();
    pulser.cancel();
    hideCard();
    links = [];
    linkResults.clear();
    return getStatus();
  }

  // The addresses that a check for broken links has to request
  function getCheckUrls() {
    const urls = new Set();
    for (const { kind, resolved } of links) {
      if (/^https?:/i.test(resolved) && kind !== "anchor") urls.add(withoutHash(resolved));
    }
    urls.delete(withoutHash(document.URL));
    return { pageUrl: document.URL, urls: [...urls] };
  }

  function setCheckResults({ results = {}, isNew = false }) {
    if (!enabled) return;
    if (isNew) linkResults.clear();
    for (const [url, result] of Object.entries(results)) linkResults.set(url, result);
    links = collectLinks();
    renderAll();
  }

  function countResults() {
    const counts = { ok: 0, broken: 0, unknown: 0, skipped: 0 };
    for (const { state } of linkResults.values()) counts[state]++;
    return counts;
  }
  function getStatus() {
    reported = links;
    if (!enabled) {
      return {
        enabled: false,
        stats: { total: 0, external: 0, issues: 0, unscanned: 0, pending: 0 },
        links: [],
      };
    }
    unscannedAreas = getUnscanned();
    if (hudTextEl) renderHudText();
    const external = links.filter((l) => l.isExternal).length;
    const issues = links.filter((l) => l.status !== "ok").length;
    return {
      enabled: true,
      stats: {
        total: links.length,
        external,
        issues,
        ...unscannedAreas,
        pending: pendingCount,
      },
      check: countResults(),
      links: links.map((l) => ({
        index: l.index,
        kind: l.kind,
        isExternal: l.isExternal,
        href: l.resolved.length > 90 ? `${l.resolved.slice(0, 89)}…` : l.resolved,
        text: l.nameInfo.text.length > 60 ? `${l.nameInfo.text.slice(0, 59)}…` : l.nameInfo.text,
        status: l.status,
        issues: l.issues.map((i) => i.label),
      })),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "LINKS_GET_STATUS") {
      if (enabled) {
        links = collectLinks();
        renderOutlines();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "LINKS_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "LINKS_GET_URLS") {
      sendResponse(getCheckUrls());
      return false;
    }
    if (message?.type === "LINKS_SET_RESULTS") {
      setCheckResults(message);
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "LINKS_FOCUS_LINK") {
      if (enabled) focusLink(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
