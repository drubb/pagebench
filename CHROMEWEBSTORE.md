# Chrome Web Store Listing: PageBench

> Last Updated: 2027-01-01

## Store Listing

**Extension Name** [REQUIRED]
PageBench – Web Developer Tools: Audits & Overlays

**Short Description** [REQUIRED]
<!-- Max 132 characters. Matches manifest.json "description" (130 chars). -->
28 tools for web developers: audit accessibility, security, SEO, and speed, debug layouts with overlays, and preview screen sizes.

**Detailed Description** [REQUIRED]
<!-- Max 16,000 characters. Plain text with line breaks, CWS strips markdown.
     Written from a user-benefit perspective (no implementation details or Chrome API names). -->
Developer tools for web developers and designers: inspect, audit, and visually debug any webpage from one compact popup. PageBench covers accessibility, SEO metadata, HTTP headers, security, performance, typography, and layout, and it includes a responsive preview for different screen sizes.

INSPECTORS & AUDITS (14)
• Accessibility Audit: Run 20 WCAG and semantic checks, including target sizes, table headers, and link labels, with an A+ to F grade and click any failing element to highlight it on the page.
• Caching & Compression: Inspect cache lifetimes, ETag, and compression status across the page and its largest assets, with hits and misses of server caches.
• Colors & Variables: View computed page color swatches ranked by usage alongside CSS custom properties (variables), and find variables without a definition.
• DOM & Vitals: Snapshot Core Web Vitals (LCP, CLS, FCP, TTFB) and see what causes them: the LCP element, elements that moved, slow interactions, and scripts that block the page. Also checks DOM depth, duplicate IDs, inline SVG weight, the scripts and styles of the page with their size and attributes, and HTML markup errors such as missing tags, quotes, invalid nesting, and tables with uneven rows.
• Fonts & Typography: Inspect declared font faces and the computed type scale with small-text warnings. Finds missing font-display, old font formats, bold text without a bold font file, and form fields on which iPhones zoom in. Fonts that browser extensions inject are listed separately.
• Header Inspector: View, filter, and copy HTTP request and response headers with status and cache badges, redirects, HTTP version, and outdated headers (sensitive Cookie and Authorization values are redacted automatically).
• Page Load Weight: Break down page weight by resource type, separated into freshly loaded bytes, cached bytes, and files from the site's service worker. Lists files that failed to load or loaded more than once.
• Quick State Reset: Selectively clear cookies, local storage, session storage, IndexedDB, Cache Storage, and service workers for the current origin. Cookies that the site shares with its parent domain are included.
• Security & CSP Audit: Grade HTTPS and security headers, spot mixed content, version numbers in headers, and external scripts without integrity, and flag insecure cookie attributes. Check security.txt with one click.
• SEO & Social Preview: Check the SEO basics of a page: title, description, canonical, robots, viewport, hreflang, repeated tags, and JSON-LD validation. See its Open Graph and Twitter Card tags as a live social share card. With one click, check robots.txt, sitemap, llms.txt, and a Markdown version, and see which AI crawlers may read the page and how much of its text works without JavaScript.
• Storage Inspector: Browse cookies (including partitioned and third-party), web storage, IndexedDB, Cache Storage, and service workers with 1st/3rd-party labels, used storage, and hints on possible login tokens.
• SVG & Icon Audit: Check inline and linked SVGs for dimensions, viewBox, duplicate sprites, missing symbols, embedded bitmaps, and accessibility attributes.
• Tech Stack Detector: Identify frameworks, CMSs, UI libraries, analytics, consent tools, CDNs, and server hints, and spot versions without support. See the IP address of the server, and look up its network operator with a click.
• Third-Party Requests: Group loaded resources by origin, distinguish 1st- vs. 3rd-party, sort by size, count, or duration, and see which ones delay the first paint.

