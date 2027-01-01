import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cookieAppliesToHost,
  getSiteDomain,
  getTabCookieStoreId,
  getViewportPreset,
  isAllowedImageFetchTarget,
  isInjectableUrl,
  isMatchingTabUrl,
  isPrivateHostname,
  normalizeHeaders,
  normalizeUrlWithoutHash,
  parseStrictContentLength,
  resolveViewport,
  sanitizeUrlCredentials,
  VIEWPORT_PRESETS,
} from "../../popup/tools/shared.js";

describe("isInjectableUrl", () => {
  it("allows standard http and https URLs including localhost", () => {
    assert.equal(isInjectableUrl("https://example.com/"), true);
    assert.equal(isInjectableUrl("http://localhost:3000/app"), true);
    assert.equal(isInjectableUrl("http://127.0.0.1:8080"), true);
  });

  it("rejects browser internal, file, extension, and store URLs", () => {
    assert.equal(isInjectableUrl("chrome://extensions"), false);
    assert.equal(isInjectableUrl("chrome-extension://abcdef/popup.html"), false);
    assert.equal(isInjectableUrl("about:blank"), false);
    assert.equal(isInjectableUrl("file:///tmp/index.html"), false);
    assert.equal(isInjectableUrl("https://chromewebstore.google.com/detail/xyz"), false);
    assert.equal(isInjectableUrl("https://chrome.google.com/webstore/detail/xyz"), false);
    assert.equal(isInjectableUrl("https://microsoftedge.microsoft.com/addons/detail/xyz"), false);
  });

  it("rejects malformed and non-string inputs", () => {
    assert.equal(isInjectableUrl(""), false);
    assert.equal(isInjectableUrl("http://"), false);
    assert.equal(isInjectableUrl(null), false);
    assert.equal(isInjectableUrl(undefined), false);
  });
});

describe("SSRF guards: isPrivateHostname & isAllowedImageFetchTarget", () => {
  it("identifies loopback, RFC1918, link-local, and IPv6 local hostnames", () => {
    for (const host of [
      "localhost",
      "localhost.",
      "app.localhost",
      "app.localhost.",
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "0.0.0.0",
      "[::1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:7f00:1]",
      "[::ffff:10.0.0.5]",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
    ]) {
      assert.equal(isPrivateHostname(host), true, `expected private: ${host}`);
    }
    for (const pub of [
      "example.com",
      "fda.gov",
      "fcbarcelona.com",
      "172.32.0.1",
      "8.8.8.8",
      "[::ffff:8.8.8.8]",
    ]) {
      assert.equal(isPrivateHostname(pub), false, `expected public: ${pub}`);
    }
  });

  it("blocks public-to-private fetches while allowing local-to-local and public-to-public", () => {
    assert.equal(
      isAllowedImageFetchTarget("http://127.0.0.1:8080/secret.png", "https://example.com/"),
      false
    );
    assert.equal(
      isAllowedImageFetchTarget("http://169.254.169.254/latest/meta-data/", "https://example.com/"),
      false
    );
    assert.equal(
      isAllowedImageFetchTarget("http://localhost:3000/logo.png", "http://localhost:3000/"),
      true
    );
    assert.equal(
      isAllowedImageFetchTarget("https://cdn.example.com/hero.webp", "https://example.com/"),
      true
    );
    assert.equal(isAllowedImageFetchTarget("file:///etc/passwd", "http://localhost:3000/"), false);
  });
});

describe("normalizeHeaders", () => {
  it("redacts sensitive authentication and cookie headers regardless of casing", () => {
    const out = normalizeHeaders([
      { name: "Authorization", value: "Bearer super-secret" },
      { name: "proxy-authorization", value: "Basic abc" },
      { name: "Cookie", value: "sid=12345" },
      { name: "Set-Cookie", value: "sid=12345; HttpOnly; Secure" },
      { name: "Content-Security-Policy", value: "default-src 'self'" },
      { name: "X-Binary", binaryValue: [1, 2, 3] },
    ]);

    assert.deepEqual(out, [
      { name: "Authorization", value: "[redacted]" },
      { name: "proxy-authorization", value: "[redacted]" },
      { name: "Cookie", value: "[redacted]" },
      { name: "Set-Cookie", value: "[redacted]" },
      { name: "Content-Security-Policy", value: "default-src 'self'" },
      { name: "X-Binary", value: "[binary value]" },
    ]);
  });
});

