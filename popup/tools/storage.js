// Storage Inspector tool UI module
// Inspects cookies (1st-party, 3rd-party via page subresources/frames, and partitioned CHIPS),
// localStorage, sessionStorage, IndexedDB databases, Cache Storage, and service workers across all accessible frames.
import {
  cookieAppliesToHost,
  formatBytes,
  getSiteDomain,
  getTabCookieStoreId,
  hasOptionalPermission,
  isInjectableUrl as isHttpUrl,
  isThirdPartyHost,
  t,
  tCount,
} from "./shared.js";
import {
  copyWithFeedback,
  createEmptyState,
  createSummary,
  makeBadge,
  makeDetailsRow,
  makeEl,
  makeGrantCookiesButton,
  makeNoMatches,
  makePartyBadge,
  makePre,
  makeStaticRow,
  resourceBufferText,
} from "./ui.js";

const HIDE_3P_STORAGE_KEY = "storageInspectorHideThirdParty";
const MAX_VALUE_PREVIEW = 4000;
const MAX_CACHE_COUNT_PER_CACHE = 500;

function normalizeHost(raw) {
  return (raw || "").trim().toLowerCase().replace(/^\.+/, "").replace(/\.+$/, "");
}

function byteLength(str) {
  try {
    return new TextEncoder().encode(str || "").byteLength;
  } catch {
    return (str || "").length;
  }
}

function formatExpiry(cookie) {
  if (cookie.session || !Number.isFinite(cookie.expirationDate)) {
    return t("storageExpirySession", undefined, "Session");
  }
  const d = new Date(cookie.expirationDate * 1000);
  if (Number.isNaN(d.getTime())) return t("commonUnknown", undefined, "Unknown");
  const now = Date.now();
  const diffMs = d.getTime() - now;
  if (diffMs <= 0) return t("commonExpired", undefined, "Expired");
  const diffDays = diffMs / (1000 * 60 * 60 * 24);
  if (diffDays < 1) {
    const hrs = Math.max(1, Math.round(diffMs / (1000 * 60 * 60)));
    return `${hrs}h`;
  }
  if (diffDays < 60) {
    return `${Math.round(diffDays)}d`;
  }
  return d.toISOString().slice(0, 10);
}

function formatSameSite(sameSite) {
  switch (sameSite) {
    case "strict":
      return "Strict";
    case "lax":
      return "Lax";
    case "no_restriction":
      return "None";
    default:
      return "";
  }
}

// Guesses from the name and the format if an entry of the web storage is a login token
export function isLikelyLoginToken(key, value) {
  const text = String(value || "");
  // JSON Web Token: header and payload both start with {"
  if (/(?:^|[^\w-])eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]*/.test(text)) return true;
  if (/"(?:access|refresh|id)_?token"\s*:\s*"[^"]{20,}"/i.test(text)) return true;
  const name = String(key || "").replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  const isTokenName =
    /(?:^|[_.:-])(?:auth|token|jwt|bearer|credentials?)(?:$|[_.:-])/i.test(name) &&
    !/csrf|xsrf|push|fcm|device/i.test(name);
  const isRandom =
    /^"?(?:bearer )?[\w.~+/=|-]{20,}"?$/i.test(text) && /\d/.test(text) && /[a-z]/i.test(text);
  return isTokenName && isRandom;
}

