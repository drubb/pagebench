import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { EXTENSION_PATH, launchExtension, startServer } from "./helpers.mjs";

const ICON_PNG = fs.readFileSync(path.join(EXTENSION_PATH, "icons/icon-128.png"));

const INLINE_PROBE = "<script>document.documentElement.dataset.inline = 'ran'</script>";
const PAGES = {
  "/home": {
    body: `<h1>Home</h1><a id="link" href="/two">Two</a><img src="/icon.png?a" width="64" height="64" alt="Icon">`,
  },
  "/two": { body: "<h1>Two</h1>", headers: { "X-Page": "two" } },
  "/framing-denied": {
    body: "<h1>Framing denied</h1>",
    headers: { "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'" },
  },
  "/script-csp": {
    body: `<h1>Script CSP</h1>${INLINE_PROBE}`,
    headers: { "Content-Security-Policy": "script-src 'self'" },
  },
  "/no-viewport-tag": {
    body: `<h1>Desktop only</h1><script>document.documentElement.dataset.width = innerWidth</script>`,
    head: "<style>@media (max-width: 600px) { h1 { color: red } }</style>",
  },
  "/fixed-viewport-tag": {
    body: `<h1>Fixed</h1><a id="link" href="/two">Two</a>`,
    head: '<meta name="viewport" content="width=1024">',
  },
  "/offline-app": {
    body: `<h1>Offline app</h1><script>navigator.serviceWorker.register("/sw.js", { scope: "/offline-app" })</script>`,
    headers: { "X-Frame-Options": "SAMEORIGIN" },
  },
  "/web-app": {
    body: `<h1>Web app</h1><script>navigator.serviceWorker.register("/sw.js", { scope: "/web-app" })</script>`,
  },
  "/offline-app/next": {
    body: `<h1>Next page</h1>${INLINE_PROBE}`,
    headers: { "Content-Security-Policy": "script-src 'self'; frame-ancestors 'none'" },
  },
  "/long": {
    body: `
      <style>
        .box { width: 100px; height: 60px; overflow: scroll }
        #hidden::-webkit-scrollbar { display: none }
        #own::-webkit-scrollbar { width: 20px }
      </style>
      <h1>Long</h1><a id="next" href="/long?next">Next</a>
      <div class="box" id="plain"></div><div class="box" id="hidden"></div>
      <div class="box" id="own"></div><iframe src="/inner" width="200" height="100"></iframe>
      <p style="height:3000px"></p>`,
  },
  // Parts with their own layer can cover a line around the page
  "/layers": {
    body: `
      <style>
        body { margin: 0; background: #0c0c0c; overflow: hidden }
        h1, div { height: 300px; margin: 0 }
        div { background: #111; will-change: transform }
      </style>
      <h1>Layers</h1><div></div>`,
  },
  // Each pixel has a color that depends on its position
  "/pixels": {
    body: `
      <style>body { margin: 0; overflow: hidden } canvas, h1 { position: absolute; top: 0; margin: 0 }</style>
      <h1>Pixels</h1><canvas></canvas>
      <script>
        const canvas = document.querySelector("canvas");
        canvas.width = innerWidth;
        canvas.height = innerHeight;
        const context = canvas.getContext("2d");
        const image = context.createImageData(canvas.width, canvas.height);
        for (let i = 0; i < image.data.length; i += 4) {
          const x = (i / 4) % canvas.width;
          const y = Math.floor(i / 4 / canvas.width);
          image.data.set([x % 256, y % 256, (x >> 8) * 16 + (y >> 8), 255], i);
        }
        context.putImageData(image, 0, 0);
      </script>`,
  },
  // As "/pixels", but higher than the frame, and with a fixed header that is 50 pixels high
  "/pixels-tall": {
    body: `
      <style>
        body { margin: 0 } canvas { display: block }
        h1 { position: fixed; top: 0; left: 0; right: 0; height: 50px; margin: 0; background: #fff }
      </style>
      <h1>Tall</h1><canvas></canvas>
      <script>
        const canvas = document.querySelector("canvas");
        canvas.width = 1440;
        canvas.height = 2500;
        document.body.style.overflowX = "hidden";
        const context = canvas.getContext("2d");
        const image = context.createImageData(canvas.width, canvas.height);
        for (let i = 0; i < image.data.length; i += 4) {
          const x = (i / 4) % canvas.width;
          const y = Math.floor(i / 4 / canvas.width);
          image.data.set([x % 256, y % 256, (x >> 8) * 16 + (y >> 8), 255], i);
        }
        context.putImageData(image, 0, 0);
      </script>`,
  },
  // Total height: 844 (100vh) + 40 + 3000 + 100 pixels
  "/full-page": {
    body: `
      <style>
        html { scroll-behavior: smooth } body { margin: 0; background: #fff }
        h1 { position: fixed; top: 0; left: 0; margin: 0; width: 30px; height: 30px; background: #f00; font-size: 8px }
        #hero { height: 100vh; background: #0f0 }
        #bar { position: sticky; top: 0; height: 40px; background: #00f }
        #space { height: 3000px }
        img { display: block; width: 100px; height: 100px }
        #late { position: fixed; bottom: 0; left: 0; width: 30px; height: 30px; background: #f0f }
      </style>
      <h1>Full</h1><div id="hero"></div><div id="bar"></div><div id="space"></div>
      <div id="component"></div>
      <img src="/icon.png?lazy" loading="lazy" alt="">
      <script>
        const root = document.getElementById("component").attachShadow({ mode: "closed" });
        root.innerHTML = '<i style="position:fixed;top:0;left:100px;width:30px;height:30px;background:#ff0"></i>';
        // A page can add fixed elements while it scrolls
        addEventListener("scroll", () => {
          if (scrollY > 1000 && !document.getElementById("late")) {
            document.body.insertAdjacentHTML("beforeend", '<div id="late"></div>');
          }
        });
      </script>`,
  },
  "/breakpoints": {
    // "localhost" is another origin than 127.0.0.1
    head: (port) => `
      <meta name="viewport" content="width=device-width">
      <link rel="stylesheet" href="http://localhost:${port}/other-origin.css">
      <link rel="stylesheet" href="http://localhost:${port}/wide.css" media="(min-width: 1500px)">
      <link rel="stylesheet" href="/wide.css" media="print">
      <style>
        @media (min-width: 600px) { h1 { color: red } h1 { margin: 0 } }
        @media (max-width: 599.98px) { @supports (color: red) { h1 { color: blue } } }
        @media print { @media (min-width: 777px) { @page { margin: 0 } } }
        @layer base { @media (min-width: 50em) { h1 { color: green; &:hover { color: red } } } }
        @container (min-width: 333px) { h1 { color: red } }
      </style>`,
    body: "<h1>Breakpoints</h1>",
  },
  "/breakpoints-missing": {
    head: (port) => `<link rel="stylesheet" href="http://localhost:${port}/missing.css">`,
    body: "<h1>Missing</h1>",
  },
  "/inner": { body: `<p style="height:3000px">Inner</p>` },
  "/unsaved": {
    body: `<h1>Unsaved</h1><input id="field"><script>onbeforeunload = (e) => e.preventDefault()</script>`,
  },
};
PAGES["/layers-no-tag"] = { ...PAGES["/layers"], head: "" };
PAGES["/pixels-fixed"] = {
  ...PAGES["/pixels"],
  head: '<meta name="viewport" content="width=700">',
};
const STYLESHEETS = {
  "/other-origin.css": `@import "/imported.css"; @media (width >= 1000px) { h1 { color: red } }`,
  "/imported.css": "@media (max-width: 999px) { h1 { color: red } h1 { margin: 0 } }",
  "/wide.css": "h1 { color: red }",
};
const SERVICE_WORKER = `
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
  self.addEventListener("fetch", (e) => e.respondWith(fetch(e.request)));
`;

