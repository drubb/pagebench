// Caching & Compression Audit tool UI module
// Inspects Cache-Control, ETag, Expires, and Content-Encoding for the main document
// (reusing Header Inspector session capture) and loaded static/text resources.
import {
  formatBytes,
  formatDurationSec,
  isAllowedImageFetchTarget,
  isInjectableUrl as isHttpUrl,
  loadCapturedResponse,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import {
  createEmptyState,
  createSummary,
  makeBadge,
  makeDetailsRow,
  makeNote,
  makePre,
  wireTabs,
} from "./ui.js";

const MAX_RESOURCES = 30;
const CONCURRENCY = 6;
const HEAD_TIMEOUT_MS = 3500;
const MIN_COMPRESS_WARN_BYTES = 2048;

const BINARY_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "avif",
  "gif",
  "ico",
  "bmp",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  "mp4",
  "webm",
  "ogg",
  "mp3",
  "wav",
  "m4a",
  "pdf",
  "zip",
]);
const TEXT_EXTS = new Set(["html", "htm", "css", "js", "mjs", "cjs", "json", "svg", "xml", "txt"]);
// HTML, CSS and JS need no translation
const CATEGORY_KEYS = {
  images: "qtNameImages",
  fonts: "plCatFonts",
  data: "cacheCatData",
  other: "commonOther",
};
const STATIC_CATS = new Set(["js", "css", "fonts", "images"]);

function shortName(urlStr) {
  try {
    const u = new URL(urlStr);
    const segs = u.pathname.split("/").filter(Boolean);
    const name = segs.length > 0 ? segs[segs.length - 1] : u.hostname;
    return name.length > 52 ? `${name.slice(0, 51)}…` : name;
  } catch {
    return urlStr;
  }
}

