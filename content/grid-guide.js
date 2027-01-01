(() => {
  const INSTANCE_KEY = "__pageBenchGridGuide";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const { EDGE_DARK, createShell, makeButton, makeEl, sendToWorker, t } = window.__pageBenchShared;

  const HOST_VALUE = "grid-guide";

  let enabled = false;
  let columns = 12;
  let gutterPx = 24;
  let maxWidthPx = 1280; // 0 = 100% full width
  let showCenter = true;

  let gridWrapEl = null;
  let centerLineEl = null;
  let hudTextEl = null;
  let colBtns = [];
  const shell = createShell({
    name: HOST_VALUE,
    tool: "grid",
    title: t("toolGridName", undefined, "Grid Guide"),
    accent: "#ec4899",
    css: buildStyles,
    disable,
  });

  function buildStyles() {
    return `
      .layer {
        display: flex;
        justify-content: center;
      }
      .hud {
        gap: 7px;
        font-size: 13px;
      }
      .grid-wrap {
        height: 100%;
        width: 100%;
        box-sizing: border-box;
        display: grid;
        padding: 0 16px;
      }
      .col {
        height: 100%;
        background: rgba(236, 72, 153, 0.08);
        border-left: 1px solid rgba(236, 72, 153, 0.28);
        border-right: 1px solid rgba(236, 72, 153, 0.28);
        /* Weaker than the edge of the other overlays, so that the columns do not hide the page */
        box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.28), 0 0 0 1px rgba(13, 17, 23, 0.12);
      }
      .center-line {
        position: fixed;
        top: 0;
        bottom: 0;
        left: 50%;
        width: 0;
        border-left: 1px dashed #0284c7;
        box-shadow: 0 0 0 1px #ffffff, 0 0 0 2px ${EDGE_DARK};
        pointer-events: none;
        z-index: 2147483645;
      }
      .hud-vp {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        color: #e6edf3;
      }
      .hud-btn {
        appearance: none;
        border: none;
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        min-width: 24px;
        height: 22px;
        border-radius: 999px;
        cursor: pointer;
        font-size: 11.5px;
        font-weight: 700;
        padding: 0 6px;
      }
      .hud-btn:hover {
        background: rgba(255, 255, 255, 0.25);
      }
      .hud-btn.is-active {
        background: #db2777;
      }
    `;
  }

  function persistOptions() {
    sendToWorker({ type: "GRID_OPTS_CHANGED", columns, gutterPx, maxWidthPx, showCenter });
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    const layer = makeEl("div", "layer");
    gridWrapEl = makeEl("div", "grid-wrap");
    layer.append(gridWrapEl);
    centerLineEl = makeEl("div", "center-line");
    colBtns = [4, 8, 12].map((n) => {
      const setColumns = () => {
        columns = n;
        render();
        persistOptions();
      };
      return {
        n,
        btn: makeButton(
          "hud-btn",
          String(n),
          t("hudColumns", [String(n)], `${n} columns`),
          setColumns
        ),
      };
    });
    hudTextEl = shell.mount(
      [layer, centerLineEl],
      "",
      colBtns.map((c) => c.btn)
    );
    hudTextEl.className = "hud-vp";
  }

  function render() {
    if (!enabled || !gridWrapEl) return;
    gridWrapEl.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    gridWrapEl.style.gap = `${gutterPx}px`;
    gridWrapEl.style.maxWidth = maxWidthPx > 0 ? `${maxWidthPx}px` : "100%";

    const frag = document.createDocumentFragment();
    for (let i = 0; i < columns; i++) {
      const col = document.createElement("div");
      col.className = "col";
      frag.appendChild(col);
    }
    gridWrapEl.replaceChildren(frag);

    if (centerLineEl) centerLineEl.hidden = !showCenter;

    const dpr = window.devicePixelRatio || 1;
    if (hudTextEl) {
      hudTextEl.textContent = `${window.innerWidth}×${window.innerHeight} · @${dpr % 1 === 0 ? dpr : dpr.toFixed(1)}x`;
    }
    for (const c of colBtns) {
      c.btn.classList.toggle("is-active", c.n === columns);
    }
  }

  function onResize() {
    if (enabled) render();
  }

  function enable() {
    if (enabled) {
      ensureHost();
      render();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    render();
    window.addEventListener("resize", onResize, { passive: true });
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    window.removeEventListener("resize", onResize);
    return getStatus();
  }

  function getStatus() {
    return { enabled, columns, gutterPx, maxWidthPx, showCenter };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GRID_GET_STATUS") {
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "GRID_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "GRID_SET_OPTIONS") {
      if (typeof message.columns === "number") columns = message.columns;
      if (typeof message.gutterPx === "number") gutterPx = message.gutterPx;
      if (typeof message.maxWidthPx === "number") maxWidthPx = message.maxWidthPx;
      if (typeof message.showCenter === "boolean") showCenter = message.showCenter;
      if (enabled) render();
      sendResponse(getStatus());
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
