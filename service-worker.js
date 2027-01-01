import {
  isAllowedImageFetchTarget,
  isInjectableUrl,
  normalizeHeaders,
  OVERLAYS,
  overlayOptionsKey,
  parseStrictContentLength,
  requestKey,
  resolveViewport,
  responseKey,
  sanitizeUrlCredentials,
  toolStateKey,
  VIEWPORT_CUSTOM_ID,
} from "./popup/tools/shared.js";

const FILTER = {
  urls: ["http://*/*", "https://*/*"],
  types: ["main_frame"],
};

const MAX_FALLBACK_FETCH_BYTES = 10 * 1024 * 1024; // 10 MB safety cap
const IMAGE_FETCH_TIMEOUT_MS = 8000;
const MAX_CONCURRENT_IMAGE_FETCHES = 6;
const MAX_SESSION_RULE_ID = 5000;
const JS_BLOCKED_PATTERNS_KEY = "jsBlockedPatterns";

let activeImageFetches = 0;

function isValidTabId(tabId) {
  return Number.isInteger(tabId) && tabId > 0;
}

const OVERLAY_TOOLS = Object.keys(OVERLAYS);
const OVERLAYS_WITH_OPTIONS = OVERLAY_TOOLS.filter((tool) => OVERLAYS[tool].options);

// The options that an overlay reports when the user changes them in the page
const OPTION_MESSAGES = {
  HTML_OPTS_CHANGED: {
    tool: "html",
    sanitize: (message) => ({
      parentLevels: clampInt(message.parentLevels, 0, 5, 1),
      collapseSiblings: Boolean(message.collapseSiblings),
    }),
  },
  MAG_OPTS_CHANGED: {
    tool: "magnifier",
    topFrameOnly: true,
    sanitize: (message) => ({
      zoom: clampInt(message.zoom, 2, 8, 4),
      showGrid: Boolean(message.showGrid),
      showCrosshair: message.showCrosshair !== false,
    }),
  },
  GRID_OPTS_CHANGED: {
    tool: "grid",
    sanitize: (message) => ({
      columns: clampInt(message.columns, 1, 48, 12),
      gutterPx: clampInt(message.gutterPx, 0, 200, 16),
      maxWidthPx: clampInt(message.maxWidthPx, 0, 5000, 1200),
      showCenter: Boolean(message.showCenter),
    }),
  },
};

const BADGE_KEY_RE = new RegExp(
  `^(?:${OVERLAY_TOOLS.join("|")}|netCacheOff|netCssOff|netImgOff|vp):(\\d+)$`
);

const TAB_KEY_PREFIXES = [
  ...OVERLAY_TOOLS,
  ...OVERLAYS_WITH_OPTIONS.map((tool) => OVERLAYS[tool].options),
].join("|");
const TAB_KEY_RE = new RegExp(
  `^(?:req|res|netCacheOff|netCssOff|netImgOff|vp|${TAB_KEY_PREFIXES}):(\\d+)$`
);

function vpStateKey(tabId) {
  return `vp:${tabId}`;
}

function netCacheOffKey(tabId) {
  return `netCacheOff:${tabId}`;
}

function netCssOffKey(tabId) {
  return `netCssOff:${tabId}`;
}

function netImgOffKey(tabId) {
  return `netImgOff:${tabId}`;
}

const ALL_RESOURCE_TYPES = [
  "main_frame",
  "sub_frame",
  "stylesheet",
  "script",
  "image",
  "font",
  "object",
  "xmlhttprequest",
  "ping",
  "csp_report",
  "media",
  "websocket",
  "webtransport",
  "webbundle",
  "other",
];

function getOriginPattern(url) {
  if (!isInjectableUrl(url)) return null;
  try {
    const parsed = new URL(url);
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

async function hasPermission(permission) {
  try {
    return await chrome.permissions.contains({ permissions: [permission] });
  } catch {
    return false;
  }
}

let dnrQueue = Promise.resolve();
function enqueueDnrUpdate(fn) {
  const next = dnrQueue.then(fn, fn);
  dnrQueue = next.catch(() => {});
  return next;
}

const headerQueues = new Map();
function enqueueTabHeaderOp(tabId, fn) {
  const prev = headerQueues.get(tabId) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.finally(() => {
    if (headerQueues.get(tabId) === cleanup) {
      headerQueues.delete(tabId);
    }
  });
  headerQueues.set(tabId, cleanup);
  return next;
}

function createRuleIdAllocator(existingRules) {
  const used = new Set(existingRules.map((r) => r.id));
  return () => {
    for (let id = 1; id <= MAX_SESSION_RULE_ID; id++) {
      if (used.has(id)) continue;
      used.add(id);
      return id;
    }
    throw new Error("Session rule limit reached");
  };
}

// Removes the matching session rules and adds the ones from buildRules(nextId) in one update.
function replaceSessionRules(shouldRemove, buildRules) {
  return enqueueDnrUpdate(async () => {
    const existing = await chrome.declarativeNetRequest.getSessionRules();
    const removeRuleIds = existing.filter(shouldRemove).map((r) => r.id);
    const kept = existing.filter((r) => !removeRuleIds.includes(r.id));
    const addRules = buildRules(createRuleIdAllocator(kept));
    if (removeRuleIds.length === 0 && addRules.length === 0) return;
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
  });
}

function isPreviewPageUrl(url) {
  return typeof url === "string" && url.startsWith(chrome.runtime.getURL("preview/preview.html"));
}

function updateTabSessionRule(tabId, actionType, buildRuleOrNull, extraMatch = null) {
  return replaceSessionRules(
    (r) =>
      r.action?.type === actionType &&
      Array.isArray(r.condition?.tabIds) &&
      r.condition.tabIds.includes(tabId) &&
      (!extraMatch || extraMatch(r)),
    (nextId) => (buildRuleOrNull ? [buildRuleOrNull(nextId())] : [])
  );
}

async function applyCacheBypassRule(tabId, disabled) {
  await updateTabSessionRule(
    tabId,
    "modifyHeaders",
    disabled
      ? (id) => ({
          id,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              {
                header: "cache-control",
                operation: "set",
                value: "no-cache, no-store, must-revalidate",
              },
              { header: "pragma", operation: "set", value: "no-cache" },
              { header: "if-none-match", operation: "remove" },
              { header: "if-modified-since", operation: "remove" },
            ],
            responseHeaders: [
              {
                header: "cache-control",
                operation: "set",
                value: "no-store, no-cache, must-revalidate",
              },
              { header: "pragma", operation: "set", value: "no-cache" },
              { header: "etag", operation: "remove" },
              { header: "last-modified", operation: "remove" },
              { header: "expires", operation: "remove" },
            ],
          },
          condition: {
            tabIds: [tabId],
            resourceTypes: ALL_RESOURCE_TYPES,
          },
        })
      : null,
    (r) => r.priority === 1
  );
  await chrome.storage.session.set({ [netCacheOffKey(tabId)]: Boolean(disabled) });
}

