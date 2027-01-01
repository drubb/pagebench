// Security & CSP Quick Audit tool UI module
// Reuses captured main_frame response headers from chrome.storage.session
// plus live mixed-content checks and optional cookie flag checks.
import { checkSecurityTxt } from "./security-txt.js";
import {
  computeGrade,
  countByStatus,
  formatDurationSec,
  getTabCookieStoreId,
  hasOptionalPermission,
  isInjectableUrl as isHttpUrl,
  isThirdPartyHost,
  loadCapturedResponse,
  matchCaptured,
  responseKey,
  runInPage,
  t,
} from "./shared.js";
import { describeNoFile } from "./site-files-view.js";
import {
  cappedListText,
  createEmptyState,
  createSummary,
  makeDetailsRow,
  makeEl,
  makeGrantCookiesButton,
  makePre,
  makeStatusBadge,
  reloadTab,
} from "./ui.js";

const MAX_SECURITY_TXT_LENGTH = 4000;

function parseCspDirectives(policy) {
  const map = new Map();
  for (const part of String(policy || "").split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);
    const name = tokens[0].toLowerCase();
    if (!map.has(name)) {
      map.set(name, tokens.slice(1));
    }
  }
  return map;
}

function parseCspPolicies(headers) {
  const values = getHeaderValues(headers, "content-security-policy");
  const policies = [];
  for (const raw of values) {
    for (const part of String(raw || "").split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      policies.push(parseCspDirectives(trimmed));
    }
  }
  return policies;
}

const KNOWN_REFERRER_POLICIES = new Set([
  "no-referrer",
  "no-referrer-when-downgrade",
  "origin",
  "origin-when-cross-origin",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
  "unsafe-url",
]);

const SAFE_REFERRER_POLICIES = new Set([
  "no-referrer",
  "same-origin",
  "strict-origin",
  "strict-origin-when-cross-origin",
  "origin-when-cross-origin",
  "origin",
]);

const SAFE_COOP_VALUES = new Set([
  "same-origin",
  "same-origin-allow-popups",
  "noopener-allow-popups",
]);

// Login and session cookies whose names have none of the usual words: TYPO3 (fe_typo_user),
// Drupal (SESS or SSESS and a hash), and WordPress (wordpress_logged_in_ and a hash)
const CMS_SESSION_COOKIE =
  /(?:^|[_.-])(?:[bf]e_typo_user|s?sess[0-9a-f]{32}|wordpress_(?:(?:logged_in|sec)_)?[0-9a-f]{32})$/i;

export function isSessionLikeCookieName(name) {
  const n = String(name || "").trim();
  if (!n) return false;
  if (CMS_SESSION_COOKIE.test(n)) return true;
  const split = n.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  if (/(?:^|[_.-])(?:x?srf|csrf)(?:$|[_.-])/i.test(split)) return false;
  return /(?:^|[_.-])(?:sess(?:ion)?|auth|token|jwt|sid|sessionid|jsessionid|phpsessid|aspsessionid[a-z0-9]*)(?:$|[_.-])/i.test(
    split
  );
}

function isWildcardOrUnsafeScriptToken(tok, ignoreSchemeAndHost) {
  if (ignoreSchemeAndHost) return false;
  if (tok === "data:" || tok === "blob:" || tok === "http:" || tok === "https:") {
    return true;
  }
  return /^(?:https?:\/\/)?\*(?::\d+|:\*)?(?:\/.*)?$/.test(tok);
}

function hasNonceOrHashToken(lowerTokens) {
  return lowerTokens.some(
    (tok) =>
      tok.startsWith("'nonce-") ||
      tok.startsWith("'sha256-") ||
      tok.startsWith("'sha384-") ||
      tok.startsWith("'sha512-")
  );
}

// Returns what one policy allows, as a set of codes, or null if it does not limit scripts
function evaluateScriptPolicy(directives) {
  const evalTokens = directives.get("script-src") || directives.get("default-src") || null;
  const elemTokens =
    directives.get("script-src-elem") ||
    directives.get("script-src") ||
    directives.get("default-src") ||
    null;
  const attrTokens =
    directives.get("script-src-attr") ||
    directives.get("script-src") ||
    directives.get("default-src") ||
    null;

  if (!elemTokens && !evalTokens && !attrTokens) return null;

  const allowed = new Set();

  // Inline scripts in <script> elements (script-src-elem -> script-src -> default-src)
  if (elemTokens && elemTokens.length > 0) {
    const elemLower = elemTokens.map((tok) => tok.toLowerCase());
    const elemStrictDynamic = elemLower.includes("'strict-dynamic'");
    const elemNonceOrHash = hasNonceOrHashToken(elemLower);
    if (elemLower.includes("'unsafe-inline'") && !(elemStrictDynamic || elemNonceOrHash)) {
      allowed.add("inlineElement");
    }
    if (elemLower.some((tok) => isWildcardOrUnsafeScriptToken(tok, elemStrictDynamic))) {
      allowed.add("wildcard");
    }
  }

  // Inline event handlers (script-src-attr -> script-src -> default-src)
  if (attrTokens && attrTokens.length > 0) {
    const attrLower = attrTokens.map((tok) => tok.toLowerCase());
    const attrStrictDynamic = attrLower.includes("'strict-dynamic'");
    const attrNonceOrHash = hasNonceOrHashToken(attrLower);
    if (attrLower.includes("'unsafe-inline'") && !(attrStrictDynamic || attrNonceOrHash)) {
      allowed.add("inlineHandler");
    }
  }

  // Dynamic code evaluation is governed by script-src -> default-src (never script-src-elem)
  if (evalTokens && evalTokens.length > 0) {
    const evalLower = evalTokens.map((tok) => tok.toLowerCase());
    if (evalLower.includes("'unsafe-eval'")) {
      allowed.add("eval");
    }
  }

  return allowed;
}

