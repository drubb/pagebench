// Page Load & Weight Inspector tool UI module
// Aggregates HTML, CSS, JS, Images, Fonts, Media, Fetch/XHR, and Other
// separated into Network (freshly loaded) vs. Browser Cache using Navigation & Resource Timing.
import {
  formatBytes,
  formatMs,
  isInjectableUrl as isHttpUrl,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import {
  createEmptyState,
  createSummary,
  hiddenSizeText,
  hiddenStatusText,
  isFailedStatus,
  makeBadge,
  makeDetailsRow,
  makeEl,
  makeFailedBadge,
  makeFileList,
  makeNote,
  resourceBufferText,
} from "./ui.js";

const CATEGORY_ORDER = ["html", "js", "css", "images", "fonts", "media", "data", "other"];

const CATEGORY_META = {
  html: { label: "HTML", color: "#3b82f6" },
  js: { label: "JavaScript", color: "#eab308" },
  css: { label: "CSS", color: "#8b5cf6" },
  images: { labelKey: "statImages", label: "Images", color: "#ec4899" },
  fonts: { labelKey: "plCatFonts", label: "Fonts", color: "#14b8a6" },
  media: { labelKey: "plCatMedia", label: "Media", color: "#f97316" },
  data: { label: "Fetch / XHR", color: "#06b6d4" },
  other: { labelKey: "commonOther", label: "Other", color: "#64748b" },
};

function getCategoryLabel(meta) {
  return meta.labelKey ? t(meta.labelKey, undefined, meta.label) : meta.label;
}

const DUPLICATE_CATEGORIES = new Set(["js", "css", "images", "fonts"]);
const MIN_DUPLICATE_BYTES = 2048;

// Finds files that the page loaded more than once: one address with several downloads, or several
// addresses with the same file name and exactly the same size. A repeated use from the cache is fine.
export function findDuplicateFiles(items) {
  const groups = new Map();
  for (const item of items) {
    if (!DUPLICATE_CATEGORIES.has(item.category) || !(item.decoded >= MIN_DUPLICATE_BYTES))
      continue;
    const url = item.url.split("#")[0];
    const fileName = url.split("?")[0].split("/").pop();
    if (!fileName) continue;
    const key = `${item.category} ${fileName} ${item.decoded}`;
    if (!groups.has(key)) groups.set(key, new Map());
    const urls = groups.get(key);
    if (!urls.has(url)) urls.set(url, { item, downloads: 0 });
    if (item.cacheBucket === "network") urls.get(url).downloads++;
  }
  const duplicates = [];
  for (const urls of groups.values()) {
    const entries = Array.from(urls.values());
    const count = entries.reduce((sum, { downloads }) => sum + Math.max(1, downloads), 0);
    if (count < 2) continue;
    duplicates.push({
      ...entries[0].item,
      count,
      urls: Array.from(urls.keys()),
      extraBytes: (count - 1) * Math.max(...entries.map(({ item }) => item.bytes)),
    });
  }
  return duplicates.sort((a, b) => b.extraBytes - a.extraBytes);
}

function shortResourceName(urlStr) {
  try {
    const u = new URL(urlStr);
    const segs = u.pathname.split("/").filter(Boolean);
    const last = segs.length > 0 ? segs[segs.length - 1] : u.hostname;
    const label = `${last}${u.search ? u.search.slice(0, 20) : ""}`;
    return label.length > 60 ? `${label.slice(0, 59)}…` : label;
  } catch {
    return urlStr;
  }
}

// Executed inside the active tab's top frame
function collectPageLoadEntries() {
  const navEntries = performance.getEntriesByType("navigation") || [];
  const nav = navEntries[0] || null;
  const resources = performance.getEntriesByType("resource") || [];

  const classify = (url, initiator) => {
    const clean = (url || "").split(/[?#]/)[0].toLowerCase();
    const extMatch = /\.([a-z0-9]{2,6})$/.exec(clean);
    const ext = extMatch ? extMatch[1] : "";

    if (initiator === "navigation" || ext === "html" || ext === "htm" || initiator === "iframe") {
      return "html";
    }
    if (initiator === "script" || ext === "js" || ext === "mjs" || ext === "cjs") {
      return "js";
    }
    if (ext === "css") {
      return "css";
    }
    if (ext === "woff2" || ext === "woff" || ext === "ttf" || ext === "otf" || ext === "eot") {
      return "fonts";
    }
    if (
      initiator === "img" ||
      ["png", "jpg", "jpeg", "webp", "avif", "gif", "svg", "ico", "bmp"].includes(ext)
    ) {
      return "images";
    }
    if (
      initiator === "video" ||
      initiator === "audio" ||
      ["mp4", "webm", "ogg", "mp3", "wav", "m4a", "m3u8"].includes(ext)
    ) {
      return "media";
    }
    if (initiator === "fetch" || initiator === "xmlhttprequest" || initiator === "beacon") {
      return "data";
    }
    if (initiator === "css") {
      return "css";
    }
    return "other";
  };

  const normalizeEntry = (e, forcedType = null) => {
    const transfer = e.transferSize || 0;
    const encoded = e.encodedBodySize || 0;
    const decoded = e.decodedBodySize || 0;
    const status = e.responseStatus || 0;

    let cacheBucket = "opaque";
    let bytes = 0;

    if (status !== 304 && transfer === 0 && e.workerStart > 0 && (encoded > 0 || decoded > 0)) {
      // Chrome does not tell if the service worker used its cache or the network
      cacheBucket = "worker";
      bytes = encoded > 0 ? encoded : decoded;
    } else if (status === 304 || (transfer === 0 && (encoded > 0 || decoded > 0))) {
      cacheBucket = "cached";
      bytes = encoded > 0 ? encoded : decoded;
    } else if (transfer > 0) {
      cacheBucket = "network";
      bytes = transfer;
    }

    return {
      url: e.name,
      category: forcedType || classify(e.name, e.initiatorType || "other"),
      cacheBucket,
      bytes,
      status,
      decoded,
      duration: e.duration || 0,
    };
  };

  const items = [];
  if (nav) {
    items.push(normalizeEntry(nav, "html"));
  }
  for (const r of resources) {
    if (!r.name) continue;
    if (r.name.startsWith("data:") || r.name.startsWith("blob:")) continue;
    items.push(normalizeEntry(r));
  }

  // Browsers load fonts in CORS mode without cookies, also from the same origin
  const fontPreloads = Array.from(document.querySelectorAll('link[rel~="preload" i][as="font" i]'))
    .filter((link) => link.href && link.crossOrigin !== "anonymous")
    .map((link) => link.href);

  // A prerendered page starts to load before the user opens it
  const sinceActivation = (time) =>
    time > 0 ? Math.max(0, time - (nav?.activationStart || 0)) : 0;

  return {
    url: window.location.href,
    bufferSaturated: resources.length >= 250,
    timings: nav
      ? {
          ttfb: sinceActivation(nav.responseStart),
          dcl: sinceActivation(nav.domContentLoadedEventEnd),
          load: sinceActivation(nav.loadEventEnd),
        }
      : { ttfb: 0, dcl: 0, load: 0 },
    items,
    fontPreloads: Array.from(new Set(fontPreloads)),
  };
}

export function createPageLoadInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("pl-refresh-btn");
  const statsRow = document.getElementById("pl-stats");
  const barWrap = document.getElementById("pl-bar-wrap");
  const splitBar = document.getElementById("pl-split-bar");
  const legendEl = document.getElementById("pl-legend");
  const timingsEl = document.getElementById("pl-timings");
  const listEl = document.getElementById("pl-list");
  const empty = createEmptyState("pl", [statsRow, barWrap, timingsEl, listEl]);

  const statTotal = document.getElementById("pl-stat-total");
  const statNetwork = document.getElementById("pl-stat-network");
  const statCached = document.getElementById("pl-stat-cached");
  const statReqs = document.getElementById("pl-stat-reqs");

  let activeTab = null;
  let lastData = null;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeInspect", undefined, "Inspect")
  );

  const getFailed = (items) => (items || []).filter((item) => isFailedStatus(item.status));
  const failedText = (count) => t("plFailedCount", [String(count)], `${count} failed`);

  function emitSummary(totalBytes) {
    if (!lastData) return setSummary();
    const failed = getFailed(lastData.items).length;
    if (failed > 0) setSummary(failedText(failed), "warn");
    else setSummary(formatBytes(totalBytes), "info");
  }

  function render(payload) {
    lastData = payload;
    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "plOpenPage",
          undefined,
          "Open an http:// or https:// page to inspect page weight and cache breakdown."
        )
      );
      emitSummary(0);
      return;
    }
    refreshBtn.disabled = false;

    if (!payload) {
      empty.show(
        t("emptyReadyInspect", undefined, "Ready to inspect"),
        t(
          "plReadyDetail",
          undefined,
          "Click Refresh to measure page weight by type and cache status."
        )
      );
      emitSummary(0);
      return;
    }

    const buckets = new Map();
    for (const key of CATEGORY_ORDER) {
      buckets.set(key, {
        key,
        ...CATEGORY_META[key],
        totalBytes: 0,
        networkBytes: 0,
        cachedBytes: 0,
        workerBytes: 0,
        workerCount: 0,
        networkCount: 0,
        cachedCount: 0,
        opaqueCount: 0,
        items: [],
      });
    }

    let grandTotal = 0;
    let grandNet = 0;
    let grandCached = 0;
    let grandWorker = 0;
    let grandReqs = 0;
    let grandOpaque = 0;

    for (const item of payload.items || []) {
      const b = buckets.get(item.category) || buckets.get("other");
      grandReqs++;
      b.items.push(item);
      if (item.cacheBucket === "network") {
        b.networkBytes += item.bytes;
        b.totalBytes += item.bytes;
        b.networkCount++;
        grandNet += item.bytes;
        grandTotal += item.bytes;
      } else if (item.cacheBucket === "cached") {
        b.cachedBytes += item.bytes;
        b.totalBytes += item.bytes;
        b.cachedCount++;
        grandCached += item.bytes;
        grandTotal += item.bytes;
      } else if (item.cacheBucket === "worker") {
        b.workerBytes += item.bytes;
        b.totalBytes += item.bytes;
        b.workerCount++;
        grandWorker += item.bytes;
        grandTotal += item.bytes;
      } else {
        b.opaqueCount++;
        grandOpaque++;
      }
    }

    emitSummary(grandTotal);
    empty.hide();
    statsRow.hidden = false;
    barWrap.hidden = false;
    timingsEl.hidden = false;
    listEl.hidden = false;

    statTotal.textContent = formatBytes(grandTotal);
    statNetwork.textContent = formatBytes(grandNet);
    statCached.textContent = formatBytes(grandCached);
    statReqs.textContent = String(grandReqs);

    const workerTooltip = t(
      "plWorkerTooltip",
      undefined,
      "The service worker of the page sent these files. Chrome does not show if they came from its cache or from the network."
    );

    // Stacked Network vs Cached overall bar
    splitBar.replaceChildren();
    if (grandTotal > 0) {
      const netPct = Math.round((grandNet / grandTotal) * 100);
      const cachePct = Math.round((grandCached / grandTotal) * 100);
      const network = formatBytes(grandNet);
      const cached = formatBytes(grandCached);
      appendSegments(splitBar, grandTotal, [
        {
          cls: "pl-seg-net",
          bytes: grandNet,
          title: t(
            "plTooltipNetwork",
            [network, String(netPct)],
            `Network: ${network} (${netPct}%)`
          ),
        },
        {
          cls: "pl-seg-cache",
          bytes: grandCached,
          title: t(
            "plTooltipCached",
            [cached, String(cachePct)],
            `Cached: ${cached} (${cachePct}%)`
          ),
        },
        { cls: "pl-seg-worker", bytes: grandWorker, title: workerTooltip },
      ]);
    }

    const netPctLabel = grandTotal > 0 ? Math.round((grandNet / grandTotal) * 100) : 0;
    const cachePctLabel = grandTotal > 0 ? Math.round((grandCached / grandTotal) * 100) : 0;
    legendEl.replaceChildren();
    const makeLegend = (cls, text) => {
      const item = makeEl("span", "pl-legend-item");
      item.append(makeEl("span", `pl-legend-dot ${cls}`), text);
      return item;
    };
    legendEl.append(
      makeLegend(
        "pl-seg-net",
        t("plLegendNetwork", [String(netPctLabel)], `Network ${netPctLabel}%`)
      ),
      makeLegend(
        "pl-seg-cache",
        t("plLegendCached", [String(cachePctLabel)], `Cached ${cachePctLabel}%`)
      )
    );
    const taoTooltip = hiddenSizeText();
    if (grandWorker > 0) {
      const workerPctLabel = Math.round((grandWorker / grandTotal) * 100);
      const legend = makeLegend(
        "pl-seg-worker",
        t("plLegendWorker", [String(workerPctLabel)], `Service worker ${workerPctLabel}%`)
      );
      legend.title = workerTooltip;
      legendEl.appendChild(legend);
    }
    if (grandOpaque > 0) {
      const note = makeEl(
        "span",
        "pl-opaque-note",
        tCount(
          "plLegendOpaque",
          grandOpaque,
          `· ${grandOpaque} cross-origin size hidden`,
          `· ${grandOpaque} cross-origin sizes hidden`
        )
      );
      note.title = taoTooltip;
      legendEl.append(note);
    }

    // Navigation timings line
    const navT = payload.timings || {};
    timingsEl.textContent = t(
      "plTimingBar",
      [formatMs(navT.ttfb), formatMs(navT.dcl), formatMs(navT.load)],
      `TTFB: ${formatMs(navT.ttfb)} · DOMContentLoaded: ${formatMs(navT.dcl)} · Load: ${formatMs(navT.load)}`
    );

    // Category breakdown rows in natural order (HTML, JS, CSS, Images, Fonts, Media, Fetch/XHR, Other)
    const activeBuckets = CATEGORY_ORDER.map((key) => buckets.get(key)).filter(
      (b) => b && b.items.length > 0
    );

    listEl.replaceChildren(...activeBuckets.map(makeCategoryRow));
    const fontPreloads = payload.fontPreloads || [];
    // A font with a wrong preload often loads twice. One report for it is enough.
    const duplicates = findDuplicateFiles(payload.items || []).filter(
      ({ urls }) => !urls.some((url) => fontPreloads.includes(url))
    );
    const failed = getFailed(payload.items);
    if (fontPreloads.length > 0) listEl.prepend(makeFontPreloadRow(fontPreloads));
    if (duplicates.length > 0) listEl.prepend(makeDuplicatesRow(duplicates));
    if (failed.length > 0) listEl.prepend(makeFailedRow(failed));
    if (payload.bufferSaturated) listEl.append(makeNote(resourceBufferText()));
  }

  function appendSegments(bar, total, segments) {
    for (const { cls, bytes, title = "" } of segments) {
      if (bytes <= 0) continue;
      const segment = makeEl("div", `pl-seg ${cls}`);
      segment.style.width = `${(bytes / total) * 100}%`;
      if (title) segment.title = title;
      bar.append(segment);
    }
  }

  function makeFailedRow(items) {
    const head = {
      name: t("plFailedFiles", undefined, "Files with an error"),
      badges: makeBadge(String(items.length), "err"),
      meta: hiddenStatusText(),
    };
    const row = makeDetailsRow(head, [makeFiles(items)]);
    row.open = true;
    return row;
  }

  function makeDuplicatesRow(duplicates) {
    const extra = formatBytes(duplicates.reduce((sum, item) => sum + item.extraBytes, 0));
    const head = {
      name: t("plDuplicates", undefined, "Files loaded more than once"),
      badges: makeBadge(String(duplicates.length), "warn"),
      meta: t(
        "plDuplicatesNote",
        [extra],
        `Same address, or same name and size. Unnecessary data: ${extra}.`
      ),
    };
    const toRow = ({ url, urls, count, bytes }) => ({
      name: shortResourceName(url),
      title: urls.join("\n"),
      badges: [makeBadge(`×${count}`, "warn")],
      meta: formatBytes(bytes, "—"),
    });
    const row = makeDetailsRow(head, [makeFileList(duplicates, 30, toRow, moreFilesText)]);
    row.open = true;
    return row;
  }

  function makeFontPreloadRow(urls) {
    const head = {
      name: t("plFontPreloads", undefined, "Preloaded fonts without crossorigin"),
      badges: makeBadge(String(urls.length), "warn"),
      meta: t(
        "plFontPreloadsNote",
        undefined,
        "The browser cannot use such a preload and can load the font twice. Add the crossorigin attribute, also for fonts of the same site."
      ),
    };
    const toRow = (url) => ({ name: shortResourceName(url), title: url, meta: "" });
    const row = makeDetailsRow(head, [makeFileList(urls, 30, toRow, moreFilesText)]);
    row.open = true;
    return row;
  }

  const moreFilesText = (extra) => t("plMoreFiles", [String(extra)], `… and ${extra} more file(s)`);

  function makeFiles(items) {
    return makeFileList(items, 30, toFileRow, moreFilesText);
  }

  function makeCategoryRow(b) {
    const name = makeEl("span", "pl-cat-name");
    const dot = makeEl("span", "pl-cat-dot");
    dot.style.background = b.color;
    name.append(dot, makeEl("span", "storage-key", getCategoryLabel(b)));

    const count = b.items.length;
    const badges = [
      makeBadge(
        t(
          count === 1 ? "plFileOne" : "plFileMany",
          [String(count)],
          `${count} file${count === 1 ? "" : "s"}`
        ),
        "muted"
      ),
      makeBadge(formatBytes(b.totalBytes, "—"), "info"),
    ];
    const failedCount = getFailed(b.items).length;
    if (failedCount > 0) badges.unshift(makeBadge(failedText(failedCount), "err"));

    const network = formatBytes(b.networkBytes);
    const cached = formatBytes(b.cachedBytes);
    const metaParts = [
      t("plMetaNet", [network, String(b.networkCount)], `Net: ${network} (${b.networkCount})`),
      t("plMetaCache", [cached, String(b.cachedCount)], `Cache: ${cached} (${b.cachedCount})`),
    ];
    if (b.workerCount > 0) {
      const worker = formatBytes(b.workerBytes);
      metaParts.push(
        t(
          "plMetaWorker",
          [worker, String(b.workerCount)],
          `Service worker: ${worker} (${b.workerCount})`
        )
      );
    }
    // The browser must read and compile the unpacked code, so this size matters for scripts
    const unpacked = b.items.reduce((sum, item) => sum + item.decoded, 0);
    if (b.key === "js" && unpacked > 0) {
      const size = formatBytes(unpacked);
      metaParts.push(t("plMetaUnpacked", [size], `Unpacked: ${size}`));
    }
    if (b.opaqueCount > 0) {
      metaParts.push(
        tCount(
          "plTaoHiddenCount",
          b.opaqueCount,
          `${b.opaqueCount} size hidden (cross-origin)`,
          `${b.opaqueCount} sizes hidden (cross-origin)`
        )
      );
    }

    const files = makeFiles(
      b.items.toSorted(
        (x, y) =>
          Number(isFailedStatus(y.status)) - Number(isFailedStatus(x.status)) || y.bytes - x.bytes
      )
    );
    const metaTitle = b.opaqueCount > 0 ? hiddenSizeText() : "";
    const row = makeDetailsRow({ name, badges, meta: metaParts.join(" · "), metaTitle }, [files]);

    // Small Network vs Cached bar of the category, between the name and the numbers
    const miniBar = makeEl("div", "pl-mini-bar");
    appendSegments(miniBar, b.totalBytes, [
      { cls: "pl-seg-net", bytes: b.networkBytes },
      { cls: "pl-seg-cache", bytes: b.cachedBytes },
      { cls: "pl-seg-worker", bytes: b.workerBytes },
    ]);
    row.querySelector(".storage-row-top").after(miniBar);
    return row;
  }

  function toFileRow(item) {
    const isHidden = !["cached", "network", "worker"].includes(item.cacheBucket);
    const state =
      item.cacheBucket === "cached"
        ? t("commonCached", undefined, "cached")
        : item.cacheBucket === "network"
          ? t("commonNetwork", undefined, "network")
          : item.cacheBucket === "worker"
            ? t("commonServiceWorker", undefined, "service worker")
            : t("plTaoHidden", undefined, "size hidden (cross-origin)");
    const parts = [state, formatBytes(item.bytes, "—")];
    if (item.duration > 0) parts.push(formatMs(item.duration));
    return {
      name: shortResourceName(item.url),
      title: item.url,
      badges: isFailedStatus(item.status) ? [makeFailedBadge(item.status)] : [],
      meta: parts.join(" · "),
      metaTitle: isHidden ? hiddenSizeText() : "",
    };
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      render(await runInPage(activeTab, collectPageLoadEntries));
    } catch (err) {
      console.error("Failed to inspect page load weight:", err);
      empty.showError(t("plInspectFailed", undefined, "Unable to inspect page load"), err);
      emitSummary(0);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
