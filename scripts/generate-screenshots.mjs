#!/usr/bin/env node
// Generates real 1280x800 Chrome Web Store & GitHub preview screenshots,
// a 440x280 small promo tile, and a 1400x560 marquee promo tile using Playwright + the live unpacked extension.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "docs", "screenshots");

// Realistic hero illustration SVG served as an actual image asset
const HERO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
  <defs>
    <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e3a8a"/>
    </linearGradient>
    <linearGradient id="g2" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#818cf8"/>
    </linearGradient>
  </defs>
  <rect width="480" height="300" rx="16" fill="url(#g1)"/>
  <rect x="28" y="28" width="424" height="34" rx="8" fill="#1e293b"/>
  <circle cx="48" cy="45" r="5" fill="#f87171"/>
  <circle cx="66" cy="45" r="5" fill="#fbbf24"/>
  <circle cx="84" cy="45" r="5" fill="#34d399"/>
  <rect x="114" y="39" width="210" height="12" rx="6" fill="#334155"/>
  <rect x="28" y="80" width="186" height="192" rx="10" fill="#1e293b"/>
  <rect x="44" y="98" width="96" height="12" rx="6" fill="url(#g2)"/>
  <rect x="44" y="124" width="150" height="10" rx="5" fill="#475569"/>
  <rect x="44" y="144" width="132" height="10" rx="5" fill="#334155"/>
  <rect x="44" y="176" width="154" height="76" rx="8" fill="#0f172a"/>
  <path d="M58 232 L92 204 L126 218 L162 190 L184 202" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="232" y="80" width="220" height="90" rx="10" fill="#1e293b"/>
  <rect x="248" y="98" width="110" height="12" rx="6" fill="#34d399"/>
  <rect x="248" y="122" width="180" height="10" rx="5" fill="#475569"/>
  <rect x="248" y="142" width="144" height="10" rx="5" fill="#334155"/>
  <rect x="232" y="186" width="220" height="86" rx="10" fill="#1e293b"/>
  <rect x="248" y="204" width="84" height="22" rx="6" fill="#2563eb"/>
  <rect x="342" y="204" width="84" height="22" rx="6" fill="#334155"/>
  <rect x="248" y="240" width="176" height="12" rx="6" fill="#475569"/>
