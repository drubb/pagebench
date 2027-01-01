// Shared pure helpers for service worker, popup views, and audit tool modules

export const REDACTED_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
]);

export function isInjectableUrl(url) {
  if (typeof url !== "string" || !url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (!parsed.hostname) return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "chromewebstore.google.com") return false;
    if (host === "chrome.google.com" && parsed.pathname.startsWith("/webstore")) return false;
    if (host === "microsoftedge.microsoft.com" && parsed.pathname.startsWith("/addons")) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isPrivateHostname(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0") return true;

  const isPrivateIpv4Octets = (a, b) => {
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  };

  if (host.includes(":")) {
    if (host === "::1" || host === "::" || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) return true;
    // Link-local (fe80::/10 => fe80..febf) and ULA (fc00::/7 => fc00..fdff)
    if (/^fe[89ab][0-9a-f]:/.test(host) || /^f[cd][0-9a-f]{2}:/.test(host)) return true;
    // IPv4-mapped (::ffff:127.0.0.1) or IPv4-compatible (::127.0.0.1) IPv6 in dotted or hex form (::ffff:7f00:1, ::7f00:1)
    const mappedDotted = /^::(?:ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (mappedDotted) {
      return isPrivateIpv4Octets(Number(mappedDotted[1]), Number(mappedDotted[2]));
    }
    const mappedHex = /^(?:::|(?:0+:){6})(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mappedHex) {
      const hi = Number.parseInt(mappedHex[1], 16);
      return isPrivateIpv4Octets((hi >> 8) & 0xff, hi & 0xff);
    }
    return false;
  }

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    return isPrivateIpv4Octets(Number(ipv4[1]), Number(ipv4[2]));
  }
  return false;
}

// Reserved top-level domains, and domains of tools that point to the own computer
const DEVELOPMENT_DOMAIN =
  /(?:^|\.)(?:local|test|invalid|internal|lan|home\.arpa|ddev\.site|lndo\.site|docksal\.site|localtest\.me|lvh\.me)$/;

// Hosts that only work on the computer or in the network of the developer
export function isDevelopmentHostname(hostname) {
  const host = String(hostname || "")
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host) return false;
  // Names without a dot, such as "http://web/", are never public. IPv6 addresses have colons.
  return isPrivateHostname(host) || DEVELOPMENT_DOMAIN.test(host) || !/[.:]/.test(host);
}

export function sanitizeUrlCredentials(url) {
  if (typeof url !== "string" || !url) return "";
  try {
    const u = new URL(url);
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
    }
    return u.href;
  } catch {
    return url;
  }
}

export function normalizeUrlWithoutHash(url) {
  if (typeof url !== "string" || !url) return "";
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    u.hash = "";
    return u.href;
  } catch {
    return "";
  }
}

export function isMatchingTabUrl(capturedUrl, tabUrl, navigationUrl = "") {
  const a = normalizeUrlWithoutHash(capturedUrl);
  if (!a) return false;
  const b = normalizeUrlWithoutHash(tabUrl);
  if (b && a === b) return true;
  if (navigationUrl) {
    const c = normalizeUrlWithoutHash(navigationUrl);
    if (c && a === c) return true;
  }
  return false;
}

// --- Keys in chrome.storage.session. The number at the end is the tab ID. ---

export function requestKey(tabId) {
  return `req:${tabId}`;
}

export function responseKey(tabId) {
  return `res:${tabId}`;
}

export function toolStateKey(tool, tabId) {
  return `${tool}:${tabId}`;
}

// --- Page overlays ---

// prefix: first part of the message types, such as ARIA_SET_ENABLED.
// options: first part of the storage key, for overlays that keep options per tab.
export const OVERLAYS = {
  aria: { file: "content/aria-landmarks.js", prefix: "ARIA" },
  img: { file: "content/image-inspector.js", prefix: "IMG" },
  hf: { file: "content/heading-focus.js", prefix: "HF", options: "hfOpts" },
  form: { file: "content/form-inspector.js", prefix: "FORM" },
  contrast: { file: "content/contrast-checker.js", prefix: "CC" },
  links: { file: "content/link-inspector.js", prefix: "LINKS" },
  html: { file: "content/html-inspector.js", prefix: "HTML", options: "htmlOpts" },
  box: { file: "content/box-model.js", prefix: "BOX" },
  overflow: { file: "content/overflow-finder.js", prefix: "OV" },
  magnifier: { file: "content/magnifier.js", prefix: "MAG", options: "magOpts" },
  measure: { file: "content/measure-tool.js", prefix: "MEASURE" },
  grid: { file: "content/grid-guide.js", prefix: "GRID", options: "gridOpts" },
  touch: { file: "content/touch-targets.js", prefix: "TT" },
  zindex: { file: "content/zindex-inspector.js", prefix: "ZI" },
};

