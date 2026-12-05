import test from "node:test";
import assert from "node:assert/strict";

import m07, {
  createFrameProfiler,
  frameStats,
  glslLanguage,
  glslUniforms,
  percentile,
  profile,
  profileMarkdown,
  renderShaderViewer,
  stripComments,
  wgslSummary,
} from "../src/capabilities/m07-webgl-shader-radar/index.mjs";

test("m07 sample keeps the documented contract", () => {
  const out = m07.executeSample({});
  assert.equal(out.fps, 120);
  assert.equal(out.multiRaf, false);
  assert.equal(out.shaders, 2);
  assert.equal(out.gpu, "WebGL2");
  assert.equal(out.frameBudgetMs, 16);
  assert.equal(out.overbudget, false);
  assert.equal(out.duplicateCalls, 1);
  assert.deepEqual(out.libraries, ["Three.js", "GSAP"]);
  assert.deepEqual(out.telemetry, { fps: 120, frameMs: 8.43, loops: 1 });
  assert.deepEqual(out.shaderDump[0].uniforms.map((u) => u.name), ["uMatrix", "uTime", "uResolution"]);
  assert.equal(out.shaderDump[0].lines, 14);
});

test("m07 FPS math: mean, percentiles, jitter, drops, long frames", () => {
  const s = frameStats([0, 10, 20, 40, 50], 1000 / 60, 16);
  assert.equal(s.fps, 80);
  assert.equal(s.meanMs, 12.5);
  assert.equal(s.p50Ms, 10);
  assert.equal(s.p95Ms, 20);
  assert.equal(s.jitterMs, 4.33);
  assert.deepEqual(s.longFrames, [{ frame: 3, ms: 20 }]);
  assert.equal(frameStats([0, 8.33, 33.33, 41.66], 1000 / 120, 16).dropped, 2);
  assert.equal(frameStats([5], 8, 16), null);
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 99), 4);
});

test("m07 multi-RAF counting dedupes by callback identity", () => {
  const out = profile({
    raf: [
      { t: 0, callback: "three" },
      { t: 0, callback: "gsap" },
      { t: 0, callback: "three" },
      { t: 8, callback: "gsap" },
      { t: 8, callback: "three" },
      { t: 16, callback: "once" },
      { t: 16, callback: "three" },
    ],
  });
  assert.equal(out.multiRaf, true);
  assert.equal(out.loopCount, 2);
  assert.equal(out.duplicateCalls, 1);
  assert.deepEqual(out.loops[0], { callback: "three", frames: 3, calls: 4, firstFrame: 0, loop: true });
  assert.equal(out.gpu, "none");
  const single = profile({ frames: [0, 8, 16, 24] });
  assert.equal(single.multiRaf, false);
  assert.equal(single.fps, 125);
});

test("m07 throttling and the overbudget flag", () => {
  assert.equal(profile({ frames: [0, 1000, 2000] }).throttled, true);
  assert.equal(profile({ frames: [0, 1000, 2000] }).overbudget, false);
  const slow = profile({ frames: [0, 20, 40, 60] });
  assert.equal(slow.overbudget, true);
  assert.equal(slow.frames.longFrameCount, 3);
  assert.equal(profile({ frames: [0, 8], visibility: "hidden" }).throttled, true);
});

test("m07 shader summaries", () => {
  assert.equal(stripComments("a // b\nc /* d */ e"), "a \nc   e");
  assert.equal(glslLanguage("\n#version 300 es\n"), "GLSL ES 3.00");
  assert.equal(glslLanguage("void main(){}"), "GLSL ES 1.00");
  assert.deepEqual(glslUniforms("uniform highp vec2 a, b[4]; /* uniform float x; */ uniform sampler2D tex;"), [
    { name: "a", type: "vec2" },
    { name: "b", type: "vec2" },
    { name: "tex", type: "sampler2D" },
  ]);
  assert.deepEqual(wgslSummary("var<uniform> u : P; @vertex fn vs() {} @compute @workgroup_size(8) fn cs() {}"), {
    entryPoints: [
      { stage: "vertex", name: "vs" },
      { stage: "compute", name: "cs" },
    ],
    uniforms: [{ name: "u", type: "P" }],
  });
});

test("m07 live profiler instruments RAF and shaders read-only", () => {
  const rafQueue = [];
  class FakeGl {
    constructor() {
      this.VERTEX_SHADER = 1;
      this.SHADER_TYPE = 2;
    }
    getShaderParameter(shader) {
      return shader.type;
    }
    shaderSource() {
      return "ok";
    }
    attachShader() {}
  }
  const gl = new FakeGl();
  class FakeCanvas {
    getContext(type) {
      return type === "webgl2" ? gl : null;
    }
  }
  const originalRaf = (cb) => rafQueue.push(cb);
  const win = {
    requestAnimationFrame: originalRaf,
    HTMLCanvasElement: FakeCanvas,
    WebGL2RenderingContext: FakeGl,
    THREE: {},
    document: { visibilityState: "visible" },
  };
  const profiler = createFrameProfiler(win);
  const canvas = new FakeCanvas();
  canvas.id = "scene";
  const ctx = canvas.getContext("webgl2");
  const vs = { type: 1 };
  const program = {};
  assert.equal(ctx.shaderSource(vs, "uniform float uTime;"), "ok");
  ctx.attachShader(program, vs);
  function render() {
    win.requestAnimationFrame(render);
  }
  function hud() {
    win.requestAnimationFrame(hud);
  }
  win.requestAnimationFrame(render);
  win.requestAnimationFrame(hud);
  for (let frame = 0; frame < 5; frame += 1) {
    for (const cb of rafQueue.splice(0)) cb(frame * 8.33);
  }
  const out = profiler.snapshot();
  assert.equal(out.multiRaf, true);
  assert.deepEqual(out.loops.map((l) => l.callback), ["render", "hud"]);
  assert.equal(out.gpu, "WebGL2");
  assert.equal(out.shaderDump[0].context, "canvas#scene");
  assert.deepEqual(out.shaderDump[0].uniforms, [{ name: "uTime", type: "float" }]);
  assert.deepEqual(out.libraries, ["Three.js"]);
  profiler.stop();
  assert.equal(win.requestAnimationFrame, originalRaf);

  const appended = [];
  const el = () => ({ append: (...k) => appended.push(...k) });
  const container = { ownerDocument: { createElement: el }, append() {} };
  renderShaderViewer(container, out.shaderDump);
  assert.ok(appended.length >= 3);
});

test("a frame profile exports as a Markdown report without shader sources", () => {
  const md = profileMarkdown(profile({}), { url: "http://localhost:5173/", date: "2026-12-02" });
  assert.match(md, /^# OxideFox frame report\n/);
  assert.match(md, /- Page: http:\/\/localhost:5173\//);
  assert.match(md, /\| 120 \| 8\.43 ms \|/);
  assert.match(md, /- `render`: 121 frames/);
  assert.match(md, /particles fragment \(GLSL ES 3\.00, 8 lines/);
  assert.doesNotMatch(md, /gl_Position/, "no shader source");
  const empty = profileMarkdown(profile({ raf: [] }));
  assert.match(empty, /No frames recorded/);
});
