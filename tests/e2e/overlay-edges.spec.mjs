// Boxes and lines of the overlays must be visible on every background, also on their own color.
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const IMAGE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"/>')}`;
const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Edges</title><style>
    body { margin: 0; height: 600px } body > * { position: absolute; margin: 0; width: 120px; height: 50px }
    input { border: 0; background: none }
  </style></head><body>
  <a id="a" href="#a" aria-label="A" style="left:40px;top:60px;width:80px;height:40px"></a>
  <a id="b" href="#b" aria-label="B" style="left:360px;top:60px;width:80px;height:40px"></a>
  <h1 style="left:40px;top:160px">Title</h1>
  <form style="left:240px;top:160px"><input aria-label="Name" name="n" style="width:110px;height:36px"></form>
  <main style="left:440px;top:160px"></main>
  <div style="left:40px;top:260px;z-index:5"></div>
  <img src="${IMAGE}" alt="Photo" style="left:240px;top:260px;width:90px;height:60px">
  <p style="left:440px;top:260px">Text</p>
  <button aria-label="Small" style="left:40px;top:360px;width:18px;height:18px;border:0;background:none"></button>
  </body></html>`;

// The colors of the lines, medium colors, where the edge has the lowest contrast, black, and white
const LINE_COLORS = ["#e11d48", "#2f81f7", "#0f766e", "#d97706"];
const BACKGROUNDS = [...LINE_COLORS, "#6699cc", "#a5a5a5", "#808080", "#ffffff", "#000000"];

test.describe("Overlay edges", () => {
  let server, origin, ext;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(PAGE);
    }));
    ext = await launchExtension();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  async function openOverlay(file, prefix, options) {
    const live = await ext.openLive(`${origin}/`);
    await live.page.bringToFront();
    const send = (message) =>
      ext.serviceWorker.evaluate(({ id, m }) => chrome.tabs.sendMessage(id, m), {
        id: live.tabId,
        m: message,
      });
    await ext.serviceWorker.evaluate(
      ({ id, files }) => chrome.scripting.executeScript({ target: { tabId: id }, files }),
      { id: live.tabId, files: ["content/overlay-shared.js", `content/${file}.js`] }
    );
    if (options) await send({ type: `${prefix}_SET_OPTIONS`, ...options });
    await send({ type: `${prefix}_SET_ENABLED`, enabled: true });
    return live.page;
  }

  const setBackground = (page, color) =>
    page.evaluate((value) => {
      document.body.style.background = value;
    }, color);

  // Highest contrast between the background and the pixels of a strip. The last pixel of the
  // strip must be the background.
  async function readContrast(page, x, y, height, width = 1) {
    const clip = { x: Math.round(x), y: Math.round(y), width, height };
    const image = (await page.screenshot({ clip })).toString("base64");
    return page.evaluate(async (data) => {
      const bitmap = await createImageBitmap(
        await (await fetch(`data:image/png;base64,${data}`)).blob()
      );
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
      context.drawImage(bitmap, 0, 0);
      const { data: rgba } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const luminances = [];
      for (let i = 0; i < rgba.length; i += 4) {
        const [r, g, b] = [...rgba.slice(i, i + 3)].map((value) => {
          const c = value / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        luminances.push(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
      }
      const background = luminances.at(-1);
      return Math.max(...luminances.map((l) => Math.max(l, background) / Math.min(l, background)));
    }, image);
  }

  test("distance and focus order lines have a contrast of 3:1 on every background", async () => {
    const measure = await openOverlay("measure-tool", "MEASURE");
    await measure.mouse.click(60, 80);
    await measure.mouse.move(400, 80);
    await expect(measure.locator('[data-pagebench="measure-tool"] .pill-dist')).toHaveText("240px");
    for (const color of BACKGROUNDS) {
      await setBackground(measure, color);
      // Between the boxes, and not below the label in the middle
      expect(await readContrast(measure, 170, 70, 20), `distance on ${color}`).toBeGreaterThan(3);
    }
    await measure.close();

    const focus = await openOverlay("heading-focus", "HF", { showHeadings: false });
    await expect(focus.locator('[data-pagebench="heading-focus"] .f-badge')).toHaveCount(4);
    for (const color of BACKGROUNDS) {
      await setBackground(focus, color);
      expect(await readContrast(focus, 170, 50, 20), `focus on ${color}`).toBeGreaterThan(3);
    }
    await focus.close();
  });

  for (const [file, prefix, selector, color, hover] of [
    ["link-inspector", "LINKS", ".outline", "#0969da"],
    ["heading-focus", "HF", ".h-box", "#cf222e"],
    ["form-inspector", "FORM", ".outline", "#d97706"],
    ["aria-landmarks", "ARIA", ".box", "#1a7f37"],
    ["touch-targets", "TT", ".t-box", "#d97706"],
    ["zindex-inspector", "ZI", ".box", "#8b5cf6"],
    ["measure-tool", "MEASURE", ".box-hover", "#e11d48", [60, 80]],
    ["html-inspector", "HTML", ".outline", "#22d3ee", [60, 80]],
    ["box-model", "BOX", ".b-content", "#6fa8dc", [60, 80]],
    ["image-inspector", "IMG", ".outline", "#8250df", [280, 290]],
    ["contrast-checker", "CC", ".outline", "#1a7f37", [550, 300]],
  ]) {
    test(`${file}: a box is visible on its own color`, async () => {
      const page = await openOverlay(file, prefix);
      await setBackground(page, color);
      if (hover) {
        await page.mouse.move(hover[0] - 5, hover[1]);
        await page.mouse.move(...hover);
      }
      const box = page.locator(`[data-pagebench] ${selector}`).first();
      await expect(box).toBeVisible();
      const { x, y, width, height } = await box.boundingBox();
      // Wide enough for a dash and a gap. Ends 2px below the box, because the label of the Measure
      // tool follows there.
      const contrast = await readContrast(page, x + width * 0.3, y + height - 6, 8, 12);
      expect(contrast).toBeGreaterThan(3);
      await page.close();
    });
  }

  test("focus order: an arrowhead is next to the number, not below it", async () => {
    const page = await openOverlay("heading-focus", "HF", { showHeadings: false });
    const overlay = page.locator('[data-pagebench="heading-focus"]');
    const next = await overlay.locator(".f-badge").nth(1).boundingBox();
    const paths = overlay.locator(".f-svg g").first().locator("path");
    // Dark edge, white edge, line, and arrowhead
    await expect(paths).toHaveCount(4);
    const head = await paths.last().boundingBox();
    expect(head.width).toBeGreaterThan(6);
    expect(head.x + head.width).toBeLessThanOrEqual(next.x);
    expect(next.x - (head.x + head.width)).toBeLessThan(6);
    await page.close();
  });
});