// The browser runs a script only if every policy allows it
function describeCombinedScriptPolicies(allowedSets) {
  const [first, ...others] = allowedSets;
  const common = new Set(Array.from(first).filter((code) => others.every((o) => o.has(code))));
  const notes = [];
  if (common.has("inlineElement") || common.has("inlineHandler")) notes.push("'unsafe-inline'");
  if (common.has("wildcard")) notes.push(t("secCspWildcard", undefined, "wildcard *"));
  if (common.has("eval")) notes.push("'unsafe-eval'");
  return notes;
}

// Old values of <meta name="referrer"> that browsers still accept
const LEGACY_REFERRER_VALUES = {
  never: "no-referrer",
  default: "strict-origin-when-cross-origin",
  always: "unsafe-url",
  "origin-when-crossorigin": "origin-when-cross-origin",
};

// The last recognized value applies
function getEffectiveReferrerPolicy(value) {
  return (
    String(value || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => KNOWN_REFERRER_POLICIES.has(s))
      .at(-1) || ""
  );
}

// Directives that a strict script policy also needs. Without base-uri, an injected <base> tag can
// send relative script addresses to another host. That matters only for policies with nonces or
// hashes, because a list of hosts still blocks the foreign host.
function findCspGaps(policies) {
  const has = (...names) => policies.some((policy) => names.some((name) => policy.has(name)));
  const usesNonces = policies.some((policy) =>
    hasNonceOrHashToken(
      (policy.get("script-src") ?? policy.get("default-src") ?? []).map((tok) => tok.toLowerCase())
    )
  );
  const gaps = [];
  if (!has("object-src", "default-src")) gaps.push("object-src");
  if (usesNonces && !has("base-uri")) gaps.push("base-uri");
  return gaps;
}

const VERSION_HEADERS = [
  "server",
  "x-powered-by",
  "x-aspnet-version",
  "x-aspnetmvc-version",
  "x-generator",
];

// Headers that tell visitors the exact version of the server software
export function findVersionHeaders(headers) {
  return (headers || []).filter(
    ({ name, value }) =>
      VERSION_HEADERS.includes(name.toLowerCase()) && /(?:^|[\s/])v?\d+\.\d/i.test(value || "")
  );
}

function hasEffectivePermissionsPolicy(permPol) {
  if (!permPol) return false;
  for (const part of String(permPol).split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const val = trimmed.slice(eqIdx + 1).trim();
    if (val && val !== "*" && val !== "(*)") {
      return true;
    }
  }
  return false;
}

