// Fonts & Typography Audit tool UI module
// Inspects document.fonts (@font-face declarations) and computed type scale on the active tab.
import {
  fetchStylesheets,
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
  makeDetailsRow,
  makeElementList,
  makeNoMatches,
  makeNote,
  makeStaticRow,
  makeStatusBadge,
  partialScanText,
} from "./ui.js";

const MAX_LISTED = 20;

// Font files that the page loaded in a format before WOFF2
export function findOldFontFiles(urls) {
  return urls.filter((url) => /\.(?:woff|ttf|otf|eot)$/i.test(url.split(/[?#]/)[0]));
}

// Highest weight of a font face: "400", "bold", or "100 900" for a variable font
const getMaxWeight = (weight) =>
  Math.max(
    ...String(weight)
      .split(" ")
      .map((part) => ({ normal: 400, bold: 700 })[part] ?? (Number(part) || 0))
  );

// Bold text in a web font without a bold file. The browser then draws a thicker regular font.
export function findFauxBold(boldTexts, faces) {
  return boldTexts.filter(({ family, isItalic }) => {
    const all = faces.filter((face) => face.family.toLowerCase() === family.toLowerCase());
    if (!all.some((face) => face.status === "loaded")) return false;
    // The browser selects the style first, and then the weight
    const sameStyle = all.filter((face) => (face.style !== "normal") === isItalic);
    const candidates = sameStyle.length > 0 ? sameStyle : all;
    return candidates.every((face) => getMaxWeight(face.weight) < 600);
  });
}

// Executed inside the active tab's top frame, after injectPageHelpers()
function collectTypographyData() {
  const { shortSelector } = window.__pageBenchShared;
  let markerSeq = 0;
  for (const old of document.querySelectorAll("[data-pb-font-id]")) {
    old.removeAttribute("data-pb-font-id");
  }
  const mark = (el) => {
    const markerId = el.getAttribute("data-pb-font-id") ?? `font-${++markerSeq}`;
    el.setAttribute("data-pb-font-id", markerId);
    return { markerId, selector: shortSelector(el) };
  };
  const cleanFamily = (raw) => (raw || "").trim().replace(/^["']|["']$/g, "");
  const SKIP = new Set([
    "SCRIPT",
    "STYLE",
    "META",
    "LINK",
    "HEAD",
    "TITLE",
    "NOSCRIPT",
    "SVG",
    "PATH",
    "CANVAS",
    "IMG",
    "VIDEO",
    "AUDIO",
    "IFRAME",
    "TEMPLATE",
  ]);

  // 1. Collect @font-face declarations via document.fonts
  const faces = [];
  if (document.fonts && typeof document.fonts.forEach === "function") {
    const grouped = new Map();
    document.fonts.forEach((font) => {
      const family = cleanFamily(font.family);
      const key = `${family}|${font.weight}|${font.style}`;
      let g = grouped.get(key);
      if (!g) {
        g = {
          family,
          weight: font.weight,
          style: font.style,
          status: font.status,
          display: font.display,
          subsets: 0,
        };
        grouped.set(key, g);
      }
      g.subsets++;
      if (font.status === "loaded") {
        g.status = "loaded";
      } else if (font.status === "error" && g.status !== "loaded") {
        g.status = "error";
      }
    });
    faces.push(...grouped.values());
  }

  // document.fonts also holds the fonts of stylesheets that browser extensions inject. Those
  // stylesheets are missing in document.styleSheets, so look for the families the page declares.
  const pageFamilies = new Set();
  const scriptFamilies = new Set();
  const unreadableSheets = new Set();
  const visitRules = (rules) => {
    for (const rule of rules) {
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        // Extensions can also add a <style> element, which then points to their own files
        if (!rule.style.getPropertyValue("src").includes("chrome-extension://")) {
          pageFamilies.add(cleanFamily(rule.style.getPropertyValue("font-family")).toLowerCase());
        }
      } else if (rule.type === CSSRule.IMPORT_RULE) {
        if (rule.styleSheet) visitSheet(rule.styleSheet);
      } else if (rule.cssRules) {
        visitRules(rule.cssRules);
      }
    }
  };
  const visitSheet = (sheet) => {
    if (sheet.href?.startsWith("chrome-extension://")) return;
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      // Stylesheet of another origin without CORS
      if (sheet.href) unreadableSheets.add(sheet.href);
      return;
    }
    visitRules(rules);
  };
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) {
    visitSheet(sheet);
  }
  // Fonts from new FontFace() are in no stylesheet. Only these can be deleted from document.fonts.
  for (const font of [...(document.fonts ?? [])]) {
    const family = cleanFamily(font.family).toLowerCase();
    if (!pageFamilies.has(family) && document.fonts.delete(font)) {
      document.fonts.add(font);
      pageFamilies.add(family);
      scriptFamilies.add(family);
    }
  }
  for (const face of faces) {
    face.declaredByPage = pageFamilies.has(face.family.toLowerCase());
    face.isFromScript = scriptFamilies.has(face.family.toLowerCase());
  }

  // 2. Scan visible text elements for type scale & actually-used families
  const usedFamilies = new Set();
  const scaleMap = new Map();
  const all = document.querySelectorAll("*");
  const limit = Math.min(all.length, 10000);
  const truncated = all.length > limit;
  let smallTextCount = 0;
  const boldTexts = new Map();
  const smallFields = [];
  let smallFieldCount = 0;

  for (let i = 0; i < limit; i++) {
    const el = all[i];
    if (SKIP.has(el.tagName)) continue;

    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      continue;
    }

    // Track fonts used in ::before / ::after (e.g. icon fonts like Font Awesome)
    for (const pseudo of ["::before", "::after"]) {
      try {
        const ps = window.getComputedStyle(el, pseudo);
        const content = ps.content;
        if (
          content &&
          content !== "none" &&
          content !== "normal" &&
          content !== '""' &&
          content !== "''"
        ) {
          for (const f of (ps.fontFamily || "").split(",").map(cleanFamily).filter(Boolean)) {
            usedFamilies.add(f.toLowerCase());
          }
        }
      } catch {
        // Ignore pseudo style errors
      }
    }

    let sample = "";
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        const txt = node.textContent.replace(/\s+/g, " ").trim();
        if (txt) {
          sample = txt;
          break;
        }
      }
    }
    // Form controls (input/textarea/select) render text without child Text nodes.
    // Never read el.value (could expose typed passwords or sensitive user input).
    if (
      !sample &&
      (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")
    ) {
      if (el.tagName === "INPUT") {
        const inputType = (el.getAttribute("type") || "text").toLowerCase();
        if (
          inputType === "hidden" ||
          inputType === "checkbox" ||
          inputType === "radio" ||
          inputType === "range" ||
          inputType === "color" ||
          inputType === "file" ||
          inputType === "image"
        ) {
          continue;
        }
        const ph = (el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
        sample = ph || "<input>";
      } else if (el.tagName === "TEXTAREA") {
        const ph = (el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
        sample = ph || "<textarea>";
      } else {
        sample = "<select>";
      }
    }
    if (!sample) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    // Links with an icon often hide their text with a font size of 0
    if (Number.parseFloat(style.fontSize) === 0) continue;

    const stack = (style.fontFamily || "").split(",").map(cleanFamily).filter(Boolean);
    const primaryFamily = stack[0] || "system";
    for (const f of stack) usedFamilies.add(f.toLowerCase());

    const fontSizeNum = Math.round(Number.parseFloat(style.fontSize) * 10) / 10;
    const fontSize = `${fontSizeNum}px`;
    const weight = style.fontWeight || "400";
    const lhNum = Number.parseFloat(style.lineHeight);
    const lineHeight = Number.isFinite(lhNum)
      ? `${Math.round(lhNum * 10) / 10}px`
      : style.lineHeight || "normal";

    if (fontSizeNum < 12) smallTextCount++;

    // Safari on iPhones zooms in on fields with text below 16px. Buttons are no problem.
    const isField =
      el.matches("select, textarea, input:not([type=submit i], [type=button i], [type=reset i])") &&
      !el.disabled;
    if (isField && Number.parseFloat(style.fontSize) < 16) {
      smallFieldCount++;
      if (smallFields.length < 20) smallFields.push({ ...mark(el), fontSize });
    }

    if (Number(weight) >= 600 && style.fontSynthesisWeight !== "none") {
      const isItalic = style.fontStyle !== "normal";
      const boldKey = `${primaryFamily}|${weight}|${isItalic}`;
      const known = boldTexts.get(boldKey);
      if (known) known.count++;
      else {
        boldTexts.set(boldKey, {
          ...mark(el),
          family: primaryFamily,
          weight,
          isItalic,
          count: 1,
        });
      }
    }

    const key = `${primaryFamily}|${fontSize}|${weight}|${lineHeight}`;
    let entry = scaleMap.get(key);
    if (!entry) {
      entry = {
        family: primaryFamily,
        fontSize,
        fontSizeNum,
        weight,
        lineHeight,
        count: 0,
        small: fontSizeNum < 12,
        sample: sample.length > 42 ? `${sample.slice(0, 41)}…` : sample,
      };
      scaleMap.set(key, entry);
    }
    entry.count++;
  }

  for (const face of faces) {
    face.usedInDom = usedFamilies.has(face.family.toLowerCase());
  }

  faces.sort((a, b) => {
    if (a.status !== b.status) return a.status === "loaded" ? -1 : 1;
    const fCmp = a.family.localeCompare(b.family);
    return fCmp !== 0 ? fCmp : String(a.weight).localeCompare(String(b.weight));
  });

  const allStyles = Array.from(scaleMap.values()).sort(
    (a, b) => b.count - a.count || b.fontSizeNum - a.fontSizeNum
  );

  const fontFiles = performance
    .getEntriesByType("resource")
    .filter((entry) => /^https?:/.test(entry.name) && !(entry.responseStatus >= 400))
    .map((entry) => entry.name);

  return {
    faces,
    boldTexts: [...boldTexts.values()],
    smallFields,
    smallFieldCount,
    fontFiles: [...new Set(fontFiles)],
    unreadableSheets: [...unreadableSheets],
    typeScale: allStyles.slice(0, 200),
    totalStyles: allStyles.length,
    usedFamilyCount: new Set(allStyles.map((item) => item.family.toLowerCase())).size,
    smallTextCount,
    truncated,
    scanned: limit,
    totalElements: all.length,
  };
}

// Reads the font families of stylesheets that the page itself cannot read (other origin, no CORS)
async function fetchDeclaredFamilies(sheetUrls, pageUrl) {
  const { sheets, isComplete } = await fetchStylesheets(sheetUrls, pageUrl);
  const families = new Set();
  const collect = (rules) => {
    for (const rule of rules) {
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        const family = rule.style.getPropertyValue("font-family");
        families.add(
          family
            .trim()
            .replace(/^["']|["']$/g, "")
            .toLowerCase()
        );
      } else if (rule.cssRules) {
        collect(rule.cssRules);
      }
    }
  };
  for (const { sheet } of sheets) collect(sheet.cssRules);
  return { families, complete: isComplete };
}

// Splits the font faces into those of the page and those that browser extensions injected.
// If a stylesheet stays unreadable, unknown fonts count as fonts of the page.
async function splitFaces(data, pageUrl) {
  let unknown = data.faces.filter((f) => !f.declaredByPage);
  let complete = true;
  if (unknown.length > 0 && data.unreadableSheets.length > 0) {
    const fetched = await fetchDeclaredFamilies(data.unreadableSheets, pageUrl);
    complete = fetched.complete;
    unknown = unknown.filter((f) => !fetched.families.has(f.family.toLowerCase()));
  }
  const injected = new Set(complete ? unknown : []);
  return {
    ...data,
    faces: data.faces.filter((f) => !injected.has(f)),
    injectedFaces: [...injected],
    originUnknown: !complete && unknown.length > 0,
  };
}

export function createFontsInspector(onSummaryChange) {
  const refreshBtn = document.getElementById("fonts-refresh-btn");
  const statsRow = document.getElementById("fonts-stats");
  const checksSection = document.getElementById("fonts-checks-section");
  const checksList = document.getElementById("fonts-checks-list");
  const facesSection = document.getElementById("fonts-faces-section");
  const facesCount = document.getElementById("fonts-faces-count");
  const facesList = document.getElementById("fonts-faces-list");
  const injectedSection = document.getElementById("fonts-injected-section");
  const injectedCount = document.getElementById("fonts-injected-count");
  const injectedList = document.getElementById("fonts-injected-list");
  const scaleSection = document.getElementById("fonts-scale-section");
  const scaleCount = document.getElementById("fonts-scale-count");
  const scaleList = document.getElementById("fonts-scale-list");
  const empty = createEmptyState("fonts", [
    statsRow,
    checksSection,
    facesSection,
    injectedSection,
    scaleSection,
  ]);

  const statLoaded = document.getElementById("fonts-stat-loaded");
  const statUnused = document.getElementById("fonts-stat-unused");
  const statFamilies = document.getElementById("fonts-stat-families");
  const statStyles = document.getElementById("fonts-stat-styles");

  let activeTab = null;
  let refreshSeq = 0;

  const setSummary = createSummary(
    onSummaryChange,
    () => activeTab,
    t("badgeInspect", undefined, "Inspect")
  );

  function emitSummary(data, issues = 0) {
    if (!data) return setSummary();
    if (issues > 0) {
      const text = tCount("commonCountIssues", issues, `${issues} issue`, `${issues} issues`);
      return setSummary(text, "warn");
    }
    const count = data.usedFamilyCount;
    setSummary(t("fontsFamCount", [String(count)], `${count} fam`), "info");
  }

  const highlight = (item) =>
    highlightInPage(activeTab, `[data-pb-font-id="${item.markerId}"]`, "#a855f7");

  // Returns the checks: name, note, number of findings, and the list of them
  function getChecks(data) {
    // "auto" is the default. Icon fonts often set "block" on purpose.
    const noDisplay = data.faces.filter(
      (f) => f.status === "loaded" && f.usedInDom && !f.isFromScript && f.display === "auto"
    );
    const oldFiles = findOldFontFiles(data.fontFiles);
    const fauxBold = findFauxBold(data.boldTexts, data.faces);
    const toText = (text) => ({ text });
    return [
      {
        name: t("fontsCheckDisplay", undefined, "Text while fonts load"),
        pass: t("fontsDisplayPass", undefined, "All fonts in use set font-display."),
        note: t(
          "fontsDisplayFail",
          undefined,
          "These fonts have no font-display, so their text can stay invisible for up to 3 seconds. Use swap for text."
        ),
        count: noDisplay.length,
        items: noDisplay.map((f) => toText(`${f.family} · ${f.weight} · ${f.style}`)),
      },
      {
        name: t("fontsCheckFormat", undefined, "Font format"),
        pass: t("fontsFormatPass", undefined, "No font file in an old format."),
        note: t(
          "fontsFormatFail",
          undefined,
          "These files are not in the WOFF2 format, which is smaller and works in all current browsers."
        ),
        count: oldFiles.length,
        items: oldFiles.map((url) => toText(url.split(/[?#]/)[0].split("/").pop())),
      },
      {
        name: t("fontsCheckBold", undefined, "Bold text"),
        pass: t("fontsBoldPass", undefined, "No web font needs an artificial bold style."),
        note: t(
          "fontsBoldFail",
          undefined,
          "The page has no bold file of these fonts, so the browser draws the regular letters thicker."
        ),
        count: fauxBold.length,
        items: fauxBold.map((item) => ({
          ...item,
          text: `${item.family} · ${item.weight}${item.isItalic ? " italic" : ""} · ×${item.count} · ${item.selector}`,
        })),
      },
      {
        name: t("fontsCheckFields", undefined, "Text size of form fields"),
        pass: t("fontsFieldsPass", undefined, "No visible field has text below 16px."),
        note: t(
          "fontsFieldsFail",
          undefined,
          "iPhones zoom in when a person selects a field with text below 16px. The sizes are for the current window width."
        ),
        count: data.smallFieldCount,
        items: data.smallFields.map((item) => ({
          ...item,
          text: `${item.selector} · ${item.fontSize}`,
        })),
      },
    ];
  }

  function makeCheckRow({ name, pass, note, count, items }) {
    if (count === 0) return makeStaticRow({ name, badges: makeStatusBadge("pass"), meta: pass });
    const list = makeElementList(
      items.slice(0, MAX_LISTED),
      (item) => item.text,
      highlight,
      (item) => Boolean(item.markerId)
    );
    const row = makeDetailsRow({ name, badges: makeBadge(String(count), "warn"), meta: note }, [
      list,
    ]);
    if (count > MAX_LISTED)
      row.lastElementChild.append(makeNote(cappedListText(MAX_LISTED, count)));
    row.open = true;
    return row;
  }

  function makeFaceRow(f, truncated) {
    const badges = [];
    if (f.status === "loaded") {
      badges.push(makeBadge(t("fontsStatusLoaded", undefined, "loaded"), "ok"));
    } else if (f.status === "error") {
      badges.push(makeBadge(t("fontsStatusError", undefined, "error"), "err"));
    } else {
      badges.push(makeBadge(t("fontsStatusUnloaded", undefined, "unloaded"), "muted"));
    }
    if (f.status === "loaded" && !f.usedInDom && !truncated) {
      badges.push(makeBadge(t("fontsStatusUnused", undefined, "unused?"), "warn"));
    }
    const parts = [
      t("fontsWeight", [String(f.weight)], `weight: ${f.weight}`),
      t("fontsStyle", [String(f.style)], `style: ${f.style}`),
    ];
    if (f.display && f.display !== "auto") parts.push(`font-display: ${f.display}`);
    if (f.subsets > 1) {
      parts.push(t("fontsSubsets", [String(f.subsets)], `${f.subsets} subsets`));
    }
    return makeStaticRow({ name: f.family, badges, meta: parts.join(" · ") });
  }

  function render(data) {
    const checks = data ? getChecks(data) : [];
    emitSummary(data, checks.filter((check) => check.count > 0).length);

    if (!isHttpUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      empty.showUnavailable(
        t(
          "fontsOpenPage",
          undefined,
          "Open an http:// or https:// page to inspect fonts and typography."
        )
      );
      return;
    }
    refreshBtn.disabled = false;

    if (!data) {
      empty.show(
        t("emptyReadyInspect", undefined, "Ready to inspect"),
        t("fontsReadyDetail", undefined, "Click Refresh to inspect loaded fonts and type scale.")
      );
      return;
    }

    const loadedFaces = data.faces.filter((f) => f.status === "loaded").length;
    const unusedFaces = data.truncated
      ? data.faces.filter((f) => f.status !== "loaded").length
      : data.faces.filter((f) => f.status !== "loaded" || !f.usedInDom).length;

    empty.hide();
    statsRow.hidden = false;
    checksSection.hidden = false;
    facesSection.hidden = false;
    scaleSection.hidden = false;
    checksList.replaceChildren(...checks.map(makeCheckRow));

    statLoaded.textContent = String(loadedFaces);
    statUnused.textContent = String(unusedFaces);
    statFamilies.textContent = String(data.usedFamilyCount);
    statStyles.textContent = String(data.totalStyles);

    // Webfonts list
    facesCount.textContent = String(data.faces.length);
    facesList.replaceChildren(...data.faces.map((face) => makeFaceRow(face, data.truncated)));
    if (data.faces.length === 0) {
      facesList.append(
        makeNoMatches(
          t("fontsNoneDeclared", undefined, "No @font-face webfonts declared (using system fonts).")
        )
      );
    }
    if (data.originUnknown) {
      facesList.append(
        makeNote(
          t(
            "fontsOriginUnknown",
            undefined,
            "Some stylesheets could not be read. This list can include fonts from browser extensions."
          )
        )
      );
    }

    // Fonts that are not part of the page
    injectedSection.hidden = data.injectedFaces.length === 0;
    injectedCount.textContent = String(data.injectedFaces.length);
    injectedList.replaceChildren(...data.injectedFaces.map((f) => makeFaceRow(f, data.truncated)));

    // Type scale breakdown
    scaleCount.textContent = String(data.totalStyles);
    scaleList.replaceChildren(...data.typeScale.map(makeScaleRow));
    if (data.typeScale.length === 0) {
      scaleList.append(
        makeNoMatches(t("fontsNoTextStyles", undefined, "No visible text styles found."))
      );
    }
    if (data.totalStyles > data.typeScale.length) {
      scaleList.append(makeNote(cappedListText(data.typeScale.length, data.totalStyles)));
    }
    if (data.truncated) {
      scaleList.append(makeNote(partialScanText(data.scanned, data.totalElements)));
    }
  }

  function makeScaleRow(item) {
    const badges = [makeBadge(`w${item.weight}`, "muted"), makeBadge(`×${item.count}`, "info")];
    if (item.small) badges.push(makeBadge("<12px", "warn"));
    return makeStaticRow({
      name: `${item.family} · ${item.fontSize} / ${item.lineHeight}`,
      badges,
      meta: `"${item.sample}"`,
    });
  }

  async function refresh() {
    const seq = ++refreshSeq;
    const tab = activeTab;
    if (!isHttpUrl(activeTab?.url)) {
      render(null);
      return;
    }
    try {
      await injectPageHelpers(tab);
      const result = await runInPage(tab, collectTypographyData);
      const data = result ? await splitFaces(result, tab.url) : null;
      if (seq === refreshSeq) render(data);
    } catch (err) {
      if (seq !== refreshSeq) return;
      console.error("Failed to inspect typography:", err);
      empty.showError(t("fontsInspectFailed", undefined, "Unable to inspect fonts"), err);
      emitSummary(null);
    }
  }

  async function load(tab) {
    refreshSeq++;
    activeTab = tab ?? null;
    render(null);
  }

  refreshBtn.addEventListener("click", () => refresh());

  return { load, refresh };
}
