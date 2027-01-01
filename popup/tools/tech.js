// Tech Stack Detector tool UI module
// Detects frameworks, CMSs, libraries, analytics, CDNs, and server hints from DOM, globals, and HTTP headers.
import { canLookUpNetwork, lookUpNetwork } from "./hosting.js";
import {
  isInjectableUrl,
  loadCapturedResponse,
  matchCaptured,
  responseKey,
  runInPage,
  t,
} from "./shared.js";
import { findEndedSupport } from "./support-dates.js";
import { makeBadge, makeEl, makeListItem, makeNoMatches, reloadTab } from "./ui.js";

// Executed in default ISOLATED world (safe DOM & asset URL checks)
function detectDomInIsolated() {
  const found = [];
  const add = (name, category, detail) => {
    if (!found.some((item) => item.name === name)) {
      found.push({ name, category, detail });
    }
  };
  const body = document.body;
  const isPageNode = (el) => {
    if (!el || !body?.contains(el)) return false;
    if (el.closest?.("[data-pagebench]")) return false;
    if (el.tagName?.includes("-") && el.shadowRoot) return false;
    return true;
  };
  const queryPage = (selector) => {
    if (!body) return null;
    for (const el of body.querySelectorAll(selector)) {
      if (isPageNode(el)) return el;
    }
    return null;
  };

  const metaGen =
    document.querySelector('meta[name="generator"]')?.getAttribute("content")?.trim() || "";
  if (metaGen) {
    if (/wordpress/i.test(metaGen)) add("WordPress", "CMS", metaGen);
    else if (/drupal/i.test(metaGen)) add("Drupal", "CMS", metaGen);
    else if (/typo3/i.test(metaGen)) add("TYPO3", "CMS", metaGen);
    else if (/joomla/i.test(metaGen)) add("Joomla", "CMS", metaGen);
    else if (/astro/i.test(metaGen)) add("Astro", "Framework", metaGen);
    else if (/hugo/i.test(metaGen)) add("Hugo", "Framework", metaGen);
    else if (/gatsby/i.test(metaGen)) add("Gatsby", "Framework", metaGen);
    else if (/wix/i.test(metaGen)) add("Wix", "CMS", metaGen);
    else if (/webflow/i.test(metaGen)) add("Webflow", "CMS", metaGen);
    else if (/shopify/i.test(metaGen)) add("Shopify", "CMS", metaGen);
    else add("Generator", "CMS", metaGen);
  }

  if (isPageNode(document.getElementById("__next")))
    add("Next.js", "Framework", "App / DOM marker");
  if (isPageNode(document.getElementById("__nuxt"))) add("Nuxt", "Framework", "#__nuxt");
  // <app-root> alone proves nothing: every custom element can have this name
  const ngEl = queryPage("[ng-version]");
  if (ngEl) {
    const ngv = ngEl.getAttribute("ng-version");
    add("Angular", "Framework", ngv ? `v${ngv}` : "DOM marker");
  }
  if (body) {
    for (const el of body.querySelectorAll('[class*="svelte-"]')) {
      if (!isPageNode(el)) continue;
      if (typeof el.className === "string" && /\bsvelte-[a-z0-9]{5,10}\b/.test(el.className)) {
        add("Svelte", "Framework", "Class marker");
        break;
      }
    }
  }
  if (queryPage("astro-island")) add("Astro", "Framework", "<astro-island>");
  if (queryPage("[x-data]")) add("Alpine.js", "Library", "[x-data]");
  if (queryPage("[hx-get], [hx-post], [hx-swap]")) add("htmx", "Library", "hx-* attrs");
  if (queryPage("[data-drupal-selector]")) add("Drupal", "CMS", "data-drupal-selector");
  if (document.querySelector('script[src*="cdn.shopify.com"]'))
    add("Shopify", "CMS", "cdn.shopify.com");
  if (document.querySelector("html[data-wf-page], html[data-wf-site]")) {
    add("Webflow", "CMS", "data-wf-page / data-wf-site");
  }

  const urls = [
    ...Array.from(document.querySelectorAll("script[src]"), (s) => s.getAttribute("src") || ""),
    ...Array.from(
      document.querySelectorAll('link[rel~="stylesheet"][href]'),
      (l) => l.getAttribute("href") || ""
    ),
  ]
    .filter((u) => !u.startsWith("chrome-extension://"))
    .join("\n")
    .toLowerCase();

  const urlChecks = [
    ["wp-content/|wp-includes/", "WordPress", "CMS", "Asset path"],
    ["typo3temp/|typo3conf/", "TYPO3", "CMS", "Asset path"],
    ["/sites/default/files/|core/misc/drupal", "Drupal", "CMS", "Asset path"],
    [
      "(?:^|[/_.-])tailwind(?:css)?(?:[._-]|$)",
      "Tailwind CSS",
      "CSS / UI",
      "Stylesheet / class hint",
    ],
    // Many scripts that start an app also have "bootstrap" in their name (consent-bootstrap.js)
    // Each part of the name must match in only one way, or a long name blocks the page
    [
      "(?:^|[/\\n])bootstrap(?:@|[-/]?v?\\d|_barrio|_sass|(?:[.-](?:bundle|min|esm|grid|reboot|utilities|rtl|theme|icons|[a-f][\\da-f]{5,}|v?\\d[\\w.]*(?=-|\\.(?:css|m?js)(?![\\w.]))))*\\.(?:css|m?js)(?![\\w.]))",
      "Bootstrap",
      "CSS / UI",
      "Asset URL",
    ],
    ["(?:^|[/_.-])bulma(?:[._-]|$)", "Bulma", "CSS / UI", "Asset URL"],
    ["fonts\\.googleapis\\.com|fonts\\.gstatic\\.com", "Google Fonts", "Fonts", "Font CDN"],
    ["use\\.typekit\\.net", "Adobe Fonts", "Fonts", "Typekit"],
    ["googletagmanager\\.com/gtm\\.js", "Google Tag Manager", "Analytics", "GTM script"],
    [
      "google-analytics\\.com|googletagmanager\\.com/gtag/js",
      "Google Analytics",
      "Analytics",
      "GA script",
    ],
    ["plausible\\.io", "Plausible", "Analytics", "Privacy analytics"],
    ["(?:^|[/_.-])(?:matomo|piwik)(?:[._-]|$)", "Matomo", "Analytics", "Analytics"],
    ["hotjar\\.com", "Hotjar", "Analytics", "Session heatmaps"],
    ["clarity\\.ms", "Microsoft Clarity", "Analytics", "Heatmaps"],
    ["sentry\\.io|browser\\.sentry-cdn", "Sentry", "Monitoring", "Error tracking"],
    ["js\\.stripe\\.com", "Stripe", "Payments", "Payments SDK"],
    ["consent(?:cdn)?\\.cookiebot\\.(?:com|eu)", "Cookiebot", "Consent", "Asset URL"],
    ["cdn\\.cookielaw\\.org|\\.onetrust\\.com", "OneTrust", "Consent", "Asset URL"],
    ["usercentrics\\.eu", "Usercentrics", "Consent", "Asset URL"],
    ["consentmanager\\.net", "consentmanager", "Consent", "Asset URL"],
    ["/borlabs-cookie/", "Borlabs Cookie", "Consent", "Asset URL"],
    ["/complianz-gdpr", "Complianz", "Consent", "Asset URL"],
    ["cdn-cookieyes\\.com|/cookie-law-info/", "CookieYes", "Consent", "Asset URL"],
    ["sdk\\.privacy-center\\.org", "Didomi", "Consent", "Asset URL"],
    ["iubenda\\.com", "iubenda", "Consent", "Asset URL"],
    ["consent\\.trustarc\\.com", "TrustArc", "Consent", "Asset URL"],
    ["cookiefirst\\.com", "CookieFirst", "Consent", "Asset URL"],
    ["/ccm19", "CCM19", "Consent", "Asset URL"],
    ["(?:^|[/\\n])klaro(?:[./@-]|$)", "Klaro", "Consent", "Asset URL"],
    ["/eu_cookie_compliance/", "EU Cookie Compliance", "Consent", "Asset URL"],
    ["cdn\\.jsdelivr\\.net", "jsDelivr", "CDN", "Asset CDN"],
    ["cdnjs\\.cloudflare\\.com", "cdnjs", "CDN", "Cloudflare CDN"],
    ["unpkg\\.com", "unpkg", "CDN", "npm CDN"],
  ];

  for (const [pattern, name, category, detail] of urlChecks) {
    if (new RegExp(pattern, "i").test(urls)) {
      add(name, category, detail);
    }
  }

  // Consent tools are often part of a joined script, but their banner has a fixed ID or class
  const consentMarkers = [
    ["#CybotCookiebotDialog", "Cookiebot"],
    ["#onetrust-consent-sdk", "OneTrust"],
    ["#usercentrics-root, #usercentrics-cmp-ui", "Usercentrics"],
    ["#cmpbox, #cmpwrapper", "consentmanager"],
    ["#BorlabsCookieBox, #BorlabsDialog", "Borlabs Cookie"],
    ["#cmplz-cookiebanner-container", "Complianz"],
    [".cky-consent-container", "CookieYes"],
    ["#didomi-host", "Didomi"],
    ["#iubenda-cs-banner", "iubenda"],
    ["#klaro", "Klaro"],
    [".eu-cookie-compliance-banner", "EU Cookie Compliance"],
  ];
  for (const [selector, name] of consentMarkers) {
    if (body?.querySelector(selector)) add(name, "Consent", "DOM marker");
  }

  if (!found.some((f) => f.name === "Tailwind CSS")) {
    let hasTwVars = false;
    try {
      const targetStyle = window.getComputedStyle(body || document.documentElement);
      if (
        targetStyle.getPropertyValue("--tw-border-spacing-x") ||
        targetStyle.getPropertyValue("--tw-ring-offset-width") ||
        targetStyle.getPropertyValue("--tw-shadow") ||
        targetStyle.getPropertyValue("--tw-translate-x")
      ) {
        hasTwVars = true;
      }
    } catch {
      // Ignore style read errors
    }

    // Only names that Bootstrap does not have. It uses "px-3", "mx-auto" and "rounded-lg" as well,
    // and since version 6 also prefixes such as "md:".
    const twClass =
      /^(?:[\w-]+:)*(?:flex-col|items-(?:start|center|end)|justify-(?:center|between)|space-[xy]-\d+|font-(?:medium|semibold)|(?:leading|tracking)-[a-z]+|max-w-(?:xs|sm|md|lg|xl|\dxl)|text-(?:xs|sm|base|lg|xl|\dxl)|(?:bg|text|border)-(?:slate|gray|zinc|neutral|stone|blue|red|green|amber|indigo)-\d{2,3})$/;
    const twNames = Array.from(body?.querySelectorAll("[class]") ?? [])
      .filter(isPageNode)
      .slice(0, 120)
      .flatMap((el) => Array.from(el.classList))
      .filter((name) => twClass.test(name));
    const hasTwClasses = new Set(twNames).size >= 3;

    // For sites that use Tailwind only inside their stylesheets (@apply)
    const hasTwStylesheet = () =>
      Array.from(document.styleSheets).some((sheet) => {
        if (!/^https?:/.test(sheet.href ?? "")) return false;
        try {
          return Array.from(sheet.cssRules).some((rule) => rule.cssText.includes("--tw-"));
        } catch {
          // Stylesheets of other origins cannot be read
          return false;
        }
      });

    // Other browser extensions can add their own Tailwind styles to every page, so the variables
    // alone prove nothing
    if (hasTwVars && (hasTwClasses || hasTwStylesheet())) {
      add("Tailwind CSS", "CSS / UI", "CSS variables (--tw-*)");
    } else if (hasTwClasses && twNames.length >= 8) {
      add("Tailwind CSS", "CSS / UI", "Utility class heuristic");
    }
  }

  // Sites often join their CSS into one file, so its name says nothing. Each rule needs several
  // different class names. "variables" are for names that are too general without one of them.
  const cssFrameworks = [
    {
      name: "Bootstrap",
      // Version 5, and version 4. Tailwind has "--breakpoint-sm", but not "--breakpoint-xs".
      variables: ["--bs-body-font-family", "--breakpoint-xs"],
      classes:
        /^(?:col-(?:sm|md|lg|xl|xxl)-\d+|btn-(?:primary|secondary|outline-[a-z]+)|navbar-(?:brand|nav|toggler|expand-[a-z]+)|d-(?:flex|none|(?:sm|md|lg|xl)-[a-z]+)|justify-content-[a-z-]+|align-items-[a-z-]+|text-(?:start|end|(?:md|lg)-[a-z]+)|container-fluid|nav-link|form-control|row|col)$/,
    },
    {
      name: "Bulma",
      variables: ["--bulma-primary"],
      classes:
        /^(?:is-(?:primary|link|info|light|dark|active|fullwidth|half|one-[a-z]+|\d+|size-\d|hidden-[a-z]+)|has-(?:text|background|addons)[a-z-]*|navbar-(?:item|menu|burger|brand)|columns?|hero-body|title|subtitle|section|button)$/,
    },
    { name: "UIkit", classes: /^uk-[a-z]/ },
    { name: "MUI", classes: /^Mui[A-Z][A-Za-z]+-root$/, count: 2 },
    {
      name: "Ant Design",
      classes:
        /^ant-(?:btn|row|col|layout|menu|input|select|form|table|card|modal|tabs|typography|space|flex|dropdown|tag|badge|avatar|tooltip|divider|list|spin|image|carousel|switch|checkbox|radio|picker|pagination|breadcrumb|drawer|app)(?:-[a-z-]+)?$/,
    },
    {
      name: "Angular Material",
      classes:
        /^mat-(?:mdc-[a-z-]+|icon|ripple|toolbar|typography|sidenav(?:-[a-z]+)*|drawer(?:-[a-z]+)*|app-background|button-wrapper|focus-indicator)$/,
    },
    {
      name: "Vuetify",
      marker: ".v-application",
      classes:
        /^v-(?:main|btn|container|row|col|app-bar|toolbar|card|icon|list|layout|theme--[a-z]+|navigation-drawer|footer|application--wrap|application__wrap)$/,
    },
  ];
  const pageClasses = new Set(
    Array.from(body?.querySelectorAll("[class]") ?? [])
      .slice(0, 5000)
      .filter(isPageNode)
      .concat(body ?? [])
      .flatMap((el) => Array.from(el.classList))
  );
  const rootStyle = window.getComputedStyle(document.documentElement);
  for (const { name, variables, marker, classes, count = 3 } of cssFrameworks) {
    if (variables?.every((variable) => !rootStyle.getPropertyValue(variable))) continue;
    if (marker && !queryPage(marker)) continue;
    const names = Array.from(pageClasses).filter((className) => classes.test(className));
    if (names.length >= count) add(name, "CSS / UI", "Class marker");
  }
  // "ui" is only a sign together with the name of a component on the same element
  const semanticParts = "button menu container segment grid form header card dropdown input label"
    .split(" ")
    .filter((part) => queryPage(`.ui.${part}`));
  if (semanticParts.length >= 3) add("Semantic UI / Fomantic UI", "CSS / UI", "Class marker");
  // The script of Foundation adds this element
  if (document.querySelector("head > meta.foundation-mq")) {
    add("Foundation", "CSS / UI", "DOM marker");
  }

  if (document.querySelector('link[rel="manifest"]')) {
    add("Web App Manifest", "PWA", "<link rel='manifest'>");
  }

  return found;
}

