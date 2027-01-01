// Files for search engines and AI crawlers, for the SEO & Social tool. The check runs only after a
// click, because it requests addresses that the page has not loaded. No DOM output and no texts.
import { isAllowedImageFetchTarget } from "./shared.js";

const TIMEOUT_MS = 8000;
const MAX_FILE_BYTES = 1_000_000;
const MAX_SITEMAP_BYTES = 10_000_000;
export const MAX_SITEMAPS = 10;
const PARALLEL_SITEMAPS = 4;
const MAX_MISSING_TEXTS = 8;

// Names in robots.txt. Helpers that load a page for a user, such as ChatGPT-User, are not here,
// because some of them do not follow robots.txt. Amzn-SearchBot is not here, because it follows the
// rules for other search bots if it is not named. Compare the list with these pages before a release:
// https://developers.openai.com/api/docs/bots
// https://support.claude.com/en/articles/8896518 (Anthropic)
// https://docs.perplexity.ai/docs/resources/perplexity-crawlers
// https://developers.google.com/crawling/docs/google-extended
// https://support.apple.com/en-us/119829
// https://developers.facebook.com/documentation/sharing/webmasters/web-crawlers (Meta)
// https://developer.amazon.com/docs/amazonbot/amazonbot
// https://docs.mistral.ai/robots
// https://commoncrawl.org/ccbot
export const SEARCH_CRAWLERS = ["Googlebot", "Bingbot"];
// use: search, training, trainingAnswers, trainingIndex, or archive
// signal: "used" if the vendor follows TRAINING_SIGNAL, or "planned" if the vendor announced it
export const AI_CRAWLERS = [
  { name: "OAI-SearchBot", use: "search" },
  { name: "Claude-SearchBot", use: "search" },
  { name: "PerplexityBot", use: "search" },
  { name: "meta-webindexer", use: "search" },
  { name: "MistralAI-Index", use: "search" },
  { name: "GPTBot", use: "training" },
  { name: "ClaudeBot", use: "training", signal: "used" },
  { name: "Google-Extended", use: "trainingAnswers", signal: "planned" },
  { name: "Applebot-Extended", use: "training" },
  { name: "meta-externalagent", use: "trainingIndex" },
  { name: "Amazonbot", use: "training" },
  { name: "MistralAI-Training", use: "training" },
  { name: "CCBot", use: "archive" },
];

// Shared signal against AI training. It looks like a crawler in robots.txt, but it does not change
// what a crawler may load (https://datatracker.ietf.org/doc/draft-kelley-aipref-training-preference-signal/).
export const TRAINING_SIGNAL = "__usage_ai-training";

// --- Requests ---

async function readBytes(stream, maxBytes) {
  const chunks = [];
  let size = 0;
  const reader = stream.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    chunks.push(part.value);
    size += part.value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return { blob: new Blob(chunks), isCut: true };
    }
  }
  return { blob: new Blob(chunks), isCut: false };
}

async function readText(res, maxBytes) {
  if (!res.body) return { text: "", isCut: false };
  let content = await readBytes(res.body, maxBytes);
  const start = new Uint8Array(await content.blob.slice(0, 2).arrayBuffer());
  // A file such as sitemap.xml.gz, which the browser does not unpack
  if (start[0] === 0x1f && start[1] === 0x8b) {
    const unpacked = content.blob.stream().pipeThrough(new DecompressionStream("gzip"));
    content = await readBytes(unpacked, maxBytes);
  }
  return { text: new TextDecoder().decode(await content.blob.arrayBuffer()), isCut: content.isCut };
}

// Loads a file without cookies. A status of 0 means that there is no answer.
export async function fetchSiteFile(url, { pageUrl, signal, accept, maxBytes = MAX_FILE_BYTES }) {
  const none = { url, finalUrl: url, status: 0, type: "", text: "", isCut: false };
  if (!isAllowedImageFetchTarget(url, pageUrl)) return none;
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, {
      // The answer can be Markdown instead of the page, so it must not get into the browser cache
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      ...(accept ? { headers: { Accept: accept } } : {}),
    });
    const finalUrl = res.url || url;
    if (!isAllowedImageFetchTarget(finalUrl, pageUrl)) return none;
    return {
      url,
      finalUrl,
      status: res.status,
      type: (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(),
      ...(await readText(res, maxBytes)),
    };
  } catch {
    return none;
  }
}