PAGE OVERLAYS (14)
• ARIA Landmarks: Highlight landmarks with roles, accessible names, and warnings for duplicate or missing ones and for text outside of all landmarks.
• Box Model & Spacing: Hover any element to inspect margin, border, padding, content, flex/grid gaps, and font details.
• Color Contrast Checker: Measure foreground/background contrast ratios with WCAG AA/AAA badges, a page-wide failure scan, and a color suggestion that passes.
• Form Inspector: Color-code visible form controls by label and ID health, inspect validation details on hover, and find wrong autocomplete values and fields that are not sent.
• Grid Guide: Overlay configurable column guides, center line, viewport dimensions, and device pixel ratio (DPR) readout.
• Headings & Focus Order: Outline heading (h1–h6) structure and visualize keyboard tab order, with the reason next to each warning.
• HTML Inspector: Inspect prettified HTML for any hovered element and 0–5 parent levels, with quick copy of the HTML or a CSS selector.
• Image Inspector: Hover any image or background image to inspect format, size, cache state, rendered vs. intrinsic size, loading problems, and alt text.
• Link Inspector: Flag empty link text, broken anchor targets, stubs, vague or duplicate labels, and see target and rel details. Check for broken links with a click.
• Magnifier: Circular pixel-accurate loupe (2×–8× zoom) with optional pixel grid, crosshair, hex color copy, and contrast between two colors.
• Measure & Distance: Pin any element and hover another to view Figma-style pixel gaps and nested insets.
• Overflow Finder: Spot horizontal viewport overflow culprits, text that is cut off, sticky elements without an effect, and scroll containers with exact pixel badges.
• Touch Targets: Highlight interactive targets smaller than 24×24px (minimum) or 44×44px (recommended).
• Z-Index & Stacking Contexts: Visualize z-index layers and stacking-context triggers sorted highest to lowest, and find values without an effect.

QUICK TOGGLES & VIEWPORT PREVIEW
• Viewport Preview: Test responsive layouts by viewing any webpage at phone, tablet, and desktop screen sizes (320×568 up to 2560×1440) or at a custom size, with rotation, scaling, link navigation, a list of the page's CSS breakpoints, and screenshots of the visible area, the full page, or a selected area (clipboard or PNG file). All audits and 13 of the 14 overlays work in the preview. The preview changes only the size of the page. It does not emulate a device. Touch input, pixel ratio, user agent, and mobile browser behavior stay those of your desktop browser.
• Cache: Bypass browser cache for the current tab when reloading.
• CSS: Temporarily disable stylesheets and inline styles live without reloading.
• JS: Toggle JavaScript for the current origin (requests optional browser site-settings permission on first use; reload to apply).
• Img: Replace images with wireframe placeholders showing rendered dimensions and alt status.

HOW TO USE
1. Click the PageBench icon in your toolbar while viewing any website. You can also right-click the page and choose Open PageBench, or press Alt+Shift+G, for example in an installed web app.
2. Switch between Inspectors & Audits and Page Overlays using the top tabs.
3. Toggle any overlay on, then click its corner × button (or toggle it off in the popup) when you're done.
4. Use the footer quick toggles to test pages without cache, CSS, JavaScript, or images.
5. Pick a size in the footer to open the Viewport Preview, and use Exit Preview to return to the live page.

PRIVACY
PageBench runs locally in your browser. It does not collect, track, or sell your browsing data or personal information. Only if you click "Look up network operator", the IP address of the website's server goes to RIPEstat, a service of the RIPE NCC. Sensitive authentication and cookie header values are automatically redacted before temporary per-tab storage. Full privacy policy: https://github.com/drubb/pagebench/blob/main/PRIVACY.md

PERMISSIONS
• Website access (http/https): Needed so you can inspect and overlay any website you build or test (including localhost, staging, and production sites).
• Read headers & active tab info: Powers Header Inspector, Security Audit, Caching Audit, and the pixel Magnifier locally in your browser.
• Optional permissions (cookies & site JavaScript settings): Only requested on demand if you use cookie inspection/reset or the JavaScript quick toggle.