// Executed inside each frame of the inspected tab
async function collectFrameStorage(maxPreview, maxCacheCount) {
  // about:blank and srcdoc frames share the storage of the page that created them. window.origin
  // gives its origin, but the location does not.
  const { origin } = window;
  const host = origin === "null" ? window.location.hostname : new URL(origin).hostname;
  const isTop = window === window.top;
  const result = {
    origin,
    host,
    isTop,
    local: [],
    session: [],
    indexedDb: [],
    caches: [],
    workers: [],
    resourceOrigins: [],
    resourceBufferSaturated: false,
    errors: [],
  };

  // Subresource & iframe origins for third-party cookie discovery
  try {
    const origins = new Set([window.location.origin].filter((o) => o.startsWith("http")));
    const entries = performance.getEntriesByType("resource") || [];
    result.resourceBufferSaturated = entries.length >= 250;
    for (const entry of entries) {
      if (
        !entry.name ||
        (!entry.name.startsWith("http://") && !entry.name.startsWith("https://"))
      ) {
        continue;
      }
      try {
        origins.add(new URL(entry.name).origin);
      } catch {
        // Ignore malformed URLs
      }
    }
    for (const frame of document.querySelectorAll("iframe[src]")) {
      const rawSrc = frame.getAttribute("src") || "";
      if (!rawSrc.startsWith("http://") && !rawSrc.startsWith("https://")) continue;
      try {
        origins.add(new URL(rawSrc).origin);
      } catch {
        // Ignore malformed URLs
      }
    }
    result.resourceOrigins = Array.from(origins);
  } catch {
    // Ignore performance/DOM access issues
  }

  // localStorage
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key == null) continue;
      const value = window.localStorage.getItem(key) ?? "";
      result.local.push({
        key,
        value: value.length > maxPreview ? value.slice(0, maxPreview) : value,
        truncated: value.length > maxPreview,
        bytes: key.length + value.length,
      });
    }
  } catch (err) {
    result.errors.push(`localStorage: ${err?.message || "blocked"}`);
  }

  // sessionStorage
  try {
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key == null) continue;
      const value = window.sessionStorage.getItem(key) ?? "";
      result.session.push({
        key,
        value: value.length > maxPreview ? value.slice(0, maxPreview) : value,
        truncated: value.length > maxPreview,
        bytes: key.length + value.length,
      });
    }
  } catch (err) {
    result.errors.push(`sessionStorage: ${err?.message || "blocked"}`);
  }

  // IndexedDB databases
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
      const dbs = await indexedDB.databases();
      for (const db of dbs || []) {
        if (!db?.name) continue;
        result.indexedDb.push({
          name: db.name,
          version: db.version ?? null,
        });
      }
    }
  } catch (err) {
    // indexedDB.databases() may be restricted in sandboxed frames
    result.errors.push(`IndexedDB: ${err?.message || "blocked"}`);
  }

  // Storage that the browser counts for the origin. Only secure origins can read it.
  try {
    if (navigator.storage?.estimate) {
      const { usage = 0, usageDetails = {} } = await navigator.storage.estimate();
      result.usage = { total: usage, details: { ...usageDetails } };
    }
  } catch {
    // Not available for opaque origins
  }

  // Cache Storage
  try {
    if (typeof caches !== "undefined" && typeof caches.keys === "function") {
      const names = await caches.keys();
      for (const name of names || []) {
        let count = null;
        try {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          count = keys.length > maxCacheCount ? `${maxCacheCount}+` : keys.length;
        } catch {
          count = null;
        }
        result.caches.push({ name, count });
      }
    }
  } catch (err) {
    // Cache Storage may be restricted in sandboxed frames. On insecure origins it does not exist.
    result.errors.push(`Cache Storage: ${err?.message || "blocked"}`);
  }

  // Service workers. Insecure origins do not have them, and sandboxed frames refuse the access.
  try {
    if ("serviceWorker" in navigator) {
      const { serviceWorker } = navigator;
      const own = serviceWorker.controller ? await serviceWorker.getRegistration() : null;
      for (const registration of await serviceWorker.getRegistrations()) {
        const { active, waiting, installing, scope } = registration;
        const worker = active ?? waiting ?? installing;
        if (!worker) continue;
        result.workers.push({
          url: worker.scriptURL,
          state: worker.state,
          scope,
          isController: scope === own?.scope,
          hasUpdate: Boolean(active && waiting),
        });
      }
    }
  } catch (err) {
    result.errors.push(`Service worker: ${err?.message || "blocked"}`);
  }

  return result;
}

