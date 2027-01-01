(() => {
  const INSTANCE_KEY = "__pageBenchAriaLandmarks";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    LABEL_EDGE,
    dashedEdge,
    collapseWhitespace,
    describeUnscanned,
    getUnscanned,
    createPulser,
    createRefresher,
    createShell,
    getElementBounds,
    getOutlineRect,
    getVisibleText,
    isElementVisible,
    isTransparent,
    isVisuallyHidden,
    makeEl,
    setPillText,
    placeBox,
    shortSelector,
    t,
    placeLabel,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "aria-landmarks";

  const LANDMARK_ROLES = new Set([
    "banner",
    "complementary",
    "contentinfo",
    "form",
    "main",
    "navigation",
    "region",
    "search",
  ]);

  const SECTIONING_ANCESTORS =
    'article, aside, main, nav, section, [role="article"], [role="complementary"], [role="main"], [role="navigation"], [role="region"]';
  const ASIDE_SCOPING_ANCESTORS =
    'article, aside, nav, section, [role="article"], [role="complementary"], [role="navigation"], [role="region"]';

  const ROLE_COLORS = {
    banner: { stroke: "#0969da", bg: "rgba(9, 105, 218, 0.08)", text: "#ffffff" },
    navigation: { stroke: "#8250df", bg: "rgba(130, 80, 223, 0.08)", text: "#ffffff" },
    main: { stroke: "#1a7f37", bg: "rgba(26, 127, 55, 0.08)", text: "#ffffff" },
    complementary: { stroke: "#bf5700", bg: "rgba(191, 87, 0, 0.08)", text: "#ffffff" },
    contentinfo: { stroke: "#57606a", bg: "rgba(87, 96, 106, 0.08)", text: "#ffffff" },
    search: { stroke: "#0e8a6d", bg: "rgba(14, 138, 109, 0.08)", text: "#ffffff" },
    form: { stroke: "#b35900", bg: "rgba(179, 89, 0, 0.08)", text: "#ffffff" },
    region: { stroke: "#cf222e", bg: "rgba(207, 34, 46, 0.07)", text: "#ffffff" },
  };

  let enabled = false;
  let boxesLayer = null;
  let hudCountEl = null;
  let pulseLayer = null;

  let currentLandmarks = [];
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  // Text that is in no landmark: { el, selector, text }
  let outside = [];
  let reportedOutside = [];
  const MAX_OUTSIDE = 20;
  const shell = createShell({
    name: HOST_VALUE,
    tool: "aria",
    title: t("toolAriaName", undefined, "ARIA Landmarks"),
    accent: "#3fb950",
    pulse: "#ffbf00",
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
    getRect: getElementBounds,
    pad: 2,
  });
  const refresher = createRefresher({
    isEnabled: () => enabled,
    collect() {
      currentLandmarks = collectLandmarks();
    },
    render: renderBoxes,
  });

  const KNOWN_NON_LANDMARK_ROLES = new Set([
    "alert",
    "alertdialog",
    "application",
    "article",
    "blockquote",
    "button",
    "caption",
    "cell",
    "checkbox",
    "code",
    "columnheader",
    "combobox",
    "definition",
    "deletion",
    "dialog",
    "directory",
    "document",
    "emphasis",
    "feed",
    "figure",
    "generic",
    "grid",
    "gridcell",
    "group",
    "heading",
    "img",
    "insertion",
    "link",
    "list",
    "listbox",
    "listitem",
    "log",
    "marquee",
    "math",
    "menu",
    "menubar",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "meter",
    "none",
    "note",
    "option",
    "paragraph",
    "presentation",
    "progressbar",
    "radio",
    "radiogroup",
    "row",
    "rowgroup",
    "rowheader",
    "scrollbar",
    "searchbox",
    "separator",
    "slider",
    "spinbutton",
    "status",
    "strong",
    "subscript",
    "superscript",
    "switch",
    "tab",
    "table",
    "tablist",
    "tabpanel",
    "term",
    "textbox",
    "time",
    "timer",
    "toolbar",
    "tooltip",
    "tree",
    "treegrid",
    "treeitem",
  ]);

  // Text of an aria-labelledby reference, with the names of images and labelled elements
  function referenceText(root) {
    const parts = [];
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.textContent);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (/^(?:script|style|template)$/i.test(node.tagName)) return;
      const ownName =
        collapseWhitespace(node.getAttribute("aria-label") || "") ||
        (node.tagName === "IMG" ? node.getAttribute("alt") : "");
      if (ownName) {
        parts.push(` ${ownName} `);
        return;
      }
      for (const child of node.childNodes) walk(child);
    };
    walk(root);
    return collapseWhitespace(parts.join(""));
  }

  function getAccessibleName(el) {
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const parts = [];
      for (const id of labelledBy.split(/\s+/)) {
        if (!id) continue;
        const ref = el.getRootNode().getElementById
          ? el.getRootNode().getElementById(id)
          : document.getElementById(id);
        if (ref) {
          const text = referenceText(ref);
          if (text) parts.push(text);
        }
      }
      if (parts.length > 0) {
        return { label: parts.join(" "), source: "aria-labelledby" };
      }
    }

    const ariaLabel = collapseWhitespace(el.getAttribute("aria-label") || "");
    if (ariaLabel) {
      return { label: ariaLabel, source: "aria-label" };
    }

    const title = collapseWhitespace(el.getAttribute("title") || "");
    if (title) {
      return { label: title, source: "title" };
    }

    return { label: "", source: "" };
  }

  function getImplicitLandmarkRole(el, nameInfo) {
    const tag = el.tagName.toLowerCase();
    const parent = el.parentElement;
    switch (tag) {
      case "main":
        return "main";
      case "nav":
        return "navigation";
      case "search":
        return "search";
      case "aside":
        // Per HTML-AAM, <aside> inside sectioning content is only a complementary landmark if named
        if (parent && Element.prototype.closest.call(parent, ASIDE_SCOPING_ANCESTORS)) {
          return nameInfo.label ? "complementary" : null;
        }
        return "complementary";
      case "header":
        return parent && Element.prototype.closest.call(parent, SECTIONING_ANCESTORS)
          ? null
          : "banner";
      case "footer":
        return parent && Element.prototype.closest.call(parent, SECTIONING_ANCESTORS)
          ? null
          : "contentinfo";
      case "section":
        return nameInfo.label ? "region" : null;
      case "form":
        return nameInfo.label ? "form" : null;
      default:
        return null;
    }
  }

  function getLandmarkRole(el, nameInfo) {
    const implicitRole = getImplicitLandmarkRole(el, nameInfo);
    const explicitRoleRaw = (el.getAttribute("role") || "").trim().toLowerCase();
    if (explicitRoleRaw) {
      const tokens = explicitRoleRaw.split(/\s+/);
      const firstRole = tokens[0];
      if (firstRole === "presentation" || firstRole === "none") {
        return { role: null, redundant: false };
      }
      for (const token of tokens) {
        if (LANDMARK_ROLES.has(token)) {
          // Per ARIA 1.2 / HTML-AAM, region and form are only landmarks when they have an accessible name
          if ((token === "region" || token === "form") && !nameInfo.label) {
            return { role: null, redundant: false };
          }
          return { role: token, redundant: token === implicitRole };
        }
        if (KNOWN_NON_LANDMARK_ROLES.has(token)) {
          return { role: null, redundant: false };
        }
      }
      // Unrecognized role tokens fall back to the element's implicit HTML role
      return { role: implicitRole, redundant: false };
    }

    return { role: implicitRole, redundant: false };
  }

  let unscannedAreas = describeUnscanned([]);

  function collectLandmarks() {
    unscannedAreas = getUnscanned();
    const selector = "header, nav, main, aside, footer, section, form, search, [role]";
    const candidates = document.querySelectorAll(selector);
    const items = [];
    const seen = new Set();

    for (const el of candidates) {
      if (seen.has(el)) continue;
      if (Element.prototype.closest.call(el, `[${HOST_ATTR}]`)) continue;

      const nameInfo = getAccessibleName(el);
      const { role, redundant } = getLandmarkRole(el, nameInfo);
      if (!role) continue;
      if (!isElementVisible(el) || Element.prototype.closest.call(el, "[aria-hidden='true']"))
        continue;

      seen.add(el);
      items.push({
        index: items.length,
        el,
        tag: el.tagName.toLowerCase(),
        role,
        label: nameInfo.label,
        labelSource: nameInfo.source,
        redundant,
        warnings: redundant ? [`⚠ ${t("labelRedundantRole", undefined, "Redundant role")}`] : [],
        warning: "",
      });
    }

    // Annotate common accessibility warnings
    const byRole = new Map();
    for (const item of items) {
      const list = byRole.get(item.role) || [];
      list.push(item);
      byRole.set(item.role, list);
    }

    for (const [role, list] of byRole.entries()) {
      if (role === "main" && list.length > 1) {
        for (const item of list) {
          item.warnings.push(t("labelMultipleMain", undefined, "Multiple main"));
        }
        continue;
      }

      if (list.length > 1) {
        const labelCounts = new Map();
        for (const item of list) {
          const key = item.label.toLowerCase();
          labelCounts.set(key, (labelCounts.get(key) || 0) + 1);
        }
        for (const item of list) {
          const key = item.label.toLowerCase();
          if (!item.label) {
            item.warnings.push(t("labelUnlabeledDup", undefined, "Unlabeled dup"));
          } else if (labelCounts.get(key) > 1) {
            item.warnings.push(t("labelDupLabel", undefined, "Dup label"));
          }
        }
      }
    }

    for (const item of items) {
      item.warning = item.warnings.join(" · ");
    }
    outside = collectOutside(items);
    return items;
  }

  // Screen readers announce these parts in another way
  const OUTSIDE_EXEMPT = `dialog, [role="dialog"], [role="alertdialog"], [role="alert"], [role="status"],
    [role="log"], [aria-live]:not([aria-live="off"]), [aria-hidden="true"], [inert], script, style,
    template, noscript, [${HOST_ATTR}]`;

  // Finds the largest parts of the page with visible text that are outside of all landmarks
  function collectOutside(items) {
    if (items.length === 0 || !document.body) return [];
    const landmarks = new Set(items.map(({ el }) => el));
    const around = new Set();
    for (const { el } of items) {
      for (let node = el.parentElement; node; node = node.parentElement) around.add(node);
    }
    const found = [];
    const visit = (el) => {
      if (landmarks.has(el) || el.matches(OUTSIDE_EXEMPT)) return;
      const hasOwnText = [...el.childNodes].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim()
      );
      if (el === document.body || (around.has(el) && !hasOwnText)) {
        for (const child of el.children) visit(child);
        return;
      }
      if (!isElementVisible(el) || isTransparent(el)) return;
      if (isVisuallyHidden(el, window.getComputedStyle(el), el.getBoundingClientRect())) return;
      const text = getVisibleText(el);
      // Skip links come before the first landmark on purpose
      const isSkipLink = [...el.querySelectorAll("a"), el].some(
        (node) => node.matches('a[href^="#"]') && getVisibleText(node) === text
      );
      if (/[\p{L}\p{N}]/u.test(text) && !isSkipLink) {
        found.push({ el, selector: shortSelector(el), text: text.slice(0, 80) });
      }
    };
    visit(document.body);
    return found;
  }
  function serializeLandmarks(items) {
    return items.map(({ index, tag, role, label, labelSource, warning }) => ({
      index,
      tag,
      role,
      label,
      labelSource,
      warning,
    }));
  }

  function buildStyles() {
    return `
      .box {
        position: fixed;
        box-sizing: border-box;
        ${dashedEdge("var(--stroke)").trim()}
        background: var(--bg);
        border-radius: 3px;
        pointer-events: none;
      }
      .box.is-outside {
        outline: 2px dotted #b45309;
        background: transparent;
      }
      .box.is-tall {
        border-color: var(--stroke);
        outline: none;
        box-shadow: ${EDGE};
      }
      .badge {
        position: fixed;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: min(440px, calc(100vw - 12px));
        padding: 3px 9px;
        border-radius: 5px;
        background: var(--stroke);
        color: var(--text);
        font-weight: 600;
        font-size: 13px;
        box-shadow: ${LABEL_EDGE};
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        pointer-events: none;
      }
      .badge-tag {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-weight: 700;
      }
      .badge-role {
        opacity: 0.92;
        font-weight: 500;
      }
      .badge-label {
        font-weight: 500;
        opacity: 0.95;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .badge-warn {
        background: #fff8c5;
        color: #6e4500;
        padding: 1px 5px;
        border-radius: 3px;
        font-size: 11.5px;
        font-weight: 700;
        flex-shrink: 0;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    boxesLayer = makeEl("div", "layer");
    pulseLayer = makeEl("div", "layer");
    hudCountEl = shell.mount([boxesLayer, pulseLayer], "");
  }

  function renderBoxes() {
    if (!enabled || !boxesLayer) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fragment = document.createDocumentFragment();

    for (const item of currentLandmarks) {
      if (!item.el.isConnected) continue;
      const rect = getOutlineRect(item.el);
      // Screen readers read transparent landmarks, so they stay in the list without a box
      if (!rect || isTransparent(item.el)) continue;

      const colors = ROLE_COLORS[item.role] || ROLE_COLORS.region;

      const box = document.createElement("div");
      box.className = rect.height > 2000 || rect.width > 2000 ? "box is-tall" : "box";
      box.style.setProperty("--stroke", colors.stroke);
      box.style.setProperty("--bg", colors.bg);
      placeBox(box, rect);

      const badge = document.createElement("div");
      badge.className = "badge";
      badge.style.setProperty("--stroke", colors.stroke);
      badge.style.setProperty("--text", colors.text);

      const tagSpan = document.createElement("span");
      tagSpan.className = "badge-tag";
      tagSpan.textContent = `<${item.tag}>`;
      badge.appendChild(tagSpan);

      if (item.role !== item.tag) {
        const roleSpan = document.createElement("span");
        roleSpan.className = "badge-role";
        roleSpan.textContent = item.role;
        badge.appendChild(roleSpan);
      }

      if (item.label) {
        const labelSpan = document.createElement("span");
        labelSpan.className = "badge-label";
        const truncated = item.label.length > 42 ? `${item.label.slice(0, 41)}…` : item.label;
        labelSpan.textContent = `· ${item.labelSource}: "${truncated}"`;
        badge.appendChild(labelSpan);
      }

      if (item.warning) {
        const warnSpan = document.createElement("span");
        warnSpan.className = "badge-warn";
        warnSpan.textContent = item.warning;
        if (item.redundant) {
          warnSpan.title = t(
            "ariaRedundantTitle",
            [item.role, item.tag],
            `Redundant role="${item.role}" on <${item.tag}>`
          );
        }
        badge.appendChild(warnSpan);
      }

      // Clamp badge inside the visible viewport so scrolled landmarks keep their label visible
      const { visible, minTop } = rect;
      const clampedLeft = Math.max(4, Math.min(visible.left + 2, vw - 140));
      const clampedTop = Math.max(minTop + 4, Math.min(visible.top + 2, vh - 24));
      placeLabel(badge, clampedLeft, clampedTop, rect);

      fragment.append(box, badge);
    }

    for (const item of outside.slice(0, MAX_OUTSIDE)) {
      const rect = getOutlineRect(item.el);
      if (!rect) continue;
      const box = makeEl("div", "box is-outside");
      placeBox(box, rect);
      fragment.append(box);
    }
    boxesLayer.replaceChildren(fragment);
    const parts = [t("toolAriaName", undefined, "ARIA Landmarks"), String(currentLandmarks.length)];
    setPillText(hudCountEl, parts, unscannedAreas);
  }

  function focusLandmark(index, isOutside) {
    pulser.focus((isOutside ? reportedOutside : reported)[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      currentLandmarks = collectLandmarks();
      refresher.schedule();
      return getStatus();
    }

    enabled = true;
    ensureHost();
    currentLandmarks = collectLandmarks();
    renderBoxes();

    refresher.start();

    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    refresher.stop();
    pulser.cancel();

    currentLandmarks = [];
    outside = [];
    unscannedAreas = describeUnscanned([]);
    return getStatus();
  }

  function getStatus() {
    reported = currentLandmarks;
    reportedOutside = outside;
    return {
      enabled,
      missingMain: enabled && !currentLandmarks.some(({ role }) => role === "main"),
      outsideCount: outside.length,
      outside: outside
        .slice(0, MAX_OUTSIDE)
        .map(({ selector, text }, index) => ({ index, selector, text })),
      landmarks: enabled ? serializeLandmarks(currentLandmarks) : [],
      ...unscannedAreas,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "ARIA_GET_STATUS") {
      if (enabled) {
        currentLandmarks = collectLandmarks();
        refresher.schedule();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "ARIA_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "ARIA_FOCUS_LANDMARK") {
      if (enabled) {
        focusLandmark(message.index, message.outside === true);
      }
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
