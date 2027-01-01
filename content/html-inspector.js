(() => {
  const INSTANCE_KEY = "__pageBenchHtmlInspector";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    dashedEdge,
    createHover,
    createShell,
    isEditableTarget,
    makeButton,
    makeEl,
    placeBox,
    placeCard,
    sendToWorker,
    shortSelector,
    startTimer,
    t,
    tCount,
    addCoverage,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";

  // A form field with name="attributes" hides the property of its form
  const attributesGetter = Object.getOwnPropertyDescriptor(Element.prototype, "attributes").get;
  const getAttributes = (el) => Array.from(attributesGetter.call(el));

  const HOST_VALUE = "html-inspector";
  const VOID_TAGS = new Set([
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
  ]);
  const MAX_LINES = 80;
  const MAX_ATTR_LEN = 120;
  const MAX_TEXT_LEN = 90;
  const PRETTY_LINE_LEN = 58;

  let enabled = false;
  let parentLevels = 1;
  let collapseSiblings = true;

  let outlineEl = null;
  let parentOutlineEl = null;
  let cardEl = null;
  let hudTextEl = null;

  let activeEl = null;
  let lastRootEl = null;
  let noticeEl = null;
  let cancelNotice = null;
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showOverlay,
    onLeave: hideOverlay,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "html",
    title: t("toolHtmlName", undefined, "HTML Inspector"),
    accent: "#22d3ee",
    css: buildStyles,
    disable,
  });

  function serializeFullHtml(rootEl) {
    if (!rootEl) return "";
    const raw = rootEl.outerHTML || "";
    if (!raw.includes(HOST_ATTR)) return raw;
    // Strip extension hosts inside an inert document (never runs custom element constructors or loads images)
    try {
      const inertDoc = document.implementation.createHTMLDocument("");
      const tpl = inertDoc.createElement("template");
      tpl.innerHTML = raw;
      for (const host of tpl.content.querySelectorAll(`[${HOST_ATTR}]`)) {
        host.remove();
      }
      return tpl.content.firstElementChild?.outerHTML || raw;
    } catch {
      return raw;
    }
  }

  function buildBreadcrumb(el, levels) {
    const parts = [];
    let node = el;
    let remaining = levels;
    while (node && node.nodeType === Node.ELEMENT_NODE) {
      parts.unshift(shortSelector(node));
      if (remaining <= 0 || node === document.documentElement) break;
      node = node.parentElement;
      remaining--;
    }
    return parts.join(" › ");
  }

  function getAncestorAtLevel(el, levels) {
    let node = el;
    let count = levels;
    while (count > 0 && node.parentElement && node.parentElement !== document.documentElement) {
      node = node.parentElement;
      count--;
    }
    return node;
  }

  function truncate(str, max) {
    if (str.length <= max) return str;
    return `${str.slice(0, max - 1)}…`;
  }

  // Safely build syntax-highlighted lines AND plain text without innerHTML
  function serializeTree(rootEl, targetEl) {
    const lines = []; // each entry: { parts: [{ cls, text }], isTarget: boolean, raw: string }
    const chain = new Set();
    let p = targetEl;
    while (p && p.nodeType === Node.ELEMENT_NODE) {
      chain.add(p);
      if (p === rootEl) break;
      p = p.parentElement;
    }

    function pushLine(parts, isTarget = false) {
      if (lines.length >= MAX_LINES) return;
      lines.push({
        parts,
        isTarget,
        raw: parts.map((part) => part.text).join(""),
      });
    }

    function pushOverflowComment(indent, count) {
      const more = t("htmlMoreNodes", [String(count)], `${count} more line(s)/node(s)`);
      pushLine([
        { cls: "tok-indent", text: indent },
        { cls: "tok-comment", text: `<!-- … ${more} -->` },
      ]);
    }

    function formatAttrParts(attr) {
      const val = attr.name === "class" ? attr.value.replace(/\s+/g, " ").trim() : attr.value;
      const parts = [{ cls: "tok-attr", text: attr.name }];
      if (val !== "") {
        parts.push({ cls: "tok-punct", text: '="' });
        parts.push({ cls: "tok-val", text: truncate(val, MAX_ATTR_LEN) });
        parts.push({ cls: "tok-punct", text: '"' });
      }
      return parts;
    }

    function openTagInlineParts(el, indent, selfClosing = false) {
      const parts = [
        { cls: "tok-indent", text: indent },
        { cls: "tok-punct", text: "<" },
        { cls: "tok-tag", text: el.tagName.toLowerCase() },
      ];
      for (const attr of getAttributes(el)) {
        if (attr.name === HOST_ATTR) continue;
        parts.push({ cls: "tok-plain", text: " " });
        parts.push(...formatAttrParts(attr));
      }
      parts.push({ cls: "tok-punct", text: selfClosing ? " />" : ">" });
      return parts;
    }

    function pushOpenTag(el, indent, isTarget = false, selfClosing = false, inlineCloseTag = null) {
      const attrs = getAttributes(el).filter((a) => a.name !== HOST_ATTR);
      const inline = openTagInlineParts(el, indent, selfClosing);
      const inlineTextLen = inline.reduce((acc, p) => acc + p.text.length, 0);
      const tag = el.tagName.toLowerCase();

      const shouldWrapAttrs =
        attrs.length >= 3 || (attrs.length > 0 && inlineTextLen > PRETTY_LINE_LEN);

      if (!shouldWrapAttrs) {
        if (inlineCloseTag !== null) {
          pushLine(
            [
              ...inline,
              ...inlineCloseTag,
              { cls: "tok-punct", text: "</" },
              { cls: "tok-tag", text: tag },
              { cls: "tok-punct", text: ">" },
            ],
            isTarget
          );
        } else {
          pushLine(inline, isTarget);
        }
        return true;
      }

      // Prettier-style multi-line opening tag with one attribute per line
      pushLine(
        [
          { cls: "tok-indent", text: indent },
          { cls: "tok-punct", text: "<" },
          { cls: "tok-tag", text: tag },
        ],
        isTarget
      );
      const attrIndent = `${indent}  `;
      for (const attr of attrs) {
        pushLine([{ cls: "tok-indent", text: attrIndent }, ...formatAttrParts(attr)], isTarget);
      }
      pushLine(
        [
          { cls: "tok-indent", text: indent },
          { cls: "tok-punct", text: selfClosing ? "/>" : ">" },
        ],
        isTarget
      );
      if (inlineCloseTag !== null) {
        if (inlineCloseTag.length > 0) {
          pushLine([{ cls: "tok-indent", text: attrIndent }, ...inlineCloseTag], isTarget);
        }
        pushLine(closeTagParts(el, indent), isTarget);
      }
      return false;
    }

    function closeTagParts(el, indent) {
      return [
        { cls: "tok-indent", text: indent },
        { cls: "tok-punct", text: "</" },
        { cls: "tok-tag", text: el.tagName.toLowerCase() },
        { cls: "tok-punct", text: ">" },
      ];
    }

    function visit(node, depth) {
      if (lines.length >= MAX_LINES) return;
      if (node.nodeType === Node.ELEMENT_NODE && node.hasAttribute?.(HOST_ATTR)) return;
      const indent = "  ".repeat(depth);

      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.textContent.replace(/\s+/g, " ").trim();
        if (!txt) return;
        pushLine([
          { cls: "tok-indent", text: indent },
          { cls: "tok-text", text: truncate(txt, MAX_TEXT_LEN) },
        ]);
        return;
      }

      if (node.nodeType === Node.COMMENT_NODE) {
        const c = node.textContent.replace(/\s+/g, " ").trim();
        pushLine([
          { cls: "tok-indent", text: indent },
          { cls: "tok-comment", text: `<!-- ${truncate(c, 50)} -->` },
        ]);
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const tag = node.tagName.toLowerCase();
      const isTarget = node === targetEl;
      const isVoid = VOID_TAGS.has(tag);

      if (isVoid) {
        pushOpenTag(node, indent, isTarget, false, null);
        return;
      }

      // Collapse non-ancestor siblings when inspecting parents for clarity
      if (collapseSiblings && node !== rootEl && node !== targetEl && !chain.has(node)) {
        // Still allow children inside targetEl; only collapse siblings of the chain
        const parentIsChain =
          node.parentElement && chain.has(node.parentElement) && node.parentElement !== targetEl;
        if (parentIsChain) {
          pushOpenTag(node, indent, false, false, [{ cls: "tok-comment", text: "…" }]);
          return;
        }
      }

      const childNodes = Array.from(node.childNodes).filter((n) => {
        if (n.nodeType === Node.ELEMENT_NODE && n.hasAttribute?.(HOST_ATTR)) return false;
        if (n.nodeType === Node.TEXT_NODE) return n.textContent.trim().length > 0;
        return n.nodeType === Node.ELEMENT_NODE || n.nodeType === Node.COMMENT_NODE;
      });

      // Empty element on a single line (or nicely wrapped if many attrs)
      if (childNodes.length === 0) {
        pushOpenTag(node, indent, isTarget, false, []);
        return;
      }

      // Single short text child inline when opening tag is compact
      if (
        childNodes.length === 1 &&
        childNodes[0].nodeType === Node.TEXT_NODE &&
        childNodes[0].textContent.trim().length <= 45
      ) {
        const txt = childNodes[0].textContent.replace(/\s+/g, " ").trim();
        pushOpenTag(node, indent, isTarget, false, [{ cls: "tok-text", text: txt }]);
        return;
      }

      pushOpenTag(node, indent, isTarget, false, null);

      let skipped = 0;
      for (const child of childNodes) {
        if (lines.length >= MAX_LINES - 2) {
          skipped++;
          continue;
        }
        visit(child, depth + 1);
      }
      if (skipped > 0) {
        pushOverflowComment("  ".repeat(depth + 1), skipped);
      }

      if (lines.length < MAX_LINES) {
        pushLine(closeTagParts(node, indent), isTarget);
      }
    }

    visit(rootEl, 0);
    return lines;
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.4;
      }
      .outline {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid #22d3ee;
        background: rgba(34, 211, 238, 0.08);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .outline-parent {
        position: fixed;
        box-sizing: border-box;
        ${dashedEdge("#a855f7").trim()}
        background: rgba(168, 85, 247, 0.04);
        border-radius: 4px;
        pointer-events: none;
      }
      .card[hidden] {
        display: none !important;
      }
      .card {
        position: fixed;
        box-sizing: border-box;
        width: min(540px, calc(100% - 16px));
        max-height: min(480px, calc(100vh - 24px));
        overflow: hidden;
        display: flex;
        flex-direction: column;
        background: rgba(15, 20, 27, 0.97);
        color: #e6edf3;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 8px;
        box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5);
        pointer-events: none;
        z-index: 2147483647;
        backdrop-filter: blur(8px);
      }
      .card-head {
        padding: 8px 11px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .breadcrumb {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        color: #79c0ff;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
        flex: 1 1 auto;
      }
      .level-pill {
        flex-shrink: 0;
        padding: 1px 7px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        background: rgba(168, 85, 247, 0.25);
        color: #d8b4fe;
        border: 1px solid rgba(216, 180, 254, 0.35);
      }
      .notice {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        padding: 8px 16px;
        border-radius: 999px;
        background: #1a7f37;
        color: #ffffff;
        font-size: 14px;
        font-weight: 700;
        white-space: nowrap;
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.6);
      }
      .notice.is-error {
        background: #cf222e;
      }
      .notice[hidden] {
        display: none;
      }
      .code-box {
        padding: 9px 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        tab-size: 2;
        overflow: hidden;
        white-space: pre-wrap;
        word-break: break-word;
      }
      .code-line {
        display: block;
        padding: 0 6px;
        border-left: 3px solid transparent;
        border-radius: 2px;
      }
      .code-line.is-target {
        background: rgba(34, 211, 238, 0.11);
        border-left-color: #22d3ee;
      }
      .tok-punct { color: #8b949e; }
      .tok-tag { color: #7ee787; font-weight: 600; }
      .tok-attr { color: #ffa657; }
      .tok-val { color: #a5d6ff; }
      .tok-text { color: #e6edf3; }
      .tok-comment { color: #8b949e; font-style: italic; }
      .card-foot {
        padding: 5px 11px;
        border-top: 1px solid rgba(255, 255, 255, 0.10);
        font-size: 11px;
        color: #8b949e;
        display: flex;
        justify-content: space-between;
        gap: 8px;
      }
      .hud-btn {
        appearance: none;
        border: none;
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        min-width: 22px;
        height: 22px;
        border-radius: 999px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        font-weight: 700;
        line-height: 1;
        padding: 0 5px;
      }
      .hud-btn:hover {
        background: rgba(255, 255, 255, 0.26);
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    const layer = makeEl("div", "layer");
    parentOutlineEl = makeEl("div", "outline-parent");
    outlineEl = makeEl("div", "outline");
    cardEl = makeEl("div", "card");
    noticeEl = makeEl("div", "notice");
    noticeEl.setAttribute("role", "status");
    for (const el of [parentOutlineEl, outlineEl, cardEl, noticeEl]) el.hidden = true;
    layer.append(parentOutlineEl, outlineEl, cardEl);
    hudTextEl = shell.mount([layer], "", [
      makeButton(
        "hud-btn",
        "−",
        t("htmlFewerParents", undefined, "Decrease parent levels"),
        () => changeParentLevels(-1),
        t("htmlFewerParentsKey", undefined, "Fewer parent levels (-)")
      ),
      makeButton(
        "hud-btn",
        "+",
        t("htmlMoreParents", undefined, "Increase parent levels"),
        () => changeParentLevels(1),
        t("htmlMoreParentsKey", undefined, "More parent levels (+)")
      ),
    ]);
    updateHudText();
  }

  function updateHudText() {
    if (!hudTextEl) return;
    hudTextEl.textContent = `HTML · ${parentLevels === 0 ? t("hudHoverElement", undefined, "Hover element") : parentsText()}`;
  }

  function parentsText() {
    return tCount("htmlParents", parentLevels, "+1 parent", `+${parentLevels} parents`);
  }

  function renderCard(el, x, y) {
    if (!cardEl || !outlineEl || !parentOutlineEl) return;

    const rootEl = getAncestorAtLevel(el, parentLevels);
    const elRect = el.getBoundingClientRect();

    placeBox(outlineEl, addCoverage(el, elRect), 1);
    outlineEl.hidden = false;

    if (rootEl !== el) {
      const pRect = rootEl.getBoundingClientRect();
      placeBox(parentOutlineEl, addCoverage(rootEl, pRect), 3);
      parentOutlineEl.hidden = false;
    } else {
      parentOutlineEl.hidden = true;
    }

    const head = document.createElement("div");
    head.className = "card-head";

    const crumb = document.createElement("span");
    crumb.className = "breadcrumb";
    crumb.textContent = buildBreadcrumb(el, parentLevels);

    const pill = document.createElement("span");
    pill.className = "level-pill";
    pill.textContent = parentLevels === 0 ? t("pillHtmlSelf", undefined, "self") : parentsText();

    head.append(crumb, pill);

    const lines = serializeTree(rootEl, el);
    lastRootEl = rootEl;

    const codeBox = document.createElement("div");
    codeBox.className = "code-box";
    const frag = document.createDocumentFragment();
    for (const line of lines) {
      const lineEl = document.createElement("span");
      lineEl.className = line.isTarget ? "code-line is-target" : "code-line";
      for (const part of line.parts) {
        const span = document.createElement("span");
        span.className = part.cls;
        span.textContent = part.text;
        lineEl.appendChild(span);
      }
      frag.appendChild(lineEl);
    }
    codeBox.appendChild(frag);

    const foot = document.createElement("div");
    foot.className = "card-foot";
    const leftHint = document.createElement("span");
    leftHint.textContent = t(
      "htmlKeys",
      undefined,
      "+ / - parents · C copy HTML · S copy selector (click page first)"
    );
    const rightHint = document.createElement("span");
    rightHint.textContent = `${Math.round(elRect.width)}×${Math.round(elRect.height)}px`;
    foot.append(leftHint, rightHint);

    cardEl.replaceChildren(head, codeBox, foot, noticeEl);
    cardEl.hidden = false;

    placeCard(cardEl, x, y);
  }

  function showOverlay(stack) {
    const target = stack.find((el) => el !== document.documentElement);
    if (target) {
      activeEl = target;
      renderCard(target, hover.pointer.x, hover.pointer.y);
    } else if (activeEl) {
      hideOverlay();
    }
  }

  function hideOverlay() {
    activeEl = null;
    if (outlineEl) outlineEl.hidden = true;
    if (parentOutlineEl) parentOutlineEl.hidden = true;
    if (cardEl) cardEl.hidden = true;
  }

  function onScroll() {
    if (!enabled || !activeEl?.isConnected) return;
    const rect = activeEl.getBoundingClientRect();
    placeBox(outlineEl, addCoverage(activeEl, rect), 1);

    const rootEl = getAncestorAtLevel(activeEl, parentLevels);
    if (rootEl && rootEl !== activeEl && rootEl.isConnected) {
      const pRect = rootEl.getBoundingClientRect();
      placeBox(parentOutlineEl, addCoverage(rootEl, pRect), 3);
      parentOutlineEl.hidden = false;
    } else if (parentOutlineEl) {
      parentOutlineEl.hidden = true;
    }
  }

  function changeParentLevels(delta) {
    const next = Math.max(0, Math.min(5, parentLevels + delta));
    if (next === parentLevels) return;
    parentLevels = next;
    updateHudText();
    if (activeEl) {
      renderCard(activeEl, hover.pointer.x, hover.pointer.y);
    }
    sendToWorker({ type: "HTML_OPTS_CHANGED", parentLevels, collapseSiblings });
  }

  function showCopyNotice(text) {
    cancelNotice?.();
    if (!enabled) return;
    noticeEl.textContent = text ? `✓ ${text}` : t("cardCopyFailed", undefined, "Copy failed");
    noticeEl.classList.toggle("is-error", !text);
    noticeEl.hidden = false;
    cancelNotice = startTimer(() => {
      noticeEl.hidden = true;
    }, 1500);
  }

  // A CSS selector that matches only this element, as short as an ID allows
  function getUniqueSelector(el) {
    const root = el.getRootNode();
    const isUnique = (selector) => root.querySelectorAll(selector).length === 1;
    const parts = [];
    for (let node = el; node; node = node.parentElement) {
      const id = node.getAttribute("id");
      if (id && isUnique(`#${CSS.escape(id)}`)) {
        parts.unshift(`#${CSS.escape(id)}`);
        break;
      }
      const tag = CSS.escape(node.localName);
      const siblings = [...(node.parentNode?.children ?? [])].filter(
        (other) => other.localName === node.localName
      );
      parts.unshift(
        siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(node) + 1})` : tag
      );
      if (node.parentElement && isUnique(parts.join(" > "))) break;
    }
    return parts.join(" > ");
  }

  async function copyText(text, notice) {
    if (!text) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(text);
      showCopyNotice(notice);
    } catch {
      // Fallback for plain http:// origins where navigator.clipboard is unavailable.
      // Use a one-time copy listener without focusing a textarea so page focus is preserved
      // and we only report success if the copy event actually ran.
      let copied = false;
      const onCopy = (ev) => {
        if (!ev.clipboardData) return;
        ev.clipboardData.setData("text/plain", text);
        ev.preventDefault();
        copied = true;
      };
      try {
        document.addEventListener("copy", onCopy, { once: true });
        document.execCommand("copy");
      } catch {
        // Ignore execCommand errors
      } finally {
        document.removeEventListener("copy", onCopy);
      }
      showCopyNotice(copied ? notice : "");
    }
  }
  function onKeyDown(e) {
    // Ignore key events that scripts of the page create, they could write to the clipboard
    if (!enabled || !e.isTrusted) return;
    if (isEditableTarget(e)) return;

    const noMod = !e.ctrlKey && !e.metaKey;
    if (noMod && (e.key === "+" || e.key === "=" || e.key === "]")) {
      changeParentLevels(1);
    } else if (noMod && (e.key === "-" || e.key === "[")) {
      changeParentLevels(-1);
    } else if (
      (e.key === "c" || e.key === "C") &&
      noMod &&
      !e.altKey &&
      activeEl &&
      lastRootEl?.isConnected
    ) {
      copyText(serializeFullHtml(lastRootEl), t("htmlCopied", undefined, "HTML copied"));
    } else if ((e.key === "s" || e.key === "S") && noMod && !e.altKey && activeEl?.isConnected) {
      copyText(getUniqueSelector(activeEl), t("htmlSelectorCopied", undefined, "Selector copied"));
    }
  }

  function enable() {
    if (enabled) {
      ensureHost();
      updateHudText();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    updateHudText();

    hover.start();
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    lastRootEl = null;
    hover.stop();
    cancelNotice?.();
    hideOverlay();

    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onScroll);

    return getStatus();
  }

  function getStatus() {
    return { enabled, parentLevels, collapseSiblings };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "HTML_GET_STATUS") {
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "HTML_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "HTML_SET_OPTIONS") {
      if (typeof message.parentLevels === "number") {
        parentLevels = Math.max(0, Math.min(5, Math.round(message.parentLevels)));
      }
      if (typeof message.collapseSiblings === "boolean") {
        collapseSiblings = message.collapseSiblings;
      }
      updateHudText();
      if (enabled && activeEl) {
        renderCard(activeEl, hover.pointer.x, hover.pointer.y);
      }
      sendResponse(getStatus());
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
