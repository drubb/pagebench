import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkVary, parseServerCache } from "../../popup/tools/caching.js";
import { findFauxBold, findOldFontFiles } from "../../popup/tools/fonts.js";
import { findOutdatedHeaders, parseServerTiming } from "../../popup/tools/headers.js";
import { analyzeHreflang, rateShareImage } from "../../popup/tools/meta.js";
import { findDuplicateFiles } from "../../popup/tools/pageload.js";
import { findUnusedPreconnects } from "../../popup/tools/requests.js";
import {
  evaluateCookies,
  evaluateIntegrity,
  evaluateSecurityHeaders,
  findVersionHeaders,
} from "../../popup/tools/security.js";
import { isLikelyLoginToken } from "../../popup/tools/storage.js";
import { findEndedSupport } from "../../popup/tools/support-dates.js";
import { hasEmbeddedBitmap } from "../../popup/tools/svg.js";

const URL_ = "https://example.com/";

describe("security: policies in <meta> tags", () => {
  const get = (name, headers, metaTags) =>
    evaluateSecurityHeaders(headers, URL_, metaTags).find((c) => c.name === name);
  const CSP = "Content-Security-Policy";

  it("uses a CSP from a <meta> tag and says so", () => {
    assert.equal(get(CSP, [], {}).status, "fail");
    const strict = get(CSP, [], { csp: ["script-src 'self'"] });
    assert.equal(strict.status, "pass");
    assert.match(strict.summary, /Set in a <meta> tag/);
    assert.equal(get(CSP, [], { csp: ["script-src 'unsafe-inline'"] }).status, "warn");
  });

  it("combines header and <meta> tag, because a script needs the permission of both", () => {
    const header = [{ name: CSP, value: "script-src 'self' 'unsafe-inline'" }];
    assert.equal(get(CSP, header, {}).status, "warn");
    const both = get(CSP, header, { csp: ["script-src 'self'"] });
    assert.equal(both.status, "pass");
    assert.doesNotMatch(both.summary, /<meta>/);
  });

  it("ignores frame-ancestors in a <meta> tag", () => {
    const meta = { csp: ["frame-ancestors 'none'"] };
    assert.equal(get("Frame Protection", [], meta).status, "warn");
    const header = [{ name: CSP, value: "frame-ancestors 'none'" }];
    assert.equal(get("Frame Protection", header, meta).status, "pass");
  });

  it("lets the <meta> referrer replace the header, also with an old value", () => {
    const header = [{ name: "Referrer-Policy", value: "no-referrer" }];
    const status = (headers, ...referrer) => get("Referrer-Policy", headers, { referrer }).status;
    assert.equal(status([], "same-origin"), "pass");
    assert.equal(status(header, "unsafe-url"), "warn");
    assert.equal(status(header, "always"), "warn");
    assert.equal(status([], "never"), "pass");
    assert.equal(status(header, "nonsense"), "pass");
    assert.equal(status(header, "unsafe-url", "origin"), "pass");
  });
});

describe("security: gaps, versions, cookies, and integrity", () => {
  const gapsOf = (value) => {
    const headers = [{ name: "Content-Security-Policy", value }];
    const check = evaluateSecurityHeaders(headers, URL_).find((c) => c.name.startsWith("CSP for"));
    return check && `${check.status} ${check.summary.split(": ")[1] ?? ""}`.trim();
  };

  it("finds a missing object-src, and base-uri only for policies with nonces", () => {
    assert.equal(gapsOf("script-src 'self'"), "warn object-src");
    assert.equal(gapsOf("default-src 'self'"), "pass");
    assert.equal(gapsOf("script-src 'nonce-abc'"), "warn object-src, base-uri");
    assert.equal(gapsOf("default-src 'none'; script-src 'nonce-abc'"), "warn base-uri");
    assert.equal(gapsOf("script-src 'nonce-a'; object-src 'none', base-uri 'none'"), "pass");
    // The gaps do not matter while the policy allows inline scripts
    assert.equal(gapsOf("script-src 'unsafe-inline'"), undefined);
  });

  it("finds version numbers, but not names alone", () => {
    const names = (headers) =>
      findVersionHeaders(Object.entries(headers).map(([name, value]) => ({ name, value }))).map(
        (h) => h.name
      );
    const bad = {
      Server: "Apache/2.4.41 (Ubuntu)",
      "X-Powered-By": "PHP/8.3.1",
      via: "1.1 google",
    };
    assert.deepEqual(names(bad), ["Server", "X-Powered-By"]);
    assert.deepEqual(names({ "x-aspnet-version": "4.0.30319" }), ["x-aspnet-version"]);
    assert.deepEqual(names({ server: "cloudflare", "x-generator": "Drupal 10 (drupal.org)" }), []);
    assert.deepEqual(names({ server: "ECAcc (dcb/7F83)", "x-powered-by": "Express" }), []);
  });

  it("rates SameSite only for session-like cookies", () => {
    const base = { secure: true, httpOnly: true, sameSite: "lax" };
    const rate = (...cookies) => evaluateCookies(cookies.map((c) => ({ ...base, ...c })));
    assert.equal(rate({ name: "PHPSESSID" }).status, "pass");
    assert.equal(rate({ name: "theme", sameSite: "unspecified" }).status, "pass");
    for (const sameSite of ["unspecified", "no_restriction"]) {
      const result = rate({ name: "PHPSESSID", sameSite }, { name: "theme" });
      assert.equal(result.status, "warn");
      assert.match(result.detail, /SameSite=Lax or Strict: PHPSESSID$/);
      assert.doesNotMatch(result.summary, /missing Secure/);
    }
    assert.match(rate({ name: "a", secure: false }).summary, /^1 missing Secure/);
  });

  it("lists scripts of other sites without integrity as a hint", () => {
    const rate = (...scripts) =>
      evaluateIntegrity(
        scripts.map(([url, hasIntegrity = false]) => ({ url, hasIntegrity })),
        "https://www.example.com/"
      );
    const own = ["https://cdn.example.com/app.js"];
    assert.equal(
      rate(own, ["blob:https://x.test/1"], ["https://x.test/a.js", true]).status,
      "pass"
    );
    const service = "https://service.test/tag.js";
    const library = "https://cdn.test/jquery@3.7.1/jquery.min.js";
    const result = rate([service], [library], [library]);
    assert.equal(result.status, "info");
    assert.equal(result.weight, 0);
    assert.match(result.summary, /integrity: 2\. .*address: 1\./);
    assert.deepEqual(result.detail.split("\n").slice(1), [library, service]);
  });
});