const EMBED_RULE_PRIORITY = 2;

// Rules that let a page load in the preview frame. The CSP is removed only if it restricts
// framing, so that other pages keep the script restrictions of the live site.
function buildEmbedRules(nextId, condition) {
  const removeHeaders = (...headers) => ({
    type: "modifyHeaders",
    responseHeaders: headers.map((header) => ({ header, operation: "remove" })),
  });
  return [
    {
      id: nextId(),
      priority: EMBED_RULE_PRIORITY,
      action: removeHeaders("x-frame-options"),
      condition,
    },
    {
      id: nextId(),
      priority: EMBED_RULE_PRIORITY,
      action: removeHeaders("content-security-policy"),
      condition: {
        ...condition,
        responseHeaders: [{ header: "content-security-policy", values: ["*frame-ancestors*"] }],
      },
    },
  ];
}

async function applyIframeEmbedRule(tabId, enabled) {
  await replaceSessionRules(
    (r) => r.priority === EMBED_RULE_PRIORITY && r.condition?.tabIds?.includes(tabId),
    (nextId) =>
      enabled ? buildEmbedRules(nextId, { tabIds: [tabId], resourceTypes: ["sub_frame"] }) : []
  );
}

// A site's own service worker fetches pages outside of any tab, so the per-tab rule does not
// match. These rules match only requests that the preview page starts, so that the same site in
// other tabs keeps its headers. For the rest see retryBlockedPreviewPage().
async function syncWorkerEmbedRules() {
  try {
    const sessionData = await chrome.storage.session.get(null);
    const previews = Object.entries(sessionData)
      .filter(([key]) => key.startsWith("vp:"))
      .map(([, state]) => state);
    const retryUrls = previews.map((state) => state?.retryUrl).filter(isInjectableUrl);
    const workerRequests = {
      tabIds: [chrome.tabs.TAB_ID_NONE],
      resourceTypes: ["xmlhttprequest"],
    };
    await replaceSessionRules(
      (r) => Boolean(r.condition?.tabIds?.includes(chrome.tabs.TAB_ID_NONE)),
      (nextId) => {
        if (previews.length === 0) return [];
        return [
          ...buildEmbedRules(nextId, { ...workerRequests, initiatorDomains: [chrome.runtime.id] }),
          ...retryUrls.flatMap((url) =>
            buildEmbedRules(nextId, {
              ...workerRequests,
              initiatorDomains: [new URL(url).hostname],
              urlFilter: `|${url.split("#")[0]}`,
            })
          ),
        ];
      }
    );
  } catch (err) {
    console.debug("Failed to update preview rules for site service workers:", err);
  }
}

async function applyCssBlockRule(tabId, disabled) {
  await updateTabSessionRule(
    tabId,
    "block",
    disabled
      ? (id) => ({
          id,
          priority: 1,
          action: { type: "block" },
          condition: {
            tabIds: [tabId],
            resourceTypes: ["stylesheet"],
          },
        })
      : null
  );
  await chrome.storage.session.set({ [netCssOffKey(tabId)]: Boolean(disabled) });
}

async function getJsDisabledForUrl(url) {
  if (!isInjectableUrl(url)) return false;
  if (!(await hasPermission("contentSettings")) || !chrome.contentSettings?.javascript) {
    return false;
  }
  try {
    const res = await chrome.contentSettings.javascript.get({ primaryUrl: url });
    return res?.setting === "block";
  } catch {
    return false;
  }
}

async function setJsEnabledForPattern(pattern, enabled) {
  if (!(await hasPermission("contentSettings")) || !chrome.contentSettings?.javascript) {
    throw new Error("JavaScript toggle requires the optional contentSettings permission.");
  }

  const stored = await chrome.storage.local.get(JS_BLOCKED_PATTERNS_KEY);
  const blocked = new Set(
    Array.isArray(stored[JS_BLOCKED_PATTERNS_KEY]) ? stored[JS_BLOCKED_PATTERNS_KEY] : []
  );

  if (!enabled) {
    blocked.add(pattern);
    await chrome.contentSettings.javascript.set({
      primaryPattern: pattern,
      setting: "block",
    });
  } else {
    blocked.delete(pattern);
    await chrome.contentSettings.javascript.clear({});
    for (const remainingPattern of blocked) {
      await chrome.contentSettings.javascript.set({
        primaryPattern: remainingPattern,
        setting: "block",
      });
    }
  }

  await chrome.storage.local.set({ [JS_BLOCKED_PATTERNS_KEY]: Array.from(blocked) });

  try {
    const matchingTabs = await chrome.tabs.query({ url: pattern });
    for (const tab of matchingTabs) {
      if (isValidTabId(tab.id)) {
        await updateBadgeForTab(tab.id, tab.url);
      }
    }
  } catch (err) {
    console.debug("Failed to refresh badges for JS origin tabs:", err);
  }
}

async function applyLiveCssToggle(tabId, tabUrl, disabled, frameId = 0, isNewPage = false) {
  if (!isInjectableUrl(tabUrl) && !isPreviewPageUrl(tabUrl)) return { needsReload: false };
  try {
    const target = frameId > 0 ? { tabId, frameIds: [frameId] } : { tabId };
    await chrome.scripting.executeScript({
      target,
      files: ["content/overlay-shared.js", "content/css-disabler.js"],
    });
    const res = await chrome.tabs.sendMessage(
      tabId,
      {
        type: "CSS_SET_DISABLED",
        disabled: Boolean(disabled),
        isNewPage,
      },
      frameId > 0 ? { frameId } : undefined
    );
    return { needsReload: Boolean(res?.needsReload) };
  } catch (err) {
    console.debug(`Failed to apply live CSS toggle on tab ${tabId}:`, err);
    return { needsReload: true };
  }
}

async function restoreCssStateForTab(tabId, tabUrl, frameId = 0) {
  if (!isValidTabId(tabId) || !isInjectableUrl(tabUrl)) return;
  try {
    const stored = await chrome.storage.session.get(netCssOffKey(tabId));
    if (!stored[netCssOffKey(tabId)]) return;
    await applyLiveCssToggle(tabId, tabUrl, true, frameId, true);
  } catch (err) {
    console.debug(`Failed to restore CSS disable state on tab ${tabId}:`, err);
  }
}

