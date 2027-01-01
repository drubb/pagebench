// DOM & Vitals Snapshot tool UI module
// Collects buffered Web Vitals (LCP, CLS, FCP, TTFB) with their causes, DOM health metrics, HTML
// markup errors, and script/style hygiene.
import { checkMarkup, findNestingErrors, findTableErrors, loadPageSource } from "./markup.js";
import {
  formatBytes,
  formatMs,
  highlightInPage,
  injectPageHelpers,
  isInjectableUrl as isHttpUrl,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import {
  addSection,
  cappedListText,
  createEmptyState,
  createSummary,
  describeMissingSource,
  hiddenSizeText,
  isFailedStatus,
  makeBadge,
  makeDetailsRow,
  makeEl,
  makeElementList,
  makeFailedBadge,
  makeFileList,
  makeNote,
  makeStaticRow,
} from "./ui.js";

const MAX_MARKUP_ERRORS = 50;
const MAX_NESTING_ITEMS = 20;
const MAX_CAUSES = 5;
const MAX_ASSETS = 50;

// Executed inside active tab's top frame
function collectVitalsAndDom(maxCauses) {
  const { shortSelector, startTimer } = window.__pageBenchShared;
  const MARKER = "data-pb-vitals-id";
  for (const el of document.querySelectorAll(`[${MARKER}]`)) el.removeAttribute(MARKER);
  let markerSeq = 0;
  // Marks an element so that the popup can show it in the page. Chrome gives no element if the page
  // has removed it. For elements in a shadow root, the host gets the mark.
  const mark = (node) => {
    let el = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    if (!el?.isConnected || el.nodeType !== Node.ELEMENT_NODE) return null;
    const selector = shortSelector(el);
    while (el.getRootNode() instanceof ShadowRoot) el = el.getRootNode().host;
    if (el.closest("[data-pagebench]")) return null;
    if (!el.hasAttribute(MARKER)) el.setAttribute(MARKER, String(++markerSeq));
    return { id: el.getAttribute(MARKER), selector };
  };

  return new Promise((resolve) => {
    const readBuffered = (type) =>
      new Promise((done) => {
        const entries = [];
        try {
          const obs = new PerformanceObserver((list) => {
            entries.push(...list.getEntries());
          });
          obs.observe({ type, buffered: true });
          startTimer(() => {
            try {
              entries.push(...obs.takeRecords());
              obs.disconnect();
            } catch {
              // Ignore disconnect error
            }
            done(entries);
          }, 60);
        } catch {
          done([]);
        }
      });

    (async () => {
      // Chrome keeps only interactions of 104 ms and longer
      const [lcpEntries, clsEntries, eventEntries, longFrames] = await Promise.all([
        readBuffered("largest-contentful-paint"),
        readBuffered("layout-shift"),
        readBuffered("event"),
        readBuffered("long-animation-frame"),
      ]);

      const nav = performance.getEntriesByType("navigation")[0] || null;
      const activationStart = nav?.activationStart || 0;
      const paintEntries = performance.getEntriesByType("paint") || [];
      const fcpEntry = paintEntries.find((p) => p.name === "first-contentful-paint");

      // Chrome paints nothing while a tab is hidden. LCP and FCP of a tab that was opened in the
      // background contain the time until the user looked at it, so they say nothing about speed.
      const visibility = performance.getEntriesByType("visibility-state") || [];
      const hiddenAt =
        activationStart === 0 && visibility[0]?.name === "hidden"
          ? visibility[0].startTime
          : (visibility.find((v) => v.name === "hidden" && v.startTime > activationStart)
              ?.startTime ?? Number.POSITIVE_INFINITY);
      const validLcpEntries = lcpEntries.filter((e) => e.startTime < hiddenAt);
      const rawLcp = validLcpEntries.at(-1)?.startTime || 0;
      const lcp = rawLcp > 0 ? Math.max(0, rawLcp - activationStart) : 0;
      // Core Web Vitals CLS = max session window (< 1s gap, <= 5s total window)
      let cls = 0;
      let sessionValue = 0;
      let sessionStart = 0;
      let prevTime = 0;
      const visibleShifts = [];
      // In a frame of another site (viewport preview), Chrome also reports shifts before the first
      // paint. Nobody can see them, and Chrome does not report them for a normal page.
      const firstPaint = paintEntries.find((p) => p.name === "first-paint") ?? fcpEntry;
      for (const e of clsEntries) {
        if (e.hadRecentInput || e.startTime < (firstPaint?.startTime ?? 0)) continue;
        visibleShifts.push(e);
        const val = e.value || 0;
        const ts = e.startTime || 0;
        if (sessionValue > 0 && ts - prevTime < 1000 && ts - sessionStart < 5000) {
          sessionValue += val;
        } else {
          sessionValue = val;
          sessionStart = ts;
        }
        prevTime = ts;
        if (sessionValue > cls) cls = sessionValue;
      }
      const rawFcp = fcpEntry && fcpEntry.startTime < hiddenAt ? fcpEntry.startTime || 0 : 0;
      const paintedAfterHidden =
        (lcpEntries.length > 0 && rawLcp === 0) || Boolean(fcpEntry && rawFcp === 0);
      const fcp = rawFcp > 0 ? Math.max(0, rawFcp - activationStart) : 0;
      const ttfb =
        nav && nav.responseStart > 0 ? Math.max(0, nav.responseStart - activationStart) : 0;
      const dcl =
        nav && nav.domContentLoadedEventEnd > 0
          ? Math.max(0, nav.domContentLoadedEventEnd - activationStart)
          : 0;
      const load =
        nav && nav.loadEventEnd > 0 ? Math.max(0, nav.loadEventEnd - activationStart) : 0;

      const since = (time) => Math.max(0, time - activationStart);

      // The LCP element, and the four parts of its time
      let lcpCause = null;
      if (lcp > 0) {
        const { element, url } = validLcpEntries.at(-1);
        const file = url && performance.getEntriesByName(url, "resource")[0];
        const start = file ? since(file.requestStart || file.startTime) : ttfb;
        const requestStart = Math.min(lcp, Math.max(ttfb, start));
        const loaded = file ? since(file.responseEnd) : requestStart;
        const responseEnd = Math.min(lcp, Math.max(requestStart, loaded));
        lcpCause = {
          ...mark(element),
          url: url?.startsWith("http") ? url : "",
          isLazy: element?.localName === "img" && element.loading === "lazy",
          hasFile: Boolean(file),
          ttfb: Math.min(ttfb, lcp),
          loadDelay: Math.max(0, requestStart - ttfb),
          loadTime: responseEnd - requestStart,
          renderDelay: Math.max(0, lcp - Math.max(responseEnd, ttfb)),
        };
      }

      const shifts = visibleShifts
        .toSorted((a, b) => b.value - a.value)
        .slice(0, maxCauses)
        .map((e) => ({
          value: e.value,
          time: since(e.startTime),
          elements: (e.sources ?? []).map((source) => mark(source.node)).filter(Boolean),
        }));

      // One interaction, such as a click, has several events that often end with the same frame.
      // Chrome rounds their durations to 8 ms, so with almost equal durations, the event with the
      // slowest scripts explains the time.
      const getScriptTime = (e) => e.processingEnd - e.processingStart;
      const compareEvents = (a, b) =>
        Math.abs(a.duration - b.duration) > 16
          ? a.duration - b.duration
          : getScriptTime(a) - getScriptTime(b);
      const interactions = new Map();
      for (const e of eventEntries) {
        if (!e.interactionId) continue;
        const known = interactions.get(e.interactionId);
        const target = known?.target ?? e.target;
        const longest = known && compareEvents(known.event, e) >= 0 ? known.event : e;
        interactions.set(e.interactionId, { event: longest, target });
      }
      const slowInteractions = [...interactions.values()]
        .sort((a, b) => b.event.duration - a.event.duration)
        .slice(0, maxCauses)
        .map(({ event: e, target }) => ({
          ...mark(target),
          type: e.name,
          duration: e.duration,
          delay: Math.max(0, e.processingStart - e.startTime),
          processing: Math.max(0, e.processingEnd - e.processingStart),
          render: Math.max(0, e.startTime + e.duration - e.processingEnd),
        }));

      // Scripts in frames that took longer than 50 ms
      const scriptTimes = new Map();
      for (const script of longFrames.flatMap((frame) => frame.scripts ?? [])) {
        const url = script.sourceURL || "";
        if (url.startsWith("chrome-extension:")) continue;
        const item = scriptTimes.get(url) ?? { url, duration: 0, layout: 0, invokers: [] };
        item.duration += script.duration;
        item.layout += script.forcedStyleAndLayoutDuration || 0;
        if (script.invoker && script.invoker !== url && !item.invokers.includes(script.invoker)) {
          item.invokers.push(script.invoker);
        }
        scriptTimes.set(url, item);
      }
      const blockingScripts = [...scriptTimes.values()]
        .sort((a, b) => b.duration - a.duration)
        .slice(0, maxCauses)
        .map((item) => ({ ...item, invokers: item.invokers.slice(0, 3) }));

      // DOM health
      const allEls = document.querySelectorAll("*");
      const totalElements = allEls.length;

      let maxDepth = 0;
      const idCounts = new Map();
      for (let i = 0; i < allEls.length; i++) {
        const el = allEls[i];
        if (el.id) idCounts.set(el.id, (idCounts.get(el.id) || 0) + 1);
        // Estimate depth only for leaf elements (much faster & finds true max depth)
        if (el.children.length === 0) {
          let depth = 0;
          let node = el;
          while (node && node !== document.documentElement) {
            depth++;
            node = node.parentElement;
          }
          if (depth > maxDepth) maxDepth = depth;
        }
      }

      const duplicateEntries = Array.from(idCounts.entries()).filter(([, count]) => count > 1);
      const duplicateIds = duplicateEntries
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25)
        .map(([id, count]) => ({ id, count }));

      // Inline SVGs
      const svgs = document.querySelectorAll("svg");
      let svgBytes = 0;
      let largestSvg = 0;
      for (const svg of svgs) {
        const len = svg.outerHTML ? svg.outerHTML.length : 0;
        svgBytes += len;
        if (len > largestSvg) largestSvg = len;
      }

      // Scripts & Styles
      const files = new Map();
      for (const entry of performance.getEntriesByType("resource")) {
        const url = entry.name.split("#")[0];
        const size = entry.encodedBodySize || entry.decodedBodySize;
        // The first entry can be a preload, and later entries can come from the cache
        if (!files.has(url) || size > 0) files.set(url, { size, status: entry.responseStatus });
      }
      const readFile = (url) => {
        const file = files.get(url.split("#")[0]);
        const isSameOrigin = URL.canParse(url) && new URL(url).origin === location.origin;
        return {
          url: url.slice(0, 2000),
          name: isSameOrigin ? url.slice(location.origin.length) : url,
          size: file?.size ?? null,
          status: file?.status ?? 0,
          // Chrome gives no sizes for files of other origins without Timing-Allow-Origin
          isSizeHidden: Boolean(file) && !file.size && !isSameOrigin,
        };
      };
      const readCode = (el) => {
        const code = el.textContent.trim();
        return { code: code.replace(/\s+/g, " ").slice(0, 500), size: el.textContent.length };
      };
      const isFromExtension = (url) => url.startsWith("chrome-extension:");

      // The browser does not run other types: data, templates, and scripts that wait for a consent
      const JS_TYPE =
        /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/(?:javascript1\.[0-5]|jscript|livescript))?$/i;
      const externalScripts = [];
      const inlineScripts = [];
      for (const s of document.querySelectorAll("script")) {
        const type = (s.getAttribute("type") ?? "").trim();
        if (!JS_TYPE.test(type)) continue;
        const isModule = type.toLowerCase() === "module";
        const isInHead = Boolean(document.head?.contains(s));
        if (!s.getAttribute("src")) {
          if (s.textContent.trim()) inlineScripts.push({ ...readCode(s), isModule, isInHead });
          continue;
        }
        if (isFromExtension(s.src)) continue;
        // Scripts that another script adds are async without the attribute
        const isAsync = s.async || s.hasAttribute("async");
        const isDeferred = s.hasAttribute("defer");
        externalScripts.push({
          ...readFile(s.src),
          isModule,
          isInHead,
          isAsync,
          isDeferred,
          isNoModule: s.noModule,
          isBlocking: isInHead && !isAsync && !isDeferred && !isModule && !s.noModule,
        });
      }

      const readMedia = (el) => {
        const media = (el.getAttribute("media") ?? "").trim();
        return media.toLowerCase() === "all" ? "" : media.slice(0, 200);
      };
      const stylesheets = Array.from(document.querySelectorAll('link[rel~="stylesheet" i][href]'))
        .filter((link) => !isFromExtension(link.href))
        .map((link) => ({
          ...readFile(link.href),
          media: readMedia(link),
          isInHead: Boolean(document.head?.contains(link)),
          isAlternate: link.relList.contains("alternate"),
        }));
      const inlineStyles = Array.from(document.querySelectorAll("style"), (style) => {
        const code = readCode(style);
        return {
          ...code,
          media: readMedia(style),
          isInHead: Boolean(document.head?.contains(style)),
          // Libraries often add rules without a text in the element
          scriptRules: code.code ? 0 : (style.sheet?.cssRules.length ?? 0),
        };
      });
      // For a responsive image, the file that the browser selected
      const getPreloadUrl = (link) => {
        if (link.href) return link.href;
        const candidates = Array.from(
          link.imageSrcset.matchAll(/([^\s,]\S*)\s+[\d.]+[wx]/g),
          ([, url]) =>
            URL.canParse(url, document.baseURI) ? new URL(url, document.baseURI).href : url
        );
        return candidates.find((url) => files.has(url)) ?? candidates[0] ?? link.imageSrcset;
      };
      const preloads = Array.from(document.querySelectorAll('link[rel~="preload" i]'), (link) => ({
        ...readFile(getPreloadUrl(link)),
        as: link.getAttribute("as") ?? "",
        type: link.type,
        media: readMedia(link),
      }));
      const iframes = document.querySelectorAll("iframe").length;

      resolve({
        vitals: { lcp, cls, fcp, ttfb, dcl, load, paintedAfterHidden },
        causes: {
          pageUrl: location.href.split("#")[0],
          lcp: lcpCause,
          shifts,
          interactions: slowInteractions,
          scripts: blockingScripts,
          blockingTime: longFrames.reduce((sum, frame) => sum + frame.blockingDuration, 0),
        },
        dom: {
          totalElements,
          maxDepth,
          duplicateIds,
          duplicateIdCount: duplicateEntries.length,
          svgCount: svgs.length,
          svgBytes,
          largestSvg,
          iframes,
        },
        assets: { externalScripts, inlineScripts, stylesheets, inlineStyles, preloads },
      });
    })();
  });
}

