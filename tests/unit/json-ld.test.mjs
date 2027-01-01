import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyzeBlocks } from "../../popup/tools/json-ld.js";
import { isDevelopmentHostname } from "../../popup/tools/shared.js";

const PAGE = "https://www.shop.com/en/page?a=1";
const analyze = (data, pageUrl = PAGE, baseUrl = pageUrl) =>
  analyzeBlocks([{ data }], pageUrl, baseUrl);
const warningFor = (property, value, pageUrl) =>
  analyze({ [property]: value }, pageUrl).getWarning(property, value);

describe("JSON-LD warnings", () => {
  it("finds local and development addresses", () => {
    for (const url of [
      "https://www.shop.com.ddev.site/a.jpg",
      "http://localhost:3000/",
      "//192.168.1.5/a.jpg",
      "https://shop.test",
      "http://web/a.jpg",
    ]) {
      assert.equal(warningFor("image", url), "local", url);
      assert.equal(warningFor("isPartOf", { "@id": url }), "local", url);
      assert.notEqual(warningFor("image", url, "https://shop.ddev.site/"), "local", url);
    }
    for (const text of [
      "https://cdn.other.com/a.jpg",
      "https://localhost.com/",
      "https://mytest.de/",
      "http://localhost is the local computer",
      "localhost",
    ]) {
      assert.equal(warningFor("description", text), "", text);
    }
  });

  it("finds URLs that are not absolute, only in properties for URLs", () => {
    for (const url of ["/a.jpg", "a.jpg", "www.shop.com", "//cdn.other.com/a.jpg", "#top"]) {
      assert.equal(warningFor("image", url), "relative", url);
      assert.equal(warningFor("name", url), "", url);
      assert.equal(warningFor("license", url), "", url);
    }
    for (const url of ["https://a.com/", "HTTPS://a.com/", "data:image/png;base64,AA", " ", 5]) {
      assert.equal(warningFor("image", url), "", String(url));
    }
  });

  it("finds references without a target", () => {
    const { getWarning, getTarget } = analyzeBlocks(
      [
        { data: { "@type": "WebPage", "@id": "#page", publisher: { "@id": "#gone" } } },
        { data: { "@graph": [{ "@id": "https://www.shop.com/#org", name: "Shop" }] } },
      ],
      PAGE
    );
    const check = (id) => getWarning("publisher", { "@id": id });
    // Relative IDs belong to the address of the page
    assert.equal(check("#page"), "");
    assert.equal(check(`${PAGE}#page`), "");
    assert.equal(getTarget(`${PAGE}#page`), "WebPage");
    assert.equal(check("https://www.shop.com/#org"), "");
    assert.equal(getTarget("/#org"), "Shop");

    assert.equal(check("#gone"), "missing");
    assert.equal(check("#org"), "missing");
    // Another spelling of the address is another ID
    assert.equal(check("http://www.shop.com/#org"), "missing");
    assert.equal(check("https://shop.com/#org"), "missing");

    // These can name a page or a thing on another site
    assert.equal(check("https://www.shop.com/about"), "");
    assert.equal(check("https://www.wikidata.org/wiki/Q42#id"), "");
    assert.equal(check("https://schema.org/InStock"), "");
  });

  it("resolves IDs with the base address of the page", () => {
    const data = [{ "@id": "https://www.shop.com/#org", name: "Shop" }];
    assert.equal(analyze(data, PAGE, "https://www.shop.com/").getTarget("#org"), "Shop");
  });

  it("does not report missing targets if a block is unreadable", () => {
    const data = { publisher: { "@id": "#gone" } };
    const analysis = analyzeBlocks([{ data }, { error: "Unexpected token" }], PAGE);
    assert.equal(analysis.getWarning("publisher", data.publisher), "");
  });

  it("counts the warnings of nested objects and lists", () => {
    const data = {
      "@context": "http://localhost/context",
      image: ["/a.jpg", "https://a.com/b.jpg", { "@type": "ImageObject", url: "/c.jpg" }],
      publisher: { "@id": "#gone" },
      name: null,
    };
    const { countWarnings } = analyze(data);
    assert.equal(countWarnings(data), 3);
    assert.equal(countWarnings(data.image), 2);
    assert.equal(countWarnings(data.image[2]), 1);
    assert.equal(countWarnings(undefined), 0);
  });
});

describe("shared isDevelopmentHostname", () => {
  it("accepts public hosts", () => {
    for (const host of ["shop.com", "test.de", "local.shop.com", "8.8.8.8", "[2001:db8::1]", ""]) {
      assert.equal(isDevelopmentHostname(host), false, host);
    }
    for (const host of ["shop.local", "SHOP.TEST.", "[::1]", "10.0.0.1", "web", "a.lndo.site"]) {
      assert.equal(isDevelopmentHostname(host), true, host);
    }
  });
});