async function applyLiveImgToggle(tabId, tabUrl, disabled, frameId = 0) {
  if (!isInjectableUrl(tabUrl) && !isPreviewPageUrl(tabUrl)) {
    return { ok: false, needsReload: false };
  }
  try {
    const target = frameId > 0 ? { tabId, frameIds: [frameId] } : { tabId };
    await chrome.scripting.executeScript({
      target,
      files: ["content/overlay-shared.js", "content/image-placeholders.js"],
    });
    const res = await chrome.tabs.sendMessage(
      tabId,
      {
        type: "IMG_PH_SET_DISABLED",
        disabled: Boolean(disabled),
      },
      frameId > 0 ? { frameId } : undefined
    );
    await chrome.storage.session.set({ [netImgOffKey(tabId)]: Boolean(disabled) });
    return {
      ok: Boolean(res?.ok !== false),
      imgCount: res?.imgCount ?? 0,
      bgCount: res?.bgCount ?? 0,
      needsReload: Boolean(res?.needsReload),
    };
  } catch (err) {
    console.debug(`Failed to apply live image placeholder toggle on tab ${tabId}:`, err);
    return { ok: false, needsReload: false };
  }
}

async function restoreImgStateForTab(tabId, tabUrl, frameId = 0) {
  if (!isValidTabId(tabId) || !isInjectableUrl(tabUrl)) return;
  try {
    const stored = await chrome.storage.session.get(netImgOffKey(tabId));
    if (!stored[netImgOffKey(tabId)]) return;
    await applyLiveImgToggle(tabId, tabUrl, true, frameId);
  } catch (err) {
    console.debug(`Failed to restore image placeholder state on tab ${tabId}:`, err);
  }
}

async function restoreOverlaysForTab(tabId, tabUrl, frameId = 0) {
  if (!isValidTabId(tabId) || !isInjectableUrl(tabUrl)) return;

  try {
    const keys = [
      ...OVERLAY_TOOLS.map((t) => toolStateKey(t, tabId)),
      ...OVERLAYS_WITH_OPTIONS.map((tool) => overlayOptionsKey(tool, tabId)),
    ];
    const stored = await chrome.storage.session.get(keys);
    const activeTool = OVERLAY_TOOLS.find((t) => Boolean(stored[toolStateKey(t, tabId)]));

    if (!activeTool) return;

    const extras = OVERLAY_TOOLS.filter(
      (t) => t !== activeTool && Boolean(stored[toolStateKey(t, tabId)])
    );
    if (extras.length > 0) {
      const cleanup = {};
      for (const t of extras) cleanup[toolStateKey(t, tabId)] = false;
      await chrome.storage.session.set(cleanup);
    }

    const { file, prefix, options } = OVERLAYS[activeTool];
    try {
      const target = { tabId, frameIds: [frameId] };
      // An SVG or XML document cannot show the overlay. The state stays for the next page.
      const [injection] = await chrome.scripting.executeScript({
        target,
        func: () => document.documentElement instanceof HTMLHtmlElement,
      });
      if (injection?.result !== true) return;
      await chrome.scripting.executeScript({
        target,
        files: ["content/overlay-shared.js", file],
      });
      const send = (message) => chrome.tabs.sendMessage(tabId, message, { frameId });

      const saved = options && stored[overlayOptionsKey(activeTool, tabId)];
      if (saved) await send({ ...saved, type: `${prefix}_SET_OPTIONS` });
      await send({ type: `${prefix}_SET_ENABLED`, enabled: true });
    } catch (err) {
      console.debug(`Failed to restore ${activeTool} overlay on tab ${tabId}:`, err);
    }
  } catch (err) {
    console.debug("Failed to restore overlays for tab", tabId, err);
  }
}

async function updateBadgeForTab(tabId, knownUrl) {
  if (!isValidTabId(tabId)) return;

  try {
    let url = knownUrl;
    if (!url) {
      try {
        const tab = await chrome.tabs.get(tabId);
        url = tab?.url;
      } catch {
        url = null;
      }
    }

    if (!isInjectableUrl(url) && !isPreviewPageUrl(url)) {
      await chrome.action.setBadgeText({ tabId, text: "" });
      return;
    }

    const keys = [
      ...OVERLAY_TOOLS.map((t) => toolStateKey(t, tabId)),
      netCacheOffKey(tabId),
      netCssOffKey(tabId),
      netImgOffKey(tabId),
      vpStateKey(tabId),
    ];
    const stored = await chrome.storage.session.get(keys);
    const hasActiveOverlay = OVERLAY_TOOLS.some((t) => Boolean(stored[toolStateKey(t, tabId)]));

    if (hasActiveOverlay) {
      await chrome.action.setBadgeText({ tabId, text: "ON" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0969da" });
      return;
    }

    if (stored[vpStateKey(tabId)]) {
      await chrome.action.setBadgeText({ tabId, text: "VP" });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: "#0969da" });
      return;
    }

    const jsOff = await getJsDisabledForUrl(url);
    const hasNetOverride =
      Boolean(stored[netCacheOffKey(tabId)]) ||
      Boolean(stored[netCssOffKey(tabId)]) ||
      Boolean(stored[netImgOffKey(tabId)]) ||
      jsOff;

    await chrome.action.setBadgeText({
      tabId,
      text: hasNetOverride ? "OFF" : "",
    });
    if (hasNetOverride) {
      await chrome.action.setBadgeBackgroundColor({
        tabId,
        color: "#bc4c00",
      });
    }
  } catch (err) {
    console.debug("Failed to update badge for tab", tabId, err);
  }
}

function isLikelyImageContentType(contentType) {
  if (!contentType) return true; // Some servers omit Content-Type on valid images
  const ct = contentType.toLowerCase();
  return ct.startsWith("image/") || ct === "application/octet-stream";
}

async function fetchImageMeta(url, pageUrl) {
  if (!isAllowedImageFetchTarget(url, pageUrl)) {
    return { ok: false, size: null, contentType: null, source: null };
  }
  if (activeImageFetches >= MAX_CONCURRENT_IMAGE_FETCHES) {
    return { ok: false, size: null, contentType: null, source: null };
  }

  activeImageFetches++;
  try {
    try {
      const headRes = await fetch(url, {
        method: "HEAD",
        cache: "force-cache",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      });

      if (headRes.url && !isAllowedImageFetchTarget(headRes.url, pageUrl)) {
        return { ok: false, size: null, contentType: null, source: null };
      }

      if (headRes.ok) {
        const contentType = headRes.headers.get("content-type")?.split(";")[0].trim() || null;
        const parsedLen = parseStrictContentLength(headRes.headers.get("content-length"));
        if (Number.isFinite(parsedLen)) {
          return { ok: true, size: parsedLen, contentType, source: "Content-Length" };
        }
        if (contentType) {
          return await fetchImageMetaViaGet(url, pageUrl, contentType);
        }
      }
    } catch {
      // Some servers reject HEAD or time out — try GET fallback below
    }

    return await fetchImageMetaViaGet(url, pageUrl, null);
  } finally {
    activeImageFetches = Math.max(0, activeImageFetches - 1);
  }
}

