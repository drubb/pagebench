// Finds invalid HTML markup. Chrome repairs most errors while it reads a page, so checkMarkup()
// reads the HTML source. findNestingErrors() finds the errors that Chrome keeps in the live page.

import { injectPageHelpers, loadCapturedResponse, runInPage } from "./shared.js";

const MAX_SOURCE_LENGTH = 5_000_000;
const SOURCE_TIMEOUT_MS = 10_000;

const toSet = (names) => new Set(names.split(" "));

const VOID_TAGS = toSet(
  "area base basefont bgsound br col embed frame hr img input keygen link meta param source track wbr"
);
// Their content is text. With JavaScript, noscript belongs to this group too.
const RAW_TEXT_TAGS = toSet("script style textarea title xmp iframe noembed noframes noscript");
const OPTIONAL_END_TAGS = toSet(
  "html head body li dt dd p rb rt rtc rp optgroup option colgroup caption thead tbody tfoot tr td th"
);
const HEAD_TAGS = toSet(
  "base basefont bgsound link meta title noscript noframes style script template"
);
const DOCUMENT_TAGS = toSet("html head body");
const P_TAG = toSet("p");
const TEMPLATE_TAG = toSet("template");
const HEADING_TAGS = toSet("h1 h2 h3 h4 h5 h6");
// Tags that end an open paragraph
const BLOCK_TAGS = toSet(
  "address article aside blockquote center details dialog dir div dl fieldset figcaption figure " +
    "footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search section " +
    "summary table ul"
);
const TABLE_TAGS = toSet("caption col colgroup table tbody td tfoot th thead tr");
const TABLE_PARTS = toSet("caption col colgroup tbody td tfoot th thead tr");
const TABLE_PARENTS = toSet("table tbody tfoot thead tr");
// Tags that end other open elements, and the elements that limit the search for them
const LIST_LIMITS = toSet("ul ol menu dir dl table td th caption template object button");
const TABLE_LIMITS = toSet("table template");
const ROW_LIMITS = toSet("table template tr");
const SELECT_LIMITS = toSet("select datalist template");
const RUBY_LIMITS = toSet("ruby template");
const PARAGRAPH_LIMITS = toSet("table td th caption template object button marquee applet");
const TABLE_GROUPS = toSet("caption colgroup tbody td tfoot th thead tr");
const IMPLIED_ENDS = {
  li: [toSet("li"), LIST_LIMITS],
  dt: [toSet("dt dd"), LIST_LIMITS],
  dd: [toSet("dt dd"), LIST_LIMITS],
  option: [toSet("option"), SELECT_LIMITS],
  optgroup: [toSet("option optgroup"), SELECT_LIMITS],
  rt: [toSet("rb rt rp"), RUBY_LIMITS],
  rp: [toSet("rb rt rp"), RUBY_LIMITS],
  td: [toSet("td th"), ROW_LIMITS],
  th: [toSet("td th"), ROW_LIMITS],
  tr: [toSet("caption colgroup td th tr"), TABLE_LIMITS],
  thead: [TABLE_GROUPS, TABLE_LIMITS],
  tbody: [TABLE_GROUPS, TABLE_LIMITS],
  tfoot: [TABLE_GROUPS, TABLE_LIMITS],
  colgroup: [toSet("caption colgroup"), TABLE_LIMITS],
};
// End tags do not close elements outside of these
const SCOPE_LIMITS = toSet("table td th caption template object marquee applet");
// Elements that must not contain another one of the same type
const NOT_NESTABLE = toSet("a button form");
// Elements in SVG and MathML whose content is HTML again
const HTML_IN_SVG = toSet("foreignobject desc title");
const HTML_IN_MATH = toSet("annotation-xml mi mn mo ms mtext");

const SPACE = /[\t\n\f\r ]/;
const MAX_IMPLIED = 20;
// Chrome does not nest elements deeper than 512 levels
const MAX_DEPTH = 1000;
const SNIPPET_BEFORE = 30;
const SNIPPET_LENGTH = 110;