const isHtmlText = (text) =>
  /^\s*(?:<\?xml[^>]{0,200}>\s*)?(?:<!--(?:(?!-->)[\s\S]){0,2000}-->\s*)*<(?:!doctype\s+html|html|head|body)\b/i.test(
    text
  );

// Some bot protections answer a request without cookies with their own page and status 200:
// the Fastly client challenge and Anubis. This says nothing about the site.
export const isBotWall = (text) => isHtmlText(text) && /\/_fs-ch-|\/\.within\.website\//.test(text);

const isOtherOrigin = ({ url, finalUrl }) => new URL(url).origin !== new URL(finalUrl).origin;

// found, missing, html (a page instead of the file), error (of the server), wall (bot protection),
// unclear, or network
export function getFileState(file) {
  const { status, text } = file;
  if (!status) return "network";
  if (status === 404 || status === 410) return "missing";
  if (status >= 500) return "error";
  if (status < 200 || status >= 300) return "unclear";
  if (!isHtmlText(text)) return "found";
  if (isBotWall(text)) return "wall";
  // A page on another host is often a login
  return isOtherOrigin(file) ? "unclear" : "html";
}

// --- robots.txt (RFC 9309) ---

// Records that some crawlers know, but that have no effect on the access
const OTHER_RECORDS = new Set([
  "crawl-delay",
  "host",
  "clean-param",
  "request-rate",
  "visit-time",
  "license",
]);

// "GPTBot/1.0" belongs to GPTBot
const getCrawlerToken = (value) =>
  (/^\*(?:\s|$)/.test(value) ? "*" : (/^[a-z_-]+/i.exec(value)?.[0] ?? value)).toLowerCase();

