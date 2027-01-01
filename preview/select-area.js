// Lets the user draw a box over the page in the preview, with the pointer or with the keyboard.

// Smaller boxes are clicks
const MIN_DRAG = 5;
// One pixel for each key press, and faster while the key is down
const KEY_STEP = 1;
const KEY_REPEAT_STEP = 10;
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The box between two points, in whole pixels
export function boxBetween(a, b) {
  const x = Math.floor(Math.min(a.x, b.x));
  const y = Math.floor(Math.min(a.y, b.y));
  return {
    x,
    y,
    width: Math.ceil(Math.max(a.x, b.x)) - x,
    height: Math.ceil(Math.max(a.y, b.y)) - y,
  };
}

// Arrow keys move the box, or change its size at the right and bottom edge
export function changeBox(box, [dx, dy], isResize, limits) {
  if (isResize) {
    return {
      ...box,
      width: clamp(box.width + dx, 1, limits.width - box.x),
      height: clamp(box.height + dy, 1, limits.height - box.y),
    };
  }
  return {
    ...box,
    x: clamp(box.x + dx, 0, limits.width - box.width),
    y: clamp(box.y + dy, 0, limits.height - box.height),
  };
}

// Resolves to the box in CSS pixels of the page. Rejects if the signal is aborted.
// The layer is inside the scaled frame, so its own pixels are those of the page.
export function selectArea({ layer, boxEl, sizeEl, signal }) {
  let box = null;
  let dragStart = null;

  const limits = () => ({ width: layer.offsetWidth, height: layer.offsetHeight });

  function draw(next) {
    box = next;
    boxEl.hidden = !box;
    if (!box) return;
    boxEl.style.left = `${box.x}px`;
    boxEl.style.top = `${box.y}px`;
    boxEl.style.width = `${box.width}px`;
    boxEl.style.height = `${box.height}px`;
    sizeEl.textContent = `${box.width} × ${box.height}`;
  }

  function pointOf(e) {
    const rect = layer.getBoundingClientRect();
    const { width, height } = limits();
    return {
      x: clamp(((e.clientX - rect.left) * width) / rect.width, 0, width),
      y: clamp(((e.clientY - rect.top) * height) / rect.height, 0, height),
    };
  }

  const listeners = new AbortController();
  const options = { signal: listeners.signal };

  return new Promise((resolve, reject) => {
    layer.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0) return;
        layer.setPointerCapture(e.pointerId);
        dragStart = pointOf(e);
        draw(null);
      },
      options
    );
    layer.addEventListener(
      "pointermove",
      (e) => {
        if (dragStart) draw(boxBetween(dragStart, pointOf(e)));
      },
      options
    );
    layer.addEventListener(
      "pointerup",
      () => {
        if (!dragStart) return;
        dragStart = null;
        if (box && box.width >= MIN_DRAG && box.height >= MIN_DRAG) resolve(box);
        else draw(null);
      },
      options
    );
    layer.addEventListener(
      "pointercancel",
      () => {
        dragStart = null;
        draw(null);
      },
      options
    );
    layer.addEventListener(
      "keydown",
      (e) => {
        const arrow = ARROWS[e.key];
        if ((!arrow && e.key !== "Enter") || dragStart) return;
        e.preventDefault();
        const { width, height } = limits();
        if (!box) {
          // The first key shows a box in the middle
          const from = { x: width / 4, y: height / 4 };
          draw(boxBetween(from, { x: from.x * 3, y: from.y * 3 }));
        } else if (arrow) {
          const step = e.repeat ? KEY_REPEAT_STEP : KEY_STEP;
          const move = arrow.map((value) => value * step);
          draw(changeBox(box, move, e.shiftKey, limits()));
        } else if (!e.repeat) {
          resolve(box);
        }
      },
      options
    );
    signal.addEventListener("abort", () => reject(signal.reason), options);
    draw(null);
    layer.hidden = false;
    layer.tabIndex = 0;
    // The canvas must not scroll to the start of the frame
    layer.focus({ preventScroll: true });
  }).finally(() => {
    listeners.abort();
    layer.hidden = true;
  });
}
