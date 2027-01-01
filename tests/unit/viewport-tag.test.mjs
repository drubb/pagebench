import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getLayoutSize } from "../../preview/viewport-tag.js";

// Layout widths that the phone emulation of Chrome gives for these tags at 390 × 844
const WIDTHS = [
  [null, 980],
  ["", 980],
  ["width=device-width", 390],
  ["width=device-width, initial-scale=1", 390],
  ["width=device-width; initial-scale=1", 390],
  ["width=device-width initial-scale=1", 390],
  ["WIDTH = Device-Width", 390],
  ["initial-scale=1", 390],
  ["width=1024", 1024],
  ["width=800px", 800],
  ["width=320", 320],
  ["width=320, initial-scale=1", 390],
  ["width=1200, initial-scale=1", 1200],
  ["width=750.6", 750],
  ["width=99999", 10_000],
  ["width=0", 78],
  ["width=-5", 980],
  ["width=auto", 980],
  ["width=", 980],
  ["width:device-width", 980],
  ["width=device-height", 844],
  ["initial-scale=0.5", 780],
  ["initial-scale=.8", 487],
  ["initial-scale=2", 195],
  ["initial-scale=0", 1560],
  ["initial-scale=-1", 980],
  ["initial-scale=yes", 390],
  ["width=device-width, initial-scale=0.5", 780],
  ["width=device-width, initial-scale=2", 390],
  ["width=device-width, maximum-scale=0.5", 780],
  ["initial-scale=1, maximum-scale=0.5", 780],
  ["initial-scale=0.5, minimum-scale=1", 390],
  ["maximum-scale=1", 980],
  ["minimum-scale=1", 980],
  ["user-scalable=no", 980],
  ["viewport-fit=cover", 980],
  ["width=device-width, width=500", 500],
];

describe("layout size from the viewport tag", () => {
  it("gives the same widths as Chrome on a phone", () => {
    for (const [content, width] of WIDTHS) {
      assert.equal(getLayoutSize(content, { width: 390, height: 844 }).width, width, content);
    }
  });

  it("keeps the shape of the screen", () => {
    const size = (content, width, height) => getLayoutSize(content, { width, height });
    assert.deepEqual(size(null, 390, 844), { width: 980, height: 2121 });
    assert.deepEqual(size(null, 844, 390), { width: 980, height: 453 });
    assert.deepEqual(size("width=device-width", 412, 915), { width: 412, height: 915 });
  });

  it("does not make a page without a tag narrower than the screen", () => {
    const screen = { width: 1024, height: 1366 };
    assert.deepEqual(getLayoutSize(null, screen), screen);
    assert.equal(getLayoutSize("user-scalable=no", screen).width, 980);
  });
});
