import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test } from "@playwright/test";
import { launchExtension } from "./helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION_PATH = path.resolve(__dirname, "../..");
const ICON_128_PNG = fs.readFileSync(path.join(EXTENSION_PATH, "icons/icon-128.png"));

// 1x1 valid transparent PNG
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

function startFixtureServer() {
  const probeHits = [];

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, "http://127.0.0.1");

    if (reqUrl.pathname === "/ssrf-probe") {
      probeHits.push(reqUrl.pathname);
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(TINY_PNG);
      return;
    }

    if (reqUrl.pathname === "/pixel.png") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      res.end(TINY_PNG);
      return;
    }

    if (reqUrl.pathname === "/box128.png") {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
      });
      res.end(ICON_128_PNG);
      return;
    }

    if (reqUrl.pathname === "/alt.css") {
      res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
      res.end("body { outline: 4px solid magenta; }");
      return;
    }

    const baseOrigin = `http://127.0.0.1:${server.address().port}`;
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>PageBench Test Fixture</title>
  <meta name="description" content="Local fixture page for E2E smoke tests." />
  <link id="alt-sheet" rel="alternate stylesheet" title="Alt Theme" href="/alt.css" />
  <style>
    ::backdrop { background: rgba(0, 0, 0, 0.8); }
    :root {
      --brand: #0969da;
      --accent-oklch: oklch(62% 0.18 250);
      --hero-bg: url("/pixel.png");
      --evil: rgb(0, 0, 0) url("${baseOrigin}/ssrf-probe");
    }
    body { margin: 0; font-family: sans-serif; color: #1b1f24; background: #ffffff; }
    .layer-top { position: relative; z-index: 42; padding: 12px; }
    .faded-parent { opacity: 0.25; color: #000000; }
    .disabled-low { color: #bbbbbb; background: #ffffff; }
  </style>
</head>
<body>
  <header><nav aria-label="Primary"><a href="#section-1">Jump</a> <a href="#100%off">Malformed Anchor</a> <a href="#/spa-route">SPA Route</a></nav></header>
  <main>
    <h1>Fixture Heading</h1>
    <section id="section-1" class="layer-top">
      <p id="inline-target" style="color: rgb(9, 105, 218); padding: 8px;">Styled paragraph</p>
      <img id="emoji-img" src="/pixel.png" width="160" height="90" alt="🚀🎉🔥🌟✨ Rocket launch preview icon" />
      <div id="var-bg-box" style="width: 120px; height: 60px; background: var(--hero-bg);"></div>
      <div class="faded-parent"><p id="opacity-fail">Faded low contrast text</p></div>
      <button id="disabled-btn" class="disabled-low" disabled>Disabled control</button>
      <svg width="160" height="30"><text id="svg-low" x="4" y="20" fill="#cccccc">Low SVG text</text></svg>
    </section>
  </main>
  <footer><p>Footer</p></footer>
</body>
</html>`;

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self' 'unsafe-inline'",
      "X-Content-Type-Options": "nosniff",
      "Set-Cookie": "pb_session=super-secret-value; HttpOnly; Path=/",
    });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        server,
        url: `http://127.0.0.1:${port}/`,
        probeHits,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

test.describe("PageBench MV3 extension smoke tests", () => {
  let fixture;
  let context;
  let serviceWorker;
  let extensionId;

  test.beforeAll(async () => {
    fixture = await startFixtureServer();
    context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });

    serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent("serviceworker");
    }
    extensionId = new URL(serviceWorker.url()).host;
  });

  test.afterAll(async () => {
    await context?.close();
    await fixture?.close();
  });

  test("service worker boots and resolves a valid extension ID", async () => {
    expect(extensionId).toMatch(/^[a-p]{32}$/);
    const manifestVersion = await serviceWorker.evaluate(
      () => chrome.runtime.getManifest().manifest_version
    );
    expect(manifestVersion).toBe(3);
  });

  test("captures main-frame headers and redacts Set-Cookie before session storage", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });

    // Wait briefly for webRequest async session write
    const storedResponse = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      const tab = tabs[0];
      if (!tab?.id) return null;
      for (let i = 0; i < 20; i++) {
        const data = await chrome.storage.session.get(`res:${tab.id}`);
        if (data[`res:${tab.id}`]) return data[`res:${tab.id}`];
        await new Promise((r) => setTimeout(r, 50));
      }
      return null;
    }, fixture.url);

    expect(storedResponse).toBeTruthy();
    expect(storedResponse.statusCode).toBe(200);

    const headers = storedResponse.headers || [];
    const csp = headers.find((h) => h.name.toLowerCase() === "content-security-policy");
    const setCookie = headers.find((h) => h.name.toLowerCase() === "set-cookie");
    expect(csp?.value).toContain("default-src");
    if (setCookie) {
      expect(setCookie.value).toBe("[redacted]");
    }
    expect(JSON.stringify(storedResponse)).not.toContain("super-secret-value");

    await page.close();
  });

  test("popup renders cleanly without console or page errors and switches tabs", async () => {
    const targetPage = await context.newPage();
    await targetPage.goto(fixture.url, { waitUntil: "load" });

    const popup = await context.newPage();
    const errors = [];
    popup.on("pageerror", (err) => errors.push(err.message));
    popup.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });

    await expect(popup.locator("#view-dashboard h1")).toHaveText("PageBench");
    await expect(popup.locator("#app-version")).toHaveText(/^v\d+\.\d+\.\d+/);
    const repoLink = popup.locator("#repo-link");
    await expect(repoLink).toBeVisible();
    // This browser uses the language of the computer
    await expect(repoLink).toHaveAccessibleName(/^PageBench (on|auf) GitHub$/);
    await expect(repoLink).toHaveAttribute("href", "https://github.com/drubb/pagebench");
    await expect(repoLink).toHaveAttribute("target", "_blank");
    await expect(popup.locator("#dash-tab-audits")).toBeVisible();
    await expect(popup.locator("#dash-tab-overlays")).toBeVisible();

    const enCollator = new Intl.Collator("en", { sensitivity: "base", numeric: true });
    const enAuditNames = await popup.locator("#dash-panel-audits .tool-name").allTextContents();
    expect(enAuditNames).toEqual(enAuditNames.toSorted((a, b) => enCollator.compare(a, b)));
    const enOverlayNames = await popup.locator("#dash-panel-overlays .tool-name").allTextContents();
    expect(enOverlayNames).toEqual(enOverlayNames.toSorted((a, b) => enCollator.compare(a, b)));

    await popup.locator("#dash-tab-overlays").click();
    await expect(popup.locator("#dash-panel-overlays")).toBeVisible();
    await popup.locator("#dash-tab-audits").click();
    await expect(popup.locator("#dash-panel-audits")).toBeVisible();

    expect(errors).toEqual([]);
    await popup.close();
    await targetPage.close();
  });

  test("Link Inspector handles malformed #100%off anchors and Z-Index cleans up on close", async () => {
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.goto(fixture.url, { waitUntil: "load" });

    const tabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(tabId).toBeTruthy();

    // Inject & enable Link Inspector
    const linkStatus = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/link-inspector.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "LINKS_SET_ENABLED", enabled: true });
    }, tabId);

    expect(linkStatus?.enabled).toBe(true);
    expect(linkStatus?.stats?.total).toBe(3);
    // SPA hash route (#/spa-route) must not be reported as a broken anchor
    const spaLink = linkStatus?.links?.find((l) => l.href === "#/spa-route");
    expect(spaLink?.issues || []).toEqual([]);
    await expect(page.locator('[data-pagebench="link-inspector"]')).toHaveCount(1);
    expect(
      await page.locator('[data-pagebench="link-inspector"]').getAttribute("aria-hidden")
    ).toBeNull();

    // Close via HUD × button inside Shadow DOM
    await page.evaluate(() => {
      const host = document.querySelector('[data-pagebench="link-inspector"]');
      host?.shadowRoot?.querySelector(".hud-close")?.click();
    });
    await expect(page.locator('[data-pagebench="link-inspector"]')).toHaveCount(0);

    // Inject & toggle Z-Index overlay on/off twice
    for (let i = 0; i < 2; i++) {
      const ziOn = await serviceWorker.evaluate(async (id) => {
        await chrome.scripting.executeScript({
          target: { tabId: id },
          files: ["content/overlay-shared.js", "content/zindex-inspector.js"],
        });
        return chrome.tabs.sendMessage(id, { type: "ZI_SET_ENABLED", enabled: true });
      }, tabId);
      expect(ziOn?.enabled).toBe(true);
      await expect(page.locator('[data-pagebench="zindex-inspector"]')).toHaveCount(1);

      const ziOff = await serviceWorker.evaluate(async (id) => {
        return chrome.tabs.sendMessage(id, { type: "ZI_SET_ENABLED", enabled: false });
      }, tabId);
      expect(ziOff?.enabled).toBe(false);
      await expect(page.locator('[data-pagebench="zindex-inspector"]')).toHaveCount(0);
    }

    expect(pageErrors).toEqual([]);
    await page.close();
  });

  test("Image Placeholders (emoji alt) and CSS Disabler toggle and restore cleanly", async () => {
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.goto(fixture.url, { waitUntil: "load" });

    const tabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);

    // 1. Image Placeholders with emoji alt + var() background + lazy-load mutation safety
    const imgOff = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/image-placeholders.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "IMG_PH_SET_DISABLED", disabled: true });
    }, tabId);
    expect(imgOff?.ok).toBe(true);
    expect(imgOff?.imgCount).toBe(1);

    const placeholderSrc = await page.locator("#emoji-img").getAttribute("src");
    expect(placeholderSrc).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);

    // Re-apply after resize (regression test for N4: updated placeholderUrl must still restore)
    await page.evaluate(() => {
      const img = document.getElementById("emoji-img");
      img.style.width = "200px";
    });
    await serviceWorker.evaluate(async (id) => {
      return chrome.tabs.sendMessage(id, { type: "IMG_PH_SET_DISABLED", disabled: true });
    }, tabId);

    const imgOn = await serviceWorker.evaluate(async (id) => {
      return chrome.tabs.sendMessage(id, { type: "IMG_PH_SET_DISABLED", disabled: false });
    }, tabId);
    expect(imgOn?.ok).toBe(true);
    expect(await page.locator("#emoji-img").getAttribute("src")).toBe("/pixel.png");
    expect(await page.locator("#emoji-img").getAttribute("data-pb-img-ph")).toBeNull();
    expect(await page.locator("#var-bg-box").getAttribute("style")).toContain("var(--hero-bg)");

    // 2. CSS Disabler preserves inactive alternate stylesheets and page inline mutations
    const cssOff = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/css-disabler.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "CSS_SET_DISABLED", disabled: true });
    }, tabId);
    expect(cssOff?.ok).toBe(true);
    expect(await page.locator("#inline-target").getAttribute("style")).toBeNull();

    // Simulate page updating inline style while CSS is disabled
    await page.evaluate(() => {
      document.getElementById("inline-target").style.letterSpacing = "2px";
    });

    const cssOn = await serviceWorker.evaluate(async (id) => {
      return chrome.tabs.sendMessage(id, { type: "CSS_SET_DISABLED", disabled: false });
    }, tabId);
    expect(cssOn?.ok).toBe(true);
    expect(cssOn?.needsReload).toBe(false);
    const restoredStyle = await page.locator("#inline-target").getAttribute("style");
    expect(restoredStyle).toContain("padding: 8px");
    expect(restoredStyle).toContain("letter-spacing: 2px");
    const altOutline = await page.evaluate(() => getComputedStyle(document.body).outlineStyle);
    expect(altOutline).toBe("none");

    expect(pageErrors).toEqual([]);
    await page.close();
  });

  test("Magnifier captures a live visible tab snapshot without permission errors", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });
    await page.bringToFront();

    const tabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(tabId).toBeTruthy();

    const captureRes = await serviceWorker.evaluate(async (id) => {
      const tab = await chrome.tabs.get(id);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      return { ok: true, prefix: dataUrl.slice(0, 22) };
    }, tabId);
    expect(captureRes.ok).toBe(true);
    expect(captureRes.prefix).toBe("data:image/png;base64,");

    const magOn = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/magnifier.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "MAG_SET_ENABLED", enabled: true });
    }, tabId);
    expect(magOn?.enabled).toBe(true);
    expect(magOn?.lastError).toBe("");

    await serviceWorker.evaluate(
      (id) => chrome.tabs.sendMessage(id, { type: "MAG_SET_ENABLED", enabled: false }),
      tabId
    );
    await page.close();
  });

  test("Contrast checker accounts for parent opacity, SVG fill, and exempts disabled controls", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });

    const tabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);

    const ccStatus = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/contrast-checker.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "CC_SET_ENABLED", enabled: true });
    }, tabId);

    expect(ccStatus?.enabled).toBe(true);
    expect(ccStatus?.stats?.truncated).toBe(false);
    const texts = (ccStatus?.issues || []).map((i) => i.text);
    expect(texts).toContain("Faded low contrast text");
    expect(texts).toContain("Low SVG text");
    expect(texts).not.toContain("Disabled control");

    await serviceWorker.evaluate(
      (id) => chrome.tabs.sendMessage(id, { type: "CC_SET_ENABLED", enabled: false }),
      tabId
    );
    await page.close();
  });

  test("Colors audit renders oklch variables and rejects CSS url(...) injection in popup", async () => {
    fixture.probeHits.length = 0;

    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });
    const targetTabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);

    // Open popup in a separate window or pass active tab by focusing the fixture tab via chrome.tabs.update
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });

    // Run the real Colors audit module directly against the fixture tab via popup context
    const colorsResult = await popup.evaluate(async (tabId) => {
      const { createColorsAudit } = await import("./tools/colors.js");
      const tab = await chrome.tabs.get(tabId);
      const audit = createColorsAudit(() => {}, { announce() {} });
      await audit.load(tab);
      await audit.refresh();
      document.getElementById("colors-tab-vars")?.click();
      const varsText = document.getElementById("colors-list")?.textContent || "";
      return { varsText };
    }, targetTabId);

    expect(colorsResult.varsText).toContain("--brand");
    expect(colorsResult.varsText).toContain("--accent-oklch");
    expect(fixture.probeHits).toEqual([]);

    await popup.close();
    await page.close();
  });

  test("Security and Headers audits ignore stale captured headers from a different URL", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });
    const targetTabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(targetTabId).toBeTruthy();

    // Overwrite session response record with a stale URL (simulating BFCache / SW navigation)
    await serviceWorker.evaluate(async (tabId) => {
      await chrome.storage.session.set({
        [`res:${tabId}`]: {
          url: "https://other.example/stale-page",
          statusCode: 200,
          headers: [
            { name: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
            { name: "Content-Security-Policy", value: "default-src 'self'" },
          ],
          timestamp: Date.now(),
        },
      });
    }, targetTabId);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });

    const secResult = await popup.evaluate(async (tabId) => {
      const { createSecurityAudit } = await import("./tools/security.js");
      let summary = null;
      const audit = createSecurityAudit((label, variant) => {
        summary = { label, variant };
      });
      const tab = await chrome.tabs.get(tabId);
      await audit.load(tab);
      await audit.refresh();
      return {
        summary,
        reloadLabel: chrome.i18n.getMessage("commonReload") || "Reload",
      };
    }, targetTabId);

    // Must report Reload / partial audit instead of grading the stale URL's headers
    expect(secResult.summary?.label).toBe(secResult.reloadLabel);
    expect(secResult.summary?.variant).toBe("warn");

    await popup.close();
    await page.close();
  });

  test("Header tools keep working after SPA pushState and popover overlays ignore site ::backdrop", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });
    const targetTabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(targetTabId).toBeTruthy();

    // Wait for response capture
    await serviceWorker.evaluate(async (tabId) => {
      for (let i = 0; i < 20; i++) {
        const d = await chrome.storage.session.get(`res:${tabId}`);
        if (d[`res:${tabId}`]) return;
        await new Promise((r) => setTimeout(r, 50));
      }
    }, targetTabId);

    // Navigate via SPA pushState so tab.url differs from initial navigation URL
    await page.evaluate(() => {
      history.pushState({}, "", "/spa-route-after-load");
    });

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });

    const headersStatus = await popup.evaluate(async (tabId) => {
      const { createHeaderInspector } = await import("./tools/headers.js");
      let summary = null;
      const inspector = createHeaderInspector((label, variant) => {
        summary = { label, variant };
      });
      const tab = await chrome.tabs.get(tabId);
      await inspector.load(tab);
      return summary;
    }, targetTabId);
    expect(headersStatus?.label).toBe("200");

    // Enable Box Model overlay on page with global `::backdrop { background: rgba(0,0,0,0.8) }`
    await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/box-model.js"],
      });
      return chrome.tabs.sendMessage(id, { type: "BOX_SET_ENABLED", enabled: true });
    }, targetTabId);

    const backdropDisplay = await page.evaluate(() => {
      const host = document.querySelector('[data-pagebench="box-model"]');
      return host ? getComputedStyle(host, "::backdrop").display : null;
    });
    expect(backdropDisplay).toBe("none");

    await serviceWorker.evaluate(
      (id) => chrome.tabs.sendMessage(id, { type: "BOX_SET_ENABLED", enabled: false }),
      targetTabId
    );
    await popup.close();
    await page.close();
  });

  test("R1-R6: hidden attribute respected, passwords never leaked in Fonts, Touch Targets div lines, shadow-root unscanned notice, srcset natural dims", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });
    const targetTabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(targetTabId).toBeTruthy();

    // Inject test DOM: password field (R2), div with <br> + small links (R4), open shadow root (R5), 2x srcset image (R6)
    await page.evaluate(() => {
      const pw = document.createElement("input");
      pw.type = "password";
      pw.value = "TopSecretPassword99";
      pw.placeholder = "Enter password";
      document.body.appendChild(pw);

      const wrap = document.createElement("div");
      wrap.innerHTML =
        'Some intro prose here.<br><a href="#a" style="font-size:10px;line-height:10px">A</a> <a href="#b" style="font-size:10px;line-height:10px">B</a>';
      document.body.appendChild(wrap);

      // F2: inline prose links inside heading, block label, and section must be exempted
      const f2Wrap = document.createElement("div");
      f2Wrap.innerHTML =
        '<h2>Read our latest <a href="#h2" style="font-size:10px;line-height:10px">guide</a> today</h2>' +
        '<label style="display:block">I accept the <a href="#lbl" style="font-size:10px;line-height:10px">terms</a> and policy</label>';
      document.body.appendChild(f2Wrap);
      const f2Sec = document.createElement("section");
      f2Sec.innerHTML =
        'Check our <a href="#sec" style="font-size:10px;line-height:10px">docs</a> today';
      document.body.appendChild(f2Sec);

      const shHost = document.createElement("div");
      const sr = shHost.attachShadow({ mode: "open" });
      sr.innerHTML = '<p style="color:#cccccc;background:#ffffff">Shadow low contrast</p>';
      document.body.appendChild(shHost);

      // R5: hidden tracker iframe must NOT be counted as an unscanned area
      const hiddenFrame = document.createElement("iframe");
      hiddenFrame.style.display = "none";
      document.body.appendChild(hiddenFrame);

      // R6: 128x128 PNG served over 'self' used as 2x srcset (no src attribute) rendered at 64x64
      const img = document.createElement("img");
      img.id = "r6-srcset-img";
      img.width = 64;
      img.height = 64;
      img.setAttribute("srcset", "/box128.png 2x");
      document.body.appendChild(img);
    });

    // Wait for the srcset image to finish decoding
    await page.waitForFunction(() => {
      const el = document.getElementById("r6-srcset-img");
      return Boolean(el?.complete && el.naturalWidth > 0);
    });

    // R1: No [hidden] element in popup should be rendered (display !== none)
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });
    const visibleHiddenCount = await popup.evaluate(() => {
      let count = 0;
      for (const el of document.querySelectorAll("[hidden]")) {
        if (getComputedStyle(el).display !== "none") count++;
      }
      return count;
    });
    expect(visibleHiddenCount).toBe(0);

    // R2: Fonts audit must not expose typed password values
    const fontsText = await popup.evaluate(async (tabId) => {
      const { createFontsInspector } = await import("./tools/fonts.js");
      const inspector = createFontsInspector(() => {});
      const tab = await chrome.tabs.get(tabId);
      await inspector.load(tab);
      await inspector.refresh();
      return document.getElementById("fonts-body")?.textContent || "";
    }, targetTabId);
    expect(fontsText).not.toContain("TopSecretPassword99");

    // R4: Touch Targets must flag small links on a separate line inside a <div>
    const touchStatus = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/touch-targets.js"],
      });
      const res = await chrome.tabs.sendMessage(id, { type: "TT_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "TT_SET_ENABLED", enabled: false });
      return res;
    }, targetTabId);
    expect(touchStatus.stats.fail).toBeGreaterThanOrEqual(2);
    expect(touchStatus.stats.unscanned).toBe(1);
    // F2: prose links inside h2, block label, and section must be exempted (not reported)
    const flaggedLabels = (touchStatus.targets || []).map((t) => t.label);
    expect(flaggedLabels.some((l) => l.includes("guide"))).toBe(false);
    expect(flaggedLabels.some((l) => l.includes("terms"))).toBe(false);
    expect(flaggedLabels.some((l) => l.includes("docs"))).toBe(false);

    // R5: Contrast Checker, Overflow, Form, Headings, ARIA, and A11y must report 1 unscanned (ignoring hidden iframe)
    const ccStatus = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/contrast-checker.js"],
      });
      const res = await chrome.tabs.sendMessage(id, { type: "CC_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "CC_SET_ENABLED", enabled: false });
      return res;
    }, targetTabId);
    expect(ccStatus.stats.unscanned).toBe(1);

    const otherOverlayUnscanned = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: [
          "content/overlay-shared.js",
          "content/overflow-finder.js",
          "content/form-inspector.js",
          "content/heading-focus.js",
          "content/aria-landmarks.js",
        ],
      });
      const ov = await chrome.tabs.sendMessage(id, { type: "OV_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "OV_SET_ENABLED", enabled: false });
      const form = await chrome.tabs.sendMessage(id, { type: "FORM_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "FORM_SET_ENABLED", enabled: false });
      const hf = await chrome.tabs.sendMessage(id, { type: "HF_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "HF_SET_ENABLED", enabled: false });
      const aria = await chrome.tabs.sendMessage(id, { type: "ARIA_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "ARIA_SET_ENABLED", enabled: false });
      return {
        ov: ov.stats.unscanned,
        form: form.stats.unscanned,
        hf: hf.unscanned,
        aria: aria.unscanned,
      };
    }, targetTabId);
    expect(otherOverlayUnscanned).toEqual({ ov: 1, form: 1, hf: 1, aria: 1 });

    const a11yText = await popup.evaluate(async (tabId) => {
      const { createA11yAudit } = await import("./tools/a11y.js");
      const audit = createA11yAudit(() => {});
      const tab = await chrome.tabs.get(tabId);
      await audit.load(tab);
      await audit.refresh();
      return document.getElementById("a11y-list")?.textContent || "";
    }, targetTabId);
    expect(a11yText).toMatch(/1 (?:not checked|ungeprüft)/);

    // R6: Image Inspector list must probe real 128x128 natural dims for 2x srcset before hover
    const imgStatus = await serviceWorker.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/image-inspector.js"],
      });
      const res = await chrome.tabs.sendMessage(id, { type: "IMG_SET_ENABLED", enabled: true });
      await chrome.tabs.sendMessage(id, { type: "IMG_SET_ENABLED", enabled: false });
      return res;
    }, targetTabId);
    const srcsetEntry = imgStatus.images.find((i) => i.responsive && i.renderedW === 64);
    expect(srcsetEntry).toBeTruthy();
    expect(srcsetEntry.naturalW).toBe(128);
    expect(srcsetEntry.naturalH).toBe(128);

    await popup.close();
    await page.close();
  });

  test("reports widgets without an own size as not checked, and ignores tracker iframes", async () => {
    const page = await context.newPage();
    await page.goto(`${fixture.url}?unscanned=1`);
    await page.evaluate(() => {
      // Typical cookie banner: the host has no size, the content is fixed
      const host = document.createElement("cookie-banner");
      host.attachShadow({ mode: "open" }).innerHTML =
        '<div style="position:fixed;right:0;bottom:0;width:300px;height:150px"><input></div>';
      document.body.appendChild(host);
      for (const style of [
        "width:1px;height:1px;border:0",
        "width:0;height:0",
        "position:absolute;left:-9999px",
        "display:none",
      ]) {
        const frame = document.createElement("iframe");
        frame.style.cssText = style;
        document.body.appendChild(frame);
      }
      const hidden = document.createElement("div");
      hidden.style.display = "none";
      hidden.attachShadow({ mode: "open" }).innerHTML = "<p>hidden</p>";
      document.body.appendChild(hidden);
    });

    const countAll = () =>
      serviceWorker.evaluate(async (url) => {
        const [tab] = await chrome.tabs.query({ url });
        const tools = {
          "contrast-checker": "CC",
          "touch-targets": "TT",
          "link-inspector": "LINKS",
          "image-inspector": "IMG",
          "zindex-inspector": "ZI",
          "form-inspector": "FORM",
          "heading-focus": "HF",
          "aria-landmarks": "ARIA",
          "overflow-finder": "OV",
        };
        const counts = {};
        const names = new Set();
        for (const [file, prefix] of Object.entries(tools)) {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ["content/overlay-shared.js", `content/${file}.js`],
          });
          const type = `${prefix}_SET_ENABLED`;
          const res = await chrome.tabs.sendMessage(tab.id, { type, enabled: true });
          await chrome.tabs.sendMessage(tab.id, { type, enabled: false });
          counts[prefix] = res.stats?.unscanned ?? res.unscanned;
          names.add(`${prefix === "OV" ? "OV: " : ""}${(res.stats ?? res).unscannedNames}`);
        }
        return { ...counts, names: [...names] };
      }, page.url());

    const all = (n) => ({ CC: n, TT: n, LINKS: n, IMG: n, ZI: n, FORM: n, HF: n, ARIA: n, OV: n });
    expect(await countAll()).toEqual({ ...all(1), names: ["cookie-banner", "OV: cookie-banner"] });

    // A visible iframe counts, except in Overflow Finder: its content cannot widen the page
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.title = "Map";
      document.body.appendChild(frame);
    });
    expect(await countAll()).toEqual({
      ...all(2),
      OV: 1,
      names: ["cookie-banner, iframe", "OV: cookie-banner"],
    });

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    // The accessibility audit names them in a hint, after the problems and before the passed checks
    const rows = await popup.evaluate(async (url) => {
      const { createA11yAudit } = await import("./tools/a11y.js");
      const audit = createA11yAudit(() => {});
      const [tab] = await chrome.tabs.query({ url });
      await audit.load(tab);
      await audit.refresh();
      return [...document.getElementById("a11y-list").children].map((row) => ({
        name: row.querySelector(".storage-key").textContent,
        badge: row.querySelector(".badge").textContent,
        meta: row.querySelector(".storage-meta").textContent,
        items: [...row.querySelectorAll("li")].map((li) => li.textContent),
        buttons: row.querySelectorAll("li button").length,
      }));
    }, page.url());
    const index = rows.findIndex((row) => /^2 (?:not checked|ungeprüft)$/.test(row.name));
    expect(rows[index].badge).toBe("Info");
    expect(rows[index].meta).toContain("(cookie-banner, iframe)");
    expect(rows[index].items).toEqual(["cookie-banner", "iframe · Map"]);
    // Only the iframe has a box that the page can outline
    expect(rows[index].buttons).toBe(1);
    expect(rows.slice(index + 1).every((row) => /^(?:Pass|OK)$/.test(row.badge))).toBe(true);
    expect(rows.slice(0, index).some((row) => /^(?:Pass|OK)$/.test(row.badge))).toBe(false);
    await popup.close();
    await page.close();
  });

  test("Touch Targets handles floats and counts all items, and overlays stay usable with a modal", async () => {
    const page = await context.newPage();
    await page.goto(`${fixture.url}?touch=1`);
    await page.bringToFront();
    await page.evaluate(() => {
      const small = "font-size:10px;line-height:10px";
      document.body.innerHTML =
        `<p>Read all of the <img style="float:right" width="9" height="9" alt=""> <a href="#f" style="${small}">F</a> <a href="#g" style="${small}">G</a></p>` +
        '<button style="width:10px;height:10px;padding:0"></button>'.repeat(130) +
        '<dialog><button id="inside">Inside</button></dialog>';
    });
    const send = (message) =>
      serviceWorker.evaluate(
        async ([url, msg]) => {
          const [tab] = await chrome.tabs.query({ url });
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: [
              "content/overlay-shared.js",
              "content/touch-targets.js",
              "content/heading-focus.js",
            ],
          });
          return chrome.tabs.sendMessage(tab.id, msg);
        },
        [page.url(), message]
      );

    const touch = await send({ type: "TT_SET_ENABLED", enabled: true });
    expect(touch.stats.exemptInline).toBe(2);
    expect(touch.stats.fail).toBe(130);
    expect(touch.items.length).toBe(120);

    // The modal makes the overlay inert, but its close button still has to work
    await page.evaluate(() => document.querySelector("dialog").showModal());
    const closeBtn = page.locator('[data-pagebench="touch-targets"] .hud-close');
    const box = await closeBtn.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.locator('[data-pagebench="touch-targets"]')).toHaveCount(0);
    expect(await page.evaluate(() => document.querySelector("dialog").open)).toBe(true);

    // Only the controls inside the modal are reachable with Tab
    const focus = await send({ type: "HF_SET_ENABLED", enabled: true });
    expect(focus.focusStops.map((f) => f.label)).toEqual(["Inside"]);
    await page.close();
  });

  test("Quick State Reset keeps cookies of the parent host that have the same name", async () => {
    const { context: cookieContext, serviceWorker: sw } = await launchExtension({
      granted: ["cookies"],
      args: ["--host-resolver-rules=MAP *.test 127.0.0.1"],
    });
    try {
      const pageUrl = `http://www.shop.test:${new URL(fixture.url).port}/`;
      const page = await cookieContext.newPage();
      await page.goto(pageUrl);

      const listCookies = () =>
        sw.evaluate(async () =>
          (await chrome.cookies.getAll({})).map((c) => `${c.name}@${c.domain}${c.path}`).sort()
        );
      await sw.evaluate(async () => {
        const parent = "http://shop.test/";
        const www = "http://www.shop.test/";
        await chrome.cookies.set({ url: parent, name: "dup", value: "parent" });
        await chrome.cookies.set({ url: www, name: "dup", value: "www" });
        // Same name as the host-only cookie of the parent: a removal through the parent URL
        // would delete the wrong one
        await chrome.cookies.set({ url: www, name: "dup", value: "site", domain: "shop.test" });
        await chrome.cookies.set({ url: www, name: "site", value: "1", domain: "shop.test" });
        await chrome.cookies.set({
          url: `${www}auth`,
          name: "deep",
          value: "1",
          domain: "shop.test",
          path: "/auth",
        });
      });
      expect(await listCookies()).toEqual([
        "deep@.shop.test/auth",
        "dup@.shop.test/",
        "dup@shop.test/",
        "dup@www.shop.test/",
        "pb_session@www.shop.test/",
        "site@.shop.test/",
      ]);

      const popup = await cookieContext.newPage();
      await popup.goto(`chrome-extension://${new URL(sw.url()).host}/popup/popup.html`);
      const counted = await popup.evaluate(async (url) => {
        const { createQuickReset } = await import("./tools/reset.js");
        const reset = createQuickReset(() => {});
        const [tab] = await chrome.tabs.query({ url });
        await reset.load(tab);
        await reset.refresh();
        document.getElementById("reset-clear-btn").click();
        return document.getElementById("reset-cnt-cookies").textContent;
      }, pageUrl);
      expect(counted).toBe("5");
      await expect.poll(listCookies).toEqual(["dup@shop.test/"]);
    } finally {
      await cookieContext.close();
    }
  });

  // Runs the accessibility audit through the popup module on a page with the given body markup
  async function auditMarkup(name, markup) {
    const url = `${fixture.url}?${name}=1`;
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "load" });
    await page.evaluate((html) => {
      document.body.innerHTML = html;
    }, markup);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });
    const result = await popup.evaluate(async (tabUrl) => {
      const { createA11yAudit } = await import("./tools/a11y.js");
      const tab = (await chrome.tabs.query({})).find((t) => t.url === tabUrl);
      const audit = createA11yAudit(() => {});
      await audit.load(tab);
      await audit.refresh();
      const byId = (id) => document.getElementById(id);
      return {
        gradeShown: !byId("a11y-grade-card").hidden,
        disclaimerShown: !byId("a11y-disclaimer").hidden,
        emptyShown: !byId("a11y-empty").hidden,
        emptyDetail: byId("a11y-empty-detail").textContent,
        items: Array.from(document.querySelectorAll("#a11y-list .req-path"), (e) => e.textContent),
      };
    }, url);
    await popup.close();
    await page.close();
    return result;
  }

  const FLEX = "display:flex; gap:8px;";
  const GRID = "display:grid; gap:8px; grid-template-columns:100px 100px;";
  const link = (id, style = "", attrs = "") =>
    `<a id="${id}" href="#${id}" style="${style}" ${attrs}>${id}</a>`;
  const orderCase = ({ id, style, body, attrs = "", tag = "div" }) =>
    `<${tag} id="co-${id}" style="${style}" ${attrs}>${body ?? link(`${id}-a`) + link(`${id}-b`)}</${tag}>`;

  test("Accessibility Audit flags flex/grid containers whose tab order differs from the visual order", async () => {
    const contents = (id) => `<span style="display:contents">${link(id)}</span>`;
    const cases = [
      {
        id: "rev",
        style: `${FLEX} flex-direction:row-reverse`,
        cause: "flex-direction: row-reverse",
      },
      {
        id: "rtl",
        style: `${FLEX} flex-direction:row-reverse`,
        attrs: 'dir="rtl"',
        cause: "flex-direction: row-reverse",
      },
      {
        // Alternating alignment, like chat bubbles
        id: "colrev",
        style: `${FLEX} flex-direction:column-reverse`,
        body: link("colrev-a", "align-self:start") + link("colrev-b", "align-self:end"),
        cause: "flex-direction: column-reverse",
      },
      {
        id: "wraprev",
        style: `${FLEX} flex-wrap:wrap-reverse; width:100px`,
        body: link("wraprev-a", "width:90px") + link("wraprev-b", "width:90px"),
        cause: "flex-wrap: wrap-reverse",
      },
      {
        id: "order",
        style: FLEX,
        body: link("order-a", "order:2") + link("order-b"),
        cause: "order",
      },
      {
        id: "column",
        style: GRID,
        body: link("column-a", "grid-area:1/2") + link("column-b", "grid-area:1/1"),
        cause: "grid-row/grid-column",
      },
      {
        id: "areas",
        style: `${GRID} grid-template-areas:'b a'`,
        body: link("areas-a", "grid-area:a") + link("areas-b", "grid-area:b"),
        cause: "grid-template-areas",
      },
      {
        id: "dense",
        style: `${GRID} grid-auto-flow:dense`,
        body: link("dense-a") + link("dense-b", "grid-column:span 2") + link("dense-c"),
        cause: "grid-auto-flow: ",
        pair: "a#dense-b ↔ a#dense-c",
      },
      {
        id: "contents",
        style: `${FLEX} flex-direction:row-reverse`,
        body: contents("contents-a") + contents("contents-b"),
        cause: "flex-direction: row-reverse",
      },
      {
        id: "flat",
        style: `${FLEX} flex-direction:row-reverse; align-items:start; height:0; margin-bottom:40px`,
        cause: "flex-direction: row-reverse",
      },
      {
        // These reading-flow values do not follow the visual order of a reversed flex row
        id: "flow",
        style: `${FLEX} flex-direction:row-reverse; reading-flow:flex-flow`,
        cause: "flex-direction: row-reverse",
      },
      {
        id: "source",
        style: `${FLEX} flex-direction:row-reverse; reading-flow:source-order`,
        cause: "flex-direction: row-reverse",
      },
      {
        id: "wrongflow",
        style: `${FLEX} flex-direction:row-reverse; reading-flow:grid-rows`,
        cause: "flex-direction: row-reverse",
      },
      {
        id: "readingorder",
        style: `${FLEX} reading-flow:source-order`,
        body: link("readingorder-a", "reading-order:1") + link("readingorder-b"),
        cause: "reading-order",
        pair: "a#readingorder-b ↔ a#readingorder-a",
      },
    ];
    const result = await auditMarkup("orderflagged", cases.map(orderCase).join(""));

    expect(result.gradeShown).toBe(true);
    expect(result.disclaimerShown).toBe(true);
    for (const { id, cause, pair = `a#${id}-a ↔ a#${id}-b` } of cases) {
      const found = result.items.filter((text) => text.startsWith(`div#co-${id} `));
      expect(found, id).toHaveLength(1);
      expect(found[0], id).toContain(` · ${cause}`);
      expect(found[0], id).toContain(`(${pair})`);
    }
  });

  test("Accessibility Audit ignores CSS reordering that keeps the tab order in line with the layout", async () => {
    const cases = [
      { id: "sameorder", style: FLEX, body: link("s1", "order:1") + link("s2", "order:2") },
      { id: "firstorder", style: FLEX, body: link("f1", "order:-1") + link("f2") },
      { id: "dense", style: `${GRID} grid-auto-flow:dense` },
      {
        id: "cancelled",
        style: `${FLEX} flex-direction:row-reverse`,
        body: link("c1", "order:2") + link("c2", "order:1"),
      },
      {
        id: "single",
        style: `${FLEX} flex-direction:row-reverse`,
        body: `<span>Icon</span>${link("single-a")}`,
      },
      {
        id: "negative",
        style: `${FLEX} flex-direction:row-reverse`,
        body: link("n1") + link("n2", "", 'tabindex="-1"'),
      },
      {
        id: "disabled",
        tag: "fieldset",
        attrs: "disabled",
        style: `${FLEX} flex-direction:row-reverse`,
        body: "<button>One</button><button>Two</button>",
      },
      {
        id: "radio",
        style: `${FLEX} flex-direction:row-reverse`,
        body: '<input type="radio" name="r" aria-label="1"><input type="radio" name="r" aria-label="2" checked>',
      },
      {
        id: "absolute",
        style: `${FLEX} flex-direction:row-reverse; position:relative; height:30px`,
        body: link("abs1", "position:absolute; left:0") + link("abs2"),
      },
      {
        // Fills column by column, which is a valid way to read it
        id: "columns",
        style: GRID,
        body:
          link("col1", "grid-area:1/1") +
          link("col2", "grid-area:2/1") +
          link("col3", "grid-area:1/2") +
          link("col4", "grid-area:2/2"),
      },
      {
        // Main content, tall sidebar on the right, more content below the main content
        id: "sidebar",
        style: GRID,
        body:
          link("side1", "grid-area:1/1; height:60px") +
          link("side2", "grid-area:1/2/3/3") +
          link("side3", "grid-area:2/1; height:60px"),
      },
      {
        id: "stacked",
        style: GRID,
        body:
          link("st1", "grid-area:1/1; justify-self:end") +
          link("st2", "grid-area:1/1; height:80px"),
      },
      {
        id: "rtlgrid",
        attrs: 'dir="rtl"',
        style: GRID,
        body: link("rg1", "grid-area:1/1") + link("rg2", "grid-area:1/2"),
      },
      {
        id: "vertical",
        style: `${FLEX} writing-mode:vertical-rl`,
        body: link("v1", "order:1") + link("v2", "order:2"),
      },
      { id: "visual", style: `${FLEX} flex-direction:row-reverse; reading-flow:flex-visual` },
      {
        id: "gridrows",
        style: `${GRID} reading-flow:grid-rows`,
        body: link("gr1", "grid-area:1/2") + link("gr2", "grid-area:1/1"),
      },
      {
        id: "flowfollows",
        style: `${FLEX} reading-flow:flex-flow`,
        body: link("ff1", "order:2") + link("ff2", "order:1"),
      },
    ];
    const result = await auditMarkup("orderignored", cases.map(orderCase).join(""));

    expect(result.gradeShown).toBe(true);
    expect(result.items.filter((text) => text.includes("#co-"))).toEqual([]);
  });

  test("Accessibility Audit handles form fields that shadow DOM properties", async () => {
    const result = await auditMarkup(
      "shadowed",
      `<form id="co-form" style="${FLEX} flex-direction:row-reverse">
        <input id="adults" name="id" aria-label="Adults"><input id="kids" name="children" aria-label="Children">
      </form>`
    );
    expect(result.gradeShown).toBe(true);
    expect(result.items).toContain(
      "form#co-form · flex-direction: row-reverse (input#adults ↔ input#kids)"
    );
  });

  test("Accessibility Audit reports a failure when the page script throws", async () => {
    const result = await auditMarkup(
      "auditthrows",
      '<form role="search"><input name="getAttribute" aria-label="Breaks the audit"></form>'
    );
    expect(result.gradeShown).toBe(false);
    expect(result.emptyShown).toBe(true);
    expect(result.emptyDetail).toMatch(
      /^(?:The audit script returned no result|Das Audit-Skript hat kein Ergebnis geliefert)\.$/
    );
  });

  test("previews responsive viewports in a centered device-frame iframe and exits cleanly", async () => {
    const page = await context.newPage();
    await page.goto(fixture.url, { waitUntil: "load" });

    const tabId = await serviceWorker.evaluate(async (targetUrl) => {
      const tabs = await chrome.tabs.query({ url: targetUrl });
      return tabs[0]?.id ?? null;
    }, fixture.url);
    expect(tabId).toBeTruthy();

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: "domcontentloaded",
    });

    // Verify all 11 presets + Default and Custom options and 3 optgroups exist in the footer select
    expect(await popup.locator("#vp-preset-select option").count()).toBe(13);
    expect(await popup.locator("#vp-preset-select optgroup").count()).toBe(3);
    await expect(popup.locator("#btn-vp-rotate")).toBeDisabled();
    await expect(popup.locator("#btn-vp-reset")).toBeHidden();

    // Apply Compact phone (375 x 667) -> navigates tab to preview/preview.html with centered bezel
    const setPhone = await popup.evaluate(
      ({ id, url }) =>
        chrome.runtime.sendMessage({
          type: "VP_SET_PRESET",
          tabId: id,
          url,
          presetId: "phone-compact",
          rotated: false,
        }),
      { id: tabId, url: fixture.url }
    );
    expect(setPhone?.ok).toBe(true);
    await expect.poll(() => page.url()).toContain("/preview/preview.html");
    await expect(page.locator("#bezel")).toHaveAttribute("data-device", "phone");
    await expect(page.locator("#preview-frame")).toHaveCSS("width", "375px");
    await expect(page.locator("#preview-frame")).toHaveCSS("height", "667px");

    const iframe = page.frameLocator("#preview-frame");
    await expect(iframe.locator("h1")).toHaveText("Fixture Heading");
    const frameWidth = await iframe.locator("body").evaluate(() => window.innerWidth);
    expect(frameWidth).toBe(375);

    // Verify VP_GET_STATE locates the preview iframe frameId so DOM audits & overlays can target it
    const vpStateRes = await popup.evaluate(
      (id) => chrome.runtime.sendMessage({ type: "VP_GET_STATE", tabId: id }),
      tabId
    );
    expect(vpStateRes?.ok).toBe(true);
    expect(vpStateRes?.isPreview).toBe(true);
    expect(vpStateRes?.target?.frameId).toBeGreaterThan(0);
    expect(vpStateRes?.target?.url).toBe(fixture.url);

    // Rotate to landscape (667 x 375) using the preview toolbar
    await page.click("#btn-rotate");
    await expect(page.locator("#preview-frame")).toHaveCSS("width", "667px");
    await expect(page.locator("#preview-frame")).toHaveCSS("height", "375px");

    // Switch to Wide desktop (2560 x 1440) -> desktop bezel & scaled down to fit canvas cleanly
    await page.selectOption("#vp-select", "desktop-wide");
    await expect(page.locator("#bezel")).toHaveAttribute("data-device", "desktop");
    await expect(page.locator("#preview-frame")).toHaveCSS("width", "2560px");
    await expect(page.locator("#vp-width")).toHaveValue("2560");
    await expect(page.locator("#scale-readout")).toHaveText(/^\d+%$/);
    const bezelContainsFrame = await page.evaluate(() => {
      const b = document.getElementById("bezel").getBoundingClientRect();
      const f = document.getElementById("preview-frame").getBoundingClientRect();
      return b.left <= f.left && b.right >= f.right - 1 && b.bottom >= f.bottom - 1;
    });
    expect(bezelContainsFrame).toBe(true);

    // Exit Preview navigates tab back to the live fixture URL and clears vp session state
    await page.click("#btn-exit");
    await expect.poll(() => page.url()).toBe(fixture.url);
    // The worker clears the state when the live page has replaced the preview
    await expect
      .poll(() =>
        serviceWorker.evaluate(async (id) => {
          const s = await chrome.storage.session.get(`vp:${id}`);
          return s[`vp:${id}`] ?? null;
        }, tabId)
      )
      .toBeNull();

    await popup.close();
    await page.close();
  });

  test("renders German UI translations automatically when browser language is de", async () => {
    const deContext = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      locale: "de-DE",
      env: {
        ...process.env,
        LANG: "de_DE.UTF-8",
        LANGUAGE: "de_DE:de",
      },
      args: [
        "--lang=de",
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
      ],
    });

    try {
      let deSw = deContext.serviceWorkers()[0];
      if (!deSw) deSw = await deContext.waitForEvent("serviceworker");
      const deExtId = new URL(deSw.url()).host;

      const popup = await deContext.newPage();
      await popup.goto(`chrome-extension://${deExtId}/popup/popup.html`, {
        waitUntil: "domcontentloaded",
      });

      const docLang = await popup.evaluate(() => document.documentElement.lang);
      expect(docLang.toLowerCase()).toMatch(/^de/);
      await expect(popup.locator("#dash-tab-audits")).toContainText("Inspektoren & Audits");
      await expect(popup.locator("#dash-tab-overlays")).toContainText("Seiten-Overlays");
      await expect(popup.locator("#btn-quick-reload")).toHaveText("↻ Neu laden");
      await expect(popup.locator('#vp-preset-select option[value=""]')).toHaveText(
        "Standard (Browser)"
      );
      await expect(popup.locator('#vp-preset-select option[value="desktop-wide"]')).toHaveText(
        "Breiter Desktop (2560 × 1440)"
      );

      const deCollator = new Intl.Collator("de", { sensitivity: "base", numeric: true });
      const deAuditNames = await popup.locator("#dash-panel-audits .tool-name").allTextContents();
      expect(deAuditNames.length).toBe(14);
      expect(deAuditNames).toEqual(deAuditNames.toSorted((a, b) => deCollator.compare(a, b)));
      const deOverlayNames = await popup
        .locator("#dash-panel-overlays .tool-name")
        .allTextContents();
      expect(deOverlayNames.length).toBe(14);
      expect(deOverlayNames).toEqual(deOverlayNames.toSorted((a, b) => deCollator.compare(a, b)));
      await popup.close();
    } finally {
      await deContext.close();
    }
  });
});
