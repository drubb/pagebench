// Section "Files for crawlers & AI" of the SEO & Social tool. site-files.js contains the checks.
import { loadPageSource } from "./markup.js";
import { runInPage, t, tCount } from "./shared.js";
import {
  checkSiteFiles,
  collectLiveTexts,
  compareTexts,
  getFileState,
  isBotWall,
  readSourceTexts,
  TRAINING_SIGNAL,
} from "./site-files.js";
import {
  addSection,
  describeMissingSource,
  makeBadge,
  makeDetailsRow,
  makeEl,
  makeFileList,
  makeNote,
  makePre,
  makeStaticRow,
} from "./ui.js";

const MAX_TEXT_LENGTH = 300_000;
const MAX_SHOWN_LENGTH = 4000;
const MAX_LIST_ITEMS = 20;
// Fewer words say nothing about the page
const MIN_WORDS = 30;

const foundBadge = () => makeBadge(t("filesFound", undefined, "Found"), "ok");
const missingBadge = () => makeBadge(t("commonMissing", undefined, "Missing"), "muted");
const problemBadge = (count) =>
  makeBadge(t("filesProblems", [String(count)], `Problems: ${count}`), "warn");

const showText = (text) =>
  makePre(text.length > MAX_SHOWN_LENGTH ? `${text.slice(0, MAX_SHOWN_LENGTH)}…` : text || "—");

// The address that answered, if it is not the requested one
const withRedirect = (text, { url, finalUrl }) =>
  finalUrl === url ? text : [text, `→ ${finalUrl}`].filter(Boolean).join(" · ");

// Badge and text for a file that is not there. A missing file is no problem by itself.
export function describeNoFile(state, file) {
  const unclear = t("filesUnclear", undefined, "No clear answer");
  switch (state) {
    case "missing":
      return { badges: missingBadge(), meta: "" };
    case "html":
      return {
        badges: missingBadge(),
        meta: withRedirect(
          t("filesHtml", undefined, "The server sends an HTML page for this address."),
          file
        ),
      };
    case "network":
      return {
        badges: makeBadge(unclear, "muted"),
        meta: t("filesNoAnswer", undefined, "The server did not answer, or the answer is blocked."),
      };
    case "wall":
      return {
        badges: makeBadge(unclear, "muted"),
        meta: t("filesWall", undefined, "A bot protection answered instead of the site."),
      };
    default:
      return {
        badges: makeBadge(unclear, "muted"),
        meta: withRedirect(
          t(
            "filesStatus",
            [String(file.status)],
            `The server answered with status ${file.status}.`
          ),
          file
        ),
      };
  }
}

function describeRobotsProblem(type) {
  switch (type) {
    case "syntax":
      return t("filesRobotsSyntax", undefined, "Not a valid line");
    case "noAgent":
      return t("filesRobotsNoAgent", undefined, "No effect, because no user-agent is above it");
    case "path":
      return t("filesRobotsPath", undefined, "The path must start with / or *");
    case "sitemap":
      return t("filesRobotsSitemap", undefined, "The address of a sitemap must be absolute");
    case "noindex":
      return t("filesRobotsNoindex", undefined, "Google does not support noindex in robots.txt");
    default:
      return t("filesRobotsUnknown", undefined, "Unknown record, crawlers ignore it");
  }
}