// metaTags: csp (list of policies) and referrer (list of values) from <meta> tags of the page
export function evaluateSecurityHeaders(headers, tabUrl, metaTags = {}) {
  const isHttps = String(tabUrl || "").startsWith("https://");
  const checks = [];

  // 1. HTTPS Transport
  checks.push({
    name: t("secCheckHttps", undefined, "HTTPS Transport"),
    status: isHttps ? "pass" : "fail",
    weight: 25,
    summary: isHttps
      ? t("secHttpsPass", undefined, "Page is served over HTTPS.")
      : t("secHttpsFail", undefined, "Page is served over unencrypted HTTP."),
    detail: tabUrl,
  });

  // 2. Content-Security-Policy (a script runs only if every policy allows it)
  const cspHeader = getHeaderValue(headers, "content-security-policy");
  const metaPolicies = metaTags.csp ?? [];
  const csp = [cspHeader, ...metaPolicies.map((policy) => `<meta>: ${policy}`)]
    .filter(Boolean)
    .join("\n");
  const cspRo = getHeaderValue(headers, "content-security-policy-report-only");
  const headerPolicies = parseCspPolicies(headers);
  const policies = [...headerPolicies, ...metaPolicies.map(parseCspDirectives)];
  const inMetaTag = (text) =>
    metaPolicies.length > 0 && !cspHeader
      ? `${text} ${t("secCspMeta", undefined, "Set in a <meta> tag.")}`
      : text;
  if (!csp) {
    checks.push({
      name: "Content-Security-Policy",
      status: cspRo ? "warn" : "fail",
      weight: 22,
      summary: cspRo
        ? t("secCspReportOnly", undefined, "Only Report-Only CSP is present (not enforced).")
        : t(
            "secCspMissing",
            undefined,
            "No CSP header detected. Helps mitigate XSS & data injection."
          ),
      detail: cspRo || t("secCspFix", undefined, "Add a Content-Security-Policy response header."),
    });
  } else {
    const evaluatedScriptPolicies = policies
      .map((dirMap) => evaluateScriptPolicy(dirMap))
      .filter((n) => n !== null);
    if (evaluatedScriptPolicies.length === 0) {
      checks.push({
        name: "Content-Security-Policy",
        status: "warn",
        weight: 22,
        summary: inMetaTag(
          t(
            "secCspNoScript",
            undefined,
            "CSP is present but defines neither script-src nor default-src."
          )
        ),
        detail: csp,
      });
    } else {
      const bestNotes = describeCombinedScriptPolicies(evaluatedScriptPolicies);
      checks.push({
        name: "Content-Security-Policy",
        status: bestNotes.length > 0 ? "warn" : "pass",
        weight: 22,
        summary: inMetaTag(
          bestNotes.length > 0
            ? t(
                "secCspAllows",
                [bestNotes.join(", ")],
                `Enforced, but allows: ${bestNotes.join(", ")}.`
              )
            : t("secCspEnforced", undefined, "Enforced CSP without obvious unsafe directives.")
        ),
        detail: csp,
      });
      if (bestNotes.length === 0) {
        const gaps = findCspGaps(policies);
        checks.push({
          name: t("secCheckCspGaps", undefined, "CSP for plugins and <base>"),
          status: gaps.length > 0 ? "warn" : "pass",
          weight: 4,
          summary:
            gaps.length > 0
              ? t("secCspGapsFail", [gaps.join(", ")], `Missing in the CSP: ${gaps.join(", ")}`)
              : t("secCspGapsPass", undefined, "The CSP has no gap here."),
          detail:
            gaps.length > 0
              ? t(
                  "secCspGapsFix",
                  [gaps.map((name) => `${name} 'none'`).join("; ")],
                  `Recommended: ${gaps.map((name) => `${name} 'none'`).join("; ")}`
                )
              : csp,
        });
      }
    }
  }

  // 3. HSTS
  const hsts = getHeaderValue(headers, "strict-transport-security");
  if (!hsts || !isHttps) {
    // Browsers ignore this header on http:// responses
    checks.push({
      name: "Strict-Transport-Security",
      status: isHttps ? "fail" : "info",
      weight: 14,
      summary: isHttps
        ? t(
            "secHstsMissing",
            undefined,
            "Missing HSTS header. Browsers may initially attempt HTTP."
          )
        : t("secHstsHttpsOnly", undefined, "HSTS applies only to HTTPS responses."),
      detail:
        hsts ||
        t(
          "secHstsRec",
          undefined,
          "Recommended: Strict-Transport-Security: max-age=31536000; includeSubDomains"
        ),
    });
  } else {
    const maxAgeMatch = /max-age\s*=\s*"?(\d+)/i.exec(hsts);
    const maxAge = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 0;
    const duration = formatDurationSec(maxAge);
    const strong = maxAge >= 15552000; // >= 6 months
    const days = Math.round(maxAge / 86400);
    checks.push({
      name: "Strict-Transport-Security",
      // Without a lifetime, the site has the same protection as without the header
      status: strong ? "pass" : maxAge > 0 ? "warn" : "fail",
      weight: 14,
      summary: strong
        ? t("secHstsStrong", [String(days)], `Strong max-age (${days} days).`)
        : maxAge > 0
          ? t("secHstsShort", [duration], `Short max-age (${duration}). Recommend >= 180 days.`)
          : maxAgeMatch
            ? t("secHstsOff", undefined, "max-age=0 switches HSTS off.")
            : t("secHstsInvalid", undefined, "No valid max-age. Browsers ignore this HSTS header."),
      detail: hsts,
    });
  }

  // 4. X-Content-Type-Options
  const xcto = getHeaderValue(headers, "x-content-type-options");
  checks.push({
    name: "X-Content-Type-Options",
    status: xcto?.toLowerCase().includes("nosniff") ? "pass" : "warn",
    weight: 10,
    summary: xcto?.toLowerCase().includes("nosniff")
      ? t("secNosniffPass", undefined, "MIME sniffing disabled (nosniff).")
      : t("secNosniffMissing", undefined, "Missing 'nosniff' header."),
    detail: xcto || t("secNosniffRec", undefined, "Recommended: X-Content-Type-Options: nosniff"),
  });

  // 5. Clickjacking protection (CSP frame-ancestors overrides X-Frame-Options in browsers)
  const xfo = getHeaderValue(headers, "x-frame-options");
  const xfoTokens = getHeaderValues(headers, "x-frame-options")
    .flatMap((v) => String(v || "").split(","))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const uniqueXfo = new Set(xfoTokens);
  const validXfo = uniqueXfo.size === 1 && (uniqueXfo.has("deny") || uniqueXfo.has("sameorigin"));
  const xfoEffectiveLabel = validXfo ? xfoTokens[0].toUpperCase() : xfo?.trim() || "";

  // Browsers ignore frame-ancestors in a <meta> tag
  const faPolicies = headerPolicies
    .map((dirMap) => dirMap.get("frame-ancestors"))
    .filter((toks) => Array.isArray(toks) && toks.length > 0);
  const effectiveFaTokens = faPolicies.find(
    (toks) =>
      !toks.some((t0) => {
        const lower = t0.toLowerCase();
        return (
          lower === "*" ||
          lower === "http:" ||
          lower === "https:" ||
          lower === "http://*" ||
          lower === "https://*"
        );
      })
  );
  const hasAnyFa = faPolicies.length > 0;
  const hasEffectiveFa = Boolean(effectiveFaTokens);
  const faVal = effectiveFaTokens ? effectiveFaTokens.join(" ") : "";
  const frameStatus = hasAnyFa ? (hasEffectiveFa ? "pass" : "warn") : validXfo ? "pass" : "warn";
  checks.push({
    name: t("secCheckFrame", undefined, "Frame Protection"),
    status: frameStatus,
    weight: 10,
    summary: hasEffectiveFa
      ? t("secFrameCsp", [faVal], `Protected via CSP frame-ancestors (${faVal}).`)
      : hasAnyFa
        ? t("secFrameCspWildcard", undefined, "CSP frame-ancestors allows wildcard (*) embedding.")
        : validXfo
          ? t(
              "secFrameXfo",
              [xfoEffectiveLabel],
              `Protected via X-Frame-Options (${xfoEffectiveLabel}).`
            )
          : xfo
            ? t(
                "secFrameXfoInvalid",
                [xfo.trim()],
                `Non-standard X-Frame-Options value (${xfo.trim()}).`
              )
            : t("secFrameMissing", undefined, "No X-Frame-Options or CSP frame-ancestors header."),
    detail: hasAnyFa
      ? cspHeader
      : xfo ||
        t(
          "secFrameRec",
          undefined,
          "Add frame-ancestors 'self'/'none' or X-Frame-Options: DENY/SAMEORIGIN."
        ),
  });

  // 6. Referrer-Policy. A <meta> tag replaces the policy of the header.
  const metaRef = (metaTags.referrer ?? [])
    .map((value) => value.trim().toLowerCase())
    .map((value) => getEffectiveReferrerPolicy(LEGACY_REFERRER_VALUES[value] ?? value))
    .filter(Boolean)
    .at(-1);
  const refPol = metaRef || getHeaderValue(headers, "referrer-policy");
  const effectiveRef = getEffectiveReferrerPolicy(refPol);
  const refSafe = Boolean(effectiveRef && SAFE_REFERRER_POLICIES.has(effectiveRef));
  const refWeak = Boolean(effectiveRef && !refSafe);
  checks.push({
    name: "Referrer-Policy",
    status: refSafe ? "pass" : "warn",
    weight: 8,
    summary: refSafe
      ? t("secSetTo", [refPol], `Set to "${refPol}".`)
      : refWeak
        ? t("secReferrerWeak", [refPol], `Weak policy "${refPol}" may leak full URLs.`)
        : t(
            "secReferrerDefault",
            undefined,
            "Not explicitly set (uses browser default strict-origin-when-cross-origin)."
          ),
    detail:
      (metaRef ? `<meta name="referrer" content="${metaRef}">` : refPol) ||
      t("secReferrerRec", undefined, "Recommended: strict-origin-when-cross-origin or no-referrer"),
  });

  // 7. Permissions-Policy
  const permPol = getHeaderValue(headers, "permissions-policy");
  const permRestricted = hasEffectivePermissionsPolicy(permPol);
  checks.push({
    name: "Permissions-Policy",
    status: permRestricted ? "pass" : "info",
    weight: 5,
    summary: permRestricted
      ? t("secPermPass", undefined, "Browser feature permissions restricted.")
      : permPol
        ? t(
            "secPermWildcard",
            undefined,
            "Permissions-Policy allows wildcard (*) without restricting features."
          )
        : t(
            "secPermMissing",
            undefined,
            "Not set (optional hardening for camera/mic/geolocation)."
          ),
    detail:
      permPol ||
      t(
        "secPermExample",
        undefined,
        "Example: Permissions-Policy: camera=(), microphone=(), geolocation=()"
      ),
  });

  // 8. COOP (validate value — unsafe-none does not isolate)
  const coop = getHeaderValue(headers, "cross-origin-opener-policy");
  const coopVal = coop ? coop.split(";")[0].trim().toLowerCase() : "";
  const coopStrong = Boolean(coopVal && SAFE_COOP_VALUES.has(coopVal));
  checks.push({
    name: "Cross-Origin-Opener-Policy",
    status: coopStrong ? "pass" : "info",
    weight: 4,
    summary: coopStrong
      ? t("secSetTo", [coop], `Set to "${coop}".`)
      : coop
        ? t("secCoopWeak", [coop], `Set to "${coop}" (does not isolate browsing context).`)
        : t("secCoopMissing", undefined, "Not set (helps isolate browsing context group)."),
    detail:
      coop || t("secCoopExample", undefined, "Example: Cross-Origin-Opener-Policy: same-origin"),
  });

  // 9. Version numbers. They help attackers to find servers with a known security hole.
  const versions = findVersionHeaders(headers);
  checks.push({
    name: t("secCheckVersions", undefined, "Version numbers in headers"),
    status: versions.length > 0 ? "warn" : "pass",
    weight: 4,
    summary:
      versions.length > 0
        ? t(
            "secVersionsFail",
            [versions.map((h) => h.name).join(", ")],
            `Visitors see the version of the server software: ${versions.map((h) => h.name).join(", ")}`
          )
        : t("secVersionsPass", undefined, "No header shows the version of the server software."),
    detail: versions.map((h) => `${h.name}: ${h.value}`).join("\n"),
  });

  return checks;
}