describe("page load: files loaded more than once", () => {
  const file = (url, extra = {}) => ({
    url: `https://example.com${url}`,
    category: "js",
    cacheBucket: "network",
    bytes: 3000,
    decoded: 9000,
    ...extra,
  });
  const find = (...items) => findDuplicateFiles(items).map((d) => [d.count, d.extraBytes]);

  it("finds repeated downloads and copies under another address", () => {
    assert.deepEqual(find(file("/a.js"), file("/a.js")), [[2, 3000]]);
    const copies = [file("/x/a.js"), file("/y/a.js?v=2", { cacheBucket: "cached" })];
    assert.deepEqual(find(...copies, file("/z/a.js")), [[3, 6000]]);
  });

  it("ignores reuse from the cache, small files, other sizes, and API calls", () => {
    const cached = { cacheBucket: "cached" };
    assert.deepEqual(find(file("/a.js"), file("/a.js", cached), file("/a.js", cached)), []);
    assert.deepEqual(find(file("/a.js"), file("/b/a.js", { decoded: 9001 })), []);
    assert.deepEqual(find(file("/a.js"), file("/b.js")), []);
    const small = { category: "images", decoded: 43 };
    assert.deepEqual(find(file("/p.gif", small), file("/p.gif", small)), []);
    const api = { category: "data" };
    assert.deepEqual(find(file("/api", api), file("/api", api)), []);
  });
});

describe("fonts: bold text and file formats", () => {
  const face = (weight, style = "normal", status = "loaded") => ({
    family: "Inter",
    weight,
    style,
    status,
  });
  const isFaux = (faces, text = {}) =>
    findFauxBold([{ family: "inter", isItalic: false, ...text }], faces).length === 1;

  it("finds bold text without a bold file", () => {
    assert.equal(isFaux([face("400")]), true);
    assert.equal(isFaux([face("normal"), face("500")]), true);
    assert.equal(isFaux([face("400"), face("700", "normal", "unloaded")]), false);
    assert.equal(isFaux([face("bold")]), false);
    assert.equal(isFaux([face("100 900")]), false);
    // System fonts and fonts that did not load
    assert.equal(isFaux([]), false);
    assert.equal(isFaux([face("400", "normal", "error")]), false);
  });

  it("selects the style before the weight, as the browser does", () => {
    const faces = [face("400"), face("700"), face("400", "italic")];
    assert.equal(isFaux(faces), false);
    assert.equal(isFaux(faces, { isItalic: true }), true);
    assert.equal(isFaux([face("400"), face("700")], { isItalic: true }), false);
  });

  it("finds font files in old formats", () => {
    const urls = ["/a.woff2", "/b.woff?v=1", "/c.TTF", "/font?kit=1", "/d.woff.css", "/e.eot#x"];
    assert.deepEqual(findOldFontFiles(urls), ["/b.woff?v=1", "/c.TTF", "/e.eot#x"]);
  });
});