// Upper limits of "Good" and "Needs work"
const VITAL_LIMITS = {
  lcp: [2500, 4000],
  cls: [0.1, 0.25],
  fcp: [1800, 3000],
  ttfb: [800, 1800],
  // Not a card, because the real INP needs all interactions of a visit
  inp: [200, 500],
  // Limits of Lighthouse for the total blocking time
  blocking: [200, 600],
};

function gradeVital(metric, value) {
  // A layout shift or blocking time of 0 is a good result. A time of 0 means that there is no measurement.
  if (!value && metric !== "cls" && metric !== "blocking") {
    return { label: t("badgeNA", undefined, "N/A"), variant: "muted" };
  }
  const [good, needsWork] = VITAL_LIMITS[metric];
  if (value <= good) return { label: t("commonGood", undefined, "Good"), variant: "ok" };
  if (value <= needsWork) {
    return { label: t("vitalsNeedsWork", undefined, "Needs work"), variant: "warn" };
  }
  return { label: t("vitalsPoor", undefined, "Poor"), variant: "err" };
}

// For parts of a time, where 0 is a real result
const formatPart = (ms) => (ms >= 0.5 ? formatMs(ms) : "0 ms");

// Text of an error from checkMarkup(), findNestingErrors(), or findTableErrors()
function describeMarkupError({ type, tag, outer, attribute }) {
  switch (type) {
    case "unclosed":
      return t("markupUnclosed", [tag], `<${tag}> is not closed.`);
    case "stray":
      return t("markupStray", [tag], `</${tag}> has no matching start tag.`);
    case "wrongEnd":
      return t("markupWrongEnd", [outer, tag], `<${outer}> is closed with </${tag}>.`);
    case "wrongOrder":
      return t(
        "markupWrongOrder",
        [tag, outer],
        `Wrong order: </${tag}> comes after </${outer}>, but <${tag}> is inside <${outer}>.`
      );
    case "closedEarly":
      return t(
        "markupClosedEarly",
        [tag, outer],
        `<${tag}> is not allowed inside <${outer}>. The browser closes <${outer}> before it.`
      );
    case "inTable":
      return t(
        "markupInTable",
        [tag],
        `<${tag}> is directly inside a table. The browser moves it in front of the table.`
      );
    case "textInTable":
      return t(
        "markupTextInTable",
        undefined,
        "Text is directly inside a table. The browser moves it in front of the table."
      );
    case "outsideTable":
      return t(
        "markupOutsideTable",
        [tag],
        `<${tag}> is outside of a table. The browser ignores the tag.`
      );
    case "rowspan":
      return t("markupRowspan", undefined, "Cells with a rowspan that goes past the last row.");
    case "colspan":
      return t("markupColspan", undefined, "Cells with a colspan that goes past the last column.");
    case "cellOverlap":
      return t("markupCellOverlap", undefined, "Cells that cover other cells.");
    case "unevenRow":
      return t(
        "markupUnevenRow",
        undefined,
        "Rows that have more or fewer columns than the other rows."
      );
    case "quote":
      return t("markupQuote", [tag], `<${tag}> has a missing or an extra quote.`);
    case "openTag":
      return t("markupOpenTag", [tag], `The tag <${tag} does not end with ">".`);
    case "noSpace":
      return t("markupNoSpace", [tag], `<${tag}> has no space between two attributes.`);
    case "duplicateAttribute":
      return t(
        "markupDuplicateAttribute",
        [tag, attribute],
        `<${tag}> has the attribute "${attribute}" more than once. The browser uses the first one.`
      );
    case "comment":
      return t("markupComment", undefined, "A comment is not closed.");
    case "doctype":
      return t("markupDoctype", undefined, "<!DOCTYPE html> is missing at the start.");
    default:
      return t("markupNested", [tag, outer], `<${tag}> is not allowed inside <${outer}>.`);
  }
}

