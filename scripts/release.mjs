#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function parseSemver(ver) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(ver || "").trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function computeNextVersion(currentVersion, spec, opts = {}) {
  const parsed = parseSemver(currentVersion);
  if (!parsed) {
    throw new Error(`Invalid current version in manifest.json: ${currentVersion}`);
  }
  const [major, minor, patch] = parsed;

  if (spec === "patch") return `${major}.${minor}.${patch + 1}`;
  if (spec === "minor") return `${major}.${minor + 1}.0`;
  if (spec === "major") return `${major + 1}.0.0`;

  const explicit = parseSemver(spec);
  if (!explicit) {
    throw new Error(`Invalid version target "${spec}". Use patch, minor, major, or X.Y.Z.`);
  }
  const cmp = compareSemver(spec, currentVersion);
  if (cmp < 0 || (cmp === 0 && !opts.allowSame)) {
    throw new Error(
      `Next version (${spec}) must be strictly greater than current version (${currentVersion}).`
    );
  }
  return spec;
}

export function extractChangelogSection(changelogText, version) {
  const ver = String(version || "")
    .trim()
    .replace(/^v/, "");
  if (!ver) return "";
  const lines = String(changelogText || "").split(/\r?\n/);
  const startRe = new RegExp(`^## \\[${escapeRegExp(ver)}\\](?:\\s.*)?$`);
  const startIdx = lines.findIndex((line) => startRe.test(line));
  if (startIdx === -1) return "";

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^## \[/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines
    .slice(startIdx + 1, endIdx)
    .join("\n")
    .trim();
}

// The first release keeps its version, so its entries exist already and only need a new date
export function setChangelogDate(text, version, dateStr) {
  const headingRe = new RegExp(
    `^(?<head>## \\[${escapeRegExp(version)}\\] - )\\d{4}-\\d{2}-\\d{2}`,
    "m"
  );
  return text.replace(headingRe, `$<head>${dateStr}`);
}

export function setVersionHistoryDate(text, version, dateStr) {
  const rowRe = new RegExp(
    `^(?<head>\\| ${escapeRegExp(version)} \\| )\\d{4}-\\d{2}-\\d{2}(?= \\|)`,
    "m"
  );
  return text.replace(rowRe, `$<head>${dateStr}`);
}

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: ROOT,
    stdio: opts.capture ? "pipe" : "inherit",
    encoding: "utf8",
  });
}

function gitOut(args) {
  return run("git", args, { capture: true }).trim();
}

function checkGitPreconditions(tagName, allowBranch) {
  try {
    const inside = gitOut(["rev-parse", "--is-inside-work-tree"]);
    if (inside !== "true") throw new Error("Not inside a Git working tree.");
  } catch {
    throw new Error(
      "Git repository is not initialized yet. Run `git init` first or pass --no-git."
    );
  }

  const branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!allowBranch && branch !== "main") {
    throw new Error(
      `Current branch is "${branch}". Switch to "main" or pass --allow-branch to release from this branch.`
    );
  }

  const status = gitOut(["status", "--porcelain"]);
  if (status.length > 0) {
    throw new Error("Working tree has uncommitted changes. Commit or stash them before releasing.");
  }

  try {
    gitOut(["rev-parse", "-q", "--verify", `refs/tags/${tagName}`]);
    throw new Error(`Tag ${tagName} already exists.`);
  } catch (err) {
    if (err.message?.includes("already exists")) throw err;
  }
}