// Executed in MAIN world (strictly read-only, per-property try/catch guarded)
// Runs in the page's own JS world, so other extensions' isolated-world content scripts cannot pollute it.
function detectGlobalsInMain() {
  const found = [];
  const add = (name, category, detail) => {
    found.push({ name, category, detail });
  };
  const safeVer = (val) => {
    if (typeof val === "string" || typeof val === "number") return String(val).slice(0, 40);
    return "";
  };
  const isRealGlobal = (val) => {
    if (val == null) return false;
    // Named DOM elements (<h2 id="React">) are exposed on window; reject DOM nodes/collections
    if (typeof Element !== "undefined" && val instanceof Element) return false;
    if (typeof HTMLCollection !== "undefined" && val instanceof HTMLCollection) return false;
    if (typeof NodeList !== "undefined" && val instanceof NodeList) return false;
    return true;
  };
  const probe = (fn) => {
    try {
      fn();
    } catch {
      // Ignore hostile getters / Proxies
    }
  };

  const w = window;
  probe(() => {
    if (isRealGlobal(w.__NEXT_DATA__) && typeof w.__NEXT_DATA__ === "object") {
      add(
        "Next.js",
        "Framework",
        w.__NEXT_DATA__?.buildId ? "Pages Router" : "window.__NEXT_DATA__"
      );
    } else if (Array.isArray(w.__next_f)) {
      add("Next.js", "Framework", "App Router");
    }
  });
  probe(() => {
    if (isRealGlobal(w.__NUXT__) && typeof w.__NUXT__ === "object") {
      add("Nuxt", "Framework", "window.__NUXT__");
    }
  });
  probe(() => {
    const isReactKey = (key) => key.startsWith("__react") || key === "_reactRootContainer";
    // Some pages use React only for single parts, deep in the document
    const allEls = document.getElementsByTagName("*");
    let hasReactKey = false;
    for (let i = 0; i < Math.min(allEls.length, 10_000) && !hasReactKey; i++) {
      hasReactKey = Object.keys(allEls[i]).some(isReactKey);
    }
    const hasReactGlobal =
      isRealGlobal(w.React) &&
      typeof w.React === "object" &&
      (typeof w.React.createElement === "function" || typeof w.React.version === "string");
    if (hasReactGlobal || hasReactKey) {
      const v = hasReactGlobal ? safeVer(w.React?.version) : "";
      add("React", "Framework", v ? `v${v}` : "Global / Fiber");
    }
  });
  probe(() => {
    const vueCandidates = [
      ...Array.from(document.querySelectorAll("[data-v-app], #app, #__nuxt")).slice(0, 8),
      ...Array.from(document.body?.children || []).slice(0, 12),
    ];
    let vueAppVer = "";
    let hasVueMount = false;
    for (const el of vueCandidates) {
      if (el?.__vue_app__) {
        hasVueMount = true;
        vueAppVer = safeVer(el.__vue_app__?.version);
        break;
      }
      if (el?.__vue__) {
        hasVueMount = true;
        vueAppVer = safeVer(el.__vue__.$options?._base?.version);
        break;
      }
    }
    const hasVueGlobal =
      (isRealGlobal(w.Vue) &&
        (typeof w.Vue === "function" ||
          (typeof w.Vue === "object" && typeof w.Vue.version === "string"))) ||
      w.__VUE__ === true;
    if (hasVueGlobal || hasVueMount) {
      const v = (isRealGlobal(w.Vue) ? safeVer(w.Vue?.version) : "") || vueAppVer;
      add("Vue.js", "Framework", v ? `v${v}` : hasVueMount ? "DOM signature" : "Global");
    }
  });
  probe(() => {
    if (isRealGlobal(w.__svelte) && typeof w.__svelte === "object") {
      const vers =
        w.__svelte?.v && typeof w.__svelte.v[Symbol.iterator] === "function"
          ? Array.from(w.__svelte.v)
              .map((v) => `v${safeVer(v)}`)
              .filter((v) => v.length > 1)
          : [];
      add(
        "Svelte",
        "Framework",
        vers.length > 0 ? `window.__svelte (${vers.join(", ")})` : "window.__svelte"
      );
    }
  });
  probe(() => {
    if (isRealGlobal(w.__astro_island)) add("Astro", "Framework", "window.__astro_island");
  });
  probe(() => {
    if (
      isRealGlobal(w.Alpine) &&
      typeof w.Alpine === "object" &&
      typeof w.Alpine.start === "function"
    ) {
      const v = safeVer(w.Alpine?.version);
      add("Alpine.js", "Library", v ? `v${v}` : "Global");
    }
  });
  probe(() => {
    if (isRealGlobal(w.htmx) && typeof w.htmx === "object" && typeof w.htmx.ajax === "function") {
      const v = safeVer(w.htmx?.version);
      add("htmx", "Library", v ? `v${v}` : "Global");
    }
  });
  probe(() => {
    const jqFn =
      (isRealGlobal(w.jQuery) && typeof w.jQuery === "function" && w.jQuery.fn?.jquery) ||
      (isRealGlobal(w.$) && typeof w.$ === "function" && w.$?.fn?.jquery);
    if (jqFn) {
      const v = safeVer(jqFn);
      add("jQuery", "Library", v ? `v${v}` : "Global");
    }
  });
  probe(() => {
    // Version 5 has its own global. Older versions, and version 5 with jQuery, are jQuery plugins.
    const plugins = isRealGlobal(w.jQuery) && typeof w.jQuery === "function" ? w.jQuery.fn : null;
    const parts = ["Tooltip", "Modal", "Collapse"];
    const versions = [
      ...parts.map((part) => w.bootstrap?.[part]?.VERSION),
      ...parts.map((part) => plugins?.[part.toLowerCase()]?.Constructor?.VERSION),
    ];
    const v = safeVer(versions.find((version) => typeof version === "string"));
    if (/^\d+\.\d+/.test(v)) add("Bootstrap", "CSS / UI", `v${v}`);
  });
  probe(() => {
    // Version 5 has "libs", and version 6 has "_plugins"
    const isFoundation =
      isRealGlobal(w.Foundation) && Boolean(w.Foundation._plugins || w.Foundation.libs);
    const v = isFoundation ? safeVer(w.Foundation.version) : "";
    if (/^\d+\.\d+/.test(v)) add("Foundation", "CSS / UI", `v${v}`);
  });
  probe(() => {
    const v = isRealGlobal(w.UIkit) && w.UIkit.util ? safeVer(w.UIkit.version) : "";
    if (/^\d+\.\d+/.test(v)) add("UIkit", "CSS / UI", `v${v}`);
  });
  probe(() => {
    const v = safeVer(isRealGlobal(w.angular) && w.angular.version?.full);
    if (v.startsWith("1.")) add("AngularJS", "Framework", `v${v}`);
  });
  probe(() => {
    if (isRealGlobal(w.gsap) && typeof w.gsap === "object" && typeof w.gsap.to === "function") {
      const v = safeVer(w.gsap.version);
      add("GSAP", "Library", v ? `v${v}` : "Animation");
    }
  });
  probe(() => {
    if (isRealGlobal(w.THREE) && typeof w.THREE === "object" && w.THREE.REVISION) {
      const v = safeVer(w.THREE.REVISION);
      add("Three.js", "Library", v ? `r${v}` : "WebGL");
    }
  });
  probe(() => {
    if (isRealGlobal(w.Drupal) && typeof w.Drupal === "object") {
      add("Drupal", "CMS", "window.Drupal");
    }
  });
  probe(() => {
    if (isRealGlobal(w.Shopify) && typeof w.Shopify === "object") {
      add("Shopify", "CMS", "window.Shopify");
    }
  });
  probe(() => {
    if (navigator.serviceWorker?.controller) add("Service Worker", "PWA", "Active controller");
  });

  return found;
}