</svg>`;

function startDemoServer() {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, "http://127.0.0.1");

    if (reqUrl.pathname === "/hero-dashboard.svg") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=31536000, immutable",
        ETag: '"hero-v1"',
      });
      res.end(HERO_SVG);
      return;
    }

    if (reqUrl.pathname === "/styles.css") {
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
        ETag: '"css-v1"',
      });
      res.end(`
        :root {
          --brand: #0969da;
          --brand-dark: #0550ae;
          --surface: #f6f8fa;
          --ink: #1f2328;
          --muted: #656d76;
          --border: #d0d7de;
          --radius: 12px;
        }
        * { box-sizing: border-box; }
        body {
          margin: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: var(--ink);
          background: #ffffff;
          line-height: 1.5;
        }
        header {
          position: sticky;
          top: 0;
          z-index: 20;
          background: rgba(255, 255, 255, 0.94);
          border-bottom: 1px solid var(--border);
          backdrop-filter: blur(8px);
        }
        .wrap { max-width: 1120px; margin: 0 auto; padding: 0 32px; }
        .nav-bar {
          height: 64px;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .logo { font-weight: 800; font-size: 18px; color: var(--ink); text-decoration: none; }
        .logo span { color: var(--brand); }
        nav { display: flex; gap: 24px; align-items: center; }
        nav a { color: var(--muted); text-decoration: none; font-size: 14px; font-weight: 500; }
        nav a.cta {
          background: var(--brand);
          color: #fff;
          padding: 8px 16px;
          border-radius: 8px;
          font-weight: 600;
        }
        .hero {
          display: grid;
          grid-template-columns: 1.1fr 0.9fr;
          gap: 44px;
          align-items: center;
          padding: 56px 0 44px;
        }
        .eyebrow {
          display: inline-block;
          font-size: 12px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: var(--brand);
          background: #ddf4ff;
          padding: 4px 10px;
          border-radius: 999px;
          margin-bottom: 14px;
        }
        h1 { margin: 0 0 14px; font-size: 40px; line-height: 1.15; letter-spacing: -0.02em; }
        .lead { margin: 0 0 24px; font-size: 17px; color: var(--muted); max-width: 520px; }
        .actions { display: flex; gap: 12px; align-items: center; }
        .btn-primary {
          display: inline-flex; align-items: center;
          padding: 11px 20px; border-radius: 8px; border: none;
          background: var(--brand); color: #fff; font-weight: 600; font-size: 14px;
          cursor: pointer; text-decoration: none;
        }
        .btn-secondary {
          display: inline-flex; align-items: center;
          padding: 11px 20px; border-radius: 8px; border: 1px solid var(--border);
          background: #fff; color: var(--ink); font-weight: 600; font-size: 14px;
          cursor: pointer; text-decoration: none;
        }
        .btn-tiny {
          padding: 2px 6px; font-size: 11px; border: 1px solid var(--border);
          background: var(--surface); border-radius: 4px; color: #8c959f;
        }
        .hero-card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 16px;
          padding: 16px;
          box-shadow: 0 16px 40px rgba(15, 23, 42, 0.08);
        }
        .hero-card img { display: block; width: 100%; height: auto; border-radius: 10px; }
        .cards {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 20px;
          padding: 20px 0 48px;
        }
        .card {
          padding: 20px;
          border: 1px solid var(--border);
          border-radius: var(--radius);
          background: #fff;
        }
        .card h2 { margin: 0 0 8px; font-size: 17px; }
        .card p { margin: 0; font-size: 14px; color: var(--muted); }
        .low-contrast { color: #b4bac2; font-size: 13px; margin-top: 8px; }
        footer {
          border-top: 1px solid var(--border);
          background: var(--surface);
          padding: 22px 0;
          font-size: 13px;
          color: var(--muted);
        }
        .footer-row { display: flex; justify-content: space-between; align-items: center; }
      `);
      return;
    }

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Acme Cloud: Web Platform Diagnostics Demo</title>
  <meta name="description" content="Fast edge deployments, observability, and frontend performance analytics for modern web teams." />
  <meta property="og:title" content="Acme Cloud: Web Platform Diagnostics" />
  <meta property="og:description" content="Ship reliable web apps with zero-config observability and automated quality gates." />
  <meta property="og:image" content="/hero-dashboard.svg" />
  <link rel="stylesheet" href="/styles.css" />
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"SoftwareApplication","name":"Acme Cloud","applicationCategory":"DeveloperApplication"}
  </script>
</head>
<body>
  <header>
    <div class="wrap nav-bar">
      <a href="#top" class="logo">Acme<span>Cloud</span></a>
      <nav aria-label="Main navigation">
        <a href="#features">Features</a>
        <a href="#pricing">Pricing</a>
        <a href="#docs">Docs</a>
        <a href="#start" class="cta">Get Started</a>
      </nav>
    </div>
  </header>

  <main class="wrap">
    <section class="hero" aria-label="Hero">
      <div>
        <span class="eyebrow">Release 4.2 · Edge Ready</span>
        <h1>Ship faster websites with confidence.</h1>
        <p class="lead">Monitor layout stability, accessibility, HTTP security headers, and asset caching across every preview deployment.</p>
        <div class="actions">
          <a href="#features" id="btn-cta-main" class="btn-primary">Start Free Trial</a>
          <a href="#docs" id="btn-cta-docs" class="btn-secondary">Read Documentation</a>
          <button type="button" class="btn-tiny" title="Compact action">v4.2</button>
        </div>
      </div>
      <div class="hero-card" id="hero-card">
        <img id="hero-img" src="/hero-dashboard.svg" width="480" height="300" alt="Acme Cloud analytics dashboard preview" />
      </div>
    </section>

    <section id="features" class="cards" aria-label="Platform capabilities">
      <article class="card">
        <h2>Edge Caching</h2>
        <p>Inspect Cache-Control lifetimes, ETags, and Brotli compression across static bundles.</p>
        <p class="low-contrast">Optional subtle helper text for contrast audit testing.</p>
      </article>
      <article class="card">
        <h2>Accessibility First</h2>
        <p>Verify ARIA landmarks, heading hierarchy, keyboard tab order, and WCAG 2.2 touch targets.</p>
      </article>
      <article class="card">
        <h2>Security Hardening</h2>
        <p>Audit Content-Security-Policy, HSTS, frame protection, and cookie flags in one click.</p>
      </article>
    </section>
  </main>

  <footer>
    <div class="wrap footer-row">
      <span>© 2026 Acme Cloud Demo</span>
      <span>Built for web developers</span>
    </div>
  </footer>
</body>
</html>`;

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self'",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cache-Control": "no-cache",
      ETag: '"doc-v1"',
      "Set-Cookie": "acme_session=demo_token_12345; HttpOnly; Secure; SameSite=Lax; Path=/",
    });
    res.end(html);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