export function overlayOptionsKey(tool, tabId) {
  return `${OVERLAYS[tool].options}:${tabId}`;
}

// --- Scripts in the inspected page ---

// Injection target for a tab. In the viewport preview, tab.frameId is the previewed page.
export function frameTarget(tab) {
  return tab.frameId > 0 ? { tabId: tab.id, frameIds: [tab.frameId] } : { tabId: tab.id };
}

// Runs a self-contained function in the page. The result is undefined if the function throws there.
export async function runInPage(tab, func, options = {}) {
  const [injection] = await chrome.scripting.executeScript({
    target: frameTarget(tab),
    func,
    ...options,
  });
  return injection?.result;
}

// Makes window.__pageBenchShared available to the functions that runInPage() starts
export async function injectPageHelpers(tab) {
  await chrome.scripting.executeScript({
    target: frameTarget(tab),
    files: ["content/overlay-shared.js"],
  });
}

// Scrolls to an element that an audit has marked, and shows a frame around it
export async function highlightInPage(tab, selector, color) {
  if (!tab?.id) return;
  try {
    await injectPageHelpers(tab);
    await runInPage(
      tab,
      (sel, frameColor) =>
        window.__pageBenchShared.flashElement(document.querySelector(sel), frameColor),
      { args: [selector, color] }
    );
  } catch (err) {
    console.debug("Failed to highlight an element:", err);
  }
}

export async function getDocumentNavigationUrl(tab) {
  if (typeof tab?.id !== "number" || tab.id < 0) return "";
  try {
    const results = await chrome.scripting.executeScript({
      target: frameTarget(tab),
      injectImmediately: true,
      func: () => {
        try {
          const nav = performance.getEntriesByType("navigation")?.[0];
          return nav?.name || window.location.href || "";
        } catch {
          return window.location.href || "";
        }
      },
    });
    return typeof results?.[0]?.result === "string" ? results[0].result : "";
  } catch {
    return "";
  }
}

// Keeps the captured requests and responses that belong to the page in the tab. Others become null.
export async function matchCaptured(tab, records) {
  const needsNavigationUrl = records.some((rec) => rec && !isMatchingTabUrl(rec.url, tab.url));
  const navigationUrl = needsNavigationUrl ? await getDocumentNavigationUrl(tab) : "";
  return records.map((rec) =>
    rec && isMatchingTabUrl(rec.url, tab.url, navigationUrl) ? rec : null
  );
}

// Main response of the page with its headers, or null if the worker did not capture it
export async function loadCapturedResponse(tab) {
  const key = responseKey(tab.id);
  const stored = await chrome.storage.session.get(key);
  const [response] = await matchCaptured(tab, [stored[key]]);
  return response;
}