const TECH_CATEGORY_KEYS = {
  Library: "techCatLibrary",
  Fonts: "techCatFonts",
  Monitoring: "techCatMonitoring",
  Payments: "techCatPayments",
  Consent: "techCatConsent",
  Other: "commonOther",
};

const TECH_DETAIL_KEYS = {
  "App / DOM marker": "techDetailAppDomMarker",
  "DOM marker": "techDetailDomMarker",
  "DOM signature": "techDetailDomSig",
  "Class marker": "techDetailClassMarker",
  "Asset path": "techDetailAssetPath",
  "Stylesheet / class hint": "techDetailStylesheetHint",
  "Asset URL": "techDetailAssetUrl",
  "GTM script": "techDetailGtmScript",
  "GA script": "techDetailGaScript",
  "Privacy analytics": "techDetailPrivacyAnalytics",
  "Session heatmaps": "techDetailSessionHeatmaps",
  "Error tracking": "techDetailErrorTracking",
  "Payments SDK": "techDetailPaymentsSdk",
  "Utility class heuristic": "techDetailUtilityHeuristic",
  "CSS variables (--tw-*)": "techDetailCssVars",
  "Active controller": "techDetailActiveController",
  "Font CDN": "techDetailFontCdn",
  "Asset CDN": "techDetailAssetCdn",
  "Server header": "techDetailServerHeader",
  "Response header": "techDetailResponseHeader",
  Heatmaps: "techDetailHeatmaps",
  Analytics: "techDetailAnalytics",
  "Cloudflare CDN": "techDetailCloudflareCdn",
  "npm CDN": "techDetailNpmCdn",
  Global: "techDetailGlobal",
  "Global / Fiber": "techDetailGlobalFiber",
  Animation: "techDetailAnimation",
  "CF-Ray present": "techDetailCfRay",
};

