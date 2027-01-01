#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const releaseMode = process.argv.includes("--release");
const errors = [];

function fail(msg) {
  errors.push(msg);
}

function readPngSize(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = "89504e470d0a1a0a";
  if (buf.length < 24 || buf.subarray(0, 8).toString("hex") !== sig) {
    return null;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function checkFileExists(relPath, label, baseDir = root) {
  if (typeof relPath !== "string" || !relPath) {
    fail(`${label}: missing path`);
    return null;
  }
  if (path.isAbsolute(relPath)) {
    fail(`${label}: must be a relative path (${relPath})`);
    return null;
  }
  const abs = path.resolve(baseDir, relPath);
  if (!fs.existsSync(abs)) {
    fail(`${label}: file not found (${relPath})`);
    return null;
  }
  return abs;
}

function checkIconMap(iconMap, label) {
  if (!iconMap || typeof iconMap !== "object") return;
  for (const [sizeKey, relPath] of Object.entries(iconMap)) {
    const abs = checkFileExists(relPath, `${label}[${sizeKey}]`);
    if (!abs) continue;
    const expected = Number.parseInt(sizeKey, 10);
    const dims = readPngSize(abs);
    if (!dims) {
      fail(`${label}[${sizeKey}]: not a valid PNG (${relPath})`);
    } else if (dims.width !== expected || dims.height !== expected) {
      fail(
        `${label}[${sizeKey}]: expected ${expected}x${expected}, got ${dims.width}x${dims.height} (${relPath})`
      );
    }
  }
}

function resolveManifestMsg(value, messages) {
  if (typeof value !== "string") return value;
  const match = /^__MSG_([A-Za-z0-9_@]+)__$/.exec(value.trim());
  if (!match) return value;
  return messages?.[match[1]]?.message ?? null;
}

// Used placeholders with the argument that each one shows, e.g. "count=$1"
function placeholderSignature(entry) {
  const defs = Object.entries(entry.placeholders || {}).map(([k, v]) => [
    k.toLowerCase(),
    v.content,
  ]);
  const byName = new Map(defs);
  const used = new Set();
  for (const m of String(entry.message).matchAll(/\$([A-Za-z0-9_@]+)\$/g)) {
    const name = m[1].toLowerCase();
    used.add(`${name}=${byName.get(name) ?? "undeclared"}`);
  }
  return [...used].sort().join(",");
}

// 1. Validate manifest.json & _locales
const manifestPath = path.join(root, "manifest.json");
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
} catch (err) {
  fail(`manifest.json: invalid JSON (${err.message})`);
}

let defaultMessages = null;
const localeNames = [];

if (manifest?.default_locale) {
  const localesDir = path.join(root, "_locales");
  if (!fs.existsSync(localesDir)) {
    fail("manifest.json declares default_locale, but _locales/ directory is missing");
  } else {
    const defaultPath = path.join(localesDir, manifest.default_locale, "messages.json");
    if (!fs.existsSync(defaultPath)) {
      fail(`_locales/${manifest.default_locale}/messages.json not found`);
    } else {
      try {
        defaultMessages = JSON.parse(fs.readFileSync(defaultPath, "utf8"));
      } catch (err) {
        fail(`_locales/${manifest.default_locale}/messages.json: invalid JSON (${err.message})`);
      }
    }

    const dirs = fs
      .readdirSync(localesDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const locale of dirs) {
      localeNames.push(locale);
      const msgPath = path.join(localesDir, locale, "messages.json");
      if (!fs.existsSync(msgPath)) {
        fail(`_locales/${locale}/messages.json is missing`);
        continue;
      }
      let msgs;
      try {
        msgs = JSON.parse(fs.readFileSync(msgPath, "utf8"));
      } catch (err) {
        fail(`_locales/${locale}/messages.json: invalid JSON (${err.message})`);
        continue;
      }

      for (const [k, v] of Object.entries(msgs)) {
        if (!v || typeof v.message !== "string" || v.message.trim().length === 0) {
          fail(`_locales/${locale}/messages.json: key "${k}" has missing or empty message`);
        }
      }

      if (defaultMessages) {
        for (const k of Object.keys(defaultMessages)) {
          if (!(k in msgs)) {
            fail(`_locales/${locale}/messages.json: missing key "${k}"`);
          }
        }
        for (const [k, v] of Object.entries(msgs)) {
          const base = defaultMessages[k];
          if (base && placeholderSignature(base) !== placeholderSignature(v)) {
            fail(`_locales/${locale}/messages.json: placeholders of "${k}" differ from default`);
          }
          if (!(k in defaultMessages)) {
            fail(`_locales/${locale}/messages.json: extra key "${k}" not in default_locale`);
          }
        }
      }

      const locName = resolveManifestMsg(manifest.name, msgs);
      if (typeof locName === "string" && locName.length > 75) {
        fail(`_locales/${locale}: extName exceeds 75 chars (${locName.length})`);
      }
      const locDesc = resolveManifestMsg(manifest.description, msgs);
      if (typeof locDesc === "string" && locDesc.length > 132) {
        fail(`_locales/${locale}: extDescription exceeds 132 chars (${locDesc.length})`);
      }
    }
  }
}

const resolvedName = manifest ? resolveManifestMsg(manifest.name, defaultMessages) : null;
const resolvedDescription = manifest
  ? resolveManifestMsg(manifest.description, defaultMessages)
  : null;

if (manifest) {
  if (manifest.manifest_version !== 3) {
    fail(`manifest.json: expected manifest_version 3, got ${manifest.manifest_version}`);
  }
  if (!resolvedName || typeof resolvedName !== "string") {
    fail("manifest.json: missing or unresolved name");
  } else if (resolvedName.length > 75) {
    fail(`manifest.json: name exceeds 75 chars (${resolvedName.length})`);
  }
  if (!manifest.version || !/^\d+\.\d+\.\d+(\.\d+)?$/.test(manifest.version)) {
    fail(`manifest.json: invalid version (${manifest.version})`);
  }
  if (!resolvedDescription || typeof resolvedDescription !== "string") {
    fail("manifest.json: missing or unresolved description");
  } else if (resolvedDescription.length > 132) {
    fail(`manifest.json: description exceeds 132 chars (${resolvedDescription.length})`);
  }

  checkIconMap(manifest.icons, "manifest.icons");
  checkIconMap(manifest.action?.default_icon, "manifest.action.default_icon");
  if (manifest.action?.default_popup) {
    checkFileExists(manifest.action.default_popup, "manifest.action.default_popup");
  }
  if (manifest.background?.service_worker) {
    checkFileExists(manifest.background.service_worker, "manifest.background.service_worker");
  }
}

// 2. Validate extension pages: MV3 CSP, local asset references, and data-i18n keys
const usedMessageKeys = new Set(["extName", "extDescription"]);

function decodeHtmlText(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

for (const page of ["popup/popup.html", "preview/preview.html"]) {
  const pagePath = path.join(root, page);
  if (!fs.existsSync(pagePath)) {
    fail(`${page}: file not found`);
    continue;
  }
  const html = fs.readFileSync(pagePath, "utf8");
  const pageDir = path.dirname(pagePath);

  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] || "";
    const body = (m[2] || "").trim();
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (body) {
      fail(`${page}: inline <script> content is forbidden by MV3 CSP`);
    }
    if (srcMatch) {
      const src = srcMatch[1];
      if (/^https?:\/\//i.test(src)) {
        fail(`${page}: remote script URL forbidden by MV3 (${src})`);
      } else {
        checkFileExists(src, `${page} <script src>`, pageDir);
      }
    }
  }

  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1] || "";
    if (!/\brel\s*=\s*["'][^"']*stylesheet/i.test(attrs)) continue;
    const hrefMatch = /\bhref\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (hrefMatch) {
      const href = hrefMatch[1];
      if (/^https?:\/\//i.test(href)) {
        fail(`${page}: remote stylesheet URL forbidden (${href})`);
      } else {
        checkFileExists(href, `${page} <link href>`, pageDir);
      }
    }
  }

  if (/\s+on[a-z]+\s*=\s*["']/i.test(html)) {
    fail(`${page}: inline event handler attribute (on*=) is forbidden by MV3 CSP`);
  }

  if (defaultMessages) {
    for (const [tag] of html.matchAll(/<[a-z][^>]*\bdata-i18n[^>]*>/gi)) {
      for (const m of tag.matchAll(/\bdata-i18n(?:-([a-z-]+))?\s*=\s*"([^"]+)"/g)) {
        const [, attr, key] = m;
        usedMessageKeys.add(key);
        const message = defaultMessages[key]?.message;
        if (message === undefined) {
          fail(`${page}: data-i18n key "${key}" not found in default locale`);
          continue;
        }
        if (!attr) continue;
        const value = new RegExp(`\\s${attr}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1];
        if (value === undefined || decodeHtmlText(value) !== decodeHtmlText(message)) {
          fail(`${page}: ${attr} text differs from message "${key}"`);
        }
      }
    }
    for (const m of html.matchAll(/<[a-z][^>]*\bdata-i18n="([^"]+)"[^>]*>([^<]*)</gi)) {
      const message = defaultMessages[m[1]]?.message;
      if (message !== undefined && decodeHtmlText(m[2]) !== decodeHtmlText(message)) {
        fail(`${page}: text differs from message "${m[1]}"`);
      }
    }
  }
}

// 3. Collect JS files to syntax-check & scan for forbidden runtime patterns
function listJsFiles(dirRel) {
  const absDir = path.join(root, dirRel);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...listJsFiles(rel));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      results.push(rel);
    }
  }
  return results.sort();
}

// The English text in the code must be the message of the default locale. A value in the text, such as
// ${count}, matches any placeholder.
const FALLBACK_RE =
  /\bt\(\s*"(\w+)",\s*(?:undefined|\[[^\]]*\]),\s*("(?:[^"\\]|\\.)*"|'[^']*'|`[^`]*`)\s*,?\s*\)/g;

const COUNT_FALLBACK_RE =
  /\btCount\(\s*"(\w+)",[^"'`]*?,\s*("[^"]*"|`[^`]*`),\s*("[^"]*"|`[^`]*`)/g;

function checkFallbacks(file, src) {
  const mask = (text) => text.replace(/\$\{[^}]*\}|\$\w+\$/g, "\u0000");
  const texts = [...src.matchAll(FALLBACK_RE)].map(([, key, literal]) => [key, literal]);
  for (const [, key, one, many] of src.matchAll(COUNT_FALLBACK_RE)) {
    texts.push([`${key}One`, one.replace(/\b1\b/, "$COUNT$$")], [`${key}Many`, many]);
  }
  for (const [key, literal] of texts) {
    const message = defaultMessages[key]?.message;
    if (message === undefined) continue;
    const text = literal.slice(1, -1).replace(/\\(["'`\\])/g, "$1");
    if (mask(text) !== mask(message)) {
      fail(`${file}: text of "${key}" differs from the default locale: ${literal}`);
    }
  }
}
const jsFiles = [
  "service-worker.js",
  ...listJsFiles("popup"),
  ...listJsFiles("preview"),
  ...listJsFiles("content"),
];

for (const file of jsFiles) {
  const abs = path.join(root, file);
  if (!fs.existsSync(abs)) {
    fail(`JS file missing: ${file}`);
    continue;
  }
  try {
    execFileSync(process.execPath, ["--check", abs], { stdio: "pipe" });
  } catch (err) {
    const stderr = err.stderr?.toString().trim() || err.message;
    fail(`Syntax error in ${file}:\n${stderr}`);
  }

  const src = fs.readFileSync(abs, "utf8");
  if (/\beval\s*\(/.test(src)) {
    fail(`${file}: eval() is forbidden by MV3 CSP`);
  }
  if (/\bnew\s+Function\s*\(/.test(src)) {
    fail(`${file}: new Function() is forbidden by MV3 CSP`);
  }
  if (defaultMessages) {
    for (const m of src.matchAll(/\bt\(\s*"([A-Za-z0-9_]+)"/g)) {
      if (!(m[1] in defaultMessages)) {
        fail(`${file}: message key "${m[1]}" not found in default locale`);
      }
    }
    checkFallbacks(file, src);
    // tCount() adds "One" or "Many" to its key
    for (const [, key] of src.matchAll(/\btCount\(\s*"([A-Za-z0-9_]+)"/g)) {
      for (const name of [`${key}One`, `${key}Many`]) {
        usedMessageKeys.add(name);
        if (!(name in defaultMessages)) {
          fail(`${file}: message key "${name}" not found in default locale`);
        }
      }
    }
    // Keys can also be passed through tables and variables, so any string literal counts
    for (const m of src.matchAll(/["']([A-Za-z][A-Za-z0-9_]+)["']/g)) usedMessageKeys.add(m[1]);
  }
  if (/\bchrome\.storage\.sync\b/.test(src)) {
    fail(`${file}: undisclosed chrome.storage.sync usage detected`);
  }
}

for (const key of Object.keys(defaultMessages || {})) {
  if (!usedMessageKeys.has(key)) fail(`_locales: message "${key}" is not used`);
}

// 4. Cross-reference ES imports and content script paths
const moduleFiles = ["service-worker.js", "popup/popup.js"].concat(
  fs
    .readdirSync(path.join(root, "popup/tools"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => `popup/tools/${name}`)
);
for (const rel of moduleFiles) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) continue;
  const src = fs.readFileSync(abs, "utf8");
  for (const m of src.matchAll(/^\s*import\s+[\s\S]*?\s+from\s+["'](\.[^"']+)["']/gm)) {
    checkFileExists(m[1], `${rel} import`, path.dirname(abs));
  }
  for (const m of src.matchAll(/["'](content\/[^"']+\.js)["']/g)) {
    checkFileExists(m[1], `${rel} content script`);
  }
}

// 5. Manifest <-> CHROMEWEBSTORE.md consistency
const cwsPath = path.join(root, "CHROMEWEBSTORE.md");
if (manifest && fs.existsSync(cwsPath)) {
  const cwsText = fs.readFileSync(cwsPath, "utf8");
  if (resolvedName && !cwsText.includes(resolvedName)) {
    fail("CHROMEWEBSTORE.md: missing manifest.json name");
  }
  if (resolvedDescription && !cwsText.includes(resolvedDescription)) {
    fail("CHROMEWEBSTORE.md: Short Description does not match manifest.json description");
  }

  const allPerms = [
    ...(manifest.permissions || []),
    ...(manifest.optional_permissions || []),
    ...(manifest.host_permissions || []),
  ];
  for (const perm of allPerms) {
    if (!cwsText.includes(`\`${perm}\``)) {
      fail(`CHROMEWEBSTORE.md: missing justification entry for permission \`${perm}\``);
    }
  }
}

// 6. Release-mode checks (--release)
if (releaseMode && manifest) {
  const placeholderPattern =
    /\[(YOUR_[A-Z_]+|PRIVACY_POLICY_URL|GITHUB_[A-Z_]+|Your Name or Organization)\]/;
  for (const rel of ["CHROMEWEBSTORE.md", "PRIVACY.md", "LICENSE"]) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) {
      fail(`--release: missing required file ${rel}`);
      continue;
    }
    const text = fs.readFileSync(abs, "utf8");
    const match = placeholderPattern.exec(text);
    if (match) {
      fail(`--release: unfilled placeholder ${match[0]} found in ${rel}`);
    }
  }

  if (fs.existsSync(cwsPath)) {
    const cwsText = fs.readFileSync(cwsPath, "utf8");
    if (!cwsText.includes(`| ${manifest.version} |`)) {
      fail(`--release: version ${manifest.version} missing from CHROMEWEBSTORE.md Version History`);
    }
  }

  const changelogPath = path.join(root, "CHANGELOG.md");
  if (!fs.existsSync(changelogPath)) {
    fail("--release: missing CHANGELOG.md");
  } else {
    const clText = fs.readFileSync(changelogPath, "utf8");
    if (!clText.includes(`[${manifest.version}]`)) {
      fail(`--release: version [${manifest.version}] missing from CHANGELOG.md`);
    }
  }
}

if (errors.length > 0) {
  console.error(`Check failed (${errors.length} issue${errors.length === 1 ? "" : "s"}):\n`);
  for (const err of errors) {
    console.error(`- ${err}`);
  }
  process.exit(1);
}

const localeSummary = localeNames.length > 0 ? `, locales [${localeNames.join(", ")}]` : "";
console.log(
  `OK: manifest.json (v${manifest.version}, description ${resolvedDescription.length}/132 chars${localeSummary}), HTML/CSP, docs sync, and ${jsFiles.length} JS files passed${releaseMode ? " (--release)" : ""}.`
);