// Grade of an audit from its checks (status: pass, warn, fail or info)
export function formatDurationSec(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "0s";
  if (sec < 60) return `${Math.round(sec)}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  const days = Math.round(sec / 86400);
  if (days >= 365) return `${Math.round(days / 30)}mo`;
  return `${days}d`;
}

export function computeGrade(checks) {
  let score = 100;
  for (const { status, weight = 15 } of checks) {
    if (status === "fail") score -= weight;
    else if (status === "warn") score -= Math.round(weight / 2);
  }
  score = Math.max(0, score);
  if (score >= 95) return { grade: "A+", score, variant: "ok" };
  if (score >= 85) return { grade: "A", score, variant: "ok" };
  if (score >= 70) return { grade: "B", score, variant: "info" };
  if (score >= 55) return { grade: "C", score, variant: "warn" };
  if (score >= 40) return { grade: "D", score, variant: "warn" };
  return { grade: "F", score, variant: "err" };
}

export function countByStatus(checks) {
  const count = (status) => checks.filter((c) => c.status === status).length;
  return { pass: count("pass"), warn: count("warn"), fail: count("fail") };
}

export function cookieAppliesToHost(cookie, host) {
  const cDomain = String(cookie?.domain || "")
    .trim()
    .toLowerCase();
  const h = String(host || "")
    .trim()
    .toLowerCase();
  if (!cDomain || !h) return false;
  if (cookie.hostOnly || !cDomain.startsWith(".")) {
    return cDomain.replace(/^\./, "") === h;
  }
  const bare = cDomain.slice(1);
  return h === bare || h.endsWith(`.${bare}`);
}

// Cookie store of the inspected tab. Incognito windows have a store of their own, but the popup
// runs in the normal profile, so getAll() without a storeId would read the normal cookies.
// SVG and XML documents have no HTML root element, so the overlays cannot work there.
// If a busy page does not answer in time, it counts as HTML.
export async function isHtmlDocument(tab, timeoutMs = 500) {
  const { promise: timeout, resolve } = Promise.withResolvers();
  const timer = setTimeout(resolve, timeoutMs, true);
  const check = async () => {
    try {
      const [injection] = await chrome.scripting.executeScript({
        target: frameTarget(tab),
        injectImmediately: true,
        func: () =>
          !document.documentElement || document.documentElement instanceof HTMLHtmlElement,
      });
      return injection?.result !== false;
    } catch {
      return true;
    }
  };
  const isHtml = await Promise.race([check(), timeout]);
  clearTimeout(timer);
  return isHtml;
}

export async function getTabCookieStoreId(tab) {
  const stores = await chrome.cookies.getAllCookieStores();
  const store = stores.find((s) => s.tabIds.includes(tab?.id));
  if (!store) {
    throw new Error(
      t("commonNoCookieStore", undefined, "The cookies of this tab are not readable.")
    );
  }
  return store.id;
}

// Second-level names that are public suffixes under a country domain, from the ICANN section of the
// Public Suffix List. "com: uy" means that com.uy is a suffix, so shop.com.uy is a site.
const COUNTRY_SECOND_LEVELS = {
  com:
    "ac af ag ai al am ar au aw az ba bb bd bh bi bj bm bn bo br bs bt by bz ci cm cn co " +
    "cu cv cw cy dm do dz ec ee eg es et fj fm fr ge gh gi gl gn gp gr gt gu gy hk hn hr " +
    "ht im in io iq jo kg ki km kp kw ky kz la lb lc lk lr lv ly mg mk ml mo ms mt mu mv " +
    "mw mx my na nf ng ni nr om pa pe pf ph pk pl pr ps pt py qa re ro sa sb sc sd sg sh " +
    "sl sn so ss st sv sy tj tm tn to tr tt tw ua ug uy uz vc ve vi vn vu ws ye zm",
  co:
    "ae ag am ao at az bb bd bi bj bw bz ci cl cm cr dm gg gl gy hu id il im in io ir it " +
    "je jp ke kr lc ls ma me mg mu mw mz na ni nz om pn rs rw ss st sz th tj tm tt tz ug " +
    "uk us uz ve vi za zm zw",
  org:
    "ac ae af ag ai al am ao ar au az ba bb bd bh bi bj bm bn bo br bs bt bw bz ci cn co " +
    "cu cv cw cy dm do dz ec ee eg es et fj fm ge gg gh gi gl gn gp gr gt gu gy hk hn ht " +
    "hu il im in io iq ir je jo kg ki km kn kp kw ky kz la lb lc lk lr ls lv ly ma me mg " +
    "mk ml mn mo ms mt mu mv mw mx my mz na ng ni nr nz om pa pe pf ph pk pl pn pr ps pt " +
    "py qa ro rs rw sa sb sc sd se sg sh sk sl sn so ss st sv sy sz tj tm tn to tr tt tw " +
    "ua ug uk uy uz vc ve vi vn vu ws ye za zm zw",
  net:
    "ac ae af ag ai al am ar au az ba bb bd bh bj bm bn bo br bs bt bw bz ci cm cn co cu " +
    "cv cw cy dm do dz ec eg et fj fm ge gg gh gl gn gp gr gt gu gy hk hn ht id il im in " +
    "io iq ir je jo kg ki kn kw ky kz la lb lc lk lr ls lv ly ma me mk ml mo ms mt mu mv " +
    "mw mx my mz na nf ng ni nr nz om pa pe ph pk pl pn pr ps pt py qa rw sa sb sc sd sg " +
    "sh sl so ss st sy th tj tm tn to tr tt tw ua uk uy uz vc ve vi vn vu ws ye za zm",
  edu:
    "ac af al ao ar au az ba bb bd bh bi bj bm bn bo br bs bt bz ci cn co cu cv cw dm do " +
    "dz ec ee eg es et fj fm gd ge gh gi gl gn gp gr gt gu gy hk hn ht in io iq it jo kg " +
    "ki km kn kp kw ky kz la lb lc lk lr ls lv ly me mg mk ml mn mo ms mt mv mw mx my mz " +
    "ng ni nr om pa pe pf ph pk pl pn pr ps pt py qa rs sa sb sc sd sg sl sn so ss st sv " +
    "sy tj tm to tr tt tw ua ug uy vc ve vg vn vu ws ye za zm",
  gov:
    "ac ae af al ao ar as au az ba bb bd bf bh bm bn br bs bt bw by bz cd cl cm cn co cx " +
    "cy cz dm do dz ec ee eg et fj gd ge gh gi gn gr gu gy hk ie il in io iq ir it jo kg " +
    "ki km kn kp kw kz la lb lc lk lr ls lt lv ly ma me mg mk ml mn mo mr ms mu mv mw my " +
    "mz na ng nr om ph pk pl pn pr ps pt pw py qa rs rw sa sb sc sd sg sh sl so ss sx sy " +
    "tj tl tm tn to tr tt tw ua ug uk vc ve vn ws ye za zm zw",
  gob: "ar bo cl cu do ec es gt hn mx ni pa pe pk sv ve",
  mil:
    "ac ae al ar az ba bd bo br by cl cn co cy do ec eg fj gh gt hn id in io iq jo kg km " +
    "kr kz lv mg mv my mz ng ni no nz pe ph pl py qa rw sh st sy tj tm to tr tt tw tz ug " +
    "uy vc ve ye za zm zw",
  ac:
    "ae at bd be bw ci cn cr cy eg fj gn id il im in ir jp ke kr lk ls ma me ml mu mw mz " +
    "ni nz pa pk pr rs rw se sz th tj tz ug uk vn za zm zw",
  or: "at bi ci cr id it jp ke kr mu th tz ug us",
  ne: "jp ke kr tz ug us",
  go: "ci cr id it jp ke kr th tj tz ug",
  info:
    "az bb bd bj bo ec eg et fj gu ht hu in ke ki la ls ml mv nf ni nr pl pr ro sd tn tr " +
    "tt tz ve vn zm",
  biz: "az bb cy et fj gh id in ki ls mv mw my ni nr pk pl pr ss tj tr tt vn zm",
  web: "bo do gu id lk nf ni pk tj tr ve za",
  nom: "ag co es fr io km mg nc ni pa pe pl ro tm ve za",
  name: "az eg et fj hr mk mv my ng pr qa tj tr tt vn",
  pro: "az br cy ec fj ht in mv om pr tt vn",
  sch: "ae bd id ir jo lk ly ng qa sa ss zm",
  id: "au bd cv fj ir lv ly us vn",
  in: "ni rs th ua us",
};

const COMPACT_PUBLIC_SUFFIXES = new Set([
  ...Object.entries(COUNTRY_SECOND_LEVELS).flatMap(([name, countries]) =>
    countries.split(" ").map((country) => `${name}.${country}`)
  ),
  // Other multi-part country suffixes
  "me.uk",
  "ltd.uk",
  "plc.uk",
  "gv.at",
  "gouv.fr",
  "govt.nz",
  "com.de",
  "ab.ca",
  "bc.ca",
  "gc.ca",
  "mb.ca",
  "nb.ca",
  "nf.ca",
  "nl.ca",
  "ns.ca",
  "nt.ca",
  "nu.ca",
  "on.ca",
  "pe.ca",
  "qc.ca",
  "sk.ca",
  "yk.ca",
  "gub.uy",
  "nhs.uk",
  "police.uk",
  "asn.au",
  "ed.jp",
  "gr.jp",
  "lg.jp",
  "ad.jp",
  "pe.kr",
  "re.kr",
  "geek.nz",
  "gen.nz",
  "kiwi.nz",
  "maori.nz",
  "school.nz",
  "muni.il",
  "k12.il",
  "firm.in",
  "gen.in",
  "ind.in",
  "nic.in",
  "res.in",
  "bel.tr",
  "k12.tr",
  "gen.tr",
  "mi.th",
  "desa.id",
  "asso.fr",
  "waw.pl",
  "law.za",
  "school.za",
  "gouv.sn",
  "gouv.ci",
  "gouv.ml",
  "blog.br",
  "eco.br",
  "ind.br",
  "med.br",
  "art.br",
  "adv.br",
  // Verified PSL PRIVATE hosting suffixes (2-part and 3-part)
  "github.io",
  "gitlab.io",
  "vercel.app",
  "netlify.app",
  "pages.dev",
  "workers.dev",
  "web.app",
  "firebaseapp.com",
  "herokuapp.com",
  "appspot.com",
  "up.railway.app",
  "fly.dev",
  "onrender.com",
  "azurewebsites.net",
  "pythonanywhere.com",
  "ngrok-free.app",
  "trycloudflare.com",
  "cloudfront.net",
  "s3.amazonaws.com",
  "compute.amazonaws.com",
  "elb.amazonaws.com",
  "azurestaticapps.net",
  "deno.dev",
  "repl.co",
  "bitbucket.io",
  "blogspot.com",
  "myshopify.com",
  "wixsite.com",
  "webflow.io",
  "notion.site",
  "eu.org",
]);

// Wildcard PSL suffixes (e.g. *.run.app, *.replit.dev) where <any-label>.<suffix> is itself a public suffix
const WILDCARD_PUBLIC_SUFFIXES = new Set([
  "run.app",
  "replit.dev",
  "sch.uk",
  "nom.br",
  "ck",
  "er",
  "fk",
  "jm",
  "kh",
  "mm",
  "np",
  "pg",
]);

function isIpLiteral(host) {
  if (!host) return false;
  if (host.includes(":")) return true;
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

export function getSiteDomain(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/^\.+/, "")
    .replace(/\.+$/, "");
  if (!host) return "";
  if (host === "localhost" || isIpLiteral(host)) return host;
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;
  // Wildcard PSL suffixes (e.g. *.run.app -> my-app.a.run.app is its own site)
  for (let baseLen = Math.min(2, parts.length - 2); baseLen >= 1; baseLen--) {
    const base = parts.slice(parts.length - baseLen).join(".");
    if (WILDCARD_PUBLIC_SUFFIXES.has(base)) {
      const suffixLen = baseLen + 1;
      if (parts.length <= suffixLen) return host;
      return parts.slice(parts.length - suffixLen - 1).join(".");
    }
  }
  // Longest-match lookup against known multi-part public suffixes
  for (let suffixLen = Math.min(3, parts.length - 1); suffixLen >= 2; suffixLen--) {
    const candidate = parts.slice(parts.length - suffixLen).join(".");
    if (COMPACT_PUBLIC_SUFFIXES.has(candidate)) {
      return parts.slice(parts.length - suffixLen - 1).join(".");
    }
  }
  return `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
}