function makeRobotsRow({ file, state, parsed }) {
  const name = "robots.txt";
  if (state === "error") {
    const meta = t(
      "filesRobotsError",
      undefined,
      "Crawlers treat an error of the server as a block of the whole site."
    );
    const text = t("commonHttpError", [String(file.status)], `Error ${file.status}`);
    return { name, badges: makeBadge(text, "err"), meta, isIssue: true };
  }
  if (state === "html") {
    return {
      name,
      badges: makeBadge(t("filesHtmlBadge", undefined, "HTML page"), "warn"),
      meta: withRedirect(
        t(
          "filesRobotsHtml",
          undefined,
          "The server sends an HTML page instead of the file. Crawlers find no rules in it."
        ),
        file
      ),
      isIssue: true,
    };
  }
  if (state === "missing") {
    const meta = t("filesRobotsMissing", undefined, "Crawlers may read all pages.");
    return { name, badges: missingBadge(), meta };
  }
  if (state !== "found") return { name, ...describeNoFile(state, file) };

  const count = parsed.problems.filter(({ type }) => type !== "unknown").length;
  const content = [];
  if (parsed.problems.length > 0) {
    const toRow = ({ type, line, text }) => ({
      name: t("filesLine", [String(line), text], `Line ${line}: ${text}`),
      title: text,
      meta: describeRobotsProblem(type),
    });
    content.push(makeFileList(parsed.problems, MAX_LIST_ITEMS, toRow, (rest) => `+${rest}`));
  }
  content.push(showText(file.text));
  return {
    name,
    badges: count > 0 ? problemBadge(count) : foundBadge(),
    meta: withRedirect("", file),
    content,
    isIssue: count > 0,
  };
}

const blockedBadge = (variant) => makeBadge(t("filesBlocked", undefined, "Blocked"), variant);
const allowedBadge = () => makeBadge(t("filesAllowed", undefined, "Allowed"), "ok");

function makeSearchRow(crawlers, isNoindex) {
  const blocked = crawlers.filter(({ isAllowed }) => !isAllowed);
  const names = crawlers.map(({ name }) => name).join(", ");
  let meta = t("filesSearchAllowed", [names], `May read this page: ${names}`);
  if (blocked.length > 0) {
    meta = blocked.map(({ name, rule }) => `${name}: ${rule}`).join(" · ");
    if (isNoindex && blocked.some(({ name }) => name === "Googlebot")) {
      const note = t(
        "filesNoindexBlocked",
        undefined,
        "Google cannot see the noindex of this page, because it may not read the page."
      );
      meta = `${meta} · ${note}`;
    }
  }
  return {
    name: t("filesSearchEngines", undefined, "Search engines"),
    badges: blocked.length > 0 ? blockedBadge("err") : allowedBadge(),
    meta,
    isIssue: blocked.length > 0,
  };
}

function describeCrawlerUse(use) {
  switch (use) {
    case "search":
      return t("filesUseSearch", undefined, "AI search");
    case "trainingAnswers":
      return t("filesUseTrainingAnswers", undefined, "AI training and answers in Gemini");
    case "trainingIndex":
      return t("filesUseTrainingIndex", undefined, "AI training and indexing");
    case "archive":
      return t("filesUseArchive", undefined, "Open web archive");
    default:
      return t("filesUseTraining", undefined, "AI training");
  }
}

function makeCrawlerRow({ name, use, isAllowed, rule, refusal }) {
  const meta = [describeCrawlerUse(use), rule];
  let badge = isAllowed ? allowedBadge() : blockedBadge("info");
  if (refusal === "used") {
    badge = makeBadge(t("filesNoTraining", undefined, "No training"), "info");
    meta.push(
      t("filesSignalUsed", [TRAINING_SIGNAL], `The vendor follows the signal ${TRAINING_SIGNAL}`)
    );
  } else if (refusal === "planned") {
    meta.push(
      t(
        "filesSignalPlanned",
        [TRAINING_SIGNAL],
        `The vendor plans to follow the signal ${TRAINING_SIGNAL}`
      )
    );
  }
  return makeStaticRow({ name, badges: badge, meta: meta.filter(Boolean).join(" · ") });
}