function cookieDedupKey(cookie) {
  const part = cookie.partitionKey?.topLevelSite || "";
  return `${cookie.storeId || ""}|${cookie.domain}|${cookie.path}|${cookie.name}|${part}`;
}

export function createStorageInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("storage-refresh-btn");
  const hide3pToggle = document.getElementById("storage-hide-3p");
  const filterBar = document.getElementById("storage-filter-bar");
  const filterInput = document.getElementById("storage-filter-input");
  const statsRow = document.getElementById("storage-stats");
  const noteEl = document.getElementById("storage-note");
  const usageEl = document.getElementById("storage-usage");
  const tokensEl = document.getElementById("storage-tokens");

  const statCookies = document.getElementById("storage-stat-cookies");
  const statLocal = document.getElementById("storage-stat-local");
  const statSession = document.getElementById("storage-stat-session");
  const statOther = document.getElementById("storage-stat-other");

  const cookiesSection = document.getElementById("storage-cookies-section");
  const cookiesCount = document.getElementById("storage-cookies-count");
  const cookiesList = document.getElementById("storage-cookies-list");

  const localSection = document.getElementById("storage-local-section");
  const localCount = document.getElementById("storage-local-count");
  const localList = document.getElementById("storage-local-list");

  const sessionSection = document.getElementById("storage-session-section");
  const sessionCount = document.getElementById("storage-session-count");
  const sessionList = document.getElementById("storage-session-list");

  const otherSection = document.getElementById("storage-other-section");
  const otherCount = document.getElementById("storage-other-count");
  const otherList = document.getElementById("storage-other-list");

  const empty = createEmptyState("storage", [
    statsRow,
    filterBar,
    noteEl,
    usageEl,
    tokensEl,
    cookiesSection,
    localSection,
    sessionSection,
    otherSection,
  ]);

  let activeTab = null;
  let tabHost = "";
  let hideThirdParty = false;
  let loaded = false;
  let loading = false;
  let hasCookiesPerm = false;
  let refreshSeq = 0;

  let data = {
    cookies: [],
    local: [],
    session: [],
    other: [],
    thirdPartyTotal: 0,
    usage: null,
    localBytes: 0,
    unreadable: {},
  };

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeInspect", undefined, "Inspect")
  );

  function emitSummary() {
    if (!loaded) return setSummary();
    const total = data.cookies.length + data.local.length + data.session.length + data.other.length;
    if (total === 0 && Object.values(data.unreadable).some(Boolean)) {
      setSummary(t("badgeNA", undefined, "N/A"), "muted");
    } else {
      setSummary(
        tCount("commonCountItems", total, `${total} item`, `${total} items`),
        total > 0 ? "info" : "muted"
      );
    }
  }

  function filterItems(items, query) {
    return items.filter((item) => {
      if (hideThirdParty && item.isThirdParty) return false;
      if (!query) return true;
      return item.searchText.includes(query);
    });
  }

  function createCopyButton(value, truncated = false) {
    const label = truncated
      ? t("commonCopyPreview", undefined, "Copy preview")
      : t("commonCopy", undefined, "Copy");
    const btn = makeEl("button", "storage-copy-btn", label);
    btn.type = "button";
    btn.addEventListener("click", () => copyWithFeedback(btn, value));
    return btn;
  }

  function renderSection(
    sectionEl,
    listEl,
    countEl,
    allItems,
    query,
    emptyLabel,
    buildRow,
    unreadable = false
  ) {
    const visible = filterItems(allItems, query);
    const hiddenByParty = hideThirdParty ? allItems.filter((i) => i.isThirdParty).length : 0;

    if (query) {
      countEl.textContent = `${visible.length}/${allItems.length - hiddenByParty}`;
    } else if (hiddenByParty > 0) {
      countEl.textContent = t(
        "storageVisibleHidden",
        [String(visible.length), String(hiddenByParty)],
        `${visible.length} (${hiddenByParty} hidden)`
      );
    } else {
      countEl.textContent = String(visible.length);
    }

    listEl.replaceChildren();
    sectionEl.hidden = false;

    if (visible.length === 0) {
      let text = t("storageNoMatches", undefined, "No matching entries.");
      if (allItems.length === 0) {
        // "No entries" would be a guess if the browser did not let the tool read this storage
        if (unreadable) countEl.textContent = "?";
        text = unreadable
          ? t("storageReadFailed", undefined, "Could not read storage for this tab.")
          : emptyLabel;
      } else if (hiddenByParty === allItems.length && !query) {
        text = t(
          "storageOnly3pHidden",
          undefined,
          "Only third-party entries found (currently hidden)."
        );
      }
      listEl.append(makeNoMatches(text));
      return 0;
    }

    listEl.append(...visible.map(buildRow));
    return visible.length;
  }

  function buildKeyValueRow({ name, value, truncated, isThirdParty, badges, metaText }) {
    const label = truncated
      ? t("storageValueTruncated", undefined, "Value (truncated preview)")
      : t("storageValue", undefined, "Value");
    const header = makeEl("div", "storage-value-header");
    header.append(makeEl("span", "", label), createCopyButton(value, truncated));
    const text = value === "" ? t("commonEmptyString", undefined, "(empty string)") : value;

    const allBadges = [
      makePartyBadge(isThirdParty),
      ...badges.map((b) => makeBadge(b.text, b.variant)),
    ];
    return makeDetailsRow({ name, badges: allBadges, meta: metaText }, [header, makePre(text)]);
  }

  function renderUsage() {
    const parts = [];
    if (data.usage?.total > 0) {
      const names = {
        indexedDB: "IndexedDB",
        caches: "Cache Storage",
        serviceWorkerRegistrations: "Service Worker",
      };
      const details = Object.entries(names)
        .filter(([key]) => data.usage.details[key] > 0)
        .map(([key, name]) => `${name} ${formatBytes(data.usage.details[key])}`);
      const total = formatBytes(data.usage.total);
      const text = details.length > 0 ? `${total} (${details.join(", ")})` : total;
      parts.push(
        t("storageUsage", [text], `Storage that the browser counts for this site: ${text}.`)
      );
      // Chrome hides the real size of such files from the site
      if (data.usage.details.caches > 0) {
        parts.push(
          t(
            "storageUsagePadding",
            undefined,
            "Files of other origins in a cache count with extra size."
          )
        );
      }
    }
    if (data.localBytes > 0) {
      const size = formatBytes(data.localBytes);
      parts.push(t("storageLocalUsage", [size], `localStorage: ${size} of about 5 MB.`));
    }
    usageEl.textContent = parts.join(" ");
    usageEl.hidden = parts.length === 0;
  }

  function buildOtherRow({ name, kind, isThirdParty, metaText }) {
    return makeStaticRow({
      name,
      badges: [makePartyBadge(isThirdParty), makeBadge(kind, "info")],
      meta: metaText,
    });
  }

  function render() {
    emitSummary();

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.show(
        t("storageUnavailableTitle", undefined, "Storage unavailable on this page"),
        t(
          "storageUnavailableDetail",
          undefined,
          "Browser internal, local file, and extension pages do not expose web storage or HTTP cookies."
        )
      );
      return;
    }

    refreshBtn.disabled = loading;

    if (!loaded) {
      if (loading) {
        empty.show(
          t("storageLoadingTitle", undefined, "Inspecting storage…"),
          t(
            "storageLoadingDetail",
            undefined,
            "Reading cookies, web storage, IndexedDB, caches, and service workers."
          )
        );
      } else {
        empty.show(
          t("emptyReadyInspect", undefined, "Ready to inspect"),
          t(
            "storageReadyDetail",
            undefined,
            "Click Refresh to inspect storage on the current page."
          )
        );
      }
      return;
    }

    empty.hide();
    statsRow.hidden = false;
    filterBar.hidden = false;

    const query = filterInput.value.trim().toLowerCase();

    let cVis = 0;
    if (!hasCookiesPerm) {
      cookiesSection.hidden = false;
      cookiesCount.textContent = t("storageLocked", undefined, "Locked");
      cookiesList.replaceChildren();
      const banner = makeEl("div", "perm-banner");
      banner.append(
        makeEl(
          "span",
          "",
          t(
            "storageGrantCookiesMsg",
            undefined,
            "Grant optional cookies permission to inspect cookies for this site."
          )
        ),
        makeGrantCookiesButton(t("storageGrantAccess", undefined, "Grant access"), refresh)
      );
      cookiesList.append(banner);
    } else {
      cVis = renderSection(
        cookiesSection,
        cookiesList,
        cookiesCount,
        data.cookies,
        query,
        t("storageNoCookies", undefined, "No cookies found for this page or its subresources."),
        buildKeyValueRow,
        data.unreadable.cookies
      );
    }
    const lVis = renderSection(
      localSection,
      localList,
      localCount,
      data.local,
      query,
      t("storageNoLocal", undefined, "No localStorage entries found."),
      buildKeyValueRow,
      data.unreadable.local
    );
    const sVis = renderSection(
      sessionSection,
      sessionList,
      sessionCount,
      data.session,
      query,
      t("storageNoSession", undefined, "No sessionStorage entries found."),
      buildKeyValueRow,
      data.unreadable.session
    );
    const oVis = renderSection(
      otherSection,
      otherList,
      otherCount,
      data.other,
      query,
      t(
        "storageNoOther",
        undefined,
        "No IndexedDB databases, Cache Storage entries, or service workers found."
      ),
      buildOtherRow,
      data.unreadable.other
    );

    const statText = (visible, items, unreadable) =>
      unreadable && items.length === 0 ? "?" : String(visible);
    statCookies.textContent = statText(cVis, data.cookies, data.unreadable.cookies);
    statLocal.textContent = statText(lVis, data.local, data.unreadable.local);
    statSession.textContent = statText(sVis, data.session, data.unreadable.session);
    statOther.textContent = statText(oVis, data.other, data.unreadable.other);

    const site = getSiteDomain(tabHost);
    let noteText = "";
    if (data.thirdPartyTotal > 0) {
      const one = data.thirdPartyTotal === 1;
      noteText = hideThirdParty
        ? t(
            one ? "storageHiding3pOne" : "storageHiding3pMany",
            [String(data.thirdPartyTotal), site],
            `Hiding ${data.thirdPartyTotal} third-party ${one ? "entry" : "entries"} relative to ${site}.`
          )
        : t(
            one ? "storageDetected3pOne" : "storageDetected3pMany",
            [String(data.thirdPartyTotal), site],
            `${data.thirdPartyTotal} third-party ${one ? "entry" : "entries"} detected relative to ${site}.`
          );
    } else {
      noteText = t(
        "storageNo3pDetected",
        [site],
        `No third-party entries detected relative to ${site}.`
      );
    }
    if (data.resourceBufferSaturated) {
      noteText = `${noteText} ${resourceBufferText()}`;
    }
    noteEl.textContent = noteText;
    noteEl.hidden = false;
    renderUsage();

    const tokens = [...data.local, ...data.session].filter((item) => item.isToken).length;
    tokensEl.hidden = tokens === 0;
    tokensEl.textContent = t(
      "storageTokensNote",
      [String(tokens)],
      `Possible login tokens in the web storage: ${tokens}. Every script of the page can read them. A cookie with HttpOnly is safer.`
    );
  }

  async function collectCookiesForTab(tabUrl, candidateOrigins) {
    const cookieMap = new Map();
    const storeId = await getTabCookieStoreId(activeTab);

    const addCookies = (list) => {
      for (const c of list || []) {
        const key = cookieDedupKey(c);
        if (!cookieMap.has(key)) {
          cookieMap.set(key, c);
        }
      }
    };

    // 1. Cookies matching the top-level tab URL + all path-scoped cookies on the tab host
    try {
      const topCookies = await chrome.cookies.getAll({ url: tabUrl, storeId });
      addCookies(topCookies);
    } catch (err) {
      console.debug("Failed to read top-level cookies:", err);
    }
    try {
      const tabHostLower = new URL(tabUrl).hostname.toLowerCase();
      const siteDomain = getSiteDomain(tabHostLower) || tabHostLower;
      const siteCookies = await chrome.cookies.getAll({ domain: siteDomain, storeId });
      addCookies(siteCookies.filter((c) => cookieAppliesToHost(c, tabHostLower)));
      if (siteDomain !== tabHostLower) {
        const hostCookies = await chrome.cookies.getAll({ domain: tabHostLower, storeId });
        addCookies(hostCookies.filter((c) => cookieAppliesToHost(c, tabHostLower)));
      }
    } catch {
      // Ignore domain cookie lookup issues
    }

    // 2. Partitioned (CHIPS) cookies tied to this top-level site
    try {
      const tabUrlObj = new URL(tabUrl);
      const topLevelSite = `${tabUrlObj.protocol}//${getSiteDomain(tabUrlObj.hostname)}`;
      const partitioned = await chrome.cookies.getAll({
        partitionKey: { topLevelSite },
        storeId,
      });
      addCookies(partitioned);
    } catch {
      // Partitioned cookie query may not be supported or may reject unusual origins
    }

    // 3. Cookies for subresource & iframe origins observed on the page
    const uniqueOrigins = Array.from(candidateOrigins);
    await Promise.all(
      uniqueOrigins.map(async (origin) => {
        try {
          const list = await chrome.cookies.getAll({ url: `${origin}/`, storeId });
          addCookies(list);
        } catch {
          // Ignore individual origin errors
        }
      })
    );

    const parsed = Array.from(cookieMap.values()).map((c) => {
      const domain = normalizeHost(c.domain);
      const isThirdParty = isThirdPartyHost(domain, tabHost);
      const badges = [];
      if (c.httpOnly) badges.push({ text: "HttpOnly", variant: "muted" });
      if (c.secure) badges.push({ text: "Secure", variant: "muted" });
      const sameSite = formatSameSite(c.sameSite);
      if (sameSite) badges.push({ text: `SameSite=${sameSite}`, variant: "muted" });
      if (c.partitionKey?.topLevelSite) {
        badges.push({ text: "Partitioned", variant: "info" });
      }

      const metaParts = [
        c.domain,
        t("storagePath", [c.path || "/"], `path: ${c.path || "/"}`),
        t("storageExpires", [formatExpiry(c)], `expires: ${formatExpiry(c)}`),
        formatBytes(byteLength(c.name) + byteLength(c.value)),
      ].filter(Boolean);

      return {
        name: c.name,
        value: c.value ?? "",
        truncated: false,
        domain,
        isThirdParty,
        badges,
        metaText: metaParts.join(" · "),
        searchText: `${c.name} ${c.value ?? ""} ${c.domain} ${c.path || ""}`.toLowerCase(),
      };
    });

    parsed.sort((a, b) => {
      if (a.isThirdParty !== b.isThirdParty) return a.isThirdParty ? 1 : -1;
      const dCmp = a.domain.localeCompare(b.domain);
      return dCmp !== 0 ? dCmp : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });

    return parsed;
  }

  // The top document of a viewport preview is an extension page, which rejects allFrames.
  async function getStorageTarget() {
    if (!(activeTab.frameId > 0)) return { tabId: activeTab.id, allFrames: true };
    const frames = (await chrome.webNavigation.getAllFrames({ tabId: activeTab.id })) || [];
    const frameIds = frames.filter((f) => f.frameId > 0 && isHttpUrl(f.url)).map((f) => f.frameId);
    return { tabId: activeTab.id, frameIds: frameIds.length > 0 ? frameIds : [activeTab.frameId] };
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      loaded = false;
      render();
      return;
    }

    const seq = ++refreshSeq;
    loading = true;
    render();

    try {
      let frameResults = [];
      try {
        const injection = {
          func: collectFrameStorage,
          args: [MAX_VALUE_PREVIEW, MAX_CACHE_COUNT_PER_CACHE],
        };
        try {
          frameResults = await chrome.scripting.executeScript({
            ...injection,
            target: await getStorageTarget(),
          });
        } catch (err) {
          // One frame without access rejects the full list. Read the previewed page alone then.
          if (!(activeTab.frameId > 0)) throw err;
          frameResults = await chrome.scripting.executeScript({
            ...injection,
            target: { tabId: activeTab.id, frameIds: [activeTab.frameId] },
          });
        }
      } catch (err) {
        console.debug("Frame storage scripting failed, continuing with cookies:", err);
      }
      if (seq !== refreshSeq) return;

      const subOrigins = new Set();
      const localItems = [];
      const sessionItems = [];
      const otherItems = [];
      const seenFrameOrigins = new Set();

      const unreadable = {};
      if (!(frameResults || []).some((injection) => injection?.result)) {
        unreadable.local = true;
        unreadable.session = true;
        unreadable.other = true;
      }

      let usage = null;
      let localBytes = 0;
      let resourceBufferSaturated = false;
      const mainFrameId = activeTab.frameId || 0;
      // The page comes first, so that shared storage is listed as its own and not as "iframe"
      const isMain = (injection) => Number(injection?.frameId === mainFrameId);
      for (const injection of [...(frameResults || [])].sort((a, b) => isMain(b) - isMain(a))) {
        const frame = injection?.result;
        if (!frame) continue;
        if (activeTab.frameId > 0) frame.isTop = injection.frameId === activeTab.frameId;
        if (frame.resourceBufferSaturated) resourceBufferSaturated = true;
        if (frame.isTop) {
          const failed = (name) => frame.errors.some((e) => e.startsWith(`${name}:`));
          usage = frame.usage ?? null;
          localBytes = frame.local.reduce((sum, item) => sum + item.bytes, 0);
          unreadable.local = failed("localStorage");
          unreadable.session = failed("sessionStorage");
          unreadable.other =
            failed("IndexedDB") || failed("Cache Storage") || failed("Service worker");
        }

        for (const origin of frame.resourceOrigins || []) {
          subOrigins.add(origin);
        }
        if (isHttpUrl(frame.origin)) {
          subOrigins.add(frame.origin);
        }

        const isThirdParty = !frame.isTop && isThirdPartyHost(frame.host, tabHost);
        const frameLabel = frame.isTop ? t("storageTopFrame", undefined, "top frame") : "iframe";

        // Avoid duplicating web storage if multiple iframes share the same origin
        if (seenFrameOrigins.has(frame.origin)) continue;
        seenFrameOrigins.add(frame.origin);

        const toWebStorageItem = (item) => {
          const isToken = isLikelyLoginToken(item.key, item.value);
          const badges = frame.isTop ? [] : [{ text: "iframe", variant: "muted" }];
          if (isToken) {
            badges.push({ text: t("storageToken", undefined, "Login token?"), variant: "warn" });
          }
          return {
            name: item.key,
            value: item.value,
            truncated: item.truncated,
            isThirdParty,
            isToken,
            badges,
            metaText: `${frame.origin} · ${frameLabel} · ${formatBytes(item.bytes)}`,
            searchText: `${item.key} ${item.value} ${frame.origin}`.toLowerCase(),
          };
        };
        localItems.push(...(frame.local || []).map(toWebStorageItem));
        sessionItems.push(...(frame.session || []).map(toWebStorageItem));

        for (const db of frame.indexedDb || []) {
          otherItems.push({
            name: db.name,
            kind: "IndexedDB",
            isThirdParty,
            metaText: `${frame.origin} · ${frameLabel}${db.version != null ? ` · v${db.version}` : ""}`,
            searchText: `${db.name} indexeddb ${frame.origin}`.toLowerCase(),
          });
        }

        for (const cache of frame.caches || []) {
          otherItems.push({
            name: cache.name,
            kind: "Cache",
            isThirdParty,
            metaText: `${frame.origin} · ${frameLabel}${
              cache.count != null
                ? ` · ${tCount("storageEntriesCount", cache.count, `${cache.count} entry`, `${cache.count} entries`)}`
                : ""
            }`,
            searchText: `${cache.name} cache ${frame.origin}`.toLowerCase(),
          });
        }

        for (const worker of frame.workers || []) {
          const script = new URL(worker.url);
          const scope = new URL(worker.scope).pathname;
          otherItems.push({
            name: `${script.pathname}${script.search}`,
            kind: "Service Worker",
            isThirdParty,
            metaText: [
              frame.origin,
              frameLabel,
              t("storageWorkerScope", [scope], `scope: ${scope}`),
              worker.state,
              worker.isController &&
                t("storageWorkerController", undefined, "controls the open page"),
              worker.hasUpdate && t("storageWorkerUpdate", undefined, "an update is waiting"),
            ]
              .filter(Boolean)
              .join(" · "),
            searchText: `${worker.url} service worker`.toLowerCase(),
          });
        }
      }

      const sortByPartyAndName = (a, b) => {
        if (a.isThirdParty !== b.isThirdParty) return a.isThirdParty ? 1 : -1;
        return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      };

      localItems.sort(sortByPartyAndName);
      sessionItems.sort(sortByPartyAndName);
      otherItems.sort(sortByPartyAndName);

      hasCookiesPerm = await hasOptionalPermission("cookies");
      if (seq !== refreshSeq) return;
      let cookies = [];
      if (hasCookiesPerm) {
        try {
          cookies = await collectCookiesForTab(activeTab.url, subOrigins);
        } catch (err) {
          console.debug("Failed to read the cookies of the tab:", err);
          unreadable.cookies = true;
        }
      }
      if (seq !== refreshSeq) return;

      const thirdPartyTotal =
        cookies.filter((i) => i.isThirdParty).length +
        localItems.filter((i) => i.isThirdParty).length +
        sessionItems.filter((i) => i.isThirdParty).length +
        otherItems.filter((i) => i.isThirdParty).length;

      data = {
        cookies,
        local: localItems,
        session: sessionItems,
        other: otherItems,
        thirdPartyTotal,
        resourceBufferSaturated,
        usage,
        localBytes,
        unreadable,
      };
      loaded = true;
    } catch (err) {
      if (seq !== refreshSeq) return;
      console.error("Failed to inspect storage:", err);
      loaded = false;
      empty.showError(t("storageInspectFailed", undefined, "Unable to inspect storage"), err);
      emitSummary();
      return;
    } finally {
      if (seq === refreshSeq) {
        loading = false;
        refreshBtn.disabled = false;
      }
    }

    render();
  }

  async function load(tab) {
    activeTab = tab ?? null;
    tabHost = isHttpUrl(activeTab?.url) ? new URL(activeTab.url).hostname : "";

    try {
      const saved = await chrome.storage.local.get(HIDE_3P_STORAGE_KEY);
      hideThirdParty = Boolean(saved[HIDE_3P_STORAGE_KEY]);
      hide3pToggle.checked = hideThirdParty;
    } catch {
      hideThirdParty = false;
    }

    loaded = false;
    render();
  }

  refreshBtn.addEventListener("click", () => refresh());

  hide3pToggle.addEventListener("change", async () => {
    hideThirdParty = hide3pToggle.checked;
    try {
      await chrome.storage.local.set({ [HIDE_3P_STORAGE_KEY]: hideThirdParty });
    } catch (err) {
      console.error("Failed to save hide third-party preference:", err);
    }
    render();
  });

  filterInput.addEventListener("input", () => render());

  return { load, refresh };
}
