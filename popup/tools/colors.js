// Colors & CSS Variables Audit tool UI module
// Extracts computed colors (ranked by usage) and :root CSS custom properties on the active tab.
import { isInjectableUrl, runInPage, t, tCount } from "./shared.js";
import {
  cappedListText,
  makeBadge,
  makeEl,
  makeListItem,
  makeNoMatches,
  makeNote,
  makeSwatch,
  partialScanText,
} from "./ui.js";

const MAX_ROWS = 200;

// Executed inside active tab's top frame
function collectColorsAndVars() {
  const SKIP = new Set([
    "SCRIPT",
    "STYLE",
    "META",
    "LINK",
    "HEAD",
    "TITLE",
    "NOSCRIPT",
    "TEMPLATE",
  ]);

  let probeCtx = null;
  const resolveModernColor = (raw) => {
    try {
      if (!probeCtx) {
        const c = document.createElement("canvas");
        c.width = 1;
        c.height = 1;
        probeCtx = c.getContext("2d", { willReadFrequently: true });
      }
      if (!probeCtx) return null;
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = "rgba(0, 0, 0, 0)";
      probeCtx.fillStyle = raw;
      probeCtx.fillRect(0, 0, 1, 1);
      const [rawR, rawG, rawB, aByte] = probeCtx.getImageData(0, 0, 1, 1).data;
      const a = Math.round((aByte / 255) * 100) / 100;
      if (a <= 0.01) return null;
      // Resolve opaque sRGB channels separately to avoid 8-bit premultiplied-alpha rounding error
      if (aByte < 255) {
        probeCtx.clearRect(0, 0, 1, 1);
        probeCtx.fillStyle = "rgba(0, 0, 0, 0)";
        probeCtx.fillStyle = `rgb(from ${raw} r g b / 1)`;
        probeCtx.fillRect(0, 0, 1, 1);
        const [opR, opG, opB, opA] = probeCtx.getImageData(0, 0, 1, 1).data;
        if (opA === 255) {
          return { r: opR, g: opG, b: opB, a };
        }
      }
      return { r: rawR, g: rawG, b: rawB, a };
    } catch {
      return null;
    }
  };

  const parseColor = (raw) => {
    if (!raw || raw === "transparent" || raw === "none" || raw === "inherit") return null;
    const trimmed = raw.trim();
    let r;
    let g;
    let b;
    let a;
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i.exec(
      trimmed
    );
    if (m) {
      r = Math.min(255, Math.max(0, Math.round(Number(m[1]))));
      g = Math.min(255, Math.max(0, Math.round(Number(m[2]))));
      b = Math.min(255, Math.max(0, Math.round(Number(m[3]))));
      a = m[4] !== undefined ? Number(m[4]) : 1;
    } else if (/^(?:oklch|oklab|lab|lch|color|color-mix|hsla?)\(/i.test(trimmed)) {
      const converted = resolveModernColor(trimmed);
      if (!converted) return null;
      ({ r, g, b, a } = converted);
    } else {
      return null;
    }
    if (!Number.isFinite(a) || a <= 0.01) return null;
    const hex = `#${[r, g, b]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()}`;
    return {
      key: a < 0.99 ? `${hex} (${Math.round(a * 100)}%)` : hex,
      hex,
      css: a < 0.99 ? `rgba(${r}, ${g}, ${b}, ${Math.round(a * 100) / 100})` : hex,
      alpha: Math.round(a * 100) / 100,
    };
  };

  const colorMap = new Map();
  const recordColor = (raw, role) => {
    const c = parseColor(raw);
    if (!c) return;
    let entry = colorMap.get(c.key);
    if (!entry) {
      entry = {
        label: c.key,
        hex: c.hex,
        css: c.css,
        count: 0,
        text: 0,
        bg: 0,
        border: 0,
      };
      colorMap.set(c.key, entry);
    }
    entry.count++;
    entry[role]++;
  };

  const all = document.querySelectorAll("*");
  const limit = Math.min(all.length, 10000);
  for (let i = 0; i < limit; i++) {
    const el = all[i];
    if (SKIP.has(el.tagName)) continue;
    const st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    recordColor(st.color, "text");
    recordColor(st.backgroundColor, "bg");
    if (Number.parseFloat(st.borderTopWidth) > 0) {
      recordColor(st.borderTopColor, "border");
    }
  }

  const colors = Array.from(colorMap.values()).sort((a, b) => b.count - a.count);

  // Collect :root / html CSS custom properties (including @import and adoptedStyleSheets)
  const varNames = new Set();
  const visitedSheets = new Set();
  let blockedSheets = 0;

  // Variables that a rule uses without a fallback: { name, selector, elements to check }
  const declaredAnywhere = new Set();
  const uses = [];

  // Names of the var() calls in a declaration block that have no fallback and are not part of the
  // fallback of another var(). Definitions of other variables do not count as a use.
  const getRequiredVars = (cssText) => {
    const names = new Set();
    let start = 0;
    let depth = 0;
    let quote = "";
    const readDeclaration = (declaration) => {
      if (/^\s*--/.test(declaration)) return;
      const text = declaration.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
      const pattern = /var\(\s*(--[^\s,)]+)\s*([,)])/g;
      for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
        if (match[2] === ")") {
          names.add(match[1]);
          continue;
        }
        // Skip the fallback
        let open = 1;
        let i = pattern.lastIndex;
        for (; i < text.length && open > 0; i++) {
          if (text[i] === "(") open++;
          else if (text[i] === ")") open--;
        }
        pattern.lastIndex = i;
      }
    };
    for (let i = 0; i <= cssText.length; i++) {
      const char = cssText[i] ?? ";";
      if (quote) {
        if (char === quote && cssText[i - 1] !== "\\") quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (char === ";" && depth <= 0) {
        readDeclaration(cssText.slice(start, i));
        start = i + 1;
      }
    }
    return names;
  };

  const readStyleRule = (rule, isActive) => {
    for (let i = 0; i < rule.style.length; i++) {
      if (rule.style[i].startsWith("--")) declaredAnywhere.add(rule.style[i]);
    }
    // The selector of a nested rule depends on its parent
    if (!isActive || rule.parentRule?.selectorText || !rule.style.cssText.includes("var(")) return;
    const pseudo = /^([^,]*?)::?(before|after)$/i.exec(rule.selectorText);
    for (const name of getRequiredVars(rule.style.cssText)) {
      uses.push({
        name,
        label: rule.selectorText,
        selector: pseudo ? pseudo[1] || "*" : rule.selectorText,
        pseudo: pseudo ? `::${pseudo[2]}` : null,
      });
    }
  };

  // false for the content of rules that do not apply now, or where nobody can tell
  const isActiveGroup = (rule) => {
    if (rule instanceof CSSMediaRule) return window.matchMedia(rule.conditionText).matches;
    if (rule instanceof CSSSupportsRule) return CSS.supports(rule.conditionText);
    return rule instanceof CSSLayerBlockRule;
  };

  const collectRules = (rules, isActive = true) => {
    if (!rules) return;
    for (const rule of rules) {
      try {
        if (rule.type === 1) readStyleRule(rule, isActive);
        if (rule.type === 1 && rule.selectorText) {
          const sel = rule.selectorText.trim();
          if (sel === ":root" || sel === "html" || /(^|,)\s*(:root|html)\s*(,|$)/.test(sel)) {
            const style = rule.style;
            for (let i = 0; i < style.length; i++) {
              const prop = style[i];
              if (prop.startsWith("--")) varNames.add(prop);
            }
          }
        } else if (rule.type === 3 && rule.styleSheet) {
          visitSheet(rule.styleSheet);
        } else if (rule.cssRules) {
          collectRules(rule.cssRules, isActive && isActiveGroup(rule));
        }
      } catch {
        // Ignore restricted rules
      }
    }
  };

  const visitSheet = (sheet) => {
    if (!sheet || visitedSheets.has(sheet)) return;
    visitedSheets.add(sheet);
    try {
      collectRules(sheet.cssRules);
    } catch {
      blockedSheets++;
    }
  };

  for (const sheet of document.styleSheets) {
    visitSheet(sheet);
  }
  if (Array.isArray(document.adoptedStyleSheets)) {
    for (const sheet of document.adoptedStyleSheets) {
      visitSheet(sheet);
    }
  }

  const inlineStyle = document.documentElement.style;
  for (let i = 0; i < inlineStyle.length; i++) {
    const prop = inlineStyle[i];
    if (prop.startsWith("--")) varNames.add(prop);
  }

  const rootComputed = window.getComputedStyle(document.documentElement);

  const undefinedVars = new Map();
  const addUndefined = (name, label) => {
    if (!undefinedVars.has(name)) undefinedVars.set(name, new Set());
    undefinedVars.get(name).add(label);
  };
  const isUnknown = (name) => !declaredAnywhere.has(name) && !rootComputed.getPropertyValue(name);
  const inlineElements = document.querySelectorAll('[style*="--"]');
  for (const el of inlineElements) {
    for (const prop of el.style ?? []) if (prop.startsWith("--")) declaredAnywhere.add(prop);
  }
  for (const el of inlineElements) {
    for (const name of getRequiredVars(el.getAttribute("style"))) {
      const isMissing = isUnknown(name) && !window.getComputedStyle(el).getPropertyValue(name);
      if (isMissing) addUndefined(name, `<${el.localName} style>`);
    }
  }
  const openUses = uses.filter(({ name }) => isUnknown(name));
  for (const { name, label, selector, pseudo } of openUses.slice(0, 1000)) {
    try {
      // A script or a stylesheet that is not readable can define the variable on the elements
      const elements = Array.from(document.querySelectorAll(selector)).slice(0, 30);
      const isMissing = (el) => !window.getComputedStyle(el, pseudo).getPropertyValue(name);
      if (elements.length > 0 && elements.every(isMissing)) addUndefined(name, label);
    } catch {
      // Selector that only the stylesheet can use
    }
  }
  const vars = Array.from(varNames)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const value = rootComputed.getPropertyValue(name).trim();
      const isColor =
        /^#[0-9a-f]{3,8}$/i.test(value) ||
        /^(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix|color)\(/i.test(value) ||
        /^(?:white|black|red|blue|green|gray|grey|orange|yellow|purple|pink|cyan|teal|navy|indigo|transparent)$/i.test(
          value
        );
      return { name, value, isColor };
    });

  return {
    colors,
    totalUniqueColors: colorMap.size,
    undefinedVars: Array.from(undefinedVars, ([name, places]) => ({
      name,
      count: places.size,
      places: Array.from(places).slice(0, 3),
    })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    vars,
    totalVars: varNames.size,
    blockedSheets,
    scanned: limit,
    totalElements: all.length,
  };
}

