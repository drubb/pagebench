# PageBench

[![Check & Release](https://github.com/drubb/pagebench/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/drubb/pagebench/actions/workflows/release.yml?query=branch%3Amain)
[![Latest release](https://img.shields.io/github/v/release/drubb/pagebench)](https://github.com/drubb/pagebench/releases/latest)
[![License: MIT](https://img.shields.io/github/license/drubb/pagebench)](LICENSE)

A zero-dependency Manifest V3 Chrome extension that bundles 14 popup audit/inspector tools, 14 on-demand page overlay tools, responsive viewport preview, and 4 quick toggles into a single developer popup. The popup, the preview, and the page overlays are localized in English and German.

Requires Chrome 128 or newer.

![PageBench preview](docs/screenshots/promo-marquee-1400x560.png)

## Installation

PageBench is not in the Chrome Web Store yet. Until then, install it from the ZIP file of a release:

1. Download `pagebench-v*.zip` from the [latest release](https://github.com/drubb/pagebench/releases/latest). Do not use the files named "Source code".
2. Unpack the ZIP file into a new folder. Keep this folder, because Chrome loads the extension from it.
3. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the folder.
5. Open any `http://` or `https://` page and click the **PageBench** icon in the toolbar. If you do not see the icon, click the puzzle icon first.

Chrome does not update this installation automatically. To update it, replace the files in the folder with those of the new release, and click **Reload** on PageBench in `chrome://extensions`.

To work on the code, clone the repository and select the cloned `pagebench` folder in step 4:

```sh
git clone https://github.com/drubb/pagebench.git
```

## Opening PageBench

- Click the **PageBench** toolbar icon.
- Right-click a page and choose **Open PageBench**.
- Press `Alt+Shift+G`. You can change the shortcut at `chrome://extensions/shortcuts`.

The context menu item and the shortcut also help in installed web apps (PWAs), whose windows have no regular toolbar. The context menu item is missing on pages that replace the browser's context menu with their own.

## Included Tools

Each name links to the full description in [docs/tools.md](docs/tools.md).

### Inspectors & Audits (14)

| Tool | What it does |
|---|---|
| [Header Inspector](docs/tools.md#header-inspector) | Shows the request and response headers, redirects, and the HTTP version, and hides sensitive values. |
| [Storage Inspector](docs/tools.md#storage-inspector) | Lists cookies, web storage, IndexedDB, Cache Storage, and service workers, also of embedded frames. |
| [Security & CSP Quick Audit](docs/tools.md#security--csp-quick-audit) | Grades the security headers and finds mixed content, scripts without `integrity`, and unsafe cookies. |
| [SEO & Social Preview](docs/tools.md#seo--social-preview) | Checks meta tags, structured data, and files for crawlers, and shows a preview of the share card. |
| [Third-Party Requests](docs/tools.md#third-party-requests) | Groups the loaded files by origin and marks origins that delay the first paint. |
| [Page Load Weight](docs/tools.md#page-load-weight) | Shows the size of the page by file type, separated into network and cache. |
| [Fonts & Typography](docs/tools.md#fonts--typography) | Lists the fonts and text sizes, and finds problems such as a missing `font-display`. |
| [DOM & Vitals Snapshot](docs/tools.md#dom--vitals-snapshot) | Shows the Core Web Vitals with their causes, the size of the DOM, and errors in the HTML. |
| [Caching & Compression Audit](docs/tools.md#caching--compression-audit) | Checks the cache headers and the compression of the page and its largest files. |
| [Accessibility Quick Audit](docs/tools.md#accessibility-quick-audit) | Runs 20 checks for WCAG and semantic HTML, and scrolls to a failing element when you click it. |
| [SVG & Icon Audit](docs/tools.md#svg--icon-audit) | Checks the size, `viewBox`, accessibility, and repeated use of SVG icons. |
| [Quick State Reset](docs/tools.md#quick-state-reset) | Deletes the cookies, storage, caches, or service workers of the current site, as you select. |
| [Colors & Variables](docs/tools.md#colors--variables) | Lists the colors of the page and its CSS variables, also those without a definition. |
| [Tech Stack Detector](docs/tools.md#tech-stack-detector) | Detects frameworks, CMSs, analytics, and hosting, and marks versions without support. |

![Security audit with a grade and a list of the checked headers](docs/screenshots/screenshot-3-security-audit.png)

### Page Overlays (14)

Overlays draw their results on the page. Only one overlay is active at a time.

| Tool | What it does |
|---|---|
| [ARIA Landmarks](docs/tools.md#aria-landmarks) | Shows the landmarks with their names, and text that is outside of all landmarks. |
| [Image Inspector](docs/tools.md#image-inspector) | Shows the format, file size, dimensions, and `alt` text of images and CSS backgrounds. |
| [Headings & Focus Order](docs/tools.md#headings--focus-order) | Shows the heading levels and the keyboard tab order, with a reason for each warning. |
| [Form Inspector](docs/tools.md#form-inspector) | Checks the labels, `autocomplete` values, and validation of form fields. |
| [Color Contrast Checker](docs/tools.md#color-contrast-checker) | Measures the contrast for WCAG AA and AAA, and suggests a color that passes AA. |
| [Link Inspector](docs/tools.md#link-inspector) | Finds links without text, missing anchors, and, after a click, broken links. |
| [HTML Inspector](docs/tools.md#html-inspector) | Shows the HTML of an element and its parents, and copies the HTML or a CSS selector. |
| [Box Model & Spacing](docs/tools.md#box-model--spacing) | Shows the margin, border, padding, and gaps of an element in pixels. |
| [Overflow Finder](docs/tools.md#overflow-finder) | Finds elements that are wider than the page, and text that is cut off. |
| [Magnifier](docs/tools.md#magnifier) | Enlarges the page up to 8 times, and reads colors and their contrast. |
| [Grid Guide](docs/tools.md#grid-guide) | Draws a column grid with 4, 6, 8, or 12 columns over the page. |
| [Z-Index & Stacking Contexts](docs/tools.md#z-index--stacking-contexts) | Shows the layers of the page, and `z-index` values without an effect. |
| [Measure & Distance](docs/tools.md#measure--distance) | Measures the distance between two elements in pixels. |
| [Touch Targets](docs/tools.md#touch-targets) | Finds links, buttons, and fields that are too small for touch input. |

![Overlay with the ARIA landmarks of a page, and the list of all overlays in the popup](docs/screenshots/screenshot-2-overlays-aria.png)

### Viewport Preview & Quick Toggles

- **[Viewport Preview](docs/tools.md#viewport-preview)**: Shows the page in 11 phone, tablet, and desktop sizes or in a custom size, lists its CSS breakpoints, and takes screenshots. It changes only the page size and does not emulate a device, see [Viewport Preview limits](docs/tools.md#viewport-preview-limits).
- **[Cache](docs/tools.md#cache)**, **[CSS](docs/tools.md#css)**, **[JS](docs/tools.md#js)**, and **[Img](docs/tools.md#img)**: Turn off the browser cache, the styles, JavaScript, or the images of the page.

## Development, Testing & Packaging

No bundler, build step, or runtime dependencies, only vanilla HTML, CSS, and ES modules. `package.json` only pins dev tooling (`@biomejs/biome` for linting/formatting and `@playwright/test` for Chromium extension smoke tests).

```sh
# Install dev tooling & Playwright Chromium (optional)
npm install
npx playwright install chromium

# Run manifest, PNG, CSP, translation, docs sync, JS syntax, and Biome lint/format checks
npm run check

# Run unit tests (built-in node --test) and Playwright MV3 smoke tests
npm run test:unit
npm run test:e2e

# Auto-format JS, CSS, and JSON files
npm run format

# Run release-mode validation (also checks changelog and unfilled placeholders)
npm run check:release

# Build a clean runtime-only ZIP for Chrome Web Store / GitHub Releases
./scripts/package.sh

# Bump version across manifest/package/docs, run checks + tests, and create git tag (dry-run supported)
npm run release -- patch --dry-run

# Regenerate Chrome Web Store & GitHub preview images (1280x800, 440x280, 1400x560)
npm run screenshots
```

## Project Structure

```text
pagebench/
├── manifest.json              # MV3 manifest (permissions, optional_permissions, host_permissions)
├── service-worker.js          # Module SW: redacted header capture, DNR session rules, preview frame tracking, JS toggle, badge sync, context menu, image metadata & Magnifier capture
├── _locales/                  # Message catalogs: en (default), de
├── icons/                     # 16×16, 32×32, 48×48, and 128×128 PNG icons
├── popup/
│   ├── popup.html             # Dashboard + all tool views
│   ├── popup.css              # Shared light/dark design system
│   ├── popup.js               # View router, overlay switches, quick toggles, detail lists
│   └── tools/                 # 14 ES audit modules + shared.js, ui.js, markup.js, json-ld.js, link-check.js, site-files.js, site-files-view.js, security-txt.js, hosting.js, and support-dates.js helpers
├── preview/
│   ├── preview.html           # Centered responsive device-frame preview page
│   ├── preview.css            # Light/dark canvas & phone/tablet/desktop bezels
│   ├── preview.js             # Presets, custom size, rotation, scaling, notices, exit
│   ├── breakpoints.js         # Reads the breakpoints from the media queries of the page
│   ├── screenshot.js          # Pictures of the page in the frame, joined from several parts
│   ├── full-page.js           # Picture of the whole page, scrolled step by step
│   ├── select-area.js         # Box that the user draws over the page
│   └── viewport-tag.js        # Layout width that a phone uses for the viewport tag of the page
├── content/
│   ├── *.js                   # 14 on-demand Shadow DOM overlay scripts
│   ├── overlay-shared.js      # Helpers that are injected before each other content script
│   ├── css-disabler.js        # Live CSS & inline style disable/restore helper
│   └── image-placeholders.js  # Live W × H wireframe image placeholder toggle
├── scripts/
│   ├── check.mjs              # Manifest, PNG, CSP, i18n, docs sync & JS syntax validator
│   ├── package.sh             # Deterministic runtime-only ZIP packager
│   ├── release.mjs            # Version bump, checks, commit & tag helper
│   └── generate-screenshots.mjs # Store and README images from the live extension
├── tests/
│   ├── unit/                  # node --test unit tests
│   └── e2e/                   # Playwright tests in real Chromium
├── docs/
│   ├── tools.md               # Full description of all tools
│   └── screenshots/           # Generated store and README images
├── PRIVACY.md                 # Privacy policy
├── CHROMEWEBSTORE.md          # Chrome Web Store listing metadata & justifications
└── CHANGELOG.md               # Release history
```

## Notes

- Header Inspector observes the HTTP(S) headers of the main document (and of the page in the Viewport Preview) via `chrome.webRequest` and stores them per tab in `chrome.storage.session` with sensitive `Authorization`, `Proxy-Authorization`, `Cookie`, and `Set-Cookie` values redacted before storage.
- All 14 overlay tools are injected on demand via `chrome.scripting.executeScript`, isolate their UI inside Shadow DOM so host page styles cannot leak in or out, and include a compact corner HUD pill with a close (`×`) button (or `Esc`, if the page does not need the key itself) that syncs the popup toggle and toolbar badge.
- Restricted pages (`chrome://`, `about:blank`, `file://`, extension pages, and Chrome Web Store pages) do not support HTTP header capture or script injection.
- SVG and XML files that are opened directly in a tab support the header-based audits, but no overlays, quick toggles, or Viewport Preview.
- Chrome does not report headers for documents that a site's own service worker delivers, so the header-based audits have no data for them. The **Reload Tab** button in Header Inspector, Security & CSP Quick Audit, and Tech Stack Detector then loads the page without the cache and without that worker. In the Viewport Preview, this is not possible.

## Privacy

PageBench processes everything locally inside your browser and does not collect or track personal data. Only a click on **Look up network operator** sends the IP address of a website's server to RIPEstat. See [PRIVACY.md](PRIVACY.md) for full details.

## License

Released under the [MIT License](LICENSE) © 2026 drubb. The external agent skills in `.agents/skills/` have their own licenses, see [LICENSES.md](.agents/skills/LICENSES.md). They are not part of the extension.
