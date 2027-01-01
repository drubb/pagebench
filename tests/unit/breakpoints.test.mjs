import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getChangeWidths, groupBreakpoints } from "../../preview/breakpoints.js";

const MEDIA = {
  "(min-width: 768px)": [768],
  "(max-width: 767px)": [768],
  "(max-width: 767.98px)": [768],
  "(max-width: 768px)": [769],
  "(min-width: 767.5px)": [768],
  "(min-width: 48em)": [768],
  "(max-width: 47.9375rem)": [768],
  "(min-width:.5px)": [1],
  "screen and (min-width: 600px) and (max-width: 899px)": [600, 900],
  "not all and (min-width: 600px)": [600],
  "(width >= 600px)": [600],
  "(width > 600px)": [601],
  "(width < 600px)": [600],
  "(width <= 600px)": [601],
  "(600px <= width < 900px)": [600, 900],
  "(900px >= width > 600px)": [601, 901],
  "(width: 600px)": [600, 601],
  "(width = 600px)": [600, 601],
  "(min-width: 600px), (min-width: 900px)": [600, 900],
  "print, (min-width: 600px)": [600],
  "print and (min-width: 600px)": [],
  "only print and (min-width: 600px)": [],
  "(min-device-width: 600px)": [],
  "(device-width >= 600px)": [],
  "(min-height: 600px)": [],
  "(orientation: landscape)": [],
  "(prefers-color-scheme: dark)": [],
  "(min-width: calc(600px + 1em))": [],
  "": [],
};

describe("breakpoints", () => {
  for (const [text, widths] of Object.entries(MEDIA)) {
    it(`reads ${text || "an empty list"}`, () => {
      assert.deepEqual([...getChangeWidths(text)].sort(), widths);
    });
  }

  it("adds up the rules and leaves out widths that the preview cannot show", () => {
    const media = [
      { text: "(min-width: 768px)", rules: 5 },
      { text: "(max-width: 767.98px)", rules: 2 },
      { text: "(min-width: 768px) and (max-width: 991px)", rules: 1 },
      { text: "(min-width: 500px)", rules: 0 },
      { text: "(min-width: 0px)", rules: 3 },
      { text: "(min-width: 200px)", rules: 3 },
      { text: "(min-width: 201px)", rules: 3 },
      { text: "(min-width: 4001px)", rules: 3 },
    ];
    assert.deepEqual(groupBreakpoints(media), [
      { width: 201, rules: 3 },
      { width: 768, rules: 8 },
      { width: 992, rules: 1 },
    ]);
  });
});
