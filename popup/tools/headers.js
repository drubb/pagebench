// Header Inspector tool UI module
import {
  isDevelopmentHostname,
  isInjectableUrl as isHttpUrl,
  matchCaptured,
  requestKey,
  responseKey,
  runInPage,
  t,
} from "./shared.js";
import {
  copyWithFeedback,
  createEmptyState,
  createSummary,
  makeBadge,
  makeEl,
  makeNoMatches,
  reloadTab,
  setPill,
} from "./ui.js";

// Response headers that current browsers ignore, with their replacement if there is one
const OUTDATED_HEADERS = new Map([
  ["expect-ct", ""],
  ["feature-policy", "Permissions-Policy"],
  ["p3p", ""],
  ["pragma", "Cache-Control"],
  ["public-key-pins", ""],
  ["public-key-pins-report-only", ""],
  ["x-content-security-policy", "Content-Security-Policy"],
  ["x-download-options", ""],
  ["x-ua-compatible", ""],
  ["x-webkit-csp", "Content-Security-Policy"],
  ["x-xss-protection", "Content-Security-Policy"],
]);

// Returns the outdated headers of a response, each with its replacement or an empty string
export function findOutdatedHeaders(headers = []) {
  const found = new Map();
  for (const { name, value } of headers) {
    const replacement = OUTDATED_HEADERS.get(name.toLowerCase());
    if (replacement === undefined) continue;
    // The value 0 switches off a filter that has security holes in very old browsers
    if (/^x-xss-protection$/i.test(name) && value.trim().startsWith("0")) continue;
    found.set(name.toLowerCase(), { name, replacement });
  }
  return [...found.values()];
}