SUPPORT
Questions, feedback, bug reports, or feature requests: https://github.com/drubb/pagebench/issues or pagebench@drubb.de

Version 1.0.1: First release in the store, with 14 inspectors/audits, 14 page overlays, Viewport Preview, and 4 quick toggles.

**Detailed Description, German (`de`)** [RECOMMENDED]
<!-- Max 16,000 characters. In the dashboard, select "German" in the language list, then paste this text.
     Keep it in line with the English text. Tool names match _locales/de/messages.json. -->
Entwicklertools für Webentwicklung und Webdesign: Untersuche, prüfe und debugge jede Webseite in einem kompakten Popup. PageBench deckt Barrierefreiheit, SEO-Metadaten, HTTP-Header, Sicherheit, Ladezeit, Typografie und Layout ab. Eine responsive Vorschau zeigt die Seite in verschiedenen Bildschirmgrößen.

Popup, Vorschau und Overlays sind auf Deutsch verfügbar. Fachbegriffe wie padding oder z-index bleiben unverändert.

INSPEKTOREN & AUDITS (14)
• Barrierefreiheit: Führt 20 WCAG- und Semantik-Prüfungen durch, auch zur Größe der Klickflächen, zu Kopfzellen in Tabellen und zu Link-Labels, und vergibt eine Note von A+ bis F. Ein Klick auf ein fehlerhaftes Element hebt es auf der Seite hervor.
• Caching & Kompression: Zeigt Cache-Dauer, ETag und Kompression für die Seite und ihre größten Dateien, dazu Treffer in Server-Caches.
• DOM & Vitals: Misst Core Web Vitals (LCP, CLS, FCP, TTFB) und zeigt ihre Ursachen: das LCP-Element, verschobene Elemente, langsame Interaktionen und Skripte, die die Seite blockieren. Prüft außerdem DOM-Tiefe, doppelte IDs, die Größe von Inline-SVGs, die Skripte und Styles der Seite mit Größe und Attributen und Fehler im HTML-Markup wie fehlende Tags, Anführungszeichen, ungültige Verschachtelung und Tabellen mit ungleichen Zeilen.
• Drittanbieter-Anfragen: Gruppiert geladene Dateien nach Herkunft, trennt eigene von fremden Domains, sortiert nach Größe, Anzahl oder Dauer und zeigt, welche die erste Anzeige verzögern.
• Farben & Variablen: Listet die berechneten Farben der Seite nach Häufigkeit auf, dazu die CSS-Variablen. Findet Variablen ohne Definition.
• Header-Inspektor: Zeigt, filtert und kopiert HTTP-Request- und Response-Header mit Status und Cache-Hinweis, dazu Weiterleitungen, HTTP-Version und veraltete Header. Sensible Werte wie Cookie und Authorization werden automatisch geschwärzt.
• Schnell-Reset: Löscht gezielt Cookies, localStorage, sessionStorage, IndexedDB, Cache Storage und Service Worker der aktuellen Website. Cookies, die sie mit ihrer übergeordneten Domain teilt, gehören dazu.
• Schriften & Typografie: Zeigt eingebundene Webfonts und alle verwendeten Schriftgrößen und warnt vor zu kleinem Text. Findet fehlendes font-display, alte Schriftformate, fetten Text ohne fette Schriftdatei und Formularfelder, bei denen iPhones hineinzoomen. Schriften, die Browser-Erweiterungen einfügen, stehen in einer eigenen Liste.
• Seitengröße: Schlüsselt das Gewicht der Seite nach Dateityp auf, getrennt nach neu geladenen Daten, Browser-Cache und Dateien aus dem Service Worker der Website. Dateien mit Ladefehler und mehrfach geladene Dateien stehen oben.
• SEO & Social: Prüft die SEO-Grundlagen einer Seite: Titel, Beschreibung, Canonical, Robots, Viewport, hreflang, mehrfache Tags und JSON-LD. Open-Graph- und Twitter-Card-Tags erscheinen als Vorschau der Social-Media-Karte. Ein Klick prüft robots.txt, Sitemap, llms.txt und eine Markdown-Version und zeigt, welche KI-Crawler die Seite lesen dürfen und wie viel Text ohne JavaScript da ist.
• Sicherheit & CSP: Bewertet HTTPS und Security-Header, findet Mixed Content, Versionsnummern in Headern und externe Skripte ohne integrity und meldet unsichere Cookie-Attribute. Ein Klick prüft die security.txt.
• Storage-Inspektor: Zeigt Cookies (auch partitionierte und solche von Drittanbietern), Web Storage, IndexedDB, Cache Storage und Service Worker mit Angabe der Herkunft, dazu den belegten Speicher und Hinweise auf mögliche Login-Tokens.
• SVG- & Icon-Audit: Prüft SVGs auf Größe, viewBox, Duplikate, fehlende Symbole, eingebettete Pixelbilder und Attribute für die Barrierefreiheit.
• Tech-Stack-Erkennung: Erkennt Frameworks, CMS, UI-Bibliotheken, Analyse-Dienste, Consent-Tools, CDNs und Server und meldet Versionen ohne Support. Zeigt die IP-Adresse des Servers und fragt auf Klick den Netzbetreiber ab.

