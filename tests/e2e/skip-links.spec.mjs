// Numbers and hints of the focus order for links and controls that are outside the page.
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const HIDDEN = {
  "top: -100vh": ["top:-100vh;left:16px", "top:16px"],
  "left: -9999px": ["top:16px;left:-9999px", "left:16px"],
  "transform: translateY()": ["top:0;left:16px;transform:translateY(-110%)", "transform:none"],
  "1px for screen readers": [
    "width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap",
    "width:auto;height:auto;clip-path:none",
  ],
  "opacity: 0": ["top:16px;left:16px;opacity:0", "opacity:1"],
};
const METHODS = Object.keys(HIDDEN);

const skipPage = ([hidden, shown]) => `<style>
    .skip { position:absolute; ${hidden} } .skip:focus { ${shown} }
  </style><a class="skip" href="#main">Skip to content</a>`;
const HOME = '<a href="/home" style="position:absolute;left:300px;top:60px">Home</a>';
const ABOVE = "position:absolute;top:-100vh;left:16px";

const PAGES = {
  ...Object.fromEntries(METHODS.map((name, i) => [`/method-${i}`, skipPage(HIDDEN[name]) + HOME])),
  "/several": `<a href="#main" style="${ABOVE}">Content</a><a href="#nav" style="${ABOVE}">Menu</a>
    <a href="#foot" style="${ABOVE}">Footer</a>${HOME}`,
  // The logo is so near that the hint has no space on the right, and a little lower than the number 1
  "/near-logo": `<a href="#main" style="${ABOVE}">Content</a>
    <a href="/" style="position:absolute;left:99.5px;top:17.5px">Logo</a>`,
  "/class": `<style>.visually-hidden:not(:focus) { position:absolute; width:1px; height:1px;
    overflow:hidden; clip:rect(0,0,0,0) }</style>
    <a class="visually-hidden" href="#main" style="position:absolute">Skip to content</a>${HOME}`,
  "/menus": `${HOME}
    <div style="position:fixed;top:100px;right:-300px;width:250px"><a href="#late">Same page</a></div>
    <nav style="position:absolute;left:-400px;top:200px"><a href="/menu">Menu</a></nav>`,
  "/menu-first": `<nav style="position:absolute;left:-400px;top:200px"><a href="#a">A</a></nav>${HOME}`,
  "/reachable": `<div id="box" style="height:80px;overflow:auto"><a href="/first">First</a>
    <div style="height:900px"></div><a href="/last">Last</a></div>
    <a href="/below" style="position:absolute;top:1900px;left:20px">Below</a>`,
  "/rtl": `<div style="width:3000px;height:10px"></div>
    <a href="/scrolled" style="position:absolute;left:-900px;top:60px">Scrolled</a>
    <a href="/out" style="position:absolute;right:-400px;top:120px">Out</a>`,
};