// Reads Server-Timing values, such as: db;dur=53;desc="Database", cache;desc=HIT
export function parseServerTiming(values = []) {
  const entries = [];
  for (const part of values.join(",").match(/(?:[^,"]|"(?:\\.|[^"\\])*")+/g) ?? []) {
    const [name, ...params] = part.match(/(?:[^;"]|"(?:\\.|[^"\\])*")+/g) ?? [];
    if (!name?.trim()) continue;
    const entry = { name: name.trim(), duration: null, description: "" };
    for (const param of params) {
      const [, key, raw = ""] = /^\s*([\w-]+)\s*(?:=\s*(.*?))?\s*$/.exec(param) ?? [];
      const value = raw.startsWith('"') ? raw.slice(1, -1).replace(/\\(.)/g, "$1") : raw;
      const duration = Number.parseFloat(value);
      if (key?.toLowerCase() === "dur" && Number.isFinite(duration)) entry.duration = duration;
      if (key?.toLowerCase() === "desc") entry.description = value;
    }
    entries.push(entry);
  }
  return entries;
}

const PROTOCOL_NAMES = {
  h3: "HTTP/3",
  h2: "HTTP/2",
  "http/1.1": "HTTP/1.1",
  "http/1.0": "HTTP/1.0",
};

// Executed inside the active tab's page frame. The status line of webRequest always says HTTP/1.1.
function readProtocol() {
  return performance.getEntriesByType("navigation")[0]?.nextHopProtocol || "";
}

function statusVariant(statusCode) {
  if (statusCode >= 200 && statusCode < 300) return "ok";
  return statusCode >= 300 && statusCode < 400 ? "warn" : "err";
}

export function createHeaderInspector(onSummaryChange) {
  const metaEl = document.getElementById("meta");
  const methodBadge = document.getElementById("method-badge");
  const statusBadge = document.getElementById("status-badge");
  const cacheBadge = document.getElementById("cache-badge");
  const urlText = document.getElementById("url-text");

  const copyBtn = document.getElementById("copy-btn");
  const reloadBtn = document.getElementById("reload-btn");
  const filterBar = document.getElementById("filter-bar");
  const filterInput = document.getElementById("filter-input");

  const connectionSection = document.getElementById("connection-section");
  const connectionList = document.getElementById("connection-list");

  const responseSection = document.getElementById("response-section");
  const responseCount = document.getElementById("response-count");
  const responseList = document.getElementById("response-list");

  const requestSection = document.getElementById("request-section");
  const requestCount = document.getElementById("request-count");
  const requestList = document.getElementById("request-list");

  // The IDs of this view have no prefix
  const empty = createEmptyState("", [
    metaEl,
    copyBtn,
    filterBar,
    connectionSection,
    responseSection,
    requestSection,
  ]);

  let activeTab = null;
  let currentData = { request: null, response: null };
  let protocol = "";

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("headersNoCapture", undefined, "No capture")
  );

  const isOpen = () => !document.getElementById("view-headers").hidden;

  function emitSummary() {
    const { request, response } = currentData;
    if (response?.statusCode) {
      setSummary(String(response.statusCode), statusVariant(response.statusCode));
    } else if (request || response) {
      const count = request?.headers?.length || 0;
      setSummary(t("commonCountReq", [String(count)], `${count} req`), "info");
    } else {
      setSummary();
    }
  }

  // lines: texts and badges, each in a line of its own
  function addConnectionRow(name, lines) {
    const row = makeEl("div", "header-row");
    const cell = makeEl("div", "header-value header-lines");
    for (const line of lines) {
      const box = makeEl("div");
      box.append(...(Array.isArray(line) ? line : [line]));
      cell.append(box);
    }
    row.append(makeEl("div", "header-name", name), cell);
    connectionList.append(row);
  }

  function renderConnection(response) {
    connectionList.replaceChildren();
    const redirects = response?.redirects ?? [];
    if (redirects.length > 0) {
      const isLong = redirects.length > 1;
      const note = isLong
        ? [
            makeBadge(
              t("headersChain", undefined, "Several redirects: link to the final address"),
              "warn"
            ),
          ]
        : [];
      addConnectionRow(t("headersRedirects", undefined, "Redirects"), [
        ...note,
        ...redirects.map(({ url, statusCode }) => [
          makeBadge(String(statusCode), "muted"),
          ` ${url}`,
        ]),
        `→ ${response.url}`,
      ]);
    }

    if (response && protocol) {
      const { protocol: scheme, hostname } = new URL(response.url);
      const isSlow = protocol.startsWith("http/1");
      const lines = [PROTOCOL_NAMES[protocol] ?? protocol];
      if (isSlow && scheme === "https:" && !isDevelopmentHostname(hostname)) {
        const text = t("headersOldProtocol", undefined, "HTTP/2 loads many files faster");
        lines.push(makeBadge(text, "warn"));
      }
      addConnectionRow(t("headersProtocol", undefined, "HTTP version"), lines);
    }

    const timings = parseServerTiming(
      (response?.headers ?? [])
        .filter(({ name }) => name.toLowerCase() === "server-timing")
        .map(({ value }) => value)
    );
    if (timings.length > 0) {
      addConnectionRow(
        "Server-Timing",
        timings.map(({ name, duration, description }) =>
          [name, description, duration === null ? "" : `${Number(duration.toFixed(1))} ms`]
            .filter(Boolean)
            .join(" · ")
        )
      );
    }

    const outdated = findOutdatedHeaders(response?.headers);
    if (outdated.length > 0) {
      addConnectionRow(
        t("headersOutdated", undefined, "Outdated headers"),
        outdated.map(({ name, replacement }) => (replacement ? `${name} → ${replacement}` : name))
      );
    }
    connectionSection.hidden = connectionList.childElementCount === 0;
  }

  function renderHeaderList(container, countEl, headers, filter) {
    container.replaceChildren();
    const query = filter.trim().toLowerCase();

    const filtered = (
      query
        ? headers.filter(
            ({ name, value }) =>
              name.toLowerCase().includes(query) || value.toLowerCase().includes(query)
          )
        : headers
    ).toSorted((a, b) => {
      const nameCmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      return nameCmp !== 0 ? nameCmp : a.value.localeCompare(b.value);
    });

    countEl.textContent = query ? `${filtered.length}/${headers.length}` : String(headers.length);

    if (filtered.length === 0) {
      container.append(
        makeNoMatches(
          headers.length === 0
            ? t("headersNoRecorded", undefined, "No headers recorded.")
            : t("headersNoMatches", undefined, "No matching headers.")
        )
      );
      return;
    }

    for (const { name, value } of filtered) {
      const row = makeEl("div", "header-row");
      row.append(makeEl("div", "header-name", name), makeEl("div", "header-value", value));
      container.append(row);
    }
  }

  function renderData() {
    const { request, response } = currentData;
    const filter = filterInput.value;

    emitSummary();

    if (activeTab && !isHttpUrl(activeTab.url)) {
      reloadBtn.hidden = true;
      empty.show(
        t("headersUnavailableTitle", undefined, "No HTTP headers for this page"),
        t(
          "headersUnavailableDetail",
          undefined,
          "Browser internal, local file, Chrome Web Store, and extension pages do not expose HTTP request/response headers."
        )
      );
      return;
    }

    if (!request && !response) {
      reloadBtn.hidden = false;
      empty.show(
        t("headersNoneCapturedTitle", undefined, "No headers captured yet"),
        t(
          "headersNoneCapturedDetail",
          undefined,
          "Chrome does not expose headers for pages loaded before the extension ran. Reload this tab to capture them."
        )
      );
      return;
    }

    reloadBtn.hidden = false;
    empty.hide();
    metaEl.hidden = false;
    copyBtn.hidden = false;
    filterBar.hidden = false;

    const displayUrl = response?.url || request?.url || activeTab?.url || "";
    const method = response?.method || request?.method || "GET";

    methodBadge.textContent = method;
    urlText.textContent = displayUrl;

    if (response?.statusCode) {
      setPill(
        statusBadge,
        response.statusLine
          ? response.statusLine.replace(/^HTTP\/[\d.]+\s+/, "")
          : String(response.statusCode),
        statusVariant(response.statusCode)
      );
      statusBadge.hidden = false;
    } else {
      statusBadge.hidden = true;
    }

    cacheBadge.hidden = !response?.fromCache;
    renderConnection(response);

    if (response) {
      responseSection.hidden = false;
      renderHeaderList(responseList, responseCount, response.headers || [], filter);
    } else {
      responseSection.hidden = true;
    }

    if (request) {
      requestSection.hidden = false;
      renderHeaderList(requestList, requestCount, request.headers || [], filter);
    } else {
      requestSection.hidden = true;
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;

    if (!activeTab?.id) {
      currentData = { request: null, response: null };
      empty.show(
        t("headersNoActiveTabTitle", undefined, "No active tab"),
        t("headersNoActiveTabDetail", undefined, "Open a web page and try again.")
      );
      emitSummary();
      return;
    }

    try {
      const reqK = requestKey(activeTab.id);
      const resK = responseKey(activeTab.id);
      const stored = await chrome.storage.session.get([reqK, resK]);

      const [request, response] = await matchCaptured(activeTab, [stored[reqK], stored[resK]]);
      currentData = { request, response };
      protocol = "";

      renderData();
      // The user can open the view before the headers are here
      if (isOpen()) refresh();
    } catch (err) {
      console.error("Failed to load headers:", err);
      empty.showError(t("headersLoadFailed", undefined, "Unable to load headers"), err);
      emitSummary();
    }
  }

  // Runs when the view opens, and after the page has loaded again
  async function refresh() {
    const tab = activeTab;
    if (!isHttpUrl(tab?.url) || !currentData.response) return;
    const found = await runInPage(tab, readProtocol).catch(() => "");
    if (activeTab !== tab || !currentData.response) return;
    protocol = found || "";
    renderConnection(currentData.response);
  }

  chrome.tabs.onUpdated.addListener((tabId, { status }) => {
    if (tabId === activeTab?.id && status === "complete" && isOpen()) refresh();
  });

  filterInput.addEventListener("input", () => {
    renderData();
  });

  reloadBtn.addEventListener("click", () =>
    reloadTab(activeTab, { bypassCache: !currentData.response })
  );

  copyBtn.addEventListener("click", () => {
    const payload = {
      url: currentData.response?.url || currentData.request?.url || activeTab?.url,
      request: currentData.request,
      response: currentData.response,
    };
    copyWithFeedback(copyBtn, JSON.stringify(payload, null, 2));
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "session" || !activeTab?.id) return;

    const reqK = requestKey(activeTab.id);
    const resK = responseKey(activeTab.id);
    if (!(reqK in changes) && !(resK in changes)) return;

    (async () => {
      const tab = activeTab;
      if (!tab?.id) return;
      const reqVal = reqK in changes ? (changes[reqK].newValue ?? null) : currentData.request;
      const resVal = resK in changes ? (changes[resK].newValue ?? null) : currentData.response;
      const [request, response] = await matchCaptured(tab, [reqVal, resVal]);
      if (activeTab?.id !== tab.id) return;
      currentData = { request, response };
      protocol = "";
      renderData();
      // A fast page can be complete before its headers arrive here
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current?.status === "complete" && isOpen()) refresh();
    })();
  });

  return { load, refresh };
}