export function formatBytes(bytes, zeroFallback = "0 B") {
  if (!Number.isFinite(bytes) || bytes <= 0) return zeroFallback;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function isAllowedImageFetchTarget(targetUrl, pageUrl) {
  try {
    const target = new URL(targetUrl);
    if (target.protocol !== "http:" && target.protocol !== "https:") return false;
    if (!target.hostname) return false;
    if (isPrivateHostname(target.hostname)) {
      if (!pageUrl) return false;
      const page = new URL(pageUrl);
      return isPrivateHostname(page.hostname);
    }
    return true;
  } catch {
    return false;
  }
}

const FILE_FETCH_TIMEOUT_MS = 3500;

// Loads a text file that the page already uses, from the browser cache if possible. Returns null for
// a file that is not available, has another type, or is on a private host that the page is not on.
export async function fetchPageFile(url, pageUrl, contentType) {
  if (!isAllowedImageFetchTarget(url, pageUrl)) return null;
  try {
    const res = await fetch(url, {
      cache: "force-cache",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(FILE_FETCH_TIMEOUT_MS),
    });
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.ok || !type.startsWith(contentType)) return null;
    if (!isAllowedImageFetchTarget(res.url, pageUrl)) return null;
    return { url: res.url, text: await res.text() };
  } catch {
    return null;
  }
}

