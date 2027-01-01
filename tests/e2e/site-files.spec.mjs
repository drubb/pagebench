// Files for crawlers in SEO & Social, and security.txt in Security & CSP.
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const TEXT = "These words of the article are a part of the source that the server sends. ".repeat(
  5
);
const SCRIPT_TEXT =
  "JavaScript adds another long text here that no simple crawler can read. ".repeat(5);
const urlset = (...urls) =>
  `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
    xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${urls
      .map(
        (url) =>
          `<url><loc> ${url} </loc><image:image><image:loc>${url}</image:loc></image:image></url>`
      )
      .join("")}</urlset>`;
const inOneYear = new Date(Date.now() + 300 * 86_400_000).toISOString();

// Gives { type, body } for each path of a site
const goodSite = (origin) => ({
  "/article": {
    type: "text/html",
    body: `<!doctype html><html lang="en"><head><title>T</title><meta name="description" content="D">
      <meta name="viewport" content="width=device-width"><link rel="canonical" href="/article">
      <meta property="og:image" content="/image.svg">
      <meta name="Bingbot" content="ai-training:disallow, ai-grounding:disallowextended">
      <link rel="alternate" type="text/markdown" href="/article.md">
      <link rel="alternate" type="application/rss+xml" title="News" href="/feed.xml">
      <link rel="alternate" type="application/json" href="/wp-json/">
      </head><body><h1>Article</h1><p>${TEXT}</p></body></html>`,
  },
  "/image.svg": {
    type: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"/>',
  },
  "/robots.txt": {
    type: "text/plain",
    body: `User-agent: *\nContent-Signal: search=yes, ai-train=no\nDisallow: /admin\n
      User-agent: GPTBot\nDisallow: /\n\nUser-agent: __usage_ai-training\nDisallow: /\n\nSitemap: ${origin}/index.xml`,
  },
  "/index.xml": {
    type: "application/xml",
    body: `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>${origin}/pages.xml.gz</loc></sitemap></sitemapindex>`,
  },
  "/pages.xml.gz": { type: "application/gzip", body: gzipSync(urlset(`${origin}/article`)) },
  "/llms.txt": { type: "text/plain", body: "# Good site\n\n- [Article](/article.md)" },
  "/article.md": { type: "text/markdown", body: "# Article" },
  "/.well-known/tdmrep.json": {
    type: "application/json",
    body: '[{"location":"/","tdm-reservation":1}]',
  },
  "/.well-known/security.txt": {
    type: "text/plain",
    body: `Contact: mailto:security@example.com\nExpires: ${inOneYear}`,
  },
});

const badSite = (origin) => ({
  "/hidden": {
    type: "text/html",
    body: `<!doctype html><html lang="en"><head><title>T</title><meta name="robots" content="noindex">
      </head><body><h1>Hidden</h1><script>
      document.body.append(Object.assign(document.createElement("p"), { textContent: ${JSON.stringify(SCRIPT_TEXT)} }));
      </script></body></html>`,
  },
  "/robots.txt": {
    type: "text/plain",
    body: `User-agent: *\nDisallow: /hid\nDisallow: wrong\nSitemap: ${origin}/broken.xml\nSitemap: ${origin}/map.xml`,
  },
  "/broken.xml": { type: "application/xml", body: "<urlset><url></urlset>" },
  "/map.xml": { type: "application/xml", body: urlset(`${origin}/hidden`) },
  "/security.txt": { type: "text/plain", body: "Contact: security@example.com" },
});

async function startSite(makeFiles, fallback) {
  const requests = [];
  const site = await startServer((req, res) => {
    requests.push({ path: req.url, cookie: req.headers.cookie, accept: req.headers.accept });
    const file = makeFiles(site.origin)[req.url] ?? fallback;
    if (!file) return res.writeHead(404, { "Content-Type": "text/html" }).end("<!doctype html>No");
    const cookie = file.type === "text/html" ? { "Set-Cookie": "sid=1" } : {};
    res.writeHead(200, { "Content-Type": file.type, ...cookie }).end(file.body);
  });
  return { ...site, requests };
}

