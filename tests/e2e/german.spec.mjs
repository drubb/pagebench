// The texts of the page overlays in a browser with German as its language.
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { EXTENSION_PATH, launchExtension, startServer } from "./helpers.mjs";

const GERMAN = {
  env: { LANG: "de_DE.UTF-8", LANGUAGE: "de_DE:de" },
  args: ["--lang=de"],
};

// All texts of the page are nonsense, so that they cannot be mistaken for texts of the overlays
const PAGE = `<!doctype html><html lang="de"><title>Xyz</title><style>
    body { margin: 0; font: 16px sans-serif; background: #fff }
    .wide { width: 3000px; height: 10px } .cut { width: 60px; height: 20px; overflow: hidden }
    .wrap { overflow: hidden } .sticky { position: sticky; top: 0 } .none { position: sticky }
    a, button { display: inline-block; min-width: 30px; min-height: 16px }
    .bg { width: 200px; height: 60px; background: url(/i.svg), url(/i.svg) no-repeat }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; transform: rotate(1deg) }
  </style>
  <h2>Abc</h2><h4 id="h4">Def</h4><button id="nobody"></button><h1 style="height:20px"></h1><h1>Ghi</h1>
  <nav role="navigation">Jkl</nav><nav>Mno</nav><main>P</main><main>Q</main>
  <p id="grey" style="color:#aaa">Rst</p><p id="over" style="background:linear-gradient(#fff,#eee)">Uvw</p>
  <p id="clip" style="background:linear-gradient(red,blue);background-clip:text;color:transparent">Yza</p>
  <form action="/x"><input id="empty" type="email" name="mail"><input id="ph" placeholder="Bcd">
    <label><input id="wrapped" name="w" required aria-invalid="true" autocomplete="nope"></label>
    <input type="password" title="Efg" id="pw"><input type="file" id="file" aria-label="Hij">
    <input type="submit" id="submit" formaction="/y"><button id="ok">Klm</button><input disabled></form>
  <a href="" id="nolink">Nop</a><a href="/a" id="nameless"></a><a href="/b" title="Qrs" id="title"></a>
  <a href="/c">Tuv</a><a href="/d">Tuv</a><a href="#nix" id="hash">Wxy</a><a href="https://example.com/" id="ext">Zab</a>
  <a href="/e" download id="down">Cde</a><a href="/f" aria-hidden="true" id="hid">Fgh</a><a href="/g" id="vague">mehr</a>
  <img id="noalt" src="/i.svg" width="300" height="120"><img id="broken" src="/nix.png" alt="Pqr" class="lazy" title="" style="width:90px;height:50px">
  <img id="deco" src="/i.svg" alt="" width="90" height="50">
  <img id="alt" src="/i.svg" alt="Ijk" loading="lazy" srcset="/i.svg 1x" width="200" height="90">
  <div class="bg" id="bg"></div><div class="grid" id="grid"><p>Lmn</p><p>Opq</p></div>
  <div style="scale:1.1">Rst</div><div class="cut" id="cut">Uvwuvwuvw xyzxyzxyz abcabcabc defdef</div>
  <div class="wrap"><p class="sticky">Ghi</p></div><p class="none">Jkl</p><div class="wide"></div>
  <span role="button" tabindex="0" style="display:inline-block;width:9px;height:9px">.</span>`;

const OVERLAYS = [
  // file, messages, elements for the card, texts that must be there
  ["aria-landmarks", "ARIA", [], ["Redundante Rolle", "Mehrere main"]],
  ["box-model", "BOX", ["#grid"], ["Box-Modell", "Gerendert", "(transformiert)", "2 Spalten"]],
  ["contrast-checker", "CC", ["#grey", "#over", "#clip"], ["Hintergrund", "AA Fehler", "Verlauf"]],
  [
    "form-inspector",
    "FORM",
    ["#empty", "#ph", "#wrapped", "#pw", "#file", "#submit", "#ok"],
    ["Label fehlt", "(schwach)", "Ungültig", "Senden", "Button-Inhalt", "Überschreibt"],
  ],
  ["grid-guide", "GRID", [], ["12 Spalten"]],
  ["heading-focus", "HF", [], ["Überschriften", "Übersprungen h2→h4", "Leer", "Mehrere h1 (2)"]],
  ["html-inspector", "HTML", ["#grid"], ["Eltern-Ebene", "HTML kopieren"]],
  [
    "image-inspector",
    "IMG",
    ["#noalt", "#broken", "#deco", "#alt", "#bg"],
    ["Dateigröße", "Vektor (SVG)", "alt fehlt!", "Ebene 1 von 2", "lazy-Klasse", "Nicht verfügbar"],
  ],
  [
    "link-inspector",
    "LINKS",
    ["#nolink", "#nameless", "#title", "#hash", "#ext", "#down", "#hid", "#vague"],
    ["Platzhalter", "Fehlt!", "Defekter #Anker", "Extern", "(Standard-Dateiname)", "Screenreader"],
  ],
  ["magnifier", "MAG", [], ["Lupe", "Raster", "Vergrößern (+)"]],
  ["measure-tool", "MEASURE", ["#h4"], ["Klicke ein Element an", "FIX ", "h4#h4 fixiert"]],
  ["overflow-finder", "OV", [], ["Verursacher", "sticky ohne Wirkung", "Text abgeschnitten"]],
  ["touch-targets", "TT", [], ["<24px"]],
  ["zindex-inspector", "ZI", [], ["transform (einzeln)"]],
];

// Technical terms that are also a normal word in another place: the row "Grid" of the Box Model
const TERMS = new Set(["Grid"]);

