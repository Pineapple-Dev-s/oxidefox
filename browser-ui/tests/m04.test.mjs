import test from "node:test";
import assert from "node:assert/strict";

import m04, {
  analyzeImageData,
  compare,
  parseImage,
  renderOverlay,
  resample,
  sampleImages,
  stepOpacity,
  syncScroll,
  toCssPixels,
} from "../src/capabilities/m04-onion-skin-split/index.mjs";

test("m04 sample keeps the documented contract", () => {
  const out = m04.executeSample({});
  assert.equal(out.mode, "split");
  assert.equal(out.blend, "pixel-diff");
  assert.equal(out.rulers, true);
  assert.equal(out.reference, "about:blank");
  assert.equal(out.localhost, "http://localhost:3000");
  assert.equal(out.opacity, 0.5);
});

test("m04 diff percentage math is exact", () => {
  const { diff } = compare({});
  assert.equal(diff.changedPixels, 268);
  assert.equal(diff.comparedPixels, 6048);
  assert.equal(diff.ignoredPixels, 96, "transparent pixels count as no change");
  assert.equal(diff.percentage, 4.43);
  assert.equal(diff.match, 95.57);
  assert.equal(diff.verdict, "drift");
  assert.deepEqual(diff.regions[0], { x: 8, y: 20, width: 26, height: 8, pixels: 208 });

  const tiny = compare({
    referenceImage: { rows: ["ab"], palette: { a: "#000", b: "#808080" } },
    localhostImage: { rows: ["ab"], palette: { a: "#0a0a0a", b: "#888" } },
  });
  assert.equal(tiny.diff.verdict, "identical", "differences under the threshold match");
  const strict = compare({
    referenceImage: { rows: ["ab"], palette: { a: "#000", b: "#808080" } },
    localhostImage: { rows: ["ab"], palette: { a: "#0a0a0a", b: "#888" } },
    threshold: 0,
  });
  assert.equal(strict.diff.percentage, 100);
});

test("m04 normalizes device pixel ratio and viewport size", () => {
  const [, localhost] = sampleImages();
  assert.equal(localhost.width, 192);
  const css = toCssPixels(localhost);
  assert.deepEqual([css.width, css.height], [96, 64]);
  const gray = resample({ width: 2, height: 1, dpr: 1, px: [[0, 0, 0, 255], [255, 255, 255, 255]] }, 1, 1);
  assert.deepEqual(gray.px[0], [128, 128, 128, 255]);
  const out = compare({
    referenceImage: { rows: ["aaa", "aaa"], palette: { a: "#000" } },
    localhostImage: { rows: ["aaaa", "aaaa", "aaaa", "aaaa"], palette: { a: "#000" }, dpr: 2 },
  });
  assert.deepEqual(out.viewport.compared, { width: 2, height: 2 });
  assert.match(out.warnings[0], /differ in size/);
});

test("m04 degrades to side by side without a diff", () => {
  const blocked = compare({ referenceBlocked: true });
  assert.equal(blocked.mode, "side-by-side");
  assert.equal(blocked.degraded, true);
  assert.equal(blocked.diff, null);
  assert.match(blocked.warnings[0], /cross-origin/);
  assert.equal(parseImage({ rows: ["x"], palette: { a: "red" } }, "reference").ok, false);
  assert.equal(parseImage({ width: 1, height: 1, hex: "00000g" }, "reference").ok, false);
});

test("m04 scroll sync and opacity shortcuts", () => {
  assert.deepEqual(syncScroll(500, 2000, 3000, 1000), [0.5, 1000]);
  assert.deepEqual(syncScroll(-5, 2000, 3000, 1000), [0, 0]);
  assert.equal(stepOpacity(0.5, { key: "]" }), 0.6);
  assert.equal(stepOpacity(0.5, { key: "{", shiftKey: true }), 0.25);
  assert.equal(stepOpacity(0.95, { key: "]" }), 1);
  assert.equal(stepOpacity(0.5, { key: "x" }), null);
});

test("m04 analyzes canvas ImageData and paints the overlay", () => {
  const make = (pixels) => ({ width: 2, height: 1, data: Uint8ClampedArray.from(pixels.flat()) });
  const result = analyzeImageData(make([[0, 0, 0, 255], [0, 0, 0, 255]]), make([[0, 0, 0, 255], [255, 255, 255, 255]]), {
    mode: "diff",
  });
  assert.equal(result.fields.diff.changedPixels, 1);
  assert.deepEqual([...result.overlay.slice(3, 6)], [194, 65, 12], "changed pixels are rust in diff-only mode");
  const ctx = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) {
      this.painted = image;
    },
  };
  renderOverlay(ctx, result);
  assert.deepEqual([...ctx.painted.data.slice(4, 8)], [194, 65, 12, 255]);
});