function localizeTechCategory(cat) {
  const key = TECH_CATEGORY_KEYS[cat];
  return key ? t(key, undefined, cat) : cat;
}

function localizeTechDetail(detail) {
  const key = TECH_DETAIL_KEYS[detail];
  return key ? t(key, undefined, detail) : detail;
}

function sanitizeDetectedItem(raw) {
  if (!raw || typeof raw !== "object") return null;
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) : "";
  const category = typeof raw.category === "string" ? raw.category.trim().slice(0, 40) : "Other";
  const detail = typeof raw.detail === "string" ? raw.detail.trim().slice(0, 160) : "";
  if (!name) return null;
  const product = /^PHP\//i.test(name) ? "PHP" : name;
  // The detail of Drupal can also be a version of a module or a URL, so it needs the name
  const version = product === "Drupal" ? (/drupal\s+\d+/i.exec(detail)?.[0] ?? "") : detail;
  const isVersion = product === "PHP" || product === "Drupal" || /^v\d/.test(detail);
  return {
    name,
    category: localizeTechCategory(category),
    detail: localizeTechDetail(detail),
    hasVersion: isVersion && /\d/.test(version),
    ended: isVersion ? findEndedSupport(product, version) : null,
  };
}

function describeEnd({ date }) {
  return date
    ? t("techSupportEnded", [date], `The project ended its support on ${date}.`)
    : t("techSupportEndedNoDate", undefined, "The project gives no support for this version.");
}

