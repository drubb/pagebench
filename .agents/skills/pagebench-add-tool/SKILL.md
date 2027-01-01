---
name: pagebench-add-tool
description: >-
  End-to-end checklist for adding a new popup audit/inspector tool or on-demand
  page overlay tool to the PageBench Chrome extension. Use when the user asks to
  add, scaffold, or wire a new PageBench audit, inspector, or overlay tool.
---

# Add a New PageBench Tool

Follow this checklist whenever adding a new **popup audit/inspector** or **on-demand page overlay** to PageBench so all registration points, i18n catalogs, Viewport Preview support, docs, and tests stay in sync.

## 1. Decide the Tool Type & Read a Reference Implementation

- **Popup audit/inspector** (runs on demand inside the popup, renders a report view):
  - Read an existing module in `popup/tools/` (for example `popup/tools/svg.js` or `popup/tools/colors.js`), `popup/tools/shared.js`, and `popup/tools/ui.js`.
- **On-demand page overlay** (injects Shadow DOM UI onto the inspected page + has a popup control/summary view):
  - Read `content/overlay-shared.js` and an existing overlay in `content/` (for example `content/touch-targets.js` or `content/zindex-inspector.js`).

## 2. Implement the Core Tool

### If adding a Popup Audit (`popup/tools/<tool>.js`)
1. Export a factory function `create<ToolName>(onSummaryChange)` that returns `load(tab)` and `refresh()`. Report the dashboard status with `createSummary()`, and build the view with the helpers in `popup/tools/ui.js`.
2. Use `runInPage(tab, func)` from `popup/tools/shared.js` for code in the page (after `injectPageHelpers(tab)` if it needs `window.__pageBenchShared`), and pass `{ frameId }` to `chrome.tabs.sendMessage` so the audit works inside the Viewport Preview iframe as well as normal tabs. Never rely on `allFrames: true` (fails on preview tabs).
3. Guard against restricted URLs with `isInjectableUrl(url)` from `popup/tools/shared.js`.
4. If the tool needs `cookies` or `contentSettings`, request the optional permission synchronously inside the user-gesture click handler before any `await`.
5. Use `t(key, substitutions, fallback)` for all user-facing strings.

### If adding a Page Overlay (`content/<tool>.js`)
1. Wrap the script in an IIFE guarded by a unique `window.__pageBench<ToolName>` instance key so repeated injections are idempotent.
2. Assume `content/overlay-shared.js` is injected first (`files: ["content/overlay-shared.js", "content/<tool>.js"]`); use its helpers for the host, pill, and card (`createShell`), pointer tracking (`createHover`), visible text and names, unscanned shadow roots/iframes, element bounds, scroll-and-highlight, and top-layer modal handling rather than duplicating them.
3. Render all overlay UI inside an isolated **Shadow DOM** host element with `data-pagebench="<tool>"`.
4. Include a compact HUD pill with a close (`×`) button that disables the overlay and notifies the service worker so the popup toggle state and toolbar badge stay in sync.
5. Batch large DOM scans/writes cleanly (e.g., `requestAnimationFrame` / yielding) to avoid blocking the host page.
6. Write each text with `t(key, substitutions, english)` or `tCount()` from `content/overlay-shared.js`, and add it to both catalogs. Technical terms need no key. Labels go to the popup already translated. Add the overlay to `OVERLAYS` in `tests/e2e/german.spec.mjs`.

## 3. Register the Overlay (Overlays Only)

1. Add the overlay to `OVERLAYS` in `popup/tools/shared.js` with `file: "content/<tool>.js"` and `prefix: "<PREFIX>"`. The service worker uses this table for badge sync, cleanup, and restore-on-navigation. The overlay must answer `<PREFIX>_GET_STATUS` and `<PREFIX>_SET_ENABLED`.
2. If the overlay has per-tab options, also add `options: "<key>"` there and answer `<PREFIX>_SET_OPTIONS`.
3. If the user can change these options in the page, add the message to `OPTION_MESSAGES` in `service-worker.js` with a `sanitize` function.
4. If the overlay cannot work in Viewport Preview (like Magnifier), explicitly disable it in preview mode and document why.

## 4. Wire the Popup UI & Routing

1. **`popup/popup.html`**:
   - Add the dashboard tile in `#dash-panel-audits` or `#dash-panel-overlays` with `data-i18n*` attributes and English fallback text.
   - Update the Audits or Overlays tab count badge.
   - Add the `<section id="view-<tool>" ...>` view markup and status pill (`#<tool>-status-pill`), using existing `popup/popup.css` tokens so light and dark modes work automatically.
2. **`popup/popup.js`**:
   - For audits: import `create<ToolName>` and add it to `AUDITS` under the name of its view.
   - For overlays: add a render function and an entry in `OVERLAY_UI`. Use `showOverlayState()` for the pill and switch, and `createListPanel()` for the result list. Toggle, refresh, options, and HUD-close sync then work without more code.
   - Respect MV3 CSP: no inline `<script>`, no inline event handlers (`addEventListener` only).

## 5. Update Localization (`_locales/`)

1. Add all new message keys (with identical placeholders) to both:
   - `_locales/en/messages.json`
   - `_locales/de/messages.json`
2. Ensure every `data-i18n*` element in `popup/popup.html` has exact English fallback text matching `_locales/en/messages.json` (`scripts/check.mjs` verifies parity and unused keys).

## 6. Update Documentation & Store Copy

1. Add the full description to `docs/tools.md` and one sentence to the table in `README.md`, and update the tool counts in both files.
2. Update `CHROMEWEBSTORE.md` (and `manifest.json` description / permission justifications if counts or permissions changed).
3. If the popup dashboard or overlay UI changed noticeably, note whether `docs/screenshots/` should be refreshed via `npm run screenshots`.

## 7. Add Tests & Verify

1. Add unit tests in `tests/unit/` for pure logic/helpers (if applicable).
2. Add or extend Playwright E2E coverage in `tests/e2e/` (toggle on/off, HUD `×` close, re-injection idempotency, restricted page handling, and Viewport Preview behavior if supported).
3. Run the full validation and test suite:
   ```sh
   npm run check && npm test
   ```
4. Fix any Biome, i18n parity, manifest, CSP, or test errors until `npm run check && npm test` passes cleanly.
