// The overlays must not draw the boxes of the page over a sticky header or another fixed layer.
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const HEADER = 60;
// Every element is between 100px and 160px from the top, so a scroll of 70px covers the upper half
const SCROLL = 70;
const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="90" height="60" fill="#caf"/></svg>')}`;
const BARS = {
  solid: "background:#fff",
  translucent: "background:rgba(255,255,255,.94)",
  blurred: "background:rgba(255,255,255,.7);backdrop-filter:blur(8px)",
};

const renderPage = (bar, position = "sticky;top:0") => `<!DOCTYPE html><html lang="en"><head>
  <title>Sticky</title><style>
    body { margin:0; height:3000px } .at { position:absolute; top:100px; height:60px; margin:0 }
    #bar { position:${position}; z-index:9; height:${HEADER}px; width:100%; ${bar} }
  </style></head><body><div id="bar"></div>
  <a class="at" id="link" href="/a" style="left:40px;width:40px">Link</a>
  <h1 class="at" style="left:140px;width:120px">Title</h1>
  <form class="at" style="left:300px"><input name="n" style="height:54px;width:100px"></form>
  <main class="at" style="left:440px;width:120px"></main>
  <div class="at" style="left:600px"><img src="${IMAGE}" alt="Photo" width="90" height="60"></div>
  <p class="at" id="text" style="left:740px;width:120px;padding-top:20px;height:40px">Text</p>
  <div class="at" style="left:900px;width:100px;overflow:auto"><div style="width:400px">Wide</div></div>
  <a class="at" href="/b" style="left:40px;top:400px;width:40px">Next</a></body></html>`;

