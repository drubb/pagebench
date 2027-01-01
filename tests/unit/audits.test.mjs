import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCacheHeader } from "../../popup/tools/caching.js";
import { findBingPreferences, hasNoIndexRobots } from "../../popup/tools/meta.js";
import { getSiteDomain } from "../../popup/tools/requests.js";
import { evaluateSecurityHeaders, isSessionLikeCookieName } from "../../popup/tools/security.js";
import { computeGrade } from "../../popup/tools/shared.js";

describe("audit computeGrade", () => {
  it("awards A+ when all checks pass and deducts fail/warn weights accurately", () => {
    assert.deepEqual(
      computeGrade([
        { status: "pass", weight: 25 },
        { status: "pass", weight: 22 },
      ]),
      { grade: "A+", score: 100, variant: "ok" }
    );

    assert.deepEqual(
      computeGrade([
        { status: "fail", weight: 22 },
        { status: "warn", weight: 10 },
      ]),
      { grade: "B", score: 73, variant: "info" }
    );
  });

  it("floors scores at 0 with grade F", () => {
    assert.deepEqual(
      computeGrade([
        { status: "fail", weight: 60 },
        { status: "fail", weight: 60 },
      ]),
      { grade: "F", score: 0, variant: "err" }
    );
  });
});

describe("security evaluateSecurityHeaders & isSessionLikeCookieName", () => {
  it("penalizes unsafe-url Referrer-Policy, unsafe-none COOP, frame-ancestors *, and upgrade-only CSP", () => {
    const checks = evaluateSecurityHeaders(
      [
        { name: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        { name: "Content-Security-Policy", value: "upgrade-insecure-requests; frame-ancestors *" },
        { name: "X-Frame-Options", value: "DENY" },
        { name: "X-Content-Type-Options", value: "nosniff" },
        { name: "Referrer-Policy", value: "unsafe-url" },
        { name: "Cross-Origin-Opener-Policy", value: "unsafe-none" },
      ],
      "https://example.com/"
    );
    const byName = Object.fromEntries(checks.map((c) => [c.name, c]));
    assert.equal(byName["Content-Security-Policy"].status, "warn");
    assert.equal(byName["Frame Protection"].status, "warn");
    assert.equal(byName["Referrer-Policy"].status, "warn");
    assert.equal(byName["Cross-Origin-Opener-Policy"].status, "info");
    assert.ok(computeGrade(checks).score < 90);
  });

  it("allows subdomain wildcards and ignores unsafe-inline + https: fallbacks alongside nonce + strict-dynamic", () => {
    const checks = evaluateSecurityHeaders(
      [
        {
          name: "Content-Security-Policy",
          value:
            "default-src 'self'; script-src 'nonce-abc123' 'strict-dynamic' 'unsafe-inline' https: https://*.example.com; frame-ancestors 'none'",
        },
      ],
      "https://example.com/"
    );
    const csp = checks.find((c) => c.name === "Content-Security-Policy");
    assert.equal(csp?.status, "pass");
  });

  it("evaluates multiple CSP headers independently, catches script-src-elem/data:/https://*, Permissions-Policy *, and duplicate XFO", () => {
    const multi = evaluateSecurityHeaders(
      [
        { name: "Content-Security-Policy", value: "script-src 'self' 'unsafe-inline'" },
        { name: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { name: "Permissions-Policy", value: "camera=*" },
      ],
      "https://example.com/"
    );
    const byName = Object.fromEntries(multi.map((c) => [c.name, c]));
    assert.equal(byName["Content-Security-Policy"].status, "warn");
    assert.equal(byName["Frame Protection"].status, "pass");
    assert.equal(byName["Permissions-Policy"].status, "info");

    for (const badCsp of ["script-src-elem *", "script-src 'self' data:", "script-src https://*"]) {
      const res = evaluateSecurityHeaders(
        [{ name: "Content-Security-Policy", value: badCsp }],
        "https://example.com/"
      );
      assert.equal(
        res.find((c) => c.name === "Content-Security-Policy")?.status,
        "warn",
        `expected warn for: ${badCsp}`
      );
    }

    const dupXfo = evaluateSecurityHeaders(
      [
        { name: "X-Frame-Options", value: "SAMEORIGIN" },
        { name: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
      "https://example.com/"
    );
    assert.equal(dupXfo.find((c) => c.name === "Frame Protection")?.status, "pass");
  });

  it("reads quoted and spaced HSTS values and ignores the header on http pages", () => {
    const hsts = (value, url) =>
      evaluateSecurityHeaders([{ name: "Strict-Transport-Security", value }], url).find(
        (c) => c.name === "Strict-Transport-Security"
      ).status;
    assert.equal(hsts('max-age="31536000"; includeSubDomains', "https://example.com/"), "pass");
    assert.equal(hsts("max-age = 31536000", "https://example.com/"), "pass");
    assert.equal(hsts("max-age=300", "https://example.com/"), "warn");
    assert.equal(hsts("max-age=31536000", "http://example.com/"), "info");
  });

  it("names a short HSTS lifetime in its own unit and reports a header without effect", () => {
    const hsts = (value) => {
      const { status, summary } = evaluateSecurityHeaders(
        [{ name: "Strict-Transport-Security", value }],
        "https://example.com/"
      ).find((c) => c.name === "Strict-Transport-Security");
      return `${status}: ${summary}`;
    };
    assert.match(hsts("max-age=3600"), /^warn: Short max-age \(1h\)/);
    assert.match(hsts("max-age=300"), /^warn: Short max-age \(5m\)/);
    assert.match(hsts("max-age=86400"), /^warn: Short max-age \(1d\)/);
    assert.match(hsts("max-age=0"), /^fail: max-age=0 switches HSTS off/);
    assert.match(hsts("includeSubDomains"), /^fail: No valid max-age/);
  });

  it("matches session-like cookie names including camelCase without flagging CSRF or sidebar cookies", () => {
    assert.equal(isSessionLikeCookieName("session_id"), true);
    assert.equal(isSessionLikeCookieName("JSESSIONID"), true);
    assert.equal(isSessionLikeCookieName("auth_token"), true);
    assert.equal(isSessionLikeCookieName("authToken"), true);
    assert.equal(isSessionLikeCookieName("accessToken"), true);
    assert.equal(isSessionLikeCookieName("sessionToken"), true);
    assert.equal(isSessionLikeCookieName("sid"), true);
    assert.equal(isSessionLikeCookieName("XSRF-TOKEN"), false);
    assert.equal(isSessionLikeCookieName("csrfToken"), false);
    assert.equal(isSessionLikeCookieName("csrf_token"), false);
    assert.equal(isSessionLikeCookieName("sidebar"), false);
    assert.equal(isSessionLikeCookieName("president"), false);
  });

  it("knows the session cookies of TYPO3, Drupal, and WordPress", () => {
    const hash = "0123456789abcdef0123456789abcdef";
    const sessions = ["fe_typo_user", "be_typo_user", `SESS${hash}`, `__Secure-SSESS${hash}`];
    const logins = [`wordpress_logged_in_${hash}`, `wordpress_sec_${hash}`, `wordpress_${hash}`];
    for (const name of [...sessions, ...logins]) {
      assert.equal(isSessionLikeCookieName(name), true, name);
    }
    for (const name of ["wordpress_test_cookie", "wp-settings-1", "typo_user", "assess", hash]) {
      assert.equal(isSessionLikeCookieName(name), false, name);
    }
  });
});

describe("meta findBingPreferences", () => {
  const read = (...args) =>
    findBingPreferences(...args).map(({ name, text, source }) => `${source} ${name}=${text}`);

  it("reads the tag and the header with the name Bingbot", () => {
    assert.deepEqual(read("noarchive, AI-Training: Disallow, ai-grounding:disallowextended"), [
      "meta ai-training=disallow",
      "meta ai-grounding=disallowextended",
    ]);
    assert.deepEqual(read("", ["Bingbot: ai-training:disallow, ai-grounding:disallow"]), [
      "header ai-training=disallow",
      "header ai-grounding=disallow",
    ]);
    assert.deepEqual(read("", ["googlebot: noindex, bingbot: ai-training:allow"]), [
      "header ai-training=allow",
    ]);
  });

  it("ignores headers for other crawlers or without a name", () => {
    assert.deepEqual(read("", ["ai-training:disallow", "otherbot: ai-training:disallow"]), []);
    assert.deepEqual(read("", ["bingbot: noindex, otherbot: ai-training:disallow"]), []);
    assert.deepEqual(read(""), []);
  });
});

describe("meta hasNoIndexRobots", () => {
  it("does not take the AI preferences of Microsoft for the name of a crawler", () => {
    assert.equal(hasNoIndexRobots("ai-training:disallow, noindex", true), true);
    assert.equal(hasNoIndexRobots("ai-grounding:disallow", true), false);
    assert.equal(hasNoIndexRobots("Bingbot: ai-training:disallow", true), false);
  });

  it("ignores max-image-preview:none and other crawler-scoped tags while catching noindex/none", () => {
    assert.equal(hasNoIndexRobots("index, follow, max-image-preview:none", false), false);
    assert.equal(hasNoIndexRobots("noindex, follow", false), true);
    assert.equal(hasNoIndexRobots("none", false), true);
    assert.equal(hasNoIndexRobots("bingbot: noindex", true), false);
    assert.equal(hasNoIndexRobots("googlebot: noindex", true), true);
    assert.equal(hasNoIndexRobots("noindex", true), true);
  });
});

describe("caching parseCacheHeader", () => {
  it("classifies long immutable static caches as ok/long", () => {
    const res = parseCacheHeader("public, max-age=31536000, immutable", "", "", "js");
    assert.equal(res.bucket, "long");
    assert.equal(res.status, "ok");
  });

  it("flags no-store on static assets and accepts no-store on HTML", () => {
    const staticRes = parseCacheHeader("no-store", "", "", "css");
    assert.equal(staticRes.bucket, "bad");
    assert.equal(staticRes.status, "err");

    const htmlRes = parseCacheHeader("no-store", "", "", "html");
    assert.equal(htmlRes.bucket, "ok");
    assert.equal(htmlRes.status, "ok");
  });

  it("does not treat short max-age with immutable as a long cache", () => {
    const res = parseCacheHeader("public, max-age=60, immutable", "", "", "js");
    assert.equal(res.bucket, "short");
    assert.equal(res.status, "warn");
  });

  it("recognizes ETag revalidation when Cache-Control is absent", () => {
    const res = parseCacheHeader("", "", 'W/"abc123"', "js");
    assert.equal(res.bucket, "short");
    assert.equal(res.label, "ETag only");
  });
});

describe("requests getSiteDomain", () => {
  it("extracts registrable domain for standard and multipart TLDs", () => {
    assert.equal(getSiteDomain("cdn.assets.example.com"), "example.com");
    assert.equal(getSiteDomain("sub.shop.co.uk"), "shop.co.uk");
    assert.equal(getSiteDomain("static.news.com.au"), "news.com.au");
    assert.equal(getSiteDomain("localhost"), "localhost");
    assert.equal(getSiteDomain("127.0.0.1"), "127.0.0.1");
  });
});

describe("R3 security CSP, Referrer-Policy, COOP & session cookies", () => {
  it("checks script-src unsafe-eval and script-src-attr unsafe-inline even when script-src-elem exists", () => {
    const evalChecks = evaluateSecurityHeaders(
      [
        {
          name: "Content-Security-Policy",
          value: "script-src 'self' 'unsafe-eval'; script-src-elem 'self'",
        },
      ],
      "https://example.com/"
    );
    const evalCsp = evalChecks.find((c) => c.name === "Content-Security-Policy");
    assert.equal(evalCsp.status, "warn");
    assert.match(evalCsp.summary, /unsafe-eval/);

    const inlineChecks = evaluateSecurityHeaders(
      [
        {
          name: "Content-Security-Policy",
          value: "script-src 'self' 'unsafe-inline'; script-src-elem 'self'",
        },
      ],
      "https://example.com/"
    );
    const inlineCsp = inlineChecks.find((c) => c.name === "Content-Security-Policy");
    assert.equal(inlineCsp.status, "warn");
    assert.match(inlineCsp.summary, /unsafe-inline/);
  });

  it("flags *:443, https://*:443, and blob: but allows data: under strict-dynamic", () => {
    for (const src of ["*:443", "https://*:443", "blob:"]) {
      const checks = evaluateSecurityHeaders(
        [{ name: "Content-Security-Policy", value: `script-src 'self' ${src}` }],
        "https://example.com/"
      );
      const csp = checks.find((c) => c.name === "Content-Security-Policy");
      assert.equal(csp.status, "warn", `Expected warn for ${src}`);
    }

    const strictChecks = evaluateSecurityHeaders(
      [{ name: "Content-Security-Policy", value: "script-src 'nonce-abc' 'strict-dynamic' data:" }],
      "https://example.com/"
    );
    const strictCsp = strictChecks.find((c) => c.name === "Content-Security-Policy");
    assert.equal(strictCsp.status, "pass");
  });

  it("handles unknown trailing Referrer-Policy tokens, noopener-allow-popups COOP, and ASPSESSIONID", () => {
    const checks = evaluateSecurityHeaders(
      [
        { name: "Referrer-Policy", value: "no-referrer, future-unknown-policy" },
        { name: "Cross-Origin-Opener-Policy", value: "noopener-allow-popups" },
      ],
      "https://example.com/"
    );
    assert.equal(checks.find((c) => c.name === "Referrer-Policy").status, "pass");
    assert.equal(checks.find((c) => c.name === "Cross-Origin-Opener-Policy").status, "pass");
    assert.equal(isSessionLikeCookieName("ASPSESSIONIDQSTQTSBD"), true);
  });

  it("handles spaced max-image-preview: none, multiple X-Robots-Tag headers, and unavailable_after dates", () => {
    assert.equal(hasNoIndexRobots("max-image-preview: none", false), false);
    assert.equal(hasNoIndexRobots("badbot: nofollow, noindex", true), false);
    assert.equal(hasNoIndexRobots("googlebot: nofollow, noindex", true), true);
    // F1: separate headers must not bleed crawler scope across headers
    assert.equal(hasNoIndexRobots(["otherbot: nofollow", "noindex"], true), true);
    assert.equal(hasNoIndexRobots(["otherbot: nofollow", "otherbot: noindex"], true), false);
    // F1: unavailable_after RFC date contains comma + colon and must not be parsed as a crawler prefix
    assert.equal(
      hasNoIndexRobots("unavailable_after: Wed, 03 Sep 2025 13:09:53 GMT, noindex", true),
      true
    );
    assert.equal(
      hasNoIndexRobots(
        "googlebot: unavailable_after: Wed, 03 Sep 2025 13:09:53 GMT, noindex",
        true
      ),
      true
    );
    assert.equal(
      hasNoIndexRobots("badbot: unavailable_after: Wed, 03 Sep 2025 13:09:53 GMT, noindex", true),
      false
    );
    // Crawler names can start with a digit
    assert.equal(hasNoIndexRobots("360spider: noindex", true), false);
    assert.equal(hasNoIndexRobots("360spider: nofollow, noindex", true), false);
  });
});

describe("cache header details", () => {
  it("reads a quoted max-age and names directives without a lifetime", () => {
    assert.equal(parseCacheHeader('max-age="31536000"', "", "", "script").bucket, "long");
    assert.equal(parseCacheHeader("public", "", "", "script").label, "public");
    assert.equal(parseCacheHeader("must-revalidate", "", "", "script").label, "must-revalidate");
  });
});

describe("several Content-Security-Policy headers", () => {
  const cspOf = (...values) =>
    evaluateSecurityHeaders(
      values.map((value) => ({ name: "Content-Security-Policy", value })),
      "https://example.com/"
    ).find((c) => c.name === "Content-Security-Policy");

  it("counts only what every policy allows", () => {
    const eitherOr = cspOf("script-src 'self' 'unsafe-inline'", "script-src 'self' 'unsafe-eval'");
    assert.equal(eitherOr.status, "pass");
    const both = cspOf(
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "script-src 'self' 'unsafe-eval'"
    );
    assert.equal(both.status, "warn");
    assert.match(both.summary, /unsafe-eval/);
    assert.doesNotMatch(both.summary, /unsafe-inline/);
  });
});