SEITEN-OVERLAYS (14)
• ARIA-Landmarks: Hebt Landmarks mit Rolle und Namen hervor und warnt vor doppelten oder unbenannten Bereichen und vor Text außerhalb der Landmarks.
• Bild-Inspektor: Zeigt beim Überfahren eines Bildes oder Hintergrundbildes Format, Dateigröße, Cache-Status, dargestellte und tatsächliche Größe, Probleme beim Laden und Alternativtext.
• Box-Modell: Zeigt beim Überfahren eines Elements Margin, Border, Padding, Inhalt, Abstände in Flex/Grid und Schrift.
• Farbkontrast: Misst das Kontrastverhältnis von Text und Hintergrund nach WCAG AA/AAA, durchsucht die ganze Seite nach Verstößen und schlägt eine passende Farbe vor.
• Formular-Inspektor: Markiert Formularfelder farbig nach dem Zustand von Label und ID und zeigt Details zur Validierung, falsche autocomplete-Werte und Felder, die nicht gesendet werden.
• HTML-Inspektor: Zeigt formatiertes HTML für jedes Element und bis zu 5 übergeordnete Ebenen und kopiert HTML oder einen CSS-Selektor.
• Link-Inspektor: Meldet Links ohne Text, defekte Anker, Platzhalter-Links und mehrfach verwendete oder nichtssagende Linktexte und zeigt target und rel. Sucht per Klick nach defekten Links.
• Lupe: Runde, pixelgenaue Lupe mit 2- bis 8-facher Vergrößerung, Pixelraster, Fadenkreuz, kopierbarem Hex-Farbwert und Kontrast zwischen zwei Farben.
• Messen & Abstände: Pinne ein Element an und fahre über ein anderes, um den Abstand in Pixeln zu sehen.
• Overflow-Finder: Findet Elemente, die horizontales Scrollen verursachen, abgeschnittenen Text, sticky-Elemente ohne Wirkung und Scroll-Container, jeweils mit genauem Pixelwert.
• Spaltenraster: Legt einstellbare Spalten und eine Mittellinie über die Seite und zeigt Viewport-Größe und Pixeldichte (DPR).
• Touch-Ziele: Markiert Bedienelemente unter 24×24 px (Minimum) oder 44×44 px (empfohlen).
• Überschriften & Fokus: Zeigt die Struktur der Überschriften (h1–h6) und die Tab-Reihenfolge der Tastatur, mit dem Grund neben jeder Warnung.
• Z-Index & Stapelung: Macht z-index-Ebenen und Stacking Contexts sichtbar, sortiert von oben nach unten, und findet Werte ohne Wirkung.