// It is a decision of the site to block AI crawlers, so this is no problem
function makeAiRow(crawlers) {
  const blocked = crawlers.filter(({ isAllowed }) => !isAllowed).length;
  const refused = crawlers.filter(({ refusal }) => refusal === "used").length;
  const args = [String(blocked), String(crawlers.length)];
  const badges = [];
  if (blocked > 0) {
    badges.push(makeBadge(t("filesBlockedOf", args, `Blocked: ${args[0]} of ${args[1]}`), "info"));
  }
  if (refused > 0) {
    const count = String(refused);
    badges.push(makeBadge(t("filesNoTrainingCount", [count], `No training: ${count}`), "info"));
  }
  return {
    name: t("filesAiCrawlers", undefined, "AI crawlers"),
    badges: badges.length > 0 ? badges : allowedBadge(),
    meta: t(
      "filesAiNote",
      undefined,
      "From robots.txt. A crawler can ignore it, and a firewall can block more."
    ),
    content: crawlers.map(makeCrawlerRow),
  };
}

function describeSitemapFile({ state, status, kind, count }) {
  if (state === "invalid") return t("filesSitemapInvalid", undefined, "Not a valid sitemap");
  if (state === "html") return t("filesHtmlBadge", undefined, "HTML page");
  if (state !== "found") {
    return status >= 400
      ? t("commonHttpError", [String(status)], `Error ${status}`)
      : t("filesUnclear", undefined, "No clear answer");
  }
  if (kind === "feed") return t("filesSitemapFeed", undefined, "Feed, its entries are not checked");
  return kind === "sitemapindex"
    ? tCount("filesSitemapFiles", count, `${count} sitemap`, `${count} sitemaps`)
    : tCount("filesSitemapUrls", count, `${count} address`, `${count} addresses`);
}

function makeSitemapRow(sitemap, isNoindex) {
  const { files, foundIn, isNamed, isComplete, openCount, otherOrigin } = sitemap;
  const name = "sitemap.xml";
  const isBroken = ({ state }) => ["missing", "html", "invalid", "error"].includes(state);
  if (
    !isNamed &&
    files.length === 1 &&
    files[0].state !== "found" &&
    files[0].state !== "invalid"
  ) {
    const { state, status, url } = files[0];
    if (!isBroken(files[0]))
      return { name, ...describeNoFile(state, { status, url, finalUrl: url }) };
    const meta = t(
      "filesSitemapMissing",
      undefined,
      "robots.txt names no sitemap, and /sitemap.xml does not exist."
    );
    return { name, badges: missingBadge(), meta };
  }

  const broken = files.filter(isBroken).length;
  const badges = [];
  const notes = [];
  if (foundIn && isNoindex) {
    badges.push(makeBadge("noindex!", "warn"));
    notes.push(
      t("filesSitemapNoindex", undefined, "The sitemap lists this page, but it is noindex.")
    );
  } else if (foundIn) {
    badges.push(makeBadge(t("filesPageListed", undefined, "Page listed"), "ok"));
  } else if (isComplete) {
    badges.push(makeBadge(t("filesPageNotListed", undefined, "Page not listed"), "info"));
  } else {
    badges.push(makeBadge(t("filesPageNotFound", undefined, "Not in the checked files"), "muted"));
    notes.push(t("filesSitemapPartial", undefined, "The check could not read all entries."));
  }
  if (broken > 0) badges.push(problemBadge(broken));
  if (openCount > 0) {
    notes.push(t("filesSitemapOpen", [String(openCount)], `Files not checked: ${openCount}.`));
  }
  if (otherOrigin) {
    notes.push(
      t("filesSitemapHost", [otherOrigin], `All entries belong to another host: ${otherOrigin}`)
    );
  }
  const toRow = (file) => ({
    name: file.url,
    title: file.url,
    meta: describeSitemapFile(file),
    badges: isBroken(file) ? [makeBadge(t("commonWarn", undefined, "Warn"), "warn")] : [],
  });
  return {
    name,
    badges,
    meta: notes.join(" ") || foundIn,
    content: [makeFileList(files, files.length, toRow)],
    isIssue: broken > 0 || Boolean(foundIn && isNoindex),
  };
}