// Rates the cookies of an https:// page
export function evaluateCookies(cookies) {
  const names = (list) => list.map((c) => c.name).join(", ");
  const insecure = cookies.filter((c) => !c.secure);
  const sessionLike = cookies.filter((c) => isSessionLikeCookieName(c.name));
  const noHttpOnly = sessionLike.filter((c) => !c.httpOnly);
  // Chrome treats a cookie without SameSite as "Lax", but Firefox and Safari send it to all sites
  const noSameSite = sessionLike.filter((c) => !["lax", "strict"].includes(c.sameSite));
  const summary = [];
  if (insecure.length > 0 || noHttpOnly.length > 0) {
    summary.push(
      t(
        "secCookiesFail",
        [String(insecure.length), String(noHttpOnly.length)],
        `${insecure.length} missing Secure · ${noHttpOnly.length} session-like missing HttpOnly.`
      )
    );
  }
  if (noSameSite.length > 0) {
    summary.push(
      t(
        "secCookiesSameSite",
        [String(noSameSite.length)],
        `Session-like cookies that other sites can trigger (no SameSite=Lax or Strict): ${noSameSite.length}.`
      )
    );
  }
  const detail = [
    insecure.length > 0 &&
      t("secCookiesMissingSecure", [names(insecure)], `Missing Secure: ${names(insecure)}`),
    noHttpOnly.length > 0 &&
      t(
        "secCookiesNoHttpOnly",
        [names(noHttpOnly)],
        `Session-like without HttpOnly: ${names(noHttpOnly)}`
      ),
    noSameSite.length > 0 &&
      t(
        "secCookiesNoSameSite",
        [names(noSameSite)],
        `Session-like without SameSite=Lax or Strict: ${names(noSameSite)}`
      ),
  ].filter(Boolean);
  return {
    name: t("secCheckCookies", undefined, "Cookie Flags"),
    status: summary.length > 0 ? "warn" : "pass",
    weight: 10,
    summary:
      summary.join(" ") ||
      t(
        "secCookiesPass",
        [String(cookies.length)],
        `All ${cookies.length} cookie(s) set Secure appropriately.`
      ),
    detail:
      detail.join("\n") ||
      t("secCookiesBasicPass", undefined, "All inspected cookies passed basic flag checks."),
  };
}

