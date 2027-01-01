// Third-Party Requests Audit tool UI module
// Groups loaded resources from PerformanceResourceTiming by origin and classifies 1st vs 3rd party.
import {
  formatBytes,
  formatMs,
  getSiteDomain,
  isInjectableUrl as isHttpUrl,
  isThirdPartyHost,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import {
  createEmptyState,
  createSummary,
  hiddenSizeText,
  isFailedStatus,
  makeBadge,
  makeDetailsRow,
  makeFailedBadge,
  makeFileList,
  makeNoMatches,
  makeNote,
  makePartyBadge,
  makeStaticRow,
  resourceBufferText,
} from "./ui.js";

export { getSiteDomain };

const HIDE_1P_STORAGE_KEY = "requestsInspectorHideFirstParty";

// Executed inside active tab's top frame
function collectResourceEntries() {
  const entries = performance.getEntriesByType("resource") || [];
  const firstPaint =
    performance.getEntriesByType("paint")[0]?.startTime ?? Number.POSITIVE_INFINITY;
  // Chrome also calls a script in the body "blocking", but it stops only the content after it
  const bodyScripts = new Set(
    Array.from(document.body?.querySelectorAll("script[src]") ?? [], (script) => script.src)
  );
  const preconnects = [];
  for (const link of document.querySelectorAll('link[rel~="preconnect" i][href]')) {
    if (/^https?:/.test(link.href)) preconnects.push(new URL(link.href).origin);
  }
  return {
    bufferSaturated: entries.length >= 250,
    preconnects: [...new Set(preconnects)],
    entries: entries
      .filter((e) => e.name && (e.name.startsWith("http://") || e.name.startsWith("https://")))
      .map((e) => ({
        name: e.name,
        initiatorType: e.initiatorType || "other",
        transferSize: e.transferSize || 0,
        encodedBodySize: e.encodedBodySize || 0,
        decodedBodySize: e.decodedBodySize || 0,
        duration: e.duration || 0,
        responseStatus: e.responseStatus || 0,
        workerStart: e.workerStart || 0,
        delaysPaint:
          e.renderBlockingStatus === "blocking" &&
          e.responseEnd <= firstPaint &&
          !bodyScripts.has(e.name),
      })),
  };
}

function shortPath(urlStr) {
  try {
    const u = new URL(urlStr);
    const p = `${u.pathname}${u.search}`;
    return p.length > 72 ? `${p.slice(0, 71)}…` : p || "/";
  } catch {
    return urlStr;
  }
}

// Origins with a preconnect hint from which the page loaded nothing. With a full buffer, the list
// of files is not complete, so the result would be a guess.
export function findUnusedPreconnects({ preconnects = [], entries = [], bufferSaturated }) {
  if (bufferSaturated) return [];
  const used = new Set(entries.map(({ name }) => (URL.canParse(name) ? new URL(name).origin : "")));
  return preconnects.filter((origin) => !used.has(origin));
}

export function createRequestsInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("req-refresh-btn");
  const hide1pToggle = document.getElementById("req-hide-1p");
  const filterBar = document.getElementById("req-filter-bar");
  const filterInput = document.getElementById("req-filter-input");
  const sortSelect = document.getElementById("req-sort-select");
  const statsRow = document.getElementById("req-stats");
  const noteEl = document.getElementById("req-note");
  const listEl = document.getElementById("req-list");
  const empty = createEmptyState("req", [statsRow, filterBar, noteEl, listEl]);

  const statDomains = document.getElementById("req-stat-domains");
  const statCount = document.getElementById("req-stat-count");
  const statBytes = document.getElementById("req-stat-bytes");
  const statCached = document.getElementById("req-stat-cached");

  let activeTab = null;
  let tabHost = "";
  let hideFirstParty = true;
  let loaded = false;
  let groups = [];
  let total3pDomains = 0;
  let bufferSaturated = false;
  let unusedPreconnects = [];

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeAudit", undefined, "Audit")
  );

  function emitSummary() {
    if (!loaded) return setSummary();
    setSummary(
      t("req3pCount", [String(total3pDomains)], `${total3pDomains} 3rd-party`),
      total3pDomains > 0 ? "info" : "ok"
    );
  }

  function buildGroupRow(g) {
    const badges = [
      makePartyBadge(g.isThirdParty),
      makeBadge(t("commonCountReq", [String(g.count)], `${g.count} req`), "muted"),
    ];
    if (g.bytes > 0) badges.push(makeBadge(formatBytes(g.bytes), "info"));
    if (g.delaysPaint) {
      badges.unshift(makeBadge(t("reqDelaysPaint", undefined, "Delays first paint"), "warn"));
    }
    if (g.failed > 0) {
      badges.unshift(
        makeBadge(t("plFailedCount", [String(g.failed)], `${g.failed} failed`), "err")
      );
    }

    const typeSummary = Array.from(g.types.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([type, c]) => `${type}:${c}`)
      .join(", ");
    const metaParts = [typeSummary];
    if (g.cached > 0) {
      metaParts.push(t("reqCachedCount", [String(g.cached)], `${g.cached} cached`));
    }
    if (g.worker > 0) {
      metaParts.push(t("reqWorkerCount", [String(g.worker)], `${g.worker} from service worker`));
    }
    if (g.avgDuration > 0) {
      metaParts.push(
        t("reqAvgDuration", [formatMs(g.avgDuration)], `avg ${formatMs(g.avgDuration)}`)
      );
    }
    let metaTitle = "";
    if (g.bytes === 0 && g.opaqueCount > 0) {
      metaParts.push(t("reqSizesHidden", undefined, "sizes hidden (cross-origin)"));
      metaTitle = hiddenSizeText();
    }

    const toFileRow = (r) => {
      const size = r.transferSize || r.encodedBodySize;
      const parts = [r.initiatorType];
      if (size > 0) parts.push(formatBytes(size));
      if (r.isCached) parts.push(t("commonCached", undefined, "cached"));
      if (r.isWorker) parts.push(t("commonServiceWorker", undefined, "service worker"));
      if (r.duration > 0) parts.push(formatMs(r.duration));
      const fileBadges = [];
      if (isFailedStatus(r.responseStatus)) fileBadges.push(makeFailedBadge(r.responseStatus));
      if (r.delaysPaint) {
        fileBadges.push(makeBadge(t("reqDelaysPaint", undefined, "Delays first paint"), "warn"));
      }
      return {
        name: shortPath(r.name),
        title: r.name,
        badges: fileBadges,
        meta: parts.join(" · "),
      };
    };
    const rank = (r) => Number(isFailedStatus(r.responseStatus)) * 2 + Number(r.delaysPaint);
    const items = g.items.toSorted((a, b) => rank(b) - rank(a));
    const files = makeFileList(items, 40, toFileRow, (extra) =>
      t("reqMoreRequests", [String(extra)], `… and ${extra} more request(s)`)
    );
    return makeDetailsRow({ name: g.hostname, badges, meta: metaParts.join(" · "), metaTitle }, [
      files,
    ]);
  }

  function render() {
    emitSummary();

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "reqOpenPage",
          undefined,
          "Open an http:// or https:// page to inspect loaded resource origins."
        )
      );
      return;
    }
    refreshBtn.disabled = false;

    if (!loaded) {
      empty.show(
        t("emptyReadyInspect", undefined, "Ready to inspect"),
        t("reqReadyDetail", undefined, "Click Refresh to analyze loaded requests on this page.")
      );
      return;
    }

    const query = filterInput.value.trim().toLowerCase();
    const sortBy = sortSelect.value || "bytes";

    const visible = groups
      .filter((g) => {
        if (hideFirstParty && !g.isThirdParty) return false;
        if (!query) return true;
        return g.searchText.includes(query);
      })
      .toSorted((a, b) => {
        if (sortBy === "count") return b.count - a.count || b.bytes - a.bytes;
        if (sortBy === "duration") return b.avgDuration - a.avgDuration || b.count - a.count;
        return b.bytes - a.bytes || b.count - a.count;
      });

    empty.hide();
    statsRow.hidden = false;
    filterBar.hidden = false;

    const totalReqs = visible.reduce((a, g) => a + g.count, 0);
    const totalBytes = visible.reduce((a, g) => a + g.bytes, 0);
    const totalCached = visible.reduce((a, g) => a + g.cached, 0);

    statDomains.textContent = String(visible.length);
    statCount.textContent = String(totalReqs);
    statBytes.textContent = formatBytes(totalBytes, "—");
    statCached.textContent = String(totalCached);

    const hidden1p = hideFirstParty ? groups.filter((g) => !g.isThirdParty).length : 0;
    const site = getSiteDomain(tabHost);
    noteEl.textContent =
      hidden1p > 0
        ? tCount(
            "reqSummary3p",
            hidden1p,
            `Showing third-party origins relative to ${site} (${hidden1p} first-party origin hidden).`,
            `Showing third-party origins relative to ${site} (${hidden1p} first-party origins hidden).`,
            [site, String(hidden1p)]
          )
        : t("reqSummaryAll", [site], `Showing all origins relative to ${site}.`);
    noteEl.hidden = false;

    listEl.replaceChildren(...visible.map(buildGroupRow));
    if (visible.length === 0) {
      listEl.append(
        makeNoMatches(
          groups.length === 0
            ? t("reqNoTimings", undefined, "No HTTP resource timings recorded.")
            : hideFirstParty && !query
              ? t("reqNo3p", undefined, "No third-party requests detected on this page.")
              : t("reqNoMatches", undefined, "No matching origins.")
        )
      );
    }
    for (const origin of unusedPreconnects.filter((url) => url.includes(query))) {
      listEl.append(
        makeStaticRow({
          name: new URL(origin).host,
          badges: makeBadge(t("reqUnusedPreconnect", undefined, "Unused preconnect"), "warn"),
          meta: t(
            "reqUnusedPreconnectNote",
            undefined,
            "The page opens a connection to this host early, but it loaded no file from there."
          ),
        })
      );
    }
    if (bufferSaturated) listEl.append(makeNote(resourceBufferText()));
    listEl.hidden = false;
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      loaded = false;
      render();
      return;
    }

    try {
      const payload = (await runInPage(activeTab, collectResourceEntries)) || {};
      const raw = payload.entries || [];
      bufferSaturated = Boolean(payload.bufferSaturated);
      unusedPreconnects = findUnusedPreconnects(payload);
      const byHost = new Map();

      for (const entry of raw) {
        let hostname = "";
        try {
          hostname = new URL(entry.name).hostname.toLowerCase();
        } catch {
          continue;
        }
        if (!hostname) continue;

        let g = byHost.get(hostname);
        if (!g) {
          g = {
            hostname,
            isThirdParty: isThirdPartyHost(hostname, tabHost),
            count: 0,
            bytes: 0,
            cached: 0,
            worker: 0,
            failed: 0,
            delaysPaint: false,
            opaqueCount: 0,
            durationSum: 0,
            avgDuration: 0,
            types: new Map(),
            items: [],
            searchText: hostname,
          };
          byHost.set(hostname, g);
        }

        const hasBodyWithoutTransfer =
          entry.transferSize === 0 && (entry.encodedBodySize > 0 || entry.decodedBodySize > 0);
        // Chrome does not tell if a service worker used its cache or the network
        const isWorker =
          entry.responseStatus !== 304 && entry.workerStart > 0 && hasBodyWithoutTransfer;
        const isCached = entry.responseStatus === 304 || (hasBodyWithoutTransfer && !isWorker);
        const size = entry.transferSize > 0 ? entry.transferSize : entry.encodedBodySize;

        g.count++;
        g.bytes += size;
        if (size === 0) g.opaqueCount++;
        if (isCached) g.cached++;
        if (isWorker) g.worker++;
        if (isFailedStatus(entry.responseStatus)) g.failed++;
        if (entry.delaysPaint) g.delaysPaint = true;
        g.durationSum += entry.duration;
        g.types.set(entry.initiatorType, (g.types.get(entry.initiatorType) || 0) + 1);
        g.items.push({ ...entry, isCached, isWorker });
        g.searchText += ` ${entry.name.toLowerCase()}`;
      }

      groups = Array.from(byHost.values()).map((g) => ({
        ...g,
        avgDuration: g.count > 0 ? g.durationSum / g.count : 0,
      }));
      total3pDomains = groups.filter((g) => g.isThirdParty).length;
      loaded = true;
      render();
    } catch (err) {
      console.error("Failed to collect resource timings:", err);
      loaded = false;
      empty.showError(t("reqInspectFailed", undefined, "Unable to inspect requests"), err);
      emitSummary();
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    tabHost = isHttpUrl(activeTab?.url) ? new URL(activeTab.url).hostname : "";
    try {
      const saved = await chrome.storage.local.get(HIDE_1P_STORAGE_KEY);
      hideFirstParty = HIDE_1P_STORAGE_KEY in saved ? Boolean(saved[HIDE_1P_STORAGE_KEY]) : true;
      hide1pToggle.checked = hideFirstParty;
    } catch {
      hideFirstParty = true;
    }
    loaded = false;
    render();
  }

  refreshBtn.addEventListener("click", () => refresh());
  hide1pToggle.addEventListener("change", async () => {
    hideFirstParty = hide1pToggle.checked;
    try {
      await chrome.storage.local.set({ [HIDE_1P_STORAGE_KEY]: hideFirstParty });
    } catch {
      // Ignore storage error
    }
    render();
  });
  filterInput.addEventListener("input", () => render());
  sortSelect.addEventListener("change", () => render());

  return { load, refresh };
}