// Types of problems: syntax, noAgent, path, sitemap, noindex, and unknown (only a hint)
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  const problems = [];
  let group = null;
  text.split(/\r\n?|\n/).forEach((raw, index) => {
    const line = raw.split("#")[0].trim();
    if (!line) return;
    const report = (type) => problems.push({ type, line: index + 1, text: line.slice(0, 120) });
    const colon = line.indexOf(":");
    if (colon < 1) {
      report("syntax");
      return;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    switch (name) {
      case "user-agent":
        if (!value) {
          report("syntax");
          return;
        }
        // Other records between two names do not end a group
        if (!group || group.rules) {
          group = { agents: [], rules: null, preferences: [] };
          groups.push(group);
        }
        group.agents.push({ token: getCrawlerToken(value), label: value });
        return;
      case "allow":
      case "disallow":
        if (!group) {
          report("noAgent");
          return;
        }
        group.rules ??= [];
        if (!value) return;
        if (!/^[/*]/.test(value)) report("path");
        else group.rules.push({ isAllowed: name === "allow", path: value });
        return;
      case "content-signal":
      case "content-usage": {
        if (!group) {
          report("noAgent");
          return;
        }
        const [, path = "", preference] = /^(?:(\/\S*)\s+)?(.*)$/.exec(value);
        if (!preference || preference.startsWith("/")) report("syntax");
        else group.preferences.push({ name, path, text: preference });
        return;
      }
      case "sitemap":
        if (/^https?:\/\//i.test(value) && URL.canParse(value)) sitemaps.push(new URL(value).href);
        else report("sitemap");
        return;
      case "noindex":
        report("noindex");
        return;
      default:
        if (!OTHER_RECORDS.has(name)) report("unknown");
    }
  });
  return { groups, sitemaps: [...new Set(sitemaps)], problems };
}

// Same form for "ü" and "%c3%bc", and for "~" and "%7E"
function normalizePath(path) {
  return path
    .replace(/[^ -~]+/g, (chars) => encodeURIComponent(chars.toWellFormed()))
    .replace(/%([\da-f]{2})/gi, (code, hex) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16));
      return /[\w.~-]/.test(char) ? char : code.toUpperCase();
    });
}

export function getPagePath(pageUrl) {
  const { pathname, search } = new URL(pageUrl);
  return normalizePath(pathname + search);
}

// "*" stands for any characters, and "$" for the end of the address
function matchesPath(pattern, path) {
  const isExact = pattern.endsWith("$");
  const parts = (isExact ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts.shift();
  if (!path.startsWith(first)) return false;
  if (parts.length === 0) return !isExact || path.length === first.length;
  const last = isExact ? parts.pop() : "";
  let pos = first.length;
  for (const part of parts) {
    const index = path.indexOf(part, pos);
    if (index < 0) return false;
    pos = index + part.length;
  }
  return path.length - last.length >= pos && path.endsWith(last);
}

const findGroups = (robots, token) =>
  robots.groups.filter(({ agents }) => agents.some((agent) => agent.token === token.toLowerCase()));

// The rule with the longest path counts, and "allow" wins over an equal "disallow"
function findRule(groups, path) {
  let best = null;
  for (const rule of groups.flatMap(({ rules }) => rules ?? [])) {
    const pattern = normalizePath(rule.path);
    if (!matchesPath(pattern, path)) continue;
    const { length } = pattern;
    if (!best || length > best.length || (length === best.length && rule.isAllowed)) {
      best = { ...rule, length };
    }
  }
  return {
    isAllowed: best?.isAllowed ?? true,
    rule: best ? `${best.isAllowed ? "Allow" : "Disallow"}: ${best.path}` : "",
  };
}

export function checkAccess(robots, crawler, path) {
  const named = findGroups(robots, crawler);
  const isNamed = named.length > 0;
  return { ...findRule(isNamed ? named : findGroups(robots, "*"), path), isNamed };
}

// Rule of the shared signal for the page, or null without the signal. "*" does not count for it.
export function checkTrainingSignal(robots, path) {
  const groups = findGroups(robots, TRAINING_SIGNAL);
  return groups.length > 0 ? findRule(groups, path) : null;
}

// Access of the AI crawlers. refusal: "used" or "planned" if the crawler may load the page, but the
// shared signal refuses the training. A group that names the crawler has priority over the signal.
export function checkAiCrawlers(robots, path) {
  const signal = checkTrainingSignal(robots, path);
  return AI_CRAWLERS.map(({ signal: support, ...crawler }) => {
    const access = checkAccess(robots, crawler.name, path);
    const isRefused = signal?.isAllowed === false && access.isAllowed && !access.isNamed;
    return { ...crawler, ...access, refusal: (isRefused && support) || "" };
  });
}

// Content-Signal (Cloudflare) and Content-Usage (draft of the IETF) lines for the page
export function getPreferences(robots, path) {
  const result = [];
  for (const { agents, preferences } of robots.groups) {
    for (const name of ["content-signal", "content-usage"]) {
      const matches = preferences.filter(
        (item) => item.name === name && matchesPath(normalizePath(item.path), path)
      );
      const longest = Math.max(...matches.map((item) => item.path.length));
      for (const item of matches.filter((match) => match.path.length === longest)) {
        result.push({
          name: name === "content-signal" ? "Content-Signal" : "Content-Usage",
          crawlers: agents.map(({ label }) => label),
          text: item.text,
        });
      }
    }
  }
  return result;
}

// --- tdmrep.json (TDM Reservation Protocol) ---

// reservation: 1 (reserved), 0 (not reserved), or null without a rule for the page
export function parseTdmrep(text, path) {
  let rules;
  try {
    rules = JSON.parse(text);
  } catch {
    return { isValid: false, reservation: null, policy: "" };
  }
  const isRule = (rule) =>
    typeof rule?.location === "string" && [0, 1].includes(rule["tdm-reservation"]);
  const isValid = Array.isArray(rules) && rules.every(isRule);
  // The first rule that fits counts, not the longest one
  const match = Array.isArray(rules)
    ? rules.find((rule) => isRule(rule) && matchesPath(normalizePath(rule.location), path))
    : null;
  const policy = match?.["tdm-policy"];
  return {
    isValid,
    reservation: match?.["tdm-reservation"] ?? null,
    policy: typeof policy === "string" ? policy : "",
  };
}

// --- llms.txt and Markdown ---

// The title is the only part that the proposal requires
export function parseLlms(text) {
  const [first = "", second = ""] = text.split(/\r\n?|\n/).filter((line) => line.trim());
  const title = /^#\s+(\S.*)$/.exec(first)?.[1] ?? (/^=+\s*$/.test(second) ? first : "");
  const links = text.match(/\[[^[\]\n]{1,300}\]\([^()\s]{1,2000}\)/g) ?? [];
  return { title: title.trim(), linkCount: links.length };
}

// Addresses at which sites offer the Markdown version of a page
export function getMarkdownUrls(pageUrl) {
  const { origin, pathname } = new URL(pageUrl);
  if (/\.(?:md|txt)$/i.test(pathname)) return [];
  let paths = [`${pathname}.md`];
  if (pathname.endsWith("/")) {
    paths = [`${pathname}index.html.md`, `${pathname}index.md`];
    if (pathname !== "/") paths.push(`${pathname.slice(0, -1)}.md`);
  } else if (/\.(?:html?|php|aspx?|jsp)$/i.test(pathname)) {
    paths.push(pathname.replace(/\.\w+$/, ".md"));
  }
  return paths.map((path) => origin + path);
}

// Entries of a Link header with their relation and type
export function parseLinkHeader(value, baseUrl) {
  const links = [];
  for (const entry of String(value || "").split(/,(?=\s*<)/)) {
    const [, href, rest] = /^\s*<([^>]*)>(.*)$/.exec(entry) ?? [];
    if (!href || !URL.canParse(href, baseUrl)) continue;
    const read = (name) =>
      new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^\\s;,"]+))`, "i")
        .exec(rest)
        ?.slice(1)
        .find(Boolean) ?? "";
    links.push({ url: new URL(href, baseUrl).href, rel: read("rel"), type: read("type") });
  }
  return links;
}

// Links of the page (from <link> and the Link header) to files that the check can use
export function findFileLinks(links) {
  const hasRel = ({ rel }, name) => rel.toLowerCase().split(/\s+/).includes(name);
  const urls = (test) => [...new Set(links.filter(test).map(({ url }) => url))];
  return {
    markdown: urls((link) => hasRel(link, "alternate") && /^text\/markdown\b/i.test(link.type)),
    llms: urls(
      (link) => hasRel(link, "describedby") && /\/llms\.txt$/.test(new URL(link.url).pathname)
    ),
    sitemaps: urls((link) => hasRel(link, "sitemap")),
  };
}

const MARKDOWN_TYPES = new Set(["text/markdown", "text/x-markdown", "text/plain", ""]);

// state: link, address, accept, brokenLink, missing, or unclear
async function findMarkdown({ pageUrl, links, load }) {
  const isMarkdown = (file) =>
    getFileState(file) === "found" && MARKDOWN_TYPES.has(file.type) && file.text.trim() !== "";
  const [linked] = links;
  if (linked) {
    const file = await load(linked);
    const state = getFileState(file);
    if (isMarkdown(file)) return { state: "link", file };
    return { state: ["missing", "html"].includes(state) ? "brokenLink" : "unclear", file };
  }
  for (const url of getMarkdownUrls(pageUrl)) {
    const file = await load(url);
    if (isMarkdown(file)) return { state: "address", file };
  }
  const file = await load(pageUrl.split("#")[0], { accept: "text/markdown" });
  if (isMarkdown(file) && file.type.includes("markdown")) return { state: "accept", file };
  // Without Markdown, the server sends the page itself
  const isPage = ["found", "html", "missing"].includes(getFileState(file));
  return { state: isPage ? "missing" : "unclear", file };
}

// A file in a folder covers the pages below it, such as /docs/llms.txt
async function findLlms({ pageUrl, links, load, getState }) {
  const { origin, pathname } = new URL(pageUrl);
  const file = await load(links[0] ?? `${origin}/llms.txt`);
  const [, folder] = /^(\/[^/]+\/)/.exec(pathname) ?? [];
  if (links.length > 0 || !folder || !["missing", "html"].includes(getState(file))) return file;
  const inFolder = await load(`${origin}${folder}llms.txt`);
  return getState(inFolder) === "found" ? inFolder : file;
}

// --- Sitemaps ---

// kind: urlset, sitemapindex, text, feed (valid, but not read here), or "" for an invalid file
export function parseSitemap({ text, type, isCut }) {
  const lines = type === "text/plain" ? text.split(/\s+/).filter(Boolean) : [];
  if (lines.length > 0 && lines.every((line) => /^https?:\/\//i.test(line))) {
    return { kind: "text", urls: lines };
  }
  let source = text.trimStart();
  if (isCut) {
    // Close the root element after the last complete entry
    const [entryEnd, rootEnd] = source.includes("</sitemap>")
      ? ["</sitemap>", "</sitemapindex>"]
      : ["</url>", "</urlset>"];
    source = source.slice(0, source.lastIndexOf(entryEnd) + entryEnd.length) + rootEnd;
  }
  const doc = new DOMParser().parseFromString(source, "application/xml");
  const root = doc.querySelector("parsererror") ? "" : doc.documentElement.localName;
  if (root === "rss" || root === "feed" || root === "RDF") return { kind: "feed", urls: [] };
  if (root !== "urlset" && root !== "sitemapindex") return { kind: "", urls: [] };
  const entry = root === "urlset" ? "url" : "sitemap";
  // <image:loc> has the same local name, but its parent is <image:image>
  const urls = Array.from(doc.getElementsByTagNameNS("*", "loc"))
    .filter((el) => el.parentNode.localName === entry)
    .map((el) => el.textContent.trim());
  return { kind: root, urls };
}

// Looks for the page in the sitemaps and in the files that they list.
// load(url) gives a file, and parse(file) its entries.
export async function searchSitemaps({ urls, pageUrls, load, parse = parseSitemap }) {
  const wanted = new Set(pageUrls.map((url) => new URL(url).href.split("#")[0]));
  const { origin } = new URL(pageUrls[0]);
  const seen = new Set(urls);
  const queue = Array.from(seen, (url) => ({ url, isStart: true }));
  const files = [];
  let foundIn = "";
  let isComplete = true;
  let isOwnHost = false;
  let otherOrigin = "";

  const visit = async ({ url, isStart }) => {
    const file = await load(url);
    const state = getFileState(file);
    const entry = { url, isStart, state, status: file.status, kind: "", count: 0 };
    files.push(entry);
    if (state !== "found") {
      isComplete = false;
      return;
    }
    const { kind, urls: found } = parse(file);
    entry.kind = kind;
    entry.count = found.length;
    if (!kind) entry.state = "invalid";
    if (!kind || kind === "feed" || file.isCut) isComplete = false;
    for (const address of found) {
      if (!URL.canParse(address)) continue;
      const target = new URL(address);
      if (kind === "sitemapindex") {
        if (!seen.has(target.href)) queue.push({ url: target.href, isStart: false });
        seen.add(target.href);
        continue;
      }
      if (target.origin === origin) isOwnHost = true;
      else otherOrigin ||= target.origin;
      if (wanted.has(target.href.split("#")[0])) foundIn ||= url;
    }
  };

  while (queue.length > 0 && files.length < MAX_SITEMAPS) {
    // Check all files that the site names itself, and the others only until the page is found
    if (foundIn && !queue.some(({ isStart }) => isStart)) break;
    const free = MAX_SITEMAPS - files.length;
    await Promise.all(queue.splice(0, Math.min(PARALLEL_SITEMAPS, free)).map(visit));
  }
  if (queue.length > 0 && !foundIn) isComplete = false;
  return {
    files,
    foundIn,
    isComplete,
    openCount: foundIn ? 0 : queue.length,
    otherOrigin: isOwnHost ? "" : otherOrigin,
  };
}

// --- Address that does not exist ---

// ok, soft (a page with status 200), redirect (to a page with status 200), or unclear
export function rateMissingPage(file) {
  const { status, url, finalUrl, text } = file;
  if (isBotWall(text)) return "unclear";
  if (status === 404 || status === 410) return "ok";
  if (status < 200 || status >= 300 || isOtherOrigin(file)) return "unclear";
  return finalUrl === url ? "soft" : "redirect";
}

// --- Text without JavaScript ---

// Executed inside the page. Gives the visible texts of the live page.
export function collectLiveTexts(maxLength) {
  const skipped = "script, style, noscript, template, textarea, [data-pagebench]";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts = [];
  let length = 0;
  while (walker.nextNode() && length < maxLength) {
    const { data, parentElement } = walker.currentNode;
    const text = data.trim();
    if (!text || !parentElement || parentElement.closest(skipped)) continue;
    if (!parentElement.checkVisibility({ visibilityProperty: true })) continue;
    texts.push(text);
    length += text.length;
  }
  return texts;
}

// Texts of the HTML source, as a crawler without JavaScript sees them
export function readSourceTexts(source) {
  const doc = new DOMParser().parseFromString(source, "text/html");
  for (const el of doc.querySelectorAll("script, style, template, textarea")) el.remove();
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    if (walker.currentNode.data.trim()) texts.push(walker.currentNode.data);
  }
  return texts;
}

// Single letters do not count, because animations often split a word into its letters
const WORDS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{M}\p{N}]{2,}/gu;
const getWords = (text) => text.toLowerCase().match(WORDS) ?? [];

// Share of the words in the live page whose text is also in the source
export function compareTexts(sourceTexts, liveTexts) {
  const phrases = new Set();
  const known = new Set();
  for (const text of sourceTexts) {
    const words = getWords(text);
    phrases.add(words.join(" "));
    for (const word of words) known.add(word);
  }
  let total = 0;
  let covered = 0;
  const missing = new Set();
  for (const text of liveTexts) {
    const words = getWords(text);
    if (words.length === 0) continue;
    total += words.length;
    const hits = words.filter((word) => known.has(word)).length;
    // JavaScript can change a part of a text, such as a number
    if (phrases.has(words.join(" ")) || hits / words.length >= 0.9) covered += words.length;
    else if (words.length > 2 && missing.size < MAX_MISSING_TEXTS) missing.add(text);
  }
  return { total, share: total > 0 ? covered / total : 1, missing: [...missing] };
}

// --- All files of a site ---

// page: { url, canonical, links, isForm }. links: result of findFileLinks().
// isForm: the page is the result of a sent form, so its address alone gives another page.
export async function checkSiteFiles(page, { signal, load = fetchSiteFile } = {}) {
  const { origin } = new URL(page.url);
  const path = getPagePath(page.url);
  const loadFile = (url, options) => load(url, { pageUrl: page.url, signal, ...options });
  const code = crypto.randomUUID().slice(0, 13);

  const [robotsFile, missingPage, tdmFile] = await Promise.all([
    loadFile(`${origin}/robots.txt`),
    loadFile(`${origin}/pagebench-404-test-${code}`),
    loadFile(`${origin}/.well-known/tdmrep.json`),
  ]);
  const isNoPage = ["soft", "redirect"].includes(rateMissingPage(missingPage));
  // Some servers send the same text for each address
  const getState = (file) => {
    const state = getFileState(file);
    const isCopy = isNoPage && file.text !== "" && file.text === missingPage.text;
    return state === "found" && isCopy ? "missing" : state;
  };

  const robotsState = getState(robotsFile);
  const robots = robotsState === "found" ? parseRobots(robotsFile.text) : null;
  const named = [...new Set([...(robots?.sitemaps ?? []), ...page.links.sitemaps])];
  const pageUrls = [page.url, page.canonical].filter((url) => url && URL.canParse(url));

  const [sitemap, markdown, llmsFile] = await Promise.all([
    searchSitemaps({
      urls: named.length > 0 ? named : [`${origin}/sitemap.xml`],
      pageUrls,
      load: (url) => loadFile(url, { maxBytes: MAX_SITEMAP_BYTES }),
    }),
    page.isForm
      ? { state: "form" }
      : findMarkdown({
          pageUrl: page.url,
          links: page.links.markdown,
          load: async (url, options) => {
            const file = await loadFile(url, options);
            return getState(file) === "missing" ? { ...file, status: 404 } : file;
          },
        }),
    findLlms({ pageUrl: page.url, links: page.links.llms, load: loadFile, getState }),
  ]);
  const llmsState = getState(llmsFile);
  const llmsFull =
    llmsState === "found" ? await loadFile(new URL("llms-full.txt", llmsFile.finalUrl).href) : null;

  const tdmState = getState(tdmFile);
  return {
    robots: { file: robotsFile, state: robotsState, parsed: robots },
    access: robots && {
      search: SEARCH_CRAWLERS.map((name) => ({ name, ...checkAccess(robots, name, path) })),
      ai: checkAiCrawlers(robots, path),
    },
    preferences: robots ? getPreferences(robots, path) : [],
    trainingSignal: robots && checkTrainingSignal(robots, path),
    tdm: tdmState === "found" ? parseTdmrep(tdmFile.text, path) : null,
    sitemap: { ...sitemap, isNamed: named.length > 0 },
    llms: {
      file: llmsFile,
      state: llmsState,
      isLinked: page.links.llms.length > 0,
      hasFull: llmsFull !== null && getState(llmsFull) === "found",
      ...(llmsState === "found" ? parseLlms(llmsFile.text) : {}),
    },
    markdown,
    missingPage: { file: missingPage, rating: rateMissingPage(missingPage) },
  };
}
