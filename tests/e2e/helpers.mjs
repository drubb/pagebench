// Helpers for the Playwright specs that use the unpacked extension.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

export const EXTENSION_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function startServer(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, origin: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

const RUNTIME_FILES = ["service-worker.js", "_locales", "icons", "popup", "preview", "content"];

// Optional permissions need a prompt that a headless browser cannot show. This makes a copy of
// the extension in which they are required permissions.
function copyWithPermissions(granted) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pagebench-e2e-"));
  for (const entry of RUNTIME_FILES) {
    fs.cpSync(path.join(EXTENSION_PATH, entry), path.join(dir, entry), { recursive: true });
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(EXTENSION_PATH, "manifest.json"), "utf8"));
  manifest.permissions.push(...granted);
  manifest.optional_permissions = manifest.optional_permissions.filter((p) => !granted.includes(p));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
  return dir;
}

export async function launchExtension({ env = {}, granted = [], args = [] } = {}) {
  const extensionPath = granted.length > 0 ? copyWithPermissions(granted) : EXTENSION_PATH;
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    locale: "en-US",
    env: { ...process.env, LANG: "en_US.UTF-8", LANGUAGE: "en_US:en", ...env },
    viewport: { width: 1366, height: 768 },
    // Playwright hides scrollbars, but in Chrome on Windows and Linux they take space in the page
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      ...args,
    ],
  });
  if (extensionPath !== EXTENSION_PATH) {
    context.on("close", () => fs.rmSync(extensionPath, { recursive: true, force: true }));
  }
  const serviceWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  const extensionUrl = `chrome-extension://${new URL(serviceWorker.url()).host}`;

  async function openLive(url) {
    const page = await context.newPage();
    await page.goto(url);
    const tabId = await serviceWorker.evaluate(
      async (u) => (await chrome.tabs.query({})).find((tab) => tab.url === u)?.id,
      url
    );
    expect(tabId).toBeTruthy();
    return { page, tabId, url };
  }

  // Opens the popup page as a tab that treats the given tab as the active one
  async function openPopup(tabId) {
    const popup = await context.newPage();
    await popup.addInitScript((id) => {
      const query = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async (q) => (q?.active ? [await chrome.tabs.get(id)] : query(q));
    }, tabId);
    await popup.goto(`${extensionUrl}/popup/popup.html`);
    return popup;
  }

  return { context, serviceWorker, extensionUrl, openLive, openPopup };
}
