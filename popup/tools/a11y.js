// Accessibility Quick Audit tool UI module
// Runs 20 high-signal WCAG & semantic HTML checks on the active tab.
import {
  computeGrade,
  countByStatus,
  highlightInPage,
  injectPageHelpers,
  isInjectableUrl as isHttpUrl,
  runInPage,
  t,
} from "./shared.js";
import {
  createEmptyState,
  createSummary,
  makeDetailsRow,
  makeElementList,
  makeStaticRow,
  makeStatusBadge,
  notCheckedText,
  unscannedText,
} from "./ui.js";

// Executed inside active tab's top frame, after injectPageHelpers()
function runA11yAudit() {
  const {
    collapseWhitespace,
    describeUnscanned,
    findUnscanned,
    getElementBounds,
    getPlaceholderName,
    getReferencedText,
    getVisibleText,
    isElementVisible,
    labelHidesText,
    measureTargets,
    shortSelector,
  } = window.__pageBenchShared;
  const isVisible = (el) =>
    isElementVisible(el, { ownBox: true }) && window.getComputedStyle(el).opacity !== "0";
  // Headings and landmarks can have no box of their own (display: contents)
  const hasVisibleContent = (el) =>
    isElementVisible(el) && window.getComputedStyle(el).opacity !== "0";
  const hasName = (el) =>
    Boolean(
      collapseWhitespace(el.getAttribute("aria-label")) ||
        getReferencedText(el.getAttribute("aria-labelledby")) ||
        getVisibleText(el) ||
        collapseWhitespace(el.getAttribute("title"))
    );

  // Mark elements with unique audit indices so the popup can scroll to & pulse them
  // Reuse marker ID if the same element fails multiple checks.
  let markerSeq = 0;
  const mark = (el, detail = "") => {
    let id = el.getAttribute("data-pb-a11y-id");
    if (!id) {
      id = `a11y-${++markerSeq}`;
      el.setAttribute("data-pb-a11y-id", id);
    }
    return { markerId: id, selector: shortSelector(el), detail };
  };

  // Clear previous markers
  for (const old of document.querySelectorAll("[data-pb-a11y-id]")) {
    old.removeAttribute("data-pb-a11y-id");
  }

  const checks = [];

  // 1. <html lang>
  const htmlLang = collapseWhitespace(document.documentElement?.getAttribute("lang"));
  // Finds codes such as "de_DE" or "english". Codes with three letters are too many to know them.
  const isLanguageCode = (code) => {
    try {
      const { language } = new Intl.Locale(code);
      if (language.length !== 2) return language.length === 3;
      const names = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
      return Boolean(names.of(language));
    } catch {
      return false;
    }
  };
  const isLangValid = isLanguageCode(htmlLang);
  checks.push({
    id: "lang",
    severity: "fail",
    weight: 10,
    status: isLangValid ? "pass" : "fail",
    meta: { htmlLang, isLangValid },
    items: [],
  });

  // 2. <title>
  const title = collapseWhitespace(document.title);
  checks.push({
    id: "title",
    severity: "fail",
    weight: 10,
    status: title ? "pass" : "fail",
    meta: { title },
    items: [],
  });

  // 3. Images missing alt (ignore decorative role="presentation"/"none" or aria-hidden, accept aria-label/labelledby)
  const missingAlt = [];
  // The name of the file, or only the type of an image whose content is in the address
  const getFileName = (src) => {
    const address = src.trim();
    if (/^data:/i.test(address)) return address.slice(0, 60).split(/[;,]/)[0];
    const path = address.split(/[?#]/)[0];
    return path.split("/").findLast(Boolean) ?? "";
  };
  // A screen reader reads "IMG_1234.jpg" aloud, which says nothing about the picture
  const fileNameAlt = [];
  const isFileName = (text, src) => {
    if (/[\w)-]\.(?:jpe?g|png|gif|webp|avif|svg|bmp|tiff?|ico|heic)$/i.test(text)) return true;
    if (/^(?:img|dsc[fn]?|pxl|image|photo|screenshot)[-_ ]?\d{3,}/i.test(text)) return true;
    let name = getFileName(src);
    try {
      name = decodeURIComponent(name);
    } catch {
      // Keep the name as it is
    }
    // Words such as "logo" for logo.png are fine
    return text === name.replace(/\.\w+$/, "") && /_|\d{4}/.test(text) && !/\s/.test(text);
  };
  for (const img of document.querySelectorAll("img")) {
    if (img.closest("[data-pagebench]") || !isVisible(img)) continue;
    const role = (img.getAttribute("role") || "").trim().toLowerCase();
    if (
      role === "presentation" ||
      role === "none" ||
      img.closest('[aria-hidden="true"]') ||
      collapseWhitespace(img.getAttribute("aria-label")) ||
      getReferencedText(img.getAttribute("aria-labelledby"))
    ) {
      continue;
    }
    if (!img.hasAttribute("alt")) {
      missingAlt.push(mark(img, getFileName(img.getAttribute("src") ?? "")));
      continue;
    }
    const alt = collapseWhitespace(img.getAttribute("alt"));
    if (alt && isFileName(alt, img.currentSrc || img.src)) {
      fileNameAlt.push(mark(img, `alt="${alt}"`));
    }
  }
  checks.push({
    id: "alt",
    severity: "fail",
    weight: 15,
    status: missingAlt.length > 0 ? "fail" : fileNameAlt.length > 0 ? "warn" : "pass",
    meta: { count: missingAlt.length, fileNameCount: fileNameAlt.length },
    items: [...missingAlt, ...fileNameAlt].slice(0, 20),
  });

  // 4. Unlabeled form controls
  const unlabeledInputs = [];
  const placeholderInputs = [];
  for (const el of document.querySelectorAll(
    "input:not([type='hidden']):not([type='submit']):not([type='reset']):not([type='button']):not([type='image']), select, textarea"
  )) {
    // Such as traps for spam bots. Check 12 reports hidden fields that the keyboard still reaches.
    if (el.closest("[data-pagebench], [aria-hidden='true']") || !isVisible(el)) continue;
    const hasAria =
      Boolean(collapseWhitespace(el.getAttribute("aria-label"))) ||
      Boolean(getReferencedText(el.getAttribute("aria-labelledby"))) ||
      Boolean(collapseWhitespace(el.getAttribute("title")));
    const hasLabel =
      el.labels && Array.from(el.labels).some((l) => getVisibleText(l, el).length > 0);
    if (hasAria || hasLabel) continue;
    if (getPlaceholderName(el)) {
      placeholderInputs.push({ ...mark(el), detailCode: "placeholderOnly" });
    } else {
      unlabeledInputs.push(mark(el, el.getAttribute("name") || el.getAttribute("type") || ""));
    }
  }
  checks.push({
    id: "labels",
    severity: "fail",
    weight: 15,
    status: unlabeledInputs.length > 0 ? "fail" : placeholderInputs.length > 0 ? "warn" : "pass",
    meta: { count: unlabeledInputs.length, placeholderCount: placeholderInputs.length },
    items: [...unlabeledInputs, ...placeholderInputs].slice(0, 20),
  });

  // 5. Empty links
  const links = Array.from(document.querySelectorAll("a[href]")).filter(
    (a) => !a.closest("[data-pagebench], [aria-hidden='true']") && isVisible(a)
  );
  const emptyLinks = links
    .filter((a) => !hasName(a))
    .map((a) => mark(a, a.getAttribute("href") || ""));
  checks.push({
    id: "links",
    severity: "fail",
    weight: 12,
    status: emptyLinks.length === 0 ? "pass" : "fail",
    meta: { count: emptyLinks.length },
    items: emptyLinks.slice(0, 20),
  });

  // 6. Empty buttons
  const emptyBtns = [];
  const hasButtonName = (el) => {
    if (el.localName !== "input" || !/^(?:button|submit|reset|image)$/.test(el.type)) {
      return hasName(el);
    }
    // The browser gives submit and reset buttons a text if they have no value attribute
    const text = el.getAttribute(el.type === "image" ? "alt" : "value");
    if (text === null && (el.type === "submit" || el.type === "reset")) return true;
    const hasLabel = Array.from(el.labels ?? []).some((label) => getVisibleText(label, el));
    return Boolean(collapseWhitespace(text)) || hasLabel || hasName(el);
  };
  // Links are part of check 5. The content of web components is not readable here.
  for (const b of document.querySelectorAll(
    "button, [role='button' i]:not(a[href]), input:is([type='button' i], [type='submit' i], [type='reset' i], [type='image' i])"
  )) {
    if (b.closest("[data-pagebench]") || b.closest('[aria-hidden="true"]') || !isVisible(b)) {
      continue;
    }
    if (!b.localName.includes("-") && !hasButtonName(b)) {
      const detail = b.getAttribute("type") || b.getAttribute("role") || "button";
      emptyBtns.push(mark(b, detail));
    }
  }
  checks.push({
    id: "buttons",
    severity: "fail",
    weight: 12,
    status: emptyBtns.length === 0 ? "pass" : "fail",
    meta: { count: emptyBtns.length },
    items: emptyBtns.slice(0, 20),
  });

  // 7. Heading hierarchy
  const headingIssues = [];
  let prevLvl = 0;
  let h1Count = 0;
  for (const h of document.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (!hasVisibleContent(h)) continue;
    const lvl = Number.parseInt(h.tagName[1], 10);
    if (lvl === 1) h1Count++;
    if (!hasName(h)) {
      headingIssues.push({ ...mark(h, ""), detailCode: "emptyHeading" });
    } else if (prevLvl > 0 && lvl > prevLvl + 1) {
      headingIssues.push({ ...mark(h, ""), detailCode: "skippedHeading", prevLvl, lvl });
    }
    prevLvl = lvl;
  }
  const hasHeadingIssue = h1Count !== 1 || headingIssues.length > 0;
  checks.push({
    id: "headings",
    severity: "warn",
    weight: 8,
    status: hasHeadingIssue ? "warn" : "pass",
    meta: { h1Count, issueCount: headingIssues.length },
    items: headingIssues.slice(0, 20),
  });

  // 8. Landmarks & redundant roles
  const mainCount = Array.from(document.querySelectorAll("main, [role='main']")).filter(
    hasVisibleContent
  ).length;
  const redundantItems = [];
  const secAnc = "article, aside, main, nav, section";
  const implicitMap = {
    main: "main",
    nav: "navigation",
    search: "search",
    aside: "complementary",
  };
  for (const el of document.querySelectorAll("[role]")) {
    if (!hasVisibleContent(el)) continue;
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") || "").trim().toLowerCase();
    let implicit = implicitMap[tag] || null;
    if (tag === "header" && !el.parentElement?.closest(secAnc)) implicit = "banner";
    if (tag === "footer" && !el.parentElement?.closest(secAnc)) implicit = "contentinfo";
    if (implicit && role === implicit) {
      redundantItems.push(mark(el, `role="${role}"`));
    }
  }
  // Hints without an effect on the grade, because the standards allow both. The ARIA guide (APG)
  // recommends complementary landmarks outside of all others.
  const nestedAsides = [];
  for (const el of document.querySelectorAll("aside, [role='complementary' i]")) {
    if (!el.parentElement?.closest("main, [role='main' i]") || !hasVisibleContent(el)) continue;
    if (el.closest("[data-pagebench], [aria-hidden='true']")) continue;
    const role = collapseWhitespace(el.getAttribute("role")).toLowerCase();
    if (role && role !== "complementary") continue;
    // Without a name, an <aside> inside an <article> or <section> is not a landmark
    const isNamed =
      collapseWhitespace(el.getAttribute("aria-label")) ||
      getReferencedText(el.getAttribute("aria-labelledby")) ||
      collapseWhitespace(el.getAttribute("title"));
    if (!role && !isNamed && el.parentElement.closest("article, aside, nav, section")) continue;
    nestedAsides.push({ ...mark(el), detailCode: "nestedAside" });
  }
  const doubleRequired = [];
  for (const el of document.querySelectorAll(
    ":is(input, select, textarea)[required][aria-required='true' i]"
  )) {
    if (el.closest("[data-pagebench], [aria-hidden='true']") || !isVisible(el)) continue;
    doubleRequired.push({ ...mark(el), detailCode: "doubleRequired" });
  }
  const hasLandmarkIssue = mainCount !== 1 || redundantItems.length > 0;
  const hasLandmarkHint = nestedAsides.length > 0 || doubleRequired.length > 0;
  checks.push({
    id: "landmarks",
    severity: "warn",
    weight: 6,
    status: hasLandmarkIssue ? "warn" : hasLandmarkHint ? "info" : "pass",
    meta: {
      mainCount,
      redundantCount: redundantItems.length,
      asideCount: nestedAsides.length,
      requiredCount: doubleRequired.length,
    },
    items: [...redundantItems, ...nestedAsides, ...doubleRequired].slice(0, 20),
  });

  // 9. Duplicate IDs
  const idMap = new Map();
  for (const el of document.querySelectorAll("[id]")) {
    if (!el.id) continue;
    const list = idMap.get(el.id) || [];
    list.push(el);
    idMap.set(el.id, list);
  }
  // WCAG 2.2 has no rule against duplicate IDs. They do harm if something points to them, because
  // the browser then always uses the first element.
  const REFERENCE_ATTRS =
    "for aria-labelledby aria-describedby aria-controls aria-owns aria-activedescendant aria-details aria-errormessage headers list form popovertarget".split(
      " "
    );
  const usedIds = new Set();
  for (const el of document.querySelectorAll(REFERENCE_ATTRS.map((a) => `[${a}]`).join(", "))) {
    for (const attr of REFERENCE_ATTRS) {
      for (const id of (el.getAttribute(attr) || "").split(/\s+/)) usedIds.add(id);
    }
  }
  const usedDupes = [];
  const unusedDupes = [];
  for (const [id, list] of idMap.entries()) {
    if (list.length < 2) continue;
    const item = mark(list[0], `#${id} (×${list.length})`);
    if (usedIds.has(id)) usedDupes.push({ ...item, detailCode: "usedId" });
    else unusedDupes.push(item);
  }
  const dupeItems = [...usedDupes, ...unusedDupes];
  checks.push({
    id: "dupeIds",
    severity: "fail",
    weight: 8,
    status: usedDupes.length > 0 ? "fail" : unusedDupes.length > 0 ? "warn" : "pass",
    meta: { count: dupeItems.length, usedCount: usedDupes.length },
    items: dupeItems.slice(0, 20),
  });

  // 10. Positive tabindex
  const posTab = [];
  for (const el of document.querySelectorAll("[tabindex]")) {
    if (!isVisible(el)) continue;
    const ti = Number.parseInt(el.getAttribute("tabindex") || "0", 10);
    if (ti > 0) posTab.push(mark(el, `tabindex="${ti}"`));
  }
  checks.push({
    id: "tabindex",
    severity: "warn",
    weight: 6,
    status: posTab.length === 0 ? "pass" : "warn",
    meta: { count: posTab.length },
    items: posTab.slice(0, 20),
  });

  // 11. CSS-reordered focus order: compares the Tab order of flex/grid items with their position.
  // CSS properties only pre-select containers and explain the cause, geometry decides.
  const TAB_STOP_SEL =
    "a[href], area[href], button, input:not([type='hidden']), select, textarea, summary, iframe, audio[controls], video[controls], [tabindex], [contenteditable]:not([contenteditable='false'])";
  const tabStops = [];
  const radioGroups = new Map();
  for (const el of document.querySelectorAll(TAB_STOP_SEL)) {
    // A positive tabindex overrides the document order and is reported by check 10
    const tabIndex = Number.parseInt(el.getAttribute("tabindex") || "0", 10) || 0;
    if (tabIndex !== 0 || el.matches(":disabled") || !isVisible(el)) continue;
    if (el.closest("[data-pagebench], [aria-hidden='true'], [inert]")) continue;
    if (el.tagName === "INPUT" && el.type === "radio" && el.name) {
      // A radio group is one tab stop: the checked radio, else the first one
      const scope = el.form || document;
      if (!radioGroups.has(scope)) radioGroups.set(scope, new Map());
      const group = radioGroups.get(scope);
      const index = group.get(el.name);
      if (index !== undefined) {
        if (el.checked) tabStops[index] = null;
        else continue;
      }
      group.set(el.name, tabStops.length);
    }
    tabStops.push(el);
  }

  // Map each flex/grid container to its items that hold tab stops, in document order.
  // Walks up through parentElement: form.children breaks on <input name="children">.
  const itemsByContainer = new Map();
  const walked = new Set();
  for (const stop of tabStops) {
    if (!stop) continue;
    let item = stop;
    let parent = stop.parentElement;
    while (parent) {
      const display = window.getComputedStyle(parent).display;
      if (display === "contents") {
        // Its children take part in the layout of the next box up
        parent = parent.parentElement;
        continue;
      }
      if (/^(inline-)?(flex|grid)$/.test(display)) {
        if (!itemsByContainer.has(parent)) itemsByContainer.set(parent, new Map());
        const items = itemsByContainer.get(parent);
        if (!items.has(item)) items.set(item, stop);
      }
      if (walked.has(parent)) break;
      walked.add(parent);
      item = parent;
      parent = parent.parentElement;
    }
  }

  // Convert a viewport rect to [start, end] ranges that grow in reading direction
  const toLogicalBox = (rect, cst) => {
    const flip = ([start, end]) => [-end, -start];
    const x = [rect.left, rect.right];
    const y = [rect.top, rect.bottom];
    const wm = cst.writingMode || "horizontal-tb";
    const horizontal = wm.startsWith("horizontal");
    let inline = horizontal ? x : y;
    let block = horizontal ? y : x;
    if ((cst.direction === "rtl") !== (wm === "sideways-lr")) inline = flip(inline);
    if (wm.endsWith("-rl")) block = flip(block);
    return { inline, block };
  };
  const middle = ([start, end]) => (start + end) / 2;
  const isEarlier = (a, b) => middle(a) < middle(b) - 1;
  const shareLine = (a, b) =>
    Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > Math.min(a[1] - a[0], b[1] - b[0]) / 2;
  // Does `next` sit before `prev` when reading line by line? `cross` separates the lines.
  const isBefore = (next, prev, main, cross, ignoreSpans) => {
    if (!shareLine(next[cross], prev[cross])) return isEarlier(next[cross], prev[cross]);
    // Stacked items have no visual order
    if (shareLine(next[main], prev[main])) return false;
    // An item beside the lower part of a spanning item can be read before or after it
    if (ignoreSpans && next[cross][0] > prev[cross][0] + 1 && isEarlier(prev[cross], next[cross])) {
      return false;
    }
    return isEarlier(next[main], prev[main]);
  };

  const cssOrderItems = [];
  for (const [container, itemMap] of itemsByContainer) {
    if (itemMap.size < 2) continue;
    const cst = window.getComputedStyle(container);
    const isFlex = cst.display.endsWith("flex");
    const readingFlow = cst.readingFlow || "normal";
    // The browser already moves the focus in visual order
    if (isFlex ? readingFlow === "flex-visual" : /^grid-(rows|columns)$/.test(readingFlow)) {
      continue;
    }
    const usesReadingOrder =
      readingFlow === "source-order" || readingFlow === (isFlex ? "flex-flow" : "grid-order");
    const followsOrder = usesReadingOrder && readingFlow !== "source-order";

    const items = [];
    for (const [el, stop] of itemMap) {
      const st = window.getComputedStyle(el);
      if (st.position === "absolute" || st.position === "fixed") continue;
      const rect = el.getBoundingClientRect();
      const hasBox = rect.width > 0 && rect.height > 0;
      items.push({
        el,
        order: Number.parseInt(st.order, 10) || 0,
        readingOrder: usesReadingOrder ? Number.parseInt(st.readingOrder, 10) || 0 : 0,
        // "auto" and "span n" leave the position to the auto-placement
        placement: [st.gridRowStart, st.gridRowEnd, st.gridColumnStart, st.gridColumnEnd].filter(
          (line) => line && line !== "auto" && !line.startsWith("span")
        ),
        ...toLogicalBox(hasBox ? rect : stop.getBoundingClientRect(), cst),
      });
    }
    if (items.length < 2) continue;

    const causes = [];
    if (isFlex) {
      if (cst.flexDirection.endsWith("-reverse")) {
        causes.push(`flex-direction: ${cst.flexDirection}`);
      }
      if (cst.flexWrap === "wrap-reverse") causes.push("flex-wrap: wrap-reverse");
    } else {
      if (cst.gridAutoFlow.includes("dense")) causes.push(`grid-auto-flow: ${cst.gridAutoFlow}`);
      const placed = items.flatMap((item) => item.placement);
      if (placed.length > 0) {
        const named = cst.gridTemplateAreas !== "none" && placed.some((l) => /^[^\d-]/.test(l));
        causes.push(named ? "grid-template-areas" : "grid-row/grid-column");
      }
    }
    if (items.some((item) => item.order !== items[0].order)) causes.push("order");
    if (items.some((item) => item.readingOrder !== items[0].readingOrder)) {
      causes.push("reading-order");
    }
    if (causes.length === 0) continue;

    // From document order to Tab order
    items.sort((a, b) => a.readingOrder - b.readingOrder || (followsOrder ? a.order - b.order : 0));

    const isColumn = (isFlex ? cst.flexDirection : cst.gridAutoFlow).startsWith("column");
    const byRow = (next, prev) => isBefore(next, prev, "inline", "block", !isFlex && !isColumn);
    const byColumn = (next, prev) => isBefore(next, prev, "block", "inline", !isFlex && isColumn);
    // Each entry is a valid way to read the container. One that fits the Tab order is enough.
    let readings = [byRow, byColumn];
    if (isFlex && cst.flexWrap === "nowrap") {
      const main = isColumn ? "block" : "inline";
      readings = [(next, prev) => isEarlier(next[main], prev[main])];
    } else if (isFlex && !isColumn) {
      readings = [byRow];
    }
    const jumps = readings.map((goesBack) =>
      items.findIndex((item, i) => i > 0 && goesBack(item, items[i - 1]))
    );
    if (jumps.includes(-1)) continue;

    const [at] = jumps;
    const [from, to] = [shortSelector(items[at - 1].el), shortSelector(items[at].el)];
    const pair = from === to ? "" : ` (${from} ↔ ${to})`;
    cssOrderItems.push(mark(container, `${causes.join(", ")}${pair}`));
  }
  checks.push({
    id: "cssOrder",
    severity: "warn",
    weight: 6,
    status: cssOrderItems.length === 0 ? "pass" : "warn",
    meta: { count: cssOrderItems.length },
    items: cssOrderItems.slice(0, 20),
  });

  // 12. Focusable inside aria-hidden
  const ariaHiddenFocus = [];
  for (const el of document.querySelectorAll(
    "[aria-hidden='true'] a[href], [aria-hidden='true'] button, [aria-hidden='true'] input:not([type='hidden']), [aria-hidden='true'] select, [aria-hidden='true'] textarea, [aria-hidden='true'] [tabindex]"
  )) {
    if (el.matches(":disabled") || el.closest("[inert]")) continue;
    const tiAttr = el.getAttribute("tabindex");
    if (tiAttr !== null && Number.parseInt(tiAttr, 10) < 0) continue;
    if (!isVisible(el)) continue;
    ariaHiddenFocus.push({ ...mark(el, ""), detailCode: "focusableAriaHidden" });
  }
  checks.push({
    id: "ariaHidden",
    severity: "fail",
    weight: 10,
    status: ariaHiddenFocus.length === 0 ? "pass" : "fail",
    meta: { count: ariaHiddenFocus.length },
    items: ariaHiddenFocus.slice(0, 20),
  });

  // 13. Iframes missing title
  const untitledIframes = [];
  for (const frame of document.querySelectorAll("iframe")) {
    if (!isVisible(frame)) continue;
    // Not reachable for screen readers and the keyboard, such as a tracking or login helper frame
    if (frame.closest("[inert]")) continue;
    if (frame.closest('[aria-hidden="true"]') && frame.tabIndex < 0) continue;
    const name =
      getReferencedText(frame.getAttribute("aria-labelledby")) ||
      collapseWhitespace(frame.getAttribute("aria-label")) ||
      collapseWhitespace(frame.getAttribute("title"));
    if (!name) {
      untitledIframes.push(mark(frame, frame.getAttribute("src")?.slice(0, 40) || ""));
    }
  }
  checks.push({
    id: "iframes",
    severity: "warn",
    weight: 5,
    status: untitledIframes.length === 0 ? "pass" : "warn",
    meta: { count: untitledIframes.length },
    items: untitledIframes.slice(0, 20),
  });

  // 14. Zoom blocked by the viewport tag (WCAG 1.4.4). Chrome uses the last tag.
  const viewport = Array.from(document.querySelectorAll('meta[name="viewport" i]')).at(-1);
  const zoomLimits = [];
  for (const part of (viewport?.getAttribute("content") || "").split(/[,;]/)) {
    const [name, value = ""] = part.split("=").map((text) => text.trim().toLowerCase());
    const number = Number.parseFloat(value);
    const isBlocked =
      (name === "user-scalable" && (value === "no" || Math.abs(number) < 1)) ||
      (name === "maximum-scale" && number >= 0 && number < 2);
    if (isBlocked) zoomLimits.push(`${name}=${value}`);
  }
  checks.push({
    id: "zoom",
    severity: "fail",
    weight: 10,
    status: zoomLimits.length === 0 ? "pass" : "fail",
    meta: { limits: zoomLimits.join(", ") },
    items: [],
  });

  // 15. Labels and ARIA attributes that point to a missing ID
  const brokenRefs = [];
  for (const attr of ["for", "aria-labelledby", "aria-describedby", "aria-owns", "aria-controls"]) {
    const selector = attr === "for" ? "label[for]" : `[${attr}]`;
    for (const el of document.querySelectorAll(selector)) {
      if (el.closest("[data-pagebench]") || !hasVisibleContent(el)) continue;
      // The menu, dialog or tab panel of a closed control is often not in the page yet
      const isClosed =
        el.getAttribute("aria-expanded") === "false" ||
        el.getAttribute("aria-selected") === "false" ||
        el.hasAttribute("aria-haspopup");
      if (attr === "aria-controls" && isClosed) continue;
      const missing = el
        .getAttribute(attr)
        .split(/\s+/)
        .filter((id) => id && !document.getElementById(id));
      if (missing.length > 0) brokenRefs.push(mark(el, `${attr}="${missing.join(" ")}"`));
    }
  }
  checks.push({
    id: "references",
    severity: "warn",
    weight: 8,
    status: brokenRefs.length === 0 ? "pass" : "warn",
    meta: { count: brokenRefs.length },
    items: brokenRefs.slice(0, 20),
  });

  // 16. Roles that do not exist. "text" is not in the standard, but Safari supports it.
  const ROLES = new Set(
    `alert alertdialog application article associationlist associationlistitemkey
    associationlistitemvalue banner blockquote button caption cell checkbox code columnheader
    combobox comment complementary contentinfo definition deletion dialog directory document
    emphasis feed figure form generic grid gridcell group heading image img insertion link list
    listbox listitem log main mark marquee math menu menubar menuitem menuitemcheckbox
    menuitemradio meter navigation none note option paragraph presentation progressbar radio
    radiogroup region row rowgroup rowheader scrollbar search searchbox sectionfooter
    sectionheader separator slider spinbutton status strong subscript suggestion superscript
    switch tab table tablist tabpanel term text textbox time timer toolbar tooltip tree treegrid
    treeitem`.split(/\s+/)
  );
  const unknownRoles = [];
  for (const el of document.querySelectorAll("[role]")) {
    if (el.closest("[data-pagebench]") || !hasVisibleContent(el)) continue;
    const role = collapseWhitespace(el.getAttribute("role"));
    // The browser uses the first role that it knows. DPUB and graphics roles have a prefix.
    const isKnown = role
      .toLowerCase()
      .split(" ")
      .some((name) => ROLES.has(name) || /^(?:doc|graphics)-[a-z]+$/.test(name));
    if (role && !isKnown) unknownRoles.push(mark(el, `role="${role}"`));
  }
  checks.push({
    id: "roles",
    severity: "warn",
    weight: 6,
    status: unknownRoles.length === 0 ? "pass" : "warn",
    meta: { count: unknownRoles.length },
    items: unknownRoles.slice(0, 20),
  });

  // 17. Target size (WCAG 2.5.8), with the rules of the Touch Targets overlay
  const { small } = measureTargets();
  const tooSmall = small.filter((target) => target.severity === "fail").length;
  checks.push({
    id: "targets",
    severity: "fail",
    weight: 8,
    status: tooSmall === 0 ? "pass" : "fail",
    meta: { count: tooSmall, belowRecommended: small.length - tooSmall },
    items: small.slice(0, 20).map(({ el, w, h, severity }) => ({
      ...mark(el, `${w} × ${h} px`),
      detailCode: severity === "fail" ? "smallTarget" : "",
    })),
  });

  // 18. Data tables: header cells and the attributes that connect them with the other cells
  const cellsOf = (table) => Array.from(table.rows).flatMap((row) => Array.from(row.cells));
  const isHeader = (cell) =>
    cell.localName === "th" || /^(?:column|row)header$/.test(cell.getAttribute("role") ?? "");
  // Old pages also use tables for the layout, and these need no header cells
  const looksLikeData = (table, cells) => {
    if (/^(?:table|grid|treegrid)$/.test(table.getAttribute("role") ?? "")) return true;
    if (table.caption || table.tHead || cells.some(isHeader)) return true;
    const rows = Array.from(table.rows).filter((row) => row.cells.length > 0);
    if (rows.length < 3) return false;
    const usual = rows.map((row) => row.cells.length).sort((a, b) => a - b)[rows.length >> 1];
    if (usual < 2) return false;
    const evenRows = rows.filter((row) => row.cells.length === usual).length;
    if (evenRows < rows.length * 0.8) return false;
    const LAYOUT =
      "table, h1, h2, h3, h4, h5, h6, p + p, ul, ol, form, input, select, textarea, pre, code, iframe, video";
    if (table.querySelector(LAYOUT)) return false;
    // A list with an icon in front of each line
    const icons = cells.filter(
      (cell) => !cell.textContent.trim() && cell.querySelector("img, svg")
    );
    if (icons.length >= rows.length / 2) return false;
    const texts = cells.map((cell) => collapseWhitespace(cell.textContent)).filter(Boolean);
    return texts.length >= cells.length * 0.6 && texts.every((text) => text.length <= 120);
  };
  const tableProblems = [];
  let dataTables = 0;
  for (const table of document.querySelectorAll("table")) {
    if (!isElementVisible(table) || table.closest('[data-pagebench], [aria-hidden="true"]'))
      continue;
    const role = (table.getAttribute("role") ?? "").trim().toLowerCase();
    if (role === "presentation" || role === "none") continue;
    const cells = cellsOf(table);
    if (cells.length === 0 || !looksLikeData(table, cells)) continue;
    dataTables++;
    const add = (el, detailCode, detail = "") =>
      tableProblems.push({ ...mark(el, detail), detailCode });
    if (!cells.some(isHeader)) add(table, "tableNoHeaders");

    const ids = new Set(cells.map((cell) => cell.id).filter(Boolean));
    for (const cell of cells) {
      const row = cell.parentElement;
      // The corner between the column and the row headers has no meaning
      const isCorner =
        cell.cellIndex === 0 && (row.rowIndex === 0 || row.parentElement === table.tHead);
      // Buttons, fields, and icons have checks of their own
      const hasContent = () =>
        hasName(cell) || cell.querySelector("img, svg, button, input, select");
      if (isHeader(cell) && !isCorner && isElementVisible(cell) && !hasContent()) {
        add(cell, "tableEmptyHeader");
      }
      const scope = cell.localName === "th" ? collapseWhitespace(cell.getAttribute("scope")) : "";
      if (scope && !/^(?:row|col|rowgroup|colgroup)$/i.test(scope)) {
        add(cell, "tableScope", `scope="${scope}"`);
      }
      const missing = (cell.getAttribute("headers") ?? "")
        .split(/\s+/)
        .filter((id) => id && (!ids.has(id) || id === cell.id));
      if (missing.length > 0) add(cell, "tableHeaders", `headers="${missing.join(" ")}"`);
    }
  }
  checks.push({
    id: "tables",
    severity: "warn",
    weight: 8,
    status: tableProblems.length === 0 ? "pass" : "warn",
    meta: { count: tableProblems.length, tables: dataTables },
    items: tableProblems.slice(0, 20),
  });

  const shorten = (text) => (text.length > 60 ? `${text.slice(0, 59)}…` : text);

  // 19. Links whose label does not contain the visible text, with the rule of the Link Inspector
  const otherLabels = [];
  for (const a of links) {
    const label =
      getReferencedText(a.getAttribute("aria-labelledby")) ||
      collapseWhitespace(a.getAttribute("aria-label"));
    if (label && labelHidesText(a, label)) otherLabels.push(mark(a, `"${shorten(label)}"`));
  }
  checks.push({
    id: "linkLabels",
    severity: "warn",
    weight: 6,
    status: otherLabels.length === 0 ? "pass" : "warn",
    meta: { count: otherLabels.length },
    items: otherLabels.slice(0, 20),
  });

  // 20. Links that open a new tab without a note. Only a hint, because WCAG does not require the
  // note on level A or AA, and because the audit knows only the German and English words for it.
  const NEW_TAB =
    /\b(?:(?:new|another|separate)\s+(?:browser\s+)?(?:tab|window)|(?:neue|eigene|andere|separate)[mnrs]?\s+(?:browser[\s-]?)?(?:tab|fenster|registerkarte))\b/i;
  const baseTarget = document.querySelector("base[target]")?.getAttribute("target");
  const silentTabs = [];
  let hasOtherLanguage = false;
  for (const a of links) {
    const target = a.getAttribute("target") || baseTarget || "";
    if (target.toLowerCase() !== "_blank" || a.hasAttribute("download")) continue;
    if (/^\s*(?:mailto|tel|sms|javascript):/i.test(a.getAttribute("href"))) continue;
    const text = getVisibleText(a);
    const label = collapseWhitespace(a.getAttribute("aria-label"));
    const notes = [
      text,
      label,
      getReferencedText(a.getAttribute("aria-labelledby")),
      getReferencedText(a.getAttribute("aria-describedby")),
      a.getAttribute("aria-description"),
      a.getAttribute("title"),
      window.getComputedStyle(a, "::before").content,
      window.getComputedStyle(a, "::after").content,
    ];
    if (notes.some((note) => NEW_TAB.test(collapseWhitespace(note)))) continue;
    silentTabs.push(mark(a, shorten(label || text)));
    const language = a.closest("[lang]")?.getAttribute("lang") || "";
    if (language && !/^(?:de|en)\b/i.test(language)) hasOtherLanguage = true;
  }
  checks.push({
    id: "newTabs",
    severity: "info",
    weight: 0,
    status: silentTabs.length === 0 ? "pass" : "info",
    meta: { count: silentTabs.length, hasOtherLanguage },
    items: silentTabs.slice(0, 20),
  });

  // Visible shadow roots and iframes that this audit cannot look into (from overlay-shared.js)
  const unscanned = findUnscanned();
  const describeFrame = (frame) =>
    collapseWhitespace(frame.getAttribute("title")) ||
    (frame.src && URL.canParse(frame.src) ? new URL(frame.src).host : "");
  const unscannedItems = unscanned.slice(0, 20).map((el) => {
    const { width, height } = getElementBounds(el);
    return {
      ...mark(el, el.tagName === "IFRAME" ? describeFrame(el) : ""),
      // The content of a shadow root can be somewhere else, and then there is nothing to outline
      hasBox: width > 0 && height > 0,
    };
  });

  return { checks, ...describeUnscanned(unscanned), unscannedItems };
}

function formatCheckText(c) {
  const m = c.meta || {};
  switch (c.id) {
    case "lang":
      return {
        name: t("a11yCheckLang", undefined, "Page language (<html lang>)"),
        summary: !m.htmlLang
          ? t("a11yLangMissing", undefined, "Missing lang attribute on <html>.")
          : m.isLangValid
            ? t("a11yLangDeclared", [m.htmlLang], `Declared as "${m.htmlLang}".`)
            : t("a11yLangInvalid", [m.htmlLang], `"${m.htmlLang}" is not a valid language code.`),
      };
    case "title":
      return {
        name: t("a11yCheckTitle", undefined, "Document <title>"),
        summary: m.title
          ? `"${m.title.length > 50 ? `${m.title.slice(0, 49)}…` : m.title}"`
          : t("a11yTitleMissing", undefined, "Missing or empty <title>."),
      };
    case "alt":
      return {
        name: t("a11yCheckAlt", undefined, "Images missing alt"),
        summary:
          [
            m.count > 0 &&
              t("a11yAltFail", [String(m.count)], `${m.count} visible image(s) missing alt.`),
            m.fileNameCount > 0 &&
              t(
                "a11yAltFileName",
                [String(m.fileNameCount)],
                `${m.fileNameCount} image(s) with a file name as the alt text.`
              ),
          ]
            .filter(Boolean)
            .join(" ") ||
          t("a11yAltPass", undefined, "All visible <img> elements have an alt attribute."),
      };
    case "labels": {
      const parts = [];
      if (m.count > 0) {
        parts.push(
          t("a11yLabelsFail", [String(m.count)], `${m.count} control(s) missing a label.`)
        );
      }
      if (m.placeholderCount > 0) {
        parts.push(
          t(
            "a11yLabelsPlaceholder",
            [String(m.placeholderCount)],
            `${m.placeholderCount} control(s) with only a placeholder as the label.`
          )
        );
      }
      return {
        name: t("a11yCheckLabels", undefined, "Unlabeled form controls"),
        summary:
          parts.join(" ") ||
          t("a11yLabelsPass", undefined, "All visible form controls have an accessible label."),
      };
    }
    case "links":
      return {
        name: t("a11yCheckLinks", undefined, "Links with accessible text"),
        summary:
          m.count === 0
            ? t("a11yLinksPass", undefined, "All visible links have accessible text.")
            : t("a11yLinksFail", [String(m.count)], `${m.count} link(s) have no accessible name.`),
      };
    case "buttons":
      return {
        name: t("a11yCheckButtons", undefined, "Buttons with accessible name"),
        summary:
          m.count === 0
            ? t("a11yButtonsPass", undefined, "All visible buttons have an accessible name.")
            : t(
                "a11yButtonsFail",
                [String(m.count)],
                `${m.count} button(s) have no accessible name.`
              ),
      };
    case "headings": {
      const parts = [];
      if (m.h1Count === 0) parts.push(t("a11yMissingH1", undefined, "missing <h1>"));
      else if (m.h1Count > 1) {
        parts.push(t("a11yMultipleH1", [String(m.h1Count)], `${m.h1Count} <h1> elements`));
      }
      if (m.issueCount > 0) {
        parts.push(
          t("a11yHeadingIssues", [String(m.issueCount)], `${m.issueCount} hierarchy/empty issue(s)`)
        );
      }
      return {
        name: t("a11yCheckHeadings", undefined, "Heading hierarchy"),
        summary:
          parts.length === 0
            ? t("a11yHeadingsPass", undefined, "Single <h1> and clean heading order.")
            : parts.join(" · "),
      };
    }
    case "landmarks": {
      const parts = [];
      if (m.mainCount === 0) parts.push(t("a11yNoMain", undefined, "no <main>"));
      else if (m.mainCount > 1) {
        parts.push(t("a11yMultipleMain", [String(m.mainCount)], `${m.mainCount} <main> landmarks`));
      }
      if (m.redundantCount > 0) {
        parts.push(
          t(
            "a11yRedundantRoles",
            [String(m.redundantCount)],
            `${m.redundantCount} redundant role(s)`
          )
        );
      }
      if (m.asideCount > 0) {
        parts.push(
          t("a11yNestedAsides", [String(m.asideCount)], `<aside> inside <main>: ${m.asideCount}`)
        );
      }
      if (m.requiredCount > 0) {
        parts.push(
          t(
            "a11yDoubleRequired",
            [String(m.requiredCount)],
            `aria-required next to required: ${m.requiredCount}`
          )
        );
      }
      return {
        name: t("a11yCheckLandmarks", undefined, "Landmarks & redundant roles"),
        summary:
          parts.length === 0
            ? t("a11yLandmarksPass", undefined, "Clean landmark structure.")
            : parts.join(" · "),
      };
    }
    case "dupeIds":
      return {
        name: t("a11yCheckDupeIds", undefined, "Duplicate IDs"),
        summary:
          m.count === 0
            ? t("a11yDupeIdsPass", undefined, "All element IDs are unique.")
            : m.usedCount > 0
              ? t(
                  "a11yDupeIdsUsed",
                  [String(m.count), String(m.usedCount)],
                  `${m.count} duplicate ID(s) found. Labels, ARIA or form attributes use ${m.usedCount} of them.`
                )
              : t("a11yDupeIdsFail", [String(m.count)], `${m.count} duplicate ID(s) found.`),
      };
    case "tabindex":
      return {
        name: t("a11yCheckTabindex", undefined, "Positive tabindex"),
        summary:
          m.count === 0
            ? t("a11yTabindexPass", undefined, "No positive tabindex values found.")
            : t("a11yTabindexFail", [String(m.count)], `${m.count} element(s) with tabindex > 0.`),
      };
    case "cssOrder":
      return {
        name: t("a11yCheckCssOrder", undefined, "CSS-reordered focus order"),
        summary:
          m.count === 0
            ? t(
                "a11yCssOrderPass",
                undefined,
                "Tab order matches the visual order in all flex/grid containers."
              )
            : t(
                "a11yCssOrderFail",
                [String(m.count)],
                `${m.count} flex/grid container(s) where the tab order differs from the visual order.`
              ),
      };
    case "ariaHidden":
      return {
        name: t("a11yCheckAriaHidden", undefined, "aria-hidden focusables"),
        summary:
          m.count === 0
            ? t(
                "a11yAriaHiddenPass",
                undefined,
                "No focusable elements trapped inside aria-hidden."
              )
            : t(
                "a11yAriaHiddenFail",
                [String(m.count)],
                `${m.count} focusable element(s) inside aria-hidden.`
              ),
      };
    case "iframes":
      return {
        name: t("a11yCheckIframes", undefined, "Iframes with title"),
        summary:
          m.count === 0
            ? t("a11yIframesPass", undefined, "All visible iframes have a title attribute.")
            : t("a11yIframesFail", [String(m.count)], `${m.count} iframe(s) missing title.`),
      };
    case "zoom":
      return {
        name: t("a11yCheckZoom", undefined, "Zoom on phones"),
        summary: m.limits
          ? t("a11yZoomFail", [m.limits], `The viewport tag blocks zoom: ${m.limits}`)
          : t("a11yZoomPass", undefined, "The viewport tag does not block zoom."),
      };
    case "references":
      return {
        name: t("a11yCheckReferences", undefined, "Label and ARIA references"),
        summary:
          m.count === 0
            ? t("a11yReferencesPass", undefined, "All referenced IDs are in the page.")
            : t(
                "a11yReferencesFail",
                [String(m.count)],
                `References to an ID that is not in the page: ${m.count}`
              ),
      };
    case "roles":
      return {
        name: t("a11yCheckRoles", undefined, "ARIA roles"),
        summary:
          m.count === 0
            ? t("a11yRolesPass", undefined, "All roles exist.")
            : t(
                "a11yRolesFail",
                [String(m.count)],
                `${m.count} element(s) with a role that does not exist. Browsers ignore it.`
              ),
      };
    case "targets": {
      const parts = [
        m.count === 0
          ? t(
              "a11yTargetsPass",
              undefined,
              "All links, buttons and fields have at least 24 × 24 px or enough space (WCAG AA)."
            )
          : t(
              "a11yTargetsFail",
              [String(m.count)],
              `Smaller than 24 × 24 px and too close to others (WCAG AA): ${m.count}.`
            ),
      ];
      if (m.belowRecommended > 0) {
        parts.push(
          t(
            "a11yTargetsSmall",
            [String(m.belowRecommended)],
            `Below the recommended 44 × 44 px: ${m.belowRecommended}.`
          )
        );
      }
      return {
        name: t("a11yCheckTargets", undefined, "Target size"),
        summary: parts.join(" "),
      };
    }
    case "tables": {
      let summary = t("a11yTablesNone", undefined, "This page has no visible data tables.");
      if (m.count > 0) {
        summary = t(
          "a11yTablesFail",
          [String(m.count), String(m.tables)],
          `Problems with header cells: ${m.count}. Data tables on this page: ${m.tables}.`
        );
      } else if (m.tables > 0) {
        summary = t(
          "a11yTablesPass",
          [String(m.tables)],
          `Header cells are correct. Data tables on this page: ${m.tables}.`
        );
      }
      return { name: t("a11yCheckTables", undefined, "Data tables"), summary };
    }
    case "linkLabels":
      return {
        name: t("a11yCheckLinkLabels", undefined, "Link labels and visible text"),
        summary:
          m.count === 0
            ? t(
                "a11yLinkLabelsPass",
                undefined,
                "All labels of links contain the visible text (WCAG 2.5.3)."
              )
            : t(
                "a11yLinkLabelsFail",
                [String(m.count)],
                `Links with a label that does not contain the visible text (WCAG 2.5.3): ${m.count}.`
              ),
      };
    case "newTabs": {
      const parts = [
        m.count === 0
          ? t("a11yNewTabsPass", undefined, "No link opens a new tab without a note.")
          : t(
              "a11yNewTabsInfo",
              [String(m.count)],
              `Links that open a new tab without a note: ${m.count}.`
            ),
      ];
      if (m.hasOtherLanguage) {
        parts.push(
          t("a11yNewTabsLanguage", undefined, "The check knows only German and English notes.")
        );
      }
      return {
        name: t("a11yCheckNewTabs", undefined, "Links that open a new tab"),
        summary: parts.join(" "),
      };
    }
    default:
      return { name: c.name || "", summary: c.summary || "" };
  }
}

function formatItemDetail(item) {
  if (item.detailCode === "emptyHeading") return t("a11yEmptyHeading", undefined, "empty heading");
  if (item.detailCode === "skippedHeading") {
    return t(
      "a11ySkippedHeading",
      [String(item.prevLvl), String(item.lvl)],
      `skipped h${item.prevLvl}→h${item.lvl}`
    );
  }
  if (item.detailCode === "focusableAriaHidden") {
    return t("a11yFocusableAriaHidden", undefined, "focusable in aria-hidden");
  }
  if (item.detailCode === "usedId") {
    return `${item.detail} · ${t("a11yUsedId", undefined, "referenced")}`;
  }
  if (item.detailCode === "smallTarget") {
    return `${item.detail} · ${t("a11yTargetTooSmall", undefined, "too small and too close")}`;
  }
  if (item.detailCode === "tableNoHeaders") {
    return t("a11yTableNoHeaders", undefined, "looks like a data table, but has no <th>");
  }
  if (item.detailCode === "tableEmptyHeader") {
    return t("a11yTableEmptyHeader", undefined, "empty header cell");
  }
  if (item.detailCode === "tableScope") {
    return `${item.detail} · ${t("a11yTableScope", undefined, "unknown value")}`;
  }
  if (item.detailCode === "tableHeaders") {
    return `${item.detail} · ${t("a11yTableHeaders", undefined, "not in this table")}`;
  }
  if (item.detailCode === "nestedAside") {
    return t("a11yNestedAside", undefined, "better outside of <main>");
  }
  if (item.detailCode === "doubleRequired") {
    return t("a11yDoubleRequiredItem", undefined, "aria-required is not necessary");
  }
  if (item.detailCode === "placeholderOnly") {
    return t("a11yPlaceholderOnly", undefined, "only a placeholder");
  }
  return item.detail || "";
}

// One-shot pulse highlighter when clicking a failing item in the popup
export function createA11yAudit(onSummaryChange) {
  const refreshBtn = document.getElementById("a11y-refresh-btn");
  const gradeCard = document.getElementById("a11y-grade-card");
  const gradeBadge = document.getElementById("a11y-grade-badge");
  const gradeTitle = document.getElementById("a11y-grade-title");
  const gradeDetail = document.getElementById("a11y-grade-detail");
  const listEl = document.getElementById("a11y-list");
  const disclaimerEl = document.getElementById("a11y-disclaimer");
  const empty = createEmptyState("a11y", [gradeCard, listEl, disclaimerEl]);

  let activeTab = null;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeAudit", undefined, "Audit")
  );

  function emitSummary(gradeObj) {
    if (!gradeObj) return setSummary();
    setSummary(t("commonGrade", [gradeObj.grade], `Grade ${gradeObj.grade}`), gradeObj.variant);
  }

  function render(result) {
    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "a11yOpenPage",
          undefined,
          "Open an http:// or https:// page to run the accessibility audit."
        )
      );
      emitSummary(null);
      return;
    }
    refreshBtn.disabled = false;

    const checks = Array.isArray(result) ? result : result?.checks;
    const unscanned = Array.isArray(result) ? 0 : result?.unscanned || 0;

    if (!checks) {
      empty.show(
        t("emptyReadyAudit", undefined, "Ready to audit"),
        t("a11yReadyDetail", undefined, "Click Refresh to run 20 WCAG & semantic HTML checks.")
      );
      emitSummary(null);
      return;
    }

    const gradeObj = computeGrade(checks);
    emitSummary(gradeObj);

    const { pass, warn, fail } = countByStatus(checks);

    gradeCard.hidden = false;
    empty.hide();
    listEl.hidden = false;
    disclaimerEl.hidden = false;

    gradeBadge.textContent = gradeObj.grade;
    gradeBadge.className = `grade-badge grade-${gradeObj.variant}`;
    gradeTitle.textContent = t(
      "a11yScoreTitle",
      [String(gradeObj.score)],
      `Accessibility Score: ${gradeObj.score}/100`
    );
    const breakdown = t(
      "a11yScoreBreakdown",
      [String(pass), String(warn), String(fail)],
      `${pass} pass · ${warn} warn · ${fail} fail`
    );
    const hints = checks.filter((c) => c.status === "info").length;
    gradeDetail.textContent = [
      breakdown,
      hints > 0 && t("a11yScoreInfo", [String(hints)], `${hints} info`),
      unscanned > 0 && notCheckedText(unscanned),
    ]
      .filter(Boolean)
      .join(" · ");

    // Show fails first, then warns, then hints, then passes
    const order = { fail: 0, warn: 1, info: 2, pass: 3 };
    const sorted = checks.toSorted((a, b) => order[a.status] - order[b.status]);

    const rows = sorted.map(makeCheckRow);
    if (unscanned > 0) {
      // A limit of the audit and not a defect of the page, so it is the last of the hints
      rows.splice(checks.length - pass, 0, makeUnscannedRow(result));
    }
    listEl.replaceChildren(...rows);
  }

  // Browser extensions also add shadow roots to pages, so the row names the elements
  function makeUnscannedRow({ unscanned, unscannedNames, unscannedItems }) {
    const head = {
      name: notCheckedText(unscanned),
      badges: makeStatusBadge("info"),
      meta: unscannedText(unscanned, unscannedNames),
    };
    return makeDetailsRow(head, [makeItemList(unscannedItems, (item) => item.hasBox)]);
  }

  function makeItemList(items, canClick) {
    return makeElementList(
      items,
      (item) => [item.selector, formatItemDetail(item)].filter(Boolean).join(" · "),
      (item) => highlightInPage(activeTab, `[data-pb-a11y-id="${item.markerId}"]`, "#cf222e"),
      canClick
    );
  }

  function makeCheckRow(c) {
    const { name, summary } = formatCheckText(c);
    const badges = makeStatusBadge(c.status, t("commonFail", undefined, "Fail"));
    const head = { name, badges, meta: summary };
    if (c.items.length === 0) return makeStaticRow(head);

    const row = makeDetailsRow(head, [makeItemList(c.items)]);
    row.open = c.status === "fail";
    return row;
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      await injectPageHelpers(activeTab);
      // An exception inside the page does not reject, it only leaves the result empty
      const result = await runInPage(activeTab, runA11yAudit);
      if (!result)
        throw new Error(t("a11yNoResult", undefined, "The audit script returned no result."));
      render(result);
    } catch (err) {
      console.error("Failed to run accessibility audit:", err);
      empty.showError(t("commonAuditFailed", undefined, "Audit failed"), err);
      emitSummary(null);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