async function fetchImageMetaViaGet(url, pageUrl, knownContentType) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS)]);
  let reader = null;
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "force-cache",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal,
    });

    if (!res.ok || (res.url && !isAllowedImageFetchTarget(res.url, pageUrl))) {
      controller.abort();
      return { ok: false, size: null, contentType: knownContentType, source: null };
    }

    const contentType =
      res.headers.get("content-type")?.split(";")[0].trim() || knownContentType || null;
    const parsedLen = parseStrictContentLength(res.headers.get("content-length"));

    if (Number.isFinite(parsedLen)) {
      controller.abort();
      return { ok: true, size: parsedLen, contentType, source: "Content-Length" };
    }

    if (!res.body || !isLikelyImageContentType(contentType)) {
      controller.abort();
      return { ok: false, size: null, contentType, source: null };
    }

    reader = res.body.getReader();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FALLBACK_FETCH_BYTES) {
        controller.abort();
        return { ok: true, size: null, contentType, source: null, tooLarge: true };
      }
    }

    return { ok: true, size: total, contentType, source: "decoded" };
  } catch {
    return { ok: false, size: null, contentType: knownContentType, source: null };
  } finally {
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Already closed or cancelled
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore release errors
      }
    }
  }
}

// --- Header Inspector capture ---

const SUBFRAME_FILTER = {
  urls: ["http://*/*", "https://*/*"],
  types: ["sub_frame"],
};

// True for the page inside the viewport preview: a direct child frame of preview.html
async function isPreviewFrame({ tabId, frameId, parentFrameId }) {
  if (!isValidTabId(tabId) || parentFrameId !== 0 || !(frameId > 0)) return false;
  const stored = await chrome.storage.session.get(vpStateKey(tabId));
  if (!stored[vpStateKey(tabId)]) return false;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return isPreviewPageUrl(tab?.url);
}

function isCapturableDocument(details) {
  if (!isValidTabId(details.tabId)) return false;
  if (details.frameId !== 0 && details.parentFrameId !== 0) return false;
  return !details.documentLifecycle || details.documentLifecycle === "active";
}

// Chrome loads links in advance if the page asks for it, and reports this like a visit in the same tab.
// A later click on the link gives events of its own.
function isPrefetch({ requestHeaders = [] }) {
  return requestHeaders.some(
    ({ name, value }) => name.toLowerCase() === "sec-purpose" && /prefetch/i.test(value ?? "")
  );
}

function captureRequestHeaders(details) {
  if (!isCapturableDocument(details) || isPrefetch(details)) return;

  enqueueTabHeaderOp(details.tabId, async () => {
    try {
      if (details.frameId !== 0 && !(await isPreviewFrame(details))) return;
      const record = {
        requestId: details.requestId,
        url: sanitizeUrlCredentials(details.url),
        method: details.method,
        timestamp: details.timeStamp,
        headers: normalizeHeaders(details.requestHeaders),
      };
      const reqK = requestKey(details.tabId);
      const resK = responseKey(details.tabId);
      const existing = await chrome.storage.session.get([reqK, resK]);
      if (existing[reqK]?.timestamp && existing[reqK].timestamp > record.timestamp) {
        return;
      }
      await chrome.storage.session.set({ [reqK]: record });
      if (
        existing[resK] &&
        existing[resK].requestId !== record.requestId &&
        (existing[resK].timestamp || 0) <= record.timestamp
      ) {
        await chrome.storage.session.remove(resK);
      }
    } catch (err) {
      console.error("Failed to save request headers:", err);
    }
  });
}

