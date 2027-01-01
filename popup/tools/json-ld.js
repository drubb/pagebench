// Shows the content of JSON-LD blocks (structured data) for the Meta & Social tool.
import { formatBytes, isDevelopmentHostname, t, tCount } from "./shared.js";
import {
  cappedListText,
  copyWithFeedback,
  makeBadge,
  makeDetailsRow,
  makeEl,
  makeNote,
  makePre,
} from "./ui.js";

const MAX_TEXT_LENGTH = 300;
const MAX_NAME_LENGTH = 80;
const MAX_ENTRIES = 200;
// Groups below this level, and lists with more items, are closed at first
const OPEN_LEVELS = 3;
const OPEN_ITEMS = 5;

// Properties of schema.org that take a URL. Others, such as "license", also take text.
const URL_PROPERTIES = new Set([
  "contentUrl",
  "downloadUrl",
  "embedUrl",
  "image",
  "installUrl",
  "item",
  "logo",
  "mainEntityOfPage",
  "sameAs",
  "target",
  "thumbnailUrl",
  "url",
  "urlTemplate",
]);

const isObject = (value) => typeof value === "object" && value !== null;
const toList = (value) => (Array.isArray(value) ? value : [value]);
const shorten = (text, length) => (text.length > length ? `${text.slice(0, length)}…` : text);

// The things that a block describes: one object, a list, or the content of "@graph"
export function getEntities(data) {
  return toList(data)
    .flatMap((node) => (Array.isArray(node?.["@graph"]) ? node["@graph"] : [node]))
    .filter(isObject);
}