function detectFromHeaders(headers = []) {
  const map = new Map();
  for (const h of headers) {
    if (!h?.name) continue;
    const k = h.name.toLowerCase();
    map.set(k, map.has(k) ? `${map.get(k)}, ${h.value}` : h.value);
  }

  const out = [];
  const add = (name, category, detail) => {
    if (!out.some((i) => i.name === name)) out.push({ name, category, detail });
  };

  const server = map.get("server");
  if (server) {
    if (/cloudflare/i.test(server)) add("Cloudflare", "CDN", `Server: ${server}`);
    else if (/nginx/i.test(server)) add("nginx", "Server", `Server: ${server}`);
    else if (/apache/i.test(server)) add("Apache", "Server", `Server: ${server}`);
    else if (/vercel/i.test(server)) add("Vercel", "Hosting", `Server: ${server}`);
    else if (/netlify/i.test(server)) add("Netlify", "Hosting", `Server: ${server}`);
    else if (/caddy/i.test(server)) add("Caddy", "Server", `Server: ${server}`);
    else if (/gunicorn|uvicorn|werkzeug/i.test(server)) add(server, "Server", "Python WSGI/ASGI");
    else add(server, "Server", "Server header");
  }

  const powered = map.get("x-powered-by");
  if (powered) add(powered, "Runtime", `X-Powered-By: ${powered}`);

  if (map.has("cf-ray")) add("Cloudflare", "CDN", "CF-Ray present");
  if (map.has("x-vercel-id")) add("Vercel", "Hosting", "X-Vercel-Id");
  if (map.has("x-nf-request-id")) add("Netlify", "Hosting", "X-Nf-Request-Id");
  if (map.has("x-amz-cf-id")) add("AWS CloudFront", "CDN", "X-Amz-Cf-Id");
  if (map.has("x-fastly-request-id")) add("Fastly", "CDN", "X-Fastly-Request-Id");
  const generator = map.get("x-generator") || "";
  if (/drupal/i.test(generator)) add("Drupal", "CMS", generator);
  else if (map.has("x-drupal-cache")) add("Drupal", "CMS", "Response header");
  if (/typo3/i.test(map.get("x-typo3-cache") || map.get("x-generator") || "")) {
    add("TYPO3", "CMS", "Response header");
  }
  if (map.has("x-shopify-stage")) add("Shopify", "CMS", "X-Shopify-Stage");

  return out;
}