// Removes the headers of a tab that shows an internal page. A new tab first reports about:blank, and
// it can already load a website then. The headers of that website must stay.
function clearStaleHeaders(tabId) {
  return enqueueTabHeaderOp(tabId, async () => {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (isInjectableUrl(tab?.pendingUrl || tab?.url)) return;
    await chrome.storage.session.remove([requestKey(tabId), responseKey(tabId)]);
  });
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 20;

// Chrome keeps the request ID during a redirect, so the earlier response belongs to the same chain
function getRedirects(previous, record) {
  if (previous?.requestId !== record.requestId) return [];
  const { url, statusCode, redirects = [] } = previous;
  if (!REDIRECT_CODES.has(statusCode)) return redirects;
  return [...redirects, { url, statusCode }].slice(-MAX_REDIRECTS);
}

function captureResponseHeaders(details) {
  if (!isCapturableDocument(details)) return;

  enqueueTabHeaderOp(details.tabId, async () => {
    try {
      if (details.frameId !== 0 && !(await isPreviewFrame(details))) return;
      const record = {
        requestId: details.requestId,
        url: sanitizeUrlCredentials(details.url),
        method: details.method,
        statusCode: details.statusCode,
        statusLine: details.statusLine,
        // Chrome reports these two later, see captureResponseSource()
        fromCache: false,
        ip: null,
        timestamp: details.timeStamp,
        headers: normalizeHeaders(details.responseHeaders),
      };
      const resK = responseKey(details.tabId);
      const reqK = requestKey(details.tabId);
      const existing = await chrome.storage.session.get([reqK, resK]);
      // The answer to a prefetch, or to an earlier page
      if (existing[reqK] && existing[reqK].requestId !== record.requestId) return;
      if (existing[resK]?.timestamp && existing[resK].timestamp > record.timestamp) {
        return;
      }
      record.redirects = getRedirects(existing[resK], record);
      await chrome.storage.session.set({ [resK]: record });
    } catch (err) {
      console.error("Failed to save response headers:", err);
    }
  });
}

// Adds the address of the server, and if the page comes from the cache. Chrome does not know both yet
// when it reports the headers.
function captureResponseSource(details) {
  if (!isCapturableDocument(details)) return;

  enqueueTabHeaderOp(details.tabId, async () => {
    try {
      const resK = responseKey(details.tabId);
      const { [resK]: record } = await chrome.storage.session.get(resK);
      // Only the page itself or the page in the preview has a record
      if (record?.requestId !== details.requestId) return;
      record.ip = details.ip ?? null;
      record.fromCache = Boolean(details.fromCache);
      await chrome.storage.session.set({ [resK]: record });
    } catch (err) {
      console.error("Failed to save the source of the response:", err);
    }
  });
}

for (const filter of [FILTER, SUBFRAME_FILTER]) {
  chrome.webRequest.onResponseStarted.addListener(captureResponseSource, filter);
  chrome.webRequest.onSendHeaders.addListener(captureRequestHeaders, filter, [
    "requestHeaders",
    "extraHeaders",
  ]);
  chrome.webRequest.onHeadersReceived.addListener(captureResponseHeaders, filter, [
    "responseHeaders",
    "extraHeaders",
  ]);
}

// --- Responsive Viewport Preview (iframe + DNR framing rules) ---

const tabViewportQueues = new Map();

function enqueueTabViewportOp(tabId, op) {
  const prev = tabViewportQueues.get(tabId) || Promise.resolve();
  const next = prev.then(op, op);
  const cleanup = () => {
    if (tabViewportQueues.get(tabId) === tracked) {
      tabViewportQueues.delete(tabId);
    }
  };
  const tracked = next.then(cleanup, cleanup);
  tabViewportQueues.set(tabId, tracked);
  return next;
}

// webNavigation also reports pages from a site's service worker, pushState and #fragment
// changes. webRequest reports none of these.
const PREVIEW_NAV_FILTER = { url: [{ schemes: ["http", "https"] }] };

function trackPreviewNavigation(details) {
  if (details.parentFrameId !== 0 || !(details.frameId > 0)) return;
  const url = sanitizeUrlCredentials(details.url);
  if (!isInjectableUrl(url)) return;

  enqueueTabViewportOp(details.tabId, async () => {
    try {
      if (!(await isPreviewFrame(details))) return;
      const key = vpStateKey(details.tabId);
      const stored = await chrome.storage.session.get(key);
      const cur = stored[key];
      if (!cur) return;
      await chrome.storage.session.set({ [key]: { ...cur, frameId: details.frameId, url } });
    } catch (err) {
      console.debug("Failed to track preview frame navigation:", err);
    }
  });
}

chrome.webNavigation.onCommitted.addListener(trackPreviewNavigation, PREVIEW_NAV_FILTER);
chrome.webNavigation.onHistoryStateUpdated.addListener(trackPreviewNavigation, PREVIEW_NAV_FILTER);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(
  trackPreviewNavigation,
  PREVIEW_NAV_FILTER
);

// After a link inside the preview, a request of the site's service worker looks the same as one
// for another tab, so no rule matches and Chrome can block the page. The preview then loads this
// one address again. Its rule is removed as soon as the page is loaded or fails again.
chrome.webNavigation.onErrorOccurred.addListener((details) => {
  if (details.parentFrameId !== 0 || details.error !== "net::ERR_BLOCKED_BY_RESPONSE") return;
  const url = sanitizeUrlCredentials(details.url);
  enqueueTabViewportOp(details.tabId, () => retryBlockedPreviewPage(details, url));
}, PREVIEW_NAV_FILTER);

async function retryBlockedPreviewPage(details, url) {
  try {
    if (!isInjectableUrl(url) || !(await isPreviewFrame(details))) return;
    const key = vpStateKey(details.tabId);
    const { retryUrl, retryReady, ...state } = (await chrome.storage.session.get(key))[key];
    if (retryUrl === url) {
      await chrome.storage.session.set({ [key]: state });
      await syncWorkerEmbedRules();
      return;
    }
    // The rule must exist before preview.js sees the changed state and loads the page
    await chrome.storage.session.set({ [key]: { ...state, retryUrl: url } });
    await syncWorkerEmbedRules();
    await chrome.storage.session.set({ [key]: { ...state, retryUrl: url, retryReady: true } });
  } catch (err) {
    console.debug("Failed to load a blocked page again:", err);
  }
}

// Runs in the previewed page. A frame ignores the viewport tag, but a phone does not, so the
// preview page calculates the layout width from it. Returns null if there is no tag.
function getViewportTag() {
  const tags = document.querySelectorAll('meta[name="viewport" i][content]');
  return tags[tags.length - 1]?.getAttribute("content").slice(0, 500) ?? null;
}

async function readViewportTag(tabId, frameId) {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: getViewportTag,
    injectImmediately: true,
  });
  return injection?.result;
}

// The layout width must be right as early as possible. Scripts can still add a tag later, so
// updatePreviewNotices() reads it again.
chrome.webNavigation.onDOMContentLoaded.addListener(async (details) => {
  if (details.parentFrameId !== 0 || !(details.frameId > 0)) return;
  try {
    if (!(await isPreviewFrame(details))) return;
    const { tabId, frameId } = details;
    const viewportTag = await readViewportTag(tabId, frameId);
    await enqueueTabViewportOp(tabId, async () => {
      const key = vpStateKey(tabId);
      const state = (await chrome.storage.session.get(key))[key];
      if (state) await chrome.storage.session.set({ [key]: { ...state, viewportTag } });
    });
  } catch (err) {
    console.debug("Failed to read the viewport tag in the preview frame:", err);
  }
}, PREVIEW_NAV_FILTER);

async function updatePreviewNotices(tabId, frameId, url) {
  const viewportTag = await readViewportTag(tabId, frameId);
  const jsBlocked = await getJsDisabledForUrl(url);
  await enqueueTabViewportOp(tabId, async () => {
    const key = vpStateKey(tabId);
    const stored = await chrome.storage.session.get(key);
    if (!stored[key]) return;
    const { retryUrl, retryReady, ...state } = stored[key];
    await chrome.storage.session.set({
      [key]: { ...state, viewportTag, jsBlocked },
    });
    if (retryUrl) await syncWorkerEmbedRules();
  });
}

chrome.webNavigation.onCompleted.addListener(async (details) => {
  if (details.parentFrameId !== 0 || !(details.frameId > 0)) return;
  try {
    if (!(await isPreviewFrame(details))) return;
    const { tabId, frameId, url } = details;
    await updatePreviewNotices(tabId, frameId, url).catch((err) => {
      console.debug("Failed to update preview notices:", err);
    });
    await restoreCssStateForTab(tabId, url, frameId);
    await restoreImgStateForTab(tabId, url, frameId);
    await restoreOverlaysForTab(tabId, url, frameId);
  } catch (err) {
    console.debug("Failed to restore tools in the preview frame:", err);
  }
}, PREVIEW_NAV_FILTER);

async function getPreviewIframeTarget(tabId) {
  if (!isValidTabId(tabId)) return null;
  try {
    const stored = await chrome.storage.session.get(vpStateKey(tabId));
    const cur = stored[vpStateKey(tabId)];
    if (cur && Number.isInteger(cur.frameId) && cur.frameId > 0 && isInjectableUrl(cur.url)) {
      return { frameId: cur.frameId, url: cur.url };
    }
  } catch (err) {
    console.debug(`Failed to read preview iframe target on tab ${tabId}:`, err);
  }
  return null;
}