const MAX_CSS_FETCHES = 20;

// Loads stylesheets that the page itself cannot read (other origin, no CORS), and their imports.
// isComplete is false if one of them is missing.
export async function fetchStylesheets(urls, pageUrl) {
  const sheets = [];
  const seen = new Set();
  let isComplete = true;

  const visit = async (url) => {
    if (seen.has(url)) return;
    if (seen.size >= MAX_CSS_FETCHES) {
      isComplete = false;
      return;
    }
    seen.add(url);
    const file = await fetchPageFile(url, pageUrl, "text/css");
    if (!file) {
      isComplete = false;
      return;
    }
    try {
      const css = file.text.replace(/\/\*[\s\S]*?\*\//g, "");
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      sheets.push({ url, sheet });
      // Constructed stylesheets ignore @import
      const imports = css.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"'\s);]+))/gi);
      await Promise.all(
        Array.from(imports, (m) => visit(new URL(m[1] ?? m[2] ?? m[3], file.url).href))
      );
    } catch {
      isComplete = false;
    }
  };

  await Promise.all(urls.map(visit));
  return { sheets, isComplete };
}

export function normalizeHeaders(headers = []) {
  return headers.map(({ name, value, binaryValue }) => {
    const lower = typeof name === "string" ? name.toLowerCase() : "";
    if (REDACTED_HEADERS.has(lower)) {
      return { name, value: "[redacted]" };
    }
    return {
      name,
      value: value ?? (binaryValue ? "[binary value]" : ""),
    };
  });
}

export function isThirdPartyHost(entryHost, tabHost) {
  const entrySite = getSiteDomain(entryHost);
  const tabSite = getSiteDomain(tabHost);
  if (!entrySite || !tabSite) return false;
  return entrySite !== tabSite;
}

export function parseStrictContentLength(headerVal) {
  if (typeof headerVal !== "string") return NaN;
  const trimmed = headerVal.trim();
  if (!/^\d+$/.test(trimmed)) return NaN;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : NaN;
}

export function t(key, substitutions, fallback = "") {
  try {
    const msg = globalThis.chrome?.i18n?.getMessage?.(key, substitutions);
    if (msg) return msg;
  } catch {
    // Ignore when running outside extension context (e.g. unit tests)
  }
  return fallback || key;
}

// Text with a number: uses the message <key>One for 1 and <key>Many for all other numbers
export function tCount(key, count, one, many, substitutions = [String(count)]) {
  return count === 1 ? t(`${key}One`, substitutions, one) : t(`${key}Many`, substitutions, many);
}

export function applyI18n(root = document) {
  if (!root) return;
  try {
    const uiLang = globalThis.chrome?.i18n?.getUILanguage?.();
    if (uiLang && root === document && document.documentElement) {
      document.documentElement.lang = uiLang.replace("_", "-");
    }
  } catch {
    // Ignore outside extension context
  }

  for (const el of root.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    if (!key) continue;
    const msg = t(key, undefined, el.textContent || "");
    if (msg) el.textContent = msg;
  }
  for (const el of root.querySelectorAll("[data-i18n-placeholder]")) {
    const key = el.getAttribute("data-i18n-placeholder");
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute("placeholder") || "");
    if (msg) el.setAttribute("placeholder", msg);
  }
  for (const el of root.querySelectorAll("[data-i18n-title]")) {
    const key = el.getAttribute("data-i18n-title");
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute("title") || "");
    if (msg) el.setAttribute("title", msg);
  }
  for (const el of root.querySelectorAll("[data-i18n-aria-label]")) {
    const key = el.getAttribute("data-i18n-aria-label");
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute("aria-label") || "");
    if (msg) el.setAttribute("aria-label", msg);
  }
  for (const el of root.querySelectorAll("[data-i18n-label]")) {
    const key = el.getAttribute("data-i18n-label");
    if (!key) continue;
    const msg = t(key, undefined, el.getAttribute("label") || "");
    if (msg) el.setAttribute("label", msg);
  }
}

