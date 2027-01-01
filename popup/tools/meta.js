// SEO & Social Preview tool UI module
import { analyzeBlocks, makeJsonLdRow } from "./json-ld.js";
import {
  isAllowedImageFetchTarget,
  isInjectableUrl as isHttpUrl,
  loadCapturedResponse,
  normalizeUrlWithoutHash,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import { findFileLinks, parseLinkHeader } from "./site-files.js";
import { createSiteFilesSection } from "./site-files-view.js";
import {
  addSection,
  createEmptyState,
  createSummary,
  makeBadge,
  makeEl,
  makeNoMatches,
} from "./ui.js";

// Part of the source that is shown for invalid JSON-LD
const MAX_JSON_SOURCE_LENGTH = 4000;

const PARAM_ROBOTS_DIRECTIVES = new Set([
  "max-snippet",
  "max-image-preview",
  "max-video-preview",
  "unavailable_after",
  "ai-training",
  "ai-grounding",
]);

// Names such as "360spider" start with a digit, but every name has a letter (or is "*")
const VALID_CRAWLER_NAME = /^(?=.*[a-z*])[a-z0-9*][a-z0-9._*-]*$/i;

export function hasNoIndexRobots(value, isHttpHeader = false) {
  if (!value) return false;
  if (Array.isArray(value)) {
    return value.some((v) => hasNoIndexRobots(v, isHttpHeader));
  }
  let scopedCrawler = null;
  for (const rawPart of String(value).split(",")) {
    let part = rawPart.trim();
    if (!part) continue;
    const colonIdx = part.indexOf(":");
    if (colonIdx > 0) {
      const prefix = part.slice(0, colonIdx).trim().toLowerCase();
      if (PARAM_ROBOTS_DIRECTIVES.has(prefix)) {
        // Parameterized directives (e.g. "max-image-preview: none", "unavailable_after: ...") never mean noindex
        continue;
      }
      if (isHttpHeader && VALID_CRAWLER_NAME.test(prefix)) {
        // Crawler-scoped X-Robots-Tag (e.g. "badbot: nofollow, noindex"): applies to following directives in this header
        scopedCrawler = prefix;
        part = part.slice(colonIdx + 1).trim();
        if (!part) continue;
        // Re-check if the directive after the crawler prefix is itself a parameterized directive
        const innerColon = part.indexOf(":");
        if (innerColon > 0) {
          const innerPrefix = part.slice(0, innerColon).trim().toLowerCase();
          if (PARAM_ROBOTS_DIRECTIVES.has(innerPrefix)) continue;
        }
      }
    }
    if (isHttpHeader && scopedCrawler && scopedCrawler !== "*" && scopedCrawler !== "googlebot") {
      continue;
    }
    for (const token of part.split(/\s+/)) {
      const lower = token.trim().toLowerCase();
      if (lower === "noindex" || lower === "none") return true;
    }
  }
  return false;
}

// Preferences of Microsoft for the use of the page in AI. They count only with the name "Bingbot".
// metaContent: content of <meta name="bingbot">. headers: values of X-Robots-Tag
export function findBingPreferences(metaContent, headers = []) {
  const result = [];
  const add = (part, source) => {
    const [, name, text] = /^(ai-training|ai-grounding)\s*:\s*(\S+)$/i.exec(part) ?? [];
    if (name) result.push({ name: name.toLowerCase(), text: text.toLowerCase(), source });
  };
  for (const part of metaContent.split(",")) add(part.trim(), "meta");
  for (const header of headers) {
    let crawler = "";
    for (const part of header.split(",").map((item) => item.trim())) {
      const [, prefix = "", rest] = /^([^:]*?)\s*:\s*(.*)$/.exec(part) ?? [];
      const isScope =
        VALID_CRAWLER_NAME.test(prefix) && !PARAM_ROBOTS_DIRECTIVES.has(prefix.toLowerCase());
      if (isScope) crawler = prefix.toLowerCase();
      if (crawler === "bingbot") add(isScope ? rest : part, "header");
    }
  }
  return result;
}

// "UK" and "EU" have a name in the browser, but they are not country codes of ISO 3166-1
const NOT_A_COUNTRY = new Set(["UK", "EU", "UN", "ZZ"]);

function resolveUrl(href, baseUrl) {
  return URL.canParse(href, baseUrl) ? new URL(href, baseUrl).href : "";
}

function isHreflangCode(code) {
  if (code.toLowerCase() === "x-default") return true;
  // Language, then an optional script (zh-Hant) and an optional region (de-AT, es-419)
  const match = /^([a-z]{2,3})(?:-[a-z]{4})?(?:-([a-z]{2}|\d{3}))?$/i.exec(code);
  if (!match) return false;
  const isKnown = (type, value) =>
    Boolean(new Intl.DisplayNames("en", { type, fallback: "none" }).of(value));
  const region = (match[2] ?? "").toUpperCase();
  // Codes with three letters or digits are too many to know them
  return (
    (match[1].length === 3 || isKnown("language", match[1].toLowerCase())) &&
    (region.length !== 2 || (!NOT_A_COUNTRY.has(region) && isKnown("region", region)))
  );
}

// Finds the problems of each hreflang link: "code", "relative", "conflict", or "body"
export function analyzeHreflang(links, { url, baseURI = url, canonical = "" }) {
  const resolve = (href) => {
    try {
      return normalizeUrlWithoutHash(new URL(href, baseURI).href);
    } catch {
      return "";
    }
  };
  const targets = new Map();
  for (const { lang, href } of links) {
    const key = lang.toLowerCase();
    targets.set(key, (targets.get(key) ?? new Set()).add(resolve(href)));
  }
  const items = links.map(({ lang, href, isInBody }) => {
    const problems = [];
    if (isInBody) problems.push("body");
    if (!isHreflangCode(lang)) problems.push("code");
    if (!/^https?:\/\//i.test(href)) problems.push("relative");
    if (targets.get(lang.toLowerCase()).size > 1) problems.push("conflict");
    return { lang, href, problems };
  });
  // Each language version must also list itself. The parameters of the address do not matter here.
  const withoutQuery = (address) => address.split("?")[0];
  const own = [resolve(url), canonical && resolve(canonical)].filter(Boolean).map(withoutQuery);
  const isSelfMissing =
    links.length > 0 && !links.some(({ href }) => own.includes(withoutQuery(resolve(href))));
  return { items, isSelfMissing };
}

// Facebook and others need 200 x 200 pixels. From 600 x 315 on, they show a large preview.
export function rateShareImage(width, height) {
  if (width < 200 || height < 200) return "tooSmall";
  return width < 600 || height < 315 ? "small" : "ok";
}

// Executed inside the active tab's top frame
function extractPageMeta(maxSourceLength) {
  const getMeta = (attr, value) => {
    const el = document.querySelector(`meta[${attr}="${value}" i]`);
    return el ? (el.getAttribute("content") || "").trim() : "";
  };
  const getAllMeta = (attr, value) =>
    Array.from(document.querySelectorAll(`meta[${attr}="${value}" i]`))
      .map((el) => (el.getAttribute("content") || "").trim())
      .filter(Boolean)
      .join(", ");

  // Tags that must exist only once. A page can have several og:image tags.
  const repeated = {};
  const countTags = (key, selector) => {
    const values = Array.from(document.querySelectorAll(selector), (el) =>
      (el.getAttribute("content") || "").trim()
    );
    if (values.length > 1) {
      repeated[key] = { count: values.length, isDifferent: new Set(values).size > 1 };
    }
  };
  for (const key of ["description", "viewport"]) countTags(key, `meta[name="${key}" i]`);
  for (const key of ["og:title", "og:description", "og:url", "og:type", "og:site_name"]) {
    countTags(key, `meta[property="${key}" i]`);
  }
  for (const part of ["card", "title", "description", "image", "site"]) {
    const key = `twitter:${part}`;
    countTags(key, `meta[name="${key}" i], meta[property="${key}" i]`);
  }

  const title = (document.title || "").trim();
  const description = getMeta("name", "description");
  const robots = getAllMeta("name", "robots");
  const googlebot = getAllMeta("name", "googlebot");
  const bingbot = getAllMeta("name", "bingbot");
  const viewport = getMeta("name", "viewport");
  const themeColor = getMeta("name", "theme-color");
  const lang = (document.documentElement?.getAttribute("lang") || "").trim();
  const charset = document.characterSet || "";

  // Google ignores a canonical link outside <head>
  const canonicals = Array.from(document.querySelectorAll('link[rel~="canonical" i]'));
  const headCanonicals = canonicals.filter((el) => document.head?.contains(el));
  const canonicalEl = headCanonicals[0] ?? canonicals[0];
  const canonical = canonicalEl ? (canonicalEl.getAttribute("href") || "").trim() : "";
  const isCanonicalInBody = canonicals.length > 0 && headCanonicals.length === 0;
  const canonicalTargets = new Set(headCanonicals.map((el) => el.href));

  // <title> also exists inside SVG images
  const titleCount = Array.from(document.querySelectorAll("title")).filter(
    (el) => el.namespaceURI === "http://www.w3.org/1999/xhtml"
  ).length;

  // Feeds can have a language too, but they are not a version of the page
  const hreflang = Array.from(document.querySelectorAll('link[rel~="alternate" i][hreflang]'))
    .filter((el) => !el.type || /html/i.test(el.type))
    .map((el) => ({
      lang: (el.getAttribute("hreflang") || "").trim(),
      href: (el.getAttribute("href") || "").trim(),
      isInBody: !document.head?.contains(el),
    }))
    .filter((item) => item.lang);

  // JSON feeds have their own type. application/json is often the REST API of WordPress.
  const feeds = Array.from(document.querySelectorAll('link[rel~="alternate" i][href]'))
    .filter((el) => /^application\/(?:rss\+xml|atom\+xml|feed\+json)\b/i.test(el.type))
    .map((el) => ({ title: (el.title || "").trim(), url: el.href, type: el.type }));
  const fileLinks = Array.from(
    document.querySelectorAll(
      'link[rel~="alternate" i][type^="text/markdown" i], link[rel~="describedby" i], link[rel~="sitemap" i]'
    ),
    (el) => ({ url: el.href, rel: el.rel, type: el.type })
  ).filter(({ url }) => /^https?:/i.test(url));

  const og = {
    title: getMeta("property", "og:title"),
    description: getMeta("property", "og:description"),
    image: getMeta("property", "og:image"),
    url: getMeta("property", "og:url"),
    type: getMeta("property", "og:type"),
    siteName: getMeta("property", "og:site_name"),
  };

  // Some sites use property= for these tags
  const getTwitterMeta = (key) => getMeta("name", key) || getMeta("property", key);
  const twitter = {
    card: getTwitterMeta("twitter:card"),
    title: getTwitterMeta("twitter:title"),
    description: getTwitterMeta("twitter:description"),
    image: getTwitterMeta("twitter:image"),
    site: getTwitterMeta("twitter:site"),
  };

  // Templates written for XHTML wrap scripts in CDATA or HTML comments. JSON allows neither.
  const unwrapJson = (raw) =>
    raw
      .replace(/^(?:\/\/|\/\*)?\s*(?:<!\[CDATA\[|<!--)\s*(?:\*\/)?/, "")
      .replace(/(?:\/\/|\/\*)?\s*(?:\]\]>|-->)\s*(?:\*\/)?$/, "");
  // The popup gets the text, because Chrome sorts the properties of returned objects
  const jsonLd = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json" i]')) {
    const raw = (script.textContent || "").trim();
    if (!raw) continue;
    try {
      JSON.parse(raw);
      jsonLd.push({ valid: true, json: raw, size: raw.length });
    } catch (err) {
      const block = { valid: false, error: err?.message || "", size: raw.length };
      try {
        const json = unwrapJson(raw);
        JSON.parse(json);
        block.json = json;
        block.wrapped = true;
      } catch {
        // The JSON itself is broken, so the first error is the right one
        const position = Number(/position (\d+)/.exec(block.error)?.[1]) || 0;
        const start = position > maxSourceLength / 2 ? position - maxSourceLength / 2 : 0;
        block.source = raw.slice(start, start + maxSourceLength);
      }
      jsonLd.push(block);
    }
  }

  return {
    url: window.location.href,
    baseURI: document.baseURI,
    origin: window.location.origin,
    hostname: window.location.hostname,
    title,
    titleCount,
    description,
    robots,
    googlebot,
    bingbot,
    viewport,
    themeColor,
    lang,
    charset,
    canonical,
    isCanonicalInBody,
    canonicalCount: canonicalTargets.size,
    repeated,
    hreflang,
    feeds,
    fileLinks,
    tdmReservation: getMeta("name", "tdm-reservation"),
    og,
    twitter,
    jsonLd,
  };
}

export function createMetaInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("meta-refresh-btn");
  const container = document.getElementById("meta-body");
  const empty = createEmptyState("meta", [container]);

  let activeTab = null;
  let currentMeta = null;

  const siteFiles = createSiteFilesSection({
    getTab: () => activeTab,
    onChange: () => emitSummary(currentMeta),
  });

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeInspect", undefined, "Inspect")
  );

  function emitSummary(meta) {
    if (!meta) return setSummary();
    const issues = countIssues(meta) + siteFiles.getIssueCount();
    if (issues > 0) {
      setSummary(
        tCount("commonCountIssues", issues, `${issues} issue`, `${issues} issues`),
        "warn"
      );
    } else {
      setSummary(t("commonGood", undefined, "Good"), "ok");
    }
  }

  function hasBlockingRobots(m) {
    return (
      hasNoIndexRobots(m.robots, false) ||
      hasNoIndexRobots(m.googlebot, false) ||
      hasNoIndexRobots(m.xRobotsTags?.length ? m.xRobotsTags : m.xRobotsTag, true)
    );
  }

  function hasOtherCanonical(m) {
    let canonical = m.canonical;
    try {
      canonical = normalizeUrlWithoutHash(new URL(m.canonical, m.baseURI || m.url).href);
    } catch {
      // Keep raw value on malformed URL
    }
    return canonical !== normalizeUrlWithoutHash(m.url);
  }

  function makeRepeatedBadge(m, key) {
    const tag = m.repeated[key];
    if (!tag) return null;
    const count = String(tag.count);
    return tag.isDifferent
      ? {
          text: t("metaDifferentTags", [count], `${count} tags with different content`),
          variant: "warn",
        }
      : { text: t("metaEqualTags", [count], `${count} equal tags`), variant: "info" };
  }

  function countIssues(m) {
    let n = 0;
    if (!m.title || m.titleCount > 1) n++;
    if (!m.description) n++;
    if (!m.canonical || m.isCanonicalInBody || m.canonicalCount > 1) n++;
    else if (hasBlockingRobots(m) && hasOtherCanonical(m)) n++;
    if (!m.lang) n++;
    if (!m.viewport) n++;
    if (hasBlockingRobots(m)) n++;
    if (!m.og.image && !m.twitter.image) n++;
    else if (m.imageRating === "tooSmall") n++;
    n += Object.values(m.repeated).filter((tag) => tag.isDifferent).length;
    if (m.hreflangResult.isSelfMissing) n++;
    if (m.hreflangResult.items.some((item) => item.problems.length > 0)) n++;
    if (m.jsonLd.some((j) => !j.valid)) n++;
    if (m.jsonLd.some((j) => m.jsonLdAnalysis.countWarnings(j.data) > 0)) n++;
    return n;
  }

  function addMetaRow(box, key, value, ...badges) {
    const row = makeEl("div", "header-row");
    const cell = makeEl("div", "header-value");
    cell.style.display = "flex";
    cell.style.flexDirection = "column";
    cell.style.gap = "3px";
    cell.append(makeEl("span", "", value || "—"));
    const badgeBox = makeEl("div", "row-badges");
    badgeBox.append(...badges.filter(Boolean).map(({ text, variant }) => makeBadge(text, variant)));
    if (badgeBox.childElementCount > 0) cell.append(badgeBox);
    row.append(makeEl("div", "header-name", key), cell);
    box.append(row);
    return cell;
  }

  // Shows the size of the share image as soon as the preview has loaded it
  function showImageSize(m, cell, { naturalWidth: width, naturalHeight: height }) {
    if (!width || !height || !cell.isConnected) return;
    m.imageRating = rateShareImage(width, height);
    const args = [String(width), String(height)];
    const size = `${width} × ${height} px`;
    const badge = {
      ok: () => makeBadge(size, "ok"),
      small: () => makeBadge(t("metaImageSmall", args, `${size}, better 1200 × 630`), "info"),
      tooSmall: () => makeBadge(t("metaImageTooSmall", args, `${size}, too small`), "warn"),
    }[m.imageRating]();
    let box = cell.querySelector(".row-badges");
    if (!box) {
      box = makeEl("div", "row-badges");
      cell.append(box);
    }
    box.append(badge);
    emitSummary(m);
  }

  function buildSocialPreview(m, onImageLoad) {
    const wrap = makeEl("div", "social-card");

    const imgUrlRaw = m.og.image || m.twitter.image || "";
    let imgUrl = "";
    if (imgUrlRaw) {
      try {
        const parsed = new URL(imgUrlRaw, m.url);
        // A public page must not make the popup send requests to private hosts
        if (isAllowedImageFetchTarget(parsed.href, m.url)) {
          imgUrl = parsed.href;
        }
      } catch {
        imgUrl = "";
      }
    }

    if (imgUrl) {
      const img = document.createElement("img");
      img.className = "social-card-img";
      img.referrerPolicy = "no-referrer";
      img.crossOrigin = "anonymous";
      img.src = imgUrl;
      img.alt = "";
      img.addEventListener("load", () => onImageLoad(img));
      img.addEventListener("error", () => {
        img.replaceWith(
          makeEl(
            "div",
            "social-card-noimg",
            t("metaPreviewFailed", undefined, "Preview image failed to load")
          )
        );
      });
      wrap.appendChild(img);
    } else {
      wrap.append(
        makeEl(
          "div",
          "social-card-noimg",
          imgUrlRaw
            ? t("metaPreviewFailed", undefined, "Preview image failed to load")
            : t("metaNoSocialImage", undefined, "No og:image / twitter:image found")
        )
      );
    }

    const title =
      m.og.title || m.twitter.title || m.title || t("metaNoTitle", undefined, "(no title)");
    const description =
      m.og.description ||
      m.twitter.description ||
      m.description ||
      t("metaNoDesc", undefined, "(no description)");
    const body = makeEl("div", "social-card-body");
    body.append(
      makeEl("div", "social-card-site", m.og.siteName || m.hostname),
      makeEl("div", "social-card-title", title),
      makeEl("div", "social-card-desc", description)
    );
    wrap.append(body);
    return wrap;
  }

  function render(m) {
    currentMeta = m;
    emitSummary(m);
    container.replaceChildren();

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t("metaOpenPage", undefined, "Open an http:// or https:// page to inspect metadata.")
      );
      return;
    }

    refreshBtn.disabled = false;
    if (!m) {
      empty.show(
        t("emptyReadyInspect", undefined, "Ready to inspect"),
        t("metaReadyDetail", undefined, "Click Refresh to inspect metadata and social previews.")
      );
      return;
    }

    empty.hide();
    container.hidden = false;

    let ogImageCell = null;
    let twImageCell = null;

    // 1. Live Social Preview Card
    container.append(
      makeEl("div", "subsection-label", t("metaSocialPreview", undefined, "Social Share Preview")),
      buildSocialPreview(m, (img) => showImageSize(m, m.og.image ? ogImageCell : twImageCell, img))
    );

    // 2. Core SEO & Document
    const seoBox = addSection(container, t("metaCoreSeo", undefined, "Core SEO & Document"), true);
    const missingLabel = t("commonMissing", undefined, "Missing");
    const titleLen = m.title.length;
    addMetaRow(
      seoBox,
      t("metaLabelTitle", undefined, "Title"),
      m.title,
      !m.title
        ? { text: missingLabel, variant: "err" }
        : m.titleCount > 1
          ? {
              text: t(
                "metaSeveralTitles",
                [String(m.titleCount)],
                `${m.titleCount} <title> elements, the first one applies`
              ),
              variant: "warn",
            }
          : titleLen > 65
            ? {
                text: t("metaCharsLong", [String(titleLen)], `${titleLen} chars (long)`),
                variant: "warn",
              }
            : {
                text: tCount("metaChars", titleLen, `${titleLen} char`, `${titleLen} chars`),
                variant: "ok",
              }
    );

    const descLen = m.description.length;
    addMetaRow(
      seoBox,
      t("metaLabelDesc", undefined, "Description"),
      m.description,
      !m.description
        ? { text: missingLabel, variant: "warn" }
        : descLen > 165
          ? {
              text: t("metaCharsLong", [String(descLen)], `${descLen} chars (long)`),
              variant: "warn",
            }
          : {
              text: tCount("metaChars", descLen, `${descLen} char`, `${descLen} chars`),
              variant: "ok",
            },
      makeRepeatedBadge(m, "description")
    );

    let canonicalBadge = null;
    if (!m.canonical) {
      canonicalBadge = { text: missingLabel, variant: "warn" };
    } else if (m.isCanonicalInBody) {
      canonicalBadge = {
        text: t("metaCanonicalInBody", undefined, "Not in <head>, Google ignores it"),
        variant: "err",
      };
    } else if (m.canonicalCount > 1) {
      canonicalBadge = {
        text: t(
          "metaSeveralCanonicals",
          [String(m.canonicalCount)],
          `${m.canonicalCount} different canonical links`
        ),
        variant: "err",
      };
    } else {
      const isOther = hasOtherCanonical(m);
      if (isOther && hasBlockingRobots(m)) {
        canonicalBadge = {
          text: t("metaCanonicalNoindex", undefined, "Another page, but this page is noindex"),
          variant: "warn",
        };
      } else if (isOther) {
        canonicalBadge = {
          text: t("metaDiffersUrl", undefined, "Differs from URL"),
          variant: "info",
        };
      } else {
        canonicalBadge = { text: t("metaMatchesUrl", undefined, "Matches URL"), variant: "ok" };
      }
    }
    addMetaRow(
      seoBox,
      t("metaLabelCanonical", undefined, "Canonical"),
      m.canonical,
      canonicalBadge
    );

    addMetaRow(
      seoBox,
      t("metaLabelRobots", undefined, "Robots"),
      m.robots || t("metaRobotsDefault", undefined, "default (index, follow)"),
      hasNoIndexRobots(m.robots, false) ? { text: "noindex!", variant: "err" } : null
    );
    if (m.googlebot) {
      addMetaRow(
        seoBox,
        "Googlebot",
        m.googlebot,
        hasNoIndexRobots(m.googlebot, false) ? { text: "noindex!", variant: "err" } : null
      );
    }
    if (m.xRobotsTag) {
      addMetaRow(
        seoBox,
        "X-Robots-Tag",
        m.xRobotsTag,
        hasNoIndexRobots(m.xRobotsTags?.length ? m.xRobotsTags : m.xRobotsTag, true)
          ? { text: "noindex!", variant: "err" }
          : null
      );
    }
    addMetaRow(
      seoBox,
      t("metaLabelLang", undefined, "Language"),
      m.lang,
      !m.lang ? { text: t("metaMissingLang", undefined, "Missing lang"), variant: "warn" } : null
    );
    addMetaRow(
      seoBox,
      "Viewport",
      m.viewport,
      !m.viewport && { text: missingLabel, variant: "warn" },
      makeRepeatedBadge(m, "viewport")
    );
    addMetaRow(seoBox, "Charset", m.charset);
    if (m.themeColor) {
      addMetaRow(seoBox, t("metaLabelThemeColor", undefined, "Theme color"), m.themeColor);
    }

    // 3. Files for crawlers, after a click
    siteFiles.render(container, {
      page: {
        url: m.url,
        canonical: m.canonical && resolveUrl(m.canonical, m.baseURI),
        links: findFileLinks(m.fileLinks),
        isForm: m.isForm,
      },
      isNoindex: hasBlockingRobots(m),
      usageRules: m.usageRules,
    });

    // 4. Open Graph
    const ogBox = addSection(container, "Open Graph", true);
    addMetaRow(ogBox, "og:title", m.og.title, makeRepeatedBadge(m, "og:title"));
    addMetaRow(ogBox, "og:description", m.og.description, makeRepeatedBadge(m, "og:description"));
    ogImageCell = addMetaRow(
      ogBox,
      "og:image",
      m.og.image,
      m.og.image && !/^https?:\/\//i.test(m.og.image)
        ? { text: t("metaRelativeUrl", undefined, "Relative URL"), variant: "warn" }
        : !m.og.image
          ? { text: missingLabel, variant: "warn" }
          : null
    );
    addMetaRow(ogBox, "og:url", m.og.url, makeRepeatedBadge(m, "og:url"));
    addMetaRow(ogBox, "og:type", m.og.type, makeRepeatedBadge(m, "og:type"));
    addMetaRow(ogBox, "og:site_name", m.og.siteName, makeRepeatedBadge(m, "og:site_name"));

    // 5. Twitter Card
    const twBox = addSection(container, t("metaTwitterCard", undefined, "Twitter / X Card"), false);
    for (const part of ["card", "title", "description", "image", "site"]) {
      const key = `twitter:${part}`;
      const cell = addMetaRow(twBox, key, m.twitter[part], makeRepeatedBadge(m, key));
      if (part === "image") twImageCell = cell;
    }

    // 6. hreflang, feeds & JSON-LD
    if (m.hreflang.length > 0) {
      const { items, isSelfMissing } = m.hreflangResult;
      const hasProblem = isSelfMissing || items.some((item) => item.problems.length > 0);
      const hlBox = addSection(container, `hreflang (${items.length})`, hasProblem);
      if (isSelfMissing) {
        const text = t(
          "metaHreflangSelf",
          undefined,
          "This page is not in the list. Google expects that each language version also lists itself."
        );
        hlBox.append(makeEl("p", "hint-line", text));
      }
      const problemText = {
        body: t("metaCanonicalInBody", undefined, "Not in <head>, Google ignores it"),
        code: t("metaHreflangCode", undefined, "Invalid language or country code"),
        relative: t("metaRelativeUrl", undefined, "Relative URL"),
        conflict: t("metaHreflangConflict", undefined, "Several addresses for this language"),
      };
      for (const { lang, href, problems } of items) {
        const badges = problems.map((problem) => ({ text: problemText[problem], variant: "warn" }));
        addMetaRow(hlBox, lang, href, ...badges);
      }
    }

    if (m.feeds.length > 0) {
      const count = String(m.feeds.length);
      const feedBox = addSection(container, t("metaFeeds", [count], `Feeds (${count})`), false);
      for (const { title, url, type } of m.feeds) addMetaRow(feedBox, title || type, url);
    }

    const ldBox = addSection(
      container,
      t(
        "metaJsonLdHeading",
        [String(m.jsonLd.length)],
        `Structured Data / JSON-LD (${m.jsonLd.length})`
      ),
      m.jsonLd.length > 0
    );
    if (m.jsonLd.length === 0) {
      ldBox.append(
        makeNoMatches(t("metaNoJsonLd", undefined, "No application/ld+json blocks found."))
      );
    } else {
      const rows = m.jsonLd.map((block, index) => makeJsonLdRow(block, index, m.jsonLdAnalysis));
      rows[0].open = rows.length === 1;
      ldBox.append(...rows);
    }
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      const [meta, response] = await Promise.all([
        runInPage(activeTab, extractPageMeta, { args: [MAX_JSON_SOURCE_LENGTH] }),
        loadCapturedResponse(activeTab),
      ]);
      if (meta) {
        const readHeader = (name) =>
          (response?.headers || [])
            .filter((h) => (h.name || "").toLowerCase() === name)
            .map((h) => (h.value || "").trim())
            .filter(Boolean);
        meta.xRobotsTags = readHeader("x-robots-tag");
        meta.xRobotsTag = meta.xRobotsTags.join(", ");
        meta.jsonLd = meta.jsonLd.map(({ json, ...block }) =>
          json === undefined ? block : { ...block, data: JSON.parse(json) }
        );
        meta.isForm = Boolean(response?.method && response.method !== "GET");
        for (const value of readHeader("link")) {
          meta.fileLinks.push(...parseLinkHeader(value, meta.url));
        }
        const headerLabel = t("filesHttpHeader", undefined, "HTTP header");
        meta.usageRules = [
          ...["Content-Usage", "tdm-reservation"].flatMap((name) =>
            readHeader(name.toLowerCase()).map((text) => ({
              name,
              text,
              source: headerLabel,
            }))
          ),
          ...(meta.tdmReservation
            ? [{ name: "tdm-reservation", text: meta.tdmReservation, source: "<meta>" }]
            : []),
          ...findBingPreferences(meta.bingbot, meta.xRobotsTags).map((rule) => ({
            ...rule,
            source: rule.source === "meta" ? "<meta>" : headerLabel,
          })),
        ];
        meta.hreflangResult = analyzeHreflang(meta.hreflang, meta);
        meta.jsonLdAnalysis = analyzeBlocks(meta.jsonLd, meta.url, meta.baseURI);
      }
      render(meta);
    } catch (err) {
      console.error("Failed to extract page metadata:", err);
      empty.showError(t("metaInspectFailed", undefined, "Unable to inspect metadata"), err);
      emitSummary(null);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    siteFiles.reset();
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