async function openPopupForTab(context, extensionId, targetTabInfo, height = 580) {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 560, height });

  // Redirect popup's chrome.tabs.query({ active: true, currentWindow: true }) to our demo tab
  await popup.addInitScript((tabInfo) => {
    const origQuery = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (queryInfo) => {
      if (queryInfo?.active && queryInfo?.currentWindow) {
        return [tabInfo];
      }
      return origQuery(queryInfo);
    };
  }, targetTabInfo);

  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
    waitUntil: "networkidle",
  });
  await popup.waitForTimeout(300);
  return popup;
}

async function composeScreenshot(
  context,
  bgBuf,
  popupBuf,
  outPath,
  popupPos = { right: 24, top: 20 }
) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });

  const bgB64 = bgBuf.toString("base64");
  const popupB64 = popupBuf ? popupBuf.toString("base64") : null;

  await page.setContent(`<!DOCTYPE html>
  <html>
  <head>
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { width: 1280px; height: 800px; overflow: hidden; position: relative; background: #fff; }
      .bg { width: 1280px; height: 800px; display: block; object-fit: cover; }
      .popup-frame {
        position: absolute;
        top: ${popupPos.top}px;
        right: ${popupPos.right}px;
        border-radius: 12px;
        overflow: hidden;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.32), 0 0 0 1px rgba(15, 23, 42, 0.14);
        background: #fff;
      }
      .popup-frame img { display: block; width: 560px; height: auto; }
    </style>
  </head>
  <body>
    <img class="bg" src="data:image/png;base64,${bgB64}" />
    ${popupB64 ? `<div class="popup-frame"><img src="data:image/png;base64,${popupB64}" /></div>` : ""}
  </body>
  </html>`);

  await page.waitForTimeout(100);
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
}

