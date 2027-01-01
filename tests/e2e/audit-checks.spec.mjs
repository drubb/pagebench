// Checks of the audits against pages with known faults.
import zlib from "node:zlib";
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const SCRIPT = "console.log('filler');".repeat(300);
const BUTTON = 'style="width:40px;height:30px"';
const wait = (ms) => `{ const end = performance.now() + ${ms}; while (performance.now() < end); }`;

const ICON = '<img src="/logo.svg" alt="">';
const SVG_SOURCE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><path d="M0 0h20v20H0z"/></svg>';
const TAILWIND_VARS = "*, ::before { --tw-shadow: 0 0 #0000; --tw-translate-x: 0 }";
// Name of the framework in the results, and a page that uses it without a telling file name
const CSS_FRAMEWORKS = [
  ["Bootstrap", ":root { --bs-body-font-family: Arial }", "row|col-md-6|btn btn-primary|d-flex"],
  ["Bootstrap", ":root { --breakpoint-xs: 0 }", "container-fluid|navbar-brand|form-control"],
  ["Bulma", ":root { --bulma-primary: teal }", "columns|button is-primary|has-text-centered"],
  ["UIkit", "", "uk-container|uk-button uk-button-default|uk-grid"],
  ["MUI", "", "MuiButtonBase-root MuiButton-root|MuiTypography-root"],
  ["Ant Design", "", "ant-btn ant-btn-primary|ant-row|ant-layout-content"],
  ["Angular Material", "", "mat-typography|mat-mdc-button mat-mdc-button-base|mat-icon"],
  ["Vuetify", "", "v-application|v-main|v-btn|v-container"],
  ["Semantic UI / Fomantic UI", "", "ui primary button|ui container|ui top menu"],
];
// Similar names that prove nothing
const SIMILAR_CLASSES = [
  "row|col-md-6|btn btn-primary|d-flex|title|section|button is-active",
  "uk-flag uk-map|ant-colony|ant-farm|ant-hill|MuiButton-root|v-main|v-btn|v-container",
  "ui button|ui|button|menu|container|mat-icon|mat-finish|mat-black|ui-button|ui-menu|ui-dialog",
].join("|");
const makeClassPage = (css, classes) =>
  `${HEAD}<style>${css}</style></head><body><h1>Classes</h1>
    ${classes
      .split("|")
      .map((names) => `<p class="${names}">Text</p>`)
      .join("")}</body>`;