async function applyViewportPreset(tabId, options) {
  return enqueueTabViewportOp(tabId, async () => {
    const viewport = resolveViewport(options);
    if (!viewport) {
      throw new Error("Unknown viewport preset.");
    }

    const tab = await chrome.tabs.get(tabId);
    if (tab?.incognito) {
      // Chrome does not load extension pages in incognito tabs
      throw new Error("Viewport preview is not available in incognito windows.");
    }
    const alreadyPreview = isPreviewPageUrl(tab?.url);
    if (!alreadyPreview && !isInjectableUrl(tab?.url)) {
      throw new Error("Viewport preview is not available on this page.");
    }

    const key = vpStateKey(tabId);
    const existing = await chrome.storage.session.get(key);
    const prevState = existing[key] ?? null;

    let targetUrl = prevState?.url || "";
    if (alreadyPreview) {
      const iframeTarget = await getPreviewIframeTarget(tabId);
      if (iframeTarget?.url) targetUrl = iframeTarget.url;
      if (!isInjectableUrl(targetUrl)) {
        try {
          const parsed = new URL(tab.url);
          const paramUrl = parsed.searchParams.get("url");
          if (isInjectableUrl(paramUrl)) targetUrl = paramUrl;
        } catch {
          // Ignore malformed preview URL
        }
      }
    } else {
      targetUrl = tab.url;
    }

    if (!isInjectableUrl(targetUrl)) {
      throw new Error("Viewport preview is not available on this page.");
    }

    await applyIframeEmbedRule(tabId, true);

    // The live page shows which width its first load in the preview needs
    const viewportTag = alreadyPreview
      ? prevState?.viewportTag
      : await readViewportTag(tabId, 0).catch(() => undefined);

    const state = {
      presetId: viewport.presetId,
      rotated: viewport.rotated,
      width: viewport.width,
      height: viewport.height,
      fit: typeof options.fit === "boolean" ? options.fit : Boolean(prevState?.fit),
      deviceWidth:
        typeof options.deviceWidth === "boolean"
          ? options.deviceWidth
          : alreadyPreview && Boolean(prevState?.deviceWidth),
      viewportTag,
      jsBlocked: alreadyPreview && Boolean(prevState?.jsBlocked),
      url: targetUrl,
      frameId: alreadyPreview && Number.isInteger(prevState?.frameId) ? prevState.frameId : 0,
    };
    await chrome.storage.session.set({ [key]: state });
    await syncWorkerEmbedRules();

    if (!alreadyPreview) {
      // The Magnifier reads tab pixels with page coordinates, which differ inside the frame
      await chrome.storage.session.set({ [toolStateKey("magnifier", tabId)]: false });
      const previewUrl = new URL(chrome.runtime.getURL("preview/preview.html"));
      previewUrl.searchParams.set("url", targetUrl);
      previewUrl.searchParams.set("preset", viewport.presetId);
      if (viewport.presetId === VIEWPORT_CUSTOM_ID) {
        previewUrl.searchParams.set("width", String(viewport.width));
        previewUrl.searchParams.set("height", String(viewport.height));
      }
      if (viewport.rotated) previewUrl.searchParams.set("rotated", "1");
      await chrome.tabs.update(tabId, { url: previewUrl.href });
    }

    return state;
  });
}

async function getExitUrl(tabId, tab) {
  if (!isPreviewPageUrl(tab?.url)) return null;
  const key = vpStateKey(tabId);
  const stored = await chrome.storage.session.get(key);
  return (
    [stored[key]?.url, new URL(tab.url).searchParams.get("url")].find((url) =>
      isInjectableUrl(url)
    ) ?? null
  );
}

async function resetViewportPreset(tabId, { navigateBack = true } = {}) {
  if (!isValidTabId(tabId)) return;
  return enqueueTabViewportOp(tabId, async () => {
    if (navigateBack) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const exitUrl = await getExitUrl(tabId, tab);
      if (exitUrl) {
        // The user can still cancel in a "Leave site?" dialog. tabs.onUpdated cleans up as soon
        // as the live page replaces the preview.
        await chrome.tabs.update(tabId, { url: exitUrl });
        return;
      }
    }
    try {
      await applyIframeEmbedRule(tabId, false);
    } finally {
      await chrome.storage.session.remove(vpStateKey(tabId));
      await syncWorkerEmbedRules();
    }
  });
}

// --- Tab lifecycle cleanup & badge sync ---

async function cleanupTab(tabId) {
  if (!isValidTabId(tabId)) return;
  try {
    await Promise.all([
      resetViewportPreset(tabId, { navigateBack: false }),
      chrome.storage.session.remove([
        requestKey(tabId),
        responseKey(tabId),
        ...OVERLAYS_WITH_OPTIONS.map((tool) => overlayOptionsKey(tool, tabId)),
        netCacheOffKey(tabId),
        netCssOffKey(tabId),
        netImgOffKey(tabId),
        vpStateKey(tabId),
        ...OVERLAY_TOOLS.map((t) => toolStateKey(t, tabId)),
      ]),
      enqueueDnrUpdate(async () => {
        const existingRules = await chrome.declarativeNetRequest.getSessionRules();
        const removeRuleIds = existingRules
          .filter((r) => Array.isArray(r.condition?.tabIds) && r.condition.tabIds.includes(tabId))
          .map((r) => r.id);
        if (removeRuleIds.length > 0) {
          await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds });
        }
      }),
    ]);
  } catch (err) {
    console.error("Failed to clear tab session data:", err);
  }
}

function ruleStateKey(rule, tabId) {
  if (rule.action?.type === "block") return netCssOffKey(tabId);
  return rule.priority === EMBED_RULE_PRIORITY ? vpStateKey(tabId) : netCacheOffKey(tabId);
}

// Removes state of closed tabs and rules without state. Chrome keeps session rules when the
// extension is reloaded or disabled, but it clears the session storage.
async function reconcileTabState() {
  try {
    await enqueueDnrUpdate(async () => {
      const [tabs, sessionData, sessionRules] = await Promise.all([
        chrome.tabs.query({}),
        chrome.storage.session.get(null),
        chrome.declarativeNetRequest.getSessionRules(),
      ]);
      const liveTabIds = new Set(tabs.map((t) => t.id).filter(isValidTabId));

      const staleKeys = Object.keys(sessionData).filter((key) => {
        const m = TAB_KEY_RE.exec(key);
        return m && !liveTabIds.has(Number.parseInt(m[1], 10));
      });
      const removeRuleIds = sessionRules
        .filter((r) => {
          const tabId = r.condition?.tabIds?.[0];
          // syncWorkerEmbedRules() manages the rules without a tab
          if (!isValidTabId(tabId)) return false;
          return !liveTabIds.has(tabId) || !sessionData[ruleStateKey(r, tabId)];
        })
        .map((r) => r.id);

      if (staleKeys.length > 0) await chrome.storage.session.remove(staleKeys);
      if (removeRuleIds.length > 0) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds });
      }
    });
    await syncWorkerEmbedRules();
  } catch (err) {
    console.debug("Failed to reconcile tab state:", err);
  }
}