export function getTypeLabel(node) {
  return toList(node["@type"] ?? [])
    .map((type) => String(type).replace(/^https?:\/\/schema\.org\//, ""))
    .join(" + ");
}

function getName(node) {
  const name = toList(node.name ?? node.headline)[0];
  return typeof name === "string" ? shorten(name, MAX_NAME_LENGTH) : "";
}

const describe = (node) => [getTypeLabel(node), getName(node)].filter(Boolean).join(" · ");

// An object that has only an "@id" refers to another object with the same ID
const isReference = (value) =>
  isObject(value) && typeof value["@id"] === "string" && Object.keys(value).length === 1;

function parseUrl(url, base) {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
}

const withoutWww = (hostname) => hostname.replace(/^www\./, "");

// Finds the targets of all references and the problems in the values. The result has:
// - getTarget(id): type and name of the object with this ID
// - getWarning(property, value): "local", "relative", "missing" or ""
// - countWarnings(value): number of warnings in an object or list
export function analyzeBlocks(blocks, pageUrl, baseUrl = pageUrl) {
  const page = parseUrl(pageUrl);
  const isLocalPage = isDevelopmentHostname(page?.hostname);
  const hasUnreadable = blocks.some(({ data }) => data === undefined);
  const resolveId = (id) => parseUrl(id, baseUrl)?.href ?? id;

  const targets = new Map();
  const visit = (value) => {
    if (!isObject(value)) return;
    if (typeof value["@id"] === "string" && !isReference(value)) {
      const id = resolveId(value["@id"]);
      targets.set(id, targets.get(id) || describe(value));
    }
    for (const child of Object.values(value)) visit(child);
  };
  for (const { data } of blocks) visit(data);

  // On a local or development page, such addresses are normal
  const isLocalAddress = (text) =>
    !isLocalPage &&
    /^(?:https?:)?\/\/\S+$/i.test(text) &&
    isDevelopmentHostname(parseUrl(text, pageUrl)?.hostname);

  // IDs of other sites, and IDs without a fragment, can name a thing that is not on this page
  const isMissing = (id) => {
    const url = parseUrl(id, baseUrl);
    return (
      !hasUnreadable &&
      Boolean(page && url?.hash) &&
      withoutWww(url.hostname) === withoutWww(page.hostname) &&
      !targets.has(url.href)
    );
  };

  const getWarning = (property, value) => {
    const isId = isReference(value);
    const text = isId ? value["@id"] : value;
    if (typeof text !== "string" || !text.trim()) return "";
    if (isLocalAddress(text.trim())) return "local";
    if (isId) return isMissing(text) ? "missing" : "";
    const isRelative = URL_PROPERTIES.has(property) && !/^[a-z][a-z\d+.-]*:/i.test(text.trim());
    return isRelative ? "relative" : "";
  };

  const counts = new WeakMap();
  const countWarnings = (value, property = "") => {
    if (!isObject(value) || isReference(value)) return getWarning(property, value) ? 1 : 0;
    if (!counts.has(value)) {
      let count = 0;
      for (const [key, child] of Object.entries(value)) {
        if (key !== "@context")
          count += countWarnings(child, Array.isArray(value) ? property : key);
      }
      counts.set(value, count);
    }
    return counts.get(value);
  };
  // The groups ask for the counts without a property, so count from the top first
  for (const { data } of blocks) countWarnings(data);

  return { getTarget: (id) => targets.get(resolveId(id)) || "", getWarning, countWarnings };
}

const formatValue = (value) =>
  typeof value === "string" ? shorten(value, MAX_TEXT_LENGTH) || '""' : String(value);

function makeWarningBadge(warning) {
  const text = {
    local: t("metaLdLocalAddress", undefined, "Local or development address"),
    relative: t("metaLdNotAbsolute", undefined, "Not an absolute URL"),
    missing: t("metaLdMissingId", undefined, "No entry with this @id"),
  }[warning];
  return makeBadge(text, "warn");
}

const makeCountBadges = (count) =>
  count > 0 ? [makeBadge(t("metaLdWarnings", [String(count)], `Warnings: ${count}`), "warn")] : [];

// values: texts and badges
function makeRow(key, ...values) {
  const cell = makeEl("div", "ld-values");
  cell.append(
    ...values.map((value) => (typeof value === "string" ? makeEl("span", "", value) : value))
  );
  const row = makeEl("div", "ld-row");
  row.append(makeEl("span", "ld-key", key), cell);
  return row;
}

// Fills the group when it opens for the first time, because blocks can be very large
function makeGroup(key, hint, warnings, isOpen, fill) {
  const summary = makeEl("summary");
  summary.append(
    makeEl("span", "ld-key", key),
    makeEl("span", "ld-hint", hint),
    ...makeCountBadges(warnings)
  );
  const box = makeEl("div", "ld-group");
  const details = makeEl("details");
  details.append(summary, box);
  const fillOnce = () => {
    if (box.childElementCount === 0) box.append(...fill());
  };
  if (isOpen) {
    details.open = true;
    fillOnce();
  }
  details.addEventListener("toggle", fillOnce);
  return details;
}

// property: name of the property that contains the list, if the entries are list items
function makeEntries(entries, analysis, level, property) {
  const rows = entries
    .slice(0, MAX_ENTRIES)
    .map(([key, value]) => makeEntry(key, value, analysis, level, property));
  if (entries.length > MAX_ENTRIES) {
    rows.push(makeNote(cappedListText(MAX_ENTRIES, entries.length)));
  }
  return rows;
}

// The type is in the title of the group, and the context is always the same address
function makeProperties(node, analysis, level) {
  const entries = Object.entries(node).filter(
    ([key, value]) =>
      key !== "@type" && !(key === "@context" && /^https?:\/\/schema\.org\/?$/.test(value))
  );
  if (entries.length === 0) {
    return [makeNote(t("metaLdNoProperties", undefined, "No properties"))];
  }
  return makeEntries(entries, analysis, level);
}

function makeEntry(key, value, analysis, level, property = key) {
  const withWarning = (item, ...texts) => {
    const warning = analysis.getWarning(property, item);
    return warning ? [...texts, makeWarningBadge(warning)] : texts;
  };
  if (!isObject(value)) return makeRow(key, ...withWarning(value, formatValue(value)));
  const isOpen = level < OPEN_LEVELS;

  if (Array.isArray(value)) {
    if (value.length <= OPEN_ITEMS && !value.some(isObject)) {
      const values = value.flatMap((item) => withWarning(item, formatValue(item)));
      return makeRow(key, ...(value.length > 0 ? values : ["[]"]));
    }
    const hint = tCount(
      "commonCountItems",
      value.length,
      `${value.length} item`,
      `${value.length} items`
    );
    const warnings = analysis.countWarnings(value);
    return makeGroup(key, hint, warnings, isOpen && value.length <= OPEN_ITEMS, () =>
      makeEntries(
        value.map((item, index) => [String(index + 1), item]),
        analysis,
        level + 1,
        property
      )
    );
  }

  if (isReference(value)) {
    const id = value["@id"];
    const target = analysis.getTarget(id);
    return makeRow(key, ...withWarning(value, id, ...(target ? [`→ ${target}`] : [])));
  }
  return makeGroup(key, describe(value), analysis.countWarnings(value), isOpen, () =>
    makeProperties(value, analysis, level + 1)
  );
}

function makeCopyButton(data) {
  const label = t("btnCopyJson", undefined, "Copy JSON");
  const button = makeEl("button", "storage-copy-btn", label);
  button.type = "button";
  button.addEventListener("click", () => copyWithFeedback(button, JSON.stringify(data, null, 2)));
  const bar = makeEl("div", "ld-actions");
  bar.append(button);
  return bar;
}

// block: valid, wrapped, data, error, size, and for invalid JSON the source
export function makeJsonLdRow(block, index, analysis) {
  const label = t("metaBlockLabel", [String(index + 1)], `Block #${index + 1}`);
  const size = formatBytes(block.size);
  if (block.data === undefined) {
    const invalid = t("metaInvalidJson", undefined, "Invalid JSON");
    const head = {
      name: label,
      badges: makeBadge(invalid, "err"),
      meta: [block.error || invalid, size].join(" · "),
    };
    return makeDetailsRow(head, [makePre(block.source)]);
  }

  const entities = getEntities(block.data);
  const types = entities.map(getTypeLabel).filter(Boolean).join(", ");
  const names = [...new Set(entities.map(getName).filter(Boolean))].slice(0, OPEN_ITEMS);
  const badge = block.wrapped
    ? makeBadge(
        t("metaWrappedJson", undefined, "Invalid JSON: remove the CDATA or comment wrapper"),
        "warn"
      )
    : makeBadge(t("metaValidJson", undefined, "Valid JSON"), "ok");
  const head = {
    name: `${label} · ${types || t("commonUnknown", undefined, "Unknown")}`,
    badges: [badge, ...makeCountBadges(analysis.countWarnings(block.data))],
    meta: [...names, size].join(" · "),
  };

  const tree = makeEl("div", "ld-tree");
  if (entities.length === 1) {
    tree.append(...makeProperties(entities[0], analysis, 0));
  } else {
    const isOpen = entities.length <= OPEN_ITEMS;
    for (const entity of entities.slice(0, MAX_ENTRIES)) {
      const title = getTypeLabel(entity) || t("commonUnknown", undefined, "Unknown");
      const fill = () => makeProperties(entity, analysis, 1);
      const warnings = analysis.countWarnings(entity);
      tree.append(makeGroup(title, getName(entity), warnings, isOpen, fill));
    }
    if (entities.length > MAX_ENTRIES) {
      tree.append(makeNote(cappedListText(MAX_ENTRIES, entities.length)));
    }
  }
  return makeDetailsRow(head, [makeCopyButton(block.data), tree]);
}