describe("storage: login tokens", () => {
  const JWT = `eyJ${"a".repeat(20)}.eyJ${"b".repeat(30)}.sig-1`;

  it("finds tokens by their format or their name", () => {
    assert.equal(isLikelyLoginToken("anything", JWT), true);
    assert.equal(isLikelyLoginToken("user", JSON.stringify({ data: { t: JWT } })), true);
    const oauth = JSON.stringify({ access_token: "x9".repeat(15), expires_in: 1 });
    assert.equal(isLikelyLoginToken("oidc", oauth), true);
    assert.equal(isLikelyLoginToken("authToken", "a1b2c3d4e5f6a7b8c9d0"), true);
    assert.equal(isLikelyLoginToken("auth", '"Bearer a1b2c3d4e5f6a7b8c9d0"'), true);
  });

  it("ignores other entries", () => {
    const random = "a1b2c3d4e5f6a7b8c9d0";
    for (const [key, value] of [
      ["theme", "dark"],
      ["csrfToken", random],
      ["pushToken", random],
      ["author", random],
      ["sessionId", random],
      ["token", "none"],
      ["auth", "this is a sentence with 20 words"],
      ["token_expiry", "1798761600000000000000"],
      ["map", "pk.eyJ1IjoibWFwIiwiYSI6ImNrIn0.abc"],
      ["empty", null],
    ]) {
      assert.equal(isLikelyLoginToken(key, value), false, `${key}: ${value}`);
    }
  });
});

describe("svg: embedded bitmaps", () => {
  it("finds bitmaps, but not very small ones", () => {
    const image = (type, length) =>
      `<image href="data:image/${type};base64,${"A".repeat(length)}"/>`;
    assert.equal(hasEmbeddedBitmap(image("png", 4000)), true);
    assert.equal(hasEmbeddedBitmap(image("jpeg", 4000)), true);
    assert.equal(hasEmbeddedBitmap(image("png", 200)), false);
    assert.equal(hasEmbeddedBitmap(image("svg+xml", 4000)), false);
    assert.equal(hasEmbeddedBitmap('<path d="M0 0"/>'), false);
  });
});

describe("header inspector", () => {
  it("reads Server-Timing with quotes, commas, and missing parts", () => {
    assert.deepEqual(
      parseServerTiming(['db;dur=53.2;desc="Read, \\"all\\"", cache;desc=HIT', "x"]),
      [
        { name: "db", duration: 53.2, description: 'Read, "all"' },
        { name: "cache", duration: null, description: "HIT" },
        { name: "x", duration: null, description: "" },
      ]
    );
    assert.deepEqual(parseServerTiming([""]), []);
    assert.deepEqual(parseServerTiming(["a; DUR = 0 ;foo, , b;dur=z"]), [
      { name: "a", duration: 0, description: "" },
      { name: "b", duration: null, description: "" },
    ]);
  });

  it("finds outdated headers once and accepts X-XSS-Protection: 0", () => {
    const headers = [
      { name: "X-XSS-Protection", value: "1; mode=block" },
      { name: "Feature-Policy", value: "camera 'none'" },
      { name: "feature-policy", value: "microphone 'none'" },
      { name: "Permissions-Policy", value: "camera=()" },
    ];
    const names = findOutdatedHeaders(headers).map((h) => h.name.toLowerCase());
    assert.deepEqual(names, ["x-xss-protection", "feature-policy"]);
    assert.deepEqual(findOutdatedHeaders([{ name: "x-xss-protection", value: "0" }]), []);
    assert.deepEqual(findOutdatedHeaders(undefined), []);
  });
});

describe("caching: server cache and Vary", () => {
  const stateOf = (headers) => parseServerCache((name) => headers[name] ?? "").state;

  it("reads the cache headers of servers and CDNs", () => {
    assert.equal(stateOf({ "cf-cache-status": "HIT" }), "hit");
    assert.equal(stateOf({ "cf-cache-status": "DYNAMIC" }), "miss");
    assert.equal(stateOf({ "x-cache": "MISS, HIT" }), "hit");
    assert.equal(stateOf({ "x-cache": "TCP_HIT from a1.example.net" }), "hit");
    assert.equal(stateOf({ "x-cache": "Error from cloudfront" }), "");
    assert.equal(stateOf({ "cache-status": "Edge; fwd=miss" }), "miss");
    assert.equal(stateOf({ "x-drupal-dynamic-cache": "UNCACHEABLE" }), "miss");
    assert.equal(stateOf({ age: "120" }), "hit");
    assert.equal(stateOf({ age: "0" }), "");
    assert.equal(stateOf({ age: "120", "x-cache": "MISS" }), "miss");
    assert.equal(stateOf({}), "");
  });

  it("rates the Vary header", () => {
    assert.equal(checkVary({ vary: "*" }, true), "all");
    assert.equal(checkVary({ vary: "*" }, false), "");
    assert.equal(checkVary({ vary: "Accept-Encoding, Cookie" }, true), "visitor");
    assert.equal(checkVary({ vary: "Accept-Encoding, Cookie" }, false), "");
    assert.equal(checkVary({ vary: "", contentEncoding: "br" }, true), "encoding");
    assert.equal(checkVary({ vary: "accept-encoding", contentEncoding: "br" }, true), "");
    const secret = { vary: "", contentEncoding: "br", cacheControl: "private, max-age=9" };
    assert.equal(checkVary(secret, true), "");
    assert.equal(checkVary({ vary: "", contentEncoding: null }, true), "");
  });
});