// At every worker start, because no event reports that the extension was enabled again. No rule
// change can be in progress yet, so a rule without state is always a leftover.
reconcileTabState();

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await cleanupTab(tabId);
});

chrome.tabs.onReplaced.addListener(async (_addedTabId, removedTabId) => {
  await cleanupTab(removedTabId);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  try {
    if (changeInfo.url && !isPreviewPageUrl(changeInfo.url)) {
      const stored = await chrome.storage.session.get(vpStateKey(tabId));
      if (stored[vpStateKey(tabId)]) {
        await resetViewportPreset(tabId, { navigateBack: false });
      }
    }
    if (changeInfo.url && !isInjectableUrl(changeInfo.url) && !isPreviewPageUrl(changeInfo.url)) {
      await clearStaleHeaders(tabId);
      await updateBadgeForTab(tabId, changeInfo.url);
    }
    if (changeInfo.status !== "complete") return;
    await updateBadgeForTab(tabId, tab?.url);
    if (!isInjectableUrl(tab?.url)) return;
    await restoreCssStateForTab(tabId, tab?.url);
    await restoreImgStateForTab(tabId, tab?.url);
    await restoreOverlaysForTab(tabId, tab?.url);
  } catch (err) {
    console.debug("Failed handling tabs.onUpdated:", err);
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    await updateBadgeForTab(tabId);
  } catch (err) {
    console.debug("Failed handling tabs.onActivated:", err);
  }
});

chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== "session") return;
  try {
    const tabIds = new Set();
    for (const key of Object.keys(changes)) {
      const match = BADGE_KEY_RE.exec(key);
      if (match) {
        tabIds.add(Number.parseInt(match[1], 10));
      }
    }
    for (const tabId of tabIds) {
      await updateBadgeForTab(tabId);
    }
  } catch (err) {
    console.debug("Failed handling storage.onChanged:", err);
  }
});

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

// --- Context menu item, for windows without a visible toolbar icon such as installed web apps ---

const CONTEXT_MENU_ID = "open-pagebench";

// Chrome keeps the item across worker restarts
chrome.runtime.onInstalled.addListener(async () => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create(
    {
      id: CONTEXT_MENU_ID,
      title: chrome.i18n.getMessage("contextMenuOpen"),
      contexts: ["page", "frame", "selection", "link", "editable", "image", "video", "audio"],
      documentUrlPatterns: [...FILTER.urls, chrome.runtime.getURL("preview/*")],
    },
    () => {
      const err = chrome.runtime.lastError;
      if (err) console.debug("Failed to create the context menu item:", err.message);
    }
  );
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab) return;
  try {
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch (err) {
    console.debug("Failed to open the popup from the context menu:", err);
  }
});