// Reads the attributes of a start tag. Returns the end of the tag, and the first syntax error.
function readAttributes(source, start) {
  const names = new Set();
  let pos = start;
  let hidden = false;
  let selfClosing = false;
  let error = null;
  let quoted = null; // the last attribute with a value in quotes
  const fail = (type, at, name) => {
    error ??= { type, pos: at, name };
  };
  // A missing quote makes the next tags a part of the value. Go on where the tag probably ends.
  const recover = () => {
    const length = quoted ? source.slice(quoted.valueStart, quoted.valueEnd).indexOf(">") : -1;
    if (length < 0) return null;
    error = { type: "quote", pos: quoted.pos };
    return { end: quoted.valueStart + length + 1, hidden, selfClosing: false, error };
  };

  while (pos < source.length) {
    const char = source[pos];
    if (char === ">") return { end: pos + 1, hidden, selfClosing, error };
    if (SPACE.test(char)) {
      pos++;
      continue;
    }
    if (char === "/") {
      selfClosing = source[pos + 1] === ">";
      pos++;
      continue;
    }
    // The next tag starts inside this one: the ">" is missing
    if (char === "<") {
      return { end: pos, hidden, selfClosing, error: { type: "openTag", pos: start } };
    }

    const nameStart = pos;
    if (quoted?.valueEnd === pos - 1) fail("noSpace", quoted.pos);
    pos++; // the first character always belongs to the name, even "="
    while (pos < source.length && !/[\t\n\f\r />=]/.test(source[pos])) pos++;
    const name = source.slice(nameStart, pos).toLowerCase();
    if (/["'<]|^=/.test(name)) {
      const recovered = recover();
      if (recovered) return recovered;
      error = { type: "quote", pos: quoted ? quoted.pos : nameStart };
    } else if (names.has(name)) {
      fail("duplicateAttribute", nameStart, name);
    }
    names.add(name);

    let next = pos;
    while (next < source.length && SPACE.test(source[next])) next++;
    if (source[next] !== "=") continue;
    pos = next + 1;
    while (pos < source.length && SPACE.test(source[pos])) pos++;
    const quote = source[pos];
    let value = "";
    if (quote === '"' || quote === "'") {
      const valueStart = pos + 1;
      const valueEnd = source.indexOf(quote, valueStart);
      quoted = { pos: nameStart, valueStart, valueEnd: valueEnd < 0 ? source.length : valueEnd };
      if (valueEnd < 0) {
        const end = { end: source.length, hidden, selfClosing: false };
        return recover() ?? { ...end, error: { type: "quote", pos: nameStart } };
      }
      value = source.slice(valueStart, valueEnd);
      pos = valueEnd + 1;
    } else {
      const valueStart = pos;
      while (pos < source.length && !/[\t\n\f\r >]/.test(source[pos])) pos++;
      value = source.slice(valueStart, pos);
      if (/["'<]/.test(value)) error = { type: "quote", pos: nameStart };
    }
    if (name === "type" && value.trim().toLowerCase() === "hidden") hidden = true;
  }
  return { end: source.length, hidden, selfClosing, error: { type: "openTag", pos: start } };
}

// Returns the position of the end tag of an element that contains only text, or -1
function findRawTextEnd(source, name, from) {
  const endTag = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi");
  if (name !== "script") {
    endTag.lastIndex = from;
    return endTag.exec(source)?.index ?? -1;
  }
  // "<!-- <script> </script> -->" inside a script does not end it
  const token = /<!--|-->|<\/?script(?=[\t\n\f\r />])/gi;
  token.lastIndex = from;
  let inComment = false;
  let inInner = false;
  for (let match = token.exec(source); match; match = token.exec(source)) {
    const text = match[0].toLowerCase();
    if (text === "<!--") inComment = true;
    else if (text === "-->") {
      inComment = false;
      inInner = false;
    } else if (text === "<script") inInner = inComment;
    else if (inInner) inInner = false;
    else return match.index;
  }
  return -1;
}

// Checks HTML source. Each error has a type, the tag names that its text needs, the line, the
// column, and the part of the source. The list is in the order of the source.
export function checkMarkup(source) {
  const errors = [];
  const stack = [];
  const root = { name: "", ns: "", implied: [] };
  const seenDocumentTags = new Set();
  let hasDoctype = false;
  let hasContent = false;
  let pos = 0;

  const top = () => stack.at(-1);
  const report = (type, at, names = {}, before = 0) => {
    const error = { type, pos: at, before, ...names };
    errors.push(error);
    return error;
  };

  // Closes all elements above and at the index. Elements above it that need an end tag are
  // errors. "by" is the tag that closes them.
  function closeTo(index, by) {
    const closed = stack.splice(index);
    const parent = top() ?? root;
    for (const el of by.isStart ? closed : closed.slice(1)) {
      const isAllowed = OPTIONAL_END_TAGS.has(el.name) && !el.ns;
      const error = isAllowed ? null : report("unclosed", el.pos, { tag: el.name });
      // An end tag that follows later shows what the author wanted
      parent.implied.push({ el, by, error });
      if (parent.implied.length > MAX_IMPLIED) parent.implied.shift();
    }
  }
  function findOpen(names, limits) {
    for (let i = stack.length - 1; i >= 0; i--) {
      const el = stack[i];
      if (names.has(el.name)) return i;
      if (el.ns ? isHtmlInForeign(el) : limits.has(el.name)) return -1;
    }
    return -1;
  }

  const isHtmlInForeign = (el) =>
    (el.ns === "svg" && HTML_IN_SVG.has(el.name)) ||
    (el.ns === "math" && HTML_IN_MATH.has(el.name));

  function reportInTable(at, tag) {
    const parent = top();
    if (!parent || parent.ns || !TABLE_PARENTS.has(parent.name)) return;
    const table = stack.findLast((el) => el.name === "table");
    if (!table || table.isReported) return;
    table.isReported = true;
    report(tag ? "inTable" : "textInTable", at, tag ? { tag } : {});
  }

  const isOutsideTable = (name) =>
    TABLE_PARTS.has(name) && !stack.some((el) => TABLE_LIMITS.has(el.name));

  // The browser ignores such a tag, so a cell loses its row. One report for each parent is enough.
  function reportOutsideTable(at, tag) {
    const parent = top() ?? root;
    if (parent.hasOutside || stack.some((el) => el.isOutside)) return;
    parent.hasOutside = true;
    report("outsideTable", at, { tag });
  }
  function openHtml(name, at, attributes) {
    if (DOCUMENT_TAGS.has(name)) {
      if (name === "body") {
        const head = stack.findIndex((el) => el.name === "head");
        if (head >= 0) closeTo(head, { name, pos: at, isStart: true });
      }
      if (seenDocumentTags.has(name)) return false;
      seenDocumentTags.add(name);
      return true;
    }
    if (top()?.name === "head" && !HEAD_TAGS.has(name)) {
      closeTo(stack.length - 1, { name, pos: at, isStart: true });
    }

    const [ends, limits] = IMPLIED_ENDS[name] ?? [];
    if (ends) {
      for (let i = findOpen(ends, limits); i >= 0; i = findOpen(ends, limits)) {
        closeTo(i, { name, pos: at, isStart: true });
      }
    }
    if (BLOCK_TAGS.has(name)) {
      const index = findOpen(P_TAG, PARAGRAPH_LIMITS);
      if (index === stack.length - 1 && index >= 0) {
        closeTo(index, { name, pos: at, isStart: true });
      } else if (index >= 0 && !stack[index].isReported) {
        stack[index].isReported = true;
        report("closedEarly", at, { tag: name, outer: "p" });
      }
    }
    if (NOT_NESTABLE.has(name)) {
      const outer = stack[findOpen(new Set([name]), SCOPE_LIMITS)];
      if (outer && !outer.isReported) {
        outer.isReported = true;
        report("nested", at, { tag: name, outer: name });
      }
    }
    if (isOutsideTable(name)) reportOutsideTable(at, name);
    const isTablePart = TABLE_TAGS.has(name) || /^(?:script|style|template)$/.test(name);
    if (!isTablePart && !(name === "input" && attributes.hidden)) reportInTable(at, name);
    return true;
  }

  function readStartTag(at, name) {
    const attributes = readAttributes(source, at + 1 + name.length);
    pos = attributes.end;
    if (attributes.error) {
      const { type, pos: errorPos, name: attribute = "" } = attributes.error;
      const errorAt = type === "openTag" ? at : errorPos;
      report(type, errorAt, { tag: name, attribute }, type === "openTag" ? 0 : SNIPPET_BEFORE);
    }

    const parent = top();
    let ns = parent?.ns && !isHtmlInForeign(parent) ? parent.ns : "";
    if (!ns && (name === "svg" || name === "math")) {
      reportInTable(at, name);
      ns = name;
    }
    const el = { name, ns, pos: at, implied: [], isOutside: !ns && isOutsideTable(name) };
    if (ns) {
      if (!attributes.selfClosing) stack.push(el);
      return;
    }
    if (!openHtml(name, at, attributes) || VOID_TAGS.has(name)) return;
    if (!RAW_TEXT_TAGS.has(name)) {
      stack.push(el);
      return;
    }
    const end = findRawTextEnd(source, name, pos);
    if (end < 0) {
      report("unclosed", at, { tag: name });
      pos = source.length;
    } else {
      pos = source.indexOf(">", end) + 1 || source.length;
    }
  }

  function readEndTag(at, name) {
    // An end tag may have attributes, which have no effect
    pos = readAttributes(source, at + 2 + name.length).end;
    const isForeign = Boolean(top()?.ns);
    let limits = SCOPE_LIMITS;
    if (TABLE_TAGS.has(name)) limits = TABLE_LIMITS;
    else if (name === "template") limits = TEMPLATE_TAG;
    const index = isForeign || !VOID_TAGS.has(name) ? findOpen(new Set([name]), limits) : -1;
    if (index >= 0) {
      closeTo(index, { name, pos: at, isStart: false });
      return;
    }
    if (HEADING_TAGS.has(name)) {
      const heading = findOpen(HEADING_TAGS, SCOPE_LIMITS);
      if (heading >= 0) {
        const { name: outer, pos: openPos } = stack[heading];
        report("wrongEnd", openPos, { tag: name, outer });
        closeTo(heading, { name, pos: at, isStart: false });
        return;
      }
    }

    // Was it closed by another tag before?
    const { implied } = top() ?? root;
    const impliedIndex = implied.findLastIndex((entry) => entry.el.name === name);
    if (impliedIndex >= 0) {
      const [{ by, error }] = implied.splice(impliedIndex, 1);
      if (by.isStart) {
        const text = { type: "closedEarly", pos: by.pos, tag: by.name, outer: name };
        if (error) Object.assign(error, text);
        else report(text.type, text.pos, { tag: text.tag, outer: text.outer });
      } else {
        const text = { type: "wrongOrder", pos: at, before: SNIPPET_BEFORE, tag: name };
        Object.assign(error ?? report("wrongOrder", at), text, { outer: by.name });
      }
      return;
    }
    // Tags that may be omitted at the start of the element, too
    if (DOCUMENT_TAGS.has(name)) return;
    report("stray", at, { tag: name }, SNIPPET_BEFORE);
  }

  const tagStart = /<(?:\/?[a-z]|!|\?)/gi;
  while (pos < source.length && stack.length < MAX_DEPTH) {
    tagStart.lastIndex = pos;
    const at = tagStart.exec(source)?.index ?? source.length;
    if (at > pos && /[^\t\n\f\r \ufeff]/.test(source.slice(pos, at))) {
      hasContent = true;
      reportInTable(pos + source.slice(pos, at).search(/[^\t\n\f\r ]/), "");
    }
    if (at === source.length) break;

    if (source.startsWith("<!--", at)) {
      const end = /^<!--(?:-?>)/.exec(source.slice(at, at + 6));
      const close = /--!?>/g;
      close.lastIndex = at + 4;
      const match = end ? null : close.exec(source);
      if (!end && !match) {
        report("comment", at);
        pos = source.length;
      } else {
        pos = end ? at + end[0].length : close.lastIndex;
      }
    } else if (source.startsWith("<![CDATA[", at) && top()?.ns) {
      pos = source.indexOf("]]>", at) + 3;
      if (pos === 2) pos = source.length;
    } else if (source[at + 1] === "!" || source[at + 1] === "?") {
      if (/^<!doctype/i.test(source.slice(at, at + 9))) hasDoctype ||= !hasContent;
      pos = source.indexOf(">", at) + 1 || source.length;
    } else {
      const isEnd = source[at + 1] === "/";
      const name = /[^\t\n\f\r />]*/y;
      name.lastIndex = at + (isEnd ? 2 : 1);
      const tag = name.exec(source)[0].toLowerCase();
      hasContent = true;
      if (isEnd) readEndTag(at, tag);
      else readStartTag(at, tag);
    }
  }
  if (stack.length > 0) closeTo(0, { name: "", pos: source.length, isStart: true });
  if (!hasDoctype) report("doctype", 0);

  return addPositions(source, errors);
}

function addPositions(source, errors) {
  errors.sort((a, b) => a.pos - b.pos);
  let line = 1;
  let lineStart = 0;
  let nextBreak = source.indexOf("\n");
  return errors.map(({ pos, before, ...error }) => {
    while (nextBreak >= 0 && nextBreak < pos) {
      line++;
      lineStart = nextBreak + 1;
      nextBreak = source.indexOf("\n", lineStart);
    }
    const start = Math.max(lineStart, pos - before);
    const end = start + SNIPPET_LENGTH;
    const text = source.slice(start, end).replace(/\s+/g, " ").trim();
    const snippet = `${start > lineStart && before ? "…" : ""}${text}${end < source.length ? "…" : ""}`;
    return { ...error, line, column: pos - lineStart + 1, snippet };
  });
}

// Executed inside the active tab's page frame. Chrome sends no second request if it still has the
// page in its cache. Otherwise the request is the same as for a reload, with the page's cookies.
async function fetchPageSource(expectedStatus, maxLength, timeoutMs) {
  const { startTimer } = window.__pageBenchShared;
  if (!(document.contentType || "").startsWith("text/html")) return { reason: "type" };
  const abort = new AbortController();
  const cancelTimeout = startTimer(() => abort.abort(), timeoutMs);
  try {
    const res = await fetch(location.href, {
      cache: "force-cache",
      credentials: "same-origin",
      signal: abort.signal,
    });
    if (!res.ok && res.status !== expectedStatus) return { reason: "status", status: res.status };
    // Another page, for example a login
    if (res.redirected && new URL(res.url).pathname !== location.pathname) {
      return { reason: "redirect" };
    }
    if (!/^text\/html/i.test(res.headers.get("content-type") || "")) return { reason: "type" };
    const source = new TextDecoder(document.characterSet).decode(await res.arrayBuffer());
    return source.length > maxLength ? { reason: "size" } : { source };
  } catch {
    return { reason: "network" };
  } finally {
    cancelTimeout();
  }
}

// HTML source of the page in the tab: { source }, or { reason } if it is not available
export async function loadPageSource(tab) {
  try {
    const response = await loadCapturedResponse(tab);
    // A second request could send the form again
    if (response?.method && response.method !== "GET") return { reason: "form" };
    await injectPageHelpers(tab);
    const args = [response?.statusCode ?? null, MAX_SOURCE_LENGTH, SOURCE_TIMEOUT_MS];
    return (await runInPage(tab, fetchPageSource, { args })) ?? { reason: "network" };
  } catch (err) {
    console.debug("Failed to load the page source:", err);
    return { reason: "network" };
  }
}

// Executed inside the active tab's page frame, after injectPageHelpers(). Finds elements in places
// where HTML does not permit them. Groups the results by the two tags.
export function findNestingErrors(maxItems) {
  const { shortSelector } = window.__pageBenchShared;
  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const MARKER = "data-pb-markup-id";
  const tags = (names) => new Set(names.split(" "));
  const BLOCKS = tags(
    "address article aside blockquote center details dialog dir div dl fieldset figure footer form " +
      "h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search section table ul"
  );
  const INLINE = tags(
    "abbr b bdi bdo button cite code data dfn em h1 h2 h3 h4 h5 h6 i kbd label legend mark meter " +
      "output p pre progress q rt ruby s samp small span strong sub summary sup time u var"
  );
  const HEADINGS = tags("h1 h2 h3 h4 h5 h6 hgroup");
  // What they may contain depends on their parent
  const TRANSPARENT = tags("a audio canvas del ins map noscript object slot video");
  const INTERACTIVE =
    "a, button, details, embed, iframe, label, select, textarea, input:not([type=hidden i]), " +
    "audio[controls], video[controls], [tabindex]";
  const PARENTS = {
    li: tags("ul ol menu"),
    dt: tags("dl div"),
    dd: tags("dl div"),
    summary: tags("details"),
    figcaption: tags("figure"),
    caption: tags("table"),
    colgroup: tags("table"),
    thead: tags("table"),
    tbody: tags("table"),
    tfoot: tags("table"),
    tr: tags("table thead tbody tfoot"),
    td: tags("tr"),
    th: tags("tr"),
  };
  const SCRIPTS = "script template";
  const LIST_CHILDREN = tags(`li ${SCRIPTS}`);
  const ROW_CHILDREN = tags(`tr ${SCRIPTS}`);
  const CHILDREN = {
    ul: LIST_CHILDREN,
    ol: LIST_CHILDREN,
    menu: LIST_CHILDREN,
    dl: tags(`dt dd div ${SCRIPTS}`),
    table: tags(`caption colgroup thead tbody tfoot tr ${SCRIPTS}`),
    thead: ROW_CHILDREN,
    tbody: ROW_CHILDREN,
    tfoot: ROW_CHILDREN,
    tr: tags(`td th ${SCRIPTS}`),
  };

  for (const el of document.querySelectorAll(`[${MARKER}]`)) el.removeAttribute(MARKER);
  const groups = new Map();
  let total = 0;
  const report = (el, tag, outer) => {
    const key = `${tag} ${outer}`;
    const group = groups.get(key) ?? { tag, outer, count: 0, items: [] };
    groups.set(key, group);
    group.count++;
    total++;
    if (group.items.length >= maxItems) return;
    el.setAttribute(MARKER, String(total));
    group.items.push({ id: String(total), selector: shortSelector(el) });
  };
  const isTransparent = (name) => TRANSPARENT.has(name) || name.includes("-");

  // Returns the tag of the element that does not permit el, or an empty string
  const findBadAncestor = (el, name) => {
    const parent = el.parentElement;
    if (parent.namespaceURI !== HTML_NS) return "";
    const parentName = parent.localName;
    if (CHILDREN[parentName] && !CHILDREN[parentName].has(name)) return parentName;
    if (PARENTS[name] && !PARENTS[name].has(parentName) && !isTransparent(parentName)) {
      return parentName;
    }
    if (BLOCKS.has(name)) {
      let outer = parent;
      while (outer && isTransparent(outer.localName)) outer = outer.parentElement;
      const outerName = outer?.namespaceURI === HTML_NS ? outer.localName : "";
      const mayHaveHeading = outerName === "summary" || outerName === "legend";
      if (INLINE.has(outerName) && !(mayHaveHeading && HEADINGS.has(name))) return outerName;
    }
    if (el.matches(INTERACTIVE)) {
      const outer = parent.closest("a, button");
      if (outer) return outer.localName;
    }
    const isSameTypeInside = (name === "label" || name === "form") && parent.closest(name);
    return isSameTypeInside ? name : "";
  };

  for (const el of document.querySelectorAll("body *")) {
    if (el.namespaceURI !== HTML_NS || el.closest("[data-pagebench]")) continue;
    const name = el.localName;
    const outer = findBadAncestor(el, name);
    if (outer) report(el, name, outer);
  }
  return { total, groups: [...groups.values()].sort((a, b) => b.count - a.count) };
}

// Executed inside the active tab's page frame, after injectPageHelpers(). Puts the cells of each
// table in a grid, as browsers do, and finds the cells and rows that do not fit in it.
export function findTableErrors(maxItems) {
  const { shortSelector } = window.__pageBenchShared;
  const MARKER = "data-pb-table-id";
  // Huge spans in many cells would block the page
  const MAX_SLOTS = 200_000;
  for (const el of document.querySelectorAll(`[${MARKER}]`)) el.removeAttribute(MARKER);

  const groups = new Map();
  let total = 0;
  const report = (type, el, detail = {}) => {
    const group = groups.get(type) ?? { type, count: 0, items: [] };
    groups.set(type, group);
    group.count++;
    total++;
    if (group.items.length >= maxItems) return;
    // The same cell can have two errors
    const id = el.getAttribute(MARKER) ?? String(total);
    el.setAttribute(MARKER, id);
    group.items.push({ id, selector: shortSelector(el), ...detail });
  };

  // Returns the cells with their columns, the used columns of each row, and the number of columns in
  // which at least one cell starts. isUsed selects the rows and cells for the grid.
  const buildGrid = (table, isUsed) => {
    const cells = [];
    const rows = [];
    let budget = MAX_SLOTS;
    // A cell cannot reach into the next <thead>, <tbody>, or <tfoot>
    const usedRows = Array.from(table.rows).filter(isUsed);
    for (const group of Map.groupBy(usedRows, (row) => row.parentElement).values()) {
      const slots = group.map(() => []);
      for (const [y, row] of group.entries()) {
        let x = 0;
        for (const cell of Array.from(row.cells).filter(isUsed)) {
          while (slots[y][x]) x++;
          const { colSpan, rowSpan } = cell;
          const rest = group.length - y;
          // rowspan="0" means: to the end of the group
          const height = Math.min(rowSpan || rest, rest);
          budget -= colSpan * height;
          if (budget < 0) return null;
          let isOverlapping = false;
          for (let dy = 0; dy < height; dy++) {
            for (let dx = 0; dx < colSpan; dx++) {
              isOverlapping ||= Boolean(slots[y + dy][x + dx]);
              slots[y + dy][x + dx] = true;
            }
          }
          cells.push({
            cell,
            start: x,
            end: x + colSpan,
            isTooHigh: rowSpan > rest,
            isOverlapping,
          });
          x += colSpan;
        }
      }
      rows.push(...group.map((row, y) => ({ row, slots: slots[y] })));
    }
    const columns = cells.reduce((max, { start }) => Math.max(max, start + 1), 0);
    return { cells, rows, columns };
  };

  // The number that most rows have. If two numbers are equally frequent, the larger one.
  const getUsualWidth = (widths) => {
    const counts = [...Map.groupBy(widths, (width) => width)];
    return counts.sort(([a, x], [b, y]) => y.length - x.length || b - a)[0]?.[0] ?? 0;
  };

  // Rows without cells are often placeholders of scripts
  const findUnevenRows = ({ rows, columns }) => {
    const filled = rows
      .filter(({ row, slots }) => row.cells.length > 0 && slots.length > 0)
      .map(({ row, slots }) => ({ row, width: slots.slice(0, columns).filter(Boolean).length }));
    const usual = getUsualWidth(filled.map(({ width }) => width));
    return filled.filter(({ width }) => width !== usual).map((entry) => ({ ...entry, usual }));
  };
  const isRendered = (el) =>
    window.getComputedStyle(el).display !== "none" &&
    (el.localName !== "tr" || window.getComputedStyle(el.parentElement).display !== "none");

  let tables = 0;
  for (const table of document.querySelectorAll("table")) {
    if (!(table instanceof HTMLTableElement) || table.closest("[data-pagebench]")) continue;
    tables++;
    const grid = buildGrid(table, () => true);
    if (!grid) continue;
    for (const { cell, end, isTooHigh, isOverlapping } of grid.cells) {
      if (isTooHigh) report("rowspan", cell, { value: cell.getAttribute("rowspan") });
      if (end > grid.columns) report("colspan", cell, { value: cell.getAttribute("colspan") });
      if (isOverlapping) report("cellOverlap", cell);
    }
    // In a table for the layout, only the look counts
    if (/^(?:presentation|none)$/i.test(table.getAttribute("role")?.trim() ?? "")) continue;
    const uneven = new Set(findUnevenRows(grid).map(({ row }) => row));
    if (uneven.size === 0) continue;
    // Pages often have rows and cells only for small or only for large screens
    for (const { row, width, usual } of findUnevenRows(buildGrid(table, isRendered))) {
      if (uneven.has(row)) report("unevenRow", row, { columns: width, usual });
    }
  }
  return { tables, total, groups: [...groups.values()].sort((a, b) => b.count - a.count) };
}
