(() => {
  const INSTANCE_KEY = "__pageBenchBoxModel";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    EDGE,
    addRow,
    createHover,
    createShell,
    joinParts,
    makeEl,
    placeCard,
    shortSelector,
    t,
    tCount,
    clipCovered,
    getCovers,
  } = window.__pageBenchShared;

  const HOST_VALUE = "box-model";

  let enabled = false;
  let layersEl = null;
  let cardEl = null;

  let activeEl = null;
  const hover = createHover({
    isEnabled: () => enabled,
    onMove: showOverlay,
    onLeave: hideOverlay,
  });
  const shell = createShell({
    name: HOST_VALUE,
    tool: "box",
    title: t("toolBoxName", undefined, "Box Model"),
    accent: "#fb923c",
    card: { width: 340, keyWidth: 88 },
    css: buildStyles,
    disable,
  });

  function px(val) {
    const n = Number.parseFloat(val);
    return Number.isFinite(n) ? n : 0;
  }

  function fmtNum(n) {
    const r = Math.round(n * 10) / 10;
    return r % 1 === 0 ? String(r) : r.toFixed(1);
  }

  function shorthand(t, r, b, l) {
    const ft = fmtNum(t);
    const fr = fmtNum(r);
    const fb = fmtNum(b);
    const fl = fmtNum(l);
    if (ft === fr && fr === fb && fb === fl) return `${ft}px`;
    if (ft === fb && fr === fl) return `${ft}px ${fr}px`;
    if (fr === fl) return `${ft}px ${fr}px ${fb}px`;
    return `${ft}px ${fr}px ${fb}px ${fl}px`;
  }

  function buildStyles() {
    return `
      .layer {
        line-height: 1.35;
      }
      .v {
        font-size: 12px;
      }
      .band {
        position: fixed;
        box-sizing: border-box;
        pointer-events: none;
      }
      .b-margin {
        background: rgba(246, 178, 107, 0.34);
      }
      .b-border {
        background: rgba(255, 229, 153, 0.48);
      }
      .b-padding {
        background: rgba(147, 196, 125, 0.38);
      }
      .b-content {
        background: rgba(111, 168, 220, 0.42);
        border: 1px solid #1976d2;
        box-shadow: ${EDGE};
      }
      /* Around the margin, border and padding areas, which have no lines of their own */
      .b-frame {
        box-shadow: ${EDGE};
      }
      .b-gap {
        background: repeating-linear-gradient(45deg, rgba(168, 85, 247, 0.6) 0 3px, rgba(168, 85, 247, 0.22) 3px 7px);
      }
      .dim-tag {
        position: fixed;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10.5px;
        font-weight: 700;
        color: #111827;
        text-shadow: 0 0 3px rgba(255, 255, 255, 0.9);
        transform: translate(-50%, -50%);
        pointer-events: none;
        white-space: nowrap;
      }
      .sel {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
        font-weight: 700;
        color: #79c0ff;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .size-pill {
        flex-shrink: 0;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(56, 139, 253, 0.24);
        color: #79c0ff;
        border: 1px solid rgba(121, 192, 255, 0.35);
      }
      .legend {
        display: flex;
        gap: 10px;
        margin-bottom: 7px;
        font-size: 11px;
        color: #9ba3b0;
      }
      .lg-item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .lg-dot {
        width: 9px;
        height: 9px;
        border-radius: 2px;
      }
      .sep {
        grid-column: 1 / -1;
        height: 1px;
        background: rgba(255, 255, 255, 0.1);
        margin: 3px 0;
      }
    `;
  }

  function ensureHost() {
    if (shell.isMounted()) return;
    layersEl = makeEl("div", "layer");
    cardEl = makeEl("div", "card");
    cardEl.hidden = true;
    shell.mount(
      [layersEl, cardEl],
      joinParts(
        t("toolBoxName", undefined, "Box Model"),
        t("hudHoverElement", undefined, "Hover element")
      )
    );
  }

  function addBand(frag, cls, left, top, width, height) {
    if (width <= 0 || height <= 0) return;
    const div = document.createElement("div");
    div.className = `band ${cls}`;
    div.style.left = `${left}px`;
    div.style.top = `${top}px`;
    div.style.width = `${width}px`;
    div.style.height = `${height}px`;
    frag.appendChild(div);
  }

  function addDimTag(frag, text, x, y) {
    const tag = document.createElement("span");
    tag.className = "dim-tag";
    tag.textContent = text;
    tag.style.left = `${x}px`;
    tag.style.top = `${y}px`;
    frag.appendChild(tag);
  }

  // widths: band widths on the screen, labels: the matching CSS values (null: no labels)
  function renderRing(frag, cls, outer, inner, widths, labels) {
    const [t, r, b, l] = widths;
    // Draw 4 non-overlapping strips so translucent tints don't double-alpha
    addBand(frag, cls, outer.left, outer.top, outer.width, t);
    addBand(frag, cls, outer.left, outer.bottom - b, outer.width, b);
    addBand(frag, cls, outer.left, inner.top, l, inner.height);
    addBand(frag, cls, inner.right, inner.top, r, inner.height);

    if (!labels) return;
    const minBand = 14;
    if (t >= minBand && outer.width >= 20) {
      addDimTag(frag, fmtNum(labels[0]), outer.left + outer.width / 2, outer.top + t / 2);
    }
    if (b >= minBand && outer.width >= 20) {
      addDimTag(frag, fmtNum(labels[2]), outer.left + outer.width / 2, outer.bottom - b / 2);
    }
    if (l >= minBand && inner.height >= 14) {
      addDimTag(frag, fmtNum(labels[3]), outer.left + l / 2, inner.top + inner.height / 2);
    }
    if (r >= minBand && inner.height >= 14) {
      addDimTag(frag, fmtNum(labels[1]), outer.right - r / 2, inner.top + inner.height / 2);
    }
  }

  function insetBox(box, [t, r, b, l]) {
    return {
      left: box.left + l,
      top: box.top + t,
      right: box.right - r,
      bottom: box.bottom - b,
      width: Math.max(0, box.width - l - r),
      height: Math.max(0, box.height - t - b),
    };
  }

  // Scale of the element on the screen, from its own transform and those of its ancestors.
  // Rotated or skewed elements have no usable scale, because their rectangle is the bounding box.
  function getScreenScale(el, rect) {
    const none = { sx: 1, sy: 1 };
    if (!(el instanceof HTMLElement) || !el.offsetWidth || !el.offsetHeight) return none;
    // offsetWidth/offsetHeight are rounded, so small differences are not a scale
    if (
      Math.abs(rect.width - el.offsetWidth) <= 1.5 &&
      Math.abs(rect.height - el.offsetHeight) <= 1.5
    ) {
      return none;
    }
    for (let node = el; node; node = node.parentElement) {
      const st = window.getComputedStyle(node);
      if (st.rotate && st.rotate !== "none") return none;
      if (st.transform && st.transform !== "none") {
        const m = new DOMMatrixReadOnly(st.transform);
        if (!m.is2D || Math.abs(m.b) > 1e-4 || Math.abs(m.c) > 1e-4) return none;
      }
    }
    return { sx: rect.width / el.offsetWidth, sy: rect.height / el.offsetHeight };
  }

  // The gaps between the items of a flex or grid container, in CSS pixels from its content box.
  // Returns [] if their position is not certain.
  function getGaps(el, style, width, height) {
    const isGrid = /^(?:inline-)?grid$/.test(style.display);
    const isFlex = /^(?:inline-)?flex$/.test(style.display);
    const colGap = px(style.columnGap);
    const rowGap = px(style.rowGap);
    if ((!isGrid && !isFlex) || (colGap <= 0 && rowGap <= 0) || !(el instanceof HTMLElement))
      return [];
    if (isGrid) {
      if (style.direction === "rtl") return [];
      const getTracks = (value) => {
        const tracks = value
          .replace(/\[[^\]]*\]/g, " ")
          .trim()
          .split(/\s+/)
          .map(Number.parseFloat);
        return tracks.every(Number.isFinite) ? tracks : [];
      };
      const cols = getTracks(style.gridTemplateColumns);
      const rows = getTracks(style.gridTemplateRows);
      const getOffset = (tracks, gap, size, align) => {
        const free =
          size - tracks.reduce((sum, track) => sum + track, 0) - gap * (tracks.length - 1);
        if (Math.abs(free) < 1 || /^(?:normal|stretch|start|flex-start|left)$/.test(align))
          return 0;
        if (align === "center") return free / 2;
        return /^(?:end|flex-end|right)$/.test(align) ? free : null;
      };
      const left = getOffset(cols, colGap, width, style.justifyContent);
      const top = getOffset(rows, rowGap, height, style.alignContent);
      const gaps = [];
      if (left !== null && colGap > 0) {
        let at = left;
        for (const col of cols.slice(0, -1)) {
          gaps.push({ left: at + col, top: 0, width: colGap, height });
          at += col + colGap;
        }
      }
      if (top !== null && rowGap > 0) {
        let at = top;
        for (const row of rows.slice(0, -1)) {
          gaps.push({ left: 0, top: at + row, width, height: rowGap });
          at += row + rowGap;
        }
      }
      return gaps;
    }

    // Flex: the gap follows each item, except for the last one of its line
    const isColumn = style.flexDirection.startsWith("column");
    const mainGap = isColumn ? rowGap : colGap;
    const crossGap = isColumn ? colGap : rowGap;
    const items = [...el.children]
      .map((child) => ({ child, style: window.getComputedStyle(child) }))
      .filter(({ style: s }) => s.display !== "none" && !/absolute|fixed/.test(s.position));
    if (items.some(({ style: s }) => s.display === "contents")) return [];
    const originX = el.getBoundingClientRect().left + el.clientLeft + px(style.paddingLeft);
    const originY = el.getBoundingClientRect().top + el.clientTop + px(style.paddingTop);
    const boxes = items.map(({ child, style: s }) => {
      const r = child.getBoundingClientRect();
      const box = {
        left: r.left - originX - px(s.marginLeft),
        right: r.right - originX + px(s.marginRight),
        top: r.top - originY - px(s.marginTop),
        bottom: r.bottom - originY + px(s.marginBottom),
      };
      return isColumn
        ? { start: box.top, end: box.bottom, crossStart: box.left, crossEnd: box.right }
        : { start: box.left, end: box.right, crossStart: box.top, crossEnd: box.bottom };
    });
    const lines = [];
    for (const box of boxes.toSorted((a, b) => a.crossStart - b.crossStart)) {
      const line = lines.find(
        (l) => box.crossStart < l.crossEnd - 0.5 && box.crossEnd > l.crossStart + 0.5
      );
      if (!line) {
        lines.push({ crossStart: box.crossStart, crossEnd: box.crossEnd, boxes: [box] });
        continue;
      }
      line.boxes.push(box);
      line.crossStart = Math.min(line.crossStart, box.crossStart);
      line.crossEnd = Math.max(line.crossEnd, box.crossEnd);
    }
    const bands = [];
    const mainSize = isColumn ? height : width;
    lines.forEach((line, index) => {
      if (style.flexWrap === "nowrap")
        Object.assign(line, { crossStart: 0, crossEnd: isColumn ? width : height });
      line.boxes.sort((a, b) => a.start - b.start);
      for (const [i, box] of line.boxes.slice(0, -1).entries()) {
        const space = line.boxes[i + 1].start - box.end;
        // "space-between" and auto margins add more space, so the gap is in the middle of it
        if (mainGap > 0 && space >= mainGap - 1) {
          bands.push({
            start: box.end + (space - mainGap) / 2,
            size: mainGap,
            from: line.crossStart,
            to: line.crossEnd,
          });
        }
      }
      const next = lines[index + 1];
      if (next && crossGap > 0 && next.crossStart - line.crossEnd >= crossGap - 1) {
        const free = next.crossStart - line.crossEnd - crossGap;
        bands.push({
          start: 0,
          size: mainSize,
          from: line.crossEnd + free / 2,
          to: line.crossEnd + free / 2 + crossGap,
        });
      }
    });
    return bands.map(({ start, size, from, to }) =>
      isColumn
        ? { left: from, top: start, width: to - from, height: size }
        : { left: start, top: from, width: size, height: to - from }
    );
  }

  function renderOverlay(el, x, y) {
    if (!layersEl || !cardEl) return;

    const rect = el.getBoundingClientRect();
    const s = window.getComputedStyle(el);

    const rawMt = px(s.marginTop);
    const rawMr = px(s.marginRight);
    const rawMb = px(s.marginBottom);
    const rawMl = px(s.marginLeft);

    const mt = Math.max(0, rawMt);
    const mr = Math.max(0, rawMr);
    const mb = Math.max(0, rawMb);
    const ml = Math.max(0, rawMl);

    const bt = Math.max(0, px(s.borderTopWidth));
    const br = Math.max(0, px(s.borderRightWidth));
    const bb = Math.max(0, px(s.borderBottomWidth));
    const bl = Math.max(0, px(s.borderLeftWidth));

    const pt = Math.max(0, px(s.paddingTop));
    const pr = Math.max(0, px(s.paddingRight));
    const pb = Math.max(0, px(s.paddingBottom));
    const pl = Math.max(0, px(s.paddingLeft));

    // CSS lengths are unscaled, the rectangle is not. Scale the bands to match a scaled element.
    const { sx, sy } = getScreenScale(el, rect);
    const toScreen = ([t, r, b, l]) => [t * sy, r * sx, b * sy, l * sx];
    const margin = toScreen([mt, mr, mb, ml]);
    const border = toScreen([bt, br, bb, bl]);
    const padding = toScreen([pt, pr, pb, pl]);

    const borderBox = insetBox(rect, [0, 0, 0, 0]);
    const marginBox = insetBox(
      borderBox,
      margin.map((v) => -v)
    );
    const paddingBox = insetBox(borderBox, border);
    const contentBox = insetBox(paddingBox, padding);

    const frag = document.createDocumentFragment();
    renderRing(frag, "b-margin", marginBox, borderBox, margin, [mt, mr, mb, ml]);
    renderRing(frag, "b-border", borderBox, paddingBox, border, null);
    renderRing(frag, "b-padding", paddingBox, contentBox, padding, [pt, pr, pb, pl]);
    addBand(
      frag,
      "b-content",
      contentBox.left,
      contentBox.top,
      contentBox.width,
      contentBox.height
    );
    const outer =
      marginBox.width > borderBox.width || marginBox.height > borderBox.height
        ? marginBox
        : borderBox;
    if (outer.width > contentBox.width || outer.height > contentBox.height) {
      addBand(frag, "b-frame", outer.left, outer.top, outer.width, outer.height);
    }
    // The position of the items is not certain in a scaled or scrolled container
    const isPlain = sx === 1 && sy === 1 && el.scrollLeft === 0 && el.scrollTop === 0;
    const gaps = isPlain ? getGaps(el, s, contentBox.width, contentBox.height) : [];
    for (const gap of gaps.slice(0, 200)) {
      addBand(
        frag,
        "b-gap",
        contentBox.left + gap.left,
        contentBox.top + gap.top,
        gap.width,
        gap.height
      );
    }
    layersEl.replaceChildren(frag);
    clipCovered(layersEl, 0, 0, getCovers(el, outer));

    // Detect scaling/rotation on this element OR a scaled ancestor, ignoring pure translations like translateZ(0)
    const hasNonTranslationTransform = (styleObj) => {
      if (styleObj.scale && styleObj.scale !== "none") return true;
      if (styleObj.rotate && styleObj.rotate !== "none") return true;
      const tr = styleObj.transform;
      if (!tr || tr === "none") return false;
      const m2 = /^matrix\(\s*([^,]+),\s*([^,]+),\s*([^,]+),\s*([^,]+),/.exec(tr);
      if (m2) {
        const [a, b, c, d] = m2.slice(1, 5).map(Number);
        return (
          Math.abs(a - 1) > 1e-4 ||
          Math.abs(b) > 1e-4 ||
          Math.abs(c) > 1e-4 ||
          Math.abs(d - 1) > 1e-4
        );
      }
      const m3 = /^matrix3d\(([^)]+)\)/.exec(tr);
      if (m3) {
        const v = m3[1].split(",").map(Number);
        if (v.length === 16) {
          return (
            Math.abs(v[0] - 1) > 1e-4 ||
            Math.abs(v[1]) > 1e-4 ||
            Math.abs(v[4]) > 1e-4 ||
            Math.abs(v[5] - 1) > 1e-4 ||
            Math.abs(v[10] - 1) > 1e-4
          );
        }
      }
      return true;
    };
    const hasScaledLayoutDiff =
      el instanceof HTMLElement &&
      el.offsetWidth > 0 &&
      el.offsetHeight > 0 &&
      (Math.abs(rect.width - el.offsetWidth) > 1.5 ||
        Math.abs(rect.height - el.offsetHeight) > 1.5);
    const isTransformed = hasNonTranslationTransform(s) || hasScaledLayoutDiff;
    const layoutW =
      isTransformed && el instanceof HTMLElement && el.offsetWidth > 0
        ? el.offsetWidth
        : rect.width;
    const layoutH =
      isTransformed && el instanceof HTMLElement && el.offsetHeight > 0
        ? el.offsetHeight
        : rect.height;
    const layoutContentW = Math.max(0, layoutW - bl - br - pl - pr);
    const layoutContentH = Math.max(0, layoutH - bt - bb - pt - pb);

    // Card
    const head = document.createElement("div");
    head.className = "card-head";
    const sel = document.createElement("span");
    sel.className = "sel";
    sel.textContent = shortSelector(el);
    const sizePill = document.createElement("span");
    sizePill.className = "size-pill";
    sizePill.textContent = `${fmtNum(layoutW)} × ${fmtNum(layoutH)}`;
    head.append(sel, sizePill);

    const legend = document.createElement("div");
    legend.className = "legend";
    const addLegend = (label, color) => {
      const item = document.createElement("span");
      item.className = "lg-item";
      const d = document.createElement("span");
      d.className = "lg-dot";
      d.style.background = color;
      item.append(d, document.createTextNode(label));
      legend.appendChild(item);
    };
    addLegend("Margin", "#f6b26b");
    addLegend("Border", "#ffe599");
    addLegend("Padding", "#93c47d");
    addLegend("Content", "#6fa8dc");
    if (gaps.length > 0) addLegend("Gap", "#a855f7");

    const grid = document.createElement("div");
    grid.className = "grid";
    const addSep = () => {
      const sep = document.createElement("div");
      sep.className = "sep";
      grid.appendChild(sep);
    };

    addRow(grid, "Content", `${fmtNum(layoutContentW)} × ${fmtNum(layoutContentH)} px`);
    if (isTransformed) {
      const size = `${fmtNum(rect.width)} × ${fmtNum(rect.height)}`;
      addRow(
        grid,
        t("cardRendered", undefined, "Rendered"),
        t("boxTransformed", [size], `${size} px (transformed)`)
      );
    }
    addRow(grid, "box-sizing", s.boxSizing);
    addRow(grid, "Margin", shorthand(rawMt, rawMr, rawMb, rawMl));
    addRow(grid, "Border", shorthand(bt, br, bb, bl));
    addRow(grid, "Padding", shorthand(pt, pr, pb, pl));
    if (s.borderRadius && s.borderRadius !== "0px") {
      addRow(grid, "Radius", s.borderRadius);
    }

    addSep();
    const posStr =
      s.position !== "static"
        ? `${s.position}${s.zIndex !== "auto" ? ` · z: ${s.zIndex}` : ""}`
        : "static";
    addRow(grid, "display", s.display);
    addRow(grid, "position", posStr);

    if (s.overflow !== "visible") {
      addRow(grid, "overflow", s.overflow);
    }
    if (s.display.includes("flex")) {
      const parts = [s.flexDirection];
      if (s.justifyContent !== "normal") parts.push(`jc: ${s.justifyContent}`);
      if (s.alignItems !== "normal") parts.push(`ai: ${s.alignItems}`);
      if (s.gap && s.gap !== "normal") parts.push(`gap: ${s.gap}`);
      addRow(grid, "Flex", parts.join(" · "));
    } else if (s.display.includes("grid")) {
      const parts = [];
      if (s.gap && s.gap !== "normal") parts.push(`gap: ${s.gap}`);
      if (s.gridTemplateColumns && s.gridTemplateColumns !== "none") {
        const withoutLineNames = s.gridTemplateColumns.replace(/\[[^\]]*\]/g, " ");
        const tracks = withoutLineNames.trim().split(/\s+/).length;
        parts.push(tCount("boxColumns", tracks, "1 col", `${tracks} cols`));
      }
      if (s.alignItems !== "normal") parts.push(`ai: ${s.alignItems}`);
      if (parts.length > 0) addRow(grid, "Grid", parts.join(" · "));
    }

    const firstFont = (s.fontFamily || "")
      .split(",")[0]
      .trim()
      .replace(/^["']|["']$/g, "");
    if (firstFont) {
      addSep();
      addRow(
        grid,
        t("cardFont", undefined, "Font"),
        `${s.fontSize} / ${s.lineHeight} · ${firstFont}`
      );
    }

    cardEl.replaceChildren(head, legend, grid);
    cardEl.hidden = false;

    placeCard(cardEl, x, y);
  }

  function showOverlay(stack) {
    const target = stack.find((el) => el !== document.documentElement);
    if (target) {
      activeEl = target;
      renderOverlay(target, hover.pointer.x, hover.pointer.y);
    } else if (activeEl) {
      hideOverlay();
    }
  }

  function hideOverlay() {
    activeEl = null;
    if (layersEl) layersEl.replaceChildren();
    if (cardEl) cardEl.hidden = true;
  }

  let scrollRaf = 0;

  function onScroll() {
    if (!enabled || !activeEl?.isConnected || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (enabled && activeEl?.isConnected) {
        renderOverlay(activeEl, hover.pointer.x, hover.pointer.y);
      }
    });
  }

  function enable() {
    if (enabled) {
      ensureHost();
      return getStatus();
    }
    enabled = true;
    ensureHost();
    hover.start();
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return getStatus();
  }

  function disable() {
    enabled = false;
    shell.unmount();
    hover.stop();
    if (scrollRaf) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    hideOverlay();
    window.removeEventListener("scroll", onScroll, { capture: true });
    window.removeEventListener("resize", onScroll);
    return getStatus();
  }

  function getStatus() {
    return { enabled };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "BOX_GET_STATUS") {
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "BOX_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
