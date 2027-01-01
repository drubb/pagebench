import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkLinks,
  isSkippedLink,
  MAX_LINK_CHECKS,
  rateLinkStatus,
} from "../../popup/tools/link-check.js";

const PAGE = "https://example.com/page";

describe("check for broken links", () => {
  it("calls only 404 and 410 broken", () => {
    assert.deepEqual([404, 410].map(rateLinkStatus), ["broken", "broken"]);
    assert.deepEqual([200, 204, 304].map(rateLinkStatus), ["ok", "ok", "ok"]);
    for (const status of [0, 401, 403, 405, 429, 500, 503, 999]) {
      assert.equal(rateLinkStatus(status), "unknown");
    }
  });

  it("leaves out links that can start an action, and private hosts", () => {
    const skipped = [
      "https://example.com/logout",
      "https://example.com/user/sign-out?x=1",
      "https://example.com/newsletter/unsubscribe/42",
      "https://example.com/abmelden",
      "https://example.com/mail?token=abc",
      "https://example.com/cart?action=delete",
      "http://192.168.1.1/",
      "http://localhost:3000/",
      "not a url",
    ];
    for (const url of skipped) assert.equal(isSkippedLink(url, PAGE), true, url);
    const checked = [
      "https://example.com/blog/catalogue",
      "https://example.com/tokenizer",
      "https://example.com/deleted-scenes",
      "https://other.example/?id=5",
    ];
    for (const url of checked) assert.equal(isSkippedLink(url, PAGE), false, url);
    assert.equal(isSkippedLink("http://localhost:3000/a", "http://localhost:3000/"), false);
  });

  const run = async (urls, options = {}) => {
    const results = {};
    const requested = [];
    let last;
    await checkLinks({
      urls,
      pageUrl: PAGE,
      signal: new AbortController().signal,
      check: async (url) => {
        requested.push(url);
        return { state: "ok", status: 200 };
      },
      onResults(batch, done, total) {
        Object.assign(results, batch);
        last = [done, total];
      },
      ...options,
    });
    return { results, requested, last };
  };

  it("has a limit and reports all addresses", async () => {
    const urls = Array.from({ length: MAX_LINK_CHECKS + 5 }, (_, i) => `https://a.example/${i}`);
    const { results, requested, last } = await run(["https://a.example/logout", ...urls]);
    assert.equal(requested.length, MAX_LINK_CHECKS);
    assert.deepEqual(last, [MAX_LINK_CHECKS, MAX_LINK_CHECKS]);
    assert.equal(Object.keys(results).length, urls.length + 1);
    assert.equal(Object.values(results).filter((r) => r.state === "skipped").length, 6);
  });

  it("stops after an abort", async () => {
    const stop = new AbortController();
    const urls = Array.from({ length: 50 }, (_, i) => `https://a.example/${i}`);
    let count = 0;
    const { last } = await run(urls, {
      signal: stop.signal,
      check: async () => {
        if (++count === 12) stop.abort();
        return { state: "ok", status: 200 };
      },
    });
    assert.ok(count < 20);
    assert.ok(last[0] < 20);
  });
});