// scripts: { url, hasIntegrity } of all external scripts of the page
export function evaluateIntegrity(scripts, tabUrl) {
  const tabHost = new URL(tabUrl).hostname;
  const open = new Set();
  for (const { url, hasIntegrity } of scripts) {
    if (hasIntegrity || !/^https?:/i.test(url)) continue;
    if (isThirdPartyHost(new URL(url).hostname, tabHost)) open.add(url);
  }
  // Only a file that never changes can have a checksum. A version in the address is a sign for that.
  const isVersioned = (url) => /[@/_.-]v?\d+\.\d+/.test(new URL(url).pathname);
  const fixed = Array.from(open).filter(isVersioned);
  const others = Array.from(open).filter((url) => !isVersioned(url));
  const count = String(open.size);
  return {
    name: t("secCheckIntegrity", undefined, "Integrity of external scripts"),
    // A hint, because the scripts of many services change often
    status: open.size > 0 ? "info" : "pass",
    weight: 0,
    summary:
      open.size > 0
        ? t(
            "secIntegrityHint",
            [count, String(fixed.length)],
            `Scripts from other sites without integrity: ${count}. With a fixed version in the address: ${fixed.length}.`
          )
        : t(
            "secIntegrityPass",
            undefined,
            "No script from another site is without the integrity attribute."
          ),
    detail:
      open.size > 0
        ? [
            t(
              "secIntegrityNote",
              undefined,
              "The integrity attribute stops a changed file. It is useful only for files that keep the same content."
            ),
            ...fixed,
            ...others,
          ].join("\n")
        : "",
  };
}