export function sortToolGrids(root = document, locale) {
  if (!root) return;
  const lang = locale || root.documentElement?.lang || undefined;
  const collator = new Intl.Collator(lang, { sensitivity: "base", numeric: true });
  for (const grid of root.querySelectorAll(".tool-grid")) {
    const items = Array.from(grid.children).filter((el) => el.matches(".tool-card"));
    if (items.length < 2) continue;
    items.sort((a, b) => {
      const nameA = a.querySelector(".tool-name")?.textContent?.trim() || "";
      const nameB = b.querySelector(".tool-name")?.textContent?.trim() || "";
      return collator.compare(nameA, nameB);
    });
    grid.append(...items);
  }
}

export async function hasOptionalPermission(permission) {
  try {
    return await chrome.permissions.contains({ permissions: [permission] });
  } catch {
    return false;
  }
}

export function wireTablistKeyboard(tablistEl) {
  if (!tablistEl) return;
  const getTabs = () => Array.from(tablistEl.querySelectorAll('[role="tab"]'));

  function syncTabindex() {
    const tabs = getTabs();
    const active = tabs.find((t) => t.getAttribute("aria-selected") === "true") || tabs[0];
    for (const tab of tabs) {
      tab.tabIndex = tab === active ? 0 : -1;
    }
  }

  syncTabindex();
  tablistEl.addEventListener("click", () => requestAnimationFrame(syncTabindex));
  tablistEl.addEventListener("keydown", (e) => {
    const tabs = getTabs();
    if (tabs.length === 0) return;
    const idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;

    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    else return;

    e.preventDefault();
    tabs[next].focus();
    tabs[next].click();
    syncTabindex();
  });
}