describe("parseStrictContentLength", () => {
  it("accepts non-negative integer strings and rejects partial or malformed values", () => {
    assert.equal(parseStrictContentLength("0"), 0);
    assert.equal(parseStrictContentLength(" 4096 "), 4096);
    assert.ok(Number.isNaN(parseStrictContentLength("123abc")));
    assert.ok(Number.isNaN(parseStrictContentLength("-10")));
    assert.ok(Number.isNaN(parseStrictContentLength("")));
    assert.ok(Number.isNaN(parseStrictContentLength(null)));
  });
});

describe("URL matching & compact public suffix domain helper", () => {
  it("compares URLs ignoring hash fragments and supports SPA navigationUrl fallback", () => {
    assert.equal(
      normalizeUrlWithoutHash("https://example.com/a?x=1#top"),
      "https://example.com/a?x=1"
    );
    assert.equal(
      isMatchingTabUrl("https://example.com/page#one", "https://example.com/page#two"),
      true
    );
    assert.equal(
      isMatchingTabUrl("https://example.com/page-a", "https://example.com/page-b"),
      false
    );
    // SPA pushState: tabUrl changed to /page-b, but document navigation entry is still /page-a
    assert.equal(
      isMatchingTabUrl(
        "https://example.com/page-a",
        "https://example.com/page-b",
        "https://example.com/page-a"
      ),
      true
    );
    // Credential stripping
    assert.equal(
      sanitizeUrlCredentials("https://alice:secret@example.com/path?q=1"),
      "https://example.com/path?q=1"
    );
  });

  it("handles verified public suffixes with longest-match and avoids false-positive corporate domains", () => {
    assert.equal(getSiteDomain("app.user.github.io"), "user.github.io");
    assert.equal(getSiteDomain("preview.my-app.vercel.app"), "my-app.vercel.app");
    assert.equal(getSiteDomain("sub.site.netlify.app"), "site.netlify.app");
    assert.equal(getSiteDomain("www.shop.com.pl"), "shop.com.pl");
    // Wildcard PSL suffixes (*.run.app, *.replit.dev)
    assert.equal(getSiteDomain("my-app.a.run.app"), "my-app.a.run.app");
    assert.equal(getSiteDomain("sub.my-app.a.run.app"), "my-app.a.run.app");
    assert.equal(getSiteDomain("other.a.run.app"), "other.a.run.app");
    assert.equal(getSiteDomain("my-repl.spock.replit.dev"), "my-repl.spock.replit.dev");
    assert.equal(getSiteDomain("web.my-app.up.railway.app"), "my-app.up.railway.app");
    assert.equal(getSiteDomain("www.wien.gv.at"), "wien.gv.at");
    assert.equal(getSiteDomain("www.shop.co.hu"), "shop.co.hu");
    assert.equal(getSiteDomain("www.shop.com.hr"), "shop.com.hr");
    assert.equal(getSiteDomain("www.portale.gov.it"), "portale.gov.it");
    assert.equal(getSiteDomain("www.impots.gouv.fr"), "impots.gouv.fr");
    assert.equal(getSiteDomain("www.data.go.kr"), "data.go.kr");
    assert.equal(getSiteDomain("demo.ngrok-free.app"), "demo.ngrok-free.app");
    assert.equal(getSiteDomain("demo.trycloudflare.com"), "demo.trycloudflare.com");
    // 3-part PSL suffix
    assert.equal(getSiteDomain("my-bucket.s3.amazonaws.com"), "my-bucket.s3.amazonaws.com");
    // Corporate domains not in PSL stay first-party across subdomains
    assert.equal(getSiteDomain("cdn.shopify.com"), "shopify.com");
    assert.equal(getSiteDomain("www.shopify.com"), "shopify.com");
    // Private IPv6 edge cases (including URL-normalized [::7f00:1] from [::127.0.0.1])
    assert.equal(isPrivateHostname("[::127.0.0.1]"), true);
    assert.equal(isPrivateHostname(new URL("http://[::127.0.0.1]/").hostname), true);
    assert.equal(isPrivateHostname("[::7f00:1]"), true);
    assert.equal(isPrivateHostname("[::808:808]"), false);
    assert.equal(isPrivateHostname("[feb0::1]"), true);
  });

  it("matches host-only and parent-domain cookies accurately", () => {
    assert.equal(
      cookieAppliesToHost({ domain: ".shop.test", hostOnly: false }, "www.shop.test"),
      true
    );
    assert.equal(
      cookieAppliesToHost({ domain: "shop.test", hostOnly: true }, "www.shop.test"),
      false
    );
    assert.equal(
      cookieAppliesToHost({ domain: "www.shop.test", hostOnly: true }, "www.shop.test"),
      true
    );
    assert.equal(
      cookieAppliesToHost({ domain: ".other.shop.test", hostOnly: false }, "www.shop.test"),
      false
    );
  });
});

