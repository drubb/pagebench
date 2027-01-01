// Defects that were found with a test of all tools on ten public websites.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { EXTENSION_PATH, launchExtension, startServer } from "./helpers.mjs";

const ICON_PNG = fs.readFileSync(path.join(EXTENSION_PATH, "icons/icon-128.png"));
const RED = "rgb(255, 0, 0)";
const BLACK = "rgb(0, 0, 0)";

const PAGES = {
  // Chrome gives a blocked stylesheet no sheet object if the page also preloads it
  "/styled": `
    <link rel="preload" as="style" href="/red.css">
    <link rel="stylesheet" href="/red.css"><link rel="stylesheet" href="/missing.css">
    <h1>Title</h1><p id="late">Late</p><b id="inline">Inline</b>`,
  "/preloaded": `
    <link rel="preload" as="style" href="/red.css" onload="this.rel='stylesheet'"><h1>Title</h1>`,
  "/images": `<h1>Images</h1><img id="known" src="/icon.png" alt="Known"><div id="box"></div>`,
  "/storage": `
    <h1>Storage</h1><iframe id="blank"></iframe><iframe srcdoc="<p>Inner</p>"></iframe>
    <script>localStorage.setItem("theme", "dark")</script>`,
  "/shift": "<p>Text of the page</p>".repeat(30),
  "/names": `
    <main style="display:contents"><h1 style="display:contents">Title</h1>
    <h2><a href="/a" title="Magazine"><svg aria-hidden="true" width="9" height="9"></svg></a></h2>
    <h2 id="nameless"><span title="Ignored"><svg aria-hidden="true" width="9" height="9"></svg></span></h2>
    <p style="position:relative;height:40px"><a href="/tile">Tile</a>
    <a href="/tile" aria-hidden="true" tabindex="-1" style="position:absolute;inset:0"></a>
    <a href="/real" style="display:block;width:20px;height:20px"></a></p></main>`,
  "/not-bootstrap": `
    <script src="/dotcom-bootstrap.js"></script>
    <script src="/scripts/consent-bootstrap.0OXmgAkj.js"></script>
    <div><div><div><div><i id="deep">React part</i></div></div></div></div>
    <script>document.getElementById("deep").__reactFiber$x1 = {}</script>`,
  "/bootstrap": `<link rel="stylesheet" href="/vendor/bootstrap-5.3.3/css/bootstrap.min.css?v=1">`,
  "/bootstrap-custom": `<script src="/js/bootstrap.5.3.custom-min.js"></script>`,
  "/bootstrap-long": `
    <script src="/bootstrap${".0".repeat(200)}.txt"></script>
    <script src="/bootstrap${".123456".repeat(200)}.txt"></script>
    <div id="react"></div><script>document.getElementById("react").__reactFiber$x1 = {}</script>`,
  "/placeholder": `
    <main><h1>Search</h1><form><input name="q" placeholder="Search">
    <label></label><label><input name="empty" placeholder="Under an empty label"></label>
    <input name="none"><input type="checkbox" name="box" placeholder="Not a name"></form></main>`,
  "/placeholder-only": `<main><h1>Search</h1><input type="search" placeholder="Search"></main>`,
  "/small-targets": `<h1>Small</h1>${'<button style="width:10px;height:10px;margin:1px;padding:0"></button>'.repeat(130)}`,
  "/wide-boxes": `<h1>Wide</h1>${'<div style="width:3000px;height:4px;margin:2px"></div>'.repeat(90)}`,
  "/icons": `<h1>Icons</h1>${'<svg aria-hidden="true" viewBox="0 0 9 9" width="9" height="9"><path d="M0 0h9v9z"/></svg>'.repeat(3)}`,
  "/one-field": `<h1>One</h1><form><label>Name <input name="nick" autocomplete="off"></label></form>`,
};

