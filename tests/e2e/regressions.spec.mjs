// Defects that were found in the review before version 1.0.0.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { EXTENSION_PATH, launchExtension, startServer } from "./helpers.mjs";

const ICON_PNG = fs.readFileSync(path.join(EXTENSION_PATH, "icons/icon-128.png"));
const px = (n) => `width:${n}px;height:${n}px`;

const PAGES = {
  "/reasons": `<style>body { margin: 0 } a { position: absolute; width: 60px; height: 30px }</style>
    <a href="#a" style="left:200px;top:100px"></a>
    <a href="#b" style="left:200px;top:200px"></a><a href="#c" style="left:230px;top:200px">Near</a>
    <a href="#d" style="right:0;top:300px"></a><a href="#e" style="left:200px;top:400px">Good</a>
    <a href="#f" style="left:200px;top:500px" tabindex="3">Early</a>`,
  "/blank": "<p>Text</p>",
  "/long-word": `<p>${"x".repeat(400)}</p>`,
  "/hero": `
    <style>
      .hero { position:relative; height:80px; isolation:isolate }
      .bg { position:absolute; inset:0; background:#111 }
    </style>
    <div class="hero"><div class="bg"></div><p style="position:relative;color:#fff">Sibling</p></div>
    <div class="hero"><div class="bg" style="pointer-events:none"></div><p style="position:relative;color:#fff">No pointer</p></div>
    <div class="hero"><div class="bg" style="z-index:-1"></div><p style="color:#fff">Negative</p></div>
    <p style="color:#ddd">Real failure</p>`,
  "/focus": `
    <a id="first" href="/a"><img src="/icon.png" alt="" aria-label="Image link"></a>
    <pre id="scroller" style="width:100px;height:40px;overflow:auto">${"long line of code\n".repeat(9)}</pre>
    <div id="holds-link" style="height:40px;overflow:auto"><div style="height:200px"><a id="inner" href="/i">Inner</a></div></div>
    <div style="height:40px;overflow:hidden"><div style="height:200px">Not a stop</div></div>
    <div id="holds-negative" style="height:40px;overflow:auto"><div style="height:200px"><i tabindex="-1">Script focus</i></div></div>
    <a id="floated" href="/f" style="display:inline-block;width:0;height:0"><span style="position:absolute">Floated</span></a>
    <img src="/icon.png" alt="Map" usemap="#m" style="${px(128)}">
    <map name="m"><area id="area" href="/area" alt="Region" shape="rect" coords="10,10,60,60"></map>
    <button id="last">Last</button>`,
  "/names": `
    <span id="ref">Referenced</span>
    <a href="/1"><img src="/icon.png" aria-label="Labelled"></a>
    <a href="/2"><img src="/icon.png" aria-labelledby="ref"></a>
    <a href="/3"><img src="/icon.png" alt="Alt"></a>
    <form><button><img src="/icon.png" aria-label="Search"></button>
    <label for="b">Outside label</label><button id="b"></button></form>`,
  "/transparent": `
    <form>
    <label><input type="checkbox" name="own" style="opacity:0">Own opacity</label>
    <label>In a wrapper <span style="opacity:0"><input type="file" name="wrapped"></span></label>
    <label>Select <span style="opacity:0"><select name="select"><option>One</option></select></span></label>
    <div id="dialog" style="position:fixed;opacity:0;transition:opacity .2s .3s">
    <p><input name="code"></p><button>Send</button></div>
    <div style="position:absolute;opacity:0"><label>Text <input name="with-text"></label></div></form>`,
  "/transparent-links": `
    <a href="/shown">Shown</a>
    <div style="position:relative">Card <a href="/card" style="position:absolute;inset:0;opacity:0">Card</a></div>
    <span style="opacity:0"><a href="/wrapped">Wrapped</a></span>
    <nav id="menu" style="position:absolute;opacity:0;transition:opacity .2s .3s"><a href="/m1">Menu 1</a><a href="/m2">Menu 2</a></nav>
    <div style="position:absolute;opacity:0"><img src="/icon.png" alt="Photo"><a href="/close">Close</a></div>`,
  "/transparent-dialog": `
    <main><h1>Page</h1><a href="/a" style="display:block;${px(30)}">Link</a></main>
    <div id="dialog" style="position:fixed;z-index:9;left:200px;top:200px;opacity:0;pointer-events:none;transition:opacity .2s .3s">
    <nav aria-label="Closed"><h2>Dialog</h2></nav><button style="${px(30)}">OK</button></div>
    <div id="shield" style="position:fixed;z-index:5;left:500px;top:200px;${px(50)};opacity:0">Takes clicks</div>`,
  "/escape": `
    <input id="field"><button id="own">Own</button><button id="stops">Stops</button>
    <dialog id="modal"><button>In dialog</button></dialog><div id="pop" popover>Popover</div>
    <script>
      window.escapes = 0;
      addEventListener("keydown", (e) => { if (e.key === "Escape") window.escapes++; }, true);
      own.addEventListener("keydown", (e) => e.preventDefault());
      stops.addEventListener("keydown", (e) => e.stopPropagation());
      modal.addEventListener("keydown", (e) => { if (e.key === "Escape") modal.close(); });
    </script>`,
  // Scripts such as AOS (opacity) and WOW (visibility) show these sections during a scroll
  "/reveal": `
    <h1>Top</h1><a href="/top">Top link</a>
    <ul style="position:absolute;visibility:hidden"><li><a href="/sub">Closed menu</a></li></ul>
    <div style="height:1500px"></div>
    <section class="later" style="opacity:0"><h2>Faded</h2><p style="color:#ddd">Pale</p>
    <a href="/faded" style="display:block;${px(20)}"></a><form><input name="faded"></form></section>
    <section class="later" style="visibility:hidden"><h2>Hidden</h2><p style="color:#ddd">Pale</p>
    <a href="/hidden" style="display:block;${px(20)}">H</a><form><input name="hidden"></form>
    <img src="/icon.png" alt="Icon"></section>
    <script>
      addEventListener("scroll", () => {
        for (const el of document.querySelectorAll(".later")) el.style.cssText = "";
      });
    </script>`,
  "/covered": `
    <style>
      body { margin:0; height:3000px } .at { position:absolute; ${px(30)} } h2 { margin:0 }
      .slides { position:absolute; left:0; top:300px; width:200px; height:50px; overflow:hidden }
      .slides > div { display:flex; width:900px } .slides h2 { width:300px; flex:none }
    </style>
    <main>
      <a class="at" style="left:20px;top:10px" href="/a">Under the header</a>
      <a class="at" style="left:220px;top:120px" href="/b">Under the dialog</a>
      <a class="at" style="left:500px;top:120px" href="/c">Under the backdrop</a>
      <a class="at" style="left:20px;top:200px" href="/d">Under a card</a>
      <div style="position:absolute;left:0;top:190px;${px(60)};background:#fff"></div>
      <div class="slides"><div><h2><a href="/s1">One</a></h2><h2><a href="/s2">Two</a></h2></div></div>
    </main>
    <header style="position:fixed;left:0;top:0;width:100%;height:50px;background:#fff"></header>
    <div style="position:fixed;inset:60px 0 0 0;height:125px;background:rgba(0,0,0,.5)">
    <div id="dialog" style="position:absolute;left:200px;top:40px;width:200px;height:80px;background:#fff">
    <p>Dialog</p></div></div>`,
  "/widget": `
    <style>button { width:20px; height:20px; padding:0; border:0 }</style>
    <main style="position:relative;z-index:1"><h1>Title</h1><a href="/a">Link</a>
    <p style="color:#aaa">Pale</p><form><label>Name <input name="n"></label></form>
    <button>a</button><button>b</button><img src="/icon.svg" width="40" height="40" alt="Icon">
    <div style="width:100px;overflow:auto"><div style="width:400px">Wide</div></div></main>
    <my-widget id="chat"></my-widget>
    <script>
      document.getElementById("chat").attachShadow({ mode: "open" }).innerHTML = "<p>Chat</p>";
    </script>`,
  "/sentence": `
    <style>a { display:inline-block; line-height:28px }</style>
    <p>Read more about <a href="/a">accessible websites</a> on this page.</p>
    <p>Read more about it: <a href="/b" style="padding:4px;background:#eee">Button</a></p>
    <p>Read more about it: <a href="/c" style="border:1px solid">Bordered</a></p>`,
  "/icon-text": `
    <a href="/a" style="display:block;${px(45)};font-size:0;color:#222;background:#222">Icon</a>
    <p style="font-size:16px">Text</p>`,
  "/json-ld": `
    <script type="application/ld+json">
//<![CDATA[
[{"@type":"LocalBusiness"},{"@type":"Organization"}]
//]]>
    </script>
    <script type="application/ld+json">/*<![CDATA[*/{"@type":"Person"}/*]]>*/</script>
    <script type="application/ld+json">{"@type":"Thing"}</script>
    <script type="application/ld+json">//<![CDATA[
      {"@type":"Broken",}
    //]]></script>
    <script>
      const Tooltip = function () {}; Tooltip.VERSION = "4.3.1";
      window.jQuery = Object.assign(() => {}, { fn: { jquery: "3.7.1", tooltip: { Constructor: Tooltip } } });
    </script>`,
  "/json-ld-content": `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebPage", "@id": "#page", name: "Home", publisher: { "@id": "#shop" } },
      {
        "@type": ["https://schema.org/Organization", "Store"],
        "@id": "#shop",
        name: "Shop",
        open: true,
        sameAs: ["https://a.test/", "https://b.test/"],
        address: { "@type": "PostalAddress", addressLocality: "Stuttgart" },
        keywords: Array.from({ length: 250 }, (_, i) => `<img src=x> ${i}`),
      },
    ],
  })}</script>`,
  "/json-ld-warnings": `<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Product",
    name: "Chair",
    url: "http://localhost/chair",
    image: ["/chair.jpg", "https://cdn.shop.com/chair.jpg"],
    brand: { "@id": "#brand" },
    review: Array.from({ length: 6 }, (_, i) => ({ "@type": "Review", url: `/review/${i}` })),
  })}</script>`,
  "/scrollbars": `
    <style>
      ::-webkit-scrollbar { width: 40px; height: 40px } /* Wide, so that errors are large */
      body { margin: 0; width: 3000px; height: 3000px }
      button { position: absolute; width: 100px; height: 60px; padding: 0 }
    </style>
    <button id="a" style="left:20px;top:20px">A</button>
    <button id="b" style="left:1100px;top:20px">B</button>
    <button id="c" style="left:1100px;top:560px">C</button>`,
  "/links": `
    <h2 id="here">Here</h2>
    <a href="#here">Good</a><a href="#gone">Broken</a><a href="#here:~:text=Here">Text and id</a>
    <a href="#:~:text=Here">Text only</a>`,
  "/links-base": `<base href="/other"><a href="#section">Other page</a><a href="#">Other top</a>`,
  "/images": `
    <img src="/icon.png?none" alt="n" style="width:400px;height:400px;object-fit:none">
    <img src="/icon.png?down" alt="s" style="width:400px;height:400px;object-fit:scale-down">
    <img src="/icon.png?contain" alt="c" style="width:400px;height:400px;object-fit:contain">
    <div style="${px(64)};background:image-set(url('/low.png') 1x, url('/high.png') 2x) no-repeat">a</div>
    <div style="${px(64)};background:url('/one.png'),url('/two.png')">b</div>`,
  "/named-fields": `
    <form style="color:red"><input name="style"><input name="attributes"><input name="className"></form>
    <p id="p" style="color:red">Text</p>`,
  "/image-toggle": `<div id="box"><img id="i" src="/icon.png" alt="" style="width:80px"></div>`,
  "/markup": `
    <div class="a" class="b"><p>Text<ul id="list"><li>One</li></ul></p></div></section>
    <span id="wrapper"><div id="block">Block in inline</div></span>
    <a href="/a"><h2>Allowed</h2></a><a href="/b"><button id="inner">Button</button></a>
    <ul><div id="wrong">Not an item</div></ul><label>Label <my-field><input></my-field></label>
    <script>
      const p = document.createElement("p");
      p.innerHTML = '<section id="scripted">From a script</section>';
      document.body.append(p);
    </script>`,
  "/form": `<form method="post" action="/form"><button>Send</button></form>`,
  "/tables": `
    <style>
      @media (max-width: 500px) { .large { display: none } } @media (min-width: 501px) { .small { display: none } }
    </style>
    <table id="responsive"><thead><tr><th>a<th class="large">b<th class="large">c<tbody>
      <tr class="small"><td colspan="2">1<tr><td>1<td class="large">2<td class="large">3
      <tr><td>1<td class="large">2<td class="large">3</table>
    <table id="uneven"><tr><th>a<th>b<th>c<tr><td>1<td>2<td>3<tr id="short"><td>1<td>2
      <tr id="long"><td>1<td>2<td>3<td>4<tr></tr></table>
    <table id="spans"><thead><tr><th id="high" rowspan="2">a<th>b</thead><tbody><tr><td>1<td>2
      <tr><td id="wide" colspan="5">3</tbody></table>
    <table id="overlap"><tr><td>1<td rowspan="2">2<tr><td id="over" colspan="2">3</table>
    <table id="layout" role="presentation"><tr><td>1<td>2<tr><td>3</table>
    <table id="good"><caption>Good</caption><colgroup><col><col span="2"></colgroup>
      <thead><tr><th rowspan="2">a<th colspan="2">b<tr><th>c<th>d</thead>
      <tbody><tr><td rowspan="0">1<td>2<td>3<tr><td>4<td>5</tbody><tfoot><tr><td colspan="3">6<tr style="display:none"><td>7</tfoot></table>
    <table id="large"><tr><td rowspan="65534" colspan="1000">1</table><div id="loose"></div>
    <script>document.querySelector("#loose").append(document.createElement("td"));</script>`,
  "/many": "<div><a href='#x'>l</a><input><span>t</span></div>".repeat(2500),
};