// Patterns for all English messages that have another text in German
function getEnglishPatterns() {
  const [en, de] = ["en", "de"].map((code) =>
    JSON.parse(fs.readFileSync(path.join(EXTENSION_PATH, "_locales", code, "messages.json")))
  );
  return Object.keys(en)
    .filter((key) => en[key].message !== de[key].message && !TERMS.has(en[key].message))
    .map((key) => {
      const parts = en[key].message.split(/\$\w+\$/).map((part) => RegExp.escape(part));
      return { key, pattern: new RegExp(`^${parts.join(".+")}$`) };
    });
}

test.describe("Page overlays in German", () => {
  let server;
  let origin;
  let ext;
  let live;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((req, res) => {
      if (req.url === "/i.svg") {
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        res.end('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="120"/>');
        return;
      }
      const isPage = req.url === "/";
      res.writeHead(isPage ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
      res.end(isPage ? PAGE : "");
    }));
    ext = await launchExtension(GERMAN);
    live = await ext.openLive(`${origin}/`);
    // The overlay of the Magnifier is closed to the page. This makes it readable for the test.
    await ext.serviceWorker.evaluate(
      (tabId) =>
        chrome.scripting.executeScript({
          target: { tabId },
          func: () => {
            const attach = Element.prototype.attachShadow;
            Element.prototype.attachShadow = function (options) {
              return attach.call(this, { ...options, mode: "open" });
            };
          },
        }),
      live.tabId
    );
  });

  test.afterAll(async () => {
    await ext?.context.close();
    server?.close();
  });

  const send = (message) =>
    ext.serviceWorker.evaluate(
      ([id, msg]) => chrome.tabs.sendMessage(id, msg),
      [live.tabId, message]
    );

  // Visible texts, titles, and names in the overlay
  const readTexts = () =>
    live.page.evaluate(() => {
      const texts = [];
      for (const host of document.querySelectorAll("[data-pagebench]")) {
        const walker = document.createTreeWalker(host.shadowRoot);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            texts.push(node.title ?? "", node.getAttribute("aria-label") ?? "");
          } else if (node.parentElement?.localName !== "style" && node.parentElement) {
            texts.push(node.data);
          }
        }
      }
      return [...new Set(texts.map((text) => text.trim()).filter(Boolean))];
    });

  for (const [name, type, targets, expected] of OVERLAYS) {
    test(`${name}: German texts and no English ones`, async () => {
      await ext.serviceWorker.evaluate(
        async ([tabId, files]) => {
          await chrome.storage.session.set({ [`magnifier:${tabId}`]: true });
          await chrome.scripting.executeScript({ target: { tabId }, files });
        },
        [live.tabId, ["content/overlay-shared.js", `content/${name}.js`]]
      );
      await live.page.bringToFront();
      await send({ type: `${type}_SET_ENABLED`, enabled: true });
      const texts = new Set();
      const collect = async () => {
        for (const text of await readTexts()) texts.add(text);
      };
      await expect.poll(async () => (await readTexts()).length).toBeGreaterThan(1);
      await collect();
      for (const target of targets) {
        await live.page.mouse.move(1300, 5);
        await live.page.locator(target).scrollIntoViewIfNeeded();
        await live.page.locator(target).hover({ force: true, position: { x: 2, y: 2 } });
        // Pins the element
        if (type === "MEASURE") await live.page.mouse.down();
        if (type === "MEASURE") await live.page.mouse.up();
        await live.page.waitForTimeout(150);
        await collect();
      }
      await send({ type: `${type}_SET_ENABLED`, enabled: false });

      const all = [...texts].join("\n");
      if (process.env.PRINT_TEXTS) console.log(`== ${name}\n${all}`);
      for (const text of expected) expect.soft(all).toContain(text);
      // "3 Felder · 2 ungeprüft" has two messages
      const parts = [...texts].flatMap((text) => [text, ...text.split(" · ")]);
      const patterns = getEnglishPatterns();
      const english = parts.flatMap((text) =>
        patterns.filter(({ pattern }) => pattern.test(text)).map(({ key }) => `${key}: ${text}`)
      );
      expect(english).toEqual([]);
    });
  }

  test("the popup shows the labels of the overlays in German", async () => {
    const popup = await ext.openPopup(live.tabId);
    await popup.click("#dash-tab-overlays");
    for (const [tool, toggle, expected] of [
      ["links", "links", ["Text fehlt", "Defekter #Anker", "intern", "Platzhalter"]],
      ["forms", "form", ["Label fehlt", "Unbekanntes autocomplete", "Datei wird nicht gesendet"]],
      ["images", "img", ["Kein alt", "Defekt"]],
      ["overflow", "ov", ["rechts", "Text abgeschnitten", "kein top oder bottom"]],
      ["hf", "hf", ["Übersprungen h2→h4", "Leer"]],
      ["aria", "aria", ["Redundante Rolle", "Mehrere main"]],
    ]) {
      await popup.evaluate((t) => document.getElementById(`toggle-${t}-detail`).click(), toggle);
      await expect(popup.locator(`#toggle-${toggle}-detail`)).toBeChecked();
      const view = popup.locator(`#view-${tool}`);
      for (const text of expected) await expect(view).toContainText(text);
      if (tool !== "hf") continue;
      await popup.evaluate(() => document.querySelector('[data-hf-tab="focus"]').click());
      await expect(view).toContainText("Kein Name");
      await expect(view).toContainText("fokussierbar in aria-hidden");
    }
    await popup.close();
  });
});
