# PageBench

[![Check & Release](https://github.com/drubb/pagebench/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/drubb/pagebench/actions/workflows/release.yml?query=branch%3Amain)
[![Latest release](https://img.shields.io/github/v/release/drubb/pagebench)](https://github.com/drubb/pagebench/releases/latest)
[![License: MIT](https://img.shields.io/github/license/drubb/pagebench)](LICENSE)

A zero-dependency Manifest V3 Chrome extension that bundles 14 popup audit/inspector tools, 14 on-demand page overlay tools, responsive viewport preview, and 4 quick toggles into a single developer popup. The popup, the preview, and the page overlays are localized in English and German.

Requires Chrome 128 or newer.

![PageBench preview](docs/screenshots/promo-marquee-1400x560.png)

## Included Tools

### Inspectors & Audits (14)

1. **Header Inspector**: Displays HTTP request and response headers (`main_frame`) for the current tab, with filtering, collapsible sections, status/cache badges, copy-as-JSON, and one-click tab reload. The **Connection** section lists the redirects that led to the page, the HTTP version, `Server-Timing` values, and outdated response headers with their replacement. Sensitive `Authorization`, `Proxy-Authorization`, `Cookie`, and `Set-Cookie` values are redacted automatically before storage.
2. **Storage Inspector**: Lists cookies (including third-party subresource/iframe and CHIPS partitioned cookies via optional `cookies` permission), `localStorage`, `sessionStorage`, IndexedDB databases, Cache Storage, and service workers (scope, state, waiting updates) across accessible frames, with 1st/3rd-party labels and a persisted **Hide 3rd-party** toggle. Shows how much storage the site uses, and marks entries of the web storage that look like login tokens. This is a guess from the name and the format of the entry.
3. **Security & CSP Quick Audit**: Grades HTTP security headers (HTTPS, CSP directives, HSTS, `X-Content-Type-Options`, `X-Frame-Options` / `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`, `COOP`), includes a CSP or referrer policy from a `<meta>` tag, and finds a missing `object-src` or `base-uri` and version numbers in headers. It also checks for mixed content on the live page, lists scripts from other sites without `integrity` (a hint without an effect on the grade), and optionally audits the cookie attributes `Secure`, `HttpOnly`, and `SameSite`. **Check security.txt** starts only with a click and checks the fields and the expiry date of this file, without an effect on the grade.
4. **SEO & Social Preview**: Extracts `<title>`, description, canonical, robots, language, viewport, `hreflang`, Open Graph, Twitter Card tags (with warnings for repeated tags with different content, a missing viewport, canonical links that are outside `<head>` or contradict each other or a `noindex`, invalid `hreflang` links, and share images that are too small), and `JSON-LD` blocks (validated, with all properties, resolved `@id` references, **Copy JSON**, and warnings for local or development addresses, URLs that are not absolute, and references to an `@id` that no entry has) alongside a live social share card preview. It also lists the RSS, Atom, and JSON feeds of the page. **Check files** starts only with a click and checks the files for search engines and AI crawlers: errors in `robots.txt` and whether it blocks this page for Google, Bing, or 13 AI crawlers, whether a sitemap lists the page (up to 10 sitemap files), `llms.txt`, a Markdown version of the page, and rules for AI use (`Content-Signal`, `Content-Usage`, `tdmrep.json`, the shared signal `__usage_ai-training` in `robots.txt`, and the `ai-training` and `ai-grounding` tags of Microsoft). Anthropic already follows the shared signal. Microsoft follows it and its own tags from 1 February 2027, and Google has announced it for 2027. It also tests if the server answers with 404 for an address that does not exist, and shows how much of the visible text is in the HTML source, because many AI crawlers do not run JavaScript. Most of these files are optional, so a missing file is not an issue.
5. **Third-Party Requests**: Groups loaded resources from `PerformanceResourceTiming` by origin, classifies 1st- vs. 3rd-party (eTLD+1), sorts by bytes/requests/duration, filters by domain/URL, and toggles **Hide 1st**. It marks origins that delay the first paint, failed requests, and `preconnect` hints from which the page loaded no file.
6. **Page Load Weight**: Aggregates HTML, JavaScript, CSS, images, fonts, media, fetch/XHR, and other resources separated into **Network (freshly loaded)** vs. **Browser Cache**, with files from the site's service worker as a separate group, stacked proportion bars, navigation timings (`TTFB`, `DOMContentLoaded`, `Load`), and expandable file lists. It also shows the unpacked size of the JavaScript, files that were loaded more than once, and font preloads without `crossorigin`. Files that the server answered with an error are listed first. Chrome hides the status of most files from other origins.
7. **Fonts & Typography**: Lists `@font-face` declarations from `document.fonts` plus a computed type scale breakdown with usage counts, samples, and `<12px` warnings. Checks for fonts without `font-display`, font files in formats before WOFF2, bold text without a bold font file, and form fields below 16px (iPhones zoom in on them). Fonts that browser extensions inject into the page are listed in a separate group and are not counted. Fonts that an extension adds with a script (`new FontFace()`) cannot be told apart from fonts of the page.
8. **DOM & Vitals Snapshot**: Captures buffered Core Web Vitals (`LCP`, max-session-window `CLS`, `FCP`, `TTFB`) with their causes (LCP element and the parts of its time, elements that moved, slow interactions, and scripts that block the page), DOM health (total elements, max depth, duplicate IDs, inline SVG weight, iframes), and script/style hygiene. The **Scripts & Styles** section lists each script, stylesheet, and preload hint with its size, place, and attributes (`defer`, `async`, `module`, `media`). The **HTML Markup** section lists errors in the HTML source with line numbers (missing or extra tags, wrong tag order, quotes, duplicate attributes, missing doctype, cells outside of a table), and invalid nesting and faults in the rows and columns of tables in the live page (click an element to show it). It loads the source of the page again, and it checks fewer rules than the W3C validator.
9. **Caching & Compression Audit**: Checks `Cache-Control`, `ETag`, `Expires`, `Vary`, and `Content-Encoding` (`br`, `gzip`, `zstd`), and shows hits and misses of server and CDN caches across the main HTML document and up to 30 largest loaded assets.
10. **Accessibility Quick Audit**: Runs 20 WCAG & semantic HTML checks (including header cells of data tables, unknown ARIA roles, file names as `alt` text, links with a label that does not contain the visible text, and the target size of 24 px for WCAG AA and 44 px as a recommendation), grades `A+`–`F`, and lets you click any failing element to scroll to and pulse it on the page. Hints with the badge **Info** do not change the grade: links that open a new tab without a note (German and English notes are recognized), `<aside>` inside `<main>`, and `aria-required` next to `required`. Another hint names the shadow roots and iframes that the audit cannot check. Browser extensions can also add such elements to a page.
11. **SVG & Icon Audit**: Inspects inline `<svg>` and SVG `<img>` elements for size, shape count, `viewBox`, repeated icons (sprite candidates, not counted as a problem), and accessibility attributes. It marks icons whose symbol is missing, equal IDs with different content in several SVGs, and SVGs that contain a bitmap. For this, it reads up to 30 SVG files of the page again, from the browser cache if possible.
12. **Quick State Reset**: Selectively clears cookies (via optional `cookies` permission), `localStorage`, `sessionStorage`, IndexedDB, Cache Storage, and service workers for the current origin with live counts and optional auto-reload. Cookies that the site shares with its parent domain or with other ports of the same host are included.
13. **Colors & Variables**: Extracts computed page colors (ranked by usage with copyable swatches) plus `:root` CSS custom properties with resolved values. Lists variables that the page uses without a fallback and without a definition. Only rules that match an element of the page now are checked, and `:hover` rules or stylesheets of other origins without CORS are not.
14. **Tech Stack Detector**: Detects frameworks, CMSs, CSS/UI libraries (Tailwind CSS, Bootstrap, Bulma, Foundation, UIkit, MUI, Ant Design, Angular Material, Vuetify, and Semantic UI / Fomantic UI), analytics, CDNs, server hints, consent tools, and PWA markers from DOM signatures, read-only globals, asset URLs, and captured response headers. Versions of jQuery, Bootstrap, Vue.js, Angular, AngularJS, Drupal, and PHP without support get a mark with the end date. Linux distributions can still fix such a PHP version. The **Hosting** section shows the IP address of the server and the CDN or host that the headers show. A click on **Look up network operator** sends this address to [RIPEstat](https://stat.ripe.net/) and shows the company, the address range, and its country of registration, which can differ from the location of the server. Behind a CDN, the real server is not visible. If Chrome reported no address, for example after the back button or for a page from the site's own service worker, **Reload Tab** loads the page again without the cache and shows it. If the browser uses a proxy, the address can be that of the proxy.

### Page Overlays (14)

Some pages show sections only during a scroll. The overlays that list elements report how many are still hidden, and check them as soon as the page shows them.

Only one overlay is active at a time. It is switched off when you turn on another overlay or open an audit.

15. **ARIA Landmarks**: Highlights visible ARIA landmarks with tag, role, accessible name, and duplicate/unlabeled warnings. Warns if the page has no `main` landmark, and marks text that is outside of all landmarks.
16. **Image Inspector**: Hover any `<img>` or CSS `background-image` for filename, format, size, cache state, rendered vs. intrinsic dimensions, DPR scaling checks, loading strategy, responsiveness details, and `alt` status. The frame shows only the part that a background image fills, and there is no frame where an opaque element covers the image. The list warns about images that load late although they are visible first (`loading="lazy"`), files that are too large because of a wrong `sizes` value, and images without dimensions.
17. **Headings & Focus Order**: Highlights `h1`–`h6` hierarchy issues and draws numbered badges along the keyboard tab order, including image map areas and scroll containers that Chrome makes focusable (independently toggleable). A dashed border marks a stop that is invisible, for example in a closed dialog that is only transparent, behind an open dialog, or in the part of a carousel that is cut off. A stop outside the page that no scroll can reach, such as a skip link, has its number at the edge of the page. **Hidden until focus** marks a skip link that appears only with the keyboard, which is correct and not a warning. Orange numbers and dashed orange lines mark a stop with a warning, and the reason is next to the number: a control without a name, a `tabindex` above 0, a control inside `aria-hidden`, or a control that stays invisible when it gets the focus.
18. **Form Inspector**: Color-codes visible form controls by label/ID health and inspects label mechanism, `autocomplete`, validation constraints, and live validity on hover. Reports unknown `autocomplete` values, radio groups without a name, and problems when the form is sent: fields without `name`, files without `multipart/form-data`, and passwords in the URL.
19. **Color Contrast Checker**: Inspects alpha-blended foreground/background colors, WCAG 2.1 contrast ratios, AA/AAA badges, and a page-wide failure scan with click-to-scroll. It includes placeholders and the text in fields and buttons (the content of a field is never read), and suggests the nearest color that passes AA. Text over images, gradients, or `::before`/`::after` layers is marked as uncertain, because its real background is not known. For background images, only the part of the element that the image covers counts.
20. **Link Inspector**: Shows `target` and `rel` details and flags missing accessible text, broken `#anchor` targets (ignoring SPA hash routes), stub links, duplicate text pointing to different URLs, vague text such as "click here", an `aria-label` that does not contain the visible text, and `http:` links on a secure page. **Check for broken links** starts only with a click: it requests up to 200 linked addresses without cookies and marks those that answer with 404 or 410. Other errors count as "no clear answer", because many sites refuse automatic requests. Addresses that look like an action, such as a logout, are left out.
21. **HTML Inspector**: Hover any element to view prettified syntax-highlighted HTML for the element and 0–5 parent levels (`+`/`-` shortcuts, `C` to copy the HTML, `S` to copy a CSS selector for the element).
22. **Box Model & Spacing**: Translucent margin, border, padding, and content layers with pixel labels, shorthand spacing, `box-sizing`, `display`, `position`/`z-index`, flex/grid details with the gaps between the items, and font summary.
23. **Overflow Finder**: Highlights horizontal viewport overflow culprits (red), clipped overflow (amber), and scroll containers (blue) with exact `+px` badges. Also finds text that its box cuts off, and `position: sticky` that has no effect.
24. **Magnifier**: Pixel-accurate circular canvas loupe (`2×`–`8×` zoom) with optional pixel grid, center crosshair, and `#HEX` sampling (`C` to copy). `P` keeps a color and shows its contrast with the color under the pointer.
25. **Grid Guide**: Configurable translucent column guides (`4`/`6`/`8`/`12` columns, max-width, gutter, center line) with live viewport `W × H` & DPR readout.
26. **Z-Index & Stacking Contexts**: Highlights effective `z-index` layers and stacking-context triggers sorted highest to lowest. Shows the context around each element, high values that count less because of it, and `z-index` values without an effect.
27. **Measure & Distance**: Figma-style redline overlay: click to pin an element, hover another to view pixel gaps and nested insets (`Esc` to unpin/close).
28. **Touch Targets**: Highlights interactive targets smaller than WCAG 2.2's `24×24px` minimum (red) or `44×44px` recommended size (amber).

### Viewport Preview & Quick Toggles (Dashboard Footer)

- **Viewport Preview**: Shows any page in one of 11 phone, tablet, and desktop frames (`320×568` through `2560×1440`) or in a custom size, with rotation (`⇄`), scaling to the window width, optional **Fit height**, the layout width of real phones for pages without a responsive viewport tag, link navigation inside the frame, a **Breakpoints** list (widths at which the media queries of the page change its layout, with the number of CSS rules and buttons for the width directly below and at each breakpoint), and a **Screenshot** button (full size, without the device frame, with active overlays). The arrow next to it opens the options: the visible area, the full page, or a box that you draw, and the clipboard or a PNG file as output. The default is the visible area to the clipboard, and PageBench remembers your choice. All 14 audits, 13 overlays, and the Cache, CSS, and Img toggles work in the preview. It does not emulate a device, see [Viewport Preview limits](#viewport-preview-limits).
- **Cache**: Applies a per-tab `declarativeNetRequest` session rule to bypass browser cache (click **↻ Reload** to reload without cache).
- **CSS**: Blocks external stylesheet requests per tab and live-toggles existing `<link>`, `<style>`, `adoptedStyleSheets`, and inline `style` attributes, also in content that the page adds later. Styles inside shadow roots (web components) stay on.
- **JS**: Toggles JavaScript per origin via optional `contentSettings` permission (requested on first use; reload to apply; restores native defaults when turned back on).
- **Img**: Live-replaces visible `<img>`, `<picture><source>`, and CSS `background-image` assets with wireframe SVG placeholders showing rendered `W × H` dimensions and `alt` status, also for images that the page adds later.

### Viewport Preview limits

The preview loads the page in an iframe with the selected size, so media queries and layout respond to that size. **It does not emulate a device.** Use Chrome DevTools device mode or a real device to check the following points:

- Touch input, pointer type, hover, device pixel ratio, user agent, and `screen.width` stay those of your desktop browser.
- An iframe ignores `<meta name="viewport">`, so the preview does the work of this tag in the phone and tablet frames. If a page has no viewport tag, or if its tag asks for another width than that of the device, the page gets the layout width that Chrome uses on a phone (980 px without a tag) and is scaled down to the frame. A notice tells you, and its button switches to the width of the device. Overlays are as small as the page then. Some details are different from a real phone: a phone can start with an enlarged part of the page (`width=1200, initial-scale=1`), it zooms out further if the content is wider than the layout, and it can enlarge the text.
- Scrollbars take part of the width on Windows and Linux: 6 px in the phone and tablet frames, where the preview makes them thin, and about 15 px in the desktop frames. A page can also style its own scrollbars. On real phones and tablets, scrollbars take no space.
- Chrome loads images with `loading="lazy"` later in a frame: only when they are in the visible part. Until then, such an image can have a height of 0, and the overlays do not list it or its link. Scroll through the page once to include them.
- The **Breakpoints** list contains only media queries for the width in the CSS of the page. Layout changes by scripts, container queries, `calc()` values, and styles inside shadow roots are not in the list. Widths outside 201 to 4000 px are left out.
- A screenshot of the full page scrolls through the page and joins the parts. Fixed elements, such as headers and cookie bars, are only in the first screen, and sticky elements are at their normal place. Carousels and other content that moves during that time can have a visible edge between two parts. If an inner element scrolls instead of the page, the picture shows only the visible area. Very long pages are cut at 65,000 screen pixels, or earlier for wide frames, and the preview tells you.
- Pages can detect the frame. Some hide their content or open themselves in the full tab, and `target="_top"` links leave the preview.
- Scripts in the frame cannot read `SameSite=Lax` and `SameSite=Strict` cookies through `document.cookie`. The server still receives them.
- `X-Frame-Options` is removed for the preview, and so is a `Content-Security-Policy` that contains `frame-ancestors`. Such a page runs without its CSP in the preview. If the site's own service worker caches that response, the copy without these headers stays in the site's cache until the site updates it.
- Header Inspector shows the request for the frame, for example `Sec-Fetch-Dest: iframe`. Vitals are measured on your computer.
- The Magnifier and the JS toggle work only on the live page. Chrome runs JavaScript in the preview even if it is off for the site, and the preview shows a notice.
- The preview is not available in incognito windows, because Chrome does not load extension pages there.

### Opening PageBench

- Click the **PageBench** toolbar icon.
- Right-click a page and choose **Open PageBench**.
- Press `Alt+Shift+G`. You can change the shortcut at `chrome://extensions/shortcuts`.

The context menu item and the shortcut also help in installed web apps (PWAs), whose windows have no regular toolbar. The context menu item is missing on pages that replace the browser's context menu with their own.

## Installation

### From Releases / Chrome Web Store
- Download the latest `pagebench-v*.zip` from [GitHub Releases](https://github.com/drubb/pagebench/releases) (or install from the Chrome Web Store once published).

### Load Unpacked (Development)
1. Clone this repository:
   ```sh
   git clone https://github.com/drubb/pagebench.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the cloned `pagebench` folder.
5. Click the **PageBench** toolbar icon on any `http://` or `https://` page.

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
├── docs/screenshots/          # Generated store and README images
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

Released under the [MIT License](LICENSE) © 2026 drubb.