const requests = [];

// Scripts and styles in many forms. "consent.js" and the JSON do not run.
const ASSETS_PAGE = `<!DOCTYPE html><html lang="en"><head><title>T</title>
  <link rel="preload" href="/assets/late.js" as="script">
  <link rel="preload" imagesrcset="/assets/a,1.svg 100w,/assets/b.svg 5000w" imagesizes="4000px" as="image">
  <link rel="stylesheet" href="/assets/main.css">
  <link rel="stylesheet" href="/assets/print.css" media="print">
  <style>h1 { color: green }</style>
  <script src="/assets/block.js"></script>
  <script src="/assets/consent.js" type="text/plain"></script>
  <script src="/assets/defer.js" defer></script>
  <script src="/assets/gone.js" async></script>
  <script type="application/json">{"a": 1}</script>
  <script>window.first = 1;</script>
  </head><body><h1>Assets</h1>
  <script src="/assets/late.js"></script>
  <script type="module">window.second = 2;</script>
  <script>
    const style = document.head.appendChild(document.createElement("style"));
    style.sheet.insertRule("p { color: red }");
  </script></body></html>`;
function handleRequest(req, res) {
  requests.push(`${req.method} ${req.url}`);
  const { pathname } = new URL(req.url, "http://127.0.0.1");
  if (pathname.endsWith(".png")) {
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": ICON_PNG.length });
    res.end(ICON_PNG);
    return;
  }
  if (pathname === "/drawing.svg") {
    res.writeHead(200, { "Content-Type": "image/svg+xml" });
    res.end(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>`
    );
    return;
  }
  if (pathname === "/page.xhtml") {
    res.writeHead(200, { "Content-Type": "application/xhtml+xml" });
    res.end(
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>X</title></head><body><main>Text</main></body></html>`
    );
    return;
  }
  if (pathname === "/assets") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(ASSETS_PAGE);
    return;
  }
  if (pathname.startsWith("/assets/") && !pathname.endsWith("gone.js")) {
    const type = pathname.endsWith(".css")
      ? "text/css"
      : pathname.endsWith(".svg")
        ? "image/svg+xml"
        : "text/javascript";
    res.writeHead(200, { "Content-Type": type });
    res.end("/* 16 letters */");
    return;
  }
  const body = PAGES[pathname];
  res.writeHead(body ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
  res.end(
    `<!DOCTYPE html><html lang="en"><head><title>T</title></head><body>${body}</body></html>`
  );
}