test.describe("Overlays and sticky headers", () => {
  let server, origin, ext;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((req, res) => {
      const name = req.url.slice(1);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      if (name === "bottom") res.end(renderPage(BARS.solid, "fixed;bottom:0"));
      else if (name === "glass") res.end(renderPage("background:rgba(255,255,255,.3)"));
      else res.end(renderPage(BARS[name] ?? BARS.solid));
    }));
    ext = await launchExtension();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  async function openPage(pathname, scroll = SCROLL) {
    const { page, tabId } = await ext.openLive(`${origin}/${pathname}`);
    await page.bringToFront();
    await page.evaluate((y) => window.scrollTo(0, y), scroll);
    const enable = (file, prefix) =>
      ext.serviceWorker.evaluate(
        async ({ id, files, type }) => {
          await chrome.scripting.executeScript({ target: { tabId: id }, files });
          await chrome.tabs.sendMessage(id, { type, enabled: true });
        },
        {
          id: tabId,
          files: ["content/overlay-shared.js", `content/${file}.js`],
          type: `${prefix}_SET_ENABLED`,
        }
      );
    return { page, enable };
  }

  const readBar = async (page, y = 0, height = HEADER) => {
    const clip = { x: 0, y, width: 1100, height };
    return (await page.screenshot({ clip })).toString("base64");
  };

  // The host keeps its own display style, so this hides the layer in it
  const hideOverlay = (page) =>
    page.evaluate(() => {
      const { shadowRoot } = document.querySelector("[data-pagebench]");
      shadowRoot.querySelector(".layer").style.display = "none";
    });

  for (const [file, prefix, box, hover] of [
    ["link-inspector", "LINKS", ".outline"],
    ["heading-focus", "HF", ".h-box"],
    ["touch-targets", "TT", ".t-box"],
    ["form-inspector", "FORM", ".outline"],
    ["aria-landmarks", "ARIA", ".box"],
    ["overflow-finder", "OV", ".box"],
    ["image-inspector", "IMG", ".outline", [640, 80]],
    ["html-inspector", "HTML", ".outline", [640, 80]],
    ["box-model", "BOX", ".b-content", [640, 80]],
    ["contrast-checker", "CC", ".outline", [760, 75]],
    ["measure-tool", "MEASURE", ".box-hover", [640, 80]],
  ]) {
    test(`${file}: boxes and labels go behind the header`, async () => {
      for (const bar of Object.keys(BARS)) {
        const { page, enable } = await openPage(bar);
        // The soft shadow of a number below the header may reach a few pixels into it
        const height = prefix === "HF" ? HEADER - 8 : HEADER;
        const before = await readBar(page, 0, height);
        await enable(file, prefix);
        if (hover) {
          await page.mouse.move(hover[0] - 5, hover[1]);
          await page.mouse.move(...hover);
        }
        const first = page.locator(`[data-pagebench] ${box}`).first();
        await expect(first).toBeVisible();
        // The box keeps its real size, and only the part behind the header is cut off
        expect((await first.boundingBox()).y).toBeLessThan(HEADER);
        expect((await readBar(page, 0, height)) === before, bar).toBe(true);
        await page.close();
      }
    });
  }

  test("a box stays complete behind a header that the user can see through", async () => {
    const { page, enable } = await openPage("glass");
    await enable("link-inspector", "LINKS");
    const box = page.locator("[data-pagebench] .outline").first();
    await expect(box).toBeVisible();
    expect(await box.evaluate((el) => el.style.clipPath)).toBe("");
    await page.close();
  });

  test("labels stay below the header while their element is visible", async () => {
    const { page, enable } = await openPage("solid");
    await enable("aria-landmarks", "ARIA");
    const label = page.locator("[data-pagebench] .badge").first();
    await expect(label).toBeVisible();
    expect((await label.boundingBox()).y).toBeGreaterThanOrEqual(HEADER);
    await page.close();
  });

  test("boxes and labels go behind a bar at the bottom", async () => {
    const { page, enable } = await openPage("bottom", 0);
    const { height } = page.viewportSize();
    await page.evaluate((y) => {
      for (const el of document.querySelectorAll(".at")) el.style.top = `${y}px`;
    }, height - 90);
    const before = await readBar(page, height - HEADER);
    await enable("touch-targets", "TT");
    await expect(page.locator("[data-pagebench] .t-box").first()).toBeVisible();
    // Without the HUD, which is above the bar on purpose
    await page.evaluate(() => {
      document.querySelector("[data-pagebench]").shadowRoot.querySelector(".hud").remove();
    });
    expect((await readBar(page, height - HEADER)) === before).toBe(true);
    await page.close();
  });

  test("focus order: numbers and lines disappear behind the header and come back", async () => {
    const { page, enable } = await openPage("solid", 0);
    const numbers = page.locator('[data-pagebench="heading-focus"] .f-badge');
    await enable("heading-focus", "HF");
    const before = await numbers.allTextContents();
    expect(before).toContain("1");

    // All stops in the first row are now completely behind the header
    await page.evaluate(() => window.scrollTo(0, 100));
    await expect(numbers).toHaveText([before.at(-1)]);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done())));
    const covered = await readBar(page);
    await hideOverlay(page);
    expect((await readBar(page)) === covered).toBe(true);
    await page.evaluate(() => {
      const { shadowRoot } = document.querySelector("[data-pagebench]");
      shadowRoot.querySelector(".layer").style.display = "";
      window.scrollTo(0, 0);
    });
    await expect(numbers).toHaveText(before);
    await page.close();
  });

  test.describe("lines of the measurement tool", () => {
    const LINES = '[data-pagebench="measure-tool"] .layer svg g';
    const LABELS = "[data-pagebench] .pill-dist";
    async function measure(pathname, pin, scroll, hover) {
      const { page, enable } = await openPage(pathname, 0);
      await enable("measure-tool", "MEASURE");
      await page.mouse.click(...pin);
      await expect(page.locator("[data-pagebench] .pill-pin")).toBeVisible();
      await page.evaluate((y) => window.scrollTo(0, y), scroll);
      await page.mouse.move(hover[0] - 2, hover[1]);
      await page.mouse.move(...hover);
      await expect(page.locator("[data-pagebench] .box-hover")).toBeVisible();
      return page;
    }

    test("go behind the header together with the pinned element", async () => {
      for (const bar of Object.keys(BARS)) {
        // The pinned text ends in the middle of the header, the link starts at 270px
        const page = await measure(bar, [760, 130], 130, [60, 300]);
        const label = page.locator(LABELS, { hasText: "240px" });
        await expect(label).toBeVisible();
        // In the middle of the visible part of the line, from 60px to 270px
        const { y, height } = await label.boundingBox();
        expect(Math.abs(y + height / 2 - 165)).toBeLessThanOrEqual(1);
        const withLines = await readBar(page);
        const below = await readBar(page, HEADER, 200);
        await hideOverlay(page);
        expect((await readBar(page)) === withLines, bar).toBe(true);
        expect((await readBar(page, HEADER, 200)) === below, bar).toBe(false);
        await page.close();
      }
    });

    test("stay visible if they start at an element in the header", async () => {
      const page = await measure("solid", [600, 30], 0, [60, 430]);
      await expect(page.locator(LABELS).first()).toBeVisible();
      const withLines = await readBar(page, HEADER / 2 + 2, HEADER / 2 - 2);
      await hideOverlay(page);
      expect((await readBar(page, HEADER / 2 + 2, HEADER / 2 - 2)) === withLines).toBe(false);
      await page.close();
    });

    test("the label of the pinned element stays below the header and leaves with it", async () => {
      const page = await measure("solid", [760, 130], 70, [60, 360]);
      const label = page.locator("[data-pagebench] .pill-pin");
      expect((await label.boundingBox()).y).toBeGreaterThanOrEqual(HEADER);
      await page.evaluate(() => window.scrollTo(0, 250));
      await expect(label).toHaveCount(0);
      await page.close();
    });

    test("disappear between the header and an element behind it", async () => {
      const page = await measure("solid", [760, 130], 105, [200, 30]);
      await expect(page.locator(LINES)).toHaveCount(0);
      // They come back with the element
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(page.locator(LINES).first()).toBeAttached();
      await page.close();
    });
  });
});
