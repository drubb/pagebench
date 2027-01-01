# Security Policy

## Supported Versions

Security fixes are applied to the latest published release on the `main` branch.

## Reporting a Vulnerability

If you discover a security vulnerability in **PageBench** (such as popup XSS/CSS injection, privilege escalation between content scripts and the service worker, SSRF, or unintended data exposure), please report it privately rather than opening a public issue:

1. **GitHub (preferred):** Use the form [Report a vulnerability](https://github.com/drubb/pagebench/security/advisories/new). You need a GitHub account, and only the maintainers can see the report.
2. **Email:** If you have no GitHub account or the form is not available, write to pagebench@drubb.de with the subject `[Security] PageBench: <brief summary>`.

Please include steps to reproduce, affected files/versions, and potential impact. You can expect an initial acknowledgement within a few days.

## Security Design Principles

- Strict Manifest V3 CSP: zero `eval()`, `new Function()`, inline `<script>`, or remote code loading.
- No `innerHTML` sinks that render: the popup and the overlays use `textContent` and safe element APIs. HTML Inspector parses page HTML once into a `<template>` of an inert document, only to remove the extension's own elements, and shows the result as text.
- The Viewport Preview removes framing restrictions only for the previewed page and only while the preview is open. It keeps a `Content-Security-Policy` that has no `frame-ancestors` directive.
- Sensitive `Authorization`, `Proxy-Authorization`, `Cookie`, and `Set-Cookie` headers are redacted before temporary per-tab session storage.
- `cookies` and `contentSettings` are requested strictly as `optional_permissions` on explicit user gesture.
- No analytics or telemetry, and no data goes to the developer. The only external service is RIPEstat: it receives the IP address of the website's server, and only after a click on **Look up network operator**. Other requests go only to the inspected site and to addresses that the page uses or links to, see [PRIVACY.md](PRIVACY.md).