async function generatePromoTile(context, outPath) {
  const iconB64 = fs.readFileSync(path.join(ROOT, "icons/icon-128.png")).toString("base64");
  const page = await context.newPage();
  await page.setViewportSize({ width: 440, height: 280 });

  await page.setContent(`<!DOCTYPE html>
  <html>
  <head>
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 440px;
        height: 280px;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: radial-gradient(circle at 85% 20%, #1d4ed8 0%, #0f172a 68%);
        color: #f8fafc;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 28px 30px;
        position: relative;
      }
      .grid-bg {
        position: absolute;
        inset: 0;
        background-image:
          linear-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px),
          linear-gradient(90deg, rgba(148, 163, 184, 0.08) 1px, transparent 1px);
        background-size: 28px 28px;
        pointer-events: none;
      }
      .top {
        position: relative;
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .icon {
        width: 78px;
        height: 78px;
        margin: -7px -7px -7px -9px;
        filter: drop-shadow(0 10px 20px rgba(0, 0, 0, 0.45));
      }
      h1 { font-size: 30px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.1; }
      .sub { font-size: 13.5px; color: #cbd5e1; margin-top: 5px; }
      .pills {
        position: relative;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .pill {
        font-size: 11.5px;
        font-weight: 600;
        padding: 5px 10px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #e2e8f0;
      }
      .pill-accent {
        background: rgba(56, 189, 248, 0.2);
        border-color: rgba(56, 189, 248, 0.45);
        color: #bae6fd;
      }
      .foot {
        position: relative;
        font-size: 11.5px;
        color: #94a3b8;
        display: flex;
        justify-content: space-between;
      }
    </style>
  </head>
  <body>
    <div class="grid-bg"></div>
    <div class="top">
      <img class="icon" src="data:image/png;base64,${iconB64}" />
      <div>
        <h1>PageBench</h1>
        <p class="sub">28 Web Developer Tools</p>
      </div>
    </div>
    <div class="pills">
      <span class="pill pill-accent">14 Audits</span>
      <span class="pill pill-accent">14 Overlays</span>
      <span class="pill pill-accent">Responsive Previews</span>
      <span class="pill">Accessibility</span>
      <span class="pill">CSP &amp; Headers</span>
      <span class="pill">Box Model</span>
      <span class="pill">Contrast</span>
      <span class="pill">Core Web Vitals</span>
      <span class="pill">SEO &amp; Meta</span>
      <span class="pill">Quick Toggles</span>
    </div>
    <div class="foot">
      <span>Runs Locally · Zero Tracking</span>
      <span>Chrome MV3</span>
    </div>
  </body>
  </html>`);

  await page.waitForTimeout(80);
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
}