function handleRequest(req, res) {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  if (pathname === "/icon.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": ICON_PNG.length });
    res.end(ICON_PNG);
    return;
  }
  if (pathname === "/sw.js") {
    res.writeHead(200, { "Content-Type": "text/javascript" });
    res.end(SERVICE_WORKER);
    return;
  }
  if (STYLESHEETS[pathname]) {
    res.writeHead(200, { "Content-Type": "text/css" });
    res.end(STYLESHEETS[pathname]);
    return;
  }
  const def = PAGES[pathname];
  if (!def) {
    res.writeHead(404);
    res.end();
    return;
  }
  const head =
    typeof def.head === "function"
      ? def.head(req.socket.localPort)
      : (def.head ?? '<meta name="viewport" content="width=device-width">');
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", ...def.headers });
  res.end(`<!DOCTYPE html><html lang="en"><head>${head}</head><body>${def.body}</body></html>`);
}

test.describe("Viewport preview", () => {
  let server;
  let origin;
  let context;
  let serviceWorker;
  let ext;
  let control;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer(handleRequest));
    ext = await launchExtension();
    ({ context, serviceWorker } = ext);
    // The tests read the pictures from the clipboard
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    control = await context.newPage();
    await control.goto(`${ext.extensionUrl}/popup/popup.html`);
  });

  test.afterAll(async () => {
    await context?.close();
    await new Promise((done) => server.close(done));
  });

  const send = (message) => control.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const session = (key) =>
    serviceWorker.evaluate(async (k) => (await chrome.storage.session.get(k))[k] ?? null, key);
  const badge = (tabId) =>
    serviceWorker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
  const frameOf = (page) => page.frames().find((f) => f.parentFrame() === page.mainFrame());
  const overlaysIn = (frame) =>
    frame.evaluate(() =>
      [...document.querySelectorAll("[data-pagebench]")].map((el) => el.dataset.pagebench)
    );

  // A unique query finds the right tab when several tests use the same page
  const openLive = (pathname) =>
    ext.openLive(`${origin}${pathname}?t=${Date.now()}${Math.random()}`);

  async function enterPreview({ page, tabId, url }, options = { presetId: "phone-std" }) {
    const reply = await send({ type: "VP_SET_PRESET", tabId, url, ...options });
    expect(reply?.ok).toBe(true);
    await page.waitForURL(/preview\/preview\.html/);
    await expect.poll(async () => (await session(`vp:${tabId}`))?.frameId).toBeGreaterThan(0);
    await expect(page.frameLocator("#preview-frame").locator("h1")).toBeVisible();
  }

  async function openPopup(tabId) {
    const popup = await ext.openPopup(tabId);
    await expect(popup.locator("#host-pill")).toBeVisible();
    return popup;
  }

  // The popup closes itself after a toggle, so the click must not wait for the page
  async function toggleOverlay(tabId, tool) {
    const popup = await openPopup(tabId);
    const button = popup.locator(`[data-toggle-overlay="${tool}"]`);
    await expect(button).toBeEnabled();
    await popup.evaluate((t) => {
      document.querySelector(`[data-toggle-overlay="${t}"]`).click();
    }, tool);
    await expect.poll(() => session(`${tool}:${tabId}`)).toBe(true);
    if (!popup.isClosed()) await popup.close();
  }

  test("closing an overlay from its HUD clears the stored state and the badge", async () => {
    const live = await openLive("/home");
    await enterPreview(live);
    await toggleOverlay(live.tabId, "touch");
    const frame = frameOf(live.page);
    await expect.poll(() => overlaysIn(frame)).toEqual(["touch-targets"]);
    await expect.poll(() => badge(live.tabId)).toBe("ON");

    await frame.locator("[data-pagebench] button").last().click();
    await expect.poll(() => session(`touch:${live.tabId}`)).toBe(false);
    await expect.poll(() => badge(live.tabId)).toBe("VP");
    await live.page.close();
  });

  test("opening an audit switches off the active overlay", async () => {
    const live = await openLive("/home");
    const openAudit = async (view, { early = false } = {}) => {
      await toggleOverlay(live.tabId, "touch");
      const popup = await (early ? ext.openPopup : openPopup)(live.tabId);
      const pill = popup.locator("#touch-status-pill");
      if (!early) {
        // The details of an overlay and the way back to the dashboard leave it on
        await expect(pill).not.toHaveText("Off");
        await popup.evaluate(() => document.querySelector('[data-open-view="touch"]').click());
        await popup.locator("#view-touch .btn-back").click();
        expect(await session(`touch:${live.tabId}`)).toBe(true);
      }
      await popup.evaluate(
        (name) => document.querySelector(`[data-open-view="${name}"]`).click(),
        view
      );
      await expect(popup.locator(`#view-${view}`)).toBeVisible();
      await expect.poll(() => session(`touch:${live.tabId}`)).toBe(false);
      await expect(pill).toHaveText("Off");
      await expect(popup.locator("#dash-overlay-dot")).toBeHidden();
      await popup.close();
    };

    await openAudit("a11y");
    await expect.poll(() => overlaysIn(live.page.mainFrame())).toEqual([]);
    await expect.poll(() => badge(live.tabId)).toBe("");
    // A click before the popup knows which overlay is active
    await openAudit("meta", { early: true });
    await expect.poll(() => overlaysIn(live.page.mainFrame())).toEqual([]);

    await enterPreview(live);
    await openAudit("a11y");
    await expect.poll(() => overlaysIn(frameOf(live.page))).toEqual([]);
    await expect.poll(() => badge(live.tabId)).toBe("VP");
    await live.page.close();
  });

  test("CSS and image toggles work in a tab without an overlay", async () => {
    const live = await openLive("/home");
    for (const type of ["NET_SET_CSS", "NET_SET_IMG"]) {
      const toggle = await send({ type, tabId: live.tabId, url: live.page.url(), enabled: false });
      expect(toggle.ok).toBe(true);
      expect(toggle.needsReload).toBe(false);
    }
    await expect(live.page.locator("img")).toHaveAttribute("src", /^data:/);
    await live.page.close();
  });

  test("overlays and the image toggle carry into the preview and survive navigation", async () => {
    const live = await openLive("/home");
    await toggleOverlay(live.tabId, "grid");
    await enterPreview(live);
    await expect.poll(() => overlaysIn(frameOf(live.page))).toEqual(["grid-guide"]);

    const { frameId } = await session(`vp:${live.tabId}`);
    const toggle = await send({
      type: "NET_SET_IMG",
      tabId: live.tabId,
      url: live.page.url(),
      frameId,
      enabled: false,
    });
    expect(toggle.ok).toBe(true);
    await frameOf(live.page).evaluate(() => {
      window.location.href = "/home?again";
    });
    await expect.poll(() => frameOf(live.page).url()).toContain("/home?again");
    await expect.poll(() => overlaysIn(frameOf(live.page))).toEqual(["grid-guide"]);
    await expect(live.page.frameLocator("#preview-frame").locator("img")).toHaveAttribute(
      "src",
      /^data:/
    );
    await live.page.close();
  });

  test("Reload and Exit use the current page after a link and after pushState", async () => {
    const live = await openLive("/home");
    await enterPreview(live);
    await frameOf(live.page).click("#link");
    await expect(live.page.locator("#url-pill")).toHaveText("127.0.0.1/two");
    await live.page.click("#btn-reload");
    await expect(live.page.frameLocator("#preview-frame").locator("h1")).toHaveText("Two");

    await frameOf(live.page).evaluate(() => history.pushState({}, "", "/home#deep"));
    await expect.poll(async () => (await session(`vp:${live.tabId}`)).url).toContain("/home#deep");
    await live.page.click("#btn-exit");
    await expect.poll(() => live.page.url()).toBe(`${origin}/home#deep`);
    await live.page.close();
  });

  test("previews a page that its own service worker serves with X-Frame-Options", async () => {
    const live = await openLive("/offline-app");
    await live.page.evaluate(() => navigator.serviceWorker.ready);
    await live.page.reload();
    expect(await live.page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await enterPreview(live);
    await expect(live.page.frameLocator("#preview-frame").locator("h1")).toHaveText("Offline app");
    const popup = await openPopup(live.tabId);
    await expect(popup.locator('[data-toggle-overlay="aria"]')).toBeEnabled();
    await popup.close();
    await live.page.click("#btn-exit");
    await expect.poll(() => session(`vp:${live.tabId}`)).toBeNull();
    await live.page.close();

    // No framing rule stays behind after exit
    await expect
      .poll(() =>
        serviceWorker.evaluate(async (id) => {
          const rules = await chrome.declarativeNetRequest.getSessionRules();
          return rules.filter((r) => r.condition.tabIds?.includes(id)).length;
        }, live.tabId)
      )
      .toBe(0);
  });

  test("the reload button of the Tech Stack audit, also if it cannot help", async () => {
    const openTech = async (live) => {
      const popup = await openPopup(live.tabId);
      await popup.click("#dash-tab-audits");
      await popup.click('#dash-panel-audits [data-open-view="tech"]');
      await expect(popup.locator("#hosting-note")).toContainText("No IP address recorded");
      await popup.click("#btn-hosting-reload");
      return popup;
    };

    const live = await openLive("/home");
    await enterPreview(live);
    // The same as after the back button: there is no record of the page
    await serviceWorker.evaluate((key) => chrome.storage.session.remove(key), `res:${live.tabId}`);
    const popup = await openTech(live);
    await expect(popup.locator("#hosting-list")).toContainText("127.0.0.1");
    await expect(popup.locator("#tech-content")).toBeVisible();
    await popup.close();
    await live.page.close();

    const first = await openLive("/web-app");
    await first.page.evaluate(() => navigator.serviceWorker.ready);
    await first.page.close();
    // The service worker delivers this page. In a frame, a reload without the cache still uses it.
    const app = await openLive("/web-app");
    await enterPreview(app);
    const second = await openTech(app);
    await expect(second.locator("#hosting-note")).toContainText("Exit the preview to see it");
    await expect(second.locator("#btn-hosting-reload")).toBeHidden();
    await second.close();
    await app.page.close();
  });

  test("loads a blocked service worker page again and keeps the headers of other tabs", async () => {
    const live = await openLive("/offline-app");
    await live.page.evaluate(() => navigator.serviceWorker.ready);
    await enterPreview(live);
    await frameOf(live.page).evaluate(() => {
      window.location.href = "/offline-app/next";
    });
    await expect(live.page.frameLocator("#preview-frame").locator("h1")).toHaveText("Next page");
    // The rule for this one address is gone after the page is loaded
    await expect
      .poll(async () => (await session(`vp:${live.tabId}`)).retryUrl ?? "none")
      .toBe("none");

    const other = await openLive("/offline-app/next");
    expect(await other.page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const inline = await other.page.evaluate(() => document.documentElement.dataset.inline);
    expect(inline).toBeUndefined();
    await other.page.close();
    await live.page.close();
  });

  test("stays usable if the user cancels Exit in the dialog of the page", async () => {
    const live = await openLive("/unsaved");
    await enterPreview(live);
    await frameOf(live.page).locator("#field").pressSequentially("text");
    const dialog = live.page.waitForEvent("dialog");
    await live.page.click("#btn-exit");
    await (await dialog).dismiss();
    expect(live.page.url()).toContain("preview/preview.html");
    expect((await session(`vp:${live.tabId}`)).frameId).toBeGreaterThan(0);

    live.page.once("dialog", (d) => d.accept());
    await live.page.click("#btn-exit");
    await expect.poll(() => live.page.url()).toBe(live.url);
    await expect.poll(() => session(`vp:${live.tabId}`)).toBeNull();
    await expect.poll(() => badge(live.tabId)).toBe("");
    await live.page.close();
  });

  test("audits in an open popup follow a reload, and Reload adds no history entry", async () => {
    const live = await openLive("/home");
    await enterPreview(live);
    const popup = await openPopup(live.tabId);
    const { frameId } = await session(`vp:${live.tabId}`);
    await live.page.reload();
    await expect.poll(async () => (await session(`vp:${live.tabId}`)).frameId).not.toBe(frameId);
    await popup.click("#dash-tab-audits");
    await popup.click('#dash-panel-audits [data-open-view="a11y"]');
    await expect(popup.locator("#view-a11y")).toContainText("Heading");
    await expect(popup.locator("#view-a11y")).not.toContainText("No frame with id");
    await popup.close();

    const length = await live.page.evaluate(() => history.length);
    await live.page.click("#btn-reload");
    await expect(live.page.frameLocator("#preview-frame").locator("h1")).toHaveText("Home");
    expect(await live.page.evaluate(() => history.length)).toBe(length);
    await live.page.close();
  });

  test("removes framing restrictions but keeps an unrelated CSP", async () => {
    const denied = await openLive("/framing-denied");
    await enterPreview(denied);
    await denied.page.close();

    const csp = await openLive("/script-csp");
    await enterPreview(csp);
    const inline = await frameOf(csp.page).evaluate(() => document.documentElement.dataset.inline);
    expect(inline).toBeUndefined();
    await csp.page.close();
  });

  test("audits read the previewed page and its own response headers", async () => {
    const live = await openLive("/home");
    await enterPreview(live);
    await frameOf(live.page).click("#link");
    await expect.poll(async () => (await session(`res:${live.tabId}`))?.url).toBe(`${origin}/two`);
    await expect.poll(async () => (await session(`res:${live.tabId}`))?.ip).toBe("127.0.0.1");

    const popup = await openPopup(live.tabId);
    await expect(popup.locator("#preview-banner")).toContainText("does not emulate a device");
    await popup.click("#dash-tab-audits");
    const tiles = popup.locator("#dash-panel-audits .tool-tile");
    expect(await tiles.count()).toBe(14);
    expect(await popup.locator("#dash-panel-audits .tool-tile:disabled").count()).toBe(0);
    await expect(popup.locator('[data-toggle-overlay="magnifier"]')).toBeDisabled();
    await expect(popup.locator("#toggle-net-js")).toBeDisabled();
    await expect(popup.locator("#toggle-net-cache")).toBeEnabled();

    await popup.click('[data-open-view="headers"]');
    await expect(popup.locator("#view-headers")).toContainText("x-page", { ignoreCase: true });
    await popup.click("#view-headers .btn-back");
    await popup.click('#dash-panel-audits [data-open-view="vitals"]');
    await expect(popup.locator("#vitals-preview-note")).toBeVisible();
    await expect(popup.locator("#vitals-body")).toContainText(
      "From the HTML that the server sends"
    );
    await popup.click("#view-vitals .btn-back");

    await frameOf(live.page).evaluate(() => localStorage.setItem("preview-key", "1"));
    await popup.click('#dash-panel-audits [data-open-view="storage"]');
    await expect(popup.locator("#view-storage")).toContainText("preview-key");
    await expect(popup.locator("#view-storage")).toContainText("top frame");
    await popup.close();
    await live.page.close();
  });

  test("Image Inspector and the cache toggle work in the preview", async () => {
    const live = await openLive("/home");
    await enterPreview(live);
    await toggleOverlay(live.tabId, "img");
    const meta = await serviceWorker.evaluate(
      async ({ tabId, url }) => {
        const { frameId } = (await chrome.storage.session.get(`vp:${tabId}`))[`vp:${tabId}`];
        const [res] = await chrome.scripting.executeScript({
          target: { tabId, frameIds: [frameId] },
          args: [url],
          func: (u) => chrome.runtime.sendMessage({ type: "FETCH_IMAGE_META", url: u }),
        });
        return res.result;
      },
      { tabId: live.tabId, url: `${origin}/icon.png?b` }
    );
    expect(meta).toMatchObject({ ok: true, size: ICON_PNG.length, contentType: "image/png" });

    const cache = await send({
      type: "NET_SET_CACHE",
      tabId: live.tabId,
      url: live.page.url(),
      enabled: false,
    });
    expect(cache).toMatchObject({ ok: true, cacheEnabled: false });
    await live.page.close();
  });

  test("scrollbars are thin in phone and tablet frames, but not in desktop frames", async () => {
    const live = await openLive("/long");
    const widths = () =>
      frameOf(live.page).evaluate(() => {
        const widthOf = (el) => el.offsetWidth - el.clientWidth;
        const inner = document.querySelector("iframe").contentWindow;
        return {
          page: window.innerWidth - document.documentElement.clientWidth,
          inner: inner.innerWidth - inner.document.documentElement.clientWidth,
          plain: widthOf(document.getElementById("plain")),
          hidden: widthOf(document.getElementById("hidden")),
          own: widthOf(document.getElementById("own")),
        };
      });
    const wide = await live.page.evaluate(
      () => window.innerWidth - document.documentElement.clientWidth
    );
    expect(wide).toBeGreaterThan(6);
    // The page keeps the scrollbars that it styles or hides
    const thin = { page: 6, inner: 6, plain: 6, hidden: 0, own: 20 };
    const normal = { page: wide, inner: wide, plain: wide, hidden: 0, own: 20 };

    await enterPreview(live);
    await expect.poll(widths).toEqual(thin);
    await frameOf(live.page).click("#next");
    await expect.poll(() => frameOf(live.page).url()).toContain("?next");
    await expect.poll(widths).toEqual(thin);

    const select = live.page.locator("#vp-select");
    await select.selectOption("desktop-std");
    await expect.poll(widths).toEqual(normal);
    await select.selectOption("tablet-md");
    await expect.poll(widths).toEqual(thin);
    await live.page.close();
  });

  // The second page is scaled down because it has no viewport tag
  for (const [pathname, presetId] of [
    ["/layers", "desktop-fhd"],
    ["/layers-no-tag", "phone-std"],
  ]) {
    test(`the line around a scaled page has no gaps: ${presetId}`, async () => {
      const live = await openLive(pathname);
      await enterPreview(live, { presetId });
      for (const width of [1400, 1433, 1720]) {
        await live.page.setViewportSize({ width, height: 1200 });
        const frame = live.page.locator("#preview-frame");
        // The frame gets its new size a moment after the window
        await expect(async () => {
          const box = await frame.boundingBox();
          expect(box.width).toBeLessThan(width);
          const image = await live.page.screenshot({
            clip: { x: Math.round(box.x + box.width) - 3, y: box.y + 20, width: 6, height: 700 },
          });
          // Brightest pixel of each row across the right edge
          const rows = await control.evaluate(async (data) => {
            const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
            const bitmap = await createImageBitmap(blob);
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
            canvas.drawImage(bitmap, 0, 0);
            return Array.from({ length: bitmap.height }, (_, y) =>
              Math.max(
                ...canvas.getImageData(0, y, bitmap.width, 1).data.filter((_v, i) => i % 4 === 0)
              )
            );
          }, image.toString("base64"));
          expect(Math.min(...rows), `${width}`).toBeGreaterThan(70);
          expect(Math.max(...rows) - Math.min(...rows), `${width}`).toBeLessThan(40);
        }).toPass({ timeout: 5000 });
      }
      await live.page.close();
    });
  }

  // Size of the picture, and the number of pixels with a wrong color
  const comparePixels = (base64, offset = { x: 0, y: 0 }) =>
    control.evaluate(
      async ({ data, offset: start }) => {
        const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
        const { width, height } = await createImageBitmap(blob);
        const context = new OffscreenCanvas(width, height).getContext("2d");
        context.drawImage(await createImageBitmap(blob), 0, 0);
        const { data: pixels } = context.getImageData(0, 0, width, height);
        let wrong = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const x = ((i / 4) % width) + start.x;
          const y = Math.floor(i / 4 / width) + start.y;
          const expected = [x % 256, y % 256, (x >> 8) * 16 + (y >> 8)];
          if (expected.some((value, channel) => pixels[i + channel] !== value)) wrong++;
        }
        return { width, height, wrong };
      },
      { data: base64, offset }
    );

  const setShotOptions = (options) =>
    serviceWorker.evaluate(
      (value) => chrome.storage.local.set({ screenshotOptions: value }),
      options
    );

  const readClipboard = (page) =>
    page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const bytes = new Uint8Array(await (await item.getType("image/png")).arrayBuffer());
      return bytes.toBase64?.() ?? btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
    });

  // Colors at some points of a picture
  const colorsAt = (base64, points) =>
    control.evaluate(
      async ([data, list]) => {
        const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
        const bitmap = await createImageBitmap(blob);
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        context.drawImage(bitmap, 0, 0);
        const colors = list.map(([x, y]) =>
          [...context.getImageData(x, y, 1, 1).data.slice(0, 3)].join()
        );
        return { width: bitmap.width, height: bitmap.height, colors };
      },
      [base64, points]
    );

  const shotNotice = (page) => page.locator("#notice-screenshot");

  // The phone needs two parts in the test window, and the desktop needs four
  for (const [presetId, width, height] of [
    ["phone-std", 390, 844],
    ["desktop-std", 1440, 900],
  ]) {
    test(`Screenshot saves the page at full size: ${presetId}`, async () => {
      await setShotOptions({ area: "visible", output: "save" });
      const live = await openLive("/pixels");
      await enterPreview(live, { presetId });
      const { page } = live;
      await page.bringToFront();
      const bezelBox = () => page.locator("#bezel").boundingBox();
      const before = await bezelBox();

      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.click("#btn-screenshot"),
      ]);
      const notice = page.locator("#notice-screenshot");
      await expect(notice).toHaveText("✓ Screenshot saved");
      expect(download.suggestedFilename()).toBe(`127.0.0.1-${width}x${height}.png`);
      const file = fs.readFileSync(await download.path(), "base64");
      expect(await comparePixels(file)).toEqual({ width, height, wrong: 0 });

      // The preview looks as before, and the notice disappears
      expect(await bezelBox()).toEqual(before);
      await expect(notice).toBeHidden();
      await page.close();
    });
  }

  test("Screenshot: copies the visible area by default, and remembers other choices", async () => {
    await serviceWorker.evaluate(() => chrome.storage.local.remove("screenshotOptions"));
    const live = await openLive("/pixels");
    await enterPreview(live);
    const { page } = live;
    await page.bringToFront();
    const button = page.locator("#btn-screenshot");
    await expect(button).toHaveAttribute("title", /: Visible area, Copy to clipboard$/);
    await button.click();
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied");
    const size = { width: 390, height: 844, wrong: 0 };
    expect(await comparePixels(await readClipboard(page))).toEqual(size);

    await page.click("#btn-shot-options");
    await page.getByRole("radio", { name: "Full page" }).check();
    await page.getByRole("radio", { name: "Save as PNG file" }).check();
    await expect(button).toHaveAttribute("title", /: Full page, Save as PNG file$/);
    await page.keyboard.press("Escape");
    await expect(page.locator("#shot-options")).toBeHidden();
    await page.reload();
    await expect(button).toHaveAttribute("title", /: Full page, Save as PNG file$/);
    await page.close();
  });

  // Phone with thin scrollbars, and a scaled desktop frame that needs two columns
  for (const [presetId, width] of [
    ["phone-std", 384],
    ["desktop-std", 1425],
  ]) {
    test(`Screenshot of the full page: ${presetId}`, async () => {
      await setShotOptions({ area: "full", output: "copy" });
      const live = await openLive("/pixels-tall");
      await enterPreview(live, { presetId });
      const { page } = live;
      await page.bringToFront();
      await frameOf(page).evaluate(() => window.scrollTo(0, 300));
      await page.click("#btn-screenshot");
      await expect(page.locator("#task-text")).toHaveText(/^Screenshot of the full page: \d+%$/);
      await expect(shotNotice(page)).toHaveText("✓ Screenshot copied", { timeout: 25_000 });
      const picture = await readClipboard(page);
      // The fixed header is there once, and all other pixels are right
      const wrong = width * 50;
      expect(await comparePixels(picture)).toEqual({ width, height: 2500, wrong });
      await expect(page.locator("#task-bar")).toBeHidden();
      expect(await frameOf(page).evaluate(() => window.scrollY)).toBe(300);
      await page.close();
    });
  }

  test("Screenshot of the full page: fixed and sticky elements, lazy images, overlay", async () => {
    await setShotOptions({ area: "full", output: "copy" });
    const live = await openLive("/full-page");
    await enterPreview(live);
    await toggleOverlay(live.tabId, "touch");
    const { page } = live;
    await page.bringToFront();
    await expect.poll(() => overlaysIn(frameOf(page))).toEqual(["touch-targets"]);
    await page.click("#btn-screenshot");
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied", { timeout: 25_000 });

    const green = "0,255,0";
    const blue = "0,0,255";
    const white = "255,255,255";
    const { height, colors } = await colorsAt(await readClipboard(page), [
      [2, 28], // Fixed header
      [115, 15], // Fixed element in a closed shadow root
      [100, 780], // Part with 100vh
      [2, 843], // The first screen also shows what is fixed at its end
      [200, 864], // Sticky bar at its own place
      [2, 1700], // No fixed or sticky element in the second and third screen
      [115, 1700],
      [200, 1700],
      [2, 2560],
      [2, 3880], // No element that the page added during the scroll
      [330, 3960], // No pill of the overlay
    ]);
    expect(height).toBe(3984);
    expect(colors).toEqual([
      "255,0,0",
      "255,255,0",
      green,
      "255,0,255",
      blue,
      white,
      white,
      white,
      white,
      white,
      white,
    ]);
    // The lazy image is there
    const image = await colorsAt(await readClipboard(page), [[15, 3934]]);
    expect(image.colors).not.toEqual([white]);

    // Nothing stays in the page
    const rest = await frameOf(page).evaluate(() => ({
      marks: document.querySelectorAll("[data-pagebench-shot]").length,
      sticky: getComputedStyle(document.getElementById("bar")).position,
      opacity: getComputedStyle(document.querySelector("h1")).opacity,
      top: window.scrollY,
    }));
    expect(rest).toEqual({ marks: 0, sticky: "sticky", opacity: "1", top: 0 });
    await page.close();
  });

  test("Screenshot of the full page: Esc cancels and restores the page", async () => {
    await setShotOptions({ area: "full", output: "save" });
    const live = await openLive("/full-page");
    await enterPreview(live);
    const { page } = live;
    await page.bringToFront();
    let downloads = 0;
    page.on("download", () => downloads++);
    // The focus is in the page
    await frameOf(page).evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
    await page.click("#btn-screenshot");
    await expect(page.locator("#task-text")).toHaveText(/: [3-9]\d%$/, { timeout: 15_000 });
    await page.keyboard.press("Escape");
    await expect(page.locator("#task-bar")).toBeHidden();
    await expect(page.locator("#canvas")).not.toHaveClass(/is-capturing/);
    await expect(page.locator("#btn-screenshot")).toBeFocused();
    await expect(shotNotice(page)).toBeHidden();
    const rest = () =>
      frameOf(page).evaluate(() => [
        window.scrollY,
        document.querySelectorAll("[data-pagebench-shot]").length,
      ]);
    await expect.poll(rest).toEqual([200, 0]);
    expect(downloads).toBe(0);
    await page.close();
  });

  test("Screenshot of a selected area: pointer, keyboard, and Esc", async () => {
    await setShotOptions({ area: "select", output: "copy" });
    const live = await openLive("/pixels");
    await enterPreview(live, { presetId: "desktop-std" });
    const { page } = live;
    await page.bringToFront();
    const layer = page.locator("#select-layer");
    const scale = async () => (await layer.boundingBox()).width / 1440;

    await page.click("#btn-screenshot");
    await expect(layer).toBeVisible();
    expect(await scale()).toBeLessThan(1);
    // A click selects nothing
    await layer.click({ position: { x: 20, y: 20 } });
    await expect(layer).toBeVisible();
    const rect = await layer.boundingBox();
    const factor = await scale();
    await page.mouse.move(rect.x + 600 * factor, rect.y + 300 * factor);
    await page.mouse.down();
    await page.mouse.move(rect.x + 200 * factor, rect.y + 100 * factor, { steps: 4 });
    const box = await page.locator("#select-box").evaluate((el) => ({
      x: Number.parseFloat(el.style.left),
      y: Number.parseFloat(el.style.top),
      width: Number.parseFloat(el.style.width),
      height: Number.parseFloat(el.style.height),
      text: el.textContent.trim(),
    }));
    expect(Math.abs(box.x - 200)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 400)).toBeLessThanOrEqual(2);
    expect(box.text).toBe(`${box.width} × ${box.height}`);
    await page.mouse.up();
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied");
    const { width, height } = box;
    const size = { width, height, wrong: 0 };
    expect(await comparePixels(await readClipboard(page), box)).toEqual(size);

    // Box in the middle: 720 × 450 at 360, 225
    await page.click("#btn-screenshot");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowDown");
    await expect(page.locator("#select-size")).toHaveText("720 × 451");
    await page.keyboard.press("Enter");
    await expect(layer).toBeHidden();
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied");
    const expected = { width: 720, height: 451, wrong: 0 };
    expect(await comparePixels(await readClipboard(page), { x: 361, y: 225 })).toEqual(expected);

    await page.click("#btn-screenshot");
    await page.keyboard.press("Escape");
    await expect(layer).toBeHidden();
    await expect(page.locator("#btn-screenshot")).toBeFocused();
    await expect(page.locator("#btn-screenshot")).not.toHaveAttribute("aria-busy");
    await page.close();
  });

  test("Screenshot: a page without a responsive viewport tag is at its full width", async () => {
    await setShotOptions({ area: "visible", output: "copy" });
    const live = await openLive("/pixels-fixed");
    await enterPreview(live);
    const { page } = live;
    await page.bringToFront();
    const before = await page.locator("#bezel").boundingBox();
    await page.click("#btn-screenshot");
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied", { timeout: 15_000 });
    const size = { width: 700, height: 1515, wrong: 0 };
    expect(await comparePixels(await readClipboard(page))).toEqual(size);
    expect(await page.locator("#bezel").boundingBox()).toEqual(before);

    // The box has the size of the page, and not that of the screen
    await setShotOptions({ area: "select", output: "copy" });
    await page.reload();
    await expect(page.frameLocator("#preview-frame").locator("canvas")).toBeVisible();
    await expect
      .poll(() => page.locator("#btn-screenshot").getAttribute("title"))
      .toMatch(/Select/);
    await page.click("#btn-screenshot");
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#select-size")).toHaveText(/^350 × 75\d$/);
    await page.keyboard.press("Enter");
    await expect(shotNotice(page)).toHaveText("✓ Screenshot copied", { timeout: 15_000 });
    const picture = await comparePixels(await readClipboard(page), { x: 175, y: 378 });
    expect(picture).toMatchObject({ width: 350, wrong: 0 });
    await page.close();
  });

  test("Screenshot: offers the file if the clipboard does not work", async () => {
    await setShotOptions({ area: "visible", output: "copy" });
    const live = await openLive("/pixels");
    await enterPreview(live);
    const { page } = live;
    await page.bringToFront();
    await page.evaluate(() => {
      navigator.clipboard.write = () => Promise.reject(new Error("No focus"));
    });
    await page.click("#btn-screenshot");
    await expect(shotNotice(page)).toHaveText("The screenshot could not be copied.");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.click("#btn-save-copy"),
    ]);
    expect(download.suggestedFilename()).toBe("127.0.0.1-390x844.png");
    const file = fs.readFileSync(await download.path(), "base64");
    expect(await comparePixels(file)).toEqual({ width: 390, height: 844, wrong: 0 });
    await expect(shotNotice(page)).toHaveText("✓ Screenshot saved");
    await expect(page.locator("#btn-save-copy")).toBeHidden();
    await page.close();
  });

  test("Breakpoints: lists the widths of all stylesheets and sets the width", async () => {
    const live = await openLive("/breakpoints");
    await enterPreview(live, { presetId: "tablet-sm" });
    const { page } = live;
    await page.bringToFront();
    await page.click("#btn-breakpoints");
    const rows = page.locator("#bp-rows tr");
    await expect(rows).toHaveCount(4);
    const cells = () =>
      rows.evaluateAll((all) => all.map((row) => [...row.cells].map((cell) => cell.textContent)));
    // Below, from, and the number of CSS rules
    expect(await cells()).toEqual([
      ["599", "600", "3"],
      ["799", "800", "2"],
      ["999", "1000", "3"],
      ["1499", "1500", "1"],
    ]);
    await expect(page.locator("#bp-note")).toHaveText(/^Container queries: 1\./);

    const status = page.locator("#bp-status");
    const innerWidth = () => frameOf(page).evaluate(() => window.innerWidth);
    await expect(status).toHaveText("Current range: 600 to 799 px");
    await expect(rows.nth(0)).toHaveClass("is-current");
    // The list stays open, so that both sides of a breakpoint are easy to compare
    await page.click('#bp-rows button[value="599"]');
    await expect.poll(innerWidth).toBe(599);
    await expect(status).toHaveText("Current range: up to 599 px");
    await page.click('#bp-rows button[value="1500"]');
    await expect.poll(innerWidth).toBe(1500);
    await expect(status).toHaveText("Current range: from 1500 px");
    await expect(page.locator('#bp-rows [aria-pressed="true"]')).toHaveText("1500");
    await expect(page.locator("#vp-height")).toHaveValue("1024");

    // Another page has other breakpoints
    await frameOf(page).evaluate(() => {
      window.location.href = "/breakpoints-missing";
    });
    await expect(page.locator("#breakpoints")).toBeHidden();
    await expect(page.locator("#url-pill")).toContainText("missing");
    await page.click("#btn-breakpoints");
    await expect(status).toHaveText("The CSS of this page has no breakpoints.");
    await expect(page.locator("#bp-note")).toContainText("could not be read");
    await expect(page.locator("#bp-table")).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#breakpoints")).toBeHidden();
    await page.close();
  });

  test("Screenshot stops if another tab is visible", async () => {
    await setShotOptions({ area: "visible", output: "save" });
    const live = await openLive("/pixels");
    await enterPreview(live, { presetId: "desktop-std" });
    await live.page.bringToFront();
    let downloads = 0;
    live.page.on("download", () => downloads++);
    await live.page.click("#btn-screenshot");
    await control.bringToFront();
    const notice = live.page.locator("#notice-screenshot");
    await expect(notice).toHaveText(/^Screenshot failed/);
    await expect(notice).toHaveClass(/is-error/);
    expect(downloads).toBe(0);
    await live.page.close();
  });

  test("a scrollbar next to the frame causes no ResizeObserver error", async () => {
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.errors = [];
      window.addEventListener("error", (e) => window.errors.push(e.message));
    });
    // The phone is higher than the window, so the canvas gets a scrollbar during the first layout
    const url = encodeURIComponent(`${origin}/home`);
    await page.goto(`${ext.extensionUrl}/preview/preview.html?preset=phone-std&url=${url}`);
    await expect(page.frameLocator("#preview-frame").locator("h1")).toBeVisible();
    const sizes = () =>
      page.locator("#canvas").evaluate((el) => [el.scrollHeight > el.clientHeight, window.errors]);
    expect(await sizes()).toEqual([true, []]);
    await page.close();
  });

  test("the toolbar stays on one line in small windows", async () => {
    const live = await openLive("/home");
    await enterPreview(live, { presetId: "desktop-wide" });
    const { page } = live;
    for (const width of [500, 760, 761, 1000, 1001, 1180, 1181, 1401]) {
      await page.setViewportSize({ width, height: 400 });
      const bar = await page.locator(".preview-toolbar").boundingBox();
      expect(bar.height, `${width}`).toBeLessThanOrEqual(48);
      const exit = await page.locator("#btn-exit").boundingBox();
      expect(exit.x + exit.width, `${width}`).toBeLessThanOrEqual(width);
      const scale = await page.locator("#scale-readout").boundingBox();
      const next = await page.locator("#btn-screenshot").boundingBox();
      expect(scale.x + scale.width, `${width}`).toBeLessThanOrEqual(next.x);
      // Both halves of the button are complete, and so is the panel
      const arrow = await page.locator("#btn-shot-options").boundingBox();
      const reload = await page.locator("#btn-reload").boundingBox();
      expect(arrow.x + arrow.width, `${width}`).toBeLessThanOrEqual(reload.x);
      await page.click("#btn-shot-options");
      const panel = await page.locator("#shot-options").boundingBox();
      expect(panel.x, `${width}`).toBeGreaterThanOrEqual(0);
      expect(panel.x + panel.width, `${width}`).toBeLessThanOrEqual(width);
      await page.keyboard.press("Escape");
    }
    // Buttons that show only an icon keep their names
    await page.setViewportSize({ width: 500, height: 400 });
    for (const name of ["Breakpoints", "Fit height", "Screenshot", "Exit Preview"]) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await page.close();
  });

  test("pages without a responsive viewport tag have the width of a real phone", async () => {
    const live = await openLive("/no-viewport-tag");
    await enterPreview(live);
    const { page, tabId } = live;
    const text = page.locator("#viewport-tag-text");
    const button = page.locator("#btn-layout-width");
    const size = () => frameOf(page).evaluate(() => [window.innerWidth, window.innerHeight]);
    const sizeOf = (id) =>
      page.evaluate((name) => {
        const { width, height } = document.getElementById(name).getBoundingClientRect();
        return [Math.round(width), Math.round(height)];
      }, id);

    await expect(text).toHaveText(
      "This page has no viewport tag. It is shown 980 px wide, as on real phones and tablets."
    );
    // The same values as in the phone emulation of Chrome
    expect(await size()).toEqual([980, 2121]);
    expect(await sizeOf("screen")).toEqual([390, 844]);
    expect(await sizeOf("preview-frame")).toEqual([390, 844]);
    await expect(page.locator("#scale-readout")).toHaveText("40%");
    // The first load already has this width, so scripts of the page see it too
    expect(await frameOf(page).evaluate(() => document.documentElement.dataset.width)).toBe("980");

    await page.click("#btn-rotate");
    await expect(button).toHaveText("Show 844 px wide");
    expect(await size()).toEqual([980, 453]);
    await page.click("#btn-rotate");

    await expect(button).toHaveText("Show 390 px wide");
    await button.click();
    await expect(text).toHaveText(
      "This page has no viewport tag. Real phones and tablets show it 980 px wide."
    );
    await expect(button).toBeFocused();
    await expect.poll(size).toEqual([390, 844]);
    await expect.poll(async () => (await session(`vp:${tabId}`)).deviceWidth).toBe(true);
    await page.reload();
    await expect(page.frameLocator("#preview-frame").locator("h1")).toBeVisible();
    await expect(button).toHaveText("Show 980 px wide");
    await expect.poll(size).toEqual([390, 844]);
    await button.click();
    await expect.poll(size).toEqual([980, 2121]);

    // A breakpoint sets the width of the page, and not only that of the device
    await page.click("#btn-breakpoints");
    await expect(page.locator("#bp-status")).toHaveText("Current range: from 601 px");
    await page.getByRole("button", { name: "600", exact: true }).click();
    await expect.poll(async () => (await size())[0]).toBe(600);
    await expect(page.locator("#bp-status")).toHaveText("Current range: up to 600 px");

    await page.selectOption("#vp-select", "desktop-std");
    await expect(page.locator("#notice-viewport-tag")).toBeHidden();
    await expect.poll(size).toEqual([1440, 900]);
    await page.close();
  });

  test("the width follows the viewport tag of each page", async () => {
    const live = await openLive("/fixed-viewport-tag");
    await enterPreview(live);
    const { page } = live;
    const width = () => frameOf(page).evaluate(() => window.innerWidth);
    await expect(page.locator("#viewport-tag-text")).toHaveText(
      "With its viewport tag, this page does not use the device width. It is shown 1024 px wide, as on real phones and tablets."
    );
    await expect.poll(width).toBe(1024);
    // locator.click() does not know the scale of the frame, but the mouse of a user does
    await page.bringToFront();
    const link = await frameOf(page).evaluate(() => {
      const { x, y, width: w, height: h } = document.getElementById("link").getBoundingClientRect();
      return { x: x + w / 2, y: y + h / 2 };
    });
    const point = await page.locator("#preview-frame").evaluate((el, { x, y }) => {
      const rect = el.getBoundingClientRect();
      const scale = rect.width / el.offsetWidth;
      return { x: rect.x + x * scale, y: rect.y + y * scale };
    }, link);
    await page.mouse.click(point.x, point.y);
    await expect(page.frameLocator("#preview-frame").locator("h1")).toHaveText("Two");
    await expect(page.locator("#notice-viewport-tag")).toBeHidden();
    await expect.poll(width).toBe(390);
    await expect(page.locator("#page-layer")).toHaveCSS("transform", "none");
    await page.close();
  });

  test("supports custom sizes, fit to height, and the viewport tag notice", async () => {
    const live = await openLive("/no-viewport-tag");
    await enterPreview(live);
    const { page, tabId } = live;
    const notice = page.locator("#notice-viewport-tag");
    await expect(notice).toBeVisible();

    const frameBottom = () =>
      page.evaluate(() => document.getElementById("bezel").getBoundingClientRect().bottom);
    expect(await frameBottom()).toBeGreaterThan(768);
    await page.click("#btn-fit");
    await expect(page.locator("#btn-fit")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(frameBottom).toBeLessThanOrEqual(768);

    await page.fill("#vp-width", "412");
    await page.locator("#vp-width").press("Enter");
    await expect(page.locator("#vp-select")).toHaveValue("custom");
    await expect(page.locator("#screen")).toHaveCSS("width", "412px");
    await page.click("#btn-rotate");
    await expect(page.locator("#screen")).toHaveCSS("width", "844px");
    await expect
      .poll(() => session(`vp:${tabId}`))
      .toMatchObject({ presetId: "custom", width: 844, height: 412, fit: true });

    await page.reload();
    await expect(page.locator("#screen")).toHaveCSS("width", "844px");
    await expect(page.locator("#btn-fit")).toHaveAttribute("aria-pressed", "true");

    await page.selectOption("#vp-select", "desktop-std");
    await expect(notice).toBeHidden();
    await page.close();
  });
});