describe("meta: hreflang and share image", () => {
  const page = { url: "https://example.com/de/?utm_source=x", baseURI: "https://example.com/de/" };
  const analyze = (links, info = page) =>
    analyzeHreflang(
      Object.entries(links).map(([lang, href]) => ({ lang, href, isInBody: false })),
      info
    );
  const codesOf = (...langs) =>
    analyzeHreflang(
      langs.map((lang) => ({ lang, href: page.url })),
      page
    ).items.map((item) => item.problems.join());

  it("accepts valid codes and finds invalid ones", () => {
    const valid = ["de", "de-AT", "DE-ch", "zh-Hant", "zh-Hant-TW", "es-419", "x-default", "gsw"];
    assert.deepEqual(
      codesOf(...valid),
      valid.map(() => "")
    );
    const invalid = ["en-UK", "en-EU", "de_DE", "jp", "english", "de-XX", "x-standard"];
    assert.deepEqual(
      codesOf(...invalid),
      invalid.map(() => "code")
    );
  });

  it("finds relative links, conflicts, and links outside <head>", () => {
    const links = [
      { lang: "de", href: "https://example.com/de/" },
      { lang: "DE", href: "https://example.com/de2/" },
      { lang: "en", href: "/en/", isInBody: true },
      { lang: "fr", href: "https://example.com/fr/" },
      { lang: "fr", href: "https://example.com/fr/#top" },
    ];
    assert.deepEqual(
      analyzeHreflang(links, page).items.map((item) => item.problems.join()),
      ["conflict", "conflict", "body,relative", "", ""]
    );
  });

  it("expects the page or its canonical address in the list", () => {
    assert.equal(analyze({ de: "https://example.com/de/" }).isSelfMissing, false);
    assert.equal(analyze({ en: "https://example.com/en/" }).isSelfMissing, true);
    const canonical = { ...page, canonical: "/deutsch/" };
    assert.equal(analyze({ de: "https://example.com/deutsch/" }, canonical).isSelfMissing, false);
    assert.equal(analyze({}).isSelfMissing, false);
  });

  it("rates the size of the share image", () => {
    assert.equal(rateShareImage(1200, 630), "ok");
    assert.equal(rateShareImage(600, 315), "ok");
    assert.equal(rateShareImage(400, 400), "small");
    assert.equal(rateShareImage(1200, 199), "tooSmall");
  });
});

describe("requests: preconnect", () => {
  it("finds origins without a file, but not from an incomplete list", () => {
    const data = {
      preconnects: ["https://a.example", "https://b.example"],
      entries: [{ name: "https://a.example/font.woff2" }, { name: "not a url" }],
    };
    assert.deepEqual(findUnusedPreconnects(data), ["https://b.example"]);
    assert.deepEqual(findUnusedPreconnects({ ...data, bufferSaturated: true }), []);
    assert.deepEqual(findUnusedPreconnects({}), []);
  });
});

describe("tech: end of support", () => {
  const end = (product, text, day = "2026-12-31") =>
    findEndedSupport(product, text, new Date(`${day}T12:00:00Z`));

  it("knows versions with and without a date", () => {
    assert.deepEqual(end("jQuery", "v1.12.4"), { date: "" });
    assert.equal(end("jQuery", "v3.7.1"), null);
    assert.deepEqual(end("Drupal", "Drupal 7"), { date: "2025-01-05" });
    assert.deepEqual(end("Drupal", "Drupal 6"), { date: "" });
    assert.equal(end("Drupal", "Drupal 11"), null);
    assert.deepEqual(end("PHP", "PHP/5.6.40"), { date: "" });
    assert.deepEqual(end("PHP", "PHP/8.0.30"), { date: "2023-11-26" });
    assert.equal(end("PHP", "PHP/9"), null);
    assert.equal(end("Unknown", "v1"), null);
    assert.equal(end("jQuery", "Global"), null);
  });

  it("counts the last day as supported", () => {
    assert.equal(end("PHP", "PHP/8.2.1", "2026-12-31"), null);
    assert.deepEqual(end("PHP", "PHP/8.2.1", "2027-01-01"), { date: "2026-12-31" });
  });
});
