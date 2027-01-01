import assert from "node:assert/strict";
import { test } from "node:test";
import { planStrips } from "../../preview/full-page.js";
import { boxBetween, changeBox } from "../../preview/select-area.js";

function assertComplete(strips, { pageHeight, viewHeight, step }) {
  let next = 0;
  for (const { start, height, scroll, offset } of strips) {
    assert.equal(start, next);
    assert.ok(height > 0 && height <= step);
    assert.equal(scroll + offset, start);
    assert.ok(scroll <= Math.max(0, pageHeight - viewHeight));
    assert.ok(offset + height <= viewHeight);
    next += height;
  }
  assert.equal(next, pageHeight);
}

test("planStrips covers each pixel of the page once", () => {
  for (const pageHeight of [1, 500, 844, 845, 2500, 10_001]) {
    for (const viewHeight of [568, 844, 1440]) {
      for (const step of [300, 700, 844, 2000]) {
        const options = { pageHeight, viewHeight, step };
        assertComplete(planStrips(options), options);
      }
    }
  }
});

test("planStrips keeps the scroll position for the first screen", () => {
  const strips = planStrips({ pageHeight: 2000, viewHeight: 844, step: 700 });
  assert.deepEqual(
    strips.map(({ start, height, scroll, isFirst }) => [start, height, scroll, isFirst]),
    [
      [0, 700, 0, true],
      [700, 144, 0, true],
      [844, 700, 844, false],
      [1544, 456, 1156, false],
    ]
  );
});

test("boxBetween gives whole pixels for each direction", () => {
  const box = { x: 10, y: 20, width: 31, height: 6 };
  assert.deepEqual(boxBetween({ x: 10.4, y: 20 }, { x: 40.2, y: 25.1 }), box);
  assert.deepEqual(boxBetween({ x: 40.2, y: 25.1 }, { x: 10.4, y: 20 }), box);
});

test("changeBox keeps the box inside the page", () => {
  const box = { x: 90, y: 0, width: 10, height: 10 };
  const limits = { width: 100, height: 50 };
  assert.deepEqual(changeBox(box, [10, 0], false, limits), box);
  assert.deepEqual(changeBox(box, [0, 60], false, limits), { ...box, y: 40 });
  assert.deepEqual(changeBox(box, [5, 60], true, limits), { ...box, height: 50 });
  assert.deepEqual(changeBox(box, [-50, -50], true, limits), { ...box, width: 1, height: 1 });
});