const HEAD = '<html lang="en"><head><title>T</title>';
const pages = (cdn) => ({
  "/no-alt": `<html lang="en"><head><title>T</title></head><body><main><h1>Images</h1>
    <img src="data:image/svg+xml;base64,${btoa(SVG_SOURCE)}"><img src='data:image/svg+xml,${SVG_SOURCE}'>
    <img src="/photos/team.svg?crop=1/2&amp;back=/home/#top"><img width="20" height="20"></main></body>`,
  "/a11y-bad": `<html lang="de_DE"><head><title>T</title>
    <meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no"></head>
    <body><main><h1>Bad</h1>
    <div role="button" tabindex="0" ${BUTTON}></div><input type="button" ${BUTTON}>
    <input type="image" src="/icon.svg" ${BUTTON}><input type="submit" value="" ${BUTTON}>
    <label for="gone">Label</label><p aria-describedby="nowhere">Text</p>
    <label for="twice">Twice</label><input id="twice"><input id="twice" aria-label="Second">
    <p role="buton">Role</p><p role="unknown note">Fallback</p>
    <img src="/IMG_2041.svg" alt="IMG_2041.jpg"><img src="/team_photo.svg" alt="team_photo">
    <img src="/logo.svg" alt="logo"><img src="/a.svg" alt="How to open a .png">
    <div style="display:flex"><button class="tiny" style="width:18px;height:18px;padding:0">a</button>
      <button style="width:18px;height:18px;padding:0">b</button></div>
    <table id="none"><tr><td>Tea<td>2 €<tr><td>Milk<td>1 €<tr><td>Bread<td>3 €</table>
    <table id="wrong"><tr><td><th scope="column">Price<th id="void"><tr><th scope="row" id="tea">Tea
      <td headers="tea price">2 €<td>x</table>
    <table><tr><td><h2>Layout</h2><td>a<tr><td>b<td>c<tr><td>d<td>e</table>
    </main></body>`,
  "/a11y-good": `<html lang="de-DE"><head><title>T</title>
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">
    <style>a, button, input, [role] { display: inline-block; min-width: 50px; min-height: 50px }</style></head>
    <body><main><h1>Good</h1>
    <div role="button" tabindex="0">Text</div><input type="button" value="Go"><input type="submit">
    <input type="image" src="/icon.svg" alt="Search" ${BUTTON}><x-button role="button">X</x-button>
    <a role="button" href="/x">Link</a><p role="doc-tip">Tip</p><p role="Note">Note</p>
    <img src="/logo.svg" alt="logo">
    <button aria-expanded="false" aria-controls="later">Menu</button>
    <i id="free"></i><i id="free"></i>
    <table><thead><tr><th><th scope="col" id="price">Price<th><button>Sort</button></thead>
      <tr><th scope="ROW">Tea<td headers="price">2 €<td>x</table>
    <table role="presentation"><tr><td>a<td>b<tr><td>c<td>d<tr><td>e<td>f</table>
    <table><tr><td>Only<td>two<tr><td>rows<td>here</table>
    <table><tr><td>${ICON}<td>One<tr><td>${ICON}<td>Two<tr><td>${ICON}<td>Three</table></main></body>`,
  // Each link has a text that says if the audit must report it
  "/a11y-links": `<html lang="de"><head><title>T</title>
    <style>a { display: inline-block; min-width: 50px; min-height: 50px }
      .icon::after { content: " (opens in a new tab)" }
      .hide { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }</style></head>
    <body><main><h1>Links</h1>
    <div><a id="other" href="/1" aria-label="Contact">Write to us</a>
    <a id="ref" href="/2" aria-labelledby="name">Another text</a> <b id="name">Team</b>
    <a href="/3" aria-label="Read the news of today">The news</a> <a href="/4" aria-label="Close">×</a>
    <a href="/5" aria-label="Search">Search<span class="hide">on this site</span></a>
    <a href="/card1" aria-labelledby="card"><b id="card">Tea</b> <i>Drinks</i></a>
    <a href="/card2" aria-label="Milk"><small>New</small><h2>Milk</h2>Drinks</a>
    <a id="unseen" href="/card3" aria-label="Juice"><b class="hide">Juice</b> Drinks</a>
    <a href="/6" aria-label="Other" aria-hidden="true" tabindex="-1">Hidden</a>
    <p><a id="silent" href="/7" target="_blank">Partner</a> <a id="upper" href="/8" target="_BLANK">Table window</a>
    <a href="/9" target="_blank">Partner (neuer Tab)</a> <a href="/10" target="_blank" title="Opens in new window">Partner</a>
    <a href="/11" target="_blank" aria-label="Partner, öffnet in neuem Browser-Tab">Partner</a>
    <a href="/12" target="_blank">Partner<span class="hide">öffnet ein neues Fenster</span></a>
    <a href="/13" target="_blank" aria-describedby="note">Partner</a> <a href="/14" target="_blank" class="icon">Partner</a>
    <a href="/15" target="_blank"><img src="/icon.svg" alt="Opens in a new browser tab"></a>
    <a href="mailto:a@example.com" target="_blank">Mail</a> <a href="/16" target="_blank" download>File</a>
    <a href="/17">Same tab</a><span id="note" hidden>Öffnet in einem neuen Tab</span>
    </main></body>`,
  "/a11y-hints": `<html lang="fr"><head><title>T</title><base target="_blank"></head><body><main><h1>Hints</h1>
    <aside id="nested">Summary</aside><article><aside>No landmark</aside>
      <aside id="named" aria-label="Author">Author</aside></article><aside role="note">Note</aside>
    <input id="double" aria-label="A" required aria-required="true"><input aria-label="B" required>
    <input aria-label="C" aria-required="true"><p><a href="/1">Partenaire</a></main>
    <aside>Top level</aside></body>`,
  // A trap for spam bots, a hidden field that the keyboard reaches, and a field without a label
  "/a11y-honeypot": `<html lang="en"><head><title>T</title></head><body><main><h1>Contact</h1><form>
    <div style="position:absolute;left:-9999px" aria-hidden="true" tabindex="-1">
      <input name="trap" tabindex="-1"><input name="trap2" placeholder="Website" tabindex="-1"></div>
    <div aria-hidden="true"><input id="reachable"></div>
    <input name="real"></form></main></body>`,
  "/meta": `<html lang="en"><head><title>First</title><title>Second</title></head>
    <body><svg><title>Icon</title></svg><link rel="canonical" href="/meta"><h1>Meta</h1></body>`,
  "/meta-more": `<html lang="en"><head><title>T</title>
    <meta name="description" content="One"><meta name="description" content="Two">
    <meta property="og:title" content="Same"><meta property="og:title" content="Same">
    <meta property="og:image" content="${cdn}/small.svg"><meta name="robots" content="noindex">
    <link rel="canonical" href="/other"><link rel="alternate" hreflang="en-UK" href="/en/">
    <link rel="alternate" type="application/rss+xml" hreflang="xx" href="/feed">
    </head><body><h1>More</h1></body>`,
  "/meta-good": `<html lang="en"><head><title>T</title><meta name="description" content="One">
    <meta name="viewport" content="width=device-width"><link rel="canonical" href="/meta-good">
    <meta property="og:image" content="${cdn}/large.svg">
    <meta property="og:image" content="${cdn}/second.svg"></head><body><h1>Good</h1></body>`,
  "/worker/": `${HEAD}</head><body><h1>Worker</h1><script>
    navigator.serviceWorker.register("sw.js");
    navigator.serviceWorker.addEventListener("controllerchange", () => { document.title = "Ready" });
    </script></body>`,
  "/two-canonicals": `${HEAD}<link rel="canonical" href="/two-canonicals">
    <link rel="canonical" href="/other"></head><body><h1>Two</h1></body>`,
  "/policy": `${HEAD}<meta http-equiv="Content-Security-Policy" content="script-src 'self'">
    <meta name="referrer" content="no-referrer"></head><body><h1>Policy</h1></body>`,
  "/files": `${HEAD}<link rel="preconnect" href="${cdn}"><link rel="preconnect" href="http://unused.test">
    <script src="${cdn}/lib.js"></script></head>
    <body><h1>Files</h1><img src="/gone.png" alt="Gone"><script src="${cdn}/plain.js"></script></body>`,
  "/repeated": `${HEAD}<link rel="preload" as="font" href="/font.woff2">
    <link rel="preload" as="font" href="/good.woff2" crossorigin>
    <style>@font-face { font-family: X; src: url(/font.woff2) }</style>
    <script src="/a/lib.js"></script><script src="/b/lib.js"></script><script src="/a/one.js"></script>
    <script src="${cdn}/lib-1.2.3.js"></script></head>
    <body style="font-family: X"><h1>Repeated</h1></body>`,
  "/icons": `${HEAD}<style>svg, img { width: 40px; height: 40px }</style></head><body><h1>Icons</h1>
    <svg style="display:none"><symbol id="ok" viewBox="0 0 9 9"><path d="M1 1h7v7z"/></symbol></svg>
    ${[
      ["Local", '<use href="#ok"/>'],
      ["Local gone", '<use href="#gone"/>'],
      ["Sprite", '<use href="/sprite.svg#ok"/>'],
      ["Sprite gone", '<use href="/sprite.svg#gone"/>'],
      ["Hidden use", '<use href="#gone" style="display:none"/><path d="M0 0h9v9z"/>'],
      [
        "First",
        '<linearGradient id="g"><stop stop-color="red"/></linearGradient><path fill="url(#g)" d="M0 0h9v9z"/>',
      ],
      [
        "Equal",
        '<linearGradient id="g"><stop stop-color="red"/></linearGradient><path fill="url(#g)" d="M1 1h9v9z"/>',
      ],
      [
        "Conflict",
        '<linearGradient id="g"><stop stop-color="blue"/></linearGradient><path fill="url(#g)" d="M2 0h9v9z"/>',
      ],
      [
        "Unused",
        '<linearGradient id="g"><stop stop-color="lime"/></linearGradient><path d="M3 0h9v9z"/>',
      ],
      ["Photo", `<image href="data:image/png;base64,${"A".repeat(3000)}"/>`],
    ]
      .map(([name, body]) => `<svg viewBox="0 0 9 9"><title>${name}</title>${body}</svg>`)
      .join("")}
    <img src="/photo.svg" alt="File"><img src="/hero.svg" alt="Hero"></body>`,
  "/fonts-bad": `${HEAD}<meta name="viewport" content="width=device-width"><style>
    @font-face { font-family: Plain; src: local("Arial"), local("Liberation Sans"), local("DejaVu Sans") }
    @font-face { font-family: Old; src: url(/old.woff) }
    p { font-family: Plain } i { font-family: Old } input, button { font-size: 14px }
    #phone { font-size: 16px } @media (max-width: 500px) { #phone { font-size: 13px } }
    </style></head><body><h1>Fonts</h1><p>Text <b id="bold">Bold</b></p><i>Old</i>
    <input id="small" value="secret-value"><input id="phone"><input type="submit">
    <input type="checkbox"><select disabled><option>x</option></select></body>`,
  "/vars": `${HEAD}<meta name="viewport" content="width=device-width"><style>
    :root { --known: red; --empty: ; } @property --typed { syntax: "<color>"; inherits: true; initial-value: red }
    h1 { color: var(--missing); background: url("data:image/png;base64,var(--string)") }
    p, .none { color: var(--known); margin: var(--with-fallback, 1px); border-color: var(--typed) }
    p { padding: var(--outer, var(--inner)); outline: var(--empty); --alias: var(--alias-source) }
    p::before { content: "x"; color: var(--missing) }
    b { color: var(--from-script); top: var(--only-one) } h1:hover { color: var(--hover) }
    .unused { color: var(--not-on-page) } @media print { p { color: var(--print) } }
    @media screen { p { width: calc(1px + var(--in-media)) } }
    @media (max-width: 500px) { p { height: var(--phone-only) } }
    </style></head><body><h1>Vars</h1><p>Text</p><b id="b">1</b><b style="--only-one: 1px">2</b>
    <i style="color: var(--inline)">3</i>
    <script>for (const el of document.querySelectorAll("b")) el.style.setProperty("--from-script", "red")</script>
    </body>`,
  "/tokens": `${HEAD}</head><body><h1>Tokens</h1><script>
    localStorage.setItem("login", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc-def");
    localStorage.setItem("theme", "dark");
    sessionStorage.setItem("accessToken", "a1b2c3d4e5f6a7b8c9d0a1b2");
    const request = indexedDB.open("shop", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("x").put("y".repeat(50000), 1);
    request.onsuccess = () => { document.title = "Ready" };
    </script></body>`,
  "/slow": `${HEAD}<style>body { margin: 0 }</style></head>
    <body><div id="late"></div><img id="hero" src="/hero.svg" loading="lazy" alt="Hero">
    <button id="slow" onclick="${wait(250)} document.body.append('done')">Slow</button>
    <script>hero.onload = () => setTimeout(() => {
      late.style.height = "150px"; ${wait(180)}
      requestAnimationFrame(() => setTimeout(() => { document.title = "Ready" }, 200));
    }, 100)</script></body>`,
  "/calm": `${HEAD}</head><body><h1>Calm</h1></body>`,
  "/prefetch": `${HEAD}<script type="speculationrules">{"prefetch":[{"source":"list","urls":["/calm"],"eagerness":"immediate"}]}</script></head><body><a href="/calm">Calm</a></body>`,
  "/slow-answer": `${HEAD}</head><body><h1>Slow</h1></body>`,
  "/offline/": `${HEAD}</head><body><h1>App</h1><script>navigator.serviceWorker.register("/offline/sw.js")</script></body>`,
  "/cached": `${HEAD}</head><body><a id="again" href="/cached">Again</a></body>`,
  "/tech": `<html lang="en"><head><title>T</title><meta name="generator" content="Drupal 7 (https://drupal.org)">
    <script>
      window.jQuery = function () {}; jQuery.fn = { jquery: "1.12.4" };
      window.angular = { version: { full: "1.8.3" } }; window.Drupal = {};
    </script></head><body><h1>Tech</h1><div id="klaro"></div></body>`,
  "/tech-new": `${HEAD}<script>window.jQuery = function () {}; jQuery.fn = { jquery: "3.7.1" };</script>
    </head><body><h1>New</h1></body>`,
  ...Object.fromEntries(
    CSS_FRAMEWORKS.map(([, css, classes], index) => [`/css-${index}`, makeClassPage(css, classes)])
  ),
  "/similar-classes": makeClassPage("", SIMILAR_CLASSES),
  "/css-globals": `${HEAD}<script>
      window.Foundation = { version: "6.8.1", _plugins: {} };
      window.UIkit = { version: "3.21.5", util: {} };
    </script></head><body><h1>Globals</h1></body>`,
  "/other-globals": `${HEAD}<script>
      window.Foundation = { version: "1.0.0" }; window.UIkit = { version: "1.0.0" };
    </script></head><body><h1>Globals</h1></body>`,
  "/bootstrap-classes": `${HEAD}</head><body><h1>Classes</h1>
    ${'<p class="px-3 py-4 mx-auto gap-3 rounded-lg text-lg-start lg:d-none md:flex-row xl:container">Text</p>'.repeat(5)}</body>`,
  // Without variables, as in Tailwind 4 if no class needs them
  "/tailwind-classes": `${HEAD}</head><body><h1>Classes</h1>
    ${'<p class="px-3 items-center justify-between text-sm">Text</p>'.repeat(3)}</body>`,
  "/tailwind": `${HEAD}<style>${TAILWIND_VARS}</style></head><body><h1>Tailwind</h1>
    <p class="flex items-center md:text-lg hover:text-gray-700">Text</p></body>`,
  "/tailwind-apply": `${HEAD}<link rel="stylesheet" href="/tailwind.css"></head>
    <body><h1>Apply</h1><p class="card">Text</p></body>`,
});

