// Pages that earlier versions of the overlays and audits reported wrongly.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { EXTENSION_PATH, launchExtension, startServer } from "./helpers.mjs";

const ICON_PNG = fs.readFileSync(path.join(EXTENSION_PATH, "icons/icon-128.png"));

const PAGES = {
  "/contrast": `
    <h1 style="background:linear-gradient(90deg,#103,#407);-webkit-background-clip:text;color:transparent">Gradient</h1>
    <h2 style="color:#fff;-webkit-text-fill-color:#000">Fill color</h2>
    <my-btn><span>Slotted element</span></my-btn><my-btn>Slotted text</my-btn>
    <p style="color:#ccc">Real failure</p>
    <script>
      customElements.define("my-btn", class extends HTMLElement {
        constructor() {
          super();
          this.attachShadow({ mode: "open" }).innerHTML =
            '<span style="background:#003;color:#fff"><slot></slot></span>';
        }
      });
    </script>`,
  "/overflow-hidden": `<style>body{overflow-x:hidden}</style><div style="width:3000px;height:9px">w</div>`,
  "/overflow": `<div style="width:3000px;height:9px">w</div>`,
  "/touch": `
    <a href="#main" style="position:absolute;width:1px;height:1px;overflow:hidden">Skip to content</a>
    <a href="/" style="display:block;width:100px;height:50px">Logo</a>
    <button style="width:10px;height:10px;padding:0">x</button><button style="width:10px;height:10px;padding:0">y</button>`,
  "/images": `
    <a href="#" style="display:block;width:300px;height:140px;background:url(/bg.png) no-repeat">Icon</a>
    <img src="/pad.png" alt="Padded" width="128" height="128" style="padding:0 40px">
    <img src="/wide.png" alt="Wide" width="256" height="64">`,
  "/focus": `<div contenteditable="true">Edit me</div><input type="submit" value="Send"><a href="/">Home</a>`,
  "/placeholders": `
    <img id="inline" src="/icon.png?1" alt="" style="width:200px;height:90px">
    <img id="padded" src="/icon.png?2" alt="" style="padding:10px;border:5px solid">`,
  "/audits": `
    <h1><a href="/"><img src="/icon.png" alt="Acme home"></a></h1>
    <div aria-hidden="true" inert><a href="/x">Menu</a></div>
    ${Array.from({ length: 60 }, (_, i) => `<i id="d${i}"></i><i id="d${i}"></i>`).join("")}`,
};

function handleRequest(req, res) {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  if (pathname.endsWith(".png")) {
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": ICON_PNG.length });
    res.end(ICON_PNG);
    return;
  }
  const body = PAGES[pathname];
  res.writeHead(body ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    `<!DOCTYPE html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`
  );
}