function handleRequest(req, res) {
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  const reply = (type, body, status = 200) => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  };
  if (pathname.endsWith(".png")) return reply("image/png", ICON_PNG);
  if (pathname === "/red.css") return reply("text/css", "h1 { color: red }");
  if (pathname === "/blue.css") return reply("text/css", "h1 { color: blue }");
  if (pathname === "/slow.css") {
    setTimeout(() => reply("text/css", "body { margin: 0 } p { height: 90px }"), 250);
    return;
  }
  const body = PAGES[pathname];
  if (!body) return reply("text/plain", "", 404);
  if (pathname !== "/shift") {
    return reply(
      "text/html",
      `<!DOCTYPE html><html lang="en"><title>T</title><body>${body}</body></html>`
    );
  }
  // The layout exists before the slow stylesheet arrives, but Chrome paints nothing until then
  res.writeHead(200, { "Content-Type": "text/html" });
  res.write(
    `<!DOCTYPE html><html lang="en"><title>T</title><script>document.addEventListener("DOMContentLoaded", () => document.body.offsetHeight)</script><link rel="stylesheet" href="/slow.css"><body><h1>Shift</h1>${body}`
  );
  setTimeout(() => res.end("<p>End</p></body></html>"), 120);
}

test.describe("Defects from the test on public sites", () => {
  let server;
  let origin;
  let ext;
  let control;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer(handleRequest));
    ext = await launchExtension();
    control = await ext.context.newPage();
    await control.goto(`${ext.extensionUrl}/popup/popup.html`);
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  const send = (message) => control.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const setToggle = async (live, type, enabled) => {
    const reply = await send({ type, tabId: live.tabId, url: live.url, enabled });
    expect(reply.ok).toBe(true);
    return reply;
  };
  const colorOf = (page, selector) =>
    page.evaluate((s) => getComputedStyle(document.querySelector(s)).color, selector);
  const isSwitchedOff = (page) =>
    page.evaluate(() => document.querySelector('link[rel="stylesheet"]').disabled);

  async function openView(live, view) {
    const popup = await ext.openPopup(live.tabId);
    await popup.click("#dash-tab-audits");
    await popup.click(`#dash-panel-audits [data-open-view="${view}"]`);
    return popup;
  }

  async function runOverlay(pathname, file, prefix) {
    const live = await ext.openLive(`${origin}${pathname}`);
    const status = await ext.serviceWorker.evaluate(
      async ({ tabId, files, type }) => {
        await chrome.scripting.executeScript({ target: { tabId }, files });
        return chrome.tabs.sendMessage(tabId, { type, enabled: true });
      },
      {
        tabId: live.tabId,
        files: ["content/overlay-shared.js", `content/${file}.js`],
        type: `${prefix}_SET_ENABLED`,
      }
    );
    return { ...live, status, hud: live.page.locator(`[data-pagebench="${file}"]`) };
  }

  test("CSS toggle: styles come back after the page was loaded without CSS", async () => {
    const live = await ext.openLive(`${origin}/styled`);
    const { page } = live;
    expect(await colorOf(page, "h1")).toBe(RED);
    await setToggle(live, "NET_SET_CSS", false);
    expect(await colorOf(page, "h1")).toBe(BLACK);
    await page.reload();
    await expect.poll(() => isSwitchedOff(page)).toBe(true);
    expect(await colorOf(page, "h1")).toBe(BLACK);
    // The missing file must not ask for a reload, because that would not help
    expect((await setToggle(live, "NET_SET_CSS", true)).needsReload).toBe(false);
    expect(await colorOf(page, "h1")).toBe(RED);
    await page.close();
  });

  test("CSS toggle: asks for a reload if only a script can bring the sheet back", async () => {
    const live = await ext.openLive(`${origin}/preloaded`);
    const { page } = live;
    await expect.poll(() => colorOf(page, "h1")).toBe(RED);
    await setToggle(live, "NET_SET_CSS", false);
    await page.reload();
    await expect
      .poll(() =>
        ext.serviceWorker.evaluate(
          (id) =>
            chrome.tabs.sendMessage(id, { type: "CSS_GET_STATUS" }).then(
              (status) => status.disabled,
              () => false
            ),
          live.tabId
        )
      )
      .toBe(true);
    expect((await setToggle(live, "NET_SET_CSS", true)).needsReload).toBe(true);
    await page.close();
  });

  test("CSS toggle: styles that the page adds later stay off and come back", async () => {
    const live = await ext.openLive(`${origin}/styled`);
    const { page } = live;
    await setToggle(live, "NET_SET_CSS", false);
    const linkEvent = await page.evaluate(async () => {
      const style = document.createElement("style");
      style.id = "added";
      style.textContent = "#late { color: red }";
      const link = Object.assign(document.createElement("link"), {
        rel: "stylesheet",
        href: "/blue.css",
      });
      const settled = new Promise((resolve) => {
        link.onload = link.onerror = (e) => resolve(e.type);
      });
      document.body.append(style, link);
      document.body.insertAdjacentHTML(
        "beforeend",
        '<div id="box"><i id="new" style="color:red">New</i></div>'
      );
      document.getElementById("inline").style.color = "red";
      return settled;
    });
    // Scripts wait for this event before they show the next part of a page
    expect(linkEvent).toBe("error");
    expect(await colorOf(page, "#late")).toBe(BLACK);
    expect(await colorOf(page, "#new")).toBe(BLACK);
    // Scripts show and hide content this way
    expect(await colorOf(page, "#inline")).toBe(RED);
    await page.evaluate(() => {
      document.getElementById("added").textContent = "#late { color: red; margin: 0 }";
    });
    await expect.poll(() => colorOf(page, "#late")).toBe(BLACK);

    expect((await setToggle(live, "NET_SET_CSS", true)).needsReload).toBe(false);
    expect(await colorOf(page, "#late")).toBe(RED);
    expect(await colorOf(page, "#new")).toBe(RED);
    expect(await colorOf(page, "h1")).toBe("rgb(0, 0, 255)");
    expect(await page.locator("[data-pb-saved-style]").count()).toBe(0);
    await page.close();
  });

  test("Image toggle: images that the page adds or changes later become placeholders", async () => {
    const live = await ext.openLive(`${origin}/images`);
    const { page } = live;
    await setToggle(live, "NET_SET_IMG", false);
    await page.evaluate(() => {
      document.getElementById("box").innerHTML = `
        <img id="new" src="/new.png" alt="New" width="60" height="50">
        <picture><source srcset="/wide.png"><img id="pic" src="/small.png" alt="Pic"></picture>
        <p id="bg" style="width:90px;height:40px;background-image:url('/bg.png')">Text</p>
        <img id="lazy" data-src="/lazy.png" alt="Lazy">`;
      document.getElementById("known").src = "/changed.png";
    });
    const sources = () =>
      page.evaluate(() =>
        ["known", "new", "pic", "lazy"].map((id) =>
          (document.getElementById(id).getAttribute("src") ?? "none").slice(0, 14)
        )
      );
    const placeholder = "data:image/svg";
    await expect.poll(sources).toEqual([placeholder, placeholder, placeholder, "none"]);
    await page.evaluate(() => {
      const lazy = document.getElementById("lazy");
      lazy.src = lazy.dataset.src;
    });
    await expect.poll(sources).toEqual(Array(4).fill(placeholder));
    const background = () =>
      page.evaluate(() => document.getElementById("bg").style.backgroundImage);
    await expect.poll(background).toContain(placeholder);
    // The placeholders have the size of the pictures
    expect(await page.evaluate(() => document.getElementById("lazy").offsetWidth)).toBe(128);
    expect(decodeURIComponent(await page.getAttribute("#new", "src"))).toContain("60 × 50");

    await setToggle(live, "NET_SET_IMG", true);
    expect(await sources()).toEqual(["/changed.png", "/new.png", "/small.png", "/lazy.png"]);
    expect(await page.getAttribute("picture source", "srcset")).toBe("/wide.png");
    expect(await background()).toContain("/bg.png");
    expect(await page.locator("[data-pb-img-ph]").count()).toBe(0);
    // Nothing is replaced after the toggle is on again
    await page.evaluate(() => {
      document.getElementById("new").src = "/again.png";
    });
    await page.waitForTimeout(200);
    expect((await sources())[1]).toBe("/again.png");
    await page.close();
  });

  test("Image toggle: a page that writes its address again does not cause an endless loop", async () => {
    const live = await ext.openLive(`${origin}/images`);
    const { page } = live;
    await page.evaluate(() => {
      window.writes = 0;
      new MutationObserver(() => {
        const img = document.getElementById("known");
        if (img.getAttribute("src") === "/icon.png") return;
        window.writes++;
        img.src = "/icon.png";
      }).observe(document.body, { subtree: true, attributeFilter: ["src"] });
    });
    await setToggle(live, "NET_SET_IMG", false);
    let last = -1;
    await expect
      .poll(
        async () => {
          const before = last;
          last = await page.evaluate(() => window.writes);
          return last > 0 && last === before;
        },
        { intervals: [400], timeout: 15_000 }
      )
      .toBe(true);
    expect(last).toBeLessThan(60);
    await page.close();
  });

  test("Storage: frames without an own address do not list the entries again", async () => {
    const live = await ext.openLive(`${origin}/storage`);
    const popup = await openView(live, "storage");
    await expect(popup.locator("#storage-stat-local")).toHaveText("1");
    await expect(popup.locator("#view-storage")).toContainText("top frame");
    await popup.close();
    await live.page.close();
  });

  test("Viewport preview: layout shifts before the first paint do not count", async () => {
    const live = await ext.openLive(`${origin}/shift`);
    const reply = await send({
      type: "VP_SET_PRESET",
      tabId: live.tabId,
      url: live.url,
      presetId: "phone-std",
    });
    expect(reply.ok).toBe(true);
    const end = live.page.frameLocator("#preview-frame").getByText("End");
    const countEarlyShifts = async () => {
      await expect(end).toBeAttached();
      const frame = live.page.frames().find((f) => f.parentFrame() === live.page.mainFrame());
      await frame.waitForFunction(() => performance.getEntriesByName("first-contentful-paint")[0]);
      return frame.evaluate(
        () =>
          new Promise((resolve) => {
            new PerformanceObserver((list) => {
              const paint = performance.getEntriesByName("first-paint")[0].startTime;
              resolve(list.getEntries().filter((e) => e.startTime < paint).length);
            }).observe({ type: "layout-shift", buffered: true });
            setTimeout(() => resolve(0), 1000);
          })
      );
    };
    // Without such a shift, this test proves nothing. On a busy computer, the two parts of the page
    // can arrive together, so that there is none.
    let early = await countEarlyShifts();
    for (let attempt = 0; early === 0 && attempt < 4; attempt++) {
      await live.page
        .frameLocator("#preview-frame")
        .locator("body")
        .evaluate((el) => el.remove());
      await live.page.click("#btn-reload");
      early = await countEarlyShifts();
    }
    expect(early).toBeGreaterThan(0);
    const popup = await openView(live, "vitals");
    await expect(popup.locator("#view-vitals")).toContainText(/0\.000\s*CLS/);
    await popup.close();
    await live.page.close();
  });

  test("Accessibility: display: contents is visible, a link title names its heading", async () => {
    const live = await ext.openLive(`${origin}/names`);
    const popup = await openView(live, "a11y");
    const view = popup.locator("#view-a11y");
    await expect(view).toContainText("1 hierarchy/empty issue(s)");
    await expect(view).toContainText("h2#nameless");
    await expect(view).not.toContainText("no <main>");
    await expect(view).not.toContainText("missing <h1>");
    await popup.close();
    await live.page.close();
  });

  test("Links: a link that is hidden from screen readers needs no text", async () => {
    const { page, status, hud } = await runOverlay("/names", "link-inspector", "LINKS");
    expect(status.links.map((l) => [l.href.replace(origin, ""), l.issues])).toEqual([
      ["/a", ["title-only"]],
      ["/tile", []],
      ["/tile", []],
      ["/real", ["Missing text"]],
    ]);
    const box = await page.locator('a[aria-hidden="true"]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + 5);
    await expect(hud).toContainText("Hidden from screen readers");
    await expect(hud).not.toContainText("Missing!");
    await page.close();
  });

  test("Tech: other bootstrap scripts are not Bootstrap, React in a part of the page", async () => {
    const other = await ext.openLive(`${origin}/not-bootstrap`);
    let popup = await openView(other, "tech");
    await expect(popup.locator("#tech-list")).toContainText("React");
    await expect(popup.locator("#tech-list")).not.toContainText("Bootstrap");
    await popup.close();
    await other.page.close();

    const real = await ext.openLive(`${origin}/bootstrap`);
    popup = await openView(real, "tech");
    await expect(popup.locator("#tech-list")).toContainText("Bootstrap");
    await popup.close();
    await real.page.close();
  });

  // The time of the search doubled with each part of the name, so the page did not answer any more
  test("Tech: a long file name does not block the search for Bootstrap", async () => {
    const long = await ext.openLive(`${origin}/bootstrap-long`);
    let popup = await openView(long, "tech");
    await expect(popup.locator("#tech-list")).toContainText("React");
    await expect(popup.locator("#tech-list")).not.toContainText("Bootstrap");
    await popup.close();
    await long.page.close();

    const custom = await ext.openLive(`${origin}/bootstrap-custom`);
    popup = await openView(custom, "tech");
    await expect(popup.locator("#tech-list")).toContainText("Bootstrap");
    await popup.close();
    await custom.page.close();
  });

  test("Forms: a placeholder as the only label is a warning", async () => {
    const { page, status, tabId, hud } = await runOverlay("/placeholder", "form-inspector", "FORM");
    expect(status.controls.map((c) => [c.name, c.status, c.issues[0]?.label])).toEqual([
      ["q", "warn", "placeholder-only label"],
      ["empty", "err", "Missing label"],
      ["none", "err", "Missing label"],
      ["box", "err", "Missing label"],
    ]);
    await page.hover('[name="q"]');
    await expect(hud).toContainText("via placeholder (weak)");
    let popup = await openView({ tabId }, "a11y");
    await expect(popup.locator("#view-a11y")).toContainText(
      "3 control(s) missing a label. 1 control(s) with only a placeholder as the label."
    );
    await popup.close();
    await page.close();

    const live = await ext.openLive(`${origin}/placeholder-only`);
    popup = await openView(live, "a11y");
    await expect(popup.locator("#a11y-grade-detail")).toContainText("1 warn · 0 fail");
    await expect(popup.locator("#view-a11y")).toContainText("only a placeholder");
    await popup.close();
    await live.page.close();
  });

  test("Overlays: the page says that not all elements are marked", async () => {
    for (const [pathname, file, prefix, text] of [
      ["/small-targets", "touch-targets", "TT", "first 120 marked"],
      ["/wide-boxes", "overflow-finder", "OV", "first 80 marked"],
    ]) {
      const { page, hud } = await runOverlay(pathname, file, prefix);
      await expect(hud).toContainText(text);
      await page.close();
    }
    const { page, hud } = await runOverlay("/one-field", "touch-targets", "TT");
    await expect(hud).toContainText("<44px");
    await expect(hud).not.toContainText("marked");
    await page.close();
  });

  test("SVG: a repeated icon is not a problem", async () => {
    const live = await ext.openLive(`${origin}/icons`);
    const popup = await openView(live, "svg");
    await expect(popup.locator("#svg-stat-inline")).toHaveText("3");
    await expect(popup.locator("#svg-stat-issues")).toHaveText("0");
    await expect(popup.locator("#svg-list li").first()).toContainText("Dup ×3");
    await popup.close();
    await live.page.close();
  });

  test("Texts: one field is not '1 fields'", async () => {
    const { page, hud } = await runOverlay("/one-field", "form-inspector", "FORM");
    await expect(hud).toContainText("Form Inspector · 1 field");
    await expect(hud).not.toContainText("1 fields");
    await page.close();
  });
});