function getCountryName(code) {
  try {
    // The language of the texts, which is not always the language of the browser
    const language = chrome.i18n.getMessage("@@ui_locale").replace("_", "-");
    return new Intl.DisplayNames([language], { type: "region" }).of(code);
  } catch {
    return code;
  }
}

// The section with the IP address, the CDN or host from the headers, and the lookup of the operator
function createHostingSection(getTab) {
  const listEl = document.getElementById("hosting-list");
  const noteEl = document.getElementById("hosting-note");
  const lookupEl = document.getElementById("hosting-lookup");
  const lookupBtn = document.getElementById("btn-hosting-lookup");
  const reloadBtn = document.getElementById("btn-hosting-reload");

  // Results since the popup is open, so that a new scan does not need another request
  const networks = new Map();
  let ip = null;
  let services = [];
  let runningIp = null;
  let isReloading = false;
  // True if a reload gave no address, so that another one would not help
  let isReloadUseless = false;

  function addRow(name, ...values) {
    const row = makeEl("div", "header-row");
    const cell = makeEl("div", "header-value header-lines");
    cell.append(...values.map((value) => makeEl("div", "", value)));
    row.append(makeEl("div", "header-name", name), cell);
    listEl.append(row);
  }

  function render(problem = "") {
    const network = networks.get(ip);
    const notes = [];
    const focused = document.activeElement;
    listEl.replaceChildren();

    if (ip) addRow(t("techHostingIp", undefined, "IP address"), ip);
    if (services.length > 0) {
      addRow(
        t("techHostingService", undefined, "CDN or host"),
        ...services.map((service) => service.name)
      );
    }
    if (network?.operators.length > 0) {
      addRow(
        t("techHostingOperator", undefined, "Network operator"),
        ...network.operators.map(({ asn, name }) => (name ? `${name} (AS${asn})` : `AS${asn}`))
      );
    }
    if (network?.range) addRow(t("techHostingRange", undefined, "Address range"), network.range);
    if (network?.countries.length > 0) {
      addRow(
        t("techHostingCountry", undefined, "Country of registration"),
        ...network.countries.map(getCountryName)
      );
    }

    if (isReloading) {
      notes.push(t("techHostingReloading", undefined, "The page reloads…"));
    } else if (isReloadUseless) {
      notes.push(
        getTab()?.frameId > 0
          ? t(
              "techHostingNoIpPreview",
              undefined,
              "Chrome gives no IP address for this page in the Viewport Preview. Exit the preview to see it."
            )
          : t("techHostingNoIpAtAll", undefined, "Chrome gives no IP address for this page.")
      );
    } else if (!ip) {
      notes.push(
        t("techHostingNoIp", undefined, "No IP address recorded. Reload the page to record it.")
      );
    } else if (!canLookUpNetwork(ip)) {
      notes.push(
        t("techHostingPrivate", undefined, "This address is private, so it has no public operator.")
      );
    }
    if (network?.isCdn || services.some((service) => service.category === "CDN")) {
      notes.push(
        t(
          "techHostingCdnNote",
          undefined,
          "The page comes from a CDN or a protection service. The server behind it is not visible."
        )
      );
    }
    if (network?.operators.length === 0) {
      notes.push(
        t("techHostingUnknown", undefined, "RIPEstat knows no network operator for this address.")
      );
    }
    if (network?.countries.length > 0) {
      notes.push(
        t(
          "techHostingCountryNote",
          undefined,
          "The country of registration can differ from the location of the server. Source: RIPEstat."
        )
      );
    }
    if (problem) notes.push(problem);

    listEl.hidden = listEl.childElementCount === 0;
    noteEl.textContent = notes.join(" ");
    noteEl.hidden = notes.length === 0;
    reloadBtn.hidden = Boolean(ip) || isReloadUseless;
    reloadBtn.setAttribute("aria-disabled", String(isReloading));
    lookupEl.hidden = Boolean(network) || !canLookUpNetwork(ip);
    const isRunning = runningIp !== null && runningIp === ip;
    lookupBtn.setAttribute("aria-disabled", String(isRunning));
    lookupBtn.textContent = isRunning
      ? t("techHostingRunning", undefined, "Looking up…")
      : t("techHostingLookup", undefined, "Look up network operator");
    // The result replaces the button that the user clicked
    const isGone =
      (focused === lookupBtn && lookupEl.hidden) || (focused === reloadBtn && reloadBtn.hidden);
    if (isGone && !listEl.hidden) listEl.focus();
  }

  reloadBtn.addEventListener("click", () => {
    if (isReloading) return;
    isReloading = true;
    render();
    reloadTab(getTab(), { bypassCache: true });
  });

  lookupBtn.addEventListener("click", async () => {
    if (runningIp) return;
    const requestedIp = ip;
    runningIp = requestedIp;
    render();
    let problem = "";
    try {
      networks.set(requestedIp, await lookUpNetwork(requestedIp));
    } catch {
      problem = t("techHostingFailed", undefined, "The lookup failed. Try again later.");
    }
    runningIp = null;
    // The page can have another address after a new scan
    render(requestedIp === ip ? problem : "");
  });

  return {
    show(response, headerItems) {
      ip = response?.ip || null;
      isReloadUseless = !ip && (isReloading || isReloadUseless);
      isReloading = false;
      services = headerItems.filter(({ category }) => category === "CDN" || category === "Hosting");
      render();
    },
  };
}

