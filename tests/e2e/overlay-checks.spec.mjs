// Checks that the page overlays report, with pages that contain the fault and pages that do not.
import zlib from "node:zlib";
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

// A black PNG with one bit per pixel
function makePng(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 1;
  const pixels = Buffer.alloc((Math.ceil(width / 8) + 1) * height);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const LONG = "This text is much too long for its box, so nobody can read the rest of it";

const PAGES = {
  "/contrast": `<style>
      body { background: #fff } input, select, textarea { background: #fff; color: #111; border: 1px solid }
      #ph::placeholder { color: #ddd } #value { color: #ccc } #hidden { color: transparent }
    </style>
    <input id="ph" placeholder="Your mail"><input id="value" value="private-value">
    <input id="good" placeholder="Good" value="x"><input id="hidden" value="y">
    <input type="submit" value="Send" style="color:#eee;background:#fff"><input type="checkbox">
    <select style="color:#bbb"><option>One</option></select><p style="color:#888">Grey text</p>`,
  // The id of a text starts with "over" if an image is behind it
  "/backgrounds": `<style>
      body { margin: 0; color: #ccc; background: url(/i/10x50.png) repeat-x 0 0 } p { margin: 0; line-height: 20px }
      .strip { height: 400px; background: url(/i/1x100.png) repeat-x 0 100%; position: relative }
      .strip p { position: absolute } .icon { padding: 0 30px; background: url(/i/16x16.png) no-repeat }
      .line { background: linear-gradient(red, red) no-repeat 0 100% / 100% 2px }
      .two { padding-left: 40px; background: url("/i/16x16.png?a,b)") no-repeat 0 0, url(/i/20x20.png) no-repeat 20px 0 }
      .aside { position: absolute; inset: 0; z-index: -1; background: url(/i/1x100.png) repeat-x 0 100% }
    </style>
    <p id="over-body" style="height:100px">Top of the page</p>
    <div class="strip"><p id="above">Above the strip</p><p id="over-strip" style="bottom:10px">On the strip</p></div>
    <p class="icon" id="left">Icon on the left</p>
    <p class="icon" id="right" style="background-position:right 8px center">Icon on the right</p>
    <p class="icon" id="over-icon" style="padding:0">Icon under the text</p>
    <p class="icon" id="over-contain" style="padding:0;height:80px;background-size:contain">Contain</p>
    <p class="line" id="underline">Underline</p><p class="two" id="two">Two icons</p>
    <p id="over-cover" style="background:url(/i/9x9.png) 0 0 / cover no-repeat">Cover</p>
    <p id="over-gradient" style="background:linear-gradient(#fff, #eee)">Gradient</p>
    <p id="over-missing" style="background:url(/missing.png) no-repeat">Unknown size</p>
    <div style="position:relative;height:300px;z-index:0"><div class="aside"></div>
      <p id="beside">Above a layer</p><p id="over-layer" style="margin-top:240px">On a layer</p></div>`,
  "/forms": `
    <form method="get" action="/send">
      <label>Mail <input name="mail" autocomplete="emial"></label>
      <label>City <input autocomplete="shipping address-level2"></label>
      <label>File <input type="file" name="file"></label>
      <label>Secret <input type="password" name="pw" autocomplete="current-password webauthn"></label>
      <label><input type="radio" name="r" value="1">A</label>
      <label><input type="radio" name="r" value="2">B</label><button>Send</button>
    </form>
    <form method="post" enctype="multipart/form-data" action="/send">
      <fieldset><legend>Size</legend>
        <label><input type="radio" name="s" value="1">S</label>
        <label><input type="radio" name="s" value="2">M</label>
      </fieldset>
      <label>File <input type="file" name="file2"></label>
      <label>Tel <input name="tel" autocomplete="section-a home tel-national"></label>
      <label>Off <input name="off" autocomplete="off"></label>
      <label>Secret <input type="password" name="pw2" autocomplete="new-password"></label>
    </form>
    <form><label>Script <input></label></form>`,
  // A trap for spam bots, a hidden field that the keyboard reaches, and a field without a label
  "/honeypot": `<form>
      <div style="position:absolute;left:-9999px" aria-hidden="true" tabindex="-1">
        <input name="trap" tabindex="-1"></div>
      <div aria-hidden="true"><input name="reachable"></div>
      <input name="skipped" tabindex="-1"><input name="real"></form>`,
  "/covered": `<style>
      body { margin: 0; background: url(/i/5x150.png) repeat-x } div { position: absolute; width: 100px; height: 40px }
      #white { left: 100px; top: 20px; background: #fff } #clear { left: 220px; top: 20px; background: #fff8 }
      #unseen { left: 100px; top: 80px; background: #fff; opacity: 0 }
      #icon { left: 100px; top: 200px; width: 200px; background: #fff url(/i/16x16.png) no-repeat right 10px center }
      #fit { left: 100px; top: 260px; background: url(/i/20x20.png) center / contain no-repeat }
      #behind { left: 100px; top: 320px } #front { left: 100px; top: 320px; background: #fff }
    </style><p style="height:1200px"></p><div id="white">Text</div><div id="clear">Text</div><div id="unseen"></div>
    <div id="icon"></div><div id="fit"></div><img id="behind" class="behind" src="/i/100x40.png" alt="" style="position:absolute">
    <div id="front"></div>`,
  "/hidden-parts": `<style>
      body { margin: 0; height: 700px } main > * { position: absolute; left: 20px; width: 200px; height: 40px; margin: 0 }
      i { background: #fff } .bar { position: fixed }
    </style><main>
    <p style="top:20px">Free text</p><a href="/free" style="top:80px">Free link</a>
    <input name="free" style="top:140px">
    <p style="top:200px">Hidden text</p><i style="top:200px"></i>
    <a href="/hidden" style="top:260px">Hidden link</a><i style="top:260px"></i>
    <input name="hidden" style="top:320px"><i class="bar" style="top:320px"></i>
    <p style="top:380px">Under glass</p><i style="top:380px;background:#fff8"></i>
    <a href="/icon" style="top:440px">Icon<i style="position:absolute;inset:0 0 0 100px"></i></a>
    <div style="top:500px"><input type="checkbox" name="custom" style="position:absolute;inset:0;margin:0;width:200px;height:40px"><i style="position:absolute;inset:0"></i></div>
        <div style="top:560px;background:#fff"><a href="/outside"><b style="position:absolute;inset:0"></b></a></div>
    </main>`,
  "/reasons": `<style>body { margin: 0 } a { position: absolute; width: 50px; height: 30px }</style>
    <a href="#a" style="left:60px;top:60px"></a>
    <a href="#b" style="left:150px;top:120px"></a><a href="#c" style="left:180px;top:120px">Near</a>
    <a href="#d" style="right:0;top:180px"></a>
    <a href="#e" style="left:10px;top:240px"></a><a href="#f" style="left:40px;top:240px">Near</a>
    <div aria-hidden="true"><a href="#g" style="left:180px;top:300px" tabindex="3">Long</a></div>`,
  "/focus": `
    <a href="#main" style="position:absolute;left:-9999px">Skip</a>
    <h2>Menu</h2><h1>Title</h1>
        <style>.menu { position: absolute; opacity: 0 } .menu:focus-within { opacity: 1 }</style>
    <div style="opacity:0;pointer-events:none;position:fixed"><p>Dialog</p><button>Ghost</button></div>
    <div class="menu"><button>Opens on focus</button></div><div style="opacity:0"><button>Fades in later</button></div>
    <button id="nameless"></button><button><img alt="Search" src="/a.png"></button>
    <input placeholder="Mail"><div tabindex="0">Box</div>
    <style>.b { width: 200px; height: 40px; position: relative } .b button { position: absolute; left: 500px }</style>
    <div class="b" style="overflow:clip"><button>Clipped</button></div>
    <div class="b" style="overflow:hidden"><button>Next slide</button></div>
    <div class="b" style="overflow:hidden"><button style="left:-500px">Previous slide</button></div>
    <div class="b" style="overflow:auto"><button>Scrolled</button></div>
    <div style="overflow:hidden;height:0"><button>Collapsed</button></div>`,
  "/targets": `<style>span { display: inline-block; width: 14px; height: 14px }</style>
    <div role="tablist"><span role="tab" tabindex="0">1</span><span role="tab">2</span></div>`,
  "/layers": `<style>
      .static { z-index: 50 } .context { position: relative; z-index: 1 }
      .high { position: relative; z-index: 9999 } .flex { display: flex } .item { z-index: 3 }
      #free { position: relative; z-index: 500 }
    </style>
    <p class="static">No effect</p><div class="context"><div class="high">High</div></div>
    <div class="flex"><p class="item">Item</p></div><p id="free">Free</p>`,
  "/cut": `<style>
      div { width: 120px } .cut { height: 20px; overflow: hidden } .line { white-space: nowrap; overflow: hidden }
      .dots { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
      .tight { height: 16px; line-height: 20px; overflow: hidden } .logo { overflow: hidden; text-indent: -999px }
      .wrap { overflow: hidden } .sticky { position: sticky; top: 0 } .none { position: sticky }
      .box { height: 60px; overflow: auto }
    </style>
    <div class="cut">${LONG}</div><div class="line">${LONG}</div><div class="dots">${LONG}</div>
    <div class="tight">Tight</div><div class="logo">Logo</div>
    <div class="wrap"><p class="sticky" id="broken">Sticky</p></div><p class="none">None</p>
    <p class="sticky" id="works">Works</p>
    <div class="box"><p class="sticky" id="inbox">Box</p><p style="height:300px"></p></div>`,
  "/images": `<style>body { margin: 0 } .fixed { width: 300px; height: 200px } .fixed img { width: 100% }</style>
    <img id="lazy" loading="lazy" src="/i/600x400.png" width="600" height="400" alt="Lazy">
    <img id="sizes" srcset="/i/400x200.png 400w, /i/2000x1000.png 2000w" sizes="1300px" width="200" height="100" alt="Sizes">
    <img id="right" srcset="/i/400x200.png 400w, /i/2000x1000.png 2000w" sizes="200px" width="200" height="100" alt="Right">
    <img id="nodims" src="/i/310x210.png" alt="No dimensions"><div class="fixed"><img id="boxed" src="/i/320x220.png" alt="Boxed"></div>
    <div style="height:3000px"></div>
    <img id="far" src="/i/330x230.png" width="330" height="230" alt="Far">
    <img id="farlazy" loading="lazy" src="/i/340x240.png" width="340" height="240" alt="Far lazy">`,
  "/landmarks": `<a href="#c">Skip to content</a><header><p>Header</p></header>
    <nav aria-label="Main">Nav</nav><div class="promo"><p>Lonely text</p><p>More</p></div>
    <div role="dialog" aria-label="Cookies">Cookies</div><p aria-live="polite">Saved</p>
    <div><section aria-label="Offers">Offers</section> </div>`,
  "/landmarks-good": "<header>Header</header><main><p>Text</p></main><footer>Footer</footer>",
  "/links": `
    <a href="/ok">Good page</a> <a href="/missing">Missing page</a> <a href="/missing#part">Same page</a>
    <a href="/forbidden">Forbidden page</a> <a href="/only-get">Only GET</a> <a href="/moved">Moved page</a>
    <a href="/logout">Logout</a> <a href="/ok?1">Click here!</a> <a href="/ok?2">Mehr erfahren</a>
    <a href="/ok?3" aria-label="Contact">Write to us</a>
    <a href="/ok?4" aria-label="Read the news of today">The news</a>
    <a href="/ok?5" aria-label="Close">×</a><a href="#here" id="here">Here on this page</a>`,
  "/box": `<style>body { margin: 0 } .c { width: 320px } .c > * { height: 40px; margin: 0 }
      #flex { display: flex; gap: 20px } #flex > * { flex: 1 }
      #grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 30px } #block { height: 40px }
    </style>
    <div class="c" id="flex"><p>1</p><p>2</p><p>3</p></div>
    <div class="c" id="grid"><p>1</p><p>2</p><p>3</p><p>4</p></div><div class="c" id="block">Text</div>`,
  "/selector": `<main id="content"><ul><li>1</li><li class="x">2</li></ul></main><p>Text</p>`,
  "/colors": `<style>body { margin: 0; display: flex } div { width: 300px; height: 600px }</style>
    <div style="background:#000"></div><div style="background:#767676"></div>`,
};

test.describe("Checks of the page overlays", () => {
  let server;
  let origin;
  let ext;
  let requests = [];

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((req, res) => {
      const { pathname } = new URL(req.url, "http://127.0.0.1");
      requests.push({ method: req.method, url: req.url, cookie: req.headers.cookie ?? "" });
      const image = /^\/i\/(\d+)x(\d+)\.png$/.exec(pathname);
      if (image || pathname === "/a.png") {
        res.writeHead(200, { "Content-Type": "image/png" });
        return res.end(makePng(Number(image?.[1] ?? 9), Number(image?.[2] ?? 9)));
      }
      if (pathname === "/moved") return res.writeHead(301, { Location: "/ok" }).end();
      if (pathname === "/forbidden") return res.writeHead(403).end();
      if (pathname === "/only-get" && req.method === "HEAD") return res.writeHead(404).end();
      const known =
        PAGES[pathname] ?? (/^\/(?:ok|only-get|logout)$/.test(pathname) ? "Page" : null);
      res.writeHead(known ? 200 : 404, {
        "Content-Type": "text/html; charset=utf-8",
        "Set-Cookie": "session=1",
      });
      res.end(
        `<!DOCTYPE html><html lang="en"><meta name="viewport" content="width=device-width"><title>T</title><body>${known}</body></html>`
      );
    }));
    ext = await launchExtension();
    await ext.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  });

  test.afterAll(async () => {
    await ext?.context.close();
    await new Promise((done) => server.close(done));
  });

  const send = (tabId, message) =>
    ext.serviceWorker.evaluate(([id, m]) => chrome.tabs.sendMessage(id, m), [tabId, message]);

  async function openOverlay(url, file, prefix) {
    const live = await ext.openLive(url.startsWith("http") ? url : `${origin}${url}`);
    await live.page.bringToFront();
    await ext.serviceWorker.evaluate(
      ([id, files]) => chrome.scripting.executeScript({ target: { tabId: id }, files }),
      [live.tabId, ["content/overlay-shared.js", `content/${file}.js`]]
    );
    const status = await send(live.tabId, { type: `${prefix}_SET_ENABLED`, enabled: true });
    return { ...live, status };
  }

  test("Contrast: text of fields, placeholders, and buttons, with a better color", async () => {
    const { page, status } = await openOverlay("/contrast", "contrast-checker", "CC");
    const found = status.issues.map(
      ({ tag, text, isFieldText }) => `${tag}:${text}:${isFieldText}`
    );
    expect(found.sort()).toEqual([
      "input::true",
      "input:Send:false",
      "input:Your mail:false",
      "p:Grey text:false",
      "select::true",
    ]);
    expect(JSON.stringify(status)).not.toContain("private-value");
    const grey = status.issues.find(({ tag }) => tag === "p");
    expect(grey.suggestion.ratio).toBeGreaterThanOrEqual(4.5);
    expect(grey.suggestion.ratio).toBeLessThan(4.8);

    await page.locator("#ph").hover();
    const card = page.locator('[data-pagebench="contrast-checker"] .card');
    await expect(card).toContainText("AA Fail");
    await expect(card).toContainText("Passes AA");
    await page.close();
  });

  test("Contrast: only images that are really behind the text make a result uncertain", async () => {
    const { page, status } = await openOverlay("/backgrounds", "contrast-checker", "CC");
    const ids = await page
      .locator("p")
      .evaluateAll((list) => list.map((el) => [el.textContent, el.id]));
    const idOf = new Map(ids);
    expect(status.issues).toHaveLength(ids.length);
    for (const { text, hasBgImage } of status.issues) {
      const id = idOf.get(text);
      expect([id, hasBgImage]).toEqual([id, id.startsWith("over")]);
    }

    const note = page.locator('[data-pagebench="contrast-checker"] .note');
    await page.locator("#over-strip").hover();
    await expect(note).toHaveCount(1);
    await page.locator("#above").hover();
    await expect(note).toHaveCount(0);
    await page.close();
  });
  test("Forms: autocomplete values, groups, and problems when the form is sent", async () => {
    const { page, status } = await openOverlay("/forms", "form-inspector", "FORM");
    const issues = status.controls.map(({ name, type, issues: list }) => [
      `${name}/${type}`,
      ...list.map(({ label, level }) => `${label} (${level})`),
    ]);
    expect(issues.filter((row) => row.length > 1)).toEqual([
      ["mail/text", "Unknown autocomplete (warn)"],
      ["(unnamed)/text", "No name attribute (warn)"],
      ["file/file", "File is not sent (warn)"],
      ["pw/password", "Password in the URL (warn)"],
      ["r/radio", "Group without a name (warn)"],
      // Without "action", a script probably sends the form
      ["(unnamed)/text", "No name attribute (info)"],
    ]);
    expect(status.stats.issues).toBe(5);
    await page.close();
  });

  test("Forms: fields that are hidden from everyone are not in the list", async () => {
    const { page, status } = await openOverlay("/honeypot", "form-inspector", "FORM");
    expect(
      status.controls.map(({ name, issues }) => [name, ...issues.map(({ label }) => label)])
    ).toEqual([
      ["reachable", "Missing label"],
      ["skipped", "Missing label"],
      ["real", "Missing label"],
    ]);
    expect(status.stats.pending).toBe(0);
    await page.close();
  });

  test("Headings & Focus: invisible and unnamed stops, first heading", async () => {
    const { page, tabId, status } = await openOverlay("/focus", "heading-focus", "HF");
    const warnings = status.focusStops
      .filter(({ warning }) => warning)
      .map(({ label, warning }) => `${label}: ${warning}`);
    expect(warnings).toEqual([
      "Ghost: invisible",
      ": No name",
      "Clipped: invisible",
      "Previous slide: invisible",
      "Collapsed: invisible",
    ]);
    const popup = await ext.openPopup(tabId);
    await popup.click("#dash-tab-overlays");
    await popup.evaluate(() => document.querySelector('[data-open-view="hf"]').click());
    await expect(popup.locator("#hf-first-heading")).toContainText("first heading is an h2");
    await popup.close();
    await page.close();
  });

  test("Touch Targets: tabs and other custom controls", async () => {
    const { page, status } = await openOverlay("/targets", "touch-targets", "TT");
    expect(status.items.map(({ w, h }) => `${w}x${h}`)).toEqual(["14x14", "14x14"]);
    await page.close();
  });

  test("Z-Index: values without an effect or inside a lower layer", async () => {
    const { page, status } = await openOverlay("/layers", "zindex-inspector", "ZI");
    const byName = Object.fromEntries(status.items.map((item) => [item.selector, item]));
    expect(byName["p.static"]).toMatchObject({ hasNoEffect: true, zLabel: "50", hasZ: false });
    expect(byName["div.high"]).toMatchObject({
      limit: 1,
      parent: { selector: "div.context", z: 1 },
    });
    expect(byName["p.item"]).toMatchObject({ hasZ: true, hasNoEffect: false, limit: null });
    expect(byName["p#free"]).toMatchObject({ limit: null, parent: null });
    expect(status.stats).toMatchObject({ noEffect: 1, z: 4 });
    await page.close();
  });

  test("Overflow: text that is cut off and sticky without an effect", async () => {
    const { page, status } = await openOverlay("/cut", "overflow-finder", "OV");
    const found = status.items
      .filter(({ kind }) => kind === "cut" || kind === "sticky")
      .map(({ selector, kind, label }) =>
        `${kind} ${selector} ${kind === "sticky" ? label : ""}`.trim()
      );
    expect(found.sort()).toEqual([
      "cut div.cut",
      "cut div.line",
      "sticky p#broken.sticky overflow of div.wrap",
      "sticky p.none no top or bottom",
    ]);
    await page.close();
  });

  // The first line of the card at some points of the page "/hidden-parts". An empty text means that
  // there is no card, because something with a solid background covers the element.
  const HIDDEN_PARTS = [
    ["contrast-checker", "CC", "contrast", { 40: true, 220: false, 400: true }],
    ["link-inspector", "LINKS", "links", { 100: true, 280: false, 460: true, 580: true }],
    ["form-inspector", "FORM", "forms", { 160: true, 340: false, 520: true }],
  ];
  const checkHiddenParts = async (page, content, name, points) => {
    const card = content.locator(`[data-pagebench="${name}"] .card`);
    for (const [y, isVisible] of Object.entries(points)) {
      await content.locator("body").hover({ position: { x: 300, y: 10 }, force: true });
      await expect(card).toBeHidden();
      await content.locator("body").hover({ position: { x: 150, y: Number(y) }, force: true });
      await expect(card, `${name} at ${y}`).toBeVisible({ visible: isVisible });
    }
    await page.mouse.move(0, 0);
  };

  for (const [name, prefix, , points] of HIDDEN_PARTS) {
    test(`${name}: no card for an element that something covers`, async () => {
      const { page } = await openOverlay("/hidden-parts", name, prefix);
      await checkHiddenParts(page, page, name, points);
      await page.close();
    });
  }
  // Moves the pointer over the page "/covered" and checks the frame of the Image Inspector
  const checkFrames = async (page, content) => {
    const overlay = content.locator('[data-pagebench="image-inspector"]');
    const width = await content.locator("html").evaluate((el) => el.clientWidth);
    const strip = [0, 0, width, 150];
    for (const [name, x, y, frame] of [
      ["page", 50, 50, strip],
      ["white", 150, 40, null],
      ["clear", 270, 40, strip],
      ["unseen", 150, 100, strip],
      ["icon", 150, 220, [274, 212, 16, 16]],
      ["fit", 150, 280, [130, 260, 40, 40]],
      ["front", 150, 340, null],
    ]) {
      await content.locator("p").hover({ position: { x, y }, force: true });
      const readFrame = () =>
        overlay.locator(".outline").evaluate((el) => {
          if (el.hidden) return null;
          const box = el.getBoundingClientRect();
          return [box.left, box.top, box.width, box.height].map(Math.round);
        });
      await expect.poll(readFrame, { message: name }).toEqual(frame);
      await expect(overlay.locator(".card")).toBeVisible({ visible: frame !== null });
    }
    await page.mouse.move(0, 0);
  };

  test("Images: no frame for a covered image, and only the drawn part of a background", async () => {
    const { page, status } = await openOverlay("/covered", "image-inspector", "IMG");
    await checkFrames(page, page);
    const { images } = status;
    const size = (name) => {
      const { renderedW, renderedH } = images.find(({ filename }) => filename === name);
      return [renderedW, renderedH];
    };
    expect(size("16x16.png")).toEqual([16, 16]);
    expect(size("20x20.png")).toEqual([40, 40]);
    await page.close();
  });
  test("Images: loading, sizes, and dimensions", async () => {
    const { page, status } = await openOverlay("/images", "image-inspector", "IMG");
    const ids = await page.locator("img").evaluateAll((list) => list.map((img) => img.id));
    const hints = status.images.map(({ hints: list }, i) => [ids[i], ...list.map((h) => h.label)]);
    expect(hints.filter((row) => row.length > 1)).toEqual([
      ["lazy", "Lazy in first view"],
      ["sizes", "Wrong sizes"],
      ["nodims", "No dimensions"],
      ["far", "Not lazy"],
    ]);
    await page.close();
  });

  test("Landmarks: no main and text outside of all landmarks", async () => {
    const { page, tabId, status } = await openOverlay("/landmarks", "aria-landmarks", "ARIA");
    expect(status.missingMain).toBe(true);
    expect(status.outside.map(({ selector, text }) => `${selector}: ${text}`)).toEqual([
      "div.promo: Lonely text More",
    ]);
    const popup = await ext.openPopup(tabId);
    await popup.click("#dash-tab-overlays");
    await popup.evaluate(() => document.querySelector('[data-open-view="aria"]').click());
    await expect(popup.locator("#aria-missing-main")).toBeVisible();
    await expect(popup.locator("#aria-list")).toContainText("Outside landmarks");
    await popup.close();
    await page.close();

    const good = await openOverlay("/landmarks-good", "aria-landmarks", "ARIA");
    expect(good.status).toMatchObject({ missingMain: false, outside: [] });
    await good.page.close();
  });

  test("Links: vague text, labels, and http on a secure page", async () => {
    const { page, status } = await openOverlay("/links", "link-inspector", "LINKS");
    const found = status.links.filter(({ issues }) => issues.length > 0);
    expect(found.map(({ text, issues }) => [text, ...issues])).toEqual([
      ["Click here!", "Vague text"],
      ["Mehr erfahren", "Vague text"],
      ["Contact", "Label differs from text"],
    ]);
    await page.close();

    await ext.context.route("https://secure.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<a href="http://a.test/x">Old address</a><a href="https://a.test/y">New address</a>',
      })
    );
    const secure = await openOverlay("https://secure.test/", "link-inspector", "LINKS");
    expect(secure.status.links.map(({ issues }) => issues)).toEqual([["Insecure http"], []]);
    await secure.page.close();
  });

  test("Links: the check for broken links runs only after a click and without cookies", async () => {
    const { page, tabId } = await openOverlay("/links", "link-inspector", "LINKS");
    requests = [];
    const popup = await ext.openPopup(tabId);
    await popup.click("#dash-tab-overlays");
    await popup.evaluate(() => document.querySelector('[data-open-view="links"]').click());
    await expect(popup.locator("#links-check-status")).toHaveText("Links are not checked yet.");
    expect(requests).toEqual([]);

    await popup.click("#links-check-btn");
    // /ok with five different queries, /only-get, and /moved
    await expect(popup.locator("#links-check-status")).toHaveText(
      "Broken: 1 · OK: 8 · No clear answer: 1 · Left out: 1"
    );
    await expect(popup.locator("#links-check-btn")).toHaveText("Check for broken links");
    const broken = popup.locator("#links-list li").filter({ hasText: "HTTP 404" });
    await expect(broken).toHaveCount(2);
    expect(requests.every(({ cookie }) => cookie === "")).toBe(true);
    expect(requests.some(({ url }) => url.includes("logout"))).toBe(false);
    expect(
      requests.filter(({ url, method }) => url === "/missing" && method === "HEAD")
    ).toHaveLength(1);
    await popup.close();

    // The result stays on the page
    await page.locator('a[href="/missing"]').hover();
    await expect(page.locator('[data-pagebench="link-inspector"] .card')).toContainText("HTTP 404");
    await page.close();
  });

  test("Box Model: gaps of flex and grid containers", async () => {
    const { page } = await openOverlay("/box", "box-model", "BOX");
    const gaps = async (id, position) => {
      await page.locator(id).hover({ position });
      await expect(page.locator('[data-pagebench="box-model"] .sel')).toContainText(id.slice(1));
      return page.locator('[data-pagebench="box-model"] .b-gap').evaluateAll((list) =>
        list.map((el) => {
          const { left, top, width, height } = el.getBoundingClientRect();
          return [left, top, width, height].map(Math.round);
        })
      );
    };
    const flex = await gaps("#flex", { x: 100, y: 20 });
    expect(flex).toEqual([
      [93, 0, 20, 40],
      [207, 0, 20, 40],
    ]);
    expect(await gaps("#grid", { x: 160, y: 20 })).toEqual([
      [145, 40, 30, 90],
      [0, 80, 320, 10],
    ]);
    expect(await gaps("#block", { x: 160, y: 20 })).toEqual([]);
    await page.close();
  });

  test("Cards fit in a narrow window and have row names of the same size", async () => {
    for (const [path, tool, prefix, target] of [
      ["/box", "box-model", "BOX", "#block"],
      ["/contrast", "contrast-checker", "CC", "p"],
      ["/forms", "form-inspector", "FORM", "input"],
      ["/images", "image-inspector", "IMG", "#nodims"],
      ["/links", "link-inspector", "LINKS", "a"],
      ["/selector", "html-inspector", "HTML", "p"],
    ]) {
      const { page } = await openOverlay(path, tool, prefix);
      await page.addStyleTag({ content: "body { min-height: 3000px }" });
      await page.setViewportSize({ width: 340, height: 700 });
      const card = page.locator(`[data-pagebench="${tool}"] .card`);
      await page.mouse.move(1, 690);
      await page.locator(target).first().hover();
      await expect(card).toBeVisible();
      const { left, right, visibleWidth, keySizes } = await card.evaluate((el) => ({
        left: el.getBoundingClientRect().left,
        right: el.getBoundingClientRect().right,
        visibleWidth: document.documentElement.clientWidth,
        keySizes: [...el.querySelectorAll(".k")].map((key) => getComputedStyle(key).fontSize),
      }));
      expect(visibleWidth, "the page has a scrollbar").toBeLessThan(340);
      expect.soft(left, tool).toBeGreaterThanOrEqual(8);
      expect.soft(right, tool).toBeLessThanOrEqual(visibleWidth - 8);
      expect.soft([...new Set(keySizes)], tool).toEqual(prefix === "HTML" ? [] : ["13px"]);
      await page.close();
    }
  });
  test("HTML Inspector: S copies a selector for the element", async () => {
    const { page } = await openOverlay("/selector", "html-inspector", "HTML");
    await page.locator("li.x").hover();
    await expect(page.locator('[data-pagebench="html-inspector"] .card')).toBeVisible();
    await page.keyboard.press("s");
    await expect(page.locator('[data-pagebench="html-inspector"] .notice')).toHaveText(
      "✓ Selector copied"
    );
    const selector = await page.evaluate(() => navigator.clipboard.readText());
    expect(selector).toBe("li:nth-of-type(2)");
    expect(await page.locator(selector).textContent()).toBe("2");
    await page.close();
  });

  test("Magnifier: P keeps a color and shows its contrast", async () => {
    const { page, tabId } = await openOverlay("/colors", "magnifier", "MAG");
    // The worker takes a picture only for a tab with an active Magnifier
    await ext.serviceWorker.evaluate(
      (id) => chrome.storage.session.set({ [`magnifier:${id}`]: true }),
      tabId
    );
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    const status = () => send(tabId, { type: "MAG_GET_STATUS" });
    await expect(async () => {
      await page.mouse.move(150, 300);
      await page.mouse.move(151, 300);
      await page.keyboard.press("p");
      expect((await status()).keptHex).toBe("#000000");
    }).toPass({ timeout: 8000 });
    await page.mouse.move(450, 300);
    await expect.poll(async () => (await status()).ratio).toBe(4.62);
    await page.keyboard.press("p");
    await expect.poll(async () => (await status()).keptHex).toBe("");
    await page.close();
  });

  test.describe("in the Viewport Preview", () => {
    // Opens the page in a phone frame and turns the overlay on in the popup, as a user does
    async function openInPreview(url, tool, prefix, toggle = tool) {
      const live = await ext.openLive(url.startsWith("http") ? url : `${origin}${url}`);
      const { tabId, page } = live;
      const start = await ext.openPopup(tabId);
      const reply = await start.evaluate((m) => chrome.runtime.sendMessage(m), {
        type: "VP_SET_PRESET",
        presetId: "phone-std",
        tabId,
        url: live.url,
      });
      expect(reply?.ok).toBe(true);
      await start.close();
      await page.waitForURL(/preview\/preview\.html/);
      const frame = page.frameLocator("#preview-frame");
      await expect(frame.locator("body > *").first()).toBeAttached();

      const popup = await ext.openPopup(tabId);
      await popup.click("#dash-tab-overlays");
      await popup.evaluate((t) => document.getElementById(`toggle-${t}-detail`).click(), toggle);
      const getStatus = () =>
        ext.serviceWorker.evaluate(
          async ([id, type]) => {
            const { [`vp:${id}`]: preview } = await chrome.storage.session.get(`vp:${id}`);
            const { frameId } = preview;
            return chrome.tabs.sendMessage(id, { type }, { frameId }).catch(() => null);
          },
          [tabId, `${prefix}_GET_STATUS`]
        );
      await expect.poll(async () => (await getStatus())?.enabled).toBe(true);
      // The popup locks the button for the details while an overlay switches on
      await expect(popup.locator(`#toggle-${toggle}-detail`)).toBeEnabled();
      await popup.evaluate((t) => document.querySelector(`[data-open-view="${t}"]`).click(), tool);
      const close = async () => {
        await popup.close();
        await page.close();
      };
      return { ...live, frame, popup, getStatus, close, status: await getStatus() };
    }

    const flagged = (list, name) =>
      list
        .filter((item) => item.issues.length > 0)
        .map((item) => [name(item), ...item.issues.map((i) => i.label ?? i)]);

    for (const { name, path, tool, toggle, prefix, read, expected, popupText } of [
      {
        name: "Contrast",
        path: "/contrast",
        tool: "contrast",
        prefix: "CC",
        read: (s) => s.issues.map((i) => `${i.tag} ${i.text} ${i.suggestion?.hex}`).sort(),
        expected: [
          "input  #767676",
          "input Send #767676",
          "input Your mail #767676",
          "p Grey text #767676",
          "select  #767676",
        ],
        popupText: "AA with #767676",
      },
      {
        name: "Forms",
        path: "/forms",
        tool: "forms",
        toggle: "form",
        prefix: "FORM",
        read: (s) => flagged(s.controls, (c) => c.name),
        expected: [
          ["mail", "Unknown autocomplete"],
          ["(unnamed)", "No name attribute"],
          ["file", "File is not sent"],
          ["pw", "Password in the URL"],
          ["r", "Group without a name"],
          ["(unnamed)", "No name attribute"],
        ],
        popupText: "Unknown autocomplete",
      },
      {
        name: "Headings & Focus",
        path: "/focus",
        tool: "hf",
        prefix: "HF",
        read: (s) => s.focusStops.filter((f) => f.warning).map((f) => `${f.label}: ${f.warning}`),
        expected: [
          "Ghost: invisible",
          ": No name",
          "Clipped: invisible",
          "Previous slide: invisible",
          "Collapsed: invisible",
        ],
        popupText: "The first heading is an h2",
      },
      {
        name: "Touch Targets",
        path: "/targets",
        tool: "touch",
        prefix: "TT",
        read: (s) => s.items.map((i) => `${i.w}x${i.h}`),
        expected: ["14x14", "14x14"],
      },
      {
        name: "Z-Index",
        path: "/layers",
        tool: "zindex",
        toggle: "zi",
        prefix: "ZI",
        read: (s) => s.items.map((i) => [i.selector, i.limit, i.hasNoEffect]),
        expected: [
          ["div.high", 1, false],
          ["p#free", null, false],
          ["p.item", null, false],
          ["div.context", null, false],
          ["p.static", null, true],
        ],
        popupText: "Counts as 1",
      },
      {
        name: "Overflow",
        path: "/cut",
        tool: "overflow",
        toggle: "ov",
        prefix: "OV",
        read: (s) =>
          s.items
            .filter((i) => /cut|sticky/.test(i.kind))
            .map((i) => `${i.kind} ${i.selector}`)
            .sort(),
        expected: ["cut div.cut", "cut div.line", "sticky p#broken.sticky", "sticky p.none"],
        popupText: "sticky has no effect",
      },
      {
        name: "Images",
        path: "/images",
        tool: "images",
        toggle: "img",
        prefix: "IMG",
        read: (s) => s.images.flatMap((i) => i.hints.map((h) => h.label)),
        expected: ["Lazy in first view", "Wrong sizes", "No dimensions", "Not lazy"],
        popupText: "Wrong sizes",
      },
      {
        name: "Landmarks",
        path: "/landmarks",
        tool: "aria",
        prefix: "ARIA",
        read: (s) => [s.missingMain, ...s.outside.map((o) => o.selector)],
        expected: [true, "div.promo"],
        popupText: "Outside landmarks",
      },
      {
        name: "Links",
        path: "/links",
        tool: "links",
        prefix: "LINKS",
        read: (s) => flagged(s.links, (l) => l.text),
        expected: [
          ["Click here!", "Vague text"],
          ["Mehr erfahren", "Vague text"],
          ["Contact", "Label differs from text"],
        ],
        popupText: "Label differs from text",
      },
    ]) {
      test(`${name}: the checks report the same as in a tab`, async () => {
        const live = await openInPreview(path, tool, prefix, toggle);
        // Images report their size when they are loaded
        await expect.poll(async () => read(await live.getStatus())).toEqual(expected);
        if (popupText) {
          const view = live.popup.locator(`#view-${tool}`);
          await expect(view).toContainText(popupText);
        }
        await live.close();
      });
    }

    for (const [name, prefix, tool, points] of HIDDEN_PARTS) {
      test(`${name}: no card for an element that something covers`, async () => {
        const toggle = tool === "forms" ? "form" : tool;
        const { page, frame, close } = await openInPreview("/hidden-parts", tool, prefix, toggle);
        await page.bringToFront();
        await checkHiddenParts(page, frame, name, points);
        await close();
      });
    }
    test("Images: no frame for a covered image, and only the drawn part of a background", async () => {
      const { page, frame, close } = await openInPreview("/covered", "images", "IMG", "img");
      await page.bringToFront();
      await checkFrames(page, frame);
      await close();
    });
    test("Headings & Focus: the reasons fit in the frame and do not touch the numbers", async () => {
      const { frame, close } = await openInPreview("/reasons", "hf", "HF");
      const overlay = frame.locator('[data-pagebench="heading-focus"]');
      const reasons = overlay.locator(".f-warn");
      await expect(reasons).toHaveText([
        'aria-hidden focusable · tabindex="3"',
        "No name",
        "No name",
        "No name",
        "No name",
      ]);
      const readBoxes = (locator) =>
        locator.evaluateAll((all) =>
          all.map((el) => {
            const { left, right, top, bottom } = el.getBoundingClientRect();
            return { left, right, top, bottom, order: el.textContent };
          })
        );
      const boxes = await readBoxes(reasons);
      const numbers = await readBoxes(overlay.locator(".f-badge"));
      const width = await frame.locator("html").evaluate((el) => el.clientWidth);
      const places = boxes.map((box, i) => {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
        for (const n of numbers) {
          const isApart =
            box.right <= n.left ||
            box.left >= n.right ||
            box.bottom <= n.top ||
            box.top >= n.bottom;
          expect(isApart, `${box.order} and number ${n.order}`).toBe(true);
        }
        const number = numbers.find(({ order }) => order === ["1", "2", "3", "5", "6"][i]);
        if (box.left >= number.right) return "right";
        if (box.right <= number.left) return "left";
        return box.top >= number.bottom ? "below" : "above";
      });
      expect(places).toEqual(["below", "right", "left", "left", "below"]);
      await close();
    });
    test("Landmarks: a click in the list shows the text outside of all landmarks", async () => {
      const { frame, popup, page, close } = await openInPreview("/landmarks", "aria", "ARIA");
      await expect(frame.locator('[data-pagebench="aria-landmarks"] .is-outside')).toHaveCount(1);
      const button = popup.locator("#aria-list button").filter({ hasText: "div.promo" });
      await page.bringToFront();
      await button.evaluate((el) => el.click());
      await expect(frame.locator('[data-pagebench="aria-landmarks"] .pulse')).toHaveCount(1);
      await close();
    });

    test("Links: http on a secure page", async () => {
      await ext.context.route("https://secure.test/**", (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<a href="http://a.test/x">Old address</a>',
        })
      );
      const { status, close } = await openInPreview("https://secure.test/", "links", "LINKS");
      expect(status.links.map(({ issues }) => issues)).toEqual([["Insecure http"]]);
      await close();
    });

    test("Links: the check for broken links", async () => {
      const { frame, popup, close } = await openInPreview("/links", "links", "LINKS");
      await popup.click("#links-check-btn");
      await expect(popup.locator("#links-check-status")).toContainText("Broken: 1 · OK: 8");
      await frame.locator('a[href="/missing"]').hover();
      await expect(frame.locator('[data-pagebench="link-inspector"] .card')).toContainText(
        "HTTP 404"
      );
      await close();
    });

    test("Box Model: gaps of a grid container", async () => {
      const { page, frame, close } = await openInPreview("/box", "box", "BOX");
      await page.bringToFront();
      await frame.locator("#grid").hover({ position: { x: 160, y: 20 } });
      const gaps = frame.locator('[data-pagebench="box-model"] .b-gap');
      await expect(gaps).toHaveCount(2);
      expect(
        await gaps.evaluateAll((list) =>
          list.map((el) => {
            const { left, top, width, height } = el.getBoundingClientRect();
            return [left, top, width, height].map(Math.round);
          })
        )
      ).toEqual([
        [145, 40, 30, 90],
        [0, 80, 320, 10],
      ]);
      await close();
    });

    test("HTML Inspector: S copies a selector for the element", async () => {
      const { page, frame, close } = await openInPreview("/selector", "html", "HTML");
      await page.bringToFront();
      await page.evaluate(() => navigator.clipboard.writeText("before"));
      // The keys reach the page only after a click into the frame
      await frame.locator("li.x").click();
      // The overlay finds the element one animation frame after the pointer
      await expect(frame.locator('[data-pagebench="html-inspector"] .card')).toBeVisible();
      await page.keyboard.press("s");
      await expect(frame.locator('[data-pagebench="html-inspector"] .notice')).toHaveText(
        "✓ Selector copied"
      );
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("li:nth-of-type(2)");
      await close();
    });
  });
});
