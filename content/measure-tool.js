(() => {
  const INSTANCE_KEY = "__pageBenchMeasure";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    LABEL_EDGE,
    dashedEdge,
    makeEdgedLine,
    createShell,
    makeEl,
    placeBox,
    t,
    addCoverage,
    placeLabel,
    clipCovered,
    getCovers,
    isInLayer,
    isOnScreen,
    subtractCovers,
  } = window.__pageBenchShared;

  const HOST_ATTR = "data-pagebench";
  const HOST_VALUE = "measure-tool";
  const SVG_NS = "http://www.w3.org/2000/svg";
  // Has a contrast of more than 3:1 on white, dark grey (#333) and black
  const PIN_COLOR = "#2f81f7";
  const LINE_COLOR = "#e11d48";

  let enabled = false;
  let pinnedEl = null;
  let hoverEl = null;

  let layerEl = null;
  let hudTextEl = null;
  let rafId = 0;
  const shell = createShell({
    name: HOST_VALUE,
    tool: "measure",
    title: t("toolMeasureName", undefined, "Measure & Distance"),
    accent: "#fb7185",
    css: buildStyles,
    disable,
  });

  function shortTag(el) {
    if (!el?.tagName) return "";
    let s = el.tagName.toLowerCase();
    const elId = el.getAttribute("id");
    if (elId) s += `#${elId}`;
    else if (typeof el.className === "string") {
      const first = el.className.trim().split(/\s+/).filter(Boolean)[0];
      if (first) s += `.${first}`;
    }
    return s;
  }

  function buildStyles() {
    return `
      .layer {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: normal;
      }
      .hud {
        font-size: 13px;
      }
      .lines,
      .lines-svg {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        pointer-events: none;
      }
      .box {
        position: fixed;
        box-sizing: border-box;
        pointer-events: none;
      }
      .box-pin {
        border: 2px solid ${PIN_COLOR};
        box-shadow: ${EDGE};
        background: rgba(47, 129, 247, 0.08);
      }
      .box-hover {
        ${dashedEdge(LINE_COLOR).trim()}
        background: rgba(225, 29, 72, 0.07);
      }
      .pill {
        position: fixed;
        padding: 2px 6px;
        border-radius: 4px;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        pointer-events: none;
        box-shadow: ${LABEL_EDGE};
      }
      .pill-pin {
        background: #0969da;
        color: #ffffff;
      }
      .pill-hover {
        background: #e11d48;
        color: #ffffff;
      }
      .pill-dist {
        background: #be123c;
        color: #ffffff;
        transform: translate(-50%, -50%);
      }
    `;
  }

  // Lines on whole pixels stay sharp
  const snap = (...point) => point.map(Math.round);

  function addLine(svg, x1, y1, x2, y2) {
    const line = makeEdgedLine(snap(x1, y1), snap(x2, y2), { color: LINE_COLOR });
    const isHorizontal = Math.abs(y2 - y1) < 0.5;
    const [tx, ty] = isHorizontal ? [0, 4] : [4, 0];
    // End ticks. They are on the edges of the boxes, so they need no edge of their own.
    const ticks = document.createElementNS(SVG_NS, "path");
    const points = [snap(x1, y1), snap(x2, y2)];
    ticks.setAttribute(
      "d",
      points.map(([x, y]) => `M${x - tx} ${y - ty}L${x + tx} ${y + ty}`).join("")
    );
    ticks.setAttribute("stroke", LINE_COLOR);
    ticks.setAttribute("stroke-width", "2");
    line.appendChild(ticks);
    svg.appendChild(line);
  }

  // Continues the edge of the pinned box to a distance line that is not next to the box.
  // from and to are the ends of the edge, at is the position of the distance line.
  function addGuide(svg, from, to, at, toPoint) {
    if (at >= from && at <= to) return;
    const start = snap(...toPoint(at < from ? from : to));
    const line = makeEdgedLine(start, snap(...toPoint(at)), { color: PIN_COLOR, dash: "4 3" });
    svg.appendChild(line);
  }

  // The layers that hide the lines between the two elements. The result is null if one element is
  // behind the layer of the other one, such as the header, because there is nothing to connect.
  function getLineCovers(pinned, hovered) {
    if (!pinned.visible && isInLayer(hoverEl)) return null;
    if (!hovered.visible && isInLayer(pinnedEl)) return null;
    const area = {
      left: Math.min(pinned.left, hovered.left),
      top: Math.min(pinned.top, hovered.top),
      right: Math.max(pinned.right, hovered.right),
      bottom: Math.max(pinned.bottom, hovered.bottom),
    };
    return [...getCovers(pinnedEl, area, hoverEl), ...getCovers(hoverEl, area, pinnedEl)];
  }

  // Draws a horizontal or vertical line and its length. The label is in the middle of the part that
  // no layer covers.
  function addDistance({ svg, pills, covers }, x1, y1, x2, y2) {
    addLine(svg, x1, y1, x2, y2);
    const rounded = Math.round(x2 - x1 + y2 - y1);
    if (rounded <= 0) return;
    const line = { left: x1 - 1, top: y1 - 1, right: x2 + 1, bottom: y2 + 1 };
    const getLength = (part) => part.right - part.left + part.bottom - part.top;
    const [part] = subtractCovers(line, covers).sort((a, b) => getLength(b) - getLength(a));
    if (!part) return;
    const pill = makeEl("div", "pill pill-dist", `${rounded}px`);
    pill.style.left = `${(part.left + part.right) / 2}px`;
    pill.style.top = `${(part.top + part.bottom) / 2}px`;
    pills.append(pill);
  }

  function render() {
    if (!enabled || !layerEl) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // The lines are above the boxes and below the labels in frag
    const boxes = document.createDocumentFragment();
    const frag = document.createDocumentFragment();

    const pRect = pinnedEl?.isConnected ? pinnedEl.getBoundingClientRect() : null;
    const hRect = hoverEl?.isConnected ? hoverEl.getBoundingClientRect() : null;

    const pinned = pRect && addCoverage(pinnedEl, pRect);
    const hovered = hRect && hoverEl !== pinnedEl ? addCoverage(hoverEl, hRect) : null;
    const lineCovers = pinned && hovered ? getLineCovers(pinned, hovered) : null;

    if (pRect) {
      const box = document.createElement("div");
      box.className = "box box-pin";
      placeBox(box, pinned);
      boxes.appendChild(box);

      // The label stays next to the visible part, and leaves the window together with the element
      const { visible, minTop } = pinned;
      if (visible && isOnScreen(pRect)) {
        const size = `${Math.round(pRect.width)}×${Math.round(pRect.height)}`;
        const pill = makeEl("div", "pill pill-pin", t("measurePin", [size], `PIN ${size}`));
        const isSpaceAbove = visible.top - minTop >= 24;
        const pillLeft = Math.max(4, Math.min(visible.left, vw - 110));
        const pillTop = Math.max(minTop + 4, visible.top + (isSpaceAbove ? -22 : 4));
        placeLabel(pill, pillLeft, pillTop, pinned);
        frag.appendChild(pill);
      }
    }

    if (hovered) {
      const box = document.createElement("div");
      box.className = "box box-hover";
      placeBox(box, hovered);
      boxes.appendChild(box);

      const { visible, minTop } = hovered;
      if (visible && isOnScreen(hRect)) {
        const size = `${Math.round(hRect.width)}×${Math.round(hRect.height)}`;
        const pill = makeEl("div", "pill pill-hover", `${shortTag(hoverEl)} ${size}`);
        const isSpaceBelow = visible.bottom + 24 <= vh;
        const pillLeft = Math.max(4, Math.min(visible.left, vw - 150));
        const pillTop = Math.max(minTop + 4, isSpaceBelow ? visible.bottom + 4 : visible.top + 4);
        placeLabel(pill, pillLeft, pillTop, hovered);
        frag.appendChild(pill);
      }
    }

    if (lineCovers) {
      const svg = document.createElementNS(SVG_NS, "svg");
      // Without a viewBox, one unit is one CSS pixel. innerWidth and innerHeight include the
      // scrollbars, so a viewBox of that size would shrink and move the lines.
      svg.setAttribute("class", "lines-svg");
      const pills = makeEl("div", "lines");
      const target = { svg, pills, covers: lineCovers };

      // Check containment (nested inset measurements)
      const pContainsH =
        pRect.left <= hRect.left &&
        pRect.right >= hRect.right &&
        pRect.top <= hRect.top &&
        pRect.bottom >= hRect.bottom;
      const hContainsP =
        hRect.left <= pRect.left &&
        hRect.right >= pRect.right &&
        hRect.top <= pRect.top &&
        hRect.bottom >= pRect.bottom;

      if (pContainsH || hContainsP) {
        const outer = pContainsH ? pRect : hRect;
        const inner = pContainsH ? hRect : pRect;
        const cx = inner.left + inner.width / 2;
        const cy = inner.top + inner.height / 2;

        if (inner.top - outer.top >= 1) {
          addDistance(target, cx, outer.top, cx, inner.top);
        }
        if (outer.bottom - inner.bottom >= 1) {
          addDistance(target, cx, inner.bottom, cx, outer.bottom);
        }
        if (inner.left - outer.left >= 1) {
          addDistance(target, outer.left, cy, inner.left, cy);
        }
        if (outer.right - inner.right >= 1) {
          addDistance(target, inner.right, cy, outer.right, cy);
        }
      } else {
        // Horizontal gap
        const hMidY = (Math.max(pRect.top, hRect.top) + Math.min(pRect.bottom, hRect.bottom)) / 2;
        const safeY = Number.isFinite(hMidY)
          ? Math.max(
              8,
              Math.min(
                vh - 8,
                pRect.bottom < hRect.top || hRect.bottom < pRect.top
                  ? hRect.top + hRect.height / 2
                  : hMidY
              )
            )
          : pRect.top + pRect.height / 2;

        if (hRect.left > pRect.right) {
          addGuide(svg, pRect.top, pRect.bottom, safeY, (y) => [pRect.right, y]);
          addDistance(target, pRect.right, safeY, hRect.left, safeY);
        } else if (pRect.left > hRect.right) {
          addGuide(svg, pRect.top, pRect.bottom, safeY, (y) => [pRect.left, y]);
          addDistance(target, hRect.right, safeY, pRect.left, safeY);
        }

        // Vertical gap
        const vMidX = (Math.max(pRect.left, hRect.left) + Math.min(pRect.right, hRect.right)) / 2;
        const safeX = Number.isFinite(vMidX)
          ? Math.max(
              8,
              Math.min(
                vw - 8,
                pRect.right < hRect.left || hRect.right < pRect.left
                  ? hRect.left + hRect.width / 2
                  : vMidX
              )
            )
          : pRect.left + pRect.width / 2;

        if (hRect.top > pRect.bottom) {
          addGuide(svg, pRect.left, pRect.right, safeX, (x) => [x, pRect.bottom]);
          addDistance(target, safeX, pRect.bottom, safeX, hRect.top);
        } else if (pRect.top > hRect.bottom) {
          addGuide(svg, pRect.left, pRect.right, safeX, (x) => [x, pRect.top]);
          addDistance(target, safeX, hRect.bottom, safeX, pRect.top);
        }
      }

      const lines = makeEl("div", "lines");
      lines.append(svg);
      clipCovered(lines, 0, 0, lineCovers);
      clipCovered(pills, 0, 0, lineCovers);
      frag.prepend(lines);
      frag.append(pills);
    }

    layerEl.replaceChildren(boxes, frag);
    if (hudTextEl) {
      const name = pRect ? shortTag(pinnedEl) : "";
      hudTextEl.textContent = pRect
        ? t("measurePinned", [name], `Pinned ${name} · hover to measure · Esc unpins`)
        : t("measureStart", undefined, "Click an element to pin & measure");
    }
  }

  function scheduleRender() {
    if (!enabled) return;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      render();
    });
  }

  function isEventInHost(e) {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
    for (const node of path) {
      if (node instanceof Element && node.hasAttribute(HOST_ATTR)) return true;
    }
    return false;
  }

  function onMouseMove(e) {
    if (!enabled) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || Element.prototype.closest.call(target, `[${HOST_ATTR}]`)) return;
    if (target !== hoverEl) {
      hoverEl = target;
      scheduleRender();
    }
  }

  function onPointerOrMouseDown(e) {
    if (!enabled) return;
    if (e.button !== 0) return;
    if (isEventInHost(e)) return;
    // Block pointerdown/mousedown so menus/popovers do not open when pinning an element
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onClick(e) {
    if (!enabled) return;
    if (e.detail === 0 || e.button !== 0) return;
    if (isEventInHost(e)) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (
      !target ||
      target === document.documentElement ||
      Element.prototype.closest.call(target, `[${HOST_ATTR}]`)
    ) {
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    pinnedEl = target === pinnedEl ? null : target;
    render();
  }

  function onKeyDown(e) {
    if (!enabled) return;
    // Without a pinned element, Esc closes the overlay as in all other tools
    if (e.key === "Escape" && pinnedEl) {
      e.preventDefault();
      e.stopPropagation();
      pinnedEl = null;
      render();
    }
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    layerEl = makeEl("div", "layer");
    hudTextEl = shell.mount(
      [layerEl],
      t("measureStart", undefined, "Click an element to pin & measure")
    );
  }

  function enable() {
    if (enabled) {
      ensureHost();
      render();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    document.addEventListener("mousemove", onMouseMove, { passive: true, capture: true });
    document.addEventListener("pointerdown", onPointerOrMouseDown, { capture: true });
    document.addEventListener("mousedown", onPointerOrMouseDown, { capture: true });
    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("scroll", scheduleRender, { passive: true, capture: true });
    window.addEventListener("resize", scheduleRender, { passive: true });
    render();
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    pinnedEl = null;
    hoverEl = null;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    document.removeEventListener("mousemove", onMouseMove, { capture: true });
    document.removeEventListener("pointerdown", onPointerOrMouseDown, { capture: true });
    document.removeEventListener("mousedown", onPointerOrMouseDown, { capture: true });
    document.removeEventListener("click", onClick, { capture: true });
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("scroll", scheduleRender, { capture: true });
    window.removeEventListener("resize", scheduleRender);
    return getStatus();
  }

  function getStatus() {
    return {
      enabled,
      pinned: pinnedEl ? shortTag(pinnedEl) : null,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "MEASURE_GET_STATUS") {
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "MEASURE_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
