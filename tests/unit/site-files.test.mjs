import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { gzipSync } from "node:zlib";
import {
  checkAccess,
  checkAiCrawlers,
  checkSiteFiles,
  checkTrainingSignal,
  compareTexts,
  fetchSiteFile,
  findFileLinks,
  getFileState,
  getMarkdownUrls,
  getPagePath,
  getPreferences,
  MAX_SITEMAPS,
  parseLinkHeader,
  parseLlms,
  parseRobots,
  parseTdmrep,
  rateMissingPage,
  searchSitemaps,
} from "../../popup/tools/site-files.js";

const SITE = "https://example.com";
const makeFile = (url, text = "", changes = {}) => ({
  url,
  finalUrl: url,
  status: 200,
  type: "text/plain",
  text,
  isCut: false,
  ...changes,
});
const canRead = (text, path, crawler = "Googlebot") =>
  checkAccess(parseRobots(text), crawler, getPagePath(SITE + path)).isAllowed;
const problemsOf = (text) => parseRobots(text).problems.map(({ type, line }) => [type, line]);

describe("robots.txt", () => {
  it("uses the longest rule, and allow for equal rules", () => {
    const text = "User-agent: *\nDisallow: /shop\nAllow: /shop/open\nDisallow: /same\nAllow: /same";
    assert.equal(canRead(text, "/shop/x"), false);
    assert.equal(canRead(text, "/shop/open/1"), true);
    assert.equal(canRead(text, "/same"), true);
    assert.equal(canRead(text, "/Shop"), true);
    assert.equal(canRead("User-agent: *\nDisallow:", "/a"), true);
    assert.equal(canRead("", "/a"), true);
  });

  it("knows * and $", () => {
    const text =
      "User-agent: *\nDisallow: /*.pdf$\nDisallow: /a/*/c\nDisallow: /end$\nDisallow: *?id=";
    assert.equal(canRead(text, "/x/file.pdf"), false);
    assert.equal(canRead(text, "/x/file.pdf?x=1"), true);
    assert.equal(canRead(text, "/a/b/c/d"), false);
    assert.equal(canRead(text, "/a/c"), true);
    assert.equal(canRead(text, "/end"), false);
    assert.equal(canRead(text, "/end/"), true);
    assert.equal(canRead(text, "/list?id=3"), false);
    // The same text must not count for the star and for the end
    assert.equal(canRead("User-agent: *\nDisallow: /ab*b$", "/ab"), true);
  });

  it("stays fast with many stars", () => {
    const pattern = `/${"*a".repeat(2000)}$`;
    const start = performance.now();
    canRead(`User-agent: *\nDisallow: ${pattern}`, `/${"a".repeat(1900)}b`);
    assert.ok(performance.now() - start < 500);
  });

  it("compares encoded and plain characters", () => {
    const text = "User-agent: *\nDisallow: /über\nDisallow: /%7Ejoe\nDisallow: /a%2fb";
    assert.equal(canRead(text, "/über/uns"), false);
    assert.equal(canRead(text, "/~joe"), false);
    assert.equal(canRead(text, "/a%2Fb"), false);
    assert.equal(canRead(text, "/a/b"), true);
  });

  it("finds the group of a crawler", () => {
    const text = `User-agent: GPTBot/1.1
      User-Agent: ccbot # comment
      Disallow: /
      User-agent: *
      Disallow: /private
      User-agent: gptbot
      Allow: /open`;
    assert.equal(canRead(text, "/x", "GPTBot"), false);
    assert.equal(canRead(text, "/open", "GPTBot"), true);
    assert.equal(canRead(text, "/x", "CCBot"), false);
    assert.equal(canRead(text, "/x", "ClaudeBot"), true);
    assert.equal(canRead(text, "/private", "ClaudeBot"), false);
    // A named group replaces the general one
    assert.equal(
      canRead(`${text}\nUser-agent: ClaudeBot\nDisallow:`, "/private", "ClaudeBot"),
      true
    );
  });

  it("does not end a group at other records", () => {
    const text = `User-agent: a\nSitemap: ${SITE}/s.xml\nCrawl-delay: 5\n\nUser-agent: Googlebot\nDisallow: /`;
    assert.equal(canRead(text, "/x", "a"), false);
    assert.deepEqual(parseRobots(text).sitemaps, [`${SITE}/s.xml`]);
  });

  it("reports problems with their lines", () => {
    assert.deepEqual(
      problemsOf(
        "Disallow: /a\r\nUser-agent: *\r\nDisallow: b\r\nDisallow /c\r\nSitemap: /map.xml\r\nNoindex: /d\r\nFoo: 1"
      ),
      [
        ["noAgent", 1],
        ["path", 3],
        ["syntax", 4],
        ["sitemap", 5],
        ["noindex", 6],
        ["unknown", 7],
      ]
    );
    const good = `# Comment\nUser-agent: *\nCrawl-delay: 1\nDisallow:\nAllow: *.css\nHost: x\nContent-Signal: search=yes\n\nSitemap: ${SITE}/a.xml`;
    assert.deepEqual(problemsOf(good), []);
  });

  it("keeps the shared signal against AI training apart from the access", () => {
    const signal = "User-agent: __USAGE_AI-Training\nDisallow: /\nAllow: /press/\n";
    const read = (text, path, name) =>
      checkAiCrawlers(parseRobots(text), path).find((crawler) => crawler.name === name);
    assert.deepEqual(parseRobots(signal).problems, []);
    const claude = read(signal, "/a", "ClaudeBot");
    assert.equal(claude.isAllowed, true);
    assert.equal(claude.refusal, "used");
    assert.equal(read(signal, "/a", "Google-Extended").refusal, "planned");
    assert.equal(read(signal, "/a", "GPTBot").refusal, "");
    assert.equal(read(signal, "/a", "Claude-SearchBot").refusal, "");
    assert.equal(read(signal, "/press/1", "ClaudeBot").refusal, "");
    // A group with the name of the crawler has priority, also if it permits everything
    const named = `${signal}\nUser-agent: ClaudeBot\nDisallow:`;
    assert.equal(read(named, "/a", "ClaudeBot").refusal, "");
    // A blocked crawler stays blocked
    const blocked = read(`${signal}\nUser-agent: *\nDisallow: /`, "/a", "ClaudeBot");
    assert.deepEqual([blocked.isAllowed, blocked.refusal], [false, ""]);
  });

  it("does not read the signal from the general group", () => {
    const check = (text) => checkTrainingSignal(parseRobots(text), "/a");
    assert.equal(check("User-agent: *\nDisallow: /"), null);
    assert.equal(check("User-agent: GPTBot\nDisallow: /"), null);
    assert.deepEqual(check("User-agent: GPTBot\nUser-agent: __usage_ai-training\nDisallow: /"), {
      isAllowed: false,
      rule: "Disallow: /",
    });
    assert.deepEqual(check("User-agent: __usage_ai-training\nDisallow: /b"), {
      isAllowed: true,
      rule: "",
    });
  });

  it("gives the preferences for AI use of the page", () => {
    const text = `User-agent: *
      Content-Signal: search=yes, ai-train=no
      Content-Usage: train-ai=n
      Content-Usage: /ok/ train-ai=y
      Allow: /
      User-agent: GPTBot
      Content-Usage: /other/ train-ai=y`;
    const read = (path) =>
      getPreferences(parseRobots(text), getPagePath(SITE + path)).map((item) => item.text);
    assert.deepEqual(read("/"), ["search=yes, ai-train=no", "train-ai=n"]);
    assert.deepEqual(read("/ok/1"), ["search=yes, ai-train=no", "train-ai=y"]);
  });
});