function describeSecurityTxtProblem({ type, value }) {
  switch (type) {
    case "noContact":
      return t("secTxtNoContact", undefined, "The required field Contact is missing.");
    case "contact":
      return t(
        "secTxtContact",
        [value],
        `Contact "${value}" needs https://, mailto:, or tel: at the start.`
      );
    case "noExpires":
      return t("secTxtNoExpires", undefined, "The required field Expires is missing.");
    case "severalExpires":
      return t("secTxtSeveralExpires", undefined, "The field Expires must exist only once.");
    case "badExpires":
      return t("secTxtBadExpires", [value], `Expires "${value}" is not a valid date and time.`);
    case "expired":
      return t("secTxtExpired", undefined, "The file has expired, so nobody should use it.");
    case "type":
      return t(
        "secTxtType",
        [value || "—"],
        `The content type must be text/plain, not ${value || "—"}.`
      );
    default:
      return t("secTxtCanonical", undefined, "The field Canonical does not contain this address.");
  }
}

// result: from checkSecurityTxt(), or null before the check. The file has no effect on the grade.
export function evaluateSecurityTxt(result) {
  const check = { name: "security.txt", status: "info", weight: 0, detail: "" };
  if (!result) {
    return {
      ...check,
      summary: t(
        "secTxtOpen",
        undefined,
        "Not checked yet. Contact for reports of security problems."
      ),
      detail: t(
        "secTxtHint",
        undefined,
        "The check requests /.well-known/security.txt from this site, and /security.txt if the first file is missing."
      ),
    };
  }
  const { file, state, problems, expires } = result;
  if (state !== "found" && state !== "oldPlace") {
    return {
      ...check,
      summary:
        state === "missing" || state === "html"
          ? t("secTxtMissing", undefined, "The site has no security.txt. The file is optional.")
          : describeNoFile(state, file).meta,
      detail: file.url,
    };
  }
  const notes = problems.map(describeSecurityTxtProblem);
  if (state === "oldPlace") {
    notes.unshift(t("secTxtOldPlace", undefined, "The file must be at /.well-known/security.txt."));
  }
  const date = expires === null ? "" : new Date(expires).toLocaleDateString();
  return {
    ...check,
    status: notes.length > 0 ? "warn" : "pass",
    summary:
      notes.join(" ") || t("secTxtPass", [date], `The file is complete and valid until ${date}.`),
    detail: `${file.finalUrl}\n\n${file.text.slice(0, MAX_SECURITY_TXT_LENGTH)}`,
  };
}

function getHeaderValues(headers, name) {
  const lower = name.toLowerCase();
  return (headers || []).filter((h) => h.name.toLowerCase() === lower).map((m) => m.value);
}

function getHeaderValue(headers, name) {
  const matches = getHeaderValues(headers, name);
  if (matches.length === 0) return null;
  return matches.join(", ");
}

// Executed inside active tab. Chrome uses a policy in a <meta> tag only inside <head>.
function collectPolicyMetaTags() {
  const read = (selector) =>
    Array.from(
      document.querySelectorAll(selector),
      (el) => el.getAttribute("content") || ""
    ).filter((content) => content.trim());
  return {
    csp: read('head > meta[http-equiv="content-security-policy" i]'),
    referrer: read('meta[name="referrer" i]'),
  };
}

// Executed inside active tab
function collectExternalScripts() {
  return Array.from(document.querySelectorAll("script[src]"), (el) => ({
    url: el.src,
    hasIntegrity: Boolean(el.integrity),
  }));
}

// Executed inside active tab to detect mixed content
function detectMixedContent() {
  const isHttps = window.location.protocol === "https:";
  if (!isHttps) return { isHttps: false, items: [] };

  const items = [];
  const check = (selector, attr, kind) => {
    for (const el of document.querySelectorAll(selector)) {
      const val = (el.getAttribute(attr) || "").trim();
      if (/^http:\/\//i.test(val)) {
        items.push({ kind, url: val });
      }
    }
  };

  check("script[src]", "src", "script");
  check('link[rel~="stylesheet" i][href]', "href", "stylesheet");
  check("iframe[src]", "src", "iframe");
  check("img[src]", "src", "image");
  check("video[src]", "src", "video");
  check("audio[src]", "src", "audio");
  check("source[src]", "src", "source");
  check("object[data]", "data", "object");
  check("embed[src]", "src", "embed");
  check("form[action]", "action", "form action");
  return { isHttps: true, items: items.slice(0, 30), total: items.length };
}