// --- Message bridge for popup and content scripts ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) {
    return false;
  }

  const isExtensionPage =
    typeof sender.url === "string" &&
    (sender.url.startsWith(chrome.runtime.getURL("popup/popup.html")) ||
      sender.url.startsWith(chrome.runtime.getURL("preview/preview.html")));

  const isTopContentFrame = isValidTabId(sender.tab?.id) && sender.frameId === 0;
  const isPreviewContentFrame =
    isValidTabId(sender.tab?.id) && isPreviewPageUrl(sender.tab?.url) && sender.frameId > 0;
  const isOverlaySender = isTopContentFrame || isPreviewContentFrame;

  if (message?.type === "GET_TOOL_STATE") {
    const tabId = sender.tab?.id;
    const tool = message.tool;
    const isLiveToggle = tool === "css" || tool === "imgToggle";
    if (!isOverlaySender || (!OVERLAY_TOOLS.includes(tool) && !isLiveToggle)) {
      sendResponse({ ok: false, enabled: false });
      return false;
    }
    (async () => {
      try {
        const key =
          tool === "css"
            ? netCssOffKey(tabId)
            : tool === "imgToggle"
              ? netImgOffKey(tabId)
              : toolStateKey(tool, tabId);
        const stored = await chrome.storage.session.get(key);
        sendResponse({ ok: true, enabled: Boolean(stored[key]) });
      } catch {
        sendResponse({ ok: false, enabled: false });
      }
    })();
    return true;
  }

  if (message?.type === "TOOL_STATE_CHANGED") {
    const tabId = sender.tab?.id;
    const tool = message.tool;
    if (!isOverlaySender || !OVERLAY_TOOLS.includes(tool)) {
      sendResponse({ ok: false, error: "Invalid tool state update." });
      return false;
    }
    (async () => {
      try {
        await chrome.storage.session.set({
          [toolStateKey(tool, tabId)]: Boolean(message.enabled),
        });
        sendResponse({ ok: true });
      } catch (err) {
        console.error("Failed to persist tool state:", err);
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (Object.hasOwn(OPTION_MESSAGES, message?.type)) {
    const tabId = sender.tab?.id;
    const { tool, topFrameOnly, sanitize } = OPTION_MESSAGES[message.type];
    if (!(topFrameOnly ? isTopContentFrame : isOverlaySender)) {
      sendResponse({ ok: false, error: "Invalid options update." });
      return false;
    }
    (async () => {
      try {
        await chrome.storage.session.set({ [overlayOptionsKey(tool, tabId)]: sanitize(message) });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "CAPTURE_TAB_SNAPSHOT") {
    const tabId = sender.tab?.id;
    const windowId = sender.tab?.windowId;
    if (!isTopContentFrame || !sender.tab?.active || typeof windowId !== "number") {
      sendResponse({ ok: false, error: "Tab capture only allowed from active top frame." });
      return false;
    }
    (async () => {
      try {
        const stored = await chrome.storage.session.get(toolStateKey("magnifier", tabId));
        if (!stored[toolStateKey("magnifier", tabId)]) {
          sendResponse({ ok: false, error: "Magnifier is not active on this tab." });
          return;
        }
        // The user can switch tabs at any time. A screenshot of another tab must never get here.
        const isStillVisible = async () => {
          const tab = await chrome.tabs.get(tabId);
          return tab.active && tab.windowId === windowId;
        };
        const wasVisible = await isStillVisible();
        const dataUrl =
          wasVisible && (await chrome.tabs.captureVisibleTab(windowId, { format: "png" }));
        if (!dataUrl || !(await isStillVisible())) {
          sendResponse({ ok: false, error: "The tab is no longer visible." });
          return;
        }
        sendResponse({ ok: true, dataUrl });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "FETCH_IMAGE_META") {
    const tabId = sender.tab?.id;
    if (!isOverlaySender) {
      sendResponse({ ok: false, size: null, contentType: null, error: "Invalid sender." });
      return false;
    }
    (async () => {
      try {
        const stored = await chrome.storage.session.get(toolStateKey("img", tabId));
        if (!stored[toolStateKey("img", tabId)]) {
          sendResponse({
            ok: false,
            size: null,
            contentType: null,
            error: "Image Inspector not active.",
          });
          return;
        }
        const pageUrl = isPreviewContentFrame ? sender.url : sender.tab?.url;
        const result = await fetchImageMeta(message.url, pageUrl);
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, size: null, contentType: null, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "NET_GET_STATE") {
    const tabId = message.tabId;
    const url = message.url;
    if (!isExtensionPage || !isValidTabId(tabId)) {
      sendResponse({ ok: false, error: "Invalid state request." });
      return false;
    }
    (async () => {
      try {
        const [stored, jsDisabled] = await Promise.all([
          chrome.storage.session.get([
            netCacheOffKey(tabId),
            netCssOffKey(tabId),
            netImgOffKey(tabId),
          ]),
          getJsDisabledForUrl(url),
        ]);
        sendResponse({
          ok: true,
          cacheEnabled: !stored[netCacheOffKey(tabId)],
          cssEnabled: !stored[netCssOffKey(tabId)],
          jsEnabled: !jsDisabled,
          imgEnabled: !stored[netImgOffKey(tabId)],
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "NET_SET_CACHE") {
    const tabId = message.tabId;
    if (
      !isExtensionPage ||
      !isValidTabId(tabId) ||
      (!isInjectableUrl(message.url) && !isPreviewPageUrl(message.url))
    ) {
      sendResponse({ ok: false, error: "Unsupported tab or URL for cache toggle." });
      return false;
    }
    (async () => {
      try {
        const disabled = !message.enabled;
        await applyCacheBypassRule(tabId, disabled);
        sendResponse({ ok: true, cacheEnabled: !disabled, needsReload: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "NET_SET_CSS") {
    const tabId = message.tabId;
    const frameId = Number.isInteger(message.frameId) && message.frameId > 0 ? message.frameId : 0;
    if (
      !isExtensionPage ||
      !isValidTabId(tabId) ||
      (!isInjectableUrl(message.url) && !isPreviewPageUrl(message.url))
    ) {
      sendResponse({ ok: false, error: "Unsupported tab or URL for CSS toggle." });
      return false;
    }
    (async () => {
      try {
        const disabled = !message.enabled;
        await applyCssBlockRule(tabId, disabled);
        const live = await applyLiveCssToggle(tabId, message.url, disabled, frameId);
        sendResponse({
          ok: true,
          cssEnabled: !disabled,
          needsReload: Boolean(live?.needsReload),
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "NET_SET_JS") {
    const tabId = message.tabId;
    const pattern = getOriginPattern(message.url);
    if (!isExtensionPage || !isValidTabId(tabId) || !pattern) {
      sendResponse({ ok: false, error: "Unsupported page URL for JavaScript content settings." });
      return false;
    }
    (async () => {
      try {
        await setJsEnabledForPattern(pattern, Boolean(message.enabled));
        sendResponse({ ok: true, jsEnabled: Boolean(message.enabled), needsReload: true });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "NET_SET_IMG") {
    const tabId = message.tabId;
    const frameId = Number.isInteger(message.frameId) && message.frameId > 0 ? message.frameId : 0;
    if (
      !isExtensionPage ||
      !isValidTabId(tabId) ||
      (!isInjectableUrl(message.url) && !isPreviewPageUrl(message.url))
    ) {
      sendResponse({ ok: false, error: "Unsupported tab or URL for image placeholder toggle." });
      return false;
    }
    (async () => {
      try {
        const disabled = !message.enabled;
        const live = await applyLiveImgToggle(tabId, message.url, disabled, frameId);
        sendResponse({
          ok: live.ok,
          imgEnabled: !disabled,
          imgCount: live.imgCount ?? 0,
          bgCount: live.bgCount ?? 0,
          needsReload: Boolean(live.needsReload),
        });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "VP_GET_STATE") {
    const tabId = message.tabId;
    if (!isExtensionPage || !isValidTabId(tabId)) {
      sendResponse({ ok: false, error: "Invalid viewport state request." });
      return false;
    }
    (async () => {
      try {
        const result = await enqueueTabViewportOp(tabId, async () => {
          const key = vpStateKey(tabId);
          const [stored, tab] = await Promise.all([
            chrome.storage.session.get(key),
            chrome.tabs.get(tabId).catch(() => null),
          ]);
          const isPreview = isPreviewPageUrl(tab?.url);
          let current = stored[key] ?? null;
          if (!isPreview && current) {
            await applyIframeEmbedRule(tabId, false);
            await chrome.storage.session.remove(key);
            await syncWorkerEmbedRules();
            current = null;
          }
          const target = isPreview ? await getPreviewIframeTarget(tabId) : null;
          return { state: current, isPreview, target };
        });
        sendResponse({ ok: true, ...result });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  if (message?.type === "VP_SET_PRESET") {
    const tabId = message.tabId;
    if (
      !isExtensionPage ||
      !isValidTabId(tabId) ||
      (!isInjectableUrl(message.url) && !isPreviewPageUrl(message.url))
    ) {
      sendResponse({ ok: false, error: "Unsupported tab or URL for viewport preview." });
      return false;
    }
    (async () => {
      try {
        if (!message.presetId) {
          await resetViewportPreset(tabId, { navigateBack: true });
          sendResponse({ ok: true, state: null });
          return;
        }
        const state = await applyViewportPreset(tabId, {
          presetId: message.presetId,
          rotated: Boolean(message.rotated),
          width: message.width,
          height: message.height,
          fit: message.fit,
          deviceWidth: message.deviceWidth,
        });
        sendResponse({ ok: true, state });
      } catch (err) {
        sendResponse({
          ok: false,
          code: err?.code || "VP_ERROR",
          error: err?.message || "Failed to update viewport preset.",
        });
      }
    })();
    return true;
  }

  if (message?.type === "VP_RESET") {
    const tabId = message.tabId;
    if (!isExtensionPage || !isValidTabId(tabId)) {
      sendResponse({ ok: false, error: "Invalid viewport reset request." });
      return false;
    }
    (async () => {
      try {
        await resetViewportPreset(tabId, { navigateBack: true });
        sendResponse({ ok: true, state: null });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  return false;
});