async function generateMarqueeTile(context, popupBuf, outPath) {
  const iconB64 = fs.readFileSync(path.join(ROOT, "icons/icon-128.png")).toString("base64");
  const popupB64 = popupBuf.toString("base64");
  const page = await context.newPage();
  await page.setViewportSize({ width: 1400, height: 560 });

  await page.setContent(`<!DOCTYPE html>
  <html>
  <head>
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: 1400px;
        height: 560px;
        overflow: hidden;
        font-family: "Noto Sans", "Liberation Sans", "DejaVu Sans", Arial, sans-serif;
        background: radial-gradient(circle at 76% 24%, #1d4ed8 0%, #0f172a 64%);
        color: #f8fafc;
        display: grid;
        grid-template-columns: 1fr 560px;
        align-items: center;
        gap: 48px;
        padding: 44px 68px;
        position: relative;
      }
      .grid-bg {
        position: absolute;
        inset: 0;
        background-image:
          linear-gradient(rgba(148, 163, 184, 0.08) 1px, transparent 1px),
          linear-gradient(90deg, rgba(148, 163, 184, 0.08) 1px, transparent 1px);
        background-size: 32px 32px;
        pointer-events: none;
      }
      .glow {
        position: absolute;
        right: 90px;
        top: 50%;
        transform: translateY(-50%);
        width: 560px;
        height: 440px;
        background: radial-gradient(circle, rgba(56, 189, 248, 0.24) 0%, transparent 70%);
        pointer-events: none;
      }
      .copy {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 24px;
      }
      .brand-row {
        display: flex;
        align-items: center;
        gap: 20px;
      }
      .icon {
        width: 96px;
        height: 96px;
        margin: -9px -9px -9px -12px;
        filter: drop-shadow(0 14px 28px rgba(0, 0, 0, 0.5));
      }
      h1 {
        font-size: 54px;
        font-weight: 800;
        letter-spacing: -0.025em;
        line-height: 1.05;
      }
      .tagline {
        font-size: 21px;
        line-height: 1.45;
        color: #cbd5e1;
        max-width: 620px;
      }
      .pills {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
        max-width: 640px;
      }
      .pill {
        font-size: 14px;
        font-weight: 600;
        padding: 7px 14px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #e2e8f0;
      }
      .pill-accent {
        background: rgba(56, 189, 248, 0.2);
        border-color: rgba(56, 189, 248, 0.48);
        color: #bae6fd;
      }
      .foot {
        font-size: 14px;
        color: #94a3b8;
        display: flex;
        gap: 18px;
        align-items: center;
      }
      .dot {
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: #38bdf8;
      }
      .preview-wrap {
        position: relative;
        display: flex;
        justify-content: center;
        align-items: center;
      }
      .popup-card {
        border-radius: 14px;
        overflow: hidden;
        box-shadow:
          0 28px 64px rgba(2, 6, 23, 0.58),
          0 0 0 1px rgba(255, 255, 255, 0.22);
        background: #ffffff;
      }
      .popup-card img {
        display: block;
        width: 500px;
        height: auto;
      }
    </style>
  </head>
  <body>
    <div class="grid-bg"></div>
    <div class="glow"></div>
    <div class="copy">
      <div class="brand-row">
        <img class="icon" src="data:image/png;base64,${iconB64}" />
        <h1>PageBench</h1>
      </div>
      <p class="tagline">
        Inspect, audit, and visually debug any webpage: accessibility, security headers, performance, and on-page layout overlays in one popup.
      </p>
      <div class="pills">
        <span class="pill pill-accent">14 Audits &amp; Inspectors</span>
        <span class="pill pill-accent">14 Page Overlays</span>
        <span class="pill pill-accent">Responsive Previews</span>
        <span class="pill">Accessibility</span>
        <span class="pill">CSP &amp; Headers</span>
        <span class="pill">Core Web Vitals</span>
        <span class="pill">Box Model</span>
        <span class="pill">Color Contrast</span>
        <span class="pill">SEO &amp; Meta</span>
        <span class="pill">Storage &amp; Cookies</span>
        <span class="pill">Quick Toggles</span>
      </div>
      <div class="foot">
        <span>Runs Locally</span>
        <span class="dot"></span>
        <span>Zero Tracking</span>
        <span class="dot"></span>
        <span>Chrome Manifest V3</span>
      </div>
    </div>
    <div class="preview-wrap">
      <div class="popup-card">
        <img src="data:image/png;base64,${popupB64}" />
      </div>
    </div>
  </body>
  </html>`);

  await page.waitForTimeout(80);
  await page.screenshot({ path: outPath, type: "png" });
  await page.close();
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const demo = await startDemoServer();

  const context = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    locale: "en-US",
    env: {
      ...process.env,
      LANG: "en_US.UTF-8",
      LANGUAGE: "en_US:en",
      LC_ALL: "en_US.UTF-8",
    },
    args: ["--lang=en-US", `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`],
  });

  try {
    let sw = context.serviceWorkers()[0];
    if (!sw) sw = await context.waitForEvent("serviceworker");
    const extensionId = new URL(sw.url()).host;

    const demoPage = await context.newPage();
    await demoPage.setViewportSize({ width: 1280, height: 800 });
    await demoPage.goto(demo.url, { waitUntil: "networkidle" });
    // Reload once after SW is definitely ready so webRequest captures full main_frame headers
    await demoPage.reload({ waitUntil: "networkidle" });
    await demoPage.waitForTimeout(350);

    const tabInfo = await sw.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({ url });
      const t = tabs[0];
      for (let i = 0; i < 20; i++) {
        const stored = await chrome.storage.session.get(`res:${t.id}`);
        if (stored[`res:${t.id}`]) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      return { id: t.id, url: t.url, windowId: t.windowId, active: true };
    }, demo.url);

    // 1. Screenshot 1: Dashboard (Inspectors & Audits tab) over clean demo page
    const cleanBg = await demoPage.screenshot({ type: "png" });
    const popup1 = await openPopupForTab(context, extensionId, tabInfo, 580);
    await popup1.locator("#dash-tab-audits").click();
    await popup1.waitForTimeout(150);
    const popup1Buf = await popup1.screenshot({ type: "png" });
    await composeScreenshot(
      context,
      cleanBg,
      popup1Buf,
      path.join(OUT_DIR, "screenshot-1-dashboard-audits.png")
    );
    await popup1.close();

    // 2. Screenshot 2: Real ARIA Landmarks + Page Overlays tab
    await sw.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/aria-landmarks.js"],
      });
      await chrome.tabs.sendMessage(id, { type: "ARIA_SET_ENABLED", enabled: true });
      await chrome.storage.session.set({ [`aria:${id}`]: true });
    }, tabInfo.id);
    await demoPage.waitForTimeout(250);
    const ariaBg = await demoPage.screenshot({ type: "png" });

    const popup2 = await openPopupForTab(context, extensionId, tabInfo, 580);
    await popup2.locator("#dash-tab-overlays").click();
    await popup2.waitForTimeout(200);
    const popup2Buf = await popup2.screenshot({ type: "png" });
    await composeScreenshot(
      context,
      ariaBg,
      popup2Buf,
      path.join(OUT_DIR, "screenshot-2-overlays-aria.png")
    );
    await popup2.close();

    await sw.evaluate(async (id) => {
      await chrome.tabs.sendMessage(id, { type: "ARIA_SET_ENABLED", enabled: false });
      await chrome.storage.session.set({ [`aria:${id}`]: false });
    }, tabInfo.id);

    // 3. Screenshot 3: Security & CSP Audit (real grade & checks from captured headers)
    const popup3 = await openPopupForTab(context, extensionId, tabInfo, 600);
    await popup3.locator("#dash-tab-audits").click();
    await popup3.locator('[data-open-view="security"]').click();
    await popup3.waitForTimeout(350);
    const popup3Buf = await popup3.screenshot({ type: "png" });
    await composeScreenshot(
      context,
      cleanBg,
      popup3Buf,
      path.join(OUT_DIR, "screenshot-3-security-audit.png")
    );
    await popup3.close();

    // 4. Screenshot 4: Real Box Model & Spacing overlay hovered over CTA button
    await sw.evaluate(async (id) => {
      await chrome.scripting.executeScript({
        target: { tabId: id },
        files: ["content/overlay-shared.js", "content/box-model.js"],
      });
      await chrome.tabs.sendMessage(id, { type: "BOX_SET_ENABLED", enabled: true });
      await chrome.storage.session.set({ [`box:${id}`]: true });
    }, tabInfo.id);
    await demoPage.waitForTimeout(150);
    const ctaBox = await demoPage.locator("#btn-cta-main").boundingBox();
    await demoPage.mouse.move(ctaBox.x + ctaBox.width / 2, ctaBox.y + ctaBox.height / 2);
    await demoPage.waitForTimeout(250);
    const boxBg = await demoPage.screenshot({ type: "png" });
    await composeScreenshot(
      context,
      boxBg,
      null,
      path.join(OUT_DIR, "screenshot-4-box-model-overlay.png")
    );
    await sw.evaluate(async (id) => {
      await chrome.tabs.sendMessage(id, { type: "BOX_SET_ENABLED", enabled: false });
      await chrome.storage.session.set({ [`box:${id}`]: false });
    }, tabInfo.id);

    // 5. Screenshot 5: Real Header Inspector (showing 200 OK, CSP, HSTS & Set-Cookie: [redacted])
    const popup5 = await openPopupForTab(context, extensionId, tabInfo, 600);
    await popup5.locator("#dash-tab-audits").click();
    await popup5.locator('[data-open-view="headers"]').click();
    await popup5.waitForTimeout(300);
    const popup5Buf = await popup5.screenshot({ type: "png" });
    await composeScreenshot(
      context,
      cleanBg,
      popup5Buf,
      path.join(OUT_DIR, "screenshot-5-headers-inspector.png")
    );
    await popup5.close();

    // 6. Small Promo Tile (440x280) & Marquee Promo Tile (1400x560)
    await generatePromoTile(context, path.join(OUT_DIR, "promo-small-440x280.png"));
    await generateMarqueeTile(context, popup1Buf, path.join(OUT_DIR, "promo-marquee-1400x560.png"));

    await demoPage.close();
  } finally {
    await context.close();
    await demo.close();
  }

  console.log("Generated store & GitHub preview images in docs/screenshots/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
