// SVG & Icon Audit tool UI module
// Audits inline <svg> and SVG <img> elements for size, complexity, viewBox, duplicates, and accessibility.
import {
  fetchPageFile,
  formatBytes,
  highlightInPage,
  injectPageHelpers,
  isInjectableUrl as isHttpUrl,
  runInPage,
  t,
  tCount,
} from "./shared.js";
import {
  cappedListText,
  createEmptyState,
  createSummary,
  makeBadge,
  makeListItem,
  makeNote,
} from "./ui.js";

const MAX_FILE_FETCHES = 30;

// A photo or a pixel logo inside an SVG. Very small bitmaps, such as patterns, do not matter.
const EMBEDDED_BITMAP = /data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s%]{1000}/i;

export function hasEmbeddedBitmap(source) {
  return EMBEDDED_BITMAP.test(source);
}

function decodeDataUrl(url) {
  const comma = url.indexOf(",");
  const content = url.slice(comma + 1);
  try {
    return /;base64$/i.test(url.slice(0, comma)) ? atob(content) : decodeURIComponent(content);
  } catch {
    return "";
  }
}

const compareItems = (a, b) =>
  Number(b.issues.length > 0) - Number(a.issues.length > 0) || b.bytes - a.bytes;

// Executed inside active tab's top frame, after injectPageHelpers()
function collectSvgAudit() {
  const { collapseWhitespace, getReferencedText, getSvgName, getVisibleText, isElementVisible } =
    window.__pageBenchShared;
  // Clear previous audit markers
  for (const old of document.querySelectorAll("[data-pb-svg-id]")) {
    old.removeAttribute("data-pb-svg-id");
  }

  const pageAddress = document.URL.split("#")[0];
  const getHref = (use) =>
    (use.getAttribute("href") ?? use.getAttribute("xlink:href") ?? "").trim();
  const decodeId = (id) => {
    try {
      return decodeURIComponent(id);
    } catch {
      return id;
    }
  };

  // <use> elements that show nothing, because their symbol is missing
  const findBrokenUses = (svg) => {
    const broken = new Set();
    for (const use of svg.querySelectorAll("use")) {
      if (!use.checkVisibility()) continue;
      const href = getHref(use);
      const [file, id = ""] = href.split("#");
      const isLocal = !file || URL.parse(file, document.baseURI)?.href === pageAddress;
      let isBroken = false;
      if (isLocal) {
        isBroken = !id || !document.getElementById(decodeId(id));
      } else if (document.readyState === "complete") {
        // The page cannot read an external sprite, but a missing symbol has no size
        const { width, height } = use.getBBox();
        isBroken = width === 0 && height === 0;
      }
      if (isBroken) broken.add(href || "<use>");
    }
    return Array.from(broken);
  };

  // IDs that this SVG defines and uses, while the browser takes another definition from an SVG
  // further up in the page. Equal definitions do no harm.
  const findIdConflicts = (svg, markup) => {
    let root = svg;
    while (root.ownerSVGElement) root = root.ownerSVGElement;
    const ids = new Set(
      Array.from(
        markup.matchAll(/url\((?:&quot;|["'])?#([^)"'&]+)|href="#([^"]+)"/g),
        (match) => match[1] ?? match[2]
      )
    );
    return Array.from(ids).filter((id) => {
      const own = svg.querySelector(`[id="${CSS.escape(id)}"]`);
      const used = own && document.getElementById(id);
      return used && !root.contains(used) && used.outerHTML !== own.outerHTML;
    });
  };

  let seq = 0;
  const sigCounts = new Map();
  const items = [];

  for (const svg of document.querySelectorAll("svg")) {
    if (!isElementVisible(svg, { ownBox: true })) continue;
    const markerId = `svg-${++seq}`;
    svg.setAttribute("data-pb-svg-id", markerId);

    const markup = svg.outerHTML || "";
    const bytes = markup.length;
    const shapes = svg.querySelectorAll(
      "path, circle, rect, line, polygon, polyline, ellipse"
    ).length;
    const viewBox = svg.getAttribute("viewBox") || "";
    const r = svg.getBoundingClientRect();
    const ariaHidden = Boolean(svg.closest('[aria-hidden="true"]'));
    const role = (svg.getAttribute("role") || "").trim().toLowerCase();
    const isPresentational = role === "presentation" || role === "none";
    const titleEl = svg.querySelector("title");
    const hasTitle = Boolean(collapseWhitespace(titleEl?.textContent));
    const hasAriaLabel = Boolean(
      collapseWhitespace(svg.getAttribute("aria-label")) ||
        getReferencedText(svg.getAttribute("aria-labelledby"))
    );
    // An unlabelled decorative SVG inside an already-labelled button/link is accessible
    const interactiveAncestor = svg.closest('button, a[href], [role="button"], [role="link"]');
    const inLabelledInteractive = Boolean(
      interactiveAncestor &&
        (collapseWhitespace(interactiveAncestor.getAttribute("aria-label")) ||
          collapseWhitespace(interactiveAncestor.getAttribute("title")) ||
          getReferencedText(interactiveAncestor.getAttribute("aria-labelledby")) ||
          getVisibleText(interactiveAncestor, svg))
    );
    const accessible =
      ariaHidden || isPresentational || Boolean(getSvgName(svg)) || inLabelledInteractive;

    // Skip <use>-only sprite references from duplicate markup detection
    const nonMetaChildren = Array.from(svg.children).filter(
      (ch) => ch.tagName.toLowerCase() !== "title" && ch.tagName.toLowerCase() !== "desc"
    );
    const isUseOnly =
      nonMetaChildren.length > 0 &&
      nonMetaChildren.every((ch) => ch.tagName.toLowerCase() === "use");

    const hasSymbolViewBox =
      !viewBox &&
      isUseOnly &&
      nonMetaChildren.some((useEl) => {
        const href = getHref(useEl);
        // The viewBox of a symbol in an external sprite file cannot be read
        if (href && !href.startsWith("#")) return true;
        if (href.length < 2) return false;
        const target = document.getElementById(href.slice(1));
        return Boolean(target?.getAttribute("viewBox"));
      });

    // Normalized signature for duplicate detection
    const sig = isUseOnly
      ? ""
      : markup
          .replace(/data-pb-svg-id="[^"]*"/g, "")
          .replace(/\s+/g, " ")
          .trim();
    if (sig) sigCounts.set(sig, (sigCounts.get(sig) || 0) + 1);

    const issues = [];
    if (!accessible) issues.push({ code: "noA11y" });
    if (!viewBox && !hasSymbolViewBox) issues.push({ code: "noViewBox" });
    if (bytes > 5120) issues.push({ code: "large" });
    if (role === "img" && !hasTitle && !hasAriaLabel && !ariaHidden) {
      issues.push({ code: "unlabeledImg" });
    }

    const brokenUses = findBrokenUses(svg);
    if (brokenUses.length > 0) issues.push({ code: "brokenUse", detail: brokenUses.join(", ") });
    const conflicts = findIdConflicts(svg, markup);
    if (conflicts.length > 0) {
      issues.push({ code: "idConflict", detail: conflicts.map((id) => `#${id}`).join(", ") });
    }

    items.push({
      // The popup looks for bitmaps in it
      source: markup.includes("data:image/") ? markup : "",
      markerId,
      kind: "inline",
      name: hasTitle
        ? collapseWhitespace(titleEl.textContent).slice(0, 32)
        : `inline <svg> #${seq}`,
      bytes,
      shapes,
      viewBox,
      w: Math.round(r.width),
      h: Math.round(r.height),
      ariaHidden,
      hasTitle,
      hasAriaLabel,
      sig,
      dupCount: 1,
      issues,
    });
  }

  for (const item of items) {
    const cnt = item.sig ? sigCounts.get(item.sig) || 1 : 1;
    item.dupCount = cnt;
    delete item.sig;
  }

  // Also list external .svg / data:image/svg+xml <img>
  const imgSvgs = [];
  for (const img of document.querySelectorAll("img")) {
    if (!isElementVisible(img, { ownBox: true })) continue;
    const src = img.currentSrc || img.getAttribute("src") || "";
    if (!/\.svg(?:[?#]|$)/i.test(src) && !/^data:image\/svg\+xml/i.test(src)) continue;
    const markerId = `svg-${++seq}`;
    img.setAttribute("data-pb-svg-id", markerId);
    const r = img.getBoundingClientRect();
    const hasAlt = img.hasAttribute("alt");
    const imgRole = (img.getAttribute("role") || "").trim().toLowerCase();
    const imgHidden =
      Boolean(img.closest('[aria-hidden="true"]')) ||
      imgRole === "presentation" ||
      imgRole === "none";
    const imgHasLabel = Boolean(
      collapseWhitespace(img.getAttribute("aria-label")) ||
        getReferencedText(img.getAttribute("aria-labelledby"))
    );
    const name = src.startsWith("data:")
      ? "data:image/svg+xml"
      : src.split(/[?#]/)[0].split("/").pop() || "image.svg";

    imgSvgs.push({
      source: src,
      markerId,
      kind: "img",
      name,
      bytes: src.startsWith("data:") ? src.length : 0,
      shapes: 0,
      viewBox: "",
      w: Math.round(r.width),
      h: Math.round(r.height),
      ariaHidden: imgHidden,
      hasTitle: hasAlt,
      hasAriaLabel: imgHasLabel,
      dupCount: 1,
      issues: hasAlt || imgHidden || imgHasLabel ? [] : [{ code: "missingAlt" }],
    });
  }

  const all = [...items, ...imgSvgs];

  const totalBytes = items.reduce((s, i) => s + i.bytes, 0);
  const dupGroups = Array.from(sigCounts.values()).filter((c) => c > 1).length;
  return {
    stats: {
      inline: items.length,
      img: imgSvgs.length,
      totalBytes,
      dupGroups,
    },
    items: all,
  };
}

// Adds what the popup can find out: bitmaps inside the SVGs, and the size of SVG files
async function addFileDetails(data, pageUrl) {
  const isFile = (item) => item.kind === "img" && !item.source.startsWith("data:");
  const urls = new Set(data.items.filter(isFile).map((item) => item.source));
  const files = new Map();
  await Promise.all(
    Array.from(urls)
      .slice(0, MAX_FILE_FETCHES)
      .map(async (url) => files.set(url, await fetchPageFile(url, pageUrl, "image/svg+xml")))
  );
  for (const item of data.items) {
    let source = item.source;
    if (isFile(item)) {
      source = files.get(item.source)?.text ?? "";
      item.bytes = new Blob([source]).size;
    } else if (item.kind === "img") {
      source = decodeDataUrl(source);
    }
    if (hasEmbeddedBitmap(source)) item.issues.push({ code: "bitmap" });
    delete item.source;
  }
  data.items.sort(compareItems);
  data.stats.issues = data.items.filter((item) => item.issues.length > 0).length;
  data.totalItems = data.items.length;
  data.items = data.items.slice(0, 200);
  return data;
}

export function createSvgAudit(onSummaryChange) {
  const refreshBtn = document.getElementById("svg-refresh-btn");
  const statsRow = document.getElementById("svg-stats");
  const statInline = document.getElementById("svg-stat-inline");
  const statImg = document.getElementById("svg-stat-img");
  const statBytes = document.getElementById("svg-stat-bytes");
  const statIssues = document.getElementById("svg-stat-issues");
  const listEl = document.getElementById("svg-list");
  const empty = createEmptyState("svg", [statsRow, listEl]);

  let activeTab = null;

  function makeIssueBadge({ code }) {
    switch (code) {
      case "noA11y":
        return makeBadge(t("svgNoA11y", undefined, "No accessible name"), "err");
      case "noViewBox":
        return makeBadge(t("svgNoViewBox", undefined, "No viewBox"), "warn");
      case "large":
        return makeBadge(t("svgLarge", undefined, "Large"), "warn");
      case "unlabeledImg":
        return makeBadge(t("svgUnlabeledImg", undefined, "Unlabeled img"), "warn");
      case "missingAlt":
        return makeBadge(t("svgMissingAlt", undefined, "Missing alt"), "err");
      case "brokenUse":
        return makeBadge(t("svgBrokenUse", undefined, "Symbol missing"), "err");
      case "idConflict":
        return makeBadge(t("svgIdConflict", undefined, "ID conflict"), "warn");
      case "bitmap":
        return makeBadge(t("svgBitmap", undefined, "Contains a bitmap"), "warn");
      default:
        return makeBadge(String(code), "warn");
    }
  }

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeAudit", undefined, "Audit")
  );

  function emitSummary(stats) {
    if (!stats) return setSummary();
    const total = stats.inline + stats.img;
    if (stats.issues > 0) {
      setSummary(t("svgWarnCount", [String(stats.issues)], `${stats.issues} warn`), "warn");
    } else {
      setSummary(tCount("svgCount", total, `${total} svg`, `${total} svgs`), "ok");
    }
  }

  function render(data) {
    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t("svgOpenPage", undefined, "Open an http:// or https:// page to audit SVGs.")
      );
      emitSummary(null);
      return;
    }
    refreshBtn.disabled = false;

    if (!data) {
      empty.show(
        t("emptyReadyAudit", undefined, "Ready to audit"),
        t("svgReadyDetail", undefined, "Click Refresh to inspect inline and <img> SVGs.")
      );
      emitSummary(null);
      return;
    }

    emitSummary(data.stats);
    statInline.textContent = String(data.stats.inline);
    statImg.textContent = String(data.stats.img);
    statBytes.textContent = formatBytes(data.stats.totalBytes);
    statIssues.textContent = String(data.stats.issues);

    if (data.items.length === 0) {
      empty.show(
        t("svgNoneFound", undefined, "No visible SVGs found"),
        t(
          "svgNoneFoundDetail",
          undefined,
          "This page has no visible inline <svg> or SVG <img> elements."
        )
      );
      statsRow.hidden = false;
      return;
    }

    empty.hide();
    statsRow.hidden = false;
    listEl.replaceChildren(...data.items.map(makeSvgRow));
    if (data.totalItems > data.items.length) {
      listEl.append(makeNote(cappedListText(data.items.length, data.totalItems), "li"));
    }
    listEl.hidden = false;
  }

  function makeSvgRow(item) {
    const badges = [makeBadge(item.kind, "muted"), ...item.issues.map(makeIssueBadge)];
    if (item.issues.length === 0) badges.push(makeBadge(t("commonOk", undefined, "OK"), "ok"));
    // Pages often repeat a small icon, so this is a hint and not a problem
    if (item.dupCount > 1) {
      const count = item.dupCount;
      badges.push(makeBadge(t("svgDupCount", [String(count)], `Dup ×${count}`), "muted"));
    }

    const parts = [`${item.w}×${item.h}px`];
    if (item.bytes > 0) parts.push(formatBytes(item.bytes));
    if (item.shapes > 0) {
      parts.push(
        tCount("svgShapesCount", item.shapes, `${item.shapes} shape`, `${item.shapes} shapes`)
      );
    }
    if (item.viewBox) parts.push(`viewBox="${item.viewBox}"`);
    for (const { code, detail } of item.issues) {
      if (code === "brokenUse") parts.push(detail);
      if (code === "idConflict") {
        parts.push(
          t(
            "svgIdConflictNote",
            [detail],
            `another SVG further up defines ${detail} differently, and the browser uses that one`
          )
        );
      }
    }

    return makeListItem({
      title: item.name,
      badges,
      meta: parts.join(" · "),
      onClick: () => highlightInPage(activeTab, `[data-pb-svg-id="${item.markerId}"]`, "#a855f7"),
    });
  }

  async function refresh() {
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      await injectPageHelpers(activeTab);
      const data = await runInPage(activeTab, collectSvgAudit);
      render(data && (await addFileDetails(data, activeTab.url)));
    } catch (err) {
      console.error("Failed to audit SVGs:", err);
      empty.showError(t("commonAuditFailed", undefined, "Audit failed"), err);
      emitSummary(null);
    }
  }

  async function load(tab) {
    activeTab = tab ?? null;
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
