// Ways to open the popup without the toolbar icon: context menu item and keyboard shortcut.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0969da"/></svg>';

const FILES = {
  "/": ["text/html", '<!DOCTYPE html><link rel="manifest" href="/app.webmanifest"><h1>App</h1>'],
  "/icon.svg": ["image/svg+xml", ICON_SVG],
  "/app.webmanifest": [
    "application/manifest+json",
    JSON.stringify({
      name: "PageBench Test App",
      start_url: "/",
      display: "standalone",
      icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
    }),
  ],
};

test.describe("Opening the popup without the toolbar icon", () => {
  let server;
  let url;
  let ext;
  let home;

  test.beforeAll(async () => {
    const started = await startServer((req, res) => {
      const [type, body] = FILES[req.url] ?? ["text/plain", ""];
      res.writeHead(FILES[req.url] ? 200 : 404, { "Content-Type": type });
      res.end(body);
    });
    server = started.server;
    url = `${started.origin}/`;
    // Chrome writes launchers and icons of installed apps to the home folder
    home = fs.mkdtempSync(path.join(os.tmpdir(), "pagebench-home-"));
    ext = await launchExtension({
      env: {
        HOME: home,
        XDG_DATA_HOME: path.join(home, ".local/share"),
        XDG_CONFIG_HOME: path.join(home, ".config"),
      },
    });
  });

  test.afterAll(async () => {
    await ext?.context.close();
    server?.close();
    if (home) fs.rmSync(home, { recursive: true, force: true });
  });

  const countPopups = () =>
    ext.serviceWorker.evaluate(
      async () => (await chrome.runtime.getContexts({ contextTypes: ["POPUP"] })).length
    );

  // Playwright cannot open the native context menu, so this sends the event of a click
  const clickMenuItem = (windowType) =>
    ext.serviceWorker.evaluate(async (type) => {
      const windows = await chrome.windows.getAll({ populate: true, windowTypes: [type] });
      const tab = windows[0].tabs.find((t) => t.active);
      chrome.contextMenus.onClicked.dispatch({ menuItemId: "open-pagebench" }, tab);
    }, windowType);

  // Playwright does not list action popups as pages, so this reads the popup through CDP
  const readPopupHost = async (cdp) => {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const popup = targetInfos.find((t) => t.url === `${ext.extensionUrl}/popup/popup.html`);
    if (!popup) return null;
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: popup.targetId });
    const reply = new Promise((resolve) => {
      cdp.once("Target.receivedMessageFromTarget", ({ message }) => resolve(JSON.parse(message)));
    });
    await cdp.send("Target.sendMessageToTarget", {
      sessionId,
      message: JSON.stringify({
        id: 1,
        method: "Runtime.evaluate",
        params: { expression: 'document.getElementById("host-pill")?.textContent' },
      }),
    });
    const { result } = await reply;
    await cdp.send("Target.detachFromTarget", { sessionId });
    return result?.result?.value;
  };

  test("Chrome accepts the suggested shortcut", async () => {
    // Chrome silently ignores shortcuts that it uses itself
    const commands = await ext.serviceWorker.evaluate(() => chrome.commands.getAll());
    expect(commands.find((c) => c.name === "_execute_action")?.shortcut).toBeTruthy();
  });

  test("the context menu item exists once after repeated install events", async () => {
    await ext.serviceWorker.evaluate(() =>
      chrome.runtime.onInstalled.dispatch({ reason: "update" })
    );
    // update() rejects if the item does not exist
    await expect(async () => {
      await ext.serviceWorker.evaluate(() => chrome.contextMenus.update("open-pagebench", {}));
    }).toPass({ timeout: 5000 });
  });

  test("the context menu item opens the popup in tab windows and in installed web apps", async () => {
    const page = await ext.context.newPage();
    await page.goto(url);

    await clickMenuItem("normal");
    await expect.poll(countPopups).toBe(1);
    // A busy computer can lose the first click, before the popup has the focus
    await expect(async () => {
      await page.mouse.click(50, 50);
      expect(await countPopups()).toBe(0);
    }).toPass({ timeout: 5000 });

    const cdp = await ext.context.newCDPSession(page);
    const { appId } = await cdp.send("Page.getAppId");
    await cdp.send("PWA.install", { manifestId: appId, installUrlOrBundleUrl: url });
    try {
      await cdp.send("PWA.changeAppUserSettings", {
        manifestId: appId,
        displayMode: "standalone",
      });
      const appPagePromise = ext.context.waitForEvent("page");
      await cdp.send("PWA.launch", { manifestId: appId });
      const appPage = await appPagePromise;
      await appPage.waitForLoadState();
      expect(await appPage.evaluate(() => matchMedia("(display-mode: standalone)").matches)).toBe(
        true
      );
      // Only the app window shows the site now, so the host name proves that the popup found it
      await page.goto("about:blank");
      await appPage.bringToFront();

      await clickMenuItem("app");
      await expect.poll(() => readPopupHost(cdp)).toBe(new URL(url).hostname);
    } finally {
      await cdp.send("PWA.uninstall", { manifestId: appId });
    }
  });
});