test.describe("Accuracy of overlays and audits", () => {
  let server;
  let origin;
  let ext;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer(handleRequest));
    ext = await launchExtension();
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  const inject = (tabId, files) =>
    ext.serviceWorker.evaluate(
      ({ id, list }) => chrome.scripting.executeScript({ target: { tabId: id }, files: list }),
      { id: tabId, list: files }
    );
  const send = (tabId, message) =>
    ext.serviceWorker.evaluate(({ id, m }) => chrome.tabs.sendMessage(id, m), {
      id: tabId,
      m: message,
    });

  async function overlayStatus(pathname, file, prefix) {
    const live = await ext.openLive(`${origin}${pathname}`);
    await inject(live.tabId, ["content/overlay-shared.js", `content/${file}.js`]);
    await send(live.tabId, { type: `${prefix}_SET_ENABLED`, enabled: true });
    const status = await send(live.tabId, { type: `${prefix}_GET_STATUS` });
    await live.page.close();
    return status;
  }

  test("contrast: gradient text, text fill, and slotted content", async () => {
    const { stats, issues } = await overlayStatus("/contrast", "contrast-checker", "CC");
    expect(issues.filter((i) => !i.passAA).map((i) => i.text)).toEqual(["Real failure"]);
    expect(stats.failing).toBe(1);
  });

  test("overflow: a clipped page does not count as scrollable", async () => {
    const hidden = await overlayStatus("/overflow-hidden", "overflow-finder", "OV");
    expect(hidden.pageOverflowPx).toBe(0);
    const visible = await overlayStatus("/overflow", "overflow-finder", "OV");
    expect(visible.pageOverflowPx).toBeGreaterThan(1000);
  });

  test("touch targets: a hidden skip link is not a target", async () => {
    const { items } = await overlayStatus("/touch", "touch-targets", "TT");
    expect(items.some((i) => i.label.includes("Skip"))).toBe(false);
    expect(items.some((i) => i.label.startsWith("button"))).toBe(true);
  });

  test("images: background at its own size, padding, and real distortion", async () => {
    const { images } = await overlayStatus("/images", "image-inspector", "IMG");
    const issueOf = (name) => images.find((i) => i.filename === name).issue;
    expect(issueOf("bg.png")).toBe("");
    expect(issueOf("pad.png")).toBe("");
    expect(issueOf("wide.png")).toBe("Distorted");
  });

  test("focus order: contenteditable and names of submit buttons", async () => {
    const { focusStops } = await overlayStatus("/focus", "heading-focus", "HF");
    expect(focusStops.map((f) => f.label)).toEqual(["Edit me", "Send", "Home"]);
  });

  test("image placeholders keep the size, also together with CSS off", async () => {
    const live = await ext.openLive(`${origin}/placeholders`);
    await inject(live.tabId, [
      "content/overlay-shared.js",
      "content/css-disabler.js",
      "content/image-placeholders.js",
    ]);
    const css = (disabled) => send(live.tabId, { type: "CSS_SET_DISABLED", disabled });
    const img = (disabled) => send(live.tabId, { type: "IMG_PH_SET_DISABLED", disabled });
    const width = (id) => live.page.evaluate((i) => document.getElementById(i).offsetWidth, id);

    await img(true);
    expect(await width("padded")).toBe(158);
    await img(false);
    await expect.poll(() => width("padded")).toBe(158);

    await css(true);
    await img(true);
    await css(false);
    await img(false);
    await expect.poll(() => width("inline")).toBe(200);
    expect(await live.page.getAttribute("#inline", "style")).toMatch(/width:\s*200px/);
    await live.page.close();
  });

  test("audits: image headings, inert menus, and the number of duplicate IDs", async () => {
    const live = await ext.openLive(`${origin}/audits`);
    const popup = await ext.openPopup(live.tabId);
    await popup.click("#dash-tab-audits");
    await popup.click('#dash-panel-audits [data-open-view="a11y"]');
    const view = popup.locator("#view-a11y");
    await expect(view).toContainText("60");
    await expect(view).not.toContainText("hierarchy/empty issue");
    await expect(view).not.toContainText("inside aria-hidden region");
    await popup.click("#view-a11y .btn-back");
    await popup.click('#dash-panel-audits [data-open-view="vitals"]');
    await expect(popup.locator("#view-vitals")).toContainText(/Duplicate IDs\s*60/);
    await popup.close();
    await live.page.close();
  });

  test("Quick Reset does not clear a site that is not on display", async () => {
    const live = await ext.openLive(`${origin}/focus`);
    const popup = await ext.openPopup(live.tabId);
    await popup.click("#dash-tab-audits");
    await popup.click('#dash-panel-audits [data-open-view="reset"]');
    await expect(popup.locator("#view-reset")).toContainText(origin);

    // The same server under another host name is another origin
    await live.page.goto(`${origin.replace("127.0.0.1", "localhost")}/focus`);
    await live.page.evaluate(() => localStorage.setItem("login", "1"));
    for (const box of await popup.locator('#view-reset input[type="checkbox"]').all()) {
      const isLocal = (await box.getAttribute("id"))?.includes("local");
      await box.setChecked(Boolean(isLocal));
    }
    await popup.click("#reset-clear-btn");
    await expect(popup.locator("#view-reset")).toContainText("different site");
    expect(await live.page.evaluate(() => localStorage.getItem("login"))).toBe("1");
    await popup.close();
    await live.page.close();
  });
});