test.describe("Defects from the review", () => {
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

  async function openOverlay(pathname, file, prefix) {
    const live = await ext.openLive(`${origin}${pathname}`);
    await live.page.bringToFront();
    const enable = async () => {
      await inject(live.tabId, ["content/overlay-shared.js", `content/${file}.js`]);
      return send(live.tabId, { type: `${prefix}_SET_ENABLED`, enabled: true });
    };
    const status = await enable();
    return {
      ...live,
      status,
      enable,
      get: () => send(live.tabId, { type: `${prefix}_GET_STATUS` }),
    };
  }

  test("magnifier: the page can read neither the pixels nor drive the lens", async () => {
    const { page } = await openOverlay("/blank", "magnifier", "MAG");
    const result = await page.evaluate(async () => {
      const host = document.querySelector('[data-pagebench="magnifier"]');
      const event = { clientX: 100, clientY: 100, bubbles: true };
      document.dispatchEvent(new PointerEvent("pointermove", event));
      await new Promise((done) => setTimeout(done, 300));
      return { host: Boolean(host), root: host.shadowRoot };
    });
    expect(result).toEqual({ host: true, root: null });
    await page.close();
  });

  test("overflow: a long word without a wide element is found", async () => {
    const { page, status } = await openOverlay("/long-word", "overflow-finder", "OV");
    expect(status.pageOverflowPx).toBeGreaterThan(100);
    expect(status.items.map((i) => [i.selector, i.kind])).toEqual([["p", "viewport"]]);
    await page.close();
  });

  test("contrast: text over a separate background layer", async () => {
    const { page, status } = await openOverlay("/hero", "contrast-checker", "CC");
    expect(status.issues.filter((i) => !i.passAA).map((i) => i.text)).toEqual(["Real failure"]);
    await page.close();
  });

  test("focus order: matches the real Tab key", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/focus`);
    await page.bringToFront();
    const real = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const id = await page.evaluate(() => document.activeElement.id);
      if (!id || real.includes(id)) break;
      real.push(id);
    }
    expect(real).toEqual([
      "first",
      "scroller",
      "inner",
      "holds-negative",
      "floated",
      "area",
      "last",
    ]);

    await inject(tabId, ["content/overlay-shared.js", "content/heading-focus.js"]);
    const { focusStops } = await send(tabId, { type: "HF_SET_ENABLED", enabled: true });
    expect(focusStops.map((f) => f.tag)).toEqual(["a", "pre", "a", "div", "a", "area", "button"]);
    expect(focusStops[0].label).toBe("Image link");
    expect(focusStops[5].label).toBe("Region");
    const badges = page.locator('[data-pagebench="heading-focus"] .f-badge');
    await expect(badges).toHaveCount(7);
    const image = await page.locator("img[usemap]").boundingBox();
    const badge = await badges.nth(5).evaluate((el) => [el.style.left, el.style.top]);
    expect(Number.parseFloat(badge[0])).toBeCloseTo(image.x + 10, 0);
    expect(Number.parseFloat(badge[1])).toBeCloseTo(image.y + 10, 0);
    await page.close();
  });

  test("Headings & Focus: shows the reason next to the number of a stop with a warning", async () => {
    const { page, status } = await openOverlay("/reasons", "heading-focus", "HF");
    const warnings = status.focusStops.map(({ order, warning }) => [order, warning]);
    expect(warnings).toEqual([
      [1, 'tabindex="3"'],
      [2, "No name"],
      [3, "No name"],
      [4, ""],
      [5, "No name"],
      [6, ""],
    ]);
    const overlay = page.locator('[data-pagebench="heading-focus"]');
    const reasons = overlay.locator(".f-warn");
    await expect(reasons).toHaveText(['tabindex="3"', "No name", "No name", "No name"]);

    const numbers = overlay.locator(".f-badge.is-warn");
    await expect(numbers).toHaveText(["1", "2", "3", "5"]);
    const readBoxes = (locator) =>
      locator.evaluateAll((all) =>
        all.map((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { left, right, middle: (top + bottom) / 2 };
        })
      );
    const reasonBoxes = await readBoxes(reasons);
    const numberBoxes = await readBoxes(numbers);
    // On the left if another number is on the right, or at the right edge of the window
    const sides = reasonBoxes.map((box, i) =>
      box.left >= numberBoxes[i].right ? "right" : "left"
    );
    expect(sides).toEqual(["right", "right", "left", "left"]);
    for (const [i, box] of reasonBoxes.entries()) {
      expect(Math.abs(box.middle - numberBoxes[i].middle)).toBeLessThanOrEqual(1);
      if (sides[i] === "left") expect(box.right).toBeLessThanOrEqual(numberBoxes[i].left);
    }
    await page.close();
  });

  test("names of images and of labelled buttons", async () => {
    const links = await openOverlay("/names", "link-inspector", "LINKS");
    expect(links.status.links.map((l) => l.text)).toEqual(["Labelled", "Referenced", "Alt"]);
    await links.page.close();
    const form = await openOverlay("/names", "form-inspector", "FORM");
    expect(JSON.stringify(form.status)).toContain("Search");
    expect(JSON.stringify(form.status)).toContain("Outside label");
    expect(form.status.controls.map((c) => c.status)).toEqual(["ok", "ok"]);
    await form.page.close();
  });

  test("forms: controls in a transparent dialog appear when it opens", async () => {
    const form = await openOverlay("/transparent", "form-inspector", "FORM");
    const names = (status) => status.controls.map((c) => c.name || c.tag);
    expect(names(form.status)).toEqual(["own", "wrapped", "select"]);
    const outlines = form.page.locator('[data-pagebench="form-inspector"] .outline');
    await expect(outlines).toHaveCount(3);
    await form.page.evaluate(() => {
      document.getElementById("dialog").style.opacity = "1";
    });
    await expect(outlines).toHaveCount(5);
    await form.page.close();
  });

  test("links: a transparent menu appears when it opens", async () => {
    const { page, status } = await openOverlay("/transparent-links", "link-inspector", "LINKS");
    expect(status.links.map((l) => l.text)).toEqual(["Shown", "Card", "Wrapped"]);
    const outlines = page.locator('[data-pagebench="link-inspector"] .outline');
    await expect(outlines).toHaveCount(3);
    await page.evaluate(() => {
      document.getElementById("menu").style.opacity = "1";
    });
    await expect(outlines).toHaveCount(5);
    await page.close();
  });

  for (const { name, file, prefix, outline = ".box", listed, expected } of [
    {
      name: "headings",
      file: "heading-focus",
      prefix: "HF",
      outline: ".h-box",
      // The list keeps them: screen readers read the heading, and the Tab key reaches the button
      listed: (s) => [...s.headings.map((h) => h.text), ...s.focusStops.map((f) => f.label)],
      expected: ["Page", "Dialog", "Link", "OK"],
    },
    {
      name: "landmarks",
      file: "aria-landmarks",
      prefix: "ARIA",
      // Without the lines around content that is outside of all landmarks
      outline: ".box:not(.is-outside)",
      listed: (s) => s.landmarks.map((l) => l.role),
      expected: ["main", "navigation"],
    },
    {
      name: "touch targets",
      file: "touch-targets",
      prefix: "TT",
      outline: ".t-box",
      listed: (s) => s.items.map((i) => `${i.w}×${i.h}`),
      expected: ["30×30"],
    },
    {
      name: "z-index",
      file: "zindex-inspector",
      prefix: "ZI",
      listed: (s) => s.items.map((i) => i.selector),
      // This layer is transparent too, but it takes the clicks
      expected: ["div#shield"],
    },
  ]) {
    test(`${name}: no floating box for a transparent dialog`, async () => {
      const { page, status } = await openOverlay("/transparent-dialog", file, prefix);
      expect(listed(status)).toEqual(expected);
      const outlines = page.locator(`[data-pagebench="${file}"] ${outline}`);
      await expect(outlines).toHaveCount(1);
      await page.evaluate(() => {
        document.getElementById("dialog").style.opacity = "1";
      });
      await expect(outlines).toHaveCount(2);
      await page.close();
    });
  }

  test("focus order: a dashed border marks stops that nobody can see", async () => {
    const { page } = await openOverlay("/transparent-dialog", "heading-focus", "HF");
    const styles = () =>
      page
        .locator('[data-pagebench="heading-focus"] .f-badge')
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopStyle));
    expect(await styles()).toEqual(["solid", "dashed"]);
    await page.evaluate(() => {
      document.getElementById("dialog").style.opacity = "1";
    });
    await expect.poll(styles).toEqual(["solid", "solid"]);
    await page.close();

    // Custom controls are transparent too, but the page shows a replacement for them
    const custom = await openOverlay("/transparent", "heading-focus", "HF");
    const badges = custom.page.locator('[data-pagebench="heading-focus"] .f-badge');
    await expect(badges).toHaveCount(6);
    await expect(badges.and(custom.page.locator(".is-invisible"))).toHaveCount(3);
    await custom.page.close();
  });

  for (const { file, prefix, before, pending, after } of [
    {
      file: "link-inspector",
      prefix: "LINKS",
      before: { total: 2, issues: 1 },
      pending: 1,
      after: { total: 3 },
    },
    {
      file: "touch-targets",
      prefix: "TT",
      // The link without text counts, the hidden one waits
      before: { fail: 1, warn: 2 },
      pending: 2,
      after: { fail: 2, warn: 3 },
    },
    {
      file: "form-inspector",
      prefix: "FORM",
      before: { fields: 1 },
      pending: 1,
      after: { fields: 2 },
    },
    {
      file: "contrast-checker",
      prefix: "CC",
      before: { failing: 0 },
      // Five texts and two fields
      pending: 7,
      after: { failing: 2 },
    },
    {
      file: "image-inspector",
      prefix: "IMG",
      before: { total: 0 },
      pending: 1,
      after: { total: 1 },
    },
  ]) {
    test(`${file}: sections that appear during a scroll are counted`, async () => {
      const { page, get } = await openOverlay("/reveal", file, prefix);
      expect((await get()).stats).toMatchObject({ ...before, pending });
      await page.evaluate(() => window.scrollTo(0, 1500));
      await expect.poll(async () => (await get()).stats).toMatchObject({ ...after, pending: 0 });
      await page.close();
    });
  }

  test("headings and focus: sections that appear during a scroll are counted", async () => {
    const { page, get } = await openOverlay("/reveal", "heading-focus", "HF");
    const before = await get();
    expect(before.headings.map((h) => h.text)).toEqual(["Top", "Faded"]);
    expect(before.pending).toBe(3);
    await page.evaluate(() => window.scrollTo(0, 1500));
    await expect.poll(async () => (await get()).pending).toBe(0);
    expect((await get()).headings).toHaveLength(3);
    await page.close();
  });

  // Browser extensions add such elements to every page, so the name is necessary to find the cause
  test("popup and pill: the names of the elements that were not checked", async () => {
    const note = "1 shadow root(s)/iframe(s) not checked (my-widget#chat).";
    const { page, tabId } = await openOverlay("/widget", "link-inspector", "LINKS");
    const popup = await ext.openPopup(tabId);
    // The overlay is already on. A click before the popup knows this would have a random result.
    await expect(popup.locator("#toggle-links-detail")).toBeChecked();
    for (const [tool, noteId, hasPill] of [
      ["links", "links-note", true],
      ["touch", "touch-note", true],
      ["form", "form-hint", true],
      ["hf", "hf-note", true],
      ["aria", "aria-note", true],
      ["ov", "ov-note", true],
      ["zi", "zi-note", true],
      ["contrast", "cc-hint", false],
      ["img", "img-hint", false],
    ]) {
      const toggle = popup.locator(`#toggle-${tool}-detail`);
      if (!(await toggle.isChecked())) await toggle.evaluate((el) => el.click());
      await expect(popup.locator(`#${noteId}`), tool).toContainText(note);
      if (hasPill)
        await expect(page.locator(`[data-pagebench] .hud [title="${note}"]`)).toHaveCount(1);
      await toggle.evaluate((el) => el.click());
      await expect(page.locator("[data-pagebench]")).toHaveCount(0);
    }
    await popup.close();
    await page.close();
  });

  test("popup: a note tells how many elements are still hidden", async () => {
    const { page, tabId } = await openOverlay("/reveal", "link-inspector", "LINKS");
    const popup = await ext.openPopup(tabId);
    // The overlay is already on. A click before the popup knows this would have a random result.
    await expect(popup.locator("#toggle-links-detail")).toBeChecked();
    const toggle = (id) => popup.evaluate((s) => document.getElementById(s).click(), id);
    await expect(popup.locator("#links-note")).toContainText("still hidden: 1");
    await toggle("toggle-contrast-detail");
    await expect(popup.locator("#contrast-status-pill")).toHaveText("7 not checked");
    await expect(popup.locator("#cc-hint")).toContainText("still hidden: 7");
    await popup.close();
    await page.close();
  });

  for (const { file, prefix, outline, visible, uncovered } of [
    // Uncovered: the header and the dialog are gone. "Under a card" stays, because only layers count.
    { file: "link-inspector", prefix: "LINKS", outline: ".outline", visible: 3, uncovered: 5 },
    { file: "touch-targets", prefix: "TT", outline: ".t-box", visible: 3, uncovered: 5 },
    { file: "heading-focus", prefix: "HF", outline: ".h-box", visible: 1, uncovered: 1 },
  ]) {
    test(`${file}: no box for covered and cut-off elements`, async () => {
      const { page } = await openOverlay("/covered", file, prefix);
      const outlines = page.locator(`[data-pagebench="${file}"] ${outline}`);
      await expect(outlines).toHaveCount(visible);
      await page.evaluate(() => {
        document.querySelector("header").remove();
        document.getElementById("dialog").remove();
      });
      await expect(outlines).toHaveCount(uncovered);
      await page.close();
    });
  }

  test("focus order: covered and cut-off stops have a dashed border", async () => {
    const { page } = await openOverlay("/covered", "heading-focus", "HF");
    const styles = await page
      .locator('[data-pagebench="heading-focus"] .f-badge')
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).borderTopStyle));
    expect(styles).toEqual(["dashed", "dashed", "solid", "solid", "solid", "dashed"]);
    await page.close();
  });

  test("overflow: the box ends where the carousel cuts off its slides", async () => {
    const { page, status } = await openOverlay("/covered", "overflow-finder", "OV");
    expect(status.stats.container).toBe(1);
    await page.evaluate(() => {
      document.querySelector(".slides > div").style.width = "3000px";
    });
    const clipped = page.locator('[data-pagebench="overflow-finder"] .is-clipped.box');
    await expect(clipped).toHaveCount(1);
    expect((await clipped.boundingBox()).width).toBe(200);
    await page.close();
  });

  test("touch targets: inline-block links in a sentence are exempt, buttons are not", async () => {
    const { page, status } = await openOverlay("/sentence", "touch-targets", "TT");
    expect(status.stats.exemptInline).toBe(1);
    expect(status.items.map((i) => i.label).sort()).toEqual(['a "Bordered"', 'a "Button"']);
    await page.close();
  });

  test("text with a font size of 0 is not text", async () => {
    const { page, tabId, get } = await openOverlay("/icon-text", "contrast-checker", "CC");
    expect((await get()).stats).toMatchObject({ checked: 1, failing: 0, pending: 0 });
    const popup = await ext.openPopup(tabId);
    await popup.click('[data-open-view="fonts"]');
    await expect(popup.locator("#view-fonts")).toContainText("16px");
    await expect(popup.locator("#view-fonts")).not.toContainText("Icon");
    await popup.close();
    await page.close();
  });

  test("meta and tech: wrapped JSON-LD, Bootstrap in a bundle", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/json-ld`);
    const popup = await ext.openPopup(tabId);
    await popup.click('[data-open-view="meta"]');
    const blocks = popup.locator("#view-meta .storage-row", { hasText: "Block #" });
    await expect(blocks).toHaveCount(4);
    await expect(blocks.nth(0)).toContainText("LocalBusiness, Organization");
    await expect(blocks.nth(0)).toContainText("remove the CDATA or comment wrapper");
    await expect(blocks.nth(1)).toContainText("Person");
    await expect(blocks.nth(2)).toContainText("Valid JSON");
    await expect(blocks.nth(3)).toContainText("Invalid JSON");
    await expect(blocks.nth(3)).not.toContainText("wrapper");
    await blocks.nth(3).locator("summary").click();
    await expect(blocks.nth(3).locator("pre")).toContainText('{"@type":"Broken",}');
    await popup.evaluate(() => document.querySelector('[data-open-view="tech"]').click());
    await expect(popup.locator("#tech-list li", { hasText: "Bootstrap" })).toContainText("v4.3.1");
    await popup.close();
    await page.close();
  });

  test("meta: shows the content of JSON-LD blocks", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/json-ld-content`);
    const popup = await ext.openPopup(tabId);
    await popup.click('[data-open-view="meta"]');
    const block = popup.locator("#view-meta .storage-row");
    await expect(block.locator(".storage-key")).toHaveText(
      "Block #1 · WebPage, Organization + Store"
    );
    await expect(block.locator(".storage-meta")).toContainText("Home · Shop");
    // A single block is open. References show the name of their target.
    const rows = block.locator(".ld-row:visible");
    expect(await rows.allInnerTexts()).toEqual([
      "@id\n#page",
      "name\nHome",
      "publisher\n#shop\n→ Organization + Store · Shop",
      "@id\n#shop",
      "name\nShop",
      "open\ntrue",
      "sameAs\nhttps://a.test/\nhttps://b.test/",
      "addressLocality\nStuttgart",
    ]);
    await expect(block.locator("img")).toHaveCount(0);

    // Long lists are closed, and get their content when they open
    const list = block.locator("details", { hasText: "keywords" }).last();
    await expect(list.locator(".ld-row")).toHaveCount(0);
    await list.locator("summary").click();
    await expect(list.locator(".ld-row")).toHaveCount(200);
    await expect(list).toContainText("first 200 of 250 items");
    await popup.close();
    await page.close();
  });

  test("meta: shows warnings for the values of JSON-LD blocks", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/json-ld-warnings`);
    const popup = await ext.openPopup(tabId);
    await popup.click('[data-open-view="meta"]');
    const block = popup.locator("#view-meta .storage-row");
    await expect(block.locator(".storage-row-top .badge")).toHaveText([
      "Valid JSON",
      "Warnings: 8",
    ]);
    // The page itself has a local address, so "localhost" is correct here
    expect(await block.locator(".ld-row:visible").allInnerTexts()).toEqual([
      "name\nChair",
      "url\nhttp://localhost/chair",
      "image\n/chair.jpg\nNot an absolute URL\nhttps://cdn.shop.com/chair.jpg",
      "brand\n#brand\nNo entry with this @id",
    ]);

    // A closed group shows how many warnings it contains
    const groups = block.locator(".ld-tree summary");
    await expect(groups).toHaveText(["review6 itemsWarnings: 6"]);
    await groups.click();
    await expect(groups).toHaveCount(7);
    await expect(groups.last()).toHaveText("6ReviewWarnings: 1");
    await popup.close();
    await page.close();
  });

  test("links: text fragments, <base>, and page changes", async () => {
    const live = await openOverlay("/links", "link-inspector", "LINKS");
    expect(live.status.links.filter((l) => l.issues.length > 0).map((l) => l.text)).toEqual([
      "Broken",
    ]);
    // The outline follows a layout change, without a scroll or resize
    const outline = live.page.locator('[data-pagebench="link-inspector"] .outline').first();
    const before = (await outline.boundingBox()).y;
    await live.page.evaluate(() => {
      document.getElementById("here").style.height = "200px";
    });
    // There is no box for a moment while the overlay draws its outlines again
    await expect
      .poll(async () => (await outline.boundingBox())?.y ?? 0)
      .toBeGreaterThan(before + 100);
    await live.page.close();

    const base = await openOverlay("/links-base", "link-inspector", "LINKS");
    expect(base.status.links.map((l) => [l.kind, l.issues])).toEqual([
      ["internal", []],
      ["internal", []],
    ]);
    await base.page.close();
  });

  test("images: object-fit and image-set()", async () => {
    const { page, get } = await openOverlay("/images", "image-inspector", "IMG");
    const issues = async () => {
      const { images } = await get();
      return Object.fromEntries(images.map((i) => [i.filename + (i.alt ?? ""), i.issue]));
    };
    await expect.poll(async () => Object.values(await issues()).join()).toMatch(/Upscaled/);
    const { images } = await get();
    expect(images.map((i) => i.issue)).toEqual(["", "", "Upscaled", "", ""]);
    expect(images.map((i) => i.filename).slice(3)).toEqual(["low.png", "one.png"]);
    await page.close();
  });

  test("CSS toggle: sheets that the page adds stay, fields named like properties work", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/named-fields`);
    await inject(tabId, ["content/overlay-shared.js", "content/css-disabler.js"]);
    const set = (disabled) => send(tabId, { type: "CSS_SET_DISABLED", disabled });
    const formStyle = () => page.evaluate(() => document.forms[0].getAttribute("style"));
    await set(true);
    expect(await formStyle()).toBeFalsy();
    expect(await page.getAttribute("#p", "style")).toBeFalsy();
    await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("p{font-size:40px}");
      document.adoptedStyleSheets.push(sheet);
    });
    await set(false);
    expect(await formStyle()).toBe("color:red");
    expect(await page.evaluate(() => getComputedStyle(document.getElementById("p")).fontSize)).toBe(
      "40px"
    );
    await page.close();

    const html = await openOverlay("/named-fields", "html-inspector", "HTML");
    const errors = [];
    html.page.on("pageerror", (err) => errors.push(err.message));
    await html.page.hover("form", { position: { x: 2, y: 2 } });
    await expect(html.page.locator('[data-pagebench="html-inspector"]')).toContainText("form");
    expect(errors).toEqual([]);
    await html.page.close();
  });

  test("image toggle: a copy that the page made gets its picture back", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/image-toggle`);
    await inject(tabId, ["content/overlay-shared.js", "content/image-placeholders.js"]);
    await send(tabId, { type: "IMG_PH_SET_DISABLED", disabled: true });
    await page.evaluate(() => {
      const box = document.getElementById("box");
      // biome-ignore lint/correctness/noSelfAssign: writes the markup again, as page scripts do
      box.innerHTML = box.innerHTML;
    });
    await send(tabId, { type: "IMG_PH_SET_DISABLED", disabled: false });
    await expect.poll(() => page.getAttribute("#i", "src")).toBe("/icon.png");
    expect(await page.getAttribute("#i", "style")).toMatch(/^width:\s*80px;?$/);
    await page.close();
  });

  for (const [file, prefix, name] of [
    ["aria-landmarks", "ARIA", "ARIA"],
    ["box-model", "BOX", "Box Model"],
    ["contrast-checker", "CC", "Contrast"],
    ["form-inspector", "FORM", "Form"],
    ["grid-guide", "GRID", "Grid"],
    ["heading-focus", "HF", "Headings"],
    ["html-inspector", "HTML", "HTML"],
    ["image-inspector", "IMG", "Image"],
    ["link-inspector", "LINKS", "Links"],
    ["magnifier", "MAG", "Magnifier"],
    ["measure-tool", "MEASURE", "Measure"],
    ["overflow-finder", "OV", "Overflow"],
    ["touch-targets", "TT", "Touch Targets"],
    ["zindex-inspector", "ZI", "Z-Index"],
  ]) {
    test(`${name}: comes back after the page removed it`, async () => {
      const { page, enable } = await openOverlay("/blank", file, prefix);
      const host = page.locator(`[data-pagebench="${file}"]`);
      await expect(host).toHaveCount(1);
      await host.evaluate((el) => el.remove());
      const status = await enable();
      expect(status.enabled).toBe(true);
      await expect(host).toHaveCount(1);
      expect(await host.evaluate((el) => el.matches(":popover-open"))).toBe(true);
      await page.close();
    });

    test(`${name}: Esc closes the overlay`, async () => {
      const { page, get } = await openOverlay("/blank", file, prefix);
      const host = page.locator(`[data-pagebench="${file}"]`);
      await expect(host).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(host).toHaveCount(0);
      expect((await get()).enabled).toBe(false);
      await page.close();
    });
  }

  test("Esc belongs to the page first", async () => {
    const { page, tabId } = await openOverlay("/escape", "box-model", "BOX");
    const key = `box:${tabId}`;
    await ext.serviceWorker.evaluate((k) => chrome.storage.session.set({ [k]: true }), key);
    const host = page.locator('[data-pagebench="box-model"]');
    const pressIn = async (selector) => {
      await page.focus(selector);
      await page.keyboard.press("Escape");
    };
    // A form field, a handler of the page, and a handler that stops the event
    for (const selector of ["#field", "#own", "#stops"]) {
      await pressIn(selector);
      await expect(host, selector).toHaveCount(1);
    }
    // Layers that the browser or a script closes with Esc
    await page.evaluate(() => document.getElementById("modal").showModal());
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.getElementById("modal").open)).toBe(false);
    await expect(host, "modal").toHaveCount(1);
    await page.evaluate(() => document.getElementById("pop").showPopover());
    await page.keyboard.press("Escape");
    await expect(page.locator("#pop")).toBeHidden();
    await expect(host, "popover").toHaveCount(1);

    // Nothing else needs the key now. The page still gets the event.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Escape");
    await expect(host).toHaveCount(0);
    expect(await page.evaluate(() => window.escapes)).toBe(6);
    // The popup and the badge follow
    const state = () =>
      ext.serviceWorker.evaluate(async (k) => (await chrome.storage.session.get(k))[k], key);
    await expect.poll(state).toBe(false);
    await page.close();
  });

  test("HTML: C shows a short notice that the copy worked", async () => {
    const { page } = await openOverlay("/blank", "html-inspector", "HTML");
    const notice = page.locator('[data-pagebench="html-inspector"] .notice');
    await page.hover("p");
    await expect(page.locator('[data-pagebench="html-inspector"] .card')).toBeVisible();
    await expect(notice).toBeHidden();
    await page.keyboard.press("c");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveText("✓ HTML copied");
    // The card gets new content when the pointer moves, but the notice stays
    await page.mouse.move(300, 300);
    await page.hover("p");
    await expect(notice).toBeVisible();
    await expect(notice).toBeHidden();
    await page.close();
  });

  test("Measure: Esc first removes the pin, then closes the overlay", async () => {
    const { page, get } = await openOverlay("/blank", "measure-tool", "MEASURE");
    await page.click("p");
    expect((await get()).pinned).toBeTruthy();
    await page.keyboard.press("Escape");
    expect(await get()).toMatchObject({ enabled: true });
    expect((await get()).pinned).toBeFalsy();
    await page.keyboard.press("Escape");
    expect((await get()).enabled).toBe(false);
    await page.close();
  });

  test("Measure and focus order: lines meet the elements on a page with scrollbars", async () => {
    const { page, tabId } = await openOverlay("/scrollbars", "measure-tool", "MEASURE");
    // Without scrollbars that take space, this test would not find the defect
    expect(
      await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth)
    ).toBe(40);
    const lines = (selector) =>
      page.locator(selector).evaluateAll((all) =>
        all.map((line) => {
          const { left, top, right, bottom } = line.getBoundingClientRect();
          return [left, top, right, bottom].map(Math.round);
        })
      );
    // Each line has a dark and a white edge below it
    const line = "g > path:nth-child(3)";
    const measure = `[data-pagebench="measure-tool"] ${line}`;
    await page.mouse.click(70, 50);
    // The first line is the connector, from the edge of the pinned element to the other edge
    await page.mouse.move(1150, 50);
    await expect.poll(async () => (await lines(measure))[0]).toEqual([120, 50, 1100, 50]);
    await page.mouse.click(1150, 50);
    await page.mouse.move(1150, 590);
    await expect.poll(async () => (await lines(measure))[0]).toEqual([1150, 80, 1150, 560]);
    await send(tabId, { type: "MEASURE_SET_ENABLED", enabled: false });

    await inject(tabId, ["content/overlay-shared.js", "content/heading-focus.js"]);
    await send(tabId, { type: "HF_SET_ENABLED", enabled: true });
    const badges = page.locator('[data-pagebench="heading-focus"] .f-badge');
    await expect(badges).toHaveCount(3);
    const arrows = await lines(`[data-pagebench="heading-focus"] ${line}`);
    const centers = await badges.evaluateAll((all) =>
      all.map((badge) => {
        const { left, top, width, height } = badge.getBoundingClientRect();
        return [left + width / 2, top + height / 2];
      })
    );
    // From 1 to 2 the arrow is level with the badges, and from 2 to 3 it is right below them
    expect(Math.abs(arrows[0][1] - centers[0][1])).toBeLessThanOrEqual(1);
    expect(Math.abs(arrows.at(-1)[0] - centers[1][0])).toBeLessThanOrEqual(1);
    await page.close();
  });

  test("overlays leave time for a large page that changes in every frame", async () => {
    const { page } = await openOverlay("/many", "heading-focus", "HF");
    // Share of the time in which the page could not run a timer
    const busy = await page.evaluate(async () => {
      const target = document.querySelector("div");
      const startedAt = performance.now();
      let last = startedAt;
      let blocked = 0;
      while (last - startedAt < 3000) {
        target.style.opacity = String(0.5 + Math.random() / 2);
        await new Promise((done) => setTimeout(done, 10));
        const now = performance.now();
        blocked += Math.max(0, now - last - 20);
        last = now;
      }
      return blocked / (last - startedAt);
    });
    expect(busy).toBeLessThan(0.5);
    await page.close();
  });

  test.describe("Fonts audit", () => {
    const face = (family, src = "local('Arial')") =>
      `@font-face{font-family:"${family}";src:${src}}`;
    let cdn;
    let site;

    test.beforeAll(async () => {
      cdn = await startServer((req, res) => {
        // The audit sends no referrer, so only the page can load this file
        const blocked = req.url === "/page-only.css" && !req.headers.referer;
        res.writeHead(blocked ? 403 : 200, {
          "Content-Type": "text/css",
          "Cache-Control": "no-store",
        });
        res.end(
          req.url === "/nested.css"
            ? face("CdnImported")
            : `/* @import "/comment.css"; */ @import url(/nested.css); @media all{${face("CdnFont")}}`
        );
      });
      site = await startServer((req, res) => {
        if (req.url === "/import.css") {
          res.writeHead(200, { "Content-Type": "text/css" });
          res.end(face("Imported"));
          return;
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!DOCTYPE html><html lang="en"><head><title>T</title>
          <style>@import "/import.css"; ${face("Inline")} @layer x{${face("Nested")}}</style>
          ${req.url === "/" ? "" : `<link rel="stylesheet" href="${cdn.origin}${req.url}.css">`}
          </head><body><p>Text</p><script>
            document.fonts.add(new FontFace("Scripted", "local(Arial)"));
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(${JSON.stringify(face("Adopted"))});
            document.adoptedStyleSheets = [sheet];
          </script></body></html>`);
      });
    });

    test.afterAll(async () => {
      for (const s of [cdn, site]) await new Promise((done) => s.server.close(done));
    });

    async function audit(pathname, { injectFonts = true } = {}) {
      const { page, tabId } = await ext.openLive(`${site.origin}${pathname}`);
      if (injectFonts) {
        // Same mechanism as the "css" files of an extension's content scripts
        await ext.serviceWorker.evaluate(
          ({ id, css }) => chrome.scripting.insertCSS({ target: { tabId: id }, css }),
          { id: tabId, css: face("ExtensionA") + face("ExtensionB") }
        );
        await page.evaluate(
          (css) => {
            const style = document.createElement("style");
            style.textContent = css;
            document.head.append(style);
          },
          face("ExtensionStyle", "url(chrome-extension://abc/x.woff2)")
        );
      }
      const popup = await ext.openPopup(tabId);
      const result = await popup.evaluate(async (id) => {
        const { createFontsInspector } = await import("./tools/fonts.js");
        const inspector = createFontsInspector(() => {});
        await inspector.load(await chrome.tabs.get(id));
        await inspector.refresh();
        const names = (list) =>
          [...document.querySelectorAll(`#${list} .storage-key`)].map((el) => el.textContent);
        const text = (el) => document.getElementById(el).textContent;
        return {
          page: names("fonts-faces-list").sort(),
          injected: names("fonts-injected-list").sort(),
          injectedHidden: document.getElementById("fonts-injected-section").hidden,
          injectedOpen: document.getElementById("fonts-injected-section").open,
          pageCount: text("fonts-faces-count"),
          injectedCount: text("fonts-injected-count"),
          unused: text("fonts-stat-unused"),
          note: document.querySelector("#fonts-faces-list .hint-line")?.textContent ?? "",
        };
      }, tabId);
      const remaining = await page.evaluate(() =>
        [...document.fonts].map((f) => f.family.replace(/"/g, "")).sort()
      );
      await popup.close();
      await page.close();
      return { ...result, remaining };
    }

    const OWN = ["Adopted", "Imported", "Inline", "Nested", "Scripted"];
    const INJECTED = ["ExtensionA", "ExtensionB", "ExtensionStyle"];

    test("lists fonts of extensions separately and does not count them", async () => {
      const result = await audit("/");
      expect(result.page).toEqual(OWN);
      expect(result.injected).toEqual(INJECTED);
      expect(result).toMatchObject({
        injectedHidden: false,
        injectedOpen: false,
        pageCount: "5",
        injectedCount: "3",
        unused: "5",
        note: "",
      });
      // The audit does not change the fonts of the page
      expect(result.remaining).toEqual([...OWN, ...INJECTED].sort());
    });

    test("hides the group without fonts of extensions", async () => {
      const result = await audit("/", { injectFonts: false });
      expect(result.page).toEqual(OWN);
      expect(result.injectedHidden).toBe(true);
    });

    test("recognizes page fonts in stylesheets of other origins", async () => {
      const result = await audit("/fonts");
      expect(result.page).toEqual([...OWN, "CdnFont", "CdnImported"].sort());
      expect(result.injected).toEqual(INJECTED);
      expect(result.note).toBe("");
    });

    test("keeps unknown fonts in the page list if a stylesheet is not readable", async () => {
      const result = await audit("/page-only");
      expect(result.injectedHidden).toBe(true);
      expect(result.page).toEqual(expect.arrayContaining(["CdnFont", ...INJECTED]));
      expect(result.note).toContain("could not be read");
    });
  });

  test("DOM & Vitals: lists markup errors of the source and of the live page", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/markup`);
    const popup = await ext.openPopup(tabId);
    await popup.click('#dash-panel-audits [data-open-view="vitals"]');
    const rows = popup.locator("#vitals-body .header-section").nth(2);
    await expect(rows).toContainText("Invalid nesting");
    const errors = await rows.locator(".storage-static-row").allTextContents();
    expect(errors[0]).toMatch(/^Errors in the source3/);
    expect(errors[1]).toMatch(/^<div> has the attribute "class" more than once.*Line 2:20/);
    expect(errors[2]).toMatch(/^<ul> is not allowed inside <p>.*Line 2:37<ul id="list">/);
    expect(errors[3]).toMatch(/^<\/section> has no matching start tag.*Line 2:78/);
    expect(errors[4]).toMatch(/^Invalid nesting4/);
    const groups = rows.locator("details");
    expect((await groups.locator("summary .storage-key").allTextContents()).sort()).toEqual([
      "<button> is not allowed inside <a>.",
      "<div> is not allowed inside <span>.",
      "<div> is not allowed inside <ul>.",
      "<section> is not allowed inside <p>.",
    ]);

    // A click shows the element in the page
    await page.bringToFront();
    const group = groups.filter({ hasText: "<div> is not allowed inside <span>." });
    await group.evaluate((el) => el.querySelector("button").click());
    await expect(page.locator('[data-pagebench="highlight"]')).toBeVisible();
    await popup.close();
    await page.close();
  });

  const TABLE_ERRORS = [
    ["<td> is not allowed inside <div>.", "td"],
    [
      "Rows that have more or fewer columns than the other rows.",
      "tr#short · columns: 2 instead of 3",
      "tr#long · columns: 4 instead of 3",
    ],
    [
      "Cells with a rowspan that goes past the last row.",
      'th#high · rowspan="2"',
      'td · rowspan="65534"',
    ],
    [
      "Cells with a colspan that goes past the last column.",
      'td#wide · colspan="5"',
      'td · colspan="1000"',
    ],
    ["Cells that cover other cells.", "td#over"],
  ];

  const PLACES = ["a tab", "the Viewport Preview"];

  // Opens DOM & Vitals for a page in a tab, or in a phone frame of the preview
  async function openVitals(pathname, place) {
    const live = await ext.openLive(`${origin}${pathname}`);
    const { page, tabId, url } = live;
    let popup = await ext.openPopup(tabId);
    let content = page;
    if (place !== "a tab") {
      const message = { type: "VP_SET_PRESET", presetId: "phone-std", tabId, url };
      await popup.evaluate((m) => chrome.runtime.sendMessage(m), message);
      await page.waitForURL(/preview\/preview\.html/);
      content = page.frameLocator("#preview-frame");
      await expect(content.locator("body > *").first()).toBeAttached();
      await popup.close();
      popup = await ext.openPopup(tabId);
    }
    await popup.click("#dash-tab-audits");
    await popup.click('#dash-panel-audits [data-open-view="vitals"]');
    const section = (index) => popup.locator("#vitals-body .header-section").nth(index);
    return { page, popup, content, section };
  }

  // The table "responsive" has rows and cells only for small or only for large screens
  for (const place of PLACES) {
    test(`DOM & Vitals: lists cells and rows that do not fit in their table in ${place}`, async () => {
      const { page, popup, content, section } = await openVitals("/tables", place);
      const rows = section(2);
      const groups = rows.locator("details");
      await expect(rows).toContainText("Table structure7");
      const texts = await groups.evaluateAll((list) =>
        list.map((el) => [
          el.querySelector(".storage-key").textContent,
          ...Array.from(el.querySelectorAll("button"), (button) => button.textContent.trim()),
        ])
      );
      expect(texts).toEqual(TABLE_ERRORS);

      // A click shows the row in the page
      await page.bringToFront();
      const group = groups.filter({ hasText: "Rows that have more" });
      await group.evaluate((el) => el.querySelector("button").click());
      await expect(content.locator('[data-pagebench="highlight"]')).toBeVisible();
      await popup.close();
      await page.close();
    });

    test(`DOM & Vitals: lists the scripts and styles in ${place}`, async () => {
      const { page, popup, section } = await openVitals("/assets", place);
      const rows = section(3).locator("details.storage-row");
      await expect(rows).toHaveCount(5);
      const texts = await rows.evaluateAll((list) =>
        list.map((el) => [
          `${el.querySelector(".storage-key").textContent}: ${el.querySelector(".storage-meta").textContent}`,
          ...Array.from(el.querySelectorAll("li"), (li) =>
            Array.from(li.children, (part) => part.textContent.trim()).join(" | ")
          ),
        ])
      );
      expect(texts).toEqual([
        ["Head blocking: 1 script", "/assets/block.js | 16 B · <head>"],
        [
          "External scripts: 4 scripts · defer: 1 · async: 1 · module: 0",
          "/assets/block.js | Blocking 16 B · <head>",
          "/assets/defer.js | defer 16 B · <head>",
          "/assets/gone.js | async Error 404 <head>",
          "/assets/late.js | 16 B · <body>",
        ],
        [
          "Inline scripts: 3 scripts · 164 B",
          "window.first = 1; | 17 B · <head>",
          "window.second = 2; | module 18 B · <body>",
          'const style = document.head.appendChild(document.createElement("style")); style.sheet.insertRule("p { color: red }"); | 129 B · <body>',
        ],
        [
          "Stylesheets: 2 external · 2 inline (19 B)",
          "/assets/main.css | 16 B · <head>",
          '/assets/print.css | 16 B · <head> · media="print"',
          "h1 { color: green } | 19 B · <head>",
          "<style> | rules from a script: 1 · <head>",
        ],
        ["Preload hints: 2", "/assets/late.js | script 16 B", "/assets/b.svg | image 16 B"],
      ]);
      // Each row that opens has an arrow, and the other rows have none
      const arrows = popup.locator("#vitals-body .storage-summary .storage-name > .chevron");
      await expect(arrows).toHaveCount(await popup.locator("#vitals-body .storage-row").count());
      await expect(popup.locator("#vitals-body .storage-static-row .chevron")).toHaveCount(0);

      // Only the row with a problem is open
      const isOpen = await rows.evaluateAll((list) => list.map((el) => el.open));
      expect(isOpen).toEqual([true, false, false, false, false]);
      await popup.close();
      await page.close();
    });
  }

  test("DOM & Vitals: does not send a form again to read the source", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/form`);
    await page.click("button");
    await page.waitForLoadState();
    const popup = await ext.openPopup(tabId);
    requests.length = 0;
    await popup.click('#dash-panel-audits [data-open-view="vitals"]');
    const body = popup.locator("#vitals-body");
    await expect(body).toContainText("The page is the result of a sent form");
    await expect(body).toContainText("Invalid nesting");
    expect(requests).toEqual([]);
    await popup.close();
    await page.close();
  });

  test("popup: SVG files show a notice, XHTML pages work", async () => {
    const svg = await ext.openLive(`${origin}/drawing.svg`);
    const popup = await ext.openPopup(svg.tabId);
    await expect(popup.locator("#restricted-banner")).toContainText("not an HTML page");
    await popup.click("#dash-tab-overlays");
    await expect(popup.locator('[data-toggle-overlay="aria"]')).toBeDisabled();
    await popup.close();
    await svg.page.close();

    const xhtml = await ext.openLive(`${origin}/page.xhtml`);
    const popup2 = await ext.openPopup(xhtml.tabId);
    await expect(popup2.locator("#host-pill")).toBeVisible();
    await expect(popup2.locator("#restricted-banner")).toBeHidden();
    await popup2.close();
    await inject(xhtml.tabId, ["content/overlay-shared.js", "content/aria-landmarks.js"]);
    const status = await send(xhtml.tabId, { type: "ARIA_SET_ENABLED", enabled: true });
    expect(status.landmarks.map((l) => l.role)).toEqual(["main"]);
    await xhtml.page.close();
  });
});