describe("files of a site", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("requests without cookies, referrer, and cache, and unpacks gzip files", async () => {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push([url, options]);
      return new Response(gzipSync("<urlset/>"), {
        headers: { "Content-Type": "application/gzip" },
      });
    };
    const file = await fetchSiteFile(`${SITE}/a.xml.gz`, {
      pageUrl: SITE,
      accept: "text/markdown",
    });
    assert.equal(file.text, "<urlset/>");
    const [[, options]] = calls;
    assert.equal(options.credentials, "omit");
    assert.equal(options.referrerPolicy, "no-referrer");
    assert.equal(options.cache, "no-store");
    assert.deepEqual(options.headers, { Accept: "text/markdown" });
  });

  it("limits the size, and never contacts a private host from a public page", async () => {
    let count = 0;
    globalThis.fetch = async () => {
      count++;
      return new Response("x".repeat(5000));
    };
    const file = await fetchSiteFile(`${SITE}/a`, { pageUrl: SITE, maxBytes: 1000 });
    assert.equal(file.isCut, true);
    const local = await fetchSiteFile("http://192.168.0.1/s.xml", { pageUrl: SITE });
    assert.equal(local.status, 0);
    assert.equal(count, 1);
  });

  it("separates files from HTML pages and errors", () => {
    const state = (text, changes) => getFileState(makeFile(`${SITE}/llms.txt`, text, changes));
    assert.equal(state("# Title"), "found");
    assert.equal(state(""), "found");
    assert.equal(state("<!-- x -->\n<!DOCTYPE html><p>"), "html");
    assert.equal(state("# Title\n<html>"), "found");
    assert.equal(state("<html>", { finalUrl: "https://login.example.org/" }), "unclear");
    assert.equal(state('<!doctype html><link href="/_fs-ch-1T/styles.css">'), "wall");
    assert.equal(state("", { status: 404 }), "missing");
    assert.equal(state("", { status: 403 }), "unclear");
    assert.equal(state("", { status: 503 }), "error");
    assert.equal(state("", { status: 0 }), "network");
  });

  it("rates the answer for an address that does not exist", () => {
    const rate = (changes) => rateMissingPage(makeFile(`${SITE}/x`, "", changes));
    assert.equal(rate({ status: 404 }), "ok");
    assert.equal(rate({ status: 410 }), "ok");
    assert.equal(rate({}), "soft");
    assert.equal(rate({ finalUrl: `${SITE}/` }), "redirect");
    assert.equal(rate({ finalUrl: "https://login.example.org/" }), "unclear");
    assert.equal(rate({ status: 403 }), "unclear");
    const wall = makeFile(`${SITE}/x`, '<!doctype html><script src="/.within.website/x.js">');
    assert.equal(rateMissingPage(wall), "unclear");
  });

  it("reads llms.txt", () => {
    assert.deepEqual(parseLlms("\n# My site\n> Text\n## Docs\n- [A](/a.md): x\n- [B](b.md)"), {
      title: "My site",
      linkCount: 2,
    });
    assert.equal(parseLlms("Site\n====").title, "Site");
    assert.equal(parseLlms("## Only h2\n# Later").title, "");
    const start = performance.now();
    parseLlms("[".repeat(500_000));
    assert.ok(performance.now() - start < 1000);
  });

  it("reads tdmrep.json, where the first rule counts", () => {
    const rules = [
      { location: "/open/", "tdm-reservation": 0 },
      { location: "/", "tdm-reservation": 1, "tdm-policy": `${SITE}/policy.json` },
    ];
    const read = (value, path) => parseTdmrep(JSON.stringify(value), path);
    assert.equal(read(rules, "/open/1").reservation, 0);
    assert.deepEqual(read(rules, "/x"), {
      isValid: true,
      reservation: 1,
      policy: `${SITE}/policy.json`,
    });
    assert.equal(read(rules.slice(0, 1), "/x").reservation, null);
    assert.equal(read(rules[1], "/x").isValid, false);
    assert.equal(read([null], "/x").isValid, false);
    assert.equal(parseTdmrep("{", "/x").isValid, false);
  });

  it("knows the usual addresses of Markdown versions", () => {
    const read = (path) => getMarkdownUrls(SITE + path).map((url) => url.slice(SITE.length));
    assert.deepEqual(read("/"), ["/index.html.md", "/index.md"]);
    assert.deepEqual(read("/docs/?a=1#b"), ["/docs/index.html.md", "/docs/index.md", "/docs.md"]);
    assert.deepEqual(read("/docs/a.html"), ["/docs/a.html.md", "/docs/a.md"]);
    assert.deepEqual(read("/docs/v1.2"), ["/docs/v1.2.md"]);
    assert.deepEqual(read("/readme.md"), []);
  });

  it("reads Link headers", () => {
    const value = `</a.md>; rel="alternate"; type="text/markdown", </docs/llms.txt>; rel=describedby, </x,y.css>; rel=preload`;
    const links = parseLinkHeader(value, `${SITE}/docs/`);
    assert.equal(links.length, 3);
    assert.deepEqual(findFileLinks(links), {
      markdown: [`${SITE}/a.md`],
      llms: [`${SITE}/docs/llms.txt`],
      sitemaps: [],
    });
    assert.deepEqual(parseLinkHeader("nonsense", SITE), []);
  });
});

