# Privacy Policy for PageBench

**Last updated:** 2027-01-01

PageBench is a local developer inspection extension for Google Chrome published by drubb. **PageBench does not collect or sell your personal data or browsing history, and it sends none of it to the developer.** All inspection and auditing happen locally inside your browser. There is one optional lookup that uses an external service, and it runs only when you click its button: see [Lookup of the Network Operator](#lookup-of-the-network-operator).

## Data Processed Locally

To provide its inspection and audit features, PageBench processes technical page data strictly inside your browser:

- **HTTP request and response headers of the page:** Observed locally on `http://` and `https://` main-frame navigations, and on navigations of the page inside an active Viewport Preview. For each page that you open, the address, the addresses that redirected to it, the IP address of its server, and these headers are buffered in Chrome session storage until the tab loads another page or closes, also if you do not open PageBench. This is why Header Inspector, Security & CSP Quick Audit, Caching & Compression Audit, and Tech Stack Detector work without a reload. Sensitive authentication and cookie header values (`Authorization`, `Proxy-Authorization`, `Cookie`, and `Set-Cookie`) are **redacted to `[redacted]` before storage** and are never retained or exported by Header Inspector.
- **Page DOM, styles, scripts, performance timing entries, and rendered visuals:** Inspected when you open an audit tool, and while an overlay or a live quick toggle is on. An active overlay or toggle is applied again after the tab reloads or opens another page, until you turn it off. When you open the popup, PageBench checks if the tab shows an HTML page. In the Viewport Preview, it checks if the page has a responsive viewport tag, and it reads the media queries of the stylesheets when you open the **Breakpoints** list. The Magnifier tool captures a temporary screenshot of the active visible tab locally only while enabled. The **Screenshot** button of the Viewport Preview takes a picture of the previewed page (the visible area, the full page, or a box that you draw) only when you click it. It copies the picture to your clipboard or saves it as a file on your computer, as you choose. PageBench keeps no copy.
- **Site storage and cookies (optional permission):** `localStorage`, `sessionStorage`, IndexedDB, Cache Storage, and the registered service workers are read locally when you open Storage Inspector or Quick State Reset. Storage Inspector also reads how much storage the site uses, and checks in your browser if entries of the web storage look like login tokens. The result is not stored or sent. Browser cookies are accessed **only** if you grant the optional `cookies` permission, and are cleared only when you explicitly click a reset action. In an incognito window, PageBench uses only the cookies of that window. A reset of the cookies also covers those that the site shares with its parent domain and with other ports of the same host.
- **JavaScript quick toggle (optional permission):** Site-level JavaScript blocking is read and toggled **only** if you grant the optional `contentSettings` permission.
- **Viewport Preview:** When you pick a size, PageBench opens the page in a frame inside a local extension page. The preview size, and the address and the viewport tag of the previewed page, are kept in Chrome session storage until you exit the preview or close the tab, so that audits, Reload, and Exit use the correct page. Chrome's `webNavigation` events are used for this purpose only, and events of tabs without a preview are ignored. Temporary `declarativeNetRequest` session rules remove the response headers that prevent framing (`X-Frame-Options`, and a `Content-Security-Policy` that contains `frame-ancestors`). They apply to the frames of the preview tab and to requests that the previewed site's own service worker makes for the previewed page. They are removed when you exit the preview or close the tab. The site receives an additional page request from your browser, as with a normal page load. Nothing is sent to the developer.

None of this data is sent to the developer or to analytics platforms. Only the IP address of the server can go to an external service, after a click on the button for it. Some tools request files and addresses of the inspected page from their own servers, as described in [Network Requests](#network-requests).

## Local Storage Preferences

PageBench saves a small set of preferences locally on your device using `chrome.storage.local` (never synced via `chrome.storage.sync`):

- Last active dashboard tab (`Audits` or `Overlays`)
- Screenshot options of the Viewport Preview (area and output)
- Filter preferences (`Hide 1st-party` in Third-Party Requests and `Hide 3rd-party` in Storage Inspector)
- Auto-reload checkbox state in Quick State Reset
- Origin patterns where you explicitly toggled JavaScript off (so toggling JavaScript back on restores your native Chrome defaults cleanly)

Per-tab session state (redacted headers, active overlay toggles, overlay options, quick-toggle states, and Viewport Preview state) is stored temporarily in `chrome.storage.session` and automatically cleared when a tab closes, is replaced, or Chrome restarts.

## Network Requests

When you actively use **Image Inspector** or **Caching & Compression Audit**, the extension may issue local `HEAD` or `GET` requests (cache-preferred, with `credentials: "omit"` and `referrerPolicy: "no-referrer"`) directly to asset URLs already loaded on the inspected page solely to read response headers (`Content-Length`, `Content-Type`, `Cache-Control`, `ETag`, `Expires`, `Content-Encoding`, `Vary`, `Age`, and the headers in which servers report a hit in their cache). **Image Inspector** and **Color Contrast Checker** may load CSS background images of the page again, usually from the browser cache, to read their size in pixels. The browser loads them from within the page, as the page itself does. When you open **SVG & Icon Audit**, the extension may request up to 30 SVG files that the page shows, with the same settings, to read their size and to find bitmaps inside them. When you open **Fonts & Typography**, the extension may request stylesheets that the inspected page uses from other origins, and the stylesheets that they import, with the same settings (`GET`, cache-preferred, no credentials, no referrer). It reads only the names of the declared fonts, to separate the fonts of the page from fonts that browser extensions inject. When you open the **Breakpoints** list of the Viewport Preview, the extension may request the same kind of stylesheets with the same settings. It reads only their media queries and the number of their rules. When you open **DOM & Vitals**, the extension may request the inspected page itself again (`GET`, cache-preferred), to check its HTML source for markup errors. This request goes only to the site of the page and contains its cookies, as a reload does. The source is checked in your browser and is not stored. Pages that are the result of a sent form are not requested again. When you open **SEO & Social Preview**, the popup displays the page's declared `og:image` or `twitter:image` (`http://` / `https://` only) with `no-referrer` and anonymous CORS.

**Link Inspector** has an optional check for broken links. It runs only after you click **Check for broken links**, and you can stop it at any time. The extension then sends `HEAD` requests, and `GET` requests if the answer is not clear, to up to 200 addresses that the inspected page links to, also on other sites. These servers see your IP address and the requested address, as with a normal visit. The requests contain no cookies and no referrer. The extension reads only the HTTP status, not the content. Addresses that look like an action, such as a logout or an unsubscribe link, are left out, but this is a guess from the address. The results stay in the inspected page until you turn off the overlay or leave the page.

### Files for Crawlers, and security.txt

**SEO & Social Preview** has an optional check of the files for search engines and AI crawlers. It runs only after you click **Check files**. The extension then sends `GET` requests to the site of the inspected page for `robots.txt`, `llms.txt`, `llms-full.txt`, `/.well-known/tdmrep.json`, up to 10 sitemap files, possible addresses of a Markdown version of the page, the page itself with the header `Accept: text/markdown`, and one random address that does not exist (it starts with `pagebench-404-test-`). If the site names a sitemap or another of these files on a different host, the request goes to that host. These requests contain no cookies and no referrer. To compare the visible text with the HTML source, the extension may also request the page itself as **DOM & Vitals** does, with its cookies.

**Security & CSP Quick Audit** has an optional check of `security.txt`. It runs only after you click **Check security.txt**, and requests `/.well-known/security.txt` and, if this file is missing, `/security.txt` from the site of the page, without cookies and referrer.

The contents are checked in your browser. They are not stored and not sent to anyone.

### Lookup of the Network Operator

**Tech Stack Detector** shows the IP address of the server of the inspected page. It can look up the company that operates the network of this address. This runs only after you click **Look up network operator**, once for each address. The extension then sends two `GET` requests to [RIPEstat](https://stat.ripe.net/), a service of the RIPE NCC, the internet registry for Europe, the Middle East, and parts of Central Asia. The requests contain the IP address of the server, but not the address of the page, no cookies, and no referrer. As with every request, the service sees your own IP address and the identification of your browser. The [privacy statement of the RIPE NCC](https://www.ripe.net/about-us/legal/ripe-ncc-privacy-statement/) applies to this data. PageBench offers no lookup for private addresses, and it keeps the result only until you close the popup. The browser can keep the answer in its cache.

No requests are ever sent to any developer-operated server or third-party analytics service.

## Third-Party Services & Analytics

PageBench does **not** use analytics, telemetry, ads, or crash reporting. The only third-party service is RIPEstat, for the [optional lookup of the network operator](#lookup-of-the-network-operator).

## Data Sharing

PageBench does not sell user data, and it does not transfer user data to any third party, with one exception: the IP address of the server of the inspected page goes to RIPEstat if you click **Look up network operator**.

## Limited Use

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use), including the Limited Use requirements. PageBench uses the data listed above only for the audits, overlays, and toggles that you see in the popup. No person reads this data, and it is not used for advertising, for profiles, or to assess creditworthiness.

## Data Retention and Deletion

- Per-tab session data is automatically deleted when you close the tab or restart Chrome.
- Local preferences can be removed at any time by uninstalling the extension or clearing extension storage in Chrome.
- PageBench stores no data on external servers, so there is no remote data to delete.

## Changes to This Policy

If PageBench's data handling changes in a future release, this policy and the Chrome Web Store listing disclosures will be updated before the change is published, with the updated date noted at the top of this page.

## Contact

For privacy questions or reports, contact:

- **Publisher:** drubb
- **Email:** pagebench@drubb.de
- **Support / Issues:** https://github.com/drubb/pagebench/issues