export function createSecurityAudit(onSummaryChange) {
  const refreshBtn = document.getElementById("sec-refresh-btn");
  const reloadBtn = document.getElementById("sec-reload-btn");
  const gradeCard = document.getElementById("sec-grade-card");
  const gradeBadge = document.getElementById("sec-grade-badge");
  const gradeTitle = document.getElementById("sec-grade-title");
  const gradeDetail = document.getElementById("sec-grade-detail");
  const checksList = document.getElementById("sec-checks-list");
  const empty = createEmptyState("sec", [gradeCard, checksList]);

  let activeTab = null;
  let securityTxt = null; // the last check: { origin, result, isRunning }
  let shown = null; // arguments of the last renderChecks()

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeAudit", undefined, "Audit")
  );

  function emitSummary(gradeObj) {
    if (!gradeObj) return setSummary();
    if (gradeObj.partial) return setSummary(t("commonReload", undefined, "Reload"), "warn");
    const label = t("commonGrade", [gradeObj.grade], `Grade ${gradeObj.grade}`);
    setSummary(gradeObj.preliminary ? `~${label}` : label, gradeObj.variant);
  }

  function showUnavailable() {
    shown = null;
    refreshBtn.disabled = true;
    reloadBtn.hidden = true;
    empty.showUnavailable(
      t("secOpenPage", undefined, "Open an http:// or https:// page to run the security audit.")
    );
    emitSummary(null);
  }

  function getHeaderChecks(response, metaTags) {
    return evaluateSecurityHeaders(response.headers || [], activeTab.url, metaTags);
  }

  const getSecurityTxt = () =>
    securityTxt?.origin === new URL(activeTab.url).origin ? securityTxt : null;

  function makeSecurityTxtButton() {
    const known = getSecurityTxt();
    const label = known?.isRunning
      ? t("filesChecking", undefined, "Checking…")
      : known
        ? t("filesCheckAgain", undefined, "Check again")
        : t("secTxtCheck", undefined, "Check security.txt");
    const button = makeEl("button", "btn", label);
    button.type = "button";
    button.id = "btn-security-txt";
    button.setAttribute("aria-disabled", String(Boolean(known?.isRunning)));
    button.addEventListener("click", runSecurityTxt);
    return button;
  }

  async function runSecurityTxt() {
    if (getSecurityTxt()?.isRunning) return;
    const pageUrl = activeTab.url;
    const run = { origin: new URL(pageUrl).origin, result: null, isRunning: true };
    const update = () => {
      // The tool can show another page now
      if (!shown || getSecurityTxt() !== run) return;
      renderChecks(...shown);
      document.getElementById("btn-security-txt")?.focus();
    };
    securityTxt = run;
    update();
    try {
      run.result = await checkSecurityTxt(pageUrl);
    } catch (err) {
      console.error("Failed to check security.txt:", err);
    }
    run.isRunning = false;
    update();
  }

  function renderChecks(headerChecks, gradeObj, hasHeaders) {
    shown = [headerChecks, gradeObj, hasHeaders];
    const known = getSecurityTxt();
    const checks = [
      ...headerChecks,
      { ...evaluateSecurityTxt(known?.result), isSecurityTxt: true, isOpen: Boolean(known) },
    ];
    emitSummary(gradeObj);
    gradeCard.hidden = false;
    checksList.hidden = false;
    empty.hide();

    gradeBadge.textContent = gradeObj.partial ? "…" : gradeObj.grade;
    gradeBadge.className = `grade-badge grade-${gradeObj.variant}`;
    gradeTitle.textContent = gradeObj.partial
      ? t("secPartialTitle", undefined, "Partial Audit (Headers Not Captured)")
      : t("secScoreTitle", [String(gradeObj.score)], `Security Score: ${gradeObj.score}/100`);
    const { pass, warn, fail } = countByStatus(checks);
    gradeDetail.textContent = hasHeaders
      ? t(
          "secScoreBreakdown",
          [String(pass), String(warn), String(fail)],
          `${pass} pass · ${warn} warn · ${fail} missing`
        )
      : t(
          "secPartialBreakdown",
          [String(pass)],
          `${pass} pass · Reload tab to capture HTTP security headers`
        );

    reloadBtn.hidden = hasHeaders;
    const missing = t("commonMissing", undefined, "Missing");
    checksList.replaceChildren(
      ...checks.map((c) => {
        const content = [makePre(c.detail || "—")];
        if (c.requestCookiesPerm) {
          const label = t("secGrantCookies", undefined, "Grant cookies permission");
          content.push(makeGrantCookiesButton(label, refresh));
        }
        if (c.isSecurityTxt) content.push(makeSecurityTxtButton());
        const badges = makeStatusBadge(c.status, missing);
        const row = makeDetailsRow({ name: c.name, badges, meta: c.summary }, content);
        row.open = Boolean(c.isOpen);
        return row;
      })
    );
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      showUnavailable();
      return;
    }
    refreshBtn.disabled = false;

    try {
      const [response, metaTags] = await Promise.all([
        loadCapturedResponse(activeTab),
        runInPage(activeTab, collectPolicyMetaTags).catch(() => null),
      ]);

      const checks = response
        ? getHeaderChecks(response, metaTags ?? {})
        : [
            {
              name: t("secCheckHttps", undefined, "HTTPS Transport"),
              status: activeTab.url.startsWith("https://") ? "pass" : "fail",
              weight: 25,
              summary: activeTab.url.startsWith("https://")
                ? t("secHttpsPass", undefined, "Page is served over HTTPS.")
                : t("secHttpsFail", undefined, "Page is served over unencrypted HTTP."),
              detail: activeTab.url,
            },
            {
              name: t("secCheckHeaders", undefined, "HTTP Security Headers"),
              status: "info",
              weight: 0,
              summary: t(
                "secHeadersReload",
                undefined,
                "Reload this tab to capture CSP, HSTS, X-Frame-Options, and more."
              ),
              detail: t(
                "secHeadersNote",
                undefined,
                "Chrome only exposes main_frame headers captured after the extension runs."
              ),
            },
          ];

      // Live mixed-content check
      try {
        const mc = await runInPage(activeTab, detectMixedContent);
        if (mc?.isHttps) {
          checks.push({
            name: t("secCheckMixed", undefined, "Mixed Content"),
            status: mc.items.length === 0 ? "pass" : "warn",
            weight: 15,
            summary:
              mc.items.length === 0
                ? t("secMixedPass", undefined, "No http:// subresources or form actions detected.")
                : t(
                    "secMixedFail",
                    [String(mc.total)],
                    `${mc.total} insecure http:// reference(s) found on HTTPS page.`
                  ),
            detail:
              mc.items.length === 0
                ? t(
                    "secMixedAllHttps",
                    undefined,
                    "All checked scripts, stylesheets, iframes, images, and form actions use HTTPS or relative URLs."
                  )
                : [
                    ...mc.items.map((i) => `[${i.kind}] ${i.url}`),
                    ...(mc.total > mc.items.length
                      ? [cappedListText(mc.items.length, mc.total)]
                      : []),
                  ].join("\n"),
          });
        }
      } catch {
        // Ignore injection errors
      }

      const scripts = await runInPage(activeTab, collectExternalScripts).catch(() => null);
      if (scripts) checks.push(evaluateIntegrity(scripts, activeTab.url));

      // Cookie security flags check (optional cookies permission)
      if (await hasOptionalPermission("cookies")) {
        try {
          const cookies = await chrome.cookies.getAll({
            url: activeTab.url,
            storeId: await getTabCookieStoreId(activeTab),
          });
          if (cookies.length > 0 && activeTab.url.startsWith("https://")) {
            checks.push(evaluateCookies(cookies));
          }
        } catch {
          // Ignore cookie errors
        }
      } else {
        checks.push({
          name: t("secCheckCookies", undefined, "Cookie Flags"),
          status: "info",
          weight: 0,
          summary: t(
            "secCookiesNotGranted",
            undefined,
            "Optional cookies permission not granted yet."
          ),
          detail: t(
            "secCookiesGrantHint",
            undefined,
            "Grant the optional cookies permission to audit Secure, HttpOnly, and SameSite flags."
          ),
          requestCookiesPerm: true,
        });
      }

      const gradeObj = response
        ? computeGrade(checks)
        : { grade: "…", score: null, variant: "warn", partial: true };
      renderChecks(checks, gradeObj, Boolean(response));
    } catch (err) {
      console.error("Failed to run security audit:", err);
      empty.showError(t("commonAuditFailed", undefined, "Audit failed"), err);
      emitSummary(null);
    }
  }

  // Grade from the headers alone, for the dashboard. The full audit runs when the view opens.
  function emitPreliminary(response) {
    emitSummary(response && { ...computeGrade(getHeaderChecks(response)), preliminary: true });
  }

  async function load(tab) {
    activeTab = tab ?? null;
    if (!isHttpUrl(activeTab?.url)) {
      showUnavailable();
      return;
    }
    refreshBtn.disabled = false;
    emitPreliminary(await loadCapturedResponse(activeTab));
  }

  refreshBtn.addEventListener("click", () => refresh());
  // The button is visible only without headers
  reloadBtn.addEventListener("click", () => reloadTab(activeTab, { bypassCache: true }));

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "session" || !activeTab?.id) return;
    const change = changes[responseKey(activeTab.id)];
    if (!change) return;
    if (!document.getElementById("view-security").hidden) {
      refresh();
      return;
    }
    if (!change.newValue || !isHttpUrl(activeTab.url)) return;
    (async () => {
      const tab = activeTab;
      const [response] = await matchCaptured(tab, [change.newValue]);
      if (response && activeTab?.id === tab.id) emitPreliminary(response);
    })();
  });

  return { load, refresh };
}