describe("sitemaps", () => {
  const parse = ({ text }) => JSON.parse(text);
  const search = (files, changes = {}) => {
    const loaded = [];
    const load = async (url) => {
      loaded.push(url);
      return files[url]
        ? makeFile(url, JSON.stringify(files[url]))
        : makeFile(url, "", { status: 404 });
    };
    const options = { urls: [`${SITE}/s.xml`], pageUrls: [`${SITE}/a`], load, parse, ...changes };
    return searchSitemaps(options).then((result) => ({ ...result, loaded }));
  };

  it("finds the page in a file of the index", async () => {
    const result = await search({
      [`${SITE}/s.xml`]: { kind: "sitemapindex", urls: [`${SITE}/1.xml`, `${SITE}/s.xml`] },
      [`${SITE}/1.xml`]: { kind: "urlset", urls: [`${SITE}/b`, `${SITE}/a`] },
    });
    assert.equal(result.foundIn, `${SITE}/1.xml`);
    assert.equal(result.loaded.length, 2);
    assert.equal(result.openCount, 0);
  });

  it("stops at the limit and says so", async () => {
    const children = Array.from({ length: 30 }, (_, i) => `${SITE}/${i}.xml`);
    const files = Object.fromEntries(
      children.map((url) => [url, { kind: "urlset", urls: [`${SITE}/b`] }])
    );
    files[`${SITE}/s.xml`] = { kind: "sitemapindex", urls: children };
    const result = await search(files);
    assert.equal(result.files.length, MAX_SITEMAPS);
    assert.equal(result.isComplete, false);
    assert.equal(result.openCount, 31 - MAX_SITEMAPS);
  });

  it("reports missing and invalid files, and entries of another host", async () => {
    const urls = ["gone", "bad", "other"].map((name) => `${SITE}/${name}.xml`);
    const result = await search(
      {
        [urls[1]]: { kind: "", urls: [] },
        [urls[2]]: { kind: "urlset", urls: ["https://live.example.com/a"] },
      },
      { urls }
    );
    assert.deepEqual(result.files.map(({ state }) => state).sort(), [
      "found",
      "invalid",
      "missing",
    ]);
    assert.equal(result.otherOrigin, "https://live.example.com");
    assert.equal(result.isComplete, false);
  });

  it("is complete if all files were read", async () => {
    const result = await search({ [`${SITE}/s.xml`]: { kind: "urlset", urls: [`${SITE}/b`] } });
    assert.equal(result.isComplete, true);
    assert.equal(result.foundIn, "");
    assert.equal(result.otherOrigin, "");
  });
});