SCHNELLSCHALTER & VIEWPORT-VORSCHAU
• Viewport-Vorschau: Teste responsive Layouts in den Bildschirmgrößen von Smartphone, Tablet und Desktop (320×568 bis 2560×1440) oder in einer eigenen Größe, mit Drehung, Skalierung, Navigation über Links, einer Liste der CSS-Breakpoints der Seite und Screenshots des sichtbaren Bereichs, der ganzen Seite oder eines ausgewählten Bereichs (Zwischenablage oder PNG-Datei). Alle Audits und 13 der 14 Overlays funktionieren in der Vorschau. Sie ändert nur die Größe der Seite und emuliert kein Gerät. Touch-Eingabe, Pixeldichte, User-Agent und das Verhalten mobiler Browser bleiben die deines Desktop-Browsers.
• Cache: Umgeht beim Neuladen den Browser-Cache für den aktuellen Tab.
• CSS: Schaltet Stylesheets und Inline-Styles vorübergehend ab, ohne Neuladen.
• JS: Schaltet JavaScript für die aktuelle Website um. Bei der ersten Nutzung fragt Chrome nach einer optionalen Berechtigung, nach dem Neuladen gilt die Änderung.
• Bilder: Ersetzt Bilder durch Platzhalter mit Angabe der dargestellten Größe und des Alternativtext-Status.

SO FUNKTIONIERT ES
1. Klicke auf einer beliebigen Website auf das PageBench-Symbol in der Symbolleiste. Alternativ öffnest du PageBench über das Kontextmenü der Seite oder mit Alt+Umschalt+G, zum Beispiel in einer installierten Web-App.
2. Wechsle über die Tabs oben zwischen „Inspektoren & Audits" und „Seiten-Overlays".
3. Schalte ein Overlay ein. Zum Beenden klickst du auf das × in der Ecke der Seite oder schaltest es im Popup wieder aus.
4. Mit den Schnellschaltern unten testest du Seiten ohne Cache, CSS, JavaScript oder Bilder.
5. Wähle unten eine Größe, um die Viewport-Vorschau zu öffnen. „Vorschau beenden" führt zurück zur Live-Seite.

DATENSCHUTZ
PageBench arbeitet lokal in deinem Browser. Es sammelt und verkauft keine Browserdaten und keine persönlichen Daten und verfolgt dich nicht. Nur wenn du auf „Netzbetreiber abfragen" klickst, geht die IP-Adresse des Website-Servers an RIPEstat, einen Dienst des RIPE NCC. Sensible Anmelde- und Cookie-Werte in Headern werden geschwärzt, bevor PageBench die Header vorübergehend für den Tab speichert. Vollständige Datenschutzerklärung (Englisch): https://github.com/drubb/pagebench/blob/main/PRIVACY.md

BERECHTIGUNGEN
• Zugriff auf Websites (http/https): Damit du jede Website untersuchen kannst, die du entwickelst oder testest, auch auf localhost und Staging-Servern.
• Header und Daten des aktiven Tabs lesen: Für Header-Inspektor, Sicherheit & CSP, Caching & Kompression und die Lupe, alles lokal in deinem Browser.
• Optionale Berechtigungen (Cookies und JavaScript-Einstellungen): Chrome fragt erst danach, wenn du die Cookie-Funktionen oder den JavaScript-Schalter nutzt.

SUPPORT
Fragen, Feedback, Fehlerberichte und Wünsche: https://github.com/drubb/pagebench/issues oder pagebench@drubb.de

Version 1.0.1: Erste Veröffentlichung im Store mit 14 Inspektoren und Audits, 14 Seiten-Overlays, Viewport-Vorschau und 4 Schnellschaltern.

**Category** [REQUIRED]
Developer Tools