function classifyUrl(url, initiator, contentType = "") {
  const clean = (url || "").split(/[?#]/)[0].toLowerCase();
  const extMatch = /\.([a-z0-9]{2,6})$/.exec(clean);
  const ext = extMatch ? extMatch[1] : "";
  const ct = (contentType || "").toLowerCase();

  if (initiator === "navigation" || ct.includes("text/html") || ext === "html" || ext === "htm") {
    return "html";
  }
  if (initiator === "script" || ct.includes("javascript") || ["js", "mjs", "cjs"].includes(ext)) {
    return "js";
  }
  if (ct.includes("text/css") || ext === "css") {
    return "css";
  }
  if (ct.includes("font") || ["woff2", "woff", "ttf", "otf", "eot"].includes(ext)) {
    return "fonts";
  }
  if (
    initiator === "img" ||
    ct.startsWith("image/") ||
    ["png", "jpg", "jpeg", "webp", "avif", "gif", "svg", "ico"].includes(ext)
  ) {
    return "images";
  }
  if (initiator === "fetch" || initiator === "xmlhttprequest" || ct.includes("json")) {
    return "data";
  }
  return "other";
}

function isTextAsset(url, cat, contentType = "") {
  const ct = (contentType || "").toLowerCase();
  if (
    ct.includes("svg") ||
    ct.includes("text/") ||
    ct.includes("javascript") ||
    ct.includes("json") ||
    ct.includes("xml")
  ) {
    return true;
  }
  const clean = (url || "").split(/[?#]/)[0].toLowerCase();
  const extMatch = /\.([a-z0-9]{2,6})$/.exec(clean);
  const ext = extMatch ? extMatch[1] : "";
  if (TEXT_EXTS.has(ext)) return true;
  if (BINARY_EXTS.has(ext)) return false;
  return cat === "html" || cat === "js" || cat === "css" || cat === "data";
}

function getHeaderFromArray(headers, name) {
  const lower = name.toLowerCase();
  const found = (headers || []).find((h) => h.name.toLowerCase() === lower);
  return found ? found.value : "";
}

export function parseCacheHeader(cacheControl, expires, etag, cat) {
  const cc = (cacheControl || "").toLowerCase();
  const isStatic = STATIC_CATS.has(cat);

  if (/\bno-store\b/.test(cc)) {
    return {
      status: isStatic ? "err" : "ok",
      bucket: isStatic ? "bad" : "ok",
      label: "no-store",
    };
  }
  if (/\bno-cache\b/.test(cc)) {
    return {
      status: isStatic ? "warn" : "info",
      bucket: isStatic ? "short" : "ok",
      label: etag ? "no-cache (ETag)" : "no-cache",
    };
  }

  const maxAgeMatch = /\bmax-age\s*=\s*"?(\d+)/.exec(cc);
  if (maxAgeMatch) {
    const sec = Number.parseInt(maxAgeMatch[1], 10);
    const immutable = /\bimmutable\b/.test(cc);
    if (sec === 0) {
      return {
        status: isStatic ? "warn" : "info",
        bucket: isStatic ? "short" : "ok",
        label: etag ? "max-age=0 (ETag)" : "max-age=0",
      };
    }
    if (sec >= 2592000) {
      return {
        status: "ok",
        bucket: "long",
        label: `${formatDurationSec(sec)}${immutable ? " immutable" : ""}`,
      };
    }
    if (sec >= 86400) {
      return {
        status: isStatic ? "info" : "ok",
        bucket: "medium",
        label: `${formatDurationSec(sec)}${immutable ? " immutable" : ""}`,
      };
    }
    return {
      status: isStatic ? "warn" : "info",
      bucket: "short",
      label: `${formatDurationSec(sec)}${immutable ? " immutable" : ""}`,
    };
  }

  if (expires) {
    const expDate = new Date(expires);
    if (!Number.isNaN(expDate.getTime())) {
      const diffSec = Math.round((expDate.getTime() - Date.now()) / 1000);
      if (diffSec >= 2592000) {
        const dur = formatDurationSec(diffSec);
        return {
          status: "ok",
          bucket: "long",
          label: t("cacheExpiresIn", [dur], `Expires ${dur}`),
        };
      }
      if (diffSec > 0) {
        const dur = formatDurationSec(diffSec);
        return {
          status: isStatic ? "info" : "ok",
          bucket: diffSec >= 86400 ? "medium" : "short",
          label: t("cacheExpiresIn", [dur], `Expires ${dur}`),
        };
      }
      return {
        status: isStatic ? "warn" : "info",
        bucket: "short",
        label: t("commonExpired", undefined, "Expired"),
      };
    }
  }

  // Directives without a lifetime, such as "public" or "must-revalidate"
  if (cc.trim()) {
    const directives = cc.trim().replace(/\s+/g, " ");
    const short = directives.length > 40 ? `${directives.slice(0, 39)}…` : directives;
    return {
      status: isStatic ? "warn" : "info",
      bucket: isStatic ? "short" : "ok",
      label: etag ? `${short} (ETag)` : short,
    };
  }

  if (etag) {
    return {
      status: isStatic ? "warn" : "info",
      bucket: isStatic ? "short" : "ok",
      label: t("cacheEtagOnly", undefined, "ETag only"),
    };
  }

  return {
    status: isStatic ? "warn" : "info",
    bucket: isStatic ? "bad" : "ok",
    label: t("cacheNoHeader", undefined, "No header"),
  };
}

// Headers in which servers and CDNs tell if they had the file in their own cache
const SERVER_CACHE_HEADERS = [
  "cf-cache-status",
  "x-vercel-cache",
  "x-nextjs-cache",
  "x-litespeed-cache",
  "x-proxy-cache",
  "x-varnish-cache",
  "x-cache-status",
  "x-drupal-cache",
  "x-drupal-dynamic-cache",
  "cdn-cache",
  "cache-status",
  "x-cache",
];

// getHeader: returns the value of a header, or an empty string
export function parseServerCache(getHeader) {
  const values = SERVER_CACHE_HEADERS.map((name) => [name, getHeader(name) || ""]).filter(
    ([, value]) => value
  );
  const age = Number.parseInt(getHeader("age"), 10);
  // "Cache-Status: Edge; fwd=miss" and "TCP_HIT from ..." are also in use
  const isHit = ([, value]) => /(?:^|[^a-z])(?:hit|stale|revalidated|updating)/i.test(value);
  const isMiss = ([, value]) => /miss|bypass|dynamic|expired|pass|uncacheable/i.test(value);
  const known = values.filter((entry) => isHit(entry) || isMiss(entry));
  if (known.length === 0) return { state: age > 0 ? "hit" : "", headers: values };
  return { state: known.some(isHit) ? "hit" : "miss", headers: values };
}

// Problems with the Vary header of a file: "all", "visitor" (another copy for almost every visitor),
// "encoding" (a shared cache could send a compressed copy to a client that cannot read it) or ""
export function checkVary({ vary, contentEncoding, cacheControl }, isStatic) {
  const names = (vary || "").toLowerCase().split(",");
  const has = (name) => names.some((text) => text.trim() === name);
  if (has("*")) return isStatic ? "all" : "";
  if (isStatic && (has("cookie") || has("user-agent"))) return "visitor";
  const isShared = !/\b(?:no-store|private)\b/i.test(cacheControl || "");
  return contentEncoding && isShared && !has("accept-encoding") ? "encoding" : "";
}

function readHeaders(getHeader) {
  return {
    contentEncoding: getHeader("content-encoding"),
    cacheControl: getHeader("cache-control"),
    etag: getHeader("etag"),
    expires: getHeader("expires"),
    contentType: getHeader("content-type"),
    contentLength: Number.parseInt(getHeader("content-length"), 10) || 0,
    vary: getHeader("vary"),
    age: getHeader("age"),
    serverCache: parseServerCache(getHeader),
  };
}

// Executed inside active tab's top frame
function collectAuditResources() {
  const resources = performance.getEntriesByType("resource") || [];
  const seen = new Set();
  const list = [];

  for (const r of resources) {
    if (!r.name || (!r.name.startsWith("http://") && !r.name.startsWith("https://"))) continue;
    if (seen.has(r.name)) continue;
    seen.add(r.name);
    list.push({
      url: r.name,
      initiatorType: r.initiatorType || "other",
      transferSize: r.transferSize || 0,
      encodedBodySize: r.encodedBodySize || 0,
      decodedBodySize: r.decodedBodySize || 0,
      viaServiceWorker: r.workerStart > 0,
    });
  }

  // Prioritize largest assets first (ignoring 0-size tracking pixels when capped)
  list.sort((a, b) => {
    const sa = Math.max(a.encodedBodySize, a.decodedBodySize, a.transferSize);
    const sb = Math.max(b.encodedBodySize, b.decodedBodySize, b.transferSize);
    return sb - sa;
  });

  const nav = performance.getEntriesByType("navigation")[0];
  return {
    list,
    navigation: nav && {
      encodedBodySize: nav.encodedBodySize || 0,
      decodedBodySize: nav.decodedBodySize || 0,
      viaServiceWorker: nav.workerStart > 0,
    },
    bufferSaturated: resources.length >= 250,
  };
}

async function fetchHeaders(url) {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      cache: "force-cache",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(HEAD_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    return { ok: true, ...readHeaders((name) => res.headers.get(name) || "") };
  } catch {
    return { ok: false };
  }
}

// Some servers name the encoding only in the response to GET. Reads the headers and stops before
// the content. Returns null if the server does not answer.
async function fetchEncoding(url) {
  const abort = new AbortController();
  try {
    const res = await fetch(url, {
      cache: "force-cache",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(HEAD_TIMEOUT_MS)]),
    });
    return res.ok ? res.headers.get("content-encoding") || "" : null;
  } catch {
    return null;
  } finally {
    abort.abort();
  }
}

async function runWithConcurrency(items, worker, limit) {
  const results = new Array(items.length);
  let nextIdx = 0;

  const runner = async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx]);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
  return results;
}

