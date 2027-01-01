(() => {
  const INSTANCE_KEY = "__pageBenchMagnifier";
  if (window[INSTANCE_KEY]) {
    return;
  }

  // From overlay-shared.js, which is always injected first
  const {
    contrastRatio,
    createShell,
    isEditableTarget,
    joinParts,
    makeButton,
    makeEl,
    sendToWorker,
    startTimer,
    t,
  } = window.__pageBenchShared;

  const HOST_VALUE = "magnifier";
  const ZOOM_LEVELS = [2, 3, 4, 6, 8];
  const LOUPE_SIZE = 220;
  const RECAPTURE_DEBOUNCE_MS = 600;

  let enabled = false;
  let zoomIndex = 1; // default 3x
  let showGrid = false;
  let showCrosshair = true;

  let loupeEl = null;
  let canvasEl = null;
  let canvasCtx = null;
  let readoutEl = null;
  let swatchEl = null;
  let keptSwatchEl = null;
  let hexEl = null;
  let zoomTagEl = null;
  let hudZoomEl = null;
  let hudGridBtn = null;

  let snapshotImg = null;
  let snapshotScale = 1; // image px per CSS px
  let isCapturing = false;
  let cancelRecapture = null;
  let lastPointer = { x: window.innerWidth / 2, y: window.innerHeight / 2, visible: false };
  let moveRaf = 0;
  let currentHex = "";
  // First color of a contrast check, kept with the key P
  let keptHex = "";
  let cancelCopyFlash = null;
  let lastError = "";
  const shell = createShell({
    name: HOST_VALUE,
    tool: "magnifier",
    title: t("toolMagnifierName", undefined, "Magnifier"),
    accent: "#38bdf8",
    // The canvas holds pixels of cross-origin frames, which the page must not read
    shadowMode: "closed",
    css: buildStyles,
    disable,
  });

  // Offscreen 1x1 sampler canvas for pixel color readout
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = 1;
  sampleCanvas.height = 1;
  const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  function getZoom() {
    return ZOOM_LEVELS[zoomIndex] || 3;
  }

  function rgbToHex(r, g, b) {
    const h = (n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
    return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
  }

  function buildStyles() {
    return `
      .hud {
        gap: 7px;
      }
      :host([data-pb-hidden]) {
        visibility: hidden !important;
      }
      .loupe {
        position: fixed;
        width: ${LOUPE_SIZE}px;
        height: ${LOUPE_SIZE}px;
        border-radius: 50%;
        overflow: hidden;
        border: 3px solid rgba(255, 255, 255, 0.92);
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 14px 36px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        z-index: 2147483646;
        background: #111827;
        transform: translate(-50%, -50%);
      }
      canvas {
        display: block;
        width: ${LOUPE_SIZE}px;
        height: ${LOUPE_SIZE}px;
      }
      .readout {
        position: fixed;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 4px 10px;
        border-radius: 999px;
        background: rgba(18, 22, 28, 0.94);
        color: #f0f4f8;
        border: 1px solid rgba(255, 255, 255, 0.18);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        font-weight: 600;
        pointer-events: none;
        z-index: 2147483647;
        transform: translate(-50%, 0);
        white-space: nowrap;
      }
      .swatch {
        width: 12px;
        height: 12px;
        border-radius: 3px;
        border: 1px solid rgba(255, 255, 255, 0.55);
        flex-shrink: 0;
      }
      .zoom-tag {
        color: #79c0ff;
      }
      .hud-btn {
        appearance: none;
        border: none;
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        min-width: 22px;
        height: 22px;
        border-radius: 999px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 700;
        line-height: 1;
        padding: 0 7px;
      }
      .hud-btn:hover {
        background: rgba(255, 255, 255, 0.26);
      }
      .hud-btn.is-active {
        background: #0969da;
        color: #ffffff;
      }
    `;
  }

  function hexToRgb(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return { r, g, b };
  }

  // Contrast of the kept color with the current one
  function getKeptRatio() {
    if (!keptHex || !currentHex) return null;
    return Math.floor(contrastRatio(hexToRgb(keptHex), hexToRgb(currentHex)) * 100) / 100;
  }

  function getReadout() {
    const ratio = getKeptRatio();
    if (ratio === null) return currentHex;
    const level =
      ratio >= 7
        ? "AAA"
        : ratio >= 4.5
          ? "AA"
          : ratio >= 3
            ? t("magAaLarge", undefined, "AA large")
            : t("commonFail", undefined, "Fail");
    return `${keptHex} / ${currentHex} · ${ratio.toFixed(2)}:1 ${level}`;
  }

  function toggleKeptColor() {
    keptHex = keptHex ? "" : currentHex;
    keptSwatchEl.hidden = !keptHex;
    keptSwatchEl.style.background = keptHex;
    drawLoupe();
  }
  function ensureHost() {
    if (shell.isMounted()) return;
    loupeEl = makeEl("div", "loupe");
    loupeEl.hidden = true;
    canvasEl = makeEl("canvas");
    syncCanvasDpr();
    loupeEl.append(canvasEl);

    readoutEl = makeEl("div", "readout");
    readoutEl.hidden = true;
    swatchEl = makeEl("span", "swatch");
    keptSwatchEl = makeEl("span", "swatch");
    keptSwatchEl.hidden = true;
    hexEl = makeEl("span", "", "#FFFFFF");
    zoomTagEl = makeEl("span", "zoom-tag", `${getZoom()}×`);
    readoutEl.append(keptSwatchEl, swatchEl, hexEl, zoomTagEl);

    hudGridBtn = makeButton(
      showGrid ? "hud-btn is-active" : "hud-btn",
      t("magGrid", undefined, "Grid"),
      t("magToggleGrid", undefined, "Toggle pixel grid"),
      toggleGrid,
      t("magToggleGridKey", undefined, "Toggle pixel grid (G)")
    );
    hudZoomEl = shell.mount([loupeEl, readoutEl], hudLabel(), [
      makeButton(
        "hud-btn",
        "−",
        t("magZoomOut", undefined, "Zoom out"),
        () => changeZoom(-1),
        t("magZoomOutKey", undefined, "Zoom out (-)")
      ),
      makeButton(
        "hud-btn",
        "+",
        t("magZoomIn", undefined, "Zoom in"),
        () => changeZoom(1),
        t("magZoomInKey", undefined, "Zoom in (+)")
      ),
      hudGridBtn,
      makeButton(
        "hud-btn",
        "⟳",
        t("magRefresh", undefined, "Refresh snapshot"),
        () => captureSnapshot(),
        t("magRefreshKey", undefined, "Refresh snapshot (R)")
      ),
    ]);
  }

  function hudLabel() {
    return joinParts(t("toolMagnifierName", undefined, "Magnifier"), lastError || `${getZoom()}×`);
  }
  function syncHudState() {
    if (hudZoomEl) {
      hudZoomEl.textContent = hudLabel();
    }
    if (zoomTagEl) zoomTagEl.textContent = `${getZoom()}×`;
    if (hudGridBtn) hudGridBtn.classList.toggle("is-active", showGrid);
  }

  function persistOptions() {
    sendToWorker({ type: "MAG_OPTS_CHANGED", zoom: getZoom(), showGrid, showCrosshair });
  }

  function toggleGrid() {
    showGrid = !showGrid;
    syncHudState();
    persistOptions();
    drawLoupe();
  }

  function changeZoom(delta) {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, zoomIndex + delta));
    if (next === zoomIndex) return;
    zoomIndex = next;
    syncHudState();
    persistOptions();
    drawLoupe();
  }

  let captureToken = 0;
  let lastCaptureAt = 0;
  let snapshotScaleX = 1;
  let snapshotScaleY = 1;

  function syncCanvasDpr() {
    if (!canvasEl) return;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(LOUPE_SIZE * dpr);
    const targetH = Math.round(LOUPE_SIZE * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
      canvasCtx = canvasEl.getContext("2d");
    }
  }

  function nextFrame() {
    return new Promise((r) => requestAnimationFrame(() => r()));
  }

  async function captureSnapshot() {
    if (!enabled || !shell.getHost()) return;
    const now = Date.now();
    if (isCapturing || now - lastCaptureAt < 550) return;
    isCapturing = true;
    lastCaptureAt = now;
    const myToken = ++captureToken;
    const myHost = shell.getHost();

    try {
      syncCanvasDpr();
      // Hide loupe & HUD briefly so the screenshot never captures the magnifier itself
      myHost.setAttribute("data-pb-hidden", "1");
      await nextFrame();
      await nextFrame();
      if (!enabled || myToken !== captureToken) return;

      const res = await chrome.runtime.sendMessage({ type: "CAPTURE_TAB_SNAPSHOT" });
      if (!enabled || myToken !== captureToken) return;

      if (res?.ok && res.dataUrl) {
        const img = new Image();
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = res.dataUrl;
        });
        if (!enabled || myToken !== captureToken) return;
        snapshotImg = img;
        lastError = "";
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        snapshotScale = img.naturalWidth / vw;
        snapshotScaleX = img.naturalWidth / vw;
        snapshotScaleY = img.naturalHeight / vh;
        syncHudState();
      } else {
        snapshotImg = null;
        currentHex = "";
        lastError = res?.error
          ? t("magCaptureFailed", undefined, "Capture failed")
          : t("magCaptureUnavailable", undefined, "Capture unavailable");
        syncHudState();
        console.debug("Magnifier capture error:", res?.error || "no dataUrl");
      }
    } catch (err) {
      snapshotImg = null;
      currentHex = "";
      lastError = t("magCaptureFailed", undefined, "Capture failed");
      syncHudState();
      console.debug("Magnifier capture failed:", err);
    } finally {
      if (myHost?.isConnected) myHost.removeAttribute("data-pb-hidden");
      if (myToken === captureToken) {
        isCapturing = false;
        if (enabled && lastPointer.visible) {
          drawLoupe();
        }
      }
    }
  }

  function scheduleRecapture() {
    if (!enabled) return;
    cancelRecapture?.();
    cancelRecapture = startTimer(() => {
      captureSnapshot();
    }, RECAPTURE_DEBOUNCE_MS);
  }

  function drawLoupe() {
    if (!enabled || !loupeEl || !readoutEl || !canvasCtx || !snapshotImg || !lastPointer.visible) {
      if (loupeEl) loupeEl.hidden = true;
      if (readoutEl) readoutEl.hidden = true;
      return;
    }

    const zoom = getZoom();
    const { x, y } = lastPointer;
    syncCanvasDpr();
    const cw = canvasEl.width;
    const ch = canvasEl.height;
    const scaleX = snapshotScaleX || snapshotScale;
    const scaleY = snapshotScaleY || snapshotScale;

    // Source rectangle centered on cursor in snapshot pixel coordinates
    const srcW = (LOUPE_SIZE / zoom) * scaleX;
    const srcH = (LOUPE_SIZE / zoom) * scaleY;
    const sx = x * scaleX - srcW / 2;
    const sy = y * scaleY - srcH / 2;

    canvasCtx.save();
    canvasCtx.fillStyle = "#111827";
    canvasCtx.fillRect(0, 0, cw, ch);

    // Crisp pixelated rendering at >= 4x or when pixel grid is enabled
    canvasCtx.imageSmoothingEnabled = zoom < 4 && !showGrid;
    canvasCtx.drawImage(snapshotImg, sx, sy, srcW, srcH, 0, 0, cw, ch);

    // Optional pixel grid when zoomed in enough
    if (showGrid && zoom >= 2) {
      const pxStep = cw / (LOUPE_SIZE / zoom);
      if (pxStep >= 4) {
        canvasCtx.strokeStyle = "rgba(255, 255, 255, 0.22)";
        canvasCtx.lineWidth = 1;
        canvasCtx.beginPath();
        const startOffsetX = (((-(sx / scaleX) % 1) + 1) % 1) * pxStep;
        const startOffsetY = (((-(sy / scaleY) % 1) + 1) % 1) * pxStep;
        for (let gx = startOffsetX; gx < cw; gx += pxStep) {
          canvasCtx.moveTo(gx, 0);
          canvasCtx.lineTo(gx, ch);
        }
        for (let gy = startOffsetY; gy < ch; gy += pxStep) {
          canvasCtx.moveTo(0, gy);
          canvasCtx.lineTo(cw, gy);
        }
        canvasCtx.stroke();
      }
    }

    // Center crosshair
    if (showCrosshair) {
      const midX = cw / 2;
      const midY = ch / 2;
      canvasCtx.strokeStyle = "rgba(0, 0, 0, 0.65)";
      canvasCtx.lineWidth = 3;
      canvasCtx.beginPath();
      canvasCtx.moveTo(midX - 12, midY);
      canvasCtx.lineTo(midX + 12, midY);
      canvasCtx.moveTo(midX, midY - 12);
      canvasCtx.lineTo(midX, midY + 12);
      canvasCtx.stroke();

      canvasCtx.strokeStyle = "rgba(255, 255, 255, 0.92)";
      canvasCtx.lineWidth = 1.2;
      canvasCtx.beginPath();
      canvasCtx.moveTo(midX - 12, midY);
      canvasCtx.lineTo(midX + 12, midY);
      canvasCtx.moveTo(midX, midY - 12);
      canvasCtx.lineTo(midX, midY + 12);
      canvasCtx.stroke();
    }
    canvasCtx.restore();

    // Sample exact center pixel hex color
    if (sampleCtx) {
      sampleCtx.clearRect(0, 0, 1, 1);
      const pxX = Math.max(0, Math.min(snapshotImg.naturalWidth - 1, Math.round(x * scaleX)));
      const pxY = Math.max(0, Math.min(snapshotImg.naturalHeight - 1, Math.round(y * scaleY)));
      sampleCtx.drawImage(snapshotImg, pxX, pxY, 1, 1, 0, 0, 1, 1);
      const d = sampleCtx.getImageData(0, 0, 1, 1).data;
      currentHex = rgbToHex(d[0], d[1], d[2]);
      if (swatchEl) swatchEl.style.background = currentHex;
      if (hexEl && !cancelCopyFlash) hexEl.textContent = getReadout();
    }

    // Position loupe centered on cursor, clamping readout pill inside viewport
    loupeEl.style.left = `${x}px`;
    loupeEl.style.top = `${y}px`;
    loupeEl.hidden = false;

    const pillTop =
      y + LOUPE_SIZE / 2 + 10 + 28 < window.innerHeight
        ? y + LOUPE_SIZE / 2 + 10
        : Math.max(8, y - LOUPE_SIZE / 2 - 34);
    readoutEl.style.left = `${Math.max(70, Math.min(window.innerWidth - 70, x))}px`;
    readoutEl.style.top = `${pillTop}px`;
    readoutEl.hidden = false;
  }

  function onPointerMove(e) {
    if (!enabled || !e.isTrusted) return;
    lastPointer = { x: e.clientX, y: e.clientY, visible: true };
    if (moveRaf) return;
    moveRaf = requestAnimationFrame(() => {
      moveRaf = 0;
      if (enabled) drawLoupe();
    });
  }

  function onPointerLeave(e) {
    if (!e.isTrusted) return;
    lastPointer.visible = false;
    if (loupeEl) loupeEl.hidden = true;
    if (readoutEl) readoutEl.hidden = true;
  }

  function onScrollOrResize() {
    if (!enabled) return;
    // Cancel any in-flight capture and drop stale snapshot immediately so outdated pixels cannot be read
    captureToken++;
    isCapturing = false;
    shell.getHost()?.removeAttribute("data-pb-hidden");
    snapshotImg = null;
    currentHex = "";
    if (loupeEl) loupeEl.hidden = true;
    if (readoutEl) readoutEl.hidden = true;
    scheduleRecapture();
  }

  function onKeyDown(e) {
    if (!enabled || !e.isTrusted) return;
    if (isEditableTarget(e)) return;
    const noMod = !e.ctrlKey && !e.metaKey;
    if (noMod && (e.key === "+" || e.key === "=" || e.key === "]")) {
      changeZoom(1);
    } else if (noMod && (e.key === "-" || e.key === "[")) {
      changeZoom(-1);
    } else if (noMod && !e.altKey && (e.key === "g" || e.key === "G")) {
      toggleGrid();
    } else if (noMod && !e.altKey && (e.key === "r" || e.key === "R")) {
      captureSnapshot();
    } else if (noMod && !e.altKey && (e.key === "p" || e.key === "P") && currentHex) {
      toggleKeptColor();
    } else if (noMod && !e.altKey && (e.key === "c" || e.key === "C") && currentHex) {
      const hexToCopy = currentHex;
      const flashLabel = (msg) => {
        cancelCopyFlash?.();
        if (hexEl) hexEl.textContent = msg;
        cancelCopyFlash = startTimer(() => {
          cancelCopyFlash = null;
          if (hexEl) hexEl.textContent = getReadout() || hexToCopy;
        }, 1100);
      };
      (async () => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(hexToCopy);
            flashLabel(t("commonCopied", undefined, "Copied!"));
            return;
          }
          throw new Error("Clipboard API unavailable");
        } catch {
          try {
            const ta = document.createElement("textarea");
            ta.value = hexToCopy;
            ta.setAttribute("readonly", "");
            ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand("copy");
            ta.remove();
            flashLabel(
              ok
                ? t("commonCopied", undefined, "Copied!")
                : t("cardCopyFailed", undefined, "Copy failed")
            );
          } catch {
            flashLabel(t("cardCopyFailed", undefined, "Copy failed"));
          }
        }
      })();
    }
  }

  function enable() {
    if (enabled) {
      ensureHost();
      syncHudState();
      captureSnapshot();
      return getStatus();
    }
    enabled = true;
    lastError = "";
    ensureHost();
    syncHudState();

    document.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
    document.addEventListener("pointerleave", onPointerLeave, { passive: true });
    window.addEventListener("scroll", onScrollOrResize, { passive: true, capture: true });
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    window.addEventListener("keydown", onKeyDown, { capture: true });

    captureSnapshot();
    return getStatus();
  }

  function disable() {
    enabled = false;
    captureToken++;
    isCapturing = false;
    lastError = "";
    shell.unmount();
    if (moveRaf) {
      cancelAnimationFrame(moveRaf);
      moveRaf = 0;
    }
    cancelRecapture?.();
    cancelCopyFlash?.();
    cancelCopyFlash = null;
    snapshotImg = null;
    currentHex = "";
    keptHex = "";
    lastPointer.visible = false;

    document.removeEventListener("pointermove", onPointerMove, { capture: true });
    document.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("scroll", onScrollOrResize, { capture: true });
    window.removeEventListener("resize", onScrollOrResize);
    window.removeEventListener("keydown", onKeyDown, { capture: true });

    return getStatus();
  }

  function getStatus() {
    return {
      enabled,
      zoom: getZoom(),
      showGrid,
      showCrosshair,
      keptHex,
      ratio: getKeptRatio(),
      lastError,
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "MAG_GET_STATUS") {
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "MAG_SET_ENABLED") {
      sendResponse(message.enabled ? enable() : disable());
      return false;
    }
    if (message?.type === "MAG_SET_OPTIONS") {
      if (typeof message.zoom === "number") {
        const idx = ZOOM_LEVELS.indexOf(message.zoom);
        if (idx >= 0) zoomIndex = idx;
      }
      if (typeof message.showGrid === "boolean") showGrid = message.showGrid;
      if (typeof message.showCrosshair === "boolean") showCrosshair = message.showCrosshair;
      syncHudState();
      if (enabled) drawLoupe();
      sendResponse(getStatus());
      return false;
    }
    if (message?.type === "MAG_RECAPTURE") {
      if (enabled) captureSnapshot();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  window[INSTANCE_KEY] = { enable, disable, getStatus };
})();
