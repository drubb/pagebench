// Takes pictures of the page in the preview frame, at full size and without the device frame.
// Chrome only takes pictures of the visible tab. If the frame is larger than the canvas, the
// preview moves it step by step behind the canvas, and joins the pictures of all parts.

// Chrome allows two pictures per second
const MIN_INTERVAL_MS = 550;
// Time for the page to draw a part that was outside the window before
const PAINT_MS = 150;

let nextPictureAt = 0;

export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function takePicture(signal) {
  await wait(Math.max(PAINT_MS, nextPictureAt - performance.now()));
  signal.throwIfAborted();
  // The picture shows the active tab, which must still be this one
  const { active, windowId } = await chrome.tabs.getCurrent();
  if (!active) throw new Error("The preview tab is not visible.");
  nextPictureAt = performance.now() + MIN_INTERVAL_MS;
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  if (!(await chrome.tabs.getCurrent()).active) throw new Error("The preview tab is not visible.");
  return createImageBitmap(await (await fetch(dataUrl)).blob());
}

// All values are in pixels of the screen, so that the parts fit together at each zoom level
function measureCanvas(canvas) {
  const ratio = window.devicePixelRatio;
  const rect = canvas.getBoundingClientRect();
  const left = Math.ceil(rect.left * ratio);
  const top = Math.ceil(rect.top * ratio);
  return {
    ratio,
    left,
    top,
    width: Math.floor(rect.right * ratio) - left,
    height: Math.floor(rect.bottom * ratio) - top,
    windowWidth: Math.round(window.innerWidth * ratio),
  };
}

// Shows the frame at full size while fn runs, and restores the preview afterwards. The class
// "is-capturing" of the canvas hides everything except the frame.
// fn gets the size of the frame and of the canvas in pixels of the screen, and two functions:
// showPart() moves the frame, and drawPart() draws a region of the frame into a picture.
export async function openFrame({ canvas, stage, frame, signal }, fn) {
  const { scrollLeft, scrollTop } = canvas;
  canvas.classList.add("is-capturing");
  canvas.scrollTo(0, 0);
  try {
    const area = measureCanvas(canvas);
    const { ratio } = area;
    const size = frame.getBoundingClientRect();

    // Moves the frame so that this point of it is at the top left corner of the canvas
    const showPart = (x, y) => {
      stage.style.transform = `translate(${(area.left - x) / ratio}px, ${(area.top - y) / ratio}px)`;
    };

    // onShow() runs before each picture and gets the visible part of the frame
    const drawPart = async (context, region, target, onShow) => {
      for (let y = 0; y < region.height; y += area.height) {
        for (let x = 0; x < region.width; x += area.width) {
          const part = {
            x: region.x + x,
            y: region.y + y,
            width: Math.min(area.width, region.width - x),
            height: Math.min(area.height, region.height - y),
          };
          showPart(part.x, part.y);
          await onShow?.(part);
          const picture = await takePicture(signal);
          const isSame = JSON.stringify(measureCanvas(canvas)) === JSON.stringify(area);
          if (!isSame || Math.abs(picture.width - area.windowWidth) > 1) {
            throw new Error("The size of the window changed.");
          }
          const { width, height } = part;
          const toX = target.x + x;
          const toY = target.y + y;
          context.drawImage(picture, area.left, area.top, width, height, toX, toY, width, height);
          picture.close();
        }
      }
    };

    return await fn({
      ratio,
      area,
      width: Math.floor(size.width * ratio),
      height: Math.floor(size.height * ratio),
      showPart,
      drawPart,
    });
  } finally {
    stage.style.transform = "";
    canvas.classList.remove("is-capturing");
    canvas.scrollTo(scrollLeft, scrollTop);
  }
}

// The size is in CSS pixels, for the file name
export async function toPicture(result, ratio) {
  return {
    blob: await result.convertToBlob({ type: "image/png" }),
    width: Math.round(result.width / ratio),
    height: Math.round(result.height / ratio),
  };
}

// The visible area of the page, or a region of it in CSS pixels
export function captureFrame(view, region = null) {
  return openFrame(view, async ({ ratio, width, height, drawPart }) => {
    const x = Math.floor((region?.x ?? 0) * ratio);
    const y = Math.floor((region?.y ?? 0) * ratio);
    const right = region ? Math.min(width, Math.round((region.x + region.width) * ratio)) : width;
    const bottom = region
      ? Math.min(height, Math.round((region.y + region.height) * ratio))
      : height;
    const part = { x, y, width: right - x, height: bottom - y };
    const result = new OffscreenCanvas(part.width, part.height);
    await drawPart(result.getContext("2d"), part, { x: 0, y: 0 });
    return toPicture(result, ratio);
  });
}

export function copyImage(blob) {
  return navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
}

export function saveFile(blob, name) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // The download reads the address after this function ends
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
