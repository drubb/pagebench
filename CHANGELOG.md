# Changelog

All notable changes to **PageBench** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] - 2027-01-01

### Fixed
- Tech Stack Detector: a script or stylesheet with a very long name that starts with "bootstrap" no longer blocks the page.

## [1.0.0] - 2027-01-01

### Added
- **14 Inspectors & Audits:** Accessibility Quick Audit (20 checks, with hints that do not change the grade), Caching & Compression Audit, Colors & Variables (with variables that have no definition), DOM & Vitals Snapshot (Core Web Vitals max-session-window CLS and the causes of the values, HTML markup and table errors, and lists of scripts and styles), Fonts & Typography (with checks for `font-display`, old formats, artificial bold text, and small form fields), Header Inspector (with redirects, HTTP version, `Server-Timing`, outdated headers, and automatic redaction of sensitive auth/cookie header values), Page Load Weight, Quick State Reset, Security & CSP Quick Audit (with a check of `security.txt`), SEO & Social Preview (with a check of `robots.txt`, sitemaps, `llms.txt`, and other files for crawlers), Storage Inspector (with used storage and possible login tokens), SVG & Icon Audit, Tech Stack Detector (with CSS frameworks, versions that have no support, the IP address of the server, and an optional lookup of the network operator), and Third-Party Requests.
- **14 On-Demand Shadow DOM Page Overlays:** ARIA Landmarks (with text outside of all landmarks), Box Model & Spacing (with flex and grid gaps), Color Contrast Checker (with form fields and a color suggestion), Form Inspector (with `autocomplete` values and problems when the form is sent), Grid Guide, Headings & Focus Order (with skip links that are hidden until focus), HTML Inspector (copies the HTML or a CSS selector), Image Inspector (with loading problems), Link Inspector (with an optional check for broken links), Magnifier (with the contrast between two colors), Measure & Distance, Overflow Finder (with cut-off text and sticky elements without an effect), Touch Targets, and Z-Index & Stacking Contexts (with values that are limited or have no effect). Boxes and lines have a light and a dark edge, so that they are visible on every background. They go behind sticky headers, as the page does.
- **Viewport Preview:** Shows a page in 11 phone, tablet, and desktop sizes or in a custom size, with rotation, fit to height, the layout width of real phones for pages without a responsive viewport tag, link navigation, a list of the CSS breakpoints of the page, screenshots (visible area, full page, or selected area, to the clipboard or as a PNG file), all 14 audits, 13 overlays, and the Cache, CSS, and Img toggles. It changes only the page size and does not emulate a device.
- **4 Dashboard Quick Toggles:** Cache bypass, live CSS disabler, per-origin JavaScript toggle (via optional `contentSettings` permission), and live wireframe Image Placeholders.
- **Context menu item and keyboard shortcut:** **Open PageBench** in the page's context menu and `Alt+Shift+G` open the popup, also in the windows of installed web apps (PWAs).
- **English and German:** The popup, the preview, and the page overlays use the language of the browser.
- **Release & Quality Tooling:** `scripts/check.mjs` validator, deterministic `scripts/package.sh` ZIP packager, GitHub Actions CI & tag-release workflow, `PRIVACY.md`, and `CHROMEWEBSTORE.md`.