test.describe("files of a site", () => {
  let ext;
  let good;
  let bad;

  test.beforeAll(async () => {
    good = await startSite(goodSite);
    bad = await startSite(badSite, { type: "text/html", body: "<!doctype html><p>Start</p>" });
    ext = await launchExtension();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await Promise.all([good, bad].map((s) => new Promise((done) => s.server.close(done))));
  });

  async function openAudit(live, view) {
    const popup = await ext.openPopup(live.tabId);
    await popup.click("#dash-tab-audits");
    await popup.click(`#dash-panel-audits [data-open-view="${view}"]`);
    return { popup, view: popup.locator(`#view-${view}`) };
  }

  const rowOf = (view, name) =>
    view
      .locator(".storage-row, .storage-static-row, .header-row")
      .filter({ has: view.page().getByText(name, { exact: true }) })
      .first();
  const openRow = (row) => row.locator("summary").first().click();
  const isSiteFile = ({ path }) =>
    /robots|llms|xml|404-test|well-known|\.md|security/.test(path) && path !== "/feed.xml";

  test("SEO & Social: a good site, with requests only after a click", async () => {
    const live = await ext.openLive(`${good.origin}/article`);
    const { popup, view } = await openAudit(live, "meta");
    const list = view.locator("#site-files-list");
    await expect(view.locator("h1")).toHaveText("SEO & Social");
    await expect(rowOf(view, "News")).toContainText("/feed.xml");
    await expect(view).toContainText("Feeds (1)");
    await expect(list).toBeHidden();
    expect(good.requests.filter(isSiteFile)).toEqual([]);

    const button = view.locator("#btn-site-files");
    await expect(button).toHaveText("Check files");
    await button.click();
    await expect(button).toHaveText("Check again");
    await expect(rowOf(list, "robots.txt")).toContainText("Found");
    await expect(rowOf(list, "Search engines")).toContainText("Allowed");
    const ai = rowOf(list, "AI crawlers");
    await expect(ai).toContainText("Blocked: 1 of 13");
    await openRow(ai);
    await expect(rowOf(ai.locator(".storage-value-box"), "GPTBot")).toContainText("Disallow: /");
    await expect(rowOf(ai.locator(".storage-value-box"), "ClaudeBot")).toContainText("No training");
    await expect(rowOf(ai.locator(".storage-value-box"), "Google-Extended")).toContainText(
      "The vendor plans to follow the signal"
    );
    await expect(rowOf(ai.locator(".storage-value-box"), "Amazonbot")).toContainText("Allowed");
    await expect(ai).toContainText("No training: 1");
    const sitemap = rowOf(list, "sitemap.xml");
    await expect(sitemap).toContainText("Page listed");
    await expect(sitemap).toContainText("/pages.xml.gz");
    await expect(rowOf(list, "llms.txt")).toContainText("Good site · 1 link");
    await expect(rowOf(list, "Markdown version of this page")).toContainText("Linked in the page");
    const usage = rowOf(list, "Rules for AI use");
    await expect(usage).toContainText("Content-Signal: search=yes, ai-train=no");
    await expect(usage).toContainText("Text and data mining is reserved");
    await expect(usage).toContainText("__usage_ai-training: Disallow: /");
    await expect(usage).toContainText("AI training is refused for this page.");
    await expect(usage).toContainText("Microsoft may not use the page for AI training");
    await expect(usage).toContainText("Only products of Microsoft may use the page for AI answers");
    await expect(rowOf(list, "Address that does not exist")).toContainText("404");
    await expect(rowOf(list, "Text without JavaScript")).toContainText("100%");
    await expect(popup.locator('[data-open-view="meta"] .badge')).toHaveText("Good");

    const files = good.requests.filter(isSiteFile);
    expect(files.length).toBeGreaterThan(6);
    expect(files.every(({ cookie }) => cookie === undefined)).toBe(true);

    // The results stay after a look at the dashboard
    const count = good.requests.filter(isSiteFile).length;
    await view.locator("#meta-refresh-btn").click();
    await expect(rowOf(list, "robots.txt")).toContainText("Found");
    expect(good.requests.filter(isSiteFile).length).toBe(count);
    await popup.close();
    await live.page.close();
  });

  test("SEO & Social: a site with faults", async () => {
    const live = await ext.openLive(`${bad.origin}/hidden`);
    const { popup, view } = await openAudit(live, "meta");
    const pill = popup.locator('[data-open-view="meta"] .badge');
    // Description, canonical, viewport, noindex, and image
    await expect(pill).toHaveText("5 issues");
    await view.locator("#btn-site-files").click();
    const list = view.locator("#site-files-list");
    const robots = rowOf(list, "robots.txt");
    await expect(robots).toContainText("Problems: 1");
    await expect(robots).toContainText("Line 3: Disallow: wrong");
    const search = rowOf(list, "Search engines");
    await expect(search).toContainText("Googlebot: Disallow: /hid");
    await expect(search).toContainText("Google cannot see the noindex of this page");
    const sitemap = rowOf(list, "sitemap.xml");
    await expect(sitemap).toContainText("but it is noindex");
    await expect(sitemap).toContainText("Problems: 1");
    await expect(sitemap).toContainText("Not a valid sitemap");
    // The server sends its start page for each address
    await expect(rowOf(list, "llms.txt")).toContainText("The server sends an HTML page");
    await expect(rowOf(list, "Address that does not exist")).toContainText("Soft 404");
    const text = rowOf(list, "Text without JavaScript");
    await expect(text).toContainText("Many AI crawlers do not run JavaScript.");
    await expect(text).toContainText("JavaScript adds another long text here");
    await expect(pill).toHaveText("9 issues");
    await popup.close();
    await live.page.close();
  });

  test("Security: security.txt is checked after a click and has no effect on the grade", async () => {
    good.requests.length = 0;
    const live = await ext.openLive(`${good.origin}/article`);
    const first = await openAudit(live, "security");
    const row = rowOf(first.view, "security.txt");
    await expect(row).toContainText("Not checked yet");
    expect(good.requests.filter(isSiteFile)).toEqual([]);
    await openRow(row);
    await row.getByRole("button", { name: "Check security.txt" }).click();
    await expect(row).toContainText("The file is complete and valid until");
    await expect(row.locator("#btn-security-txt")).toBeFocused();
    expect(good.requests.filter(isSiteFile).map(({ path }) => path)).toEqual([
      "/.well-known/security.txt",
    ]);
    await first.popup.close();
    await live.page.close();

    const other = await ext.openLive(`${bad.origin}/hidden`);
    const second = await openAudit(other, "security");
    await expect(second.view.locator("#sec-grade-title")).toContainText("/100");
    const grade = await second.view.locator("#sec-grade-title").textContent();
    const badRow = rowOf(second.view, "security.txt");
    await openRow(badRow);
    await badRow.locator("#btn-security-txt").click();
    await expect(badRow).toContainText("The file must be at /.well-known/security.txt.");
    await expect(badRow).toContainText(
      'Contact "security@example.com" needs https://, mailto:, or tel:'
    );
    await expect(badRow).toContainText("The required field Expires is missing.");
    await expect(second.view.locator("#sec-grade-title")).toHaveText(grade);
    await second.popup.close();
    await other.page.close();
  });

  test("SEO & Social: the check works in the Viewport Preview", async () => {
    const live = await ext.openLive(`${good.origin}/article`);
    const start = await ext.openPopup(live.tabId);
    const message = {
      type: "VP_SET_PRESET",
      tabId: live.tabId,
      url: live.url,
      presetId: "phone-std",
    };
    const reply = await start.evaluate((m) => chrome.runtime.sendMessage(m), message);
    expect(reply?.ok).toBe(true);
    await start.close();
    const key = `vp:${live.tabId}`;
    const getFrame = () =>
      ext.serviceWorker.evaluate(
        async (k) => (await chrome.storage.session.get(k))[k]?.frameId ?? 0,
        key
      );
    await expect.poll(getFrame).toBeGreaterThan(0);
    await live.page.frameLocator("#preview-frame").locator("h1").waitFor();
    const { popup, view } = await openAudit(live, "meta");
    await view.locator("#btn-site-files").click();
    const list = view.locator("#site-files-list");
    await expect(rowOf(list, "sitemap.xml")).toContainText("Page listed");
    await expect(rowOf(list, "Text without JavaScript")).toContainText("100%");
    await popup.close();
    await live.page.close();
  });
});

test("files of a site: German texts", async () => {
  const bad = await startSite(badSite, { type: "text/html", body: "<!doctype html><p>Start</p>" });
  const ext = await launchExtension({
    env: { LANG: "de_DE.UTF-8", LANGUAGE: "de_DE:de" },
    args: ["--lang=de"],
  });
  const live = await ext.openLive(`${bad.origin}/hidden`);
  const popup = await ext.openPopup(live.tabId);
  await popup.click("#dash-tab-audits");
  await popup.click('#dash-panel-audits [data-open-view="meta"]');
  await popup.click("#btn-site-files");
  const view = popup.locator("#view-meta");
  await expect(popup.locator("#btn-site-files")).toHaveText("Erneut prüfen");
  for (const text of ["Suchmaschinen", "Gesperrt", "KI-Crawler", "Keine gültige Sitemap"]) {
    await expect(view).toContainText(text);
  }
  await ext.context.close();
  await new Promise((done) => bad.server.close(done));
});