// Chrome does not count pictures with very few bytes per pixel as LCP
const HERO = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400"><rect width="900" height="400" fill="teal"/><!--${"x".repeat(20_000)}--></svg>`;

test.describe("Checks of the audits", () => {
  let site;
  let cdn;
  let ext;
  let origin;

  // Paths that Chrome loaded in advance
  const prefetched = [];

  test.beforeAll(async () => {
    // Another origin without CORS and without Timing-Allow-Origin
    cdn = await startServer((req, res) => {
      const headers = { "Content-Type": "text/javascript", "Cache-Control": "max-age=60" };
      if (req.url.endsWith(".svg")) {
        const size = req.url === "/small.svg" ? [150, 100] : [1200, 630];
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        res.end(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${size[0]}" height="${size[1]}"></svg>`
        );
        return;
      }
      if (req.url === "/lib.js") {
        const body = zlib.gzipSync(SCRIPT);
        Object.assign(headers, {
          "Content-Encoding": "gzip",
          "Content-Length": body.length,
          Vary: "Accept-Encoding, Cookie",
          "X-Cache": "HIT",
        });
        res.writeHead(200, headers);
        res.end(body);
        return;
      }
      res.writeHead(200, { ...headers, "Content-Length": SCRIPT.length, "X-Cache": "MISS" });
      res.end(SCRIPT);
    });
    const PAGES = pages(cdn.origin);
    site = await startServer(async (req, res) => {
      const { pathname } = new URL(req.url, "http://127.0.0.1");
      if (req.headers["sec-purpose"]?.includes("prefetch")) prefetched.push(pathname);
      if (pathname === "/old") return res.writeHead(301, { Location: "/older" }).end();
      if (pathname === "/older") return res.writeHead(302, { Location: "/calm" }).end();
      if (pathname.endsWith(".js") && !pathname.endsWith("/sw.js")) {
        const body = zlib.gzipSync(pathname === "/a/one.js" ? `${SCRIPT}//` : SCRIPT);
        const headers = { "Content-Type": "text/javascript", "Content-Encoding": "gzip" };
        return res.writeHead(200, headers).end(body);
      }
      if (pathname.endsWith(".woff") || pathname.endsWith(".woff2")) {
        return res.writeHead(200, { "Content-Type": "font/woff2" }).end(Buffer.alloc(3000));
      }
      if (pathname === "/sprite.svg" || pathname === "/photo.svg") {
        const body =
          pathname === "/sprite.svg"
            ? '<symbol id="ok" viewBox="0 0 9 9"><path d="M1 1h7v7z"/></symbol>'
            : `<image href="data:image/jpeg;base64,${"A".repeat(3000)}"/>`;
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        return res.end(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
      }
      if (pathname.endsWith(".svg") || pathname === "/favicon.ico") {
        return res.writeHead(200, { "Content-Type": "image/svg+xml" }).end(HERO);
      }
      if (pathname === "/tailwind.css") {
        return res.writeHead(200, { "Content-Type": "text/css" }).end(TAILWIND_VARS);
      }
      if (pathname === "/worker/sw.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end("onactivate = (event) => event.waitUntil(clients.claim()); onfetch = () => {};");
        return;
      }
      if (pathname === "/offline/sw.js") {
        res.writeHead(200, { "Content-Type": "text/javascript" });
        res.end(`onactivate = (event) => event.waitUntil(clients.claim());
          onfetch = (event) => event.respondWith(fetch(event.request));`);
        return;
      }
      if (pathname === "/slow-answer") await new Promise((done) => setTimeout(done, 1500));
      const body = PAGES[pathname];
      res.writeHead(body ? 200 : 404, {
        "Content-Type": "text/html; charset=utf-8",
        "Server-Timing": 'db;dur=53;desc="Database"',
        "X-XSS-Protection": "1; mode=block",
        ...(pathname === "/tech" ? { "X-Powered-By": "PHP/7.4.33" } : {}),
        ...(pathname === "/cached" ? { "Cache-Control": "max-age=600" } : {}),
      });
      res.end(`<!DOCTYPE html>${body}</html>`);
    });
    origin = site.origin;
    ext = await launchExtension();
    // Right after the browser start, a page can load before the worker listens for headers
    const page = await ext.context.newPage();
    await expect(async () => {
      await page.goto(`${origin}/calm`);
      const keys = await ext.serviceWorker.evaluate(async () =>
        Object.keys(await chrome.storage.session.get())
      );
      expect(keys.some((key) => key.startsWith("res:"))).toBe(true);
    }).toPass({ timeout: 10_000 });
    await page.close();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await Promise.all([site, cdn].map((s) => new Promise((done) => s.server.close(done))));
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

  test("Accessibility: names of all buttons, language, zoom, references", async () => {
    const live = await ext.openLive(`${origin}/a11y-bad`);
    const { popup, view } = await openAudit(live, "a11y");
    await expect(rowOf(view, "Page language (<html lang>)")).toContainText(
      '"de_DE" is not a valid language code.'
    );
    await expect(rowOf(view, "Zoom on phones")).toContainText("maximum-scale=1, user-scalable=no");
    await expect(rowOf(view, "Buttons with accessible name")).toContainText("4 button(s)");
    await expect(rowOf(view, "Label and ARIA references")).toContainText(": 2");
    const dupes = rowOf(view, "Duplicate IDs");
    await expect(dupes).toContainText("Fail");
    await expect(dupes).toContainText("#twice (×2) · referenced");
    const alt = rowOf(view, "Images missing alt");
    await expect(alt).toContainText("Warn");
    await expect(alt).toContainText("2 image(s) with a file name");
    await expect(alt).toContainText('alt="IMG_2041.jpg"');
    await expect(alt).toContainText('alt="team_photo"');
    const roles = rowOf(view, "ARIA roles");
    await expect(roles).toContainText("1 element(s) with a role that does not exist");
    await expect(roles).toContainText('role="buton"');
    const tables = rowOf(view, "Data tables");
    await expect(tables).toContainText(
      "Problems with header cells: 4. Data tables on this page: 2."
    );
    for (const text of [
      "table#none · looks like a data table, but has no <th>",
      'th · scope="column" · unknown value',
      "th#void · empty header cell",
      'td · headers="price" · not in this table',
    ]) {
      await expect(tables).toContainText(text);
    }
    const targets = rowOf(view, "Target size");
    await expect(targets).toContainText("Fail");
    await expect(targets).toContainText("button.tiny · 18 × 18 px · too small and too close");
    await expect(targets).toContainText("Below the recommended 44 × 44 px");
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: correct pages stay without a report", async () => {
    const live = await ext.openLive(`${origin}/a11y-good`);
    const { popup, view } = await openAudit(live, "a11y");
    // Duplicate IDs that nothing uses are a warning. Everything else passes.
    await expect(view.locator("#a11y-grade-detail")).toHaveText("19 pass · 1 warn · 0 fail");
    await expect(rowOf(view, "Duplicate IDs")).toContainText("Warn");
    await expect(rowOf(view, "Data tables")).toContainText("Data tables on this page: 1.");
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: link labels without the visible text, and links that open a new tab", async () => {
    const live = await ext.openLive(`${origin}/a11y-links`);
    const { popup, view } = await openAudit(live, "a11y");
    const labels = rowOf(view, "Link labels and visible text");
    await expect(labels).toContainText("Warn");
    await expect(labels.locator("li")).toHaveText([
      'a#other · "Contact"',
      'a#ref · "Team"',
      'a#unseen · "Juice"',
    ]);
    const tabs = rowOf(view, "Links that open a new tab");
    await expect(tabs).toContainText("Info");
    await expect(tabs).toContainText("Links that open a new tab without a note: 2.");
    await expect(tabs).not.toContainText("only German and English");
    await expect(tabs.locator("li")).toHaveText(["a#silent · Partner", "a#upper · Table window"]);
    // Only the labels change the grade
    await expect(view.locator("#a11y-grade-title")).toContainText("97/100");
    await expect(view.locator("#a11y-grade-detail")).toHaveText(
      "18 pass · 1 warn · 0 fail · 1 info"
    );
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: hints about asides and aria-required do not change the grade", async () => {
    const live = await ext.openLive(`${origin}/a11y-hints`);
    const { popup, view } = await openAudit(live, "a11y");
    const landmarks = rowOf(view, "Landmarks & redundant roles");
    await expect(landmarks).toContainText("Info");
    await expect(landmarks).toContainText(
      "<aside> inside <main>: 2 · aria-required next to required: 1"
    );
    await expect(landmarks.locator("li")).toHaveText([
      "aside#nested · better outside of <main>",
      "aside#named · better outside of <main>",
      "input#double · aria-required is not necessary",
    ]);
    // <base target="_blank">, on a page in a language that the check does not know
    const tabs = rowOf(view, "Links that open a new tab");
    await expect(tabs).toContainText("without a note: 1. The check knows only German and English");
    await expect(view.locator("#a11y-grade-title")).toContainText("100/100");
    await expect(view.locator("#a11y-grade-detail")).toHaveText(
      "18 pass · 0 warn · 0 fail · 2 info"
    );
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: fields that are hidden from everyone need no label", async () => {
    const live = await ext.openLive(`${origin}/a11y-honeypot`);
    const { popup, view } = await openAudit(live, "a11y");
    const labels = rowOf(view, "Unlabeled form controls");
    await expect(labels).toContainText("1 control(s) missing a label.");
    await expect(labels).toContainText("real");
    await expect(labels).not.toContainText("trap");
    await expect(labels).not.toContainText("only a placeholder");
    // Another check reports the field that the keyboard still reaches
    const focusables = rowOf(view, "aria-hidden focusables");
    await expect(focusables).toContainText("1 focusable element(s) inside aria-hidden.");
    await expect(focusables).toContainText("input#reachable");
    await popup.close();
    await live.page.close();
  });

  test("Meta: several titles and wrong canonical links", async () => {
    const live = await ext.openLive(`${origin}/meta`);
    const { popup, view } = await openAudit(live, "meta");
    await expect(rowOf(view, "Title")).toContainText("2 <title> elements");
    await expect(rowOf(view, "Canonical")).toContainText("Not in <head>");
    await popup.close();
    await live.page.close();

    const two = await ext.openLive(`${origin}/two-canonicals`);
    const second = await openAudit(two, "meta");
    await expect(rowOf(second.view, "Canonical")).toContainText("2 different canonical links");
    await second.popup.close();
    await two.page.close();
  });

  test("Meta: repeated tags, viewport, noindex, hreflang, and image size", async () => {
    const live = await ext.openLive(`${origin}/meta-more`);
    const { popup, view } = await openAudit(live, "meta");
    await expect(rowOf(view, "Description")).toContainText("2 tags with different content");
    await expect(rowOf(view, "og:title")).toContainText("2 equal tags");
    await expect(rowOf(view, "Viewport")).toContainText("Missing");
    await expect(rowOf(view, "Canonical")).toContainText("this page is noindex");
    await expect(rowOf(view, "og:image")).toContainText("150 × 100 px, too small");
    await expect(rowOf(view, "en-UK")).toContainText("Invalid language or country code");
    await expect(rowOf(view, "en-UK")).toContainText("Relative URL");
    await expect(view).toContainText("This page is not in the list.");
    // The feed is not a language version of the page
    await expect(view).toContainText("hreflang (1)");
    // Description, canonical, viewport, noindex, image, hreflang link, and missing own entry
    await expect(popup.locator('[data-open-view="meta"] .badge')).toHaveText("7 issues");
    await popup.close();
    await live.page.close();

    const good = await ext.openLive(`${origin}/meta-good`);
    const second = await openAudit(good, "meta");
    await expect(rowOf(second.view, "og:image")).toContainText("1200 × 630 px");
    await expect(second.popup.locator('[data-open-view="meta"] .badge')).toHaveText("Good");
    await second.popup.close();
    await good.page.close();
  });

  test("Storage and Quick Reset: list and remove service workers", async () => {
    const live = await ext.openLive(`${origin}/worker/`);
    await expect(live.page).toHaveTitle("Ready");
    const storage = await openAudit(live, "storage");
    const row = rowOf(storage.view, "/worker/sw.js");
    await expect(row).toContainText("Service Worker");
    await expect(row).toContainText("scope: /worker/ · activated · controls the open page");
    await storage.popup.close();

    const countWorkers = () =>
      live.page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
    const reset = await openAudit(live, "reset");
    await expect(reset.view.locator("#reset-cnt-workers")).toHaveText("1");
    for (const name of ["cookies", "local", "session"]) {
      await reset.view.locator(`#reset-opt-${name}`).uncheck();
    }
    // Not selected: the service worker stays
    await reset.view.locator("#reset-opt-idb").check();
    await reset.view.locator("#reset-clear-btn").click();
    await expect(reset.view.locator("#reset-status")).toContainText("0 IndexedDB");
    expect(await countWorkers()).toBe(1);

    await reset.view.locator("#reset-opt-workers").check();
    await reset.view.locator("#reset-clear-btn").click();
    const status = reset.view.locator("#reset-status");
    await expect(status).toContainText("1 service worker(s)");
    await expect(status).toContainText("until you reload them");
    await expect(reset.view.locator("#reset-cnt-workers")).toHaveText("0");
    expect(await countWorkers()).toBe(0);
    await reset.popup.close();
    await live.page.close();
  });

  test("Security: reads policies in <meta> tags", async () => {
    const live = await ext.openLive(`${origin}/policy`);
    const { popup, view } = await openAudit(live, "security");
    const csp = rowOf(view, "Content-Security-Policy");
    await expect(csp).toContainText("Pass");
    await expect(csp).toContainText("Set in a <meta> tag.");
    await expect(rowOf(view, "Referrer-Policy")).toContainText('Set to "no-referrer"');
    await expect(rowOf(view, "CSP for plugins and <base>")).toContainText("object-src");
    await expect(rowOf(view, "Version numbers in headers")).toContainText("Pass");
    await expect(rowOf(view, "Integrity of external scripts")).toContainText("Pass");
    await popup.close();
    await live.page.close();

    const tech = await ext.openLive(`${origin}/tech`);
    const second = await openAudit(tech, "security");
    const versions = rowOf(second.view, "Version numbers in headers");
    await expect(versions).toContainText("X-Powered-By");
    await expect(versions).toContainText("PHP/7.4.33");
    await second.popup.close();
    await tech.page.close();
  });

  test("Page Load: repeated files, unpacked size, and font preloads", async () => {
    const live = await ext.openLive(`${origin}/repeated`);
    const { popup, view } = await openAudit(live, "pageload");
    const repeated = rowOf(view, "Files loaded more than once");
    await expect(repeated.locator(".req-subitem")).toHaveCount(1);
    await expect(repeated).toContainText("lib.js");
    await expect(repeated).toContainText("×2");
    const fonts = rowOf(view, "Preloaded fonts without crossorigin");
    await expect(fonts.locator(".req-subitem")).toHaveCount(1);
    await expect(fonts).toContainText("font.woff2");
    // Three scripts of 6600 bytes. The size of the script from the other origin is hidden.
    await expect(rowOf(view, "JavaScript")).toContainText("Unpacked: 19 KB");
    await popup.close();
    await live.page.close();

    const calm = await ext.openLive(`${origin}/calm`);
    const second = await openAudit(calm, "pageload");
    await expect(second.view).toContainText("HTML");
    await expect(second.view).not.toContainText("Files loaded more than once");
    await expect(second.view).not.toContainText("Preloaded fonts");
    await second.popup.close();
    await calm.page.close();
  });

  test("Fonts: font-display, format, bold text, and form fields", async () => {
    const live = await ext.openLive(`${origin}/fonts-bad`);
    const { popup, view } = await openAudit(live, "fonts");
    await expect(rowOf(view, "Text while fonts load")).toContainText("Plain · normal · normal");
    await expect(rowOf(view, "Font format")).toContainText("old.woff");
    const bold = rowOf(view, "Bold text");
    await expect(bold).toContainText("Plain · 700 · ×1 · b#bold");
    const fields = rowOf(view, "Text size of form fields");
    await expect(fields.locator("li")).toHaveText(["input#small · 14px"]);
    await expect(view).not.toContainText("secret-value");
    await expect(popup.locator('[data-open-view="fonts"] .badge')).toHaveText("4 issues");
    await live.page.bringToFront();
    await fields.locator("button").evaluate((el) => el.click());
    await expect(live.page.locator('[data-pagebench="highlight"]')).toBeVisible();
    await popup.close();
    await live.page.close();

    const calm = await ext.openLive(`${origin}/calm`);
    const second = await openAudit(calm, "fonts");
    await expect(second.view.locator("#fonts-checks-list .badge-ok")).toHaveCount(4);
    await second.popup.close();
    await calm.page.close();
  });

  test("Colors: variables without a definition", async () => {
    const live = await ext.openLive(`${origin}/vars`);
    const { popup, view } = await openAudit(live, "colors");
    await expect(view.locator("#colors-summary")).toContainText("without a definition: 3");
    await view.locator("#colors-tab-vars").click();
    const items = view.locator(".detail-item").filter({ hasText: "Not defined" });
    await expect(items.locator(".detail-title")).toHaveText([
      "--missing",
      "--in-media",
      "--inline",
    ]);
    await expect(items.first()).toContainText("h1 | p::before");
    await expect(items.last()).toContainText("<i style>");
    await popup.close();
    await live.page.close();
  });

  test("Storage: used space and possible login tokens", async () => {
    const live = await ext.openLive(`${origin}/tokens`);
    await expect(live.page).toHaveTitle("Ready");
    const { popup, view } = await openAudit(live, "storage");
    await expect(rowOf(view, "login")).toContainText("Login token?");
    await expect(rowOf(view, "accessToken")).toContainText("Login token?");
    await expect(rowOf(view, "theme")).not.toContainText("Login token?");
    await expect(view.locator("#storage-tokens")).toContainText("web storage: 2.");
    await expect(view.locator("#storage-usage")).toContainText(/IndexedDB [\d.]+ KB/);
    await expect(view.locator("#storage-usage")).toContainText(/localStorage: \d+ B of about 5 MB/);
    await live.page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await view.locator("#storage-refresh-btn").click();
    await expect(view.locator("#storage-tokens")).toBeHidden();
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: gives images without alt a short name", async () => {
    const live = await ext.openLive(`${origin}/no-alt`);
    const { popup, view } = await openAudit(live, "a11y");
    await expect(rowOf(view, "Images missing alt").locator("li")).toHaveText([
      "img · data:image/svg+xml",
      "img · data:image/svg+xml",
      "img · team.svg",
      "img",
    ]);
    await popup.close();
    await live.page.close();
  });

  test("Accessibility, Fonts, Colors, and Storage check the page in the Viewport Preview", async () => {
    const control = await ext.context.newPage();
    await control.goto(`${ext.extensionUrl}/popup/popup.html`);
    const openInPreview = async (pathname, view) => {
      const live = await ext.openLive(`${origin}${pathname}`);
      const { tabId, url, page } = live;
      const reply = await control.evaluate((m) => chrome.runtime.sendMessage(m), {
        type: "VP_SET_PRESET",
        presetId: "phone-std",
        tabId,
        url,
      });
      expect(reply?.ok).toBe(true);
      await page.waitForURL(/preview\/preview\.html/);
      const frame = page.frameLocator("#preview-frame");
      await expect(frame.locator("h1")).toBeVisible();
      return { ...live, frame, ...(await openAudit(live, view)) };
    };

    const fonts = await openInPreview("/fonts-bad", "fonts");
    await expect(rowOf(fonts.view, "Text while fonts load")).toContainText("Plain · normal");
    await expect(rowOf(fonts.view, "Font format")).toContainText("old.woff");
    await expect(rowOf(fonts.view, "Bold text")).toContainText("Plain · 700 · ×1 · b#bold");
    const fields = rowOf(fonts.view, "Text size of form fields");
    await expect(fields.locator("li")).toHaveText(["input#small · 14px", "input#phone · 13px"]);
    await fonts.page.bringToFront();
    await fields
      .locator("button")
      .first()
      .evaluate((el) => el.click());
    await expect(fonts.frame.locator('[data-pagebench="highlight"]')).toBeVisible();

    const a11y = await openInPreview("/a11y-bad", "a11y");
    const tables = rowOf(a11y.view, "Data tables");
    await expect(tables).toContainText(
      "Problems with header cells: 4. Data tables on this page: 2."
    );
    await expect(tables.locator("li")).toHaveText([
      "table#none · looks like a data table, but has no <th>",
      'th · scope="column" · unknown value',
      "th#void · empty header cell",
      'td · headers="price" · not in this table',
    ]);
    await a11y.page.bringToFront();
    await tables
      .locator("button")
      .nth(2)
      .evaluate((el) => el.click());
    await expect(a11y.frame.locator('[data-pagebench="highlight"]')).toBeVisible();

    const colors = await openInPreview("/vars", "colors");
    await expect(colors.view.locator("#colors-summary")).toContainText("without a definition: 4");
    await colors.view.locator("#colors-tab-vars").click();
    const items = colors.view.locator(".detail-item").filter({ hasText: "Not defined" });
    await expect(items.locator(".detail-title")).toHaveText([
      "--missing",
      "--in-media",
      "--inline",
      "--phone-only",
    ]);

    const storage = await openInPreview("/tokens", "storage");
    await expect(rowOf(storage.view, "login")).toContainText("Login token?");
    await expect(rowOf(storage.view, "accessToken")).toContainText("Login token?");
    await expect(rowOf(storage.view, "theme")).not.toContainText("Login token?");
    await expect(storage.view.locator("#storage-tokens")).toContainText("web storage: 2.");
    const usage = storage.view.locator("#storage-usage");
    await expect(usage).toContainText(/IndexedDB [\d.]+ KB/);
    await expect(usage).toContainText(/localStorage: \d+ B of about 5 MB/);

    for (const { popup, page } of [a11y, fonts, colors, storage]) {
      await popup.close();
      await page.close();
    }
    await control.close();
  });

  test("SVG: missing symbols, ID conflicts, and bitmaps", async () => {
    const live = await ext.openLive(`${origin}/icons`);
    const { popup, view } = await openAudit(live, "svg");
    const item = (name) =>
      view.locator(".detail-item").filter({ has: popup.getByText(name, { exact: true }) });
    await expect(item("Local gone")).toContainText("Symbol missing");
    await expect(item("Local gone")).toContainText("#gone");
    await expect(item("Sprite gone")).toContainText("/sprite.svg#gone");
    await expect(item("Conflict")).toContainText("ID conflict");
    await expect(item("Conflict")).toContainText("defines #g differently");
    await expect(item("Photo")).toContainText("Contains a bitmap");
    await expect(item("photo.svg")).toContainText("Contains a bitmap");
    for (const name of ["Local", "Sprite", "Hidden use", "First", "Equal", "Unused", "hero.svg"]) {
      await expect(item(name)).toContainText("OK");
    }
    await expect(view.locator("#svg-stat-issues")).toHaveText("5");
    await popup.close();
    await live.page.close();
  });

  test("Page Load, Requests, and Caching: files with faults", async () => {
    const live = await ext.openLive(`${origin}/files`);
    const load = await openAudit(live, "pageload");
    const failed = rowOf(load.view, "Files with an error");
    await expect(failed).toContainText("gone.png");
    await expect(failed).toContainText("Error 404");
    await expect(load.popup.locator('[data-open-view="pageload"] .badge')).toHaveText("1 failed");
    await load.popup.close();

    const requests = await openAudit(live, "requests");
    await requests.view.locator("#req-hide-1p").evaluate((el) => el.click());
    const host = requests.view.locator("details").filter({ hasText: "/lib.js" });
    await expect(host).toContainText("Delays first paint");
    // The script in the body does not delay the text above it
    const files = host.locator(".req-subitem");
    await expect(files.filter({ hasText: "/lib.js" })).toContainText("Delays first paint");
    await expect(files.filter({ hasText: "/plain.js" })).not.toContainText("Delays first paint");
    await expect(host).toContainText("1 failed");
    const unused = requests.view.locator(".storage-static-row");
    await expect(unused).toHaveCount(1);
    await expect(unused).toContainText("unused.test");
    await requests.popup.close();

    const caching = await openAudit(live, "caching");
    const lib = rowOf(caching.view, "lib.js");
    await expect(lib).toContainText("gzip");
    await expect(lib).toContainText("server cache: hit");
    await expect(lib).toContainText("Vary contains Cookie");
    // The popup can read the headers of other origins, so the encoding is known
    const plain = rowOf(caching.view, "plain.js");
    await expect(plain).toContainText("Uncompressed");
    await expect(plain).toContainText("server cache: miss");
    await caching.popup.close();
    await live.page.close();
  });

  test("DOM & Vitals: shows the causes of the values", async () => {
    const live = await ext.openLive(`${origin}/slow`);
    await expect(live.page).toHaveTitle("Ready");
    await live.page.click("#slow");
    await expect(live.page.locator("body")).toContainText("done");
    // Chrome reports the click after the next frame
    await live.page.waitForTimeout(300);
    const { popup, view } = await openAudit(live, "vitals");
    const lcp = rowOf(view, "LCP element");
    await expect(lcp).toContainText("img#hero");
    await expect(lcp).toContainText('loading="lazy"');
    await expect(lcp).toContainText("load time");
    await expect(rowOf(view, "Layout shifts")).toContainText("img#hero · +0.");
    await expect(rowOf(view, "Slow interactions")).toContainText(/click · button#slow · \d+ ms/);
    const scripts = rowOf(view, "Scripts that block the page");
    await expect(scripts).toContainText("Script in the page");
    await expect(scripts).toContainText("BUTTON#slow.onclick");

    await live.page.bringToFront();
    await lcp.locator("button").evaluate((el) => el.click());
    await expect(live.page.locator('[data-pagebench="highlight"]')).toBeVisible();
    await popup.close();
    await live.page.close();
  });

  test("DOM & Vitals: a calm page has no causes to show", async () => {
    const live = await ext.openLive(`${origin}/calm`);
    const { popup, view } = await openAudit(live, "vitals");
    await expect(rowOf(view, "LCP element")).toContainText("h1");
    for (const name of ["Layout shifts", "Slow interactions", "Scripts that block the page"]) {
      await expect(rowOf(view, name)).toContainText("None");
    }
    await popup.close();
    await live.page.close();
  });

  test("Headers: redirects, HTTP version, Server-Timing, outdated headers", async () => {
    const page = await ext.context.newPage();
    await page.goto(`${origin}/old`);
    const tabId = await ext.serviceWorker.evaluate(
      async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url)?.id,
      `${origin}/calm`
    );
    const { popup, view } = await openAudit({ tabId }, "headers");
    const redirects = rowOf(view, "Redirects");
    await expect(redirects).toContainText(`301 ${origin}/old`);
    await expect(redirects).toContainText(`302 ${origin}/older`);
    await expect(redirects).toContainText(`→ ${origin}/calm`);
    await expect(redirects).toContainText("Several redirects");
    await expect(rowOf(view, "HTTP version")).toContainText("HTTP/1.1");
    await expect(rowOf(view, "Server-Timing")).toContainText("db · Database · 53 ms");
    await expect(rowOf(view, "Outdated headers")).toContainText(
      "X-XSS-Protection → Content-Security-Policy"
    );

    // A reload has no redirect. The open view follows it.
    await page.reload();
    await expect(redirects).toHaveCount(0);
    await expect(rowOf(view, "HTTP version")).toContainText("HTTP/1.1");
    await popup.close();
    await page.close();
  });

  test("Tech Stack: versions without support, AngularJS, consent tools", async () => {
    const live = await ext.openLive(`${origin}/tech`);
    const { popup, view } = await openAudit(live, "tech");
    const item = (name) =>
      view.locator(".detail-item").filter({ has: popup.getByText(name, { exact: true }) });
    await expect(item("Drupal")).toContainText("2025-01-05");
    await expect(item("AngularJS")).toContainText("2021-12-31");
    await expect(item("PHP/7.4.33")).toContainText("2022-11-28");
    await expect(item("jQuery")).toContainText("gives no support for this version");
    await expect(item("Klaro")).toContainText("Consent");
    await expect(item("Klaro")).not.toContainText("No support");
    await popup.close();
    await live.page.close();

    const current = await ext.openLive(`${origin}/tech-new`);
    const second = await openAudit(current, "tech");
    await expect(second.view).toContainText("v3.7.1");
    await expect(second.view).not.toContainText("No support");
    await second.popup.close();
    await current.page.close();
  });

  test("Tech Stack: hosting, with a lookup only after a click", async () => {
    const live = await ext.openLive(`${origin}/tech`);
    const key = `res:${live.tabId}`;
    const setRecord = (changes) =>
      ext.serviceWorker.evaluate(
        async ([k, c]) => {
          const stored = await chrome.storage.session.get(k);
          await chrome.storage.session.set({ [k]: { ...stored[k], ...c } });
        },
        [key, changes]
      );
    const requests = [];
    let isBroken = true;
    await ext.context.route("https://stat.ripe.net/**", (route) => {
      const url = new URL(route.request().url());
      requests.push(url.searchParams.get("resource"));
      if (isBroken) return route.abort();
      const data = url.pathname.includes("country")
        ? { located_resources: [{ location: "DE" }] }
        : { resource: "193.99.144.0/24", asns: [{ asn: 12306, holder: "PLUSLINE Plus.line AG" }] };
      return route.fulfill({ json: { status: "ok", data } });
    });

    // The address of the test server is private
    const { popup, view } = await openAudit(live, "tech");
    const button = view.locator("#btn-hosting-lookup");
    const rescan = view.locator("#btn-tech-refresh");
    await expect(rowOf(view, "IP address")).toContainText("127.0.0.1");
    await expect(view).toContainText("This address is private");
    await expect(button).toBeHidden();

    await setRecord({ ip: "193.99.144.85" });
    await rescan.click();
    await expect(rowOf(view, "IP address")).toContainText("193.99.144.85");
    await expect(button).toBeVisible();
    expect(requests).toEqual([]);

    await button.click();
    await expect(view).toContainText("The lookup failed");
    await expect(button).toHaveText("Look up network operator");

    isBroken = false;
    requests.length = 0;
    await button.click();
    await expect(rowOf(view, "Network operator")).toContainText("Plus.line AG (AS12306)");
    await expect(rowOf(view, "Country of registration")).toContainText("Germany");
    await expect(button).toBeHidden();
    await expect(view).not.toContainText("comes from a CDN");
    // A new scan uses the known result
    await rescan.click();
    await expect(rowOf(view, "Network operator")).toContainText("Plus.line AG");
    expect(requests).toEqual(["193.99.144.85", "193.99.144.85"]);

    // Another address, behind a CDN that the headers show
    await setRecord({ ip: "104.16.1.1", headers: [{ name: "CF-Ray", value: "1-FRA" }] });
    await rescan.click();
    await expect(rowOf(view, "CDN or host")).toContainText("Cloudflare");
    await expect(rowOf(view, "Network operator")).toHaveCount(0);
    await expect(view).toContainText("The page comes from a CDN");
    await expect(button).toBeVisible();

    await setRecord({ ip: null });
    await rescan.click();
    await expect(view).toContainText("No IP address recorded");
    await expect(button).toBeHidden();
    await ext.context.unroute("https://stat.ripe.net/**");
    await popup.close();
    await live.page.close();
  });

  test("Header Inspector: badge for a page from the browser cache", async () => {
    const live = await ext.openLive(`${origin}/cached`);
    const first = await openAudit(live, "headers");
    await expect(rowOf(first.view, "HTTP version")).toBeVisible();
    await expect(first.view.locator("#cache-badge")).toBeHidden();
    await first.popup.close();
    // A link to the same page uses the cache, a reload does not
    await live.page.bringToFront();
    await live.page.click("#again");
    const second = await openAudit(live, "headers");
    await expect(second.view.locator("#cache-badge")).toBeVisible();
    await second.popup.close();
    await live.page.close();
  });

  test("Tech Stack: the reload button gets the address of a page with a service worker", async () => {
    const live = await ext.openLive(`${origin}/offline/`);
    await live.page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      // The worker takes over the page shortly after it is ready
      while (!navigator.serviceWorker.controller) await new Promise((done) => setTimeout(done, 20));
    });
    // Chrome reports nothing for this visit, because the service worker delivers the page
    const again = await ext.openLive(`${origin}/offline/?2`);
    const { popup, view } = await openAudit(again, "tech");
    await expect(view).toContainText("No IP address recorded");
    await expect(view.locator("#btn-hosting-lookup")).toBeHidden();
    await view.locator("#btn-hosting-reload").click();
    await expect(rowOf(view, "IP address")).toContainText("127.0.0.1");
    await expect(view.locator("#btn-hosting-reload")).toBeHidden();
    await expect(view).not.toContainText("The page reloads");
    await popup.close();
    await again.page.close();

    // The button of the Header Inspector helps too
    const third = await ext.openLive(`${origin}/offline/?3`);
    const headers = await openAudit(third, "headers");
    await expect(headers.view.locator("#empty-state")).toBeVisible();
    await headers.view.locator("#reload-btn").click();
    await expect(rowOf(headers.view, "HTTP version")).toBeVisible();
    await headers.popup.close();
    await third.page.close();
    await live.page.close();
  });

  test("Tech Stack: an open view follows a reload of the page", async () => {
    const live = await ext.openLive(`${origin}/slow-answer`);
    const reload = live.page.reload();
    const key = `res:${live.tabId}`;
    await expect
      .poll(() => ext.serviceWorker.evaluate((k) => chrome.storage.session.get(k), key))
      .toEqual({});
    const { popup, view } = await openAudit(live, "tech");
    await expect(rowOf(view, "IP address")).toContainText("127.0.0.1");
    await reload;
    await popup.close();
    await live.page.close();
  });

  test("a link that Chrome loads in advance does not replace the headers of the page", async () => {
    const live = await ext.openLive(`${origin}/prefetch`);
    const recordedPaths = () =>
      ext.serviceWorker.evaluate(
        async (keys) =>
          Object.values(await chrome.storage.session.get(keys)).map((r) => new URL(r.url).pathname),
        [`req:${live.tabId}`, `res:${live.tabId}`]
      );
    await expect.poll(() => prefetched).toContain("/calm");
    await live.page.waitForTimeout(500);
    expect(await recordedPaths()).toEqual(["/prefetch", "/prefetch"]);
    await live.page.click("a");
    await expect.poll(recordedPaths).toEqual(["/calm", "/calm"]);
    await live.page.close();
  });

  test("Tech Stack: Tailwind, but not from Bootstrap classes or another browser extension", async () => {
    for (const [pathname, isInjected, isFound] of [
      ["/calm", true, false],
      ["/bootstrap-classes", true, false],
      ["/bootstrap-classes", false, false],
      ["/tailwind-classes", false, true],
      ["/tailwind", false, true],
      ["/tailwind-apply", false, true],
    ]) {
      const live = await ext.openLive(`${origin}${pathname}`);
      if (isInjected) {
        // The same as the content script of another extension
        await ext.serviceWorker.evaluate(
          ([tabId, css]) => chrome.scripting.insertCSS({ target: { tabId }, css }),
          [live.tabId, TAILWIND_VARS]
        );
      }
      const shadow = await live.page.evaluate(() =>
        getComputedStyle(document.body).getPropertyValue("--tw-shadow")
      );
      expect(shadow !== "", pathname).toBe(isInjected || !pathname.endsWith("-classes"));
      const { popup, view } = await openAudit(live, "tech");
      // The server of the test sends no name, so some pages have no results
      await expect(view.locator("#tech-list, #tech-empty").filter({ visible: true })).toHaveCount(
        1
      );
      const tailwind = view.getByText("Tailwind CSS", { exact: true });
      await expect(tailwind, pathname).toHaveCount(isFound ? 1 : 0);
      await popup.close();
      await live.page.close();
    }
  });

  test("Tech Stack: CSS frameworks in joined files, and similar class names", async () => {
    const found = async (pathname, css) => {
      const live = await ext.openLive(`${origin}${pathname}`);
      if (css) {
        await ext.serviceWorker.evaluate(
          ([tabId, text]) => chrome.scripting.insertCSS({ target: { tabId }, css: text }),
          [live.tabId, css]
        );
      }
      const { popup, view } = await openAudit(live, "tech");
      await expect(view.locator("#tech-summary")).toHaveText(/detected from DOM/);
      const items = await view
        .locator(".detail-item")
        .filter({ hasText: "CSS / UI" })
        .allInnerTexts();
      await popup.close();
      await live.page.close();
      return items.map((text) => text.split("\n").filter((line) => line !== "CSS / UI"));
    };
    for (const [index, [name]] of CSS_FRAMEWORKS.entries()) {
      expect(await found(`/css-${index}`)).toEqual([[name, "Class marker"]]);
    }
    expect(await found("/similar-classes")).toEqual([]);
    // Variables from another browser extension
    const variables = ":root { --bs-body-font-family: Arial; --bulma-primary: teal }";
    expect(await found("/calm", variables)).toEqual([]);
    expect(await found("/css-globals")).toEqual([
      ["Foundation", "v6.8.1"],
      ["UIkit", "v3.21.5"],
    ]);
    expect(await found("/other-globals")).toEqual([]);
  });
});