test.describe("Focus stops outside the page", () => {
  let server, origin, ext;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      const dir = req.url === "/rtl" ? "rtl" : "ltr";
      res.end(`<!DOCTYPE html><html lang="en" dir="${dir}"><head><title>Stops</title></head>
        <body style="margin:0;height:2000px">${PAGES[req.url] ?? ""}<main id="main"></main></body></html>`);
    }));
    ext = await launchExtension();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  async function openFocusOrder(pathname) {
    const { page, tabId } = await ext.openLive(`${origin}${pathname}`);
    await page.bringToFront();
    const status = await ext.serviceWorker.evaluate(async (id) => {
      const files = ["content/overlay-shared.js", "content/heading-focus.js"];
      await chrome.scripting.executeScript({ target: { tabId: id }, files });
      return chrome.tabs.sendMessage(id, { type: "HF_SET_ENABLED", enabled: true });
    }, tabId);
    const overlay = page.locator('[data-pagebench="heading-focus"]');
    const number = (text) => overlay.locator(".f-badge").getByText(text, { exact: true });
    return { page, status, overlay, number, hints: overlay.locator(".f-hint") };
  }

  const borderStyle = (locator) => locator.evaluate((el) => getComputedStyle(el).borderTopStyle);
  const overlaps = (a, b) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  for (const [i, name] of METHODS.entries()) {
    test(`skip link with ${name}: has a number and a hint until it gets the focus`, async () => {
      const { page, status, overlay, number, hints } = await openFocusOrder(`/method-${i}`);
      expect(status.focusStops.map((f) => [f.order, f.label, f.warning])).toEqual([
        [1, "Skip to content", ""],
        [2, "Home", ""],
      ]);
      await expect(number("1")).toBeInViewport({ ratio: 0.5 });
      expect(await borderStyle(number("1"))).toBe("dashed");
      expect(await borderStyle(number("2"))).toBe("solid");
      await expect(hints).toHaveText(["Hidden until focus"]);
      await expect(hints).toBeInViewport({ ratio: 1 });
      // The hint is not a warning, and the arrow from 1 to 2 is there
      await expect(overlay.locator(".f-warn, .is-warn")).toHaveCount(0);
      await expect(overlay.locator(".f-svg g")).toHaveCount(1);

      await page.keyboard.press("Tab");
      await expect(page.locator(".skip")).toBeFocused();
      await expect(hints).toHaveCount(0);
      await expect.poll(() => borderStyle(number("1"))).toBe("solid");

      await page.keyboard.press("Tab");
      await expect(hints).toHaveCount(1);
      await expect.poll(() => borderStyle(number("1"))).toBe("dashed");
      await page.close();
    });
  }

  test("the number of a skip link scrolls away with the page", async () => {
    const { page, number, hints } = await openFocusOrder("/method-0");
    const before = await number("1").boundingBox();
    await page.evaluate(() => window.scrollTo(0, 10));
    await expect.poll(async () => (await number("1").boundingBox()).y).toBe(before.y - 10);
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(number("1")).toHaveCount(0);
    await expect(hints).toHaveCount(0);
    await page.close();
  });

  for (const { pathname, hintCount, total } of [
    { pathname: "/several", hintCount: 3, total: 7 },
    { pathname: "/near-logo", hintCount: 1, total: 3 },
  ]) {
    test(`${pathname}: numbers and hints do not cover each other`, async () => {
      const { page, overlay, hints } = await openFocusOrder(pathname);
      await expect(hints).toHaveCount(hintCount);
      const boxes = [];
      for (const box of await overlay.locator(".f-badge, .f-hint").all()) {
        boxes.push(await box.boundingBox());
      }
      expect(boxes).toHaveLength(total);
      for (const [i, a] of boxes.entries()) {
        for (const b of boxes.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
      }
      await page.close();
    });
  }

  test("a skip link keeps its class while it is visible", async () => {
    const { page, hints } = await openFocusOrder("/class");
    await expect(hints).toHaveCount(1);
    await page.keyboard.press("Tab");
    await expect(hints).toHaveCount(0);
    await page.close();
  });

  test("controls in closed menus have a dashed number at the edge, but no hint", async () => {
    const { page, number, hints } = await openFocusOrder("/menus");
    const width = await page.evaluate(() => document.documentElement.clientWidth);
    const right = await number("2").boundingBox();
    expect(right.x + right.width).toBeLessThanOrEqual(width);
    expect(right.x).toBeGreaterThan(width - 60);
    const left = await number("3").boundingBox();
    expect(left.x).toBeGreaterThanOrEqual(0);
    expect(left.x).toBeLessThan(20);
    for (const text of ["2", "3"]) expect(await borderStyle(number(text))).toBe("dashed");
    await expect(hints).toHaveCount(0);
    // A fixed menu does not move with the page
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(number("3")).toHaveCount(0);
    expect((await number("2").boundingBox()).y).toBe(right.y);
    await page.close();

    const first = await openFocusOrder("/menu-first");
    await expect(first.number("1")).toBeInViewport();
    await expect(first.hints).toHaveCount(0);
    await first.page.close();
  });

  test("stops that a scroll can reach have no number at the edge", async () => {
    const { page, status, number } = await openFocusOrder("/reachable");
    expect(status.focusStops.map((f) => f.label)).toEqual(["First", "Last", "Below"]);
    await expect(number("1")).toHaveCount(1);
    await expect(number("3")).toHaveCount(0);
    // "First" is now above the start of the page, but only inside its container
    await page.evaluate(() => document.getElementById("box").scrollTo(0, 900));
    await expect(number("1")).toHaveCount(0);
    await page.close();

    const rtl = await openFocusOrder("/rtl");
    await expect(rtl.number("2")).toBeInViewport();
    await expect(rtl.number("1")).toHaveCount(0);
    await rtl.page.close();
  });
});