function updateJsonVersion(relPath, nextVersion, extraUpdater) {
  const abs = path.join(ROOT, relPath);
  if (!fs.existsSync(abs)) return false;
  const data = JSON.parse(fs.readFileSync(abs, "utf8"));
  data.version = nextVersion;
  if (typeof extraUpdater === "function") extraUpdater(data);
  fs.writeFileSync(abs, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return true;
}

function updateChromeWebStore(nextVersion, dateStr, summary, initial) {
  const abs = path.join(ROOT, "CHROMEWEBSTORE.md");
  let text = fs.readFileSync(abs, "utf8");
  text = text.replace(/^> Last Updated: .*$/m, `> Last Updated: ${dateStr}`);

  const row = `| ${nextVersion} | ${dateStr} | ${summary} | Draft |`;
  if (!text.includes(`| ${nextVersion} |`)) {
    const sepRe = /(\| Version \| Date \| Changes \| Status \|\n\|[-| ]+\|\n)/;
    if (!sepRe.test(text)) {
      throw new Error("Could not locate Version History table in CHROMEWEBSTORE.md");
    }
    text = text.replace(sepRe, `$1${row}\n`);
  } else if (initial) {
    text = setVersionHistoryDate(text, nextVersion, dateStr);
  }
  fs.writeFileSync(abs, text, "utf8");
}

function updateChangelog(nextVersion, dateStr, summary, initial) {
  const abs = path.join(ROOT, "CHANGELOG.md");
  let text = fs.readFileSync(abs, "utf8");
  if (text.includes(`## [${nextVersion}]`)) {
    if (initial) fs.writeFileSync(abs, setChangelogDate(text, nextVersion, dateStr), "utf8");
    return;
  }

  if (/^## \[Unreleased\]/m.test(text)) {
    text = text.replace(
      /^## \[Unreleased\]/m,
      `## [Unreleased]\n\n## [${nextVersion}] - ${dateStr}`
    );
  } else {
    const firstReleaseRe = /^## \[/m;
    const entry = `## [${nextVersion}] - ${dateStr}\n\n### Changed\n- ${summary}\n\n`;
    if (firstReleaseRe.test(text)) {
      text = text.replace(firstReleaseRe, `${entry}## [`);
    } else {
      text = `${text.trimEnd()}\n\n${entry}`;
    }
  }
  fs.writeFileSync(abs, text, "utf8");
}

function parseArgs(argv) {
  let target = null;
  let dryRun = false;
  let noGit = false;
  let allowBranch = false;
  let initial = false;
  let summary = "";
  let extractNotes = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--no-git") noGit = true;
    else if (arg === "--allow-branch") allowBranch = true;
    else if (arg === "--initial") initial = true;
    else if (arg === "--summary" && argv[i + 1]) summary = argv[++i];
    else if (arg === "--extract-notes" && argv[i + 1]) extractNotes = argv[++i];
    else if (arg === "-h" || arg === "--help") {
      console.log(
        'Usage: npm run release -- <patch|minor|major|X.Y.Z> [--initial] [--dry-run] [--no-git] [--allow-branch] [--summary "..."]\n' +
          "       node scripts/release.mjs --extract-notes <version>"
      );
      process.exit(0);
    } else if (!arg.startsWith("-") && !target) {
      target = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!extractNotes && !target) {
    throw new Error(
      "Missing version bump target. Usage: npm run release -- <patch|minor|major|X.Y.Z> [--dry-run]"
    );
  }
  return { target, dryRun, noGit, allowBranch, initial, summary, extractNotes };
}

function main() {
  const { target, dryRun, noGit, allowBranch, initial, summary, extractNotes } = parseArgs(
    process.argv.slice(2)
  );
  if (extractNotes) {
    const changelog = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8");
    const notes = extractChangelogSection(changelog, extractNotes);
    if (notes) process.stdout.write(`${notes}\n`);
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  const currentVersion = manifest.version;
  const nextVersion = computeNextVersion(currentVersion, target, { allowSame: initial });
  const tagName = `v${nextVersion}`;
  const dateStr = new Date().toISOString().slice(0, 10);
  const releaseSummary = summary.trim() || `Release ${tagName}.`;

  if (dryRun) {
    console.log(`[dry-run] Current version: ${currentVersion}`);
    console.log(`[dry-run] Next version:    ${nextVersion} (tag ${tagName}, date ${dateStr})`);
    console.log(`[dry-run] Summary:         ${releaseSummary}`);
    console.log(
      "[dry-run] Would update: manifest.json, package.json, package-lock.json, CHROMEWEBSTORE.md, CHANGELOG.md"
    );
    console.log(
      "[dry-run] Would run: npm run format && npm run check:release && npm test && ./scripts/package.sh --release"
    );
    if (!noGit) {
      console.log(
        `[dry-run] Would commit "chore(release): ${tagName}" and create tag "${tagName}"`
      );
    }
    return;
  }

  if (!noGit) {
    checkGitPreconditions(tagName, allowBranch);
  }

  const touchedFiles = [
    "manifest.json",
    "package.json",
    "package-lock.json",
    "CHROMEWEBSTORE.md",
    "CHANGELOG.md",
  ];
  const backups = new Map();
  for (const rel of touchedFiles) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) backups.set(abs, fs.readFileSync(abs));
  }

  console.log(`Releasing PageBench ${currentVersion} -> ${nextVersion} (${dateStr})`);
  try {
    updateJsonVersion("manifest.json", nextVersion);
    updateJsonVersion("package.json", nextVersion);
    updateJsonVersion("package-lock.json", nextVersion, (lock) => {
      if (lock.packages?.[""]) lock.packages[""].version = nextVersion;
    });
    updateChromeWebStore(nextVersion, dateStr, releaseSummary, initial);
    updateChangelog(nextVersion, dateStr, releaseSummary, initial);

    run("npm", ["run", "format"]);
    run("npm", ["run", "check:release"]);
    run("npm", ["test"]);
    run("./scripts/package.sh", ["--release"]);
  } catch (err) {
    for (const [abs, buf] of backups.entries()) {
      fs.writeFileSync(abs, buf);
    }
    console.error("Rolled back version bump files after verification failure.");
    throw err;
  }

  if (!noGit) {
    run("git", ["add", ...touchedFiles]);
    const hasStagedChanges = gitOut(["diff", "--cached", "--name-only"]).length > 0;
    if (hasStagedChanges) {
      run("git", ["commit", "-m", `chore(release): ${tagName}`]);
    }
    run("git", ["tag", "-a", tagName, "-m", `Release ${tagName}`]);
    console.log(`\nCreated${hasStagedChanges ? " commit and" : ""} tag ${tagName}.`);
    console.log("Review with `git show --stat`, then publish with:");
    console.log("  git push origin main --follow-tags");
  } else {
    console.log(`\nPrepared release ${tagName} (--no-git: no commit or tag created).`);
  }
  console.log(`Chrome Web Store ZIP ready at: dist/pagebench-${tagName}.zip`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (err) {
    console.error(`Release failed: ${err.message}`);
    process.exit(1);
  }
}
