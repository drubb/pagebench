# Contributing to PageBench

Thanks for your interest in contributing to **PageBench**!

## Local Setup

PageBench is a zero-dependency Manifest V3 Chrome extension (vanilla HTML, CSS, and ES modules) with no build step:

1. Clone the repository and open `chrome://extensions`.
2. Enable **Developer mode**, click **Load unpacked**, and select the repo root.
3. After editing files, click **Reload** on PageBench in `chrome://extensions`.

## Checks Before Opening a PR

Install the dev dependencies (`@biomejs/biome` and `@playwright/test`) once, then run all checks and tests:

```sh
npm install
npx playwright install chromium
npm run check
npm test
```

To auto-format JS, CSS, and JSON files:

```sh
npm run format
```

(You can also run `node scripts/check.mjs` and `npm run test:unit` standalone without installing Playwright browsers.)

Verify manually in Chrome:
- Test on both a normal `http(s)://` page and a restricted page (`chrome://extensions` or Chrome Web Store).
- Check the service worker console (`chrome://extensions` → **service worker**) and popup DevTools console for errors.
- Test light and dark mode (`prefers-color-scheme`) and keyboard navigation for UI changes.
- Verify any changed overlays toggle on/off cleanly (from both the popup and the corner HUD `×`), on the live page and in the Viewport Preview.

## Commit Convention

This project uses [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `ci:`, `chore:`).

## Release Checklist (Maintainers)

Use the automated release script (never auto-pushes so you can review first):

```sh
# Preview the version bump first
npm run release -- patch --dry-run

# Bump manifest.json, package.json, package-lock.json, CHROMEWEBSTORE.md, CHANGELOG.md,
# run all checks/tests/packaging, and create commit + annotated tag vX.Y.Z
npm run release -- patch --summary "Brief summary of changes"
```

Then inspect the commit (`git show --stat`), push `git push origin main --follow-tags` (triggers `.github/workflows/release.yml`), and upload `dist/pagebench-vX.Y.Z.zip` to the Chrome Web Store Developer Dashboard. If data handling changed, update `PRIVACY.md` before running the release script.
