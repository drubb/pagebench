---
name: pagebench-release
description: >-
  Guided release workflow for the PageBench Chrome extension. Use when the user
  asks to prepare, bump, tag, or cut a new PageBench release (patch, minor,
  major, or explicit X.Y.Z) or package a release ZIP for the Chrome Web Store.
---

# Release PageBench

Use this procedure to prepare and cut a verified PageBench release. The mechanical version bump, formatting, release checks, tests, packaging, commit, and tag are handled by `scripts/release.mjs`; this skill covers the judgment and pre/post-flight steps around it.

## 1. Check Git State & Recent Changes

1. Verify the repository state:
   ```sh
   git status --short && git branch --show-current
   ```
   - Releases default to `main` with a clean working tree. If there are uncommitted changes, stop and ask the user whether to commit or stash them first. If on another branch, confirm whether to switch to `main` or pass `--allow-branch`.
2. Inspect commits since the last tag:
   ```sh
   git describe --tags --abbrev=0 2>/dev/null || true
   git log --oneline $(git describe --tags --abbrev=0)..HEAD
   ```
3. Check the current version in `manifest.json`. Based on the commits (and any user instruction), recommend `patch`, `minor`, or `major` and draft a concise, user-facing release summary (used for `CHROMEWEBSTORE.md` and `CHANGELOG.md`).

## 2. Pre-Release Docs & Asset Check

Before running `release.mjs`, check whether any commits since the last tag require updates that should be committed first:

- **`CHANGELOG.md`**: If an `## [Unreleased]` section exists, ensure its entries accurately reflect the changes (note: `scripts/release.mjs` promotes `## [Unreleased]` into `## [X.Y.Z] - YYYY-MM-DD` automatically).
- **`CHROMEWEBSTORE.md` & `PRIVACY.md`**: Verify tool counts, feature descriptions, and permission justifications match the current `manifest.json`. Confirm no unfilled placeholders remain (`npm run check:release` enforces this).
- **`README.md` & `docs/tools.md`**: Confirm feature counts, tool descriptions, and Viewport Preview / limitation notes are current.
- **`docs/screenshots/`**: If the popup or overlay UI changed noticeably, ask the user whether to regenerate screenshots first with `npm run screenshots` and commit them before tagging.

## 3. Dry-Run & User Confirmation

1. Run a dry run first:
   ```sh
   npm run release -- <target> --summary "<summary>" --dry-run
   ```
   (Add `--allow-branch` or `--no-git` only if explicitly requested. For the first release, which keeps the version in `manifest.json`, use `<X.Y.Z> --initial` as the target.)
2. Show the user the planned version bump (`current -> next`), tag name (`vX.Y.Z`), and summary text, and confirm before running the real release if the user hasn't already specified the exact version and summary.

## 4. Execute the Release

Run:
```sh
npm run release -- <target> --summary "<summary>"
```

This automatically:
- Updates `manifest.json`, `package.json`, `package-lock.json`, `CHROMEWEBSTORE.md`, and `CHANGELOG.md` (and rolls them back on failure).
- Runs `npm run format`, `npm run check:release`, `npm test`, and `./scripts/package.sh --release`.
- Commits `chore(release): vX.Y.Z` and creates annotated tag `vX.Y.Z` (unless `--no-git` was passed).

## 5. Verify & Hand Off (Never Auto-Push)

1. Verify the commit, tag, and generated release notes:
   ```sh
   git show --stat HEAD && node scripts/release.mjs --extract-notes <nextVersion>
   ```
2. Confirm `dist/pagebench-v<nextVersion>.zip` exists and report:
   - New version and tag (`v<nextVersion>`)
   - Path to `dist/pagebench-v<nextVersion>.zip` (ready for Chrome Web Store upload)
   - Extracted release notes
   - The exact push command for the user to run when ready (do **not** push automatically unless explicitly asked):
     ```sh
     git push origin main --follow-tags
     ```
