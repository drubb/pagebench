# AGENTS.md

Guidance for AI coding agents working in **PageBench**, a Manifest V3 Chrome extension that bundles 14 popup audit/inspector tools, 14 on-demand page overlay tools, responsive viewport preview, and 4 quick toggles.

## Project Skills

Project skills live in `.agents/skills/` (six external skills tracked in `skills-lock.json`, plus two local PageBench skills). If your tool does not auto-discover `.agents/skills/`, read the matching `.agents/skills/<name>/SKILL.md` (and any files it references relative to that skill folder) before starting a relevant task:

Local PageBench skills:
- **`.agents/skills/pagebench-add-tool`**: End-to-end checklist for adding a new popup audit/inspector or on-demand page overlay (code, service worker, popup UI, i18n, docs, and tests).
- **`.agents/skills/pagebench-release`**: Guided release workflow around `scripts/release.mjs` (git/changelog review, doc/screenshot checks, dry-run, tagging, and CWS ZIP handoff).

From [`GoogleChrome/modern-web-guidance`](https://github.com/GoogleChrome/modern-web-guidance):
- **`.agents/skills/modern-web-guidance`**: Modern HTML, CSS, DOM, accessibility, performance, and client-side JS best practices. Search and retrieve relevant guides **before** building or updating UI, CSS, or client-side JS.
- **`.agents/skills/chrome-extensions`**: Manifest V3 Chrome extension development **and Chrome Web Store publishing** (see `references/webstore/` for `CHROMEWEBSTORE.md`, store listing copy, privacy policy, and pre-publish review checklist).

From [`github/awesome-copilot`](https://github.com/github/awesome-copilot):
- **`.agents/skills/git-commit`**: Diff review and Conventional Commits (`git commit` only; no push/rebase/history rewrites).
- **`.agents/skills/github-issues`**: Creating, updating, and managing GitHub issues via GitHub MCP tools or `gh api`.
- **`.agents/skills/create-github-action-workflow-specification`**: Formal specifications for GitHub Actions CI/CD workflows.
- **`.agents/skills/editorconfig`**: Maintaining `.editorconfig` formatting conventions across editors.

Update external skills later with `npx skills update`. Do not edit them: `.agents/skills/LICENSES.md` calls them unmodified copies and contains their licenses. Update this file if you add or remove an external skill.

## Browser Support

**Browser Support:** Chrome / Chromium 128 or newer (Manifest V3, `minimum_chrome_version` in `manifest.json`). No Safari/Firefox cross-browser polyfills or build-time transpilation. Prefer native, dependency-free web platform APIs supported in current Chrome; keep any fallback lightweight and inline.

## Stack & Structure

Pure vanilla **HTML, CSS, and JavaScript** with no bundler, no runtime dependencies, and no build step (`package.json` only pins dev tooling: `@biomejs/biome` and `@playwright/test`). The repository root loads directly as an unpacked extension.

```text
pagebench/
├── manifest.json              # MV3 manifest (permissions, optional_permissions, host_permissions, default_locale)
├── service-worker.js          # Module SW: header capture, DNR rules, badge sync, context menu, message routing
├── _locales/                  # Native chrome.i18n catalogs (en default, de)
├── icons/                     # 16×16, 32×32, 48×48, 128×128 PNG icons
├── popup/
│   ├── popup.html             # Dashboard (Audits & Overlays tabs) + all tool views
│   ├── popup.css              # Shared light/dark theme via color-scheme & custom properties
│   ├── popup.js               # View router, overlay toggles, quick toggles, dashboard wiring
│   └── tools/                 # 14 ES modules + shared.js (logic, also for the worker) + ui.js (DOM helpers) + markup.js (HTML checks) + json-ld.js (structured data) + link-check.js (broken links) + site-files.js, site-files-view.js (files for crawlers) + security-txt.js + hosting.js (network operator) + support-dates.js (end of support)
├── preview/
│   ├── preview.html           # Centered responsive device-frame iframe preview page
│   ├── preview.css            # Light/dark canvas & phone/tablet/desktop bezels
│   ├── preview.js             # Presets, custom size, rotation, scaling, notices, reload, exit
│   ├── breakpoints.js         # Reads the breakpoints from the media queries of the page
│   ├── screenshot.js          # Pictures of the page in the frame, joined from several parts
│   ├── full-page.js           # Picture of the whole page, scrolled step by step
│   ├── select-area.js         # Box that the user draws over the page
│   └── viewport-tag.js        # Layout width that a phone uses for the viewport tag of the page
├── content/
│   ├── *.js                   # 14 on-demand Shadow DOM overlay scripts
│   ├── overlay-shared.js      # Helpers for all content scripts, injected before each of them
│   ├── css-disabler.js        # Live CSS & inline style disable/restore helper
│   └── image-placeholders.js  # Live W × H wireframe image placeholder toggle
├── scripts/
│   ├── check.mjs              # Manifest, PNG, CSP, i18n parity, docs sync & JS syntax validator
│   ├── package.sh             # Deterministic runtime-only ZIP packager for CWS / GitHub Releases
│   ├── release.mjs            # Version bumper, check/test runner, and Git commit/tag helper
│   └── generate-screenshots.mjs # Playwright Chromium generator for CWS & README preview PNGs
├── tests/
│   ├── unit/*.test.mjs        # Built-in node --test unit tests
│   └── e2e/*.spec.mjs         # Playwright real-Chromium MV3 tests (extension, preview, accuracy, regressions, skip-links, site-defects, audit-checks, overlay-checks, overlay-edges, site-files, sticky-header, german, permissions, launch; shared helpers.mjs)
└── docs/
    ├── tools.md               # Full description of all tools (README.md has one sentence per tool)
    └── screenshots/           # Generated 1280×800 screenshots & CWS promo tiles (440×280, 1400×560)
```

## Architecture & Conventions

### Manifest V3 & Permissions
- Keep `manifest_version: 3` with no MV2 APIs, no inline `<script>` tags, and no inline event handlers (`addEventListener` only).
- `popup/popup.html` and `popup/popup.css` share strict extension CSP: do not use `eval()`, `new Function()`, or remote scripts.
- All `icons` / `default_icon` entries must point to real PNG files at their exact pixel dimensions.
- When changing `manifest.json` permissions or `host_permissions`, keep justifications clear and specific (and update `CHROMEWEBSTORE.md` if present).

### Service Worker (`service-worker.js`)
- Treat the service worker as ephemeral: store **no** persistent state in top-level variables. Use `chrome.storage.session` for per-tab transient state (`req:<tabId>`, `res:<tabId>`, `<tool>:<tabId>`, `hfOpts:<tabId>`, `htmlOpts:<tabId>`, `magOpts:<tabId>`, `gridOpts:<tabId>`, `netCacheOff:<tabId>`, `netCssOff:<tabId>`, `netImgOff:<tabId>`, `vp:<tabId>`) and `chrome.storage.local` for user preferences (including `jsBlockedPatterns`).
- Redact sensitive auth/cookie headers (`authorization`, `proxy-authorization`, `cookie`, `set-cookie`) to `"[redacted]"` in `normalizeHeaders()` before storing in `chrome.storage.session`.
- Keep `cookies` and `contentSettings` in `optional_permissions` and request them synchronously inside popup user-gesture handlers before any `await`.
- Use `async`/`await` (no `.then()` chains), validate `sender` and `tabId` on `chrome.runtime.onMessage`, and return `true` only when replying asynchronously.
- Allocate `declarativeNetRequest` session rule IDs dynamically in `1..5000` via `chrome.declarativeNetRequest.getSessionRules()` instead of multiplying `tabId`.
- The context menu item and the `_execute_action` command open the same popup in windows without a visible toolbar icon (PWAs). Pass `tab.windowId` to `chrome.action.openPopup()`, so that the popup's `currentWindow` query finds the right tab.
- `res:<tabId>` also holds `redirects`: the earlier responses with the same `requestId`. Chrome keeps this ID during a redirect chain. `ip` and `fromCache` come from `onResponseStarted`, because Chrome does not supply them in `onHeadersReceived`. Requests with `Sec-Purpose: prefetch` are not visits, so the worker ignores them. There is no record for a page from the site's own service worker or from the back/forward cache: a normal reload does not help in the first case, so use `reloadTab(tab, { bypassCache: true })`. In the Viewport Preview, that reload does not bypass the service worker, because the page is in a frame.
- Clean up per-tab session state and rules on both `chrome.tabs.onRemoved` and `chrome.tabs.onReplaced`.

### Viewport Preview (`preview/`)
- `preview/preview.html` shows the inspected page in an iframe. It changes only the page size. Do not describe it as device emulation in UI text or docs, and keep the limits in `docs/tools.md` current.
- `vp:<tabId>` holds size, `fit`, `deviceWidth`, `viewportTag`, `frameId`, `url`, and the notice flag. The worker updates `frameId` and `url` from `chrome.webNavigation`, which also reports pages from a site's service worker, `pushState`, and fragment changes. Do not use `webRequest` for this.
- Tools must reach the page through its frame. Use `frameTarget(tab)` from `popup/tools/shared.js` for `chrome.scripting`, and pass `{ frameId }` to `chrome.tabs.sendMessage`. `allFrames: true` fails in a preview tab because the top document is an extension page.
- In the worker, accept overlay messages from `isOverlaySender` (top frame or preview frame), and use `sender.url` instead of `sender.tab.url` for the page URL in the preview.
- Overlays and the CSS/Img toggles are restored in the frame on `webNavigation.onCompleted`.
- Framing rules come from `buildEmbedRules()`. Requests of a site's own service worker have no tab ID, so `syncWorkerEmbedRules()` keeps separate rules that match only requests started by the preview page. `retryBlockedPreviewPage()` loads a page again if Chrome blocks it after a link. Do not widen these rules to whole hosts: they would remove security headers for the same site in other tabs.
- `preview.js` makes the scrollbars in phone and tablet frames thin with a user style (`chrome.scripting.insertCSS`, `origin: "USER"`). Do not add `!important` or `scrollbar-width`: they would show scrollbars that a page hides. Desktop frames keep the scrollbars of the browser.
- Chrome ignores the viewport tag in a frame. `getLayoutSize()` in `viewport-tag.js` calculates the layout size that Chrome uses on a phone, and `preview.js` gives the frame this size and scales `#page-layer` to the size of the device (`#screen`). `viewport` is the size of the device, and `layout` is the size of the page: use `layout` for everything that happens in the page, such as breakpoints and screenshots. `viewportTag` is `null` for a page without a tag, and `undefined` if it is not known yet. `tests/unit/viewport-tag.test.mjs` contains the widths from the phone emulation of Chrome (Playwright with `isMobile: true`). Measure new cases there, and do not guess them.
- `breakpoints.js` lists the first whole pixel width on the upper side of each layout change, so `max-width: 768px` belongs to 769 and not to 768. `collectMediaRules()` runs in the page and must not use anything from outside. Add a case to `tests/unit/breakpoints.test.mjs` for each new media query syntax.
- `screenshot.js` uses `chrome.tabs.captureVisibleTab`, which allows two calls per second and shows only the visible tab. It moves the frame at full size behind the canvas and joins the parts. All positions are whole screen pixels, so that no seams appear. `layoutViewport()` must not run during that time.
- `full-page.js` scrolls the page and keeps the height of the frame, because a taller frame changes `100vh` and the layout. It marks fixed and sticky elements with `data-pagebench-shot` and styles them with a user style, and it must restore the page also after a cancel or an error. Images and `IntersectionObserver` in a frame react only to the part that is inside the window, so it moves the frame before it waits for them.
- During a screenshot, `#task-bar` covers the toolbar. Do not show anything above the canvas in that time, because it would be in the picture.
- The options of the Screenshot button are in `chrome.storage.local` (`screenshotOptions`). If the clipboard fails, the preview offers the picture as a file.
- The Magnifier (tab screenshot coordinates) and the JS toggle (Chrome applies the setting of the top page) stay disabled in the preview.

### Popup (`popup/`)
- Keep popup UI consistent with `popup/popup.css` tokens and support both light and dark modes (`color-scheme: light dark` and `@media (prefers-color-scheme: dark)`).
- Each audit/inspector in `popup/tools/` is an ES module wired into `popup/popup.js` and its corresponding view in `popup/popup.html`.
- Do not copy shared logic into single tools:
  - `popup/tools/shared.js` has no DOM output, because the service worker imports it too. It provides the `OVERLAYS` table, the session storage keys, `runInPage()`, `injectPageHelpers()` (makes the helpers of `content/overlay-shared.js` available to an audit), `highlightInPage()`, `loadCapturedResponse()`, `fetchPageFile()` (a text file that the page already uses, with the rules for private hosts), `fetchStylesheets()` (stylesheets of other origins that the page cannot read), `computeGrade()`, the number formats, and `tCount()` for texts with a number (messages `<key>One` and `<key>Many`; do not write "1 items").
  - `popup/tools/ui.js` builds the common parts of the views: badges, status pills, empty states, rows (`makeDetailsRow()` adds the arrow that shows that a row opens), list items, notes, tabs, and copy buttons.
  - `popup/tools/markup.js` contains the HTML source reader, the nesting check, and the check of rows and columns in tables (`findTableErrors()`) for the DOM & Vitals tool, and `loadPageSource()`, which the SEO & Social tool uses too. It has no DOM output and no texts. Keep it free of reports for valid HTML, such as omitted end tags, and add a case to `tests/unit/markup.test.mjs` for each new rule.
  - `popup/tools/json-ld.js` shows the structured data and finds its problems (`analyzeBlocks()`). Its warnings must be true for every site: `@id` values of other sites, relative `@id` values, and local addresses on a local page are correct. Add cases to `tests/unit/json-ld.test.mjs`.
    - `popup/tools/link-check.js` holds the check for broken links of the Link Inspector. It must start only with a click, because it contacts addresses that the page has not loaded. Keep it without cookies and referrer, call only 404 and 410 broken, and leave out addresses that can start an action. The results are in the overlay (`LINKS_SET_RESULTS`), not in the popup, and are gone when the overlay is off.
  - `popup/tools/site-files.js` holds the check of the files for search engines and AI crawlers of the SEO & Social tool (`robots.txt`, sitemaps, `llms.txt`, Markdown version, `tdmrep.json`, soft 404, text without JavaScript). `site-files-view.js` shows the results. Keep these rules:
    - It must start only with a click, and send no cookies and no referrer. Keep `cache: "no-store"`, because the request with `Accept: text/markdown` must not replace the page in the browser cache.
    - A missing optional file and a blocked AI crawler are not issues. The share of the text without JavaScript is only a hint.
    - Some bot protections answer with their own page and status 200 (`isBotWall`). Do not call this a fault of the site. Add other protections only after a look at their real answer.
    - Compare `AI_CRAWLERS` with the documentation of the vendors before a release. The addresses are in the code. Check also which vendors follow `__usage_ai-training` (`signal` in the list, and the message `filesSignalVendors`).
    - `__usage_ai-training` is a preference and not a crawler. It does not change the access, `*` does not count for it, and a group that names a crawler has priority. This signal and `Content-Usage` are drafts of the IETF and can change.
    - Microsoft documents `ai-training` and `ai-grounding` only with the name `Bingbot` (`findBingPreferences()` in `meta.js`).
    - Add cases to `tests/unit/site-files.test.mjs`.
  - `popup/tools/security-txt.js` checks `security.txt` (RFC 9116) for the Security & CSP tool. It must start only with a click and must not change the grade.
  - `popup/tools/a11y.js` uses the status `info` for hints that must not change the grade: links that open a new tab without a note, `<aside>` inside `<main>`, and `aria-required` next to `required`. The standards allow all three, so do not make them warnings. Shadow roots and iframes that the audit cannot check are also a hint with the names of the elements, because browser extensions add such elements to every page. The words for a new tab are in `NEW_TAB` (German and English only).
  - `popup/tools/hosting.js` looks up the network operator of an IP address at RIPEstat. This is the only external service of PageBench. It must start only with a click, and send only the IP address. `PRIVACY.md` and `CHROMEWEBSTORE.md` describe it. Do not show a location of the server: the data contains only the country of registration.
  - `popup/tools/support-dates.js` holds the end of support per product version for the Tech Stack tool. Check the dates against https://endoflife.date before a release, and list only versions with a fixed date.
  - `popup/tools/tech.js` must not use a CSS variable alone as proof of a framework, because other browser extensions add their styles to every page. It needs a JavaScript object with a version, or several different class names that other frameworks do not have. Check a new rule on real sites with and without the framework.
  - Chrome gives a `responseStatus` of 0 for most files of other origins, and reports `renderBlockingStatus: "blocking"` also for scripts in the body. Do not call a file failed or blocking without these limits in mind (`isFailedStatus`, `delaysPaint`).
- An audit reports its dashboard status with `onSummaryChange(label, variant)`, usually through `createSummary()`. Variants are `ok`, `info`, `warn`, `err`, and `muted`.
- Overlays write all their texts with `t(key, substitutions, english)` and `tCount()` from `content/overlay-shared.js`, and send labels to the popup already translated. Add each text to both catalogs. Technical terms (CSS properties and values, tags, attributes, units, `AA`, `SC`) stay as they are and need no key.
- Never compare a translated label in the code. Use a code for this, such as `kind`, `status`, or `level`. The popup translates `kind` values with `KIND_KEYS` in `popup/popup.js`.
- When adding a new overlay or audit tool:
  - Update the dashboard tile, tab count badge, and view markup in `popup/popup.html`.
  - Register audits in `AUDITS` in `popup/popup.js`.
  - Register overlays in `OVERLAYS` in `popup/tools/shared.js` (the service worker uses the same table) and in `OVERLAY_UI` in `popup/popup.js`.
  - Update the full description in `docs/tools.md`, the short one in `README.md` (and `manifest.json` description / `CHROMEWEBSTORE.md` if counts or features change).

### Content Scripts & Overlays (`content/`)
- Wrap each script in an IIFE with a `window[INSTANCE_KEY]` guard (e.g., `__pageBenchAriaLandmarks`) so repeated `chrome.scripting.executeScript` calls are idempotent.
- Inject `content/overlay-shared.js` before every other content script, also `css-disabler.js` and `image-placeholders.js` (`files: ["content/overlay-shared.js", "content/<tool>.js"]`). It provides the overlay host with its pill and card (`createShell`), the pointer tracking (`createHover`), visible text and accessible names, batches for large pages (`processInBatches`), the count and the names of unscanned shadow roots/iframes (`getUnscanned`, and `setPillText` for the count in the pill with the names in its tooltip), element bounds, image names, the contrast of two colors (`contrastRatio`), the real size of CSS and `srcset` images (`loadImageSizes`), the part of an element that its background images fill (`getBackgroundAreas`, used by the Contrast Checker and the Image Inspector), the size of links, buttons and fields with the exceptions of WCAG 2.5.8 (`measureTargets`, used by the Touch Targets overlay and the accessibility audit), the check if the label of a link contains its visible text (`labelHidesText`, which accepts the visible heading of a card as the label, used by the Link Inspector and the accessibility audit), the checks for transparent elements such as closed dialogs and menus (`isInClosedLayer` for controls and links in a list, `isInTransparentGroup` or `isTransparent` before an outline is drawn), the count of elements in sections that appear during a scroll (`isRevealedLater`, reported as `pending`), the check if something with a solid background covers an element at the pointer (`isHiddenAtPointer`), the visible part of an element without the areas that a carousel cuts off or a fixed layer covers (`getOutlineRect`), scroll-and-highlight, the throttled rescan after page changes (`createRefresher`), the elements that a page adds later (`getAddedElements`, `selectWithin`), timers (`startTimer`), and the top-layer handling for modal dialogs. Do not copy this logic into single tools.
- Render all overlay UI inside an isolated **Shadow DOM** host element marked with `data-pagebench="<tool>"` so host page styles cannot leak in or out.
- Boxes, lines and labels on the page need the two-tone edge of `content/overlay-shared.js`, because every color can also be the background of a page: `EDGE` for boxes with a solid border, `dashedEdge(color, style)` for dashed and dotted ones, `LABEL_EDGE` for labels, and `makeEdgedLine()` for SVG lines and arrows. To change the color of a dashed box in a modifier class, change `outline-color`, not `border-color`. The dark line needs an opacity of 60% for a contrast of 3:1 on all backgrounds. Only the columns of the Grid Guide have a weaker edge. Add new overlays to `tests/e2e/overlay-edges.spec.mjs`.
- Chrome scrolls a control into view when it gets the focus, also inside `overflow: hidden`. The Headings & Focus overlay therefore calls a stop invisible only if no scroll can reach it (`isOutOfReach`). The Contrast Checker must never read the value of a field that the user can edit.
- A sticky header or another fixed layer hides the boxes, labels and lines of the page behind it. `getOutlineRect()` and `addCoverage()` find these layers, `placeBox()` and `placeLabel()` cut the covered part out, and `minTop` is the lower edge of the header for the position of a label. Overlays that follow the pointer must call `addCoverage()` before `placeBox()`. For lines between two elements, `getCovers(el, area, other)` finds the layers and `clipCovered()` cuts the lines. A line that starts in the header stays visible. Only the Z-Index overlay draws covered elements on purpose. In the focus order, a stop below a header disappears if a scroll can bring it back (`isScrolledUnder`), and has a dashed number if not. Add new overlays to `tests/e2e/sticky-header.spec.mjs`.
- The focus order draws the number of a stop that no scroll can reach at the edge of the page (`getEdgePosition`), and never leaves a stop out of the count. Only the first stops of a page can have the hint "Hidden until focus" (`isSkipLink`): the same links in a closed menu would get a false hint. The hint is not a warning. Add cases to `tests/e2e/skip-links.spec.mjs`.
- In the lists of the overlays, hints with the level `info` do not count as issues.
- Do not use `setTimeout` or `setInterval` in code that runs in the page. Chrome does not run them if JavaScript is off for the site (JS toggle). Use `startTimer` instead.
- The CSS and Img toggles watch the page while they are off, so that styles and images that the page adds later are also switched off. The CSS toggle must not disable a `<link>` that is still loading, because scripts wait for its `load` or `error` event. Chrome gives a blocked and preloaded sheet no `link.sheet`, so a restore must also fetch such links again.
- Batch large DOM scans/writes cleanly (e.g., `requestAnimationFrame` / yielding) to avoid blocking the host page's main thread.
- Include a compact HUD pill with a close (`×`) button that disables the overlay and keeps popup toggle state and toolbar badge in sync. `createShell` provides it, and it also closes the overlay with `Esc`. The page comes first: the overlay ignores the key in form fields, while a modal dialog, popover or full screen is open, and if the page handles the event.
- Guard against restricted URLs (`chrome://`, `about:blank`, `file://`, extension pages) where scripting and header capture are unavailable.

## Scripts & Tooling

All scripts are exposed through `package.json` (or runnable directly via `node` / `bash`):

| Command | Script / Tool | Purpose |
|---|---|---|
| `npm run check` | `node scripts/check.mjs && biome check .` | Validates `manifest.json`, icon PNG dimensions, `_locales` key and placeholder parity, unused keys & length limits, CSP, `data-i18n*` keys and English fallback texts in both HTML pages, `t()` keys and their English texts in the code, ES imports/content paths, `CHROMEWEBSTORE.md` sync, JS syntax, and Biome lint + formatting. |
| `npm run check:release` | `node scripts/check.mjs --release && biome check .` | Same as `check`, plus fails if any unfilled placeholders remain in `CHROMEWEBSTORE.md`/`PRIVACY.md`/`LICENSE` or if `manifest.json` version is missing from `CHROMEWEBSTORE.md` / `CHANGELOG.md`. |
| `npm run lint` | `biome lint .` | Runs Biome linter only (`noUndeclaredVariables: "error"`, `chrome` global). |
| `npm run format` / `format:check` | `biome format [--write] .` | Formats or checks formatting for JS, CSS, JSON (excludes `*.md`). |
| `npm test` | `npm run test:unit && npm run test:e2e` | Runs the full unit + Playwright E2E test suite. |
| `npm run test:unit` | `node --test tests/unit/*.test.mjs` | Runs fast, dependency-free unit tests for core security/SSRF/redaction/audit/i18n/release helpers. |
| `npm run test:e2e` | `playwright test` | Runs real-Chromium MV3 extension tests (including German `de` locale rendering and the Viewport Preview) against local HTTP fixtures. |
| `npm run package` | `./scripts/package.sh` | Runs `scripts/check.mjs` (pass `--release` for release checks), builds deterministic `dist/pagebench-v<version>.zip` (`zip -X`), verifies with `unzip -t`, enforces 10 MB sanity limit, and prints SHA-256. |
| `npm run release -- <target>` | `node scripts/release.mjs` | Bumps `patch` / `minor` / `major` / `X.Y.Z` across `manifest.json`, `package.json`, `package-lock.json`, `CHROMEWEBSTORE.md`, and `CHANGELOG.md`; runs `format`, `check:release`, `test`, and `package.sh --release`; commits `chore(release): vX.Y.Z` and creates annotated tag `vX.Y.Z` (**never auto-pushes**). Supports `--initial` (first release with the current version, sets the dates of its existing entries to today), `--dry-run`, `--no-git`, `--allow-branch`, `--summary "..."`, and `--extract-notes <version>` (used by CI to populate GitHub Release notes from `CHANGELOG.md`). |
| `npm run screenshots` | `node scripts/generate-screenshots.mjs` | Regenerates all 5 `1280×800` screenshots, the `440×280` small promo tile, and the `1400×560` marquee promo tile in `docs/screenshots/` from the live unpacked extension in Chromium (`en-US` locale). |

## Verification

After making changes:

1. Run validation, Biome checks, unit tests, and Playwright E2E smoke tests:
   ```sh
   npm run check && npm test
   ```
2. Reload the unpacked extension at `chrome://extensions` (click **Reload** on **PageBench**).
3. Test in Chrome:
   - Open the popup on a normal `http(s)://` page and on a restricted page (`chrome://extensions`).
   - Check the service worker console (from `chrome://extensions` → **service worker**) and popup DevTools console for errors.
   - Verify changed overlays toggle on/off cleanly (both from popup and HUD `×`), survive re-injection, and respect light/dark mode where applicable.
4. Keep `CHROMEWEBSTORE.md` (and `PRIVACY.md` if data handling changes) updated for user-facing, permission, or privacy changes. Refresh `docs/screenshots/` via `npm run screenshots` if the popup or overlay UI changes noticeably.

## Packaging for Chrome Web Store

Run `./scripts/package.sh` (or `npm run package`) to validate and build `dist/pagebench-v<version>.zip`. The script allowlists only runtime extension files (`manifest.json`, `service-worker.js`, `_locales/`, `icons/`, `popup/`, `preview/`, `content/`) and excludes development/agent files (`.agents/`, `skills-lock.json`, `AGENTS.md`, `CHROMEWEBSTORE.md`, `PRIVACY.md`, `LICENSE`, `package.json`, `package-lock.json`, `biome.json`, `playwright.config.mjs`, `.editorconfig`, `node_modules/`, `tests/`, `docs/`, `scripts/`, `.github/`, `README.md`, `.git/`).