describe("viewport presets and metrics", () => {
  it("defines unique presets across phone, tablet, and desktop groups", () => {
    assert.equal(VIEWPORT_PRESETS.length, 11);
    const ids = new Set(VIEWPORT_PRESETS.map((p) => p.id));
    assert.equal(ids.size, VIEWPORT_PRESETS.length);
    assert.equal(getViewportPreset("phone-std")?.width, 390);
    assert.equal(getViewportPreset("desktop-wide")?.width, 2560);
    assert.equal(getViewportPreset("unknown"), null);
    assert.equal(getViewportPreset(""), null);
  });

  it("resolves presets and swaps width and height on rotation", () => {
    assert.deepEqual(resolveViewport({ presetId: "phone-compact" }), {
      presetId: "phone-compact",
      group: "phone",
      rotated: false,
      width: 375,
      height: 667,
    });
    const landscape = resolveViewport({ presetId: "phone-compact", rotated: true });
    assert.deepEqual([landscape.width, landscape.height, landscape.rotated], [667, 375, true]);
    assert.equal(resolveViewport({ presetId: "unknown" }), null);
    assert.equal(resolveViewport(), null);
  });

  it("clamps custom sizes and derives the frame type from them", () => {
    const custom = (width, height) => resolveViewport({ presetId: "custom", width, height });
    assert.deepEqual([custom(412, 915).width, custom(412, 915).height], [412, 915]);
    assert.equal(custom(412, 915).group, "phone");
    assert.equal(custom(915, 412).group, "phone");
    assert.equal(custom(800, 1200).group, "tablet");
    assert.equal(custom(1600, 900).group, "desktop");
    assert.deepEqual([custom(1, 99999).width, custom(1, 99999).height], [200, 4000]);
    assert.deepEqual([custom(null, "abc").width, custom(null, "abc").height], [360, 800]);
  });
});

describe("country suffixes", () => {
  it("keeps sites under second-level country domains apart", () => {
    assert.equal(getSiteDomain("www.shop.com.uy"), "shop.com.uy");
    assert.equal(getSiteDomain("www.site.on.ca"), "site.on.ca");
    assert.equal(getSiteDomain("www.example.ca"), "example.ca");
  });
});

describe("getTabCookieStoreId", () => {
  const withStores = async (stores, run) => {
    const before = globalThis.chrome;
    globalThis.chrome = { cookies: { getAllCookieStores: async () => stores } };
    try {
      await run();
    } finally {
      globalThis.chrome = before;
    }
  };
  const stores = [
    { id: "0", tabIds: [1, 2] },
    { id: "1", tabIds: [7] },
  ];

  it("uses the store of the inspected tab, also in incognito windows", async () => {
    await withStores(stores, async () => {
      assert.equal(await getTabCookieStoreId({ id: 2 }), "0");
      assert.equal(await getTabCookieStoreId({ id: 7 }), "1");
    });
  });

  it("does not fall back to another store", async () => {
    await withStores(stores, () => assert.rejects(getTabCookieStoreId({ id: 99 })));
  });
});