export function createTechDetector(onSummaryChange) {
  const hosting = createHostingSection(() => activeTab);
  const summaryEl = document.getElementById("tech-summary");
  const listEl = document.getElementById("tech-list");
  const refreshBtn = document.getElementById("btn-tech-refresh");
  const emptyEl = document.getElementById("tech-empty");
  const contentWrap = document.getElementById("tech-content");

  let activeTab = null;

  function showEmpty(msg, badgeLabel = "—") {
    contentWrap.hidden = true;
    emptyEl.hidden = false;
    emptyEl.textContent = msg;
    onSummaryChange(badgeLabel, "muted");
  }

  function showUnavailable() {
    showEmpty(
      t("techOpenWebpage", undefined, "Open an http/https webpage to detect its tech stack."),
      t("badgeNA", undefined, "N/A")
    );
  }

  // Only the latest scan can show its result
  let latestScan = 0;

  // After a reload of the Viewport Preview, the frame of the page appears only after a moment.
  // Until the time in waitUntil, a scan that fails starts again.
  async function scan({ waitUntil = 0 } = {}) {
    const scanId = ++latestScan;
    if (!isInjectableUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      showUnavailable();
      return;
    }
    refreshBtn.disabled = false;

    try {
      const [domItems, globalItems] = await Promise.all([
        runInPage(activeTab, detectDomInIsolated),
        runInPage(activeTab, detectGlobalsInMain, { world: "MAIN" }).catch(() => []),
      ]);
      // Chrome runs the functions above late if the page still loads. The headers can come meanwhile.
      const response = await loadCapturedResponse(activeTab);
      if (scanId !== latestScan) return;
      const headerItems = detectFromHeaders(response?.headers || []);
      const rawItems = [
        ...(Array.isArray(globalItems) ? globalItems : []),
        ...(Array.isArray(domItems) ? domItems : []),
        ...headerItems,
      ];

      const merged = new Map();
      for (const raw of rawItems) {
        const item = sanitizeDetectedItem(raw);
        if (!item) continue;
        // Several signs can point to one product. The first one counts, but a version is better.
        const known = merged.get(item.name);
        if (!known || (item.hasVersion && !known.hasVersion)) merged.set(item.name, item);
      }

      const items = Array.from(merged.values()).sort((a, b) => {
        const c = a.category.localeCompare(b.category);
        return c !== 0 ? c : a.name.localeCompare(b.name);
      });

      emptyEl.hidden = true;
      contentWrap.hidden = false;
      hosting.show(response, headerItems);

      listEl.replaceChildren(
        ...items.map((item) =>
          makeListItem({
            title: item.name,
            badges: item.ended
              ? [
                  makeBadge(t("techNoSupport", undefined, "No support"), "warn"),
                  makeBadge(item.category, "info"),
                ]
              : makeBadge(item.category, "info"),
            meta: item.ended ? `${item.detail} · ${describeEnd(item.ended)}` : item.detail,
          })
        )
      );
      if (items.length === 0) {
        listEl.append(
          makeNoMatches(
            t(
              "techNoneDetected",
              undefined,
              "No known frameworks, CMSs, or libraries detected. Reload the page to capture response headers too."
            ),
            "li"
          )
        );
      }
      const count = items.length;
      summaryEl.textContent = t(
        count === 1 ? "techSummaryOne" : "techSummaryMany",
        [String(count)],
        `${count} technolog${count === 1 ? "y" : "ies"} detected from DOM, globals, asset URLs, and response headers.`
      );
      const hasEnded = items.some((item) => item.ended);
      onSummaryChange(String(count), hasEnded ? "warn" : count > 0 ? "ok" : "muted");
    } catch (err) {
      if (scanId !== latestScan) return;
      if (Date.now() < waitUntil) {
        setTimeout(() => {
          if (scanId === latestScan) scan({ waitUntil });
        }, 250);
        return;
      }
      console.error("Tech detector failed:", err);
      showEmpty(t("techUnableInspect", undefined, "Unable to inspect this page."));
    }
  }

  refreshBtn.addEventListener("click", () => scan());

  const isOpen = () => !document.getElementById("view-tech").hidden;

  // The user can open the view before the page is complete, or reload the page while it is open
  chrome.tabs.onUpdated.addListener((tabId, { status }) => {
    if (tabId === activeTab?.id && status === "complete" && isOpen()) {
      scan({ waitUntil: Date.now() + 5000 });
    }
  });

  // The IP address comes shortly after the headers, and sometimes after the page is complete
  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== "session" || !activeTab?.id || !isOpen()) return;
    const tab = activeTab;
    const record = changes[responseKey(tab.id)]?.newValue;
    if (!record?.ip) return;
    const [response] = await matchCaptured(tab, [record]);
    if (response && activeTab?.id === tab.id) {
      hosting.show(response, detectFromHeaders(response.headers));
    }
  });

  return {
    async load(tab) {
      activeTab = tab;
      refreshBtn.disabled = !isInjectableUrl(activeTab?.url);
      if (refreshBtn.disabled) showUnavailable();
      else onSummaryChange(t("badgeDetect", undefined, "Detect"), "muted");
    },
    refresh: scan,
  };
}