function makeLlmsRow({ file, state, title, linkCount, hasFull, isLinked }) {
  const name = "llms.txt";
  if (state !== "found") {
    const row = { name, ...describeNoFile(state, file) };
    if (isLinked && ["missing", "html"].includes(state)) {
      row.badges = makeBadge(t("filesBrokenLink", undefined, "Broken link"), "warn");
      row.meta = t("filesLinkedMissing", [file.url], `The page links to ${file.url}`);
      row.isIssue = true;
    } else {
      row.meta ||= t("filesOptional", undefined, "Optional. This is a proposal, not a standard.");
    }
    return row;
  }
  const parts = [
    title || t("filesLlmsNoTitle", undefined, "The title is missing (first line: # Name)."),
    tCount("filesLinks", linkCount, `${linkCount} link`, `${linkCount} links`),
  ];
  if (hasFull) parts.push("+ llms-full.txt");
  return {
    name,
    badges: title ? foundBadge() : problemBadge(1),
    meta: withRedirect(parts.join(" · "), file),
    content: [showText(file.text)],
    isIssue: !title,
  };
}

function makeMarkdownRow({ state, file }) {
  const name = t("filesMarkdown", undefined, "Markdown version of this page");
  switch (state) {
    case "form":
      return {
        name,
        badges: makeBadge(t("markupNotChecked", undefined, "Not checked"), "muted"),
        meta: describeMissingSource({ reason: "form" }),
      };
    case "link":
    case "address":
    case "accept": {
      const meta = {
        link: () => t("filesMarkdownLink", [file.url], `Linked in the page: ${file.url}`),
        address: () => file.url,
        accept: () =>
          t(
            "filesMarkdownAccept",
            undefined,
            "Same address, with the header Accept: text/markdown"
          ),
      }[state]();
      return { name, badges: foundBadge(), meta, content: [showText(file.text)] };
    }
    case "brokenLink":
      return {
        name,
        badges: makeBadge(t("filesBrokenLink", undefined, "Broken link"), "warn"),
        meta: t("filesLinkedMissing", [file.url], `The page links to ${file.url}`),
        isIssue: true,
      };
    case "unclear":
      return { name, ...describeNoFile(getFileState(file), file) };
    default:
      return {
        name,
        badges: missingBadge(),
        meta: t("filesOptional", undefined, "Optional. This is a proposal, not a standard."),
      };
  }
}

// What a rule means, for the names whose values are not clear by themselves
function describeUsageRule(name, text) {
  switch (`${name}:${text.trim()}`.toLowerCase()) {
    case "tdm-reservation:1":
      return t("filesTdmReserved", undefined, "Text and data mining is reserved");
    case "tdm-reservation:0":
      return t("filesTdmFree", undefined, "Text and data mining is not reserved");
    case "ai-training:allow":
      return t("filesBingTraining", undefined, "Microsoft may use the page for AI training");
    case "ai-training:disallow":
      return t("filesBingNoTraining", undefined, "Microsoft may not use the page for AI training");
    case "ai-grounding:allow":
      return t("filesBingAnswers", undefined, "Microsoft may use the page for AI answers");
    case "ai-grounding:disallow":
      return t("filesBingNoAnswers", undefined, "Microsoft may not use the page for AI answers");
    case "ai-grounding:disallowextended":
      return t(
        "filesBingOwnAnswers",
        undefined,
        "Only products of Microsoft may use the page for AI answers"
      );
    default:
      return /^ai-/i.test(name)
        ? t("filesBingUnknown", undefined, "Microsoft does not document this value")
        : "";
  }
}

function describeTrainingSignal({ isAllowed }) {
  const meaning = isAllowed
    ? t("filesSignalAllowed", undefined, "AI training is permitted for this page.")
    : t("filesSignalRefused", undefined, "AI training is refused for this page.");
  const vendors = t(
    "filesSignalVendors",
    undefined,
    "Anthropic follows this signal. Microsoft and Google have announced it."
  );
  return `${meaning} ${vendors}`;
}