// Element of a table error, for example 'td.price · rowspan="4"'
function describeTableItem(type, { selector, value, columns, usual }) {
  if (type === "unevenRow") {
    const args = [String(columns), String(usual)];
    const text = t("markupRowColumns", args, `columns: ${columns} instead of ${usual}`);
    return `${selector} · ${text}`;
  }
  return value ? `${selector} · ${type}="${value}"` : selector;
}

export function createVitalsInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("vitals-refresh-btn");
  const container = document.getElementById("vitals-body");
  const previewNote = document.getElementById("vitals-preview-note");
  const empty = createEmptyState("vitals", [container]);

  let activeTab = null;
  let refreshSeq = 0;
  let markupBox = null;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeInspect", undefined, "Inspect")
  );

  function emitSummary(data) {
    if (!data) return setSummary();
    const { lcp } = data.vitals;
    if (lcp) {
      setSummary(`LCP ${formatMs(lcp)}`, gradeVital("lcp", lcp).variant);
    } else {
      const count = data.dom.totalElements;
      setSummary(tCount("vitalsElsCount", count, `${count} el`, `${count} els`), "info");
    }
  }

  function addRow(box, key, valueText, badgeObj = null) {
    const row = makeEl("div", "header-row");
    const cell = makeEl("div", "header-value");
    cell.style.display = "flex";
    cell.style.alignItems = "center";
    cell.style.justifyContent = "space-between";
    cell.style.gap = "6px";
    cell.append(makeEl("span", "", valueText));
    if (badgeObj) cell.append(makeBadge(badgeObj.label, badgeObj.variant));
    row.append(makeEl("div", "header-name", key), cell);
    box.append(row);
  }

  function render(data) {
    emitSummary(data);
    container.replaceChildren();

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "vitalsOpenPage",
          undefined,
          "Open an http:// or https:// page to inspect DOM health and Web Vitals."
        )
      );
      return;
    }
    refreshBtn.disabled = false;

    if (!data) {
      empty.show(
        t("emptyReadyInspect", undefined, "Ready to inspect"),
        t(
          "vitalsReadyDetail",
          undefined,
          "Click Refresh to capture Core Web Vitals and DOM snapshot."
        )
      );
      return;
    }

    empty.hide();
    container.hidden = false;

    // 1. Vitals grid
    const makeVitalCard = (metric, valueText) => {
      const value = makeEl("span", "stat-value", valueText);
      value.style.fontSize = "13.5px";
      const { label, variant } = gradeVital(metric, data.vitals[metric]);
      const badge = makeBadge(label, variant);
      badge.style.marginTop = "3px";
      const card = makeEl("div", "stat-card");
      card.append(value, makeEl("span", "stat-label", metric.toUpperCase()), badge);
      return card;
    };
    const grid = makeEl("div", "stat-row stat-row-4");
    grid.append(
      makeVitalCard("lcp", formatMs(data.vitals.lcp)),
      makeVitalCard("cls", data.vitals.cls.toFixed(3)),
      makeVitalCard("fcp", formatMs(data.vitals.fcp)),
      makeVitalCard("ttfb", formatMs(data.vitals.ttfb))
    );
    container.append(grid);

    if (data.vitals.paintedAfterHidden) {
      container.append(
        makeNote(
          t(
            "vitalsBackgroundNote",
            undefined,
            "This tab was in the background while the page loaded, so LCP and FCP have no useful value. Reload the page in the foreground to measure them."
          ),
          "p"
        )
      );
    }

    container.append(
      makeEl(
        "p",
        "hint-line pl-timings",
        t(
          "vitalsTimingBar",
          [formatMs(data.vitals.dcl), formatMs(data.vitals.load)],
          `DOMContentLoaded: ${formatMs(data.vitals.dcl)} · Load: ${formatMs(data.vitals.load)}`
        )
      )
    );

    // 2. Causes of the values
    renderCauses(
      addSection(container, t("vitalsCauses", undefined, "Causes of slow or moving content"), true),
      data
    );

    // 3. DOM Health
    const goodLabel = t("commonGood", undefined, "Good");
    const domBox = addSection(container, t("vitalsDomHealth", undefined, "DOM Health"), true);
    addRow(
      domBox,
      t("vitalsTotalElements", undefined, "Total elements"),
      String(data.dom.totalElements),
      data.dom.totalElements > 1500
        ? { label: t("vitalsLargeDom", undefined, "Large DOM"), variant: "warn" }
        : { label: goodLabel, variant: "ok" }
    );
    addRow(
      domBox,
      t("vitalsMaxDepth", undefined, "Max depth"),
      tCount(
        "vitalsLevelsCount",
        data.dom.maxDepth,
        `${data.dom.maxDepth} level`,
        `${data.dom.maxDepth} levels`
      ),
      data.dom.maxDepth > 32
        ? { label: t("vitalsDeep", undefined, "Deep"), variant: "warn" }
        : { label: goodLabel, variant: "ok" }
    );
    addRow(
      domBox,
      t("vitalsDupeIds", undefined, "Duplicate IDs"),
      String(data.dom.duplicateIdCount),
      data.dom.duplicateIds.length > 0
        ? { label: t("vitalsFix", undefined, "Fix"), variant: "err" }
        : { label: t("commonNone", undefined, "None"), variant: "ok" }
    );
    if (data.dom.duplicateIds.length > 0) {
      addRow(
        domBox,
        t("vitalsDupeList", undefined, "Dupe list"),
        data.dom.duplicateIds.map((d) => `#${d.id} (×${d.count})`).join(", ") +
          (data.dom.duplicateIdCount > data.dom.duplicateIds.length ? ", …" : "")
      );
    }
    addRow(
      domBox,
      t("vitalsInlineSvgs", undefined, "Inline SVGs"),
      `${data.dom.svgCount} · ${formatBytes(data.dom.svgBytes)}${
        data.dom.largestSvg > 0
          ? t(
              "vitalsMaxSize",
              [formatBytes(data.dom.largestSvg)],
              ` (max ${formatBytes(data.dom.largestSvg)})`
            )
          : ""
      }`
    );
    addRow(domBox, "Iframes", String(data.dom.iframes));

    // 4. HTML markup, filled by renderMarkup()
    markupBox = addSection(container, t("markupTitle", undefined, "HTML Markup"), true);
    markupBox.append(
      makeStaticRow({ name: t("markupChecking", undefined, "Checking the markup…") })
    );

    // 5. Scripts & Styles
    const assetsBox = addSection(
      container,
      t("vitalsScriptsStyles", undefined, "Scripts & Styles"),
      true
    );
    renderAssets(assetsBox, data.assets);
  }

  // Scripts and styles as rows that open to show each file and each piece of code
  function renderAssets(box, assets) {
    const { externalScripts, inlineScripts, stylesheets, inlineStyles, preloads } = assets;
    const blockingLabel = t("vitalsBlocking", undefined, "Blocking");

    const toMeta = ({ size, status, isSizeHidden, scriptRules, isInHead, media, type }) => {
      const parts = [];
      if (isSizeHidden) parts.push(t("plTaoHidden", undefined, "size hidden (cross-origin)"));
      else if (scriptRules > 0) {
        const count = String(scriptRules);
        parts.push(t("vitalsScriptRules", [count], `rules from a script: ${count}`));
      } else if (size !== null && !isFailedStatus(status)) parts.push(formatBytes(size));
      if (isInHead !== undefined) parts.push(isInHead ? "<head>" : "<body>");
      if (media) parts.push(`media="${media}"`);
      if (type) parts.push(type);
      return parts.join(" · ");
    };
    const shorten = (text, limit) => (text.length > limit ? `${text.slice(0, limit)}…` : text);
    const toRow = (item) => {
      const badges = [
        item.isBlocking && makeBadge(blockingLabel, "warn"),
        item.isDeferred && makeBadge("defer", "muted"),
        item.isAsync && makeBadge("async", "muted"),
        item.isModule && makeBadge("module", "muted"),
        item.isNoModule && makeBadge("nomodule", "muted"),
        item.isAlternate && makeBadge("alternate", "muted"),
        item.as && makeBadge(item.as, "muted"),
        isFailedStatus(item.status) && makeFailedBadge(item.status),
      ].filter(Boolean);
      const isFile = item.url !== undefined;
      return {
        name: isFile ? shorten(item.name, 200) : shorten(item.code, 120) || "<style>",
        title: isFile ? item.url : item.code,
        badges,
        meta: toMeta(item),
        metaTitle: item.isSizeHidden ? hiddenSizeText() : "",
      };
    };
    const addAssets = (head, items, isOpen = false) => {
      if (items.length === 0) {
        box.append(makeStaticRow(head));
        return;
      }
      const content = [makeFileList(items.slice(0, MAX_ASSETS), MAX_ASSETS, toRow)];
      if (items.length > MAX_ASSETS) {
        content.push(makeNote(cappedListText(MAX_ASSETS, items.length)));
      }
      const row = makeDetailsRow(head, content);
      row.open = isOpen;
      box.append(row);
    };
    const countText = (items) =>
      tCount(
        "vitalsScriptsCount",
        items.length,
        `${items.length} script`,
        `${items.length} scripts`
      );
    const sumBytes = (items) => formatBytes(items.reduce((sum, { size }) => sum + size, 0));

    const blocking = externalScripts.filter(({ isBlocking }) => isBlocking);
    addAssets(
      {
        name: t("vitalsHeadBlocking", undefined, "Head blocking"),
        badges:
          blocking.length > 0
            ? makeBadge(blockingLabel, "warn")
            : makeBadge(t("commonClean", undefined, "Clean"), "ok"),
        meta: countText(blocking),
      },
      blocking.map((item) => ({ ...item, isBlocking: false })),
      true
    );

    const countOf = (key) => externalScripts.filter((item) => item[key]).length;
    addAssets(
      {
        name: t("vitalsExternalScripts", undefined, "External scripts"),
        meta: [
          countText(externalScripts),
          `defer: ${countOf("isDeferred")}`,
          `async: ${countOf("isAsync")}`,
          `module: ${countOf("isModule")}`,
        ].join(" · "),
      },
      externalScripts
    );
    addAssets(
      {
        name: t("vitalsInlineScripts", undefined, "Inline scripts"),
        meta: `${countText(inlineScripts)} · ${sumBytes(inlineScripts)}`,
      },
      inlineScripts
    );

    const styleCounts = [
      String(stylesheets.length),
      String(inlineStyles.length),
      sumBytes(inlineStyles),
    ];
    addAssets(
      {
        name: t("vitalsStylesheets", undefined, "Stylesheets"),
        meta: t(
          "vitalsStylesheetsDetail",
          styleCounts,
          `${styleCounts[0]} external · ${styleCounts[1]} inline (${styleCounts[2]})`
        ),
      },
      [...stylesheets, ...inlineStyles]
    );
    addAssets(
      {
        name: t("vitalsPreloadHints", undefined, "Preload hints"),
        meta: String(preloads.length),
      },
      preloads
    );
  }

  function renderCauses(box, { vitals, causes }) {
    const none = () => makeBadge(t("commonNone", undefined, "None"), "ok");
    const showInPage = ({ id }) =>
      highlightInPage(activeTab, `[data-pb-vitals-id="${id}"]`, "#cf222e");
    const makeElements = (items, getText) =>
      makeElementList(items, getText, showInPage, (item) => Boolean(item.id));
    const gone = () => t("vitalsElementGone", undefined, "Element is not in the page any more");

    // LCP element
    const { lcp } = causes;
    const lcpName = t("vitalsLcpElement", undefined, "LCP element");
    if (lcp) {
      const parts = [`TTFB ${formatPart(lcp.ttfb)}`];
      if (lcp.hasFile) {
        parts.push(
          t(
            "vitalsLoadDelay",
            [formatPart(lcp.loadDelay)],
            `load delay ${formatPart(lcp.loadDelay)}`
          ),
          t("vitalsLoadTime", [formatPart(lcp.loadTime)], `load time ${formatPart(lcp.loadTime)}`)
        );
      }
      parts.push(
        t(
          "vitalsRenderDelay",
          [formatPart(lcp.renderDelay)],
          `render delay ${formatPart(lcp.renderDelay)}`
        )
      );
      const badges = [makeBadge(formatMs(vitals.lcp), gradeVital("lcp", vitals.lcp).variant)];
      if (lcp.isLazy) badges.unshift(makeBadge('loading="lazy"', "warn"));
      const content = [makeElements([lcp], (item) => item.selector || gone())];
      if (lcp.url) content.push(makeNote(lcp.url));
      if (lcp.isLazy) {
        content.push(
          makeNote(
            t(
              "vitalsLazyNote",
              undefined,
              'This image is the largest content of the first screen. loading="lazy" makes the browser load it later.'
            )
          )
        );
      }
      const row = makeDetailsRow({ name: lcpName, badges, meta: parts.join(" · ") }, content);
      row.open = true;
      box.append(row);
    } else {
      const badges = makeBadge(t("badgeNA", undefined, "N/A"), "muted");
      box.append(makeStaticRow({ name: lcpName, badges }));
    }

    // Layout shifts
    const shiftName = t("vitalsShifts", undefined, "Layout shifts");
    if (causes.shifts.length === 0) {
      box.append(makeStaticRow({ name: shiftName, badges: none() }));
    } else {
      const items = causes.shifts.flatMap(({ value, time, elements }) =>
        (elements.length > 0 ? elements : [{}]).map((element) => ({ ...element, value, time }))
      );
      const head = {
        name: shiftName,
        badges: makeBadge(vitals.cls.toFixed(3), gradeVital("cls", vitals.cls).variant),
        meta: t(
          "vitalsShiftsNote",
          undefined,
          "These elements moved. Often something above them appeared late or has no fixed size."
        ),
      };
      const list = makeElements(items, ({ value, time, selector }) =>
        [selector || gone(), `+${value.toFixed(3)}`, formatPart(time)].join(" · ")
      );
      box.append(makeDetailsRow(head, [list]));
    }

    // Slow interactions
    const interactionName = t("vitalsInteractions", undefined, "Slow interactions");
    if (causes.interactions.length === 0) {
      box.append(
        makeStaticRow({
          name: interactionName,
          badges: none(),
          meta: t(
            "vitalsInteractionsNone",
            undefined,
            "Click and type in the page, then click Refresh. Only reactions of about 100 ms and longer are listed."
          ),
        })
      );
    } else {
      const slowest = causes.interactions[0].duration;
      const head = {
        name: interactionName,
        badges: makeBadge(formatMs(slowest), gradeVital("inp", slowest).variant),
        meta: t(
          "vitalsInteractionsNote",
          undefined,
          "Time from the input until the page shows the reaction."
        ),
      };
      const list = makeElements(causes.interactions, (item) => {
        const { type, selector, duration } = item;
        const times = [item.delay, item.processing, item.render].map(formatPart);
        const parts = t(
          "vitalsInteractionParts",
          times,
          `wait ${times[0]}, scripts ${times[1]}, display ${times[2]}`
        );
        return `${type} · ${selector || gone()} · ${formatMs(duration)} (${parts})`;
      });
      box.append(makeDetailsRow(head, [list]));
    }

    // Scripts that block the page
    const scriptName = t("vitalsBlockingScripts", undefined, "Scripts that block the page");
    if (causes.scripts.length === 0) {
      box.append(makeStaticRow({ name: scriptName, badges: none() }));
      return;
    }
    const blocked = formatPart(causes.blockingTime);
    const toRow = ({ url, duration, layout, invokers }) => {
      const parts = [formatPart(duration)];
      if (layout >= 1) {
        parts.push(
          t("vitalsForcedLayout", [formatMs(layout)], `forced layout ${formatMs(layout)}`)
        );
      }
      parts.push(...invokers);
      const isInline = !url || url.split("#")[0] === causes.pageUrl;
      return {
        name: isInline ? t("vitalsInlineScript", undefined, "Script in the page") : url,
        title: url,
        meta: parts.join(" · "),
      };
    };
    const head = {
      name: scriptName,
      badges: makeBadge(blocked, gradeVital("blocking", causes.blockingTime).variant),
      meta:
        causes.blockingTime >= 0.5
          ? t(
              "vitalsBlockingNote",
              [blocked],
              `Until now, the page could not react for ${blocked} in total.`
            )
          : t(
              "vitalsBlockingShort",
              undefined,
              "These scripts ran in slow frames, but each one was too short to block the page."
            ),
    };
    box.append(makeDetailsRow(head, [makeFileList(causes.scripts, MAX_CAUSES, toRow)]));
  }

  const countBadge = (count) =>
    count > 0
      ? makeBadge(String(count), "warn")
      : makeBadge(t("commonNone", undefined, "None"), "ok");
  const notCheckedBadge = () => makeBadge(t("markupNotChecked", undefined, "Not checked"), "muted");

  function makeMarkupGroup(group, marker, describeItem) {
    const highlight = ({ id }) => highlightInPage(activeTab, `[${marker}="${id}"]`, "#cf222e");
    const content = [makeElementList(group.items, describeItem, highlight)];
    if (group.count > group.items.length) {
      content.push(makeNote(cappedListText(group.items.length, group.count)));
    }
    const badges = makeBadge(`×${group.count}`, "muted");
    return makeDetailsRow({ name: describeMarkupError(group), badges }, content);
  }

  function renderMarkup(source, errors, nesting, tables) {
    const rows = [
      makeStaticRow({
        name: t("markupSourceErrors", undefined, "Errors in the source"),
        badges: errors ? countBadge(errors.length) : notCheckedBadge(),
        meta: errors
          ? t(
              "markupSourceNote",
              undefined,
              "From the HTML that the server sends, before scripts change the page."
            )
          : describeMissingSource(source),
      }),
    ];
    for (const error of errors?.slice(0, MAX_MARKUP_ERRORS) ?? []) {
      const { line, column, snippet } = error;
      const place = t("markupLine", [String(line), String(column)], `Line ${line}:${column}`);
      const badge = makeBadge(place, "muted");
      rows.push(makeStaticRow({ name: describeMarkupError(error), badges: badge, meta: snippet }));
    }
    if (errors?.length > MAX_MARKUP_ERRORS) {
      rows.push(makeStaticRow({ name: cappedListText(MAX_MARKUP_ERRORS, errors.length) }));
    }

    rows.push(
      makeStaticRow({
        name: t("markupNestingErrors", undefined, "Invalid nesting"),
        badges: nesting ? countBadge(nesting.total) : notCheckedBadge(),
        meta: t(
          "markupNestingNote",
          undefined,
          "From the live page. Click an element to show it in the page."
        ),
      })
    );
    for (const group of nesting?.groups ?? []) {
      rows.push(makeMarkupGroup(group, "data-pb-markup-id", (item) => item.selector));
    }

    rows.push(
      makeStaticRow({
        name: t("markupTables", undefined, "Table structure"),
        badges: tables ? countBadge(tables.total) : notCheckedBadge(),
        meta:
          tables?.tables === 0
            ? t("markupNoTables", undefined, "This page has no tables.")
            : t(
                "markupTablesNote",
                undefined,
                "From the live page: rows, columns, rowspan, and colspan."
              ),
      })
    );
    for (const group of tables?.groups ?? []) {
      rows.push(
        makeMarkupGroup(group, "data-pb-table-id", (item) => describeTableItem(group.type, item))
      );
    }
    markupBox.replaceChildren(...rows);
  }

  async function refreshMarkup(seq) {
    const runCheck = (check) =>
      runInPage(activeTab, check, { args: [MAX_NESTING_ITEMS] }).catch((err) => {
        console.debug(`Failed to run ${check.name}:`, err);
        return null;
      });
    const [source, nesting, tables] = await Promise.all([
      loadPageSource(activeTab),
      runCheck(findNestingErrors),
      runCheck(findTableErrors),
    ]);
    if (seq !== refreshSeq) return;
    const errors = typeof source.source === "string" ? checkMarkup(source.source) : null;
    renderMarkup(source, errors, nesting, tables);
  }

  async function refresh() {
    const seq = ++refreshSeq;
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      await injectPageHelpers(activeTab);
      const data = await runInPage(activeTab, collectVitalsAndDom, { args: [MAX_CAUSES] });
      if (seq !== refreshSeq) return;
      render(data);
      if (data) await refreshMarkup(seq);
    } catch (err) {
      console.error("Failed to collect DOM & Vitals:", err);
      empty.showError(t("vitalsInspectFailed", undefined, "Unable to inspect vitals"), err);
      emitSummary(null);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    if (previewNote) previewNote.hidden = !(activeTab?.frameId > 0);
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