export function createColorsAudit(onSummaryChange, { announce }) {
  const summaryEl = document.getElementById("colors-summary");
  const countColorsEl = document.getElementById("colors-count-colors");
  const countVarsEl = document.getElementById("colors-count-vars");
  const topSwatchEl = document.getElementById("colors-top-swatch");
  const tabColorsBtn = document.getElementById("colors-tab-colors");
  const tabVarsBtn = document.getElementById("colors-tab-vars");
  const listEl = document.getElementById("colors-list");
  const filterInput = document.getElementById("colors-filter");
  const refreshBtn = document.getElementById("btn-colors-refresh");
  const emptyEl = document.getElementById("colors-empty");
  const contentWrap = document.getElementById("colors-content");

  let activeTab = null;
  let currentSubTab = "colors";
  let lastData = null;

  function showEmpty(msg, badgeLabel = "—") {
    contentWrap.hidden = true;
    emptyEl.hidden = false;
    emptyEl.textContent = msg;
    onSummaryChange(badgeLabel, "muted");
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      announce(t("colorsCopied", [text], `Copied ${text}.`));
    } catch {
      announce(t("colorsCopyFailed", undefined, "Clipboard copy failed."));
    }
  }

  // name: the text in front of the row, swatch: its color, copy: what a click copies
  function makeCopyRow({ name, swatch, copy, badges, meta }) {
    const title = makeEl("span", "pl-cat-name");
    if (swatch) title.append(swatch);
    title.append(makeEl("span", "detail-title", name));
    const li = makeListItem({ title, badges, meta, onClick: () => copyText(copy) });
    li.firstElementChild.title = t("colorsClickCopy", [copy], `Click to copy ${copy}`);
    return li;
  }

  function makeColorRow(c) {
    const parts = [];
    if (c.bg > 0) parts.push(t("colorsRoleBg", [String(c.bg)], `bg: ${c.bg}`));
    if (c.text > 0) parts.push(t("colorsRoleText", [String(c.text)], `text: ${c.text}`));
    if (c.border > 0) parts.push(t("colorsRoleBorder", [String(c.border)], `border: ${c.border}`));
    return makeCopyRow({
      name: c.label,
      swatch: makeSwatch(c.css, 14),
      copy: c.css,
      badges: makeBadge(`${c.count}×`, "muted"),
      meta: parts.join(" · "),
    });
  }

  function makeVarRow(v) {
    const row = makeCopyRow({
      name: v.name,
      swatch: v.isColor && CSS.supports("color", v.value) ? makeSwatch(v.value, 13) : null,
      copy: `var(${v.name})`,
      meta: v.value || t("commonEmpty", undefined, "(empty)"),
    });
    row.querySelector(".detail-meta").style.wordBreak = "break-all";
    return row;
  }

  function makeUndefinedRow({ name, count, places }) {
    const more = count > places.length ? ` … (${count})` : "";
    return makeCopyRow({
      name,
      copy: name,
      badges: makeBadge(t("colorsVarUndefined", undefined, "Not defined"), "warn"),
      meta: t(
        "colorsVarUsedIn",
        [places.join(" | ") + more],
        `Used without a fallback in: ${places.join(" | ") + more}`
      ),
    });
  }

  function getNoVarsText() {
    if (lastData.vars.length > 0) {
      return t("colorsNoVarMatches", undefined, "No matching variables.");
    }
    return lastData.blockedSheets > 0
      ? t(
          "colorsNoVarsBlocked",
          undefined,
          "No accessible :root CSS variables (some cross-origin sheets are restricted)."
        )
      : t("colorsNoVars", undefined, "No :root CSS custom properties found.");
  }

  function render() {
    if (!lastData) return;
    const q = (filterInput.value || "").trim().toLowerCase();
    const matches = (...texts) => !q || texts.some((text) => text.toLowerCase().includes(q));

    const isColors = currentSubTab === "colors";
    const filtered = isColors
      ? lastData.colors.filter((c) => matches(c.label, c.hex))
      : lastData.vars.filter((v) => matches(v.name, v.value));

    const rows = filtered.slice(0, MAX_ROWS).map(isColors ? makeColorRow : makeVarRow);
    const missing = isColors ? [] : lastData.undefinedVars.filter((v) => matches(v.name));
    rows.unshift(...missing.map(makeUndefinedRow));
    if (rows.length === 0) {
      const text = isColors
        ? t("colorsNoMatches", undefined, "No matching colors.")
        : getNoVarsText();
      rows.push(makeNoMatches(text, "li"));
    } else if (filtered.length > MAX_ROWS) {
      rows.push(makeNote(cappedListText(MAX_ROWS, filtered.length), "li"));
    }
    listEl.replaceChildren(...rows);
  }

  function setSubTab(tab) {
    currentSubTab = tab;
    const isColors = tab === "colors";
    tabColorsBtn.classList.toggle("is-active", isColors);
    tabColorsBtn.setAttribute("aria-selected", String(isColors));
    tabVarsBtn.classList.toggle("is-active", !isColors);
    tabVarsBtn.setAttribute("aria-selected", String(!isColors));
    render();
  }

  function showUnavailable() {
    showEmpty(
      t(
        "colorsOpenPage",
        undefined,
        "Open an http/https webpage to inspect colors and CSS variables."
      ),
      t("badgeNA", undefined, "N/A")
    );
  }

  async function scan() {
    if (!isInjectableUrl(activeTab?.url)) {
      refreshBtn.disabled = true;
      showUnavailable();
      return;
    }
    refreshBtn.disabled = false;

    try {
      const data = await runInPage(activeTab, collectColorsAndVars);
      if (!data) {
        showEmpty(t("colorsReadFailed", undefined, "Could not read styles from this page."));
        return;
      }

      lastData = data;
      emptyEl.hidden = true;
      contentWrap.hidden = false;

      countColorsEl.textContent = String(data.totalUniqueColors);
      countVarsEl.textContent = String(data.totalVars);
      if (data.colors[0] && CSS.supports("color", data.colors[0].css)) {
        topSwatchEl.textContent = data.colors[0].hex;
        topSwatchEl.style.borderBottom = `3px solid ${data.colors[0].css}`;
      } else {
        topSwatchEl.textContent = "—";
        topSwatchEl.style.borderBottom = "";
      }

      summaryEl.textContent =
        data.blockedSheets > 0
          ? t(
              data.blockedSheets === 1 ? "colorsSummaryBlockedOne" : "colorsSummaryBlockedMany",
              [String(data.totalUniqueColors), String(data.totalVars), String(data.blockedSheets)],
              `Unique colors: ${data.totalUniqueColors} · :root vars: ${data.totalVars} (${data.blockedSheets} cross-origin sheet${data.blockedSheets === 1 ? "" : "s"} skipped).`
            )
          : t(
              "colorsSummary",
              [String(data.totalUniqueColors), String(data.totalVars)],
              `Unique colors: ${data.totalUniqueColors} · :root custom properties: ${data.totalVars}. Click any row to copy.`
            );

      if (data.scanned < data.totalElements) {
        summaryEl.textContent += ` ${partialScanText(data.scanned, data.totalElements)}`;
      }

      const missing = data.undefinedVars.length;
      if (missing > 0) {
        const text = t(
          "colorsUndefinedCount",
          [String(missing)],
          `Variables without a definition: ${missing} (see CSS Vars).`
        );
        summaryEl.textContent += ` ${text}`;
        onSummaryChange(
          tCount("commonCountIssues", missing, `${missing} issue`, `${missing} issues`),
          "warn"
        );
      } else {
        onSummaryChange(`${data.totalUniqueColors} / ${data.totalVars}`, "info");
      }
      render();
    } catch (err) {
      console.error("Colors audit failed:", err);
      showEmpty(t("colorsInspectFailed", undefined, "Unable to inspect colors on this page."));
    }
  }

  tabColorsBtn.addEventListener("click", () => setSubTab("colors"));
  tabVarsBtn.addEventListener("click", () => setSubTab("vars"));
  filterInput.addEventListener("input", () => render());
  refreshBtn.addEventListener("click", () => scan());

  return {
    async load(tab) {
      activeTab = tab;
      lastData = null;
      refreshBtn.disabled = !isInjectableUrl(activeTab?.url);
      if (refreshBtn.disabled) showUnavailable();
      else onSummaryChange(t("badgeInspect", undefined, "Inspect"), "muted");
    },
    refresh: scan,
  };
}