// rules: entries from the page itself and its headers, as { name, text, source }
function makeUsageRow({ robots, preferences, trainingSignal, tdm }, rules) {
  const name = t("filesUsage", undefined, "Rules for AI use");
  const items = [
    ...rules,
    ...preferences.map(({ crawlers, ...item }) => ({
      ...item,
      source: `robots.txt · User-agent: ${crawlers.join(", ")}`,
    })),
  ];
  if (trainingSignal) {
    items.push({
      name: TRAINING_SIGNAL,
      text: trainingSignal.rule,
      source: "robots.txt",
      note: describeTrainingSignal(trainingSignal),
    });
  }
  if (tdm && tdm.reservation !== null) {
    items.push({
      name: "tdm-reservation",
      text: String(tdm.reservation),
      source: ["tdmrep.json", tdm.policy].filter(Boolean).join(" · "),
    });
  }
  const isInvalid = tdm?.isValid === false;
  if (items.length === 0 && !isInvalid && !["found", "missing", "html"].includes(robots.state)) {
    return { name, ...describeNoFile(robots.state, robots.file) };
  }
  const toRow = ({ name: field, text, source, note = describeUsageRule(field, text) }) => ({
    name: [field, text].filter(Boolean).join(": "),
    title: text,
    meta: [note, source].filter(Boolean).join(" · "),
  });
  const count = makeBadge(
    items.length > 0 ? String(items.length) : t("commonNone", undefined, "None"),
    items.length > 0 ? "info" : "muted"
  );
  return {
    name,
    badges: isInvalid ? [count, problemBadge(1)] : count,
    meta: isInvalid
      ? t(
          "filesTdmInvalid",
          undefined,
          "/.well-known/tdmrep.json does not have the correct format."
        )
      : "robots.txt, tdmrep.json, HTTP, <meta>",
    content:
      items.length > 0 ? [makeFileList(items, MAX_LIST_ITEMS, toRow, (rest) => `+${rest}`)] : null,
    isIssue: isInvalid,
  };
}

function makeMissingPageRow({ file, rating }) {
  const name = t("filesNoPage", undefined, "Address that does not exist");
  if (rating === "ok") {
    const meta = t("filesNoPageOk", undefined, "The server answers with the correct status.");
    return { name, badges: makeBadge(String(file.status), "ok"), meta };
  }
  if (rating === "unclear") {
    return { name, ...describeNoFile(getFileState(file), file) };
  }
  return {
    name,
    badges: makeBadge("Soft 404", "warn"),
    meta: withRedirect(
      t(
        "filesNoPageSoft",
        [String(file.status)],
        `The server answers with status ${file.status} instead of 404. Search engines can list such pages.`
      ),
      file
    ),
    isIssue: true,
  };
}

// Only a hint: a login or a cookie notice can also change the text
function makeTextRow(texts) {
  const name = t("filesText", undefined, "Text without JavaScript");
  const notChecked = makeBadge(t("markupNotChecked", undefined, "Not checked"), "muted");
  if (texts.reason) return { name, badges: notChecked, meta: describeMissingSource(texts) };
  if (texts.total < MIN_WORDS) {
    const meta = t("filesTextShort", undefined, "The page has too little text for a comparison.");
    return { name, badges: notChecked, meta };
  }
  const format = { style: "percent", roundingMode: "floor" };
  const percent = new Intl.NumberFormat(document.documentElement.lang, format).format(texts.share);
  const isGood = texts.share >= 0.8;
  return {
    name,
    badges: makeBadge(percent, isGood ? "ok" : "info"),
    meta: isGood
      ? t("filesTextGood", undefined, "Most of the visible text is already in the HTML source.")
      : t(
          "filesTextLow",
          undefined,
          "JavaScript adds a large part of the visible text. Many AI crawlers do not run JavaScript."
        ),
    content:
      texts.missing.length > 0
        ? [
            makeNote(t("filesTextMissing", undefined, "Examples that are not in the source:")),
            makePre(texts.missing.join("\n")),
          ]
        : null,
  };
}

