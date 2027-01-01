// Building blocks of the popup UI, shared by popup.js and all tool modules
import { isInjectableUrl, t } from "./shared.js";

export function makeEl(tag, className = "", text = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

// --- Badges and the status pills on the dashboard ---

// variant: ok, info, warn, err or muted
export function makeBadge(text, variant) {
  return makeEl("span", `badge badge-${variant}`, text);
}

export function makeStatusBadge(status, failLabel) {
  if (status === "pass") return makeBadge(t("commonPass", undefined, "Pass"), "ok");
  if (status === "warn") return makeBadge(t("commonWarn", undefined, "Warn"), "warn");
  if (status === "fail") return makeBadge(failLabel, "err");
  return makeBadge(t("commonInfo", undefined, "Info"), "muted");
}

export function makePartyBadge(isThirdParty) {
  return isThirdParty
    ? makeBadge(t("commonThirdParty", undefined, "3rd-party"), "warn")
    : makeBadge(t("commonFirstParty", undefined, "1st-party"), "ok");
}

export function setPill(pill, label, variant) {
  pill.textContent = label;
  pill.className = `badge badge-${variant}`;
}

// Returns the function that updates the status pill of a tool. Pages that no tool can read show
// "N/A", and without a label the pill shows the idle label.
export function createSummary(onChange, getTab, idleLabel) {
  return (label, variant) => {
    if (!isInjectableUrl(getTab()?.url)) onChange(t("badgeNA", undefined, "N/A"), "muted");
    else if (!label) onChange(idleLabel, "muted");
    else onChange(label, variant);
  };
}

// --- Empty state: the message that replaces the results ---

// contents: the elements that are hidden while the message is visible
export function createEmptyState(prefix, contents) {
  const id = prefix ? `${prefix}-empty` : "empty";
  const box = document.getElementById(prefix ? id : "empty-state");
  const titleEl = document.getElementById(`${id}-title`);
  const detailEl = document.getElementById(`${id}-detail`);

  function show(title, detail) {
    for (const el of contents) el.hidden = true;
    titleEl.textContent = title;
    detailEl.textContent = detail;
    box.hidden = false;
  }

  return {
    show,
    showUnavailable(detail) {
      show(t("commonUnavailableTitle", undefined, "Unavailable on this page"), detail);
    },
    showError(title, err) {
      show(
        title,
        err?.message || t("commonUnexpectedError", undefined, "An unexpected error occurred.")
      );
    },
    hide() {
      box.hidden = true;
    },
  };
}

export function makeNoMatches(text, tag = "div") {
  return makeEl(tag, "no-matches", text);
}

// --- Notes below or above a list ---

export function makeNote(text, tag = "div") {
  return makeEl(tag, "hint-line", text);
}

export function cappedListText(shown, total) {
  return t(
    "listCappedNote",
    [String(shown), String(total)],
    `The list shows the first ${shown} of ${total} items.`
  );
}

export function partialScanText(scanned, total) {
  return t(
    "commonPartialScan",
    [String(scanned), String(total)],
    `Only the first ${scanned} of ${total} elements were checked.`
  );
}

export function resourceBufferText() {
  return t(
    "commonResourceBufferNote",
    undefined,
    "Resource Timing buffer limit (250) reached. Some subresources may be missing."
  );
}

export function hiddenSizeText() {
  return t(
    "commonTaoTooltip",
    undefined,
    "Browser hides cross-origin file sizes unless the external server sends a Timing-Allow-Origin header."
  );
}

export function notCheckedText(count) {
  return t("pillNotChecked", [String(count)], `${count} not checked`);
}

export function unscannedText(count, names) {
  return t(
    "overlayUnscannedNote",
    [String(count), names],
    `${count} shadow root(s)/iframe(s) not checked (${names}).`
  );
}

function pendingText(count) {
  return t(
    "overlayPendingNote",
    [String(count)],
    `Not checked because still hidden: ${count}. Scroll through the page to show and check them.`
  );
}

// Why loadPageSource() gave no source
export function describeMissingSource({ reason, status }) {
  switch (reason) {
    case "form":
      return t(
        "markupNoSourceForm",
        undefined,
        "The page is the result of a sent form, so PageBench does not load it again."
      );
    case "status":
      return t(
        "markupNoSourceStatus",
        [String(status)],
        `The server answered the second request with status ${status}.`
      );
    case "redirect":
      return t(
        "markupNoSourceRedirect",
        undefined,
        "The server answered the second request with a different page."
      );
    case "size":
      return t("markupNoSourceSize", undefined, "The source is too large.");
    case "type":
      return t("markupNoSourceType", undefined, "The server did not send an HTML document.");
    default:
      return t("markupNoSource", undefined, "The source could not be loaded.");
  }
}

// Parts of the page that an overlay did not check. unscanned: shadow roots and iframes, with their
// names in unscannedNames.
// pending: elements in sections that the page shows later, such as during a scroll.
export function countGaps({ unscanned = 0, pending = 0 } = {}) {
  return unscanned + pending;
}

export function gapsText({ unscanned = 0, unscannedNames = "", pending = 0 } = {}) {
  const parts = [];
  if (unscanned > 0) parts.push(unscannedText(unscanned, unscannedNames));
  if (pending > 0) parts.push(pendingText(pending));
  return parts.join(" ");
}

// --- Rows ---

// badges: a list of badges, or one badge
function appendBadges(parent, badges) {
  if (!Array.isArray(badges)) {
    parent.append(badges);
  } else if (badges.length > 0) {
    const box = makeEl("span", "detail-badges");
    box.append(...badges);
    parent.append(box);
  }
}

// name: a string or an element
function appendRowHead(parent, { name, badges = [], meta = "", metaTitle = "" }) {
  const top = makeEl("div", "storage-row-top");
  top.append(typeof name === "string" ? makeEl("span", "storage-key", name) : name);
  appendBadges(top, badges);

  const metaEl = makeEl("div", "storage-meta", meta);
  if (metaTitle) metaEl.title = metaTitle;
  parent.append(top, metaEl);
}

export function makeStaticRow(head) {
  const row = makeEl("div", "storage-static-row");
  appendRowHead(row, head);
  return row;
}

function makeChevron() {
  const chevron = makeEl("span", "chevron");
  chevron.setAttribute("aria-hidden", "true");
  return chevron;
}

// Row that opens to show its content. The arrow in front of the name shows that it opens.
export function makeDetailsRow(head, content) {
  const details = makeEl("details", "storage-row");
  const summary = makeEl("summary", "storage-summary");
  const name = makeEl("span", "storage-name");
  name.append(
    makeChevron(),
    typeof head.name === "string" ? makeEl("span", "storage-key", head.name) : head.name
  );
  appendRowHead(summary, { ...head, name });
  const box = makeEl("div", "storage-value-box");
  box.append(...content);
  details.append(summary, box);
  return details;
}

export function makePre(text) {
  return makeEl("pre", "storage-value-pre", text);
}

// List item with a title (string or element) and badges. With onClick, it is a button.
export function makeListItem({ title, badges = [], meta = "", onClick, className = "" }) {
  const li = makeEl("li", "detail-item");
  const row = makeEl(onClick ? "button" : "div", `detail-item-btn ${className}`.trim());
  if (onClick) {
    row.type = "button";
    row.addEventListener("click", onClick);
  } else {
    row.style.cursor = "default";
  }

  const top = makeEl("div", "detail-item-top");
  top.append(typeof title === "string" ? makeEl("span", "detail-title", title) : title);
  appendBadges(top, badges);
  row.append(top);

  if (meta) {
    const metaEl = makeEl("div", "detail-meta");
    metaEl.append(meta);
    row.append(metaEl);
  }
  li.append(row);
  return li;
}

// List of files or requests inside a details row
export function makeFileList(items, limit, toRow, moreText) {
  const list = makeEl("ul", "req-sublist");
  for (const item of items.slice(0, limit)) {
    const { name, title, meta, metaTitle = "", badges = [] } = toRow(item);
    const li = makeEl("li", "req-subitem");
    const nameEl = makeEl("span", "req-path", name);
    nameEl.title = title;
    const metaEl = makeEl("span", "req-submeta");
    for (const badge of badges) metaEl.append(badge, " ");
    metaEl.append(meta);
    if (metaTitle) metaEl.title = metaTitle;
    li.append(nameEl, metaEl);
    list.append(li);
  }
  if (items.length > limit) {
    list.append(makeEl("li", "req-submeta", moreText(items.length - limit)));
  }
  return list;
}

// A request that the server answered with an error. Chrome gives a status of 0 for files of other
// origins that do not permit to read it.
export const isFailedStatus = (status) => status >= 400;

export function makeFailedBadge(status) {
  return makeBadge(t("commonHttpError", [String(status)], `Error ${status}`), "err");
}

export function hiddenStatusText() {
  return t(
    "commonHiddenStatus",
    undefined,
    "Chrome hides the status of most files from other origins, so errors there can be missing."
  );
}

// List of page elements. A click on one highlights it in the page.
// canClick: false for an item whose element is not in the page any more
export function makeElementList(items, getText, onClick, canClick = () => true) {
  const list = makeEl("ul", "req-sublist");
  for (const item of items) {
    if (!canClick(item)) {
      const li = makeEl("li");
      li.style.padding = "4px 6px";
      li.append(makeEl("span", "req-path", getText(item)));
      list.append(li);
      continue;
    }
    const button = makeEl("button", "detail-item-btn");
    button.type = "button";
    button.style.padding = "4px 6px";
    button.style.borderRadius = "4px";
    button.append(makeEl("span", "req-path", getText(item)));
    button.addEventListener("click", () => onClick(item));
    const li = makeEl("li");
    li.append(button);
    list.append(li);
  }
  return list;
}

export function makeSwatch(color, size = 0) {
  const swatch = makeEl("span", "cc-swatch");
  if (CSS.supports("color", color)) swatch.style.backgroundColor = color;
  if (size) {
    swatch.style.width = `${size}px`;
    swatch.style.height = `${size}px`;
  }
  return swatch;
}

// Adds a collapsible section and returns the box for its rows
export function addSection(parent, title, open = true) {
  const details = makeEl("details", "header-section");
  details.open = open;
  const summary = makeEl("summary", "section-heading");
  summary.append(makeChevron(), makeEl("span", "", title));
  const box = makeEl("div", "header-list");
  details.append(summary, box);
  parent.append(details);
  return box;
}

// --- Controls ---

// Buttons with the attribute data-<name>, of which one is selected
export function wireTabs(name, onSelect) {
  const buttons = document.querySelectorAll(`[data-${name}]`);
  const select = (value) => {
    for (const btn of buttons) {
      const isActive = btn.getAttribute(`data-${name}`) === value;
      btn.classList.toggle("is-active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    }
  };
  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const value = btn.getAttribute(`data-${name}`);
      select(value);
      onSelect(value);
    });
  }
}

export function makeGrantCookiesButton(label, onGranted) {
  const button = makeEl("button", "btn btn-primary", label);
  button.type = "button";
  button.addEventListener("click", () => {
    // Chrome accepts the request only inside the click, before any await
    const request = chrome.permissions.request({ permissions: ["cookies"] });
    (async () => {
      try {
        if (await request) await onGranted();
      } catch (err) {
        console.debug("Failed to request the cookies permission:", err);
      }
    })();
  });
  return button;
}

// Copies text and shows "Copied!" on the button for a moment
export async function copyWithFeedback(button, text) {
  const label = button.dataset.copyLabel || button.textContent;
  button.dataset.copyLabel = label;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = t("commonCopied", undefined, "Copied!");
    setTimeout(() => {
      button.textContent = label;
    }, 1200);
  } catch (err) {
    console.error("Failed to copy:", err);
  }
}

// A page from the service worker of the site gives no headers. Without the cache, Chrome also loads
// the page without that worker.
export async function reloadTab(tab, { bypassCache = false } = {}) {
  if (!tab?.id) return;
  try {
    await chrome.tabs.reload(tab.id, { bypassCache });
  } catch (err) {
    console.error("Failed to reload tab:", err);
  }
}
