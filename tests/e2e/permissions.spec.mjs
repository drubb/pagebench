// Features that need the optional permissions: the JS toggle and the cookie checks.
import { expect, test } from "@playwright/test";
import { launchExtension, startServer } from "./helpers.mjs";

const PAGE = `<!DOCTYPE html><html lang="en"><head><title>Off</title></head><body>
  <h1>Page</h1><a id="link" href="/a">Link</a><div style="height:2000px"></div>
  <script>document.title = "On";</script></body></html>`;

test.describe("optional permissions", () => {
  let ext;
  let server;
  let origin;

  test.beforeAll(async () => {
    ({ server, origin } = await startServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PAGE);
    }));
    ext = await launchExtension({ granted: ["contentSettings", "cookies"] });
  });

  test.afterAll(async () => {
    await ext?.context.close();
    server?.close();
  });

  // Playwright cannot run code in a page without JavaScript, but the extension can
  const inPage = (tabId, func, ...args) =>
    ext.serviceWorker.evaluate(
      async ([id, source, values]) => {
        const actions = {
          title: () => document.title,
          scroll: (y) => window.scrollTo({ top: y, behavior: "instant" }),
          addLink: () => document.body.append(document.querySelector("#link").cloneNode(true)),
          pill: () =>
            document.querySelector('[data-pagebench="link-inspector"]').shadowRoot.textContent,
          frames: () => document.querySelectorAll('[data-pagebench="highlight"]').length,
          pulses: () =>
            document
              .querySelector('[data-pagebench="link-inspector"]')
              .shadowRoot.querySelectorAll(".pulse").length,
        };
        const [injection] = await chrome.scripting.executeScript({
          target: { tabId: id },
          func: actions[source],
          args: values,
        });
        return injection.result;
      },
      [tabId, func, args]
    );

  const setToggle = async (popup, id, checked) => {
    // The switch can be on a view that is not open
    await popup.locator(id).evaluate((input) => input.click());
    await expect(popup.locator(id)).toBeChecked({ checked });
    await expect(popup.locator("#btn-quick-reload")).toHaveClass(/is-needed/);
    await expect(popup.locator(id)).toBeEnabled();
  };

  test("the tools work on a page without JavaScript", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/js`);
    const popup = await ext.openPopup(tabId);
    expect(await inPage(tabId, "title")).toBe("On");

    await setToggle(popup, "#toggle-net-js", false);
    await page.reload();
    expect(await inPage(tabId, "title")).toBe("Off");

    await popup.click('[data-open-view="vitals"]');
    await expect(popup.locator("#view-vitals")).toContainText("Total elements");
    await expect(popup.locator("#view-vitals")).toContainText(
      "From the HTML that the server sends"
    );

    // The frame of an audit appears and goes away
    await page.bringToFront();
    await popup.evaluate(async (id) => {
      const { highlightInPage } = await import("./tools/shared.js");
      await highlightInPage(await chrome.tabs.get(id), "#link", "#cf222e");
    }, tabId);
    await expect.poll(() => inPage(tabId, "frames")).toBe(1);
    await expect.poll(() => inPage(tabId, "frames")).toBe(0);

    // So does the frame of an overlay, which also counts new links
    const send = (message) =>
      ext.serviceWorker.evaluate(([id, m]) => chrome.tabs.sendMessage(id, m), [tabId, message]);
    await ext.serviceWorker.evaluate(
      (id) =>
        chrome.scripting.executeScript({
          target: { tabId: id },
          files: ["content/overlay-shared.js", "content/link-inspector.js"],
        }),
      tabId
    );
    const status = await send({ type: "LINKS_SET_ENABLED", enabled: true });
    expect(status.enabled).toBe(true);
    // Two changes in a row: the second one has to wait for the pause between two scans
    await inPage(tabId, "addLink");
    await inPage(tabId, "addLink");
    await expect.poll(() => inPage(tabId, "pill")).toContain("Links · 3");
    await send({ type: "LINKS_FOCUS_LINK", index: 0 });
    await expect.poll(() => inPage(tabId, "pulses")).toBe(1);
    await expect.poll(() => inPage(tabId, "pulses")).toBe(0);
    await send({ type: "LINKS_SET_ENABLED", enabled: false });

    // The Magnifier takes a new picture after a scroll
    await ext.serviceWorker.evaluate(() => {
      const capture = chrome.tabs.captureVisibleTab.bind(chrome.tabs);
      globalThis.captures = 0;
      chrome.tabs.captureVisibleTab = (...args) => {
        globalThis.captures++;
        return capture(...args);
      };
    });
    const captures = () => ext.serviceWorker.evaluate(() => globalThis.captures);
    const magnifier = popup.locator("#toggle-mag-detail");
    await magnifier.evaluate((input) => input.click());
    await expect.poll(captures).toBe(1);
    await inPage(tabId, "scroll", 500);
    await expect.poll(captures).toBe(2);
    await magnifier.evaluate((input) => input.click());
    await expect(magnifier).not.toBeChecked();

    await setToggle(popup, "#toggle-net-js", true);
    await page.reload();
    expect(await inPage(tabId, "title")).toBe("On");
    await popup.close();
    await page.close();
  });

  test("the cookie check and the Storage Inspector read the cookies of the site", async () => {
    const { page, tabId } = await ext.openLive(`${origin}/cookies`);
    await ext.serviceWorker.evaluate(async (url) => {
      await chrome.cookies.set({ url, name: "fe_typo_user", value: "1" });
      await chrome.cookies.set({ url, name: "theme", value: "dark", httpOnly: true });
    }, `${origin}/`);
    const popup = await ext.openPopup(tabId);
    await popup.click('[data-open-view="storage"]');
    await expect(popup.locator("#storage-stat-cookies")).toHaveText("2");

    // The check runs only for https:// pages, so give the audit such an address
    const text = await popup.evaluate(async (id) => {
      const getAll = chrome.cookies.getAll.bind(chrome.cookies);
      chrome.cookies.getAll = (q) => getAll({ ...q, url: q.url.replace("https:", "http:") });
      const { createSecurityAudit } = await import("./tools/security.js");
      const tab = await chrome.tabs.get(id);
      const audit = createSecurityAudit(() => {});
      await audit.load({ ...tab, url: tab.url.replace("http:", "https:") });
      await audit.refresh();
      return document.getElementById("view-security").textContent;
    }, tabId);
    expect(text).toContain("2 missing Secure · 1 session-like missing HttpOnly.");
    expect(text).toContain("Session-like without HttpOnly: fe_typo_user");
    await popup.close();
    await page.close();
  });
});