async function compareSource(tab) {
  const [source, live] = await Promise.all([
    loadPageSource(tab),
    runInPage(tab, collectLiveTexts, { args: [MAX_TEXT_LENGTH] }),
  ]);
  if (typeof source.source !== "string") return source;
  if (isBotWall(source.source)) return { reason: "network" };
  return compareTexts(readSourceTexts(source.source), live ?? []);
}

// onChange: called after the number of problems can have changed
export function createSiteFilesSection({ getTab, onChange }) {
  let run = null; // the last check: { pageUrl, result, texts, isFailed, stop }
  let current = null; // the page that the tool shows now
  let parts = null; // elements of the section
  let issueCount = 0;

  const isRunning = () => Boolean(run && !run.result && !run.isFailed);

  function makeRow({ content, isIssue, ...head }) {
    if (isIssue) issueCount++;
    return content ? makeDetailsRow(head, content) : makeStaticRow(head);
  }

  function paint() {
    const { list, button, note } = parts;
    issueCount = 0;
    const rows = [];
    if (run?.result) {
      const { robots, access, sitemap, llms, markdown, missingPage } = run.result;
      const { isNoindex, usageRules } = current;
      rows.push(makeRobotsRow(robots));
      if (access) rows.push(makeSearchRow(access.search, isNoindex), makeAiRow(access.ai));
      rows.push(
        makeSitemapRow(sitemap, isNoindex),
        makeLlmsRow(llms),
        makeMarkdownRow(markdown),
        makeUsageRow(run.result, usageRules),
        makeMissingPageRow(missingPage),
        makeTextRow(run.texts)
      );
    }
    list.replaceChildren(...rows.map(makeRow));
    list.hidden = rows.length === 0;
    button.setAttribute("aria-disabled", String(isRunning()));
    button.textContent = isRunning()
      ? t("filesChecking", undefined, "Checking…")
      : run?.result
        ? t("filesCheckAgain", undefined, "Check again")
        : t("filesCheck", undefined, "Check files");
    note.textContent = run?.isFailed
      ? t("filesFailed", undefined, "The check failed. Try again later.")
      : t(
          "filesHint",
          undefined,
          "Requests files such as robots.txt, the sitemap, and llms.txt from this site, and one address that does not exist."
        );
    onChange();
  }

  async function start() {
    if (isRunning()) return;
    const stop = new AbortController();
    const thisRun = { pageUrl: current.page.url, stop };
    run = thisRun;
    paint();
    const tab = getTab();
    try {
      const [result, texts] = await Promise.all([
        checkSiteFiles(current.page, { signal: stop.signal }),
        compareSource(tab).catch((err) => {
          console.debug("Failed to compare the text:", err);
          return { reason: "network" };
        }),
      ]);
      Object.assign(thisRun, { result, texts });
    } catch (err) {
      console.error("Failed to check the files of the site:", err);
      thisRun.isFailed = true;
    }
    // The tool can show another page now
    if (run === thisRun) paint();
  }

  function reset() {
    run?.stop.abort();
    run = null;
    issueCount = 0;
  }

  return {
    reset,
    getIssueCount: () => issueCount,

    // info: { page, isNoindex, usageRules }, with the page for checkSiteFiles()
    render(container, info) {
      current = info;
      if (run && run.pageUrl !== info.page.url) reset();
      const list = addSection(container, t("filesSection", undefined, "Files for crawlers & AI"));
      list.id = "site-files-list";
      const button = makeEl("button", "btn");
      button.type = "button";
      button.id = "btn-site-files";
      const note = makeEl("p", "hint-line");
      note.id = "site-files-note";
      note.setAttribute("role", "status");
      button.setAttribute("aria-describedby", note.id);
      button.addEventListener("click", start);
      const controls = makeEl("div", "click-check");
      controls.append(button, note);
      list.before(controls);
      parts = { list, button, note };
      paint();
    },
  };
}