**Single Purpose** [REQUIRED]
Provides on-demand web page inspection, auditing, and visual layout overlays for developers debugging the current browser tab.

**Primary Language** [REQUIRED]
English (default). The popup, the preview, and the page overlays are localized in German (`de`) via `_locales/`.

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG | ✅ Ready | `docs/screenshots/screenshot-1-dashboard-audits.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `docs/screenshots/screenshot-2-overlays-aria.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG | ✅ Ready | `docs/screenshots/screenshot-3-security-audit.png` |
| Screenshot 4 | 1280×800 PNG | ✅ Ready | `docs/screenshots/screenshot-4-box-model-overlay.png` |
| Screenshot 5 | 1280×800 PNG | ✅ Ready | `docs/screenshots/screenshot-5-headers-inspector.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG | ✅ Ready | `docs/screenshots/promo-small-440x280.png` |
| Marquee Promo Tile | 1400×560 PNG | ✅ Ready | `docs/screenshots/promo-marquee-1400x560.png` |

### Screenshot Notes
All screenshots are generated directly from the live unpacked extension in Chromium via `npm run screenshots` (`scripts/generate-screenshots.mjs`):
- Screenshot 1: Dashboard popup open on a demo website showing the Inspectors & Audits tab (`200` Header Inspector badge, `Grade B` Security badge, and footer quick toggles).
- Screenshot 2: Page Overlays tab alongside a live ARIA Landmarks Shadow DOM overlay (`6 active`) and HUD pill.
- Screenshot 3: Security & CSP Audit view with real score (`75/100`) and the header checks.
- Screenshot 4: Live Box Model & Spacing Shadow DOM overlay hovered on a button showing margin/border/padding/content layers and details card.
- Screenshot 5: Header Inspector view showing `200 OK`, CSP/HSTS/Permissions-Policy headers, and redacted `Set-Cookie: [redacted]`.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `webRequest` | permissions | Observes HTTP request and response headers on main-frame `http://` and `https://` navigations (and of the page inside an active Viewport Preview) in the background so Header Inspector, Security & CSP Quick Audit, Caching & Compression Audit, and Tech Stack Detector work immediately without forcing a reload. Also reads the IP address of the server, which Tech Stack Detector shows, and if the page comes from the browser cache. Sensitive header values (`Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`) are redacted to `[redacted]` before temporary per-tab session storage, and all session data is cleared when the tab closes. |
| `webNavigation` | permissions | Used only for the Viewport Preview. Finds the frame that contains the previewed page and follows its address when the user clicks links or the page changes its own address, so that audits, overlays, Reload, and Exit use the page that is visible. Navigation events of tabs without an active preview are ignored and never stored. |
| `storage` | permissions | Stores a few local UI preferences (`dashboardActiveTab`, screenshot options, 1st/3rd-party filter toggles, auto-reload checkbox, and extension-blocked JS origin list) in `chrome.storage.local` and temporary per-tab state (redacted headers, active overlay toggles/options, quick-toggle flags, size, address, and viewport tag of an active Viewport Preview) in `chrome.storage.session` cleared when tabs close. |
| `tabs` | permissions | Shows the extension when a tab moves from a website to an internal browser page such as `chrome://settings`, whose address is not visible without this permission. The extension then deletes the stored headers of the previous page, ends an active Viewport Preview, and removes its temporary rules. The address is also used to show that the tools are not available on such pages, to keep header and overlay state with the right tab, and to update the toolbar badge. |
| `contextMenus` | permissions | Adds one item, "Open PageBench", to the context menu of web pages and the Viewport Preview. It opens the popup, so that the tools are easy to reach in windows without a visible toolbar icon, such as installed web apps. The extension does not read or store the clicked link, image, or selected text. |
| `scripting` | permissions | Runs the audits and page overlays in the inspected tab when the user opens an audit tool, turns on an overlay, or uses the CSS or image quick toggle. An overlay or toggle that is on is applied again after the tab reloads or opens another page, until the user turns it off. When the user opens the popup, a short check finds out if the tab shows an HTML page. In the Viewport Preview, another check finds out if the page has a responsive viewport tag, the Breakpoints list reads the media queries of the page when the user opens it, and a small style makes the scrollbars in phone and tablet frames thin. All scripts are part of the extension package. |
| `declarativeNetRequestWithHostAccess` | permissions | Applies temporary per-tab session rules strictly when the user enables the Cache bypass toggle (modifies cache headers), CSS disable toggle (blocks stylesheet requests), or Viewport Preview (lets the page render inside the extension's responsive frame). The preview rules remove `X-Frame-Options`, and remove `Content-Security-Policy` only if it contains `frame-ancestors`. They apply to subframes of the preview tab and, for sites with their own service worker, to the requests that this worker makes for the previewed page. The same site in other tabs is not affected. All rules are removed when the toggle is switched off, the preview is closed, or the tab closes. |
| `cookies` | optional_permissions | Requested on demand only when the user chooses to inspect cookies in Storage Inspector, audit cookie security flags in Security & CSP Quick Audit, or clear cookies in Quick State Reset. |
| `contentSettings` | optional_permissions | Requested on demand only when the user clicks the JS quick toggle in the popup footer. Once granted, reads JS setting per tab to keep the toolbar `"OFF"` badge synced and toggles JavaScript blocking per origin on user click (restoring native defaults when toggled back on). |
| `<all_urls>` | host_permissions | Developers test their own sites on any address, so the list of websites cannot be known in advance. The access is needed to read the response headers of the opened page, for the temporary rules of the Cache toggle, CSS toggle, and Viewport Preview, and for Chrome's `chrome.tabs.captureVisibleTab` API, which the Magnifier and the Screenshot button of the Viewport Preview use. It also lets developers run on-demand audits, overlays, cache/image header checks, the link check of Link Inspector, the checks of `robots.txt`, sitemaps, `llms.txt`, and `security.txt`, and the lookup of the network operator at `stat.ripe.net` (with `credentials: "omit"`) on arbitrary local (`http://localhost`, staging) and production HTTP/HTTPS websites they open. All script injection, header capture, and network inspection remain strictly restricted to `http://` and `https://` pages in code; `chrome://`, `file://`, extension, and store pages are excluded. |

### Remote Code

**Are you using remote code?** No. All scripts are part of the extension package.

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** It sends no data off the device, with one exception that needs a click: the IP address of the server of the active page goes to RIPEstat. The Chrome Web Store also counts data that an extension handles only on the device, so select **Authentication information**, **Web history**, and **Website content** in the dashboard. The answers there must match this table and `PRIVACY.md`.

| Data Type | Handled? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | n/a | No |
| Health info | No | No | n/a | No |
| Financial info | No | No | n/a | No |
| Authentication info | Yes, on the device only (cookies with the optional permission; sensitive `Authorization`/`Cookie`/`Set-Cookie` header values are redacted before local session storage) | No | Storage Inspector, Security Audit, and Quick State Reset | No |
| Personal communications | No | No | n/a | No |
| Location | No | No | n/a | No |
| Web history | Yes, on the device (address, server IP address, and headers of the page in each open tab, in session storage until the tab closes) | Only the IP address of the server, and only after a click on **Look up network operator** | Header, security, caching, and tech stack audits without a reload; name of the network operator | Only this IP address, with RIPEstat (RIPE NCC) |
| User activity | No | No | n/a | No |
| Website content | Yes, on the device only | No | Inspected when the user opens the popup, an audit, or the Viewport Preview, and while an overlay or quick toggle is on | No |

> **Reviewer note on local network requests:** When the user activates Image Inspector or Caching & Compression Audit, the extension may send local `HEAD`/`GET` requests (cache-preferred, `credentials: "omit"`, `referrerPolicy: "no-referrer"`) directly to asset URLs already loaded on the active page solely to read response headers (`Content-Length`, `Content-Type`, `Cache-Control`, `ETag`, `Expires`, `Content-Encoding`, `Vary`, `Age`, and the headers in which servers report a hit in their cache). Image Inspector and Color Contrast Checker may load CSS background images of the page again from within the page, solely to read their size in pixels. SVG & Icon Audit may request up to 30 SVG files that the page shows, with the same settings, solely to read their size and to find bitmaps inside them. Fonts & Typography may send the same kind of `GET` request to stylesheets of the active page from other origins, and to the stylesheets that they import, solely to read the names of declared fonts. The Breakpoints list of the Viewport Preview may request the same kind of stylesheets with the same settings when the user opens it, solely to read their media queries and the number of their rules. SEO & Social Preview shows the share image that the page declares (`og:image` or `twitter:image`), which the popup loads without cookies and without a referrer. DOM & Vitals may request the active page itself again (`GET`, cache-preferred, from within the page and with its cookies, as a reload does), solely to check its HTML source for markup errors. Pages that are the result of a sent form are not requested again. Link Inspector has a button **Check for broken links**. Only after a click on it, the extension sends `HEAD` requests, and `GET` requests if the answer is not clear, to up to 200 addresses that the active page links to (`credentials: "omit"`, `referrerPolicy: "no-referrer"`), solely to read the HTTP status. The content of the answers is not read, and a second click stops the check. SEO & Social Preview has a button **Check files**. Only after a click on it, the extension sends `GET` requests (`credentials: "omit"`, `referrerPolicy: "no-referrer"`) to the site of the active page for `robots.txt`, `llms.txt`, `llms-full.txt`, `/.well-known/tdmrep.json`, up to 10 sitemap files, possible Markdown versions of the page, and one address that does not exist, solely to check these files and the HTTP status. A file that the site names on another host is requested from that host. The HTML source of the page is requested in the same way as for DOM & Vitals. Security & CSP Audit has a button **Check security.txt**, which requests only this file with the same settings. Tech Stack Detector has a button **Look up network operator**. Only after a click on it, the extension sends the IP address of the server of the active page to `https://stat.ripe.net/` (two `GET` requests, `credentials: "omit"`, `referrerPolicy: "no-referrer"`), solely to show the company and the country of registration. The address of the page is not sent. No data is sent to the developer or any other third party.

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/drubb/pagebench/blob/main/PRIVACY.md

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
drubb

**Contact Email** [REQUIRED]
pagebench@drubb.de

**Support URL / Email** [RECOMMENDED]
https://github.com/drubb/pagebench/issues

**Homepage URL** [RECOMMENDED]
https://github.com/drubb/pagebench

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.1 | 2027-01-01 | Fixes the Tech Stack Detector: very long file names no longer block the page. | In review |
| 1.0.0 | 2027-01-01 | Initial release: 14 popup inspectors/audits, 14 page overlays, Viewport Preview, and 4 quick toggles. | GitHub only |

## Review Notes

### Known Issues / Limitations
- Internal browser pages (`chrome://`, `about:blank`, `file://`, extension pages) and browser extension stores (`chromewebstore.google.com`, `chrome.google.com/webstore`) do not permit header capture or script injection; the popup displays a clear notice banner and disables unavailable controls on those pages.
- `cookies` and `contentSettings` are declared as `optional_permissions` and requested strictly on user gesture inside the popup when the user activates cookie tools or the JavaScript quick toggle.

- The preview changes only the size of the page. It does not emulate a device. The preview page and the popup banner say so, and the preview shows a notice if JavaScript is off for the site. Pages without a responsive viewport tag get the wider layout of real phones (usually 980 px), scaled down to the frame. A notice says so, and its button switches to the width of the device.
- The Magnifier and the JavaScript toggle are not available in the Viewport Preview.
- The Viewport Preview is not available in incognito windows, because Chrome does not load extension pages there.

### Rejection History
<!-- None yet -->
