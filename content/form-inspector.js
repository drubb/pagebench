(() => {
  const INSTANCE_KEY = "__pageBenchFormInspector";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    addRow,
    collapseWhitespace,
    describeUnscanned,
    getUnscanned,
    createHover,
    createPulser,
    createRefresher,
    createShell,
    DEFAULT_BUTTON_TEXT,
    getOutlineRect,
    getPlaceholderName,
    getVisibleText,
    isElementVisible,
    isInClosedLayer,
    isCoveredAt,
    isInTransparentGroup,
    isRevealedLater,
    makeEl,
    makePill,
    setPillText,
    placeBox,
    placeCard,
    t,
    tCount,
  } = window.__pageBenchShared;

  const HOST_VALUE = "form-inspector";

  const AUTOCOMPLETE_HINT_RE =
    /\b(?:e-?mail(?:[-_\s]?addr(?:ess)?|[-_\s]?adresse)?|pass(?:word)?|pwd|first[-_\s]?name|last[-_\s]?name|full[-_\s]?name|vorname|nachname|fname|lname|phone|telephone|telefon|tel|mobile|address|adresse|street|strasse|straße|city|stadt|zip|zipcode|plz|postal|country|land|cc-[a-z-]+|card(?:[-_\s]?(?:num|no|number|holder|name|exp|cvc|cvv))?)\b/i;

  let enabled = false;
  let outlinesLayer = null;
  let cardEl = null;
  let pulseLayer = null;
  let hudTextEl = null;

  let controls = [];
  let formsCount = 0;
  let activeControl = null;
  // The list that the popup shows. Its indexes must stay valid after a new scan.
  let reported = [];
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showCard,
    onLeave: hideCard,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "form",
    title: t("toolFormName", undefined, "Form Inspector"),
    accent: "#f59e0b",
    card: { width: 350, keyWidth: 102 },
    css: buildStyles,
    disable,
  });
  const pulser = createPulser({
    getLayer: () => pulseLayer,
    isEnabled: () => enabled,
  });
  const refresher = createRefresher({
    isEnabled: () => enabled,
    collect() {
      controls = collectControls();
    },
    render: renderAll,
  });

  // A hidden element can also be a reference
  function getLabelledByText(ids) {
    return (ids || "")
      .split(/\s+/)
      .map((id) => id && document.getElementById(id))
      .filter(Boolean)
      .map((ref) => getVisibleText(ref) || collapseWhitespace(ref.textContent))
      .filter(Boolean)
      .join(" ");
  }

  function resolveLabel(el) {
    const labelledBy = getLabelledByText(el.getAttribute("aria-labelledby"));
    if (labelledBy) {
      return { text: labelledBy, source: "aria-labelledby", status: "ok" };
    }

    const ariaLabel = collapseWhitespace(el.getAttribute("aria-label"));
    if (ariaLabel) {
      return { text: ariaLabel, source: "aria-label", status: "ok" };
    }

    if (el.labels && el.labels.length > 0) {
      const text = Array.from(el.labels)
        .map((l) => getVisibleText(l, el))
        .filter(Boolean)
        .join(" ");
      const hasFor = Array.from(el.labels).some((l) => el.id && l.getAttribute("for") === el.id);
      return {
        text: text || t("formEmptyLabel", undefined, "(empty label)"),
        source: hasFor ? "<label for>" : t("formWrappingLabel", undefined, "wrapping <label>"),
        status: text ? "ok" : "err",
      };
    }

    const title = collapseWhitespace(el.getAttribute("title"));
    if (title) {
      return { text: title, source: "title", status: "warn" };
    }

    const placeholder = getPlaceholderName(el);
    if (placeholder) {
      return { text: placeholder, source: "placeholder", status: "warn" };
    }

    return { text: "", source: "missing", status: "err" };
  }

  const BUTTON_INPUT_TYPES = new Set(["submit", "reset", "button", "image"]);

  function isButtonControl(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return true;
    if (tag === "input") {
      const t = (el.getAttribute("type") || "text").toLowerCase();
      return BUTTON_INPUT_TYPES.has(t);
    }
    return false;
  }

  function resolveButtonLabel(el) {
    const labelledBy = getLabelledByText(el.getAttribute("aria-labelledby"));
    if (labelledBy) {
      return { text: labelledBy, source: "aria-labelledby", status: "ok" };
    }

    const ariaLabel = collapseWhitespace(el.getAttribute("aria-label"));
    if (ariaLabel) {
      return { text: ariaLabel, source: "aria-label", status: "ok" };
    }

    const labelText = Array.from(el.labels ?? [])
      .map((l) => getVisibleText(l, el))
      .filter(Boolean)
      .join(" ");
    if (labelText) {
      return { text: labelText, source: "<label>", status: "ok" };
    }

    const tag = el.tagName.toLowerCase();
    if (tag === "button") {
      const text = getVisibleText(el);
      if (text)
        return { text, source: t("formButtonContent", undefined, "button content"), status: "ok" };
    } else {
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "image") {
        const alt = collapseWhitespace(el.getAttribute("alt"));
        if (alt) return { text: alt, source: "alt", status: "ok" };
      } else {
        const val = collapseWhitespace(el.getAttribute("value"));
        if (val) return { text: val, source: "value", status: "ok" };
        const defaultText = DEFAULT_BUTTON_TEXT[type];
        if (defaultText)
          return {
            text: defaultText,
            source: t("formDefaultText", undefined, "default"),
            status: "ok",
          };
      }
    }

    const title = collapseWhitespace(el.getAttribute("title"));
    if (title) {
      return { text: title, source: "title", status: "warn" };
    }

    return { text: "", source: "missing", status: "err" };
  }

  const AUTOCOMPLETE_FIELDS = new Set(
    `name honorific-prefix given-name additional-name family-name honorific-suffix nickname
    username new-password current-password one-time-code organization-title organization
    street-address address-line1 address-line2 address-line3 address-level4 address-level3
    address-level2 address-level1 country country-name postal-code cc-name cc-given-name
    cc-additional-name cc-family-name cc-number cc-exp cc-exp-month cc-exp-year cc-csc cc-type
    transaction-currency transaction-amount language bday bday-day bday-month bday-year sex url
    photo`.split(/\s+/)
  );
  const AUTOCOMPLETE_CONTACT_RE =
    /^(?:tel(?:-(?:country-code|national|area-code|local|local-prefix|local-suffix|extension))?|email|impp)$/;

  // https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#autofill
  function isValidAutocomplete(value) {
    const tokens = value.trim().toLowerCase().split(/\s+/);
    if (tokens.length === 1 && (tokens[0] === "on" || tokens[0] === "off")) return true;
    if (tokens.at(-1) === "webauthn") tokens.pop();
    if (tokens[0]?.startsWith("section-")) tokens.shift();
    if (tokens[0] === "shipping" || tokens[0] === "billing") tokens.shift();
    const hasContactType = /^(?:home|work|mobile|fax|pager)$/.test(tokens[0] ?? "");
    if (hasContactType) tokens.shift();
    if (tokens.length === 0) return !hasContactType && /webauthn\s*$/i.test(value);
    if (tokens.length > 1) return false;
    if (AUTOCOMPLETE_CONTACT_RE.test(tokens[0])) return true;
    return !hasContactType && AUTOCOMPLETE_FIELDS.has(tokens[0]);
  }

  // Problems when the browser sends the form. Without "action", a script often sends it instead,
  // so the result is only a hint.
  function getSubmitIssues(el, type, isBtn) {
    const { form } = el;
    if (!form || isBtn || el.matches(":disabled")) return [];
    const level = form.getAttribute("action") ? "warn" : "info";
    const issues = [];
    // Not form.method: a field with this name shadows it
    const method = (form.getAttribute("method") || "get").trim().toLowerCase();
    const enctype = (form.getAttribute("enctype") || "").trim().toLowerCase();
    if (method === "dialog") return [];
    const submitters = [...form.elements].filter((other) => isButtonControl(other));
    const isOverridden = (name) => submitters.some((button) => button.hasAttribute(name));
    if (!el.getAttribute("name"))
      issues.push({ label: t("labelNoNameAttribute", undefined, "No name attribute"), level });
    if (
      type === "file" &&
      (method !== "post" || enctype !== "multipart/form-data") &&
      !isOverridden("formenctype")
    ) {
      issues.push({ label: t("labelFileNotSent", undefined, "File is not sent"), level });
    }
    if (type === "password" && method !== "post" && !isOverridden("formmethod")) {
      issues.push({ label: t("labelPasswordInUrl", undefined, "Password in the URL"), level });
    }
    return issues;
  }

  // The first radio button of a group that has no common name, such as a <legend>
  function isUnnamedRadioGroup(el, type) {
    if (type !== "radio" || !el.name) return false;
    const group = [
      ...document.querySelectorAll(`input[type="radio" i][name="${CSS.escape(el.name)}"]`),
    ].filter((other) => other.form === el.form && isElementVisible(other));
    if (group.length < 2 || group[0] !== el) return false;
    for (let node = el.parentElement; node && node !== el.form; node = node.parentElement) {
      const isFieldset = node.tagName === "FIELDSET";
      if (!isFieldset && !/^(?:radiogroup|group)$/.test(node.getAttribute("role") || "")) continue;
      const legend = isFieldset ? node.querySelector(":scope > legend") : null;
      const name =
        getLabelledByText(node.getAttribute("aria-labelledby")) ||
        collapseWhitespace(node.getAttribute("aria-label")) ||
        (legend && getVisibleText(legend)) ||
        collapseWhitespace(node.getAttribute("title"));
      if (name) return false;
    }
    return true;
  }
  let unscannedAreas = describeUnscanned([]);
  // Fields in sections that the page has not shown yet
  let pendingCount = 0;

  function collectControls() {
    unscannedAreas = getUnscanned();
    const els = document.querySelectorAll("input:not([type='hidden']), select, textarea, button");

    // Count duplicate IDs across document
    const idCounts = new Map();
    for (const el of document.querySelectorAll("[id]")) {
      if (el.id) idCounts.set(el.id, (idCounts.get(el.id) || 0) + 1);
    }

    pendingCount = 0;
    const items = [];
    for (const el of els) {
      const tag = el.tagName.toLowerCase();
      // Only include <button> elements associated with a <form>
      if (tag === "button" && !el.form && !el.closest("form")) continue;
      if (!isElementVisible(el, { ownBox: true }) || isInClosedLayer(el)) {
        if (isRevealedLater(el)) pendingCount++;
        continue;
      }
      // Hidden from screen readers and the keyboard, such as a trap for spam bots
      if (el.tabIndex < 0 && el.closest('[aria-hidden="true"]')) continue;

      const isBtn = isButtonControl(el);

      const type =
        tag === "input"
          ? (el.getAttribute("type") || "text").toLowerCase()
          : tag === "button"
            ? (el.getAttribute("type") || "submit").toLowerCase()
            : tag;
      const name = el.getAttribute("name") || "";
      const id = el.id || "";
      const duplicateId = Boolean(id && (idCounts.get(id) || 0) > 1);
      const label = isBtn ? resolveButtonLabel(el) : resolveLabel(el);
      const autocomplete = isBtn ? "" : el.getAttribute("autocomplete") || "";
      const hintSource = `${name} ${id} ${el.getAttribute("placeholder") || ""} ${label.text}`
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/([a-zA-Z])(\d)|(\d)([a-zA-Z])/g, "$1$3 $2$4")
        .replace(/[_/]+/g, " ");
      const needsAutocomplete =
        !isBtn &&
        !autocomplete &&
        tag !== "select" &&
        type !== "checkbox" &&
        type !== "radio" &&
        type !== "range" &&
        type !== "color" &&
        type !== "file" &&
        AUTOCOMPLETE_HINT_RE.test(hintSource);

      const constraints = [];
      if (!isBtn) {
        if (el.hasAttribute("required") || el.getAttribute("aria-required") === "true") {
          constraints.push("required");
        }
        if (el.getAttribute("pattern")) constraints.push(`pattern="${el.getAttribute("pattern")}"`);
        if (el.getAttribute("minlength"))
          constraints.push(`minlen=${el.getAttribute("minlength")}`);
        if (el.getAttribute("maxlength"))
          constraints.push(`maxlen=${el.getAttribute("maxlength")}`);
        if (el.getAttribute("min")) constraints.push(`min=${el.getAttribute("min")}`);
        if (el.getAttribute("max")) constraints.push(`max=${el.getAttribute("max")}`);
      } else {
        if (el.getAttribute("formaction"))
          constraints.push(`formaction="${el.getAttribute("formaction")}"`);
        if (el.getAttribute("formmethod"))
          constraints.push(`formmethod=${el.getAttribute("formmethod").toUpperCase()}`);
        if (el.hasAttribute("formnovalidate")) constraints.push("formnovalidate");
      }

      const describedBy = getLabelledByText(el.getAttribute("aria-describedby"));
      const ariaInvalid = el.getAttribute("aria-invalid") || "";
      const form = el.form
        ? {
            action: el.form.getAttribute("action") || t("formSelf", undefined, "(self)"),
            method: (el.form.getAttribute("method") || "GET").toUpperCase(),
            noValidate: el.form.hasAttribute("novalidate"),
          }
        : null;

      const badAutocomplete = Boolean(autocomplete) && !isValidAutocomplete(autocomplete);
      const issues = [];
      if (label.status === "err")
        issues.push({ label: t("labelMissingLabel", undefined, "Missing label"), level: "err" });
      if (duplicateId)
        issues.push({ label: t("labelDuplicateId", undefined, "Duplicate id"), level: "err" });
      if (label.status === "warn") {
        const isPlaceholder = label.source === "placeholder";
        const text = isPlaceholder
          ? t("labelPlaceholderOnlyLabel", undefined, "placeholder-only label")
          : t("labelTitleOnlyLabel", undefined, "title-only label");
        issues.push({ label: text, level: "warn" });
      }
      if (needsAutocomplete)
        issues.push({
          label: t("labelNoAutocomplete", undefined, "No autocomplete"),
          level: "warn",
        });
      if (badAutocomplete)
        issues.push({
          label: t("labelUnknownAutocomplete", undefined, "Unknown autocomplete"),
          level: "warn",
        });
      if (isUnnamedRadioGroup(el, type)) {
        issues.push({
          label: t("labelUnnamedGroup", undefined, "Group without a name"),
          level: "warn",
        });
      }
      issues.push(...getSubmitIssues(el, type, isBtn));
      // Hints do not change the status of the field
      const levels = issues.map(({ level }) => level);
      const status = levels.includes("err") ? "err" : levels.includes("warn") ? "warn" : "ok";

      items.push({
        index: items.length,
        el,
        tag,
        type,
        isBtn,
        name,
        id,
        duplicateId,
        label,
        autocomplete,
        needsAutocomplete,
        badAutocomplete,
        constraints,
        describedBy,
        ariaInvalid,
        disabled: el.hasAttribute("disabled"),
        readOnly: el.hasAttribute("readonly"),
        valid: !isBtn && typeof el.validity?.valid === "boolean" ? el.validity.valid : null,
        validationMessage: !isBtn ? el.validationMessage || "" : "",
        form,
        status,
        issues,
      });
    }

    formsCount = document.querySelectorAll("form").length;
    return items;
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.4;
      }
      .outline {
        position: fixed;
        box-sizing: border-box;
        border: 2px solid #1a7f37;
        background: rgba(26, 127, 55, 0.08);
        border-radius: 3px;
        box-shadow: ${EDGE};
        pointer-events: none;
      }
      .outline.is-warn {
        border-color: #d97706;
        background: rgba(217, 119, 6, 0.10);
      }
      .outline.is-err {
        border-color: #cf222e;
        background: rgba(207, 34, 46, 0.12);
      }
      .head-title {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13.5px;
        font-weight: 700;
        color: #ffffff;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    outlinesLayer = makeEl("div", "layer");
    cardEl = makeEl("div", "card");
    cardEl.hidden = true;
    pulseLayer = makeEl("div", "layer");
    hudTextEl = shell.mount([outlinesLayer, cardEl, pulseLayer], "");
  }

  function renderOutlines() {
    if (!enabled || !outlinesLayer) return;

    const fragment = document.createDocumentFragment();

    for (const c of controls) {
      if (!c.el.isConnected) continue;
      const rect = getOutlineRect(c.el);
      if (!rect || isInTransparentGroup(c.el)) continue;

      const box = document.createElement("div");
      box.className =
        c.status === "err" ? "outline is-err" : c.status === "warn" ? "outline is-warn" : "outline";
      placeBox(box, rect, 2);
      fragment.appendChild(box);
    }

    outlinesLayer.replaceChildren(fragment);
    const count = controls.length;
    const parts = [
      t("toolFormName", undefined, "Form Inspector"),
      tCount("pillFieldsCount", count, "1 field", `${count} fields`),
    ];
    setPillText(hudTextEl, parts, { ...unscannedAreas, pending: pendingCount });
  }

  function renderCard(item, x, y) {
    if (!cardEl) return;

    const head = document.createElement("div");
    head.className = "card-head";

    const title = document.createElement("span");
    title.className = "head-title";
    title.textContent =
      item.tag === "input" || item.tag === "button"
        ? `<${item.tag} type="${item.type}">`
        : `<${item.tag}>`;

    const badges = makeEl("span", "v-row");
    if (item.status === "ok") {
      badges.append(
        makePill(
          item.isBtn
            ? t("formValidName", undefined, "Valid name")
            : t("formValidLabel", undefined, "Valid label"),
          "pill-ok"
        )
      );
    }
    const pillClasses = { err: "pill-err", warn: "pill-warn", info: "" };
    badges.append(...item.issues.map(({ label, level }) => makePill(label, pillClasses[level])));
    head.append(title, badges);

    const grid = document.createElement("div");
    grid.className = "grid";

    // Label
    const lblWrap = document.createElement("span");
    lblWrap.className = "v-row";
    if (item.label.status === "err") {
      lblWrap.appendChild(makePill(t("cardMissing", undefined, "Missing!"), "pill-err"));
    } else {
      lblWrap.appendChild(document.createTextNode(`"${item.label.text}"`));
      const srcNote = document.createElement("span");
      srcNote.className = "v-note";
      const { source, status } = item.label;
      srcNote.textContent =
        status === "warn"
          ? t("cardViaWeak", [source], `via ${source} (weak)`)
          : t("cardVia", [source], `via ${source}`);
      lblWrap.appendChild(srcNote);
    }
    addRow(grid, "Label", lblWrap);

    if (item.name) addRow(grid, "name", item.name);
    if (item.id) {
      const idWrap = document.createElement("span");
      idWrap.className = "v-row";
      idWrap.appendChild(document.createTextNode(`#${item.id}`));
      if (item.duplicateId) {
        idWrap.appendChild(makePill(t("formDuplicate", undefined, "Duplicate!"), "pill-err"));
      }
      addRow(grid, "id", idWrap);
    }

    // Autocomplete (inputs/selects/textareas only)
    if (!item.isBtn) {
      const acWrap = document.createElement("span");
      acWrap.className = "v-row";
      if (item.autocomplete) {
        acWrap.appendChild(
          makePill(item.autocomplete, item.badAutocomplete ? "pill-warn" : "pill-ok")
        );
      } else if (item.needsAutocomplete) {
        acWrap.appendChild(
          makePill(t("formMissingRecommended", undefined, "Missing (recommended)"), "pill-warn")
        );
      } else {
        acWrap.textContent = "—";
      }
      addRow(grid, "autocomplete", acWrap);
    }

    // Read live validity/disabled/aria-invalid state directly from the element on hover
    const liveValid =
      !item.isBtn && typeof item.el.validity?.valid === "boolean"
        ? item.el.validity.valid
        : item.valid;
    const liveValidationMessage = !item.isBtn ? item.el.validationMessage || "" : "";
    const liveAriaInvalid = item.el.getAttribute("aria-invalid") || "";
    const liveDisabled = item.el.matches(":disabled");
    const liveReadOnly = item.el.hasAttribute("readonly");

    // Constraints & validity / form overrides
    if (item.constraints.length > 0) {
      addRow(
        grid,
        item.isBtn
          ? t("formOverrides", undefined, "Overrides")
          : t("formConstraints", undefined, "Constraints"),
        item.constraints.join(", ")
      );
    }
    if (liveValid === false || liveAriaInvalid === "true") {
      const vWrap = document.createElement("span");
      vWrap.className = "v-row";
      vWrap.appendChild(makePill(t("formInvalid", undefined, "Invalid"), "pill-err"));
      if (liveValidationMessage) {
        vWrap.appendChild(document.createTextNode(liveValidationMessage));
      }
      addRow(grid, t("formState", undefined, "State"), vWrap);
    }
    if (item.describedBy) {
      addRow(grid, "describedby", item.describedBy);
    }
    if (liveDisabled || liveReadOnly) {
      const flags = [liveDisabled ? "disabled" : "", liveReadOnly ? "readonly" : ""]
        .filter(Boolean)
        .join(", ");
      addRow(grid, "Flags", flags);
    }
    if (item.form) {
      addRow(
        grid,
        "<form>",
        `${item.form.method} ${item.form.action}${item.form.noValidate ? " · novalidate" : ""}`
      );
    }

    cardEl.replaceChildren(head, grid);
    cardEl.hidden = false;

    placeCard(cardEl, x, y);
  }

  function showCard(stack) {
    const { x, y } = hover.pointer;
    const target = stack.find((el) => controls.some((c) => c.el === el));
    // Only layers such as dialogs count, because custom checkboxes often cover the real one
    if (target && !isCoveredAt(target, x, y)) {
      activeControl = controls.find((c) => c.el === target);
      renderCard(activeControl, x, y);
    } else if (activeControl) {
      hideCard();
    }
  }

  function hideCard() {
    activeControl = null;
    if (cardEl) cardEl.hidden = true;
  }

  function renderAll() {
    renderOutlines();
    if (!activeControl?.el?.isConnected || cardEl?.hidden) return;
    const refreshed = controls.find((c) => c.el === activeControl.el);
    if (refreshed) {
      activeControl = refreshed;
      renderCard(refreshed, hover.pointer.x, hover.pointer.y);
    }
  }

  function onFormMutationOrInput() {
    refresher.schedule(true);
  }

  function focusControl(index) {
    pulser.focus(reported[index]?.el);
  }

  function enable() {
    if (enabled) {
      ensureHost();
      controls = collectControls();
      renderOutlines();
      return getStatus();
    }

    enabled = true;
    ensureHost();
    controls = collectControls();
    renderOutlines();

    hover.start();
    document.addEventListener("input", onFormMutationOrInput, { passive: true, capture: true });
    document.addEventListener("change", onFormMutationOrInput, { passive: true, capture: true });
    refresher.start();
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    refresher.stop();
    hover.stop();
    pulser.cancel();
    hideCard();

    document.removeEventListener("input", onFormMutationOrInput, { capture: true });
    document.removeEventListener("change", onFormMutationOrInput, { capture: true });

    controls = [];
    formsCount = 0;
    unscannedAreas = describeUnscanned([]);
    pendingCount = 0;
    return getStatus();
  }

  function getStatus() {
    reported = controls;
    if (!enabled) {
      return {
        enabled: false,
        stats: { forms: 0, fields: 0, issues: 0, unscanned: 0, pending: 0 },
        controls: [],
      };
    }
    const issues = controls.filter((c) => c.status !== "ok").length;
    return {
      enabled: true,
      stats: {
        forms: formsCount,
        fields: controls.length,
        issues,
        ...unscannedAreas,
        pending: pendingCount,
      },
      controls: controls.map((c) => ({
        index: c.index,
        tag: c.tag,
        type: c.type,
        name: c.name || c.id || t("formUnnamed", undefined, "(unnamed)"),
        label: c.label.text,
        status: c.status,
        issues: c.issues,
      })),
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "FORM_GET_STATUS") {
      if (enabled) {
        controls = collectControls();
        renderOutlines();
      }
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "FORM_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "FORM_FOCUS_CONTROL") {
      if (enabled) focusControl(message.index);
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