export function createCachingAudit(onSummaryChange) {
  const refreshBtn = document.getElementById("cache-refresh-btn");
  const statsRow = document.getElementById("cache-stats");
  const tabsEl = document.getElementById("cache-tabs");
  const listEl = document.getElementById("cache-list");
  const empty = createEmptyState("cache", [statsRow, tabsEl, listEl]);

  const statCompressed = document.getElementById("cache-stat-compressed");
  const statUncomp = document.getElementById("cache-stat-uncomp");
  const statLong = document.getElementById("cache-stat-long");
  const statIssues = document.getElementById("cache-stat-issues");

  let activeTab = null;
  let activeFilter = "all";
  let entries = [];
  let loaded = false;
  let running = false;
  let skippedCount = 0;
  let uncappedTotal = 0;
  let bufferSaturated = false;
  let refreshSeq = 0;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeAudit", undefined, "Audit")
  );

  function emitSummary() {
    if (!loaded) return setSummary();
    const issueCount = entries.filter((e) => e.hasIssue).length;
    const omittedCount = Math.max(0, uncappedTotal - entries.length);
    if (issueCount > 0) {
      setSummary(
        tCount("commonCountIssues", issueCount, `${issueCount} issue`, `${issueCount} issues`),
        "warn"
      );
    } else if (omittedCount > 0 || skippedCount > 0 || bufferSaturated) {
      setSummary(
        t("cachePartialBadge", [String(entries.length)], `${entries.length} checked`),
        "info"
      );
    } else {
      setSummary(t("commonGood", undefined, "Good"), "ok");
    }
  }

  function render() {
    emitSummary();

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "cacheOpenPage",
          undefined,
          "Open an http:// or https:// page to audit caching and compression headers."
        )
      );
      return;
    }
    refreshBtn.disabled = running;

    if (!loaded) {
      empty.show(
        running
          ? t("cacheAuditingTitle", undefined, "Auditing assets…")
          : t("emptyReadyAudit", undefined, "Ready to audit"),
        running
          ? t(
              "cacheAuditingDetail",
              undefined,
              "Checking Cache-Control, ETag, Expires, and Content-Encoding headers."
            )
          : t(
              "cacheReadyDetail",
              undefined,
              "Click Refresh to inspect caching and compression across loaded assets."
            )
      );
      return;
    }

    const compressedCount = entries.filter((e) => e.compState === "compressed").length;
    const uncompCount = entries.filter((e) => e.compState === "uncompressed").length;
    const longCacheCount = entries.filter((e) => e.cacheInfo.bucket === "long").length;
    const issueCount = entries.filter((e) => e.hasIssue).length;

    statCompressed.textContent = String(compressedCount);
    statUncomp.textContent = String(uncompCount);
    statLong.textContent = String(longCacheCount);
    statIssues.textContent = String(issueCount);

    statsRow.hidden = false;
    tabsEl.hidden = false;

    const filtered = entries.filter((e) => {
      if (activeFilter === "issues") return e.hasIssue;
      if (activeFilter === "static") return STATIC_CATS.has(e.category);
      if (activeFilter === "text") return e.isText;
      return true;
    });

    const omitted = Math.max(0, uncappedTotal - entries.length - skippedCount);
    const isPartial = skippedCount > 0 || omitted > 0 || bufferSaturated;

    if (filtered.length === 0) {
      listEl.hidden = true;
      empty.show(
        activeFilter === "issues"
          ? t("cacheNoIssues", undefined, "No caching/compression issues")
          : t("cacheNoMatches", undefined, "No matching assets"),
        isPartial
          ? truncatedText(omitted)
          : t(
              "cacheAuditedCount",
              [String(entries.length)],
              `Audited ${entries.length} resource(s).`
            )
      );
      statsRow.hidden = false;
      tabsEl.hidden = false;
      return;
    }

    empty.hide();
    listEl.replaceChildren(...filtered.map(makeAssetRow));
    if (isPartial) listEl.append(makeNote(truncatedText(omitted)));
    listEl.hidden = false;
  }

  function truncatedText(omitted) {
    const counts = [String(entries.length), String(skippedCount), String(omitted)];
    return bufferSaturated
      ? t(
          "cacheTruncatedBuffer",
          counts,
          `Checked ${entries.length} largest assets (${skippedCount} failed HEAD, ${omitted} not checked; browser 250-entry resource buffer reached).`
        )
      : t(
          "cacheTruncatedNote",
          counts,
          `Checked ${entries.length} largest assets (${skippedCount} skipped HEAD, ${omitted} not checked).`
        );
  }

  function makeAssetRow(item) {
    const badges = [];
    if (item.compState === "compressed") {
      badges.push(makeBadge(item.compLabel, "ok"));
    } else if (item.compState === "uncompressed") {
      badges.push(makeBadge(t("cacheUncompressed", undefined, "Uncompressed"), "warn"));
    } else if (item.compState === "unknown") {
      badges.push(makeBadge(t("cacheCompUnknown", undefined, "Encoding ?"), "muted"));
    }
    const { status, label } = item.cacheInfo;
    badges.push(makeBadge(label, ["ok", "info", "err"].includes(status) ? status : "warn"));

    const categoryKey = CATEGORY_KEYS[item.category];
    const category = categoryKey ? t(categoryKey, undefined, item.category) : item.category;
    const parts = [category.toUpperCase()];
    if (item.size > 0) parts.push(formatBytes(item.size, "—"));
    if (item.hostname) parts.push(item.hostname);
    const { serverCache } = item.raw;
    if (serverCache.state === "hit") {
      parts.push(t("cacheServerHit", undefined, "server cache: hit"));
    } else if (serverCache.state === "miss") {
      parts.push(t("cacheServerMiss", undefined, "server cache: miss"));
    }

    const content = [];
    if (item.varyProblem) {
      const isHint = item.varyProblem === "encoding";
      badges.push(makeBadge("Vary", isHint ? "info" : "warn"));
      content.push(makeNote(describeVary(item.varyProblem)));
    }

    const none = t("commonNoneParens", undefined, "(none)");
    const details = [
      `URL: ${item.url}`,
      `Cache-Control: ${item.raw.cacheControl || none}`,
      `Content-Encoding: ${item.raw.contentEncoding === null ? "?" : item.raw.contentEncoding || none}`,
      `ETag: ${item.raw.etag || none}`,
      `Expires: ${item.raw.expires || none}`,
      `Vary: ${item.raw.vary || none}`,
      ...(item.raw.age ? [`Age: ${item.raw.age}`] : []),
      ...serverCache.headers.map(([name, value]) => `${name}: ${value}`),
    ];
    content.unshift(makePre(details.join("\n")));
    return makeDetailsRow({ name: shortName(item.url), badges, meta: parts.join(" · ") }, content);
  }

  function describeVary(problem) {
    if (problem === "all") {
      return t("cacheVaryAll", undefined, "Vary: * prevents that a cache uses this file again.");
    }
    if (problem === "visitor") {
      return t(
        "cacheVaryVisitor",
        undefined,
        "Vary contains Cookie or User-Agent, so a server cache needs a copy for almost every visitor."
      );
    }
    return t(
      "cacheVaryEncoding",
      undefined,
      "The file is compressed, but Vary: Accept-Encoding is missing. A shared cache could send it to a client that cannot read it."
    );
  }

  function buildAuditItem(url, initiator, perf, raw) {
    const category = classifyUrl(url, initiator, raw.contentType);
    const isText = isTextAsset(url, category, raw.contentType);
    const encoded = perf?.encodedBodySize || 0;
    const decoded = perf?.decodedBodySize || 0;
    const size = Math.max(decoded, encoded, raw.contentLength || 0);

    const hostname = URL.canParse(url) ? new URL(url).hostname : "";

    let compState = "na";
    let compLabel = "";
    const enc = (raw.contentEncoding || "").toLowerCase();

    if (enc && enc !== "identity") {
      compState = "compressed";
      compLabel = enc;
    } else if (encoded > 0 && decoded > encoded * 1.05) {
      const savedPct = Math.round((1 - encoded / decoded) * 100);
      compState = "compressed";
      compLabel = `-${savedPct}%`;
    } else if (isText && size >= MIN_COMPRESS_WARN_BYTES) {
      // For responses of a service worker, both sizes are those of the decoded body
      const isKnown = raw.contentEncoding !== null && !perf?.viaServiceWorker;
      if (isKnown) {
        compState = "uncompressed";
        compLabel = t("cacheUncompressed", undefined, "Uncompressed");
      } else {
        compState = "unknown";
        compLabel = t("cacheCompUnknown", undefined, "Encoding ?");
      }
    }

    const cacheInfo = parseCacheHeader(raw.cacheControl, raw.expires, raw.etag, category);
    const hasCacheIssue =
      STATIC_CATS.has(category) && (cacheInfo.status === "warn" || cacheInfo.status === "err");
    const varyProblem = checkVary(raw, STATIC_CATS.has(category));
    const hasIssue =
      compState === "uncompressed" ||
      hasCacheIssue ||
      varyProblem === "all" ||
      varyProblem === "visitor";

    return {
      url,
      hostname,
      category,
      isText,
      size,
      compState,
      compLabel,
      cacheInfo,
      varyProblem,
      hasIssue,
      raw,
    };
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      loaded = false;
      render();
      return;
    }

    const seq = ++refreshSeq;
    running = true;
    loaded = false;
    skippedCount = 0;
    render();

    try {
      const results = [];

      // 1. Loaded resources from active tab
      const resPayload = (await runInPage(activeTab, collectAuditResources)) || {};
      if (seq !== refreshSeq) return;

      // 2. Main HTML document from Header Inspector session capture if URL matches active tab
      const mainRes = await loadCapturedResponse(activeTab);
      if (seq !== refreshSeq) return;
      if (mainRes?.headers) {
        results.push(
          buildAuditItem(
            mainRes.url || activeTab.url,
            "navigation",
            resPayload.navigation,
            readHeaders((name) => getHeaderFromArray(mainRes.headers, name))
          )
        );
      }

      const allResources = (resPayload.list || []).filter((r) => r.url !== activeTab.url);
      uncappedTotal = allResources.length + (results.length > 0 ? 1 : 0);
      bufferSaturated = Boolean(resPayload.bufferSaturated);
      const resourceList = allResources.slice(0, MAX_RESOURCES);

      let skipped = 0;
      const headResults = await runWithConcurrency(
        resourceList,
        async (r) => {
          // A public page must not make the popup send requests to private hosts
          if (!isAllowedImageFetchTarget(r.url, activeTab.url)) {
            skipped++;
            return null;
          }
          const hdr = await fetchHeaders(r.url);
          if (!hdr.ok) {
            skipped++;
            return null;
          }
          const hasTiming = r.encodedBodySize > 0 && r.decodedBodySize > 0;
          const category = classifyUrl(r.url, r.initiatorType, hdr.contentType);
          if (
            !hdr.contentEncoding &&
            !hasTiming &&
            hdr.contentLength >= MIN_COMPRESS_WARN_BYTES &&
            isTextAsset(r.url, category, hdr.contentType)
          ) {
            hdr.contentEncoding = await fetchEncoding(r.url);
          }
          return buildAuditItem(r.url, r.initiatorType, r, hdr);
        },
        CONCURRENCY
      );
      if (seq !== refreshSeq) return;

      for (const item of headResults) {
        if (item) results.push(item);
      }

      // Sort issues first, then largest assets
      results.sort((a, b) => {
        if (a.hasIssue !== b.hasIssue) return a.hasIssue ? -1 : 1;
        return b.size - a.size;
      });

      entries = results;
      skippedCount = skipped;
      loaded = true;
    } catch (err) {
      if (seq !== refreshSeq) return;
      console.error("Failed to run caching audit:", err);
      loaded = false;
      empty.showError(t("commonAuditFailed", undefined, "Audit failed"), err);
      emitSummary();
      return;
    } finally {
      if (seq === refreshSeq) {
        running = false;
        refreshBtn.disabled = false;
      }
    }

    render();
  }

  async function load(tab) {
    activeTab = tab ?? null;
    loaded = false;
    render();
  }

  refreshBtn.addEventListener("click", () => refresh());

  wireTabs("cache-tab", (filter) => {
    activeFilter = filter;
    render();
  });

  return { load, refresh };
}