export const VIEWPORT_PRESETS = Object.freeze([
  Object.freeze({
    id: "phone-sm",
    group: "phone",
    labelKey: "vpPhoneSm",
    width: 320,
    height: 568,
  }),
  Object.freeze({
    id: "phone-compact",
    group: "phone",
    labelKey: "vpPhoneCompact",
    width: 375,
    height: 667,
  }),
  Object.freeze({
    id: "phone-std",
    group: "phone",
    labelKey: "vpPhoneStd",
    width: 390,
    height: 844,
  }),
  Object.freeze({
    id: "phone-lg",
    group: "phone",
    labelKey: "vpPhoneLg",
    width: 430,
    height: 932,
  }),
  Object.freeze({
    id: "tablet-sm",
    group: "tablet",
    labelKey: "vpTabletSm",
    width: 768,
    height: 1024,
  }),
  Object.freeze({
    id: "tablet-md",
    group: "tablet",
    labelKey: "vpTabletMd",
    width: 820,
    height: 1180,
  }),
  Object.freeze({
    id: "tablet-lg",
    group: "tablet",
    labelKey: "vpTabletLg",
    width: 1024,
    height: 1366,
  }),
  Object.freeze({
    id: "desktop-sm",
    group: "desktop",
    labelKey: "vpDesktopSm",
    width: 1280,
    height: 800,
  }),
  Object.freeze({
    id: "desktop-std",
    group: "desktop",
    labelKey: "vpDesktopStd",
    width: 1440,
    height: 900,
  }),
  Object.freeze({
    id: "desktop-fhd",
    group: "desktop",
    labelKey: "vpDesktopFhd",
    width: 1920,
    height: 1080,
  }),
  Object.freeze({
    id: "desktop-wide",
    group: "desktop",
    labelKey: "vpDesktopWide",
    width: 2560,
    height: 1440,
  }),
]);

export function getViewportPreset(presetId) {
  if (typeof presetId !== "string" || !presetId) return null;
  return VIEWPORT_PRESETS.find((p) => p.id === presetId) ?? null;
}

export const VIEWPORT_CUSTOM_ID = "custom";
export const VIEWPORT_SIZE_MIN = 200;
export const VIEWPORT_SIZE_MAX = 4000;

export function clampViewportSize(value, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(VIEWPORT_SIZE_MAX, Math.max(VIEWPORT_SIZE_MIN, n));
}

// Resolves a preset ID or a custom size to CSS pixels. Only the size of the frame changes:
// pixel ratio, touch input and user agent stay those of the desktop browser.
export function resolveViewport({ presetId, rotated = false, width, height } = {}) {
  if (presetId === VIEWPORT_CUSTOM_ID) {
    const w = clampViewportSize(width, 360);
    const h = clampViewportSize(height, 800);
    const shortSide = Math.min(w, h);
    const group = shortSide < 600 ? "phone" : w < 1200 ? "tablet" : "desktop";
    return { presetId, group, rotated: false, width: w, height: h };
  }
  const preset = getViewportPreset(presetId);
  if (!preset) return null;
  const isRotated = Boolean(rotated);
  return {
    presetId: preset.id,
    group: preset.group,
    rotated: isRotated,
    width: isRotated ? preset.height : preset.width,
    height: isRotated ? preset.width : preset.height,
  };
}