describe("text without JavaScript", () => {
  it("compares the words of each text", () => {
    const live = [
      "Welcome to our shop",
      "3 items in stock",
      "All new products of this week",
      "a",
      "b",
    ];
    const full = compareTexts(
      ["Welcome to our  shop ", "4 items in stock", ...live.slice(2)],
      live
    );
    assert.equal(full.share, 1);
    const empty = compareTexts(["Welcome to our shop"], live);
    assert.ok(empty.share < 0.4);
    assert.deepEqual(empty.missing, ["3 items in stock", "All new products of this week"]);
    assert.equal(compareTexts([], []).share, 1);
  });

  it("compares languages without spaces", () => {
    assert.ok(compareTexts(["私たちの店"], ["私たちの店へようこそ"]).share < 1);
    assert.equal(compareTexts(["私たちの店"], ["私たちの店"]).share, 1);
  });
});

describe("check of all files", () => {
  const links = { markdown: [], llms: [], sitemaps: [] };
  const parseNothing = { url: `${SITE}/a`, canonical: "", links, isForm: false };

  it("ignores a server that sends the same text for each address", async () => {
    const requests = [];
    const load = async (url) => {
      requests.push(url);
      if (url.endsWith("/sitemap.xml")) return makeFile(url, "", { status: 404 });
      return makeFile(url, "OK");
    };
    const result = await checkSiteFiles(parseNothing, { load });
    assert.equal(result.missingPage.rating, "soft");
    assert.equal(result.robots.state, "missing");
    assert.equal(result.llms.state, "missing");
    assert.equal(result.markdown.state, "missing");
    assert.equal(result.tdm, null);
    assert.ok(requests.every((url) => url.startsWith(`${SITE}/`)));
  });

  it("finds llms.txt in the first folder of the page", async () => {
    const read = async (files, path) => {
      const load = async (url) => makeFile(url, "# A", files.includes(url) ? {} : { status: 404 });
      const { llms } = await checkSiteFiles({ ...parseNothing, url: SITE + path }, { load });
      return [llms.state, llms.file.url.slice(SITE.length)];
    };
    const files = [`${SITE}/docs/llms.txt`];
    assert.deepEqual(await read(files, "/docs/a/b"), ["found", "/docs/llms.txt"]);
    assert.deepEqual(await read(files, "/docs"), ["missing", "/llms.txt"]);
    assert.deepEqual(await read([...files, `${SITE}/llms.txt`], "/docs/a"), ["found", "/llms.txt"]);
  });

  it("does not load the result of a sent form again", async () => {
    const requests = [];
    const load = async (url) => {
      requests.push(url);
      return makeFile(url, "", { status: 404 });
    };
    const result = await checkSiteFiles({ ...parseNothing, isForm: true }, { load });
    assert.equal(result.markdown.state, "form");
    assert.ok(!requests.includes(`${SITE}/a`));
  });

  it("reports a broken link to a Markdown file", async () => {
    const load = async (url) => makeFile(url, "", { status: 404 });
    const page = { ...parseNothing, links: { ...links, markdown: [`${SITE}/x.md`] } };
    const { markdown } = await checkSiteFiles(page, { load });
    assert.equal(markdown.state, "brokenLink");
  });

  it("accepts Markdown from the address of the page only with its type", async () => {
    const answer =
      (type) =>
      async (url, { accept }) =>
        accept ? makeFile(url, "# A", { type }) : makeFile(url, "", { status: 404 });
    const read = async (type) =>
      (await checkSiteFiles(parseNothing, { load: answer(type) })).markdown.state;
    assert.equal(await read("text/markdown"), "accept");
    assert.equal(await read("text/plain"), "missing");
  });
});
