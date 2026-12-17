/**
 * m07 — WebGL Shader Radar.
 *
 * WebGL2 / WebGPU / Three.js / GSAP 120 Hz frame profiler, multi-RAF
 * detector, and live shader dumper.
 *
 * The pure pipeline (`profile`) is a byte-for-byte twin of
 * `crates/oxidefox-daemon/src/capabilities/m07_webgl_shader_radar.rs`. The
 * live profiler (`createFrameProfiler`) instruments a page read-only — it
 * wraps `requestAnimationFrame`, `getContext`, `shaderSource` /
 * `attachShader`, and `createShaderModule` without changing their behavior —
 * and runs the same pipeline on every profiling tick.
 */

import { fnv1a, roundTo } from "../../core/color.mjs";

/** Default frame budget per profiling tick, in milliseconds. */
export const DEFAULT_BUDGET_MS = 16;
/** At most this many RAF invocations are profiled. */
export const MAX_CALLS = 20000;
/** At most this many shaders are dumped. */
export const MAX_DUMP = 16;
/** Shader sources are truncated to this many characters in the dump. */
export const MAX_SOURCE = 4096;
/** At most this many long frames are listed. */
export const MAX_LONG_FRAMES = 20;
/** At most this many uniforms are listed per shader. */
export const MAX_UNIFORMS = 32;

/** Page globals that identify rendering / animation libraries. */
export const LIBRARIES = Object.freeze([
  ["THREE", "Three.js"],
  ["gsap", "GSAP"],
  ["PIXI", "PixiJS"],
  ["BABYLON", "Babylon.js"],
  ["p5", "p5.js"],
  ["regl", "regl"],
]);

const SAMPLE_VERTEX = `#version 300 es
precision highp float;
// Particle positions are animated on the GPU.
in vec3 aPosition;
uniform mat4 uMatrix;
uniform float uTime;
uniform vec2 uResolution;
out float vLife;
void main() {
  vec3 p = aPosition + vec3(sin(uTime + aPosition.y), 0.0, 0.0);
  vLife = fract(uTime * 0.1 + aPosition.z);
  gl_Position = uMatrix * vec4(p, 1.0);
  gl_PointSize = 2.0 * uResolution.y / 1080.0;
}
`;

const SAMPLE_FRAGMENT = `#version 300 es
precision mediump float;
in float vLife;
uniform lowp vec4 uColor;
out vec4 outColor;
void main() {
  outColor = vec4(uColor.rgb, uColor.a * (1.0 - vLife));
}
`;

// --- Helpers ---------------------------------------------------------------------

const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function field(value, key) {
  return isObject(value) && own(value, key) ? value[key] : undefined;
}
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v) => (typeof v === "string" ? v : undefined);
const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
const isWs = (c) => c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\v" || c === "\f";
const isIdent = (c) => /^[A-Za-z0-9_]$/.test(c);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function trimAscii(s) {
  const c = [...s];
  let a = 0;
  let b = c.length;
  while (a < b && isWs(c[a])) a += 1;
  while (b > a && isWs(c[b - 1])) b -= 1;
  return c.slice(a, b).join("");
}
function splitWs(s) {
  const out = [];
  let cur = "";
  for (const c of s) {
    if (isWs(c)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

/** Args-style lookup: nested `params` first, then the top level; `null` is absent. */
function arg(params, key) {
  const nested = field(params, "params");
  const v = isObject(nested) && own(nested, key) ? nested[key] : field(params, key);
  return v === null ? undefined : v;
}

// --- Shader analysis ---------------------------------------------------------------

/**
 * Remove `//` line comments and `/* *\/` block comments.
 * @param {string} source
 * @returns {string}
 */
export function stripComments(source) {
  const c = [...source];
  let out = "";
  let i = 0;
  while (i < c.length) {
    if (c[i] === "/" && c[i + 1] === "/") {
      while (i < c.length && c[i] !== "\n") i += 1;
    } else if (c[i] === "/" && c[i + 1] === "*") {
      i += 2;
      while (i < c.length && !(c[i] === "*" && c[i + 1] === "/")) i += 1;
      i += 2;
      out += " ";
    } else {
      out += c[i];
      i += 1;
    }
  }
  return out;
}

/**
 * The GLSL dialect from a `#version` directive.
 * @param {string} source
 * @returns {string}
 */
export function glslLanguage(source) {
  for (const raw of source.split("\n")) {
    const line = trimAscii(raw);
    if (!line) continue;
    if (line.startsWith("#version")) {
      const rest = trimAscii(line.slice("#version".length));
      if (rest === "300 es") return "GLSL ES 3.00";
      if (rest === "100") return "GLSL ES 1.00";
      return `GLSL ${rest}`;
    }
    break;
  }
  return "GLSL ES 1.00";
}

/**
 * `uniform` declarations of a GLSL shader (interface blocks are skipped).
 * @param {string} source
 * @returns {{ name: string, type: string }[]}
 */
export function glslUniforms(source) {
  const out = [];
  for (const stmt of stripComments(source).split(";")) {
    if (stmt.includes("{") || stmt.includes("}")) continue;
    const tokens = splitWs(stmt);
    const p = tokens.indexOf("uniform");
    if (p < 0) continue;
    let k = p + 1;
    while (k < tokens.length && ["lowp", "mediump", "highp"].includes(tokens[k])) k += 1;
    if (k + 1 >= tokens.length) continue;
    const type = tokens[k];
    for (const part of tokens.slice(k + 1).join("").split(",")) {
      const name = part.split("[")[0];
      if (/^[A-Za-z0-9_]+$/.test(name) && out.length < MAX_UNIFORMS) out.push({ name, type });
    }
  }
  return out;
}

function wgslWords(source) {
  const words = [];
  let cur = "";
  let at = false;
  let prev = " ";
  for (const c of [...stripComments(source), " "]) {
    if (isIdent(c)) {
      if (!cur) at = prev === "@";
      cur += c;
    } else if (cur) {
      words.push([cur, at]);
      cur = "";
    }
    prev = c;
  }
  return words;
}

/**
 * WGSL entry points and `var<uniform>` bindings.
 * @param {string} source
 * @returns {{ entryPoints: { stage: string, name: string }[], uniforms: { name: string, type: string }[] }}
 */
export function wgslSummary(source) {
  const words = wgslWords(source);
  const entryPoints = [];
  const uniforms = [];
  words.forEach(([w, at], i) => {
    if (at && ["vertex", "fragment", "compute"].includes(w)) {
      const f = words.slice(i + 1).findIndex(([x, a]) => x === "fn" && !a);
      if (f >= 0 && words[i + 1 + f + 1]) entryPoints.push({ stage: w, name: words[i + 1 + f + 1][0] });
    }
    if (w === "var" && !at && words[i + 1]?.[0] === "uniform" && words[i + 2]) {
      if (uniforms.length < MAX_UNIFORMS) uniforms.push({ name: words[i + 2][0], type: words[i + 3]?.[0] ?? "" });
    }
  });
  return { entryPoints, uniforms };
}

// --- Frame math --------------------------------------------------------------------

/**
 * Nearest-rank percentile of sorted values.
 * @param {number[]} sorted
 * @param {number} p  Integer percentile.
 * @returns {number}
 */
export function percentile(sorted, p) {
  const rank = Math.floor((p * sorted.length + 99) / 100);
  return sorted[Math.max(rank, 1) - 1];
}

/**
 * Profile ascending frame timestamps.
 * @param {number[]} times  At least two distinct ascending timestamps (ms).
 * @param {number} target   Target frame time (ms), e.g. 1000 / 120.
 * @param {number} budget   Long-frame threshold (ms).
 * @returns {object | null}
 */
export function frameStats(times, target, budget) {
  if (times.length < 2) return null;
  const deltas = [];
  for (let i = 1; i < times.length; i += 1) deltas.push(times[i] - times[i - 1]);
  const n = deltas.length;
  const mean = (times[times.length - 1] - times[0]) / n;
  let v = 0;
  for (const d of deltas) v += (d - mean) * (d - mean);
  const jitter = Math.sqrt(v / n);
  const sorted = [...deltas].sort((a, b) => a - b);
  let dropped = 0;
  const longFrames = [];
  let longFrameCount = 0;
  deltas.forEach((d, i) => {
    const missed = Math.round(d / target) - 1;
    if (missed > 0) dropped += missed;
    if (d > budget) {
      longFrameCount += 1;
      if (longFrames.length < MAX_LONG_FRAMES) longFrames.push({ frame: i + 1, ms: roundTo(d, 2) });
    }
  });
  return {
    count: times.length,
    fps: mean > 0 ? roundTo(1000 / mean, 1) : 0,
    meanMs: roundTo(mean, 2),
    p50Ms: roundTo(percentile(sorted, 50), 2),
    p95Ms: roundTo(percentile(sorted, 95), 2),
    p99Ms: roundTo(percentile(sorted, 99), 2),
    minMs: roundTo(sorted[0], 2),
    maxMs: roundTo(sorted[sorted.length - 1], 2),
    jitterMs: roundTo(jitter, 2),
    dropped,
    longFrameCount,
    longFrames,
  };
}

// --- Pure pipeline -----------------------------------------------------------------

function sampleRaf() {
  const calls = [];
  for (let i = 0; i <= 120; i += 1) {
    const jitter = (((i * 37) % 7) - 3) * 0.05;
    const t = roundTo((i * 1000) / 120 + jitter, 3);
    calls.push({ t, callback: "render" });
    if (i === 10) calls.push({ t, callback: "resize" });
    if (i === 50) calls.push({ t, callback: "render" });
  }
  return calls;
}

function sampleContexts() {
  return [
    {
      type: "webgl2",
      label: "canvas#scene",
      programs: [
        {
          name: "particles",
          shaders: [
            { stage: "vertex", source: SAMPLE_VERTEX },
            { stage: "fragment", source: SAMPLE_FRAGMENT },
          ],
        },
      ],
    },
  ];
}

const withoutFps = ({ fps, ...rest }) => rest;

const BACKENDS = { webgl2: "WebGL2", webgl: "WebGL", "experimental-webgl": "WebGL", webgpu: "WebGPU" };

/**
 * Profile a recorded trace (the capability sample).
 * @param {object} [params]  `raf` | `frames`, `contexts`, `globals`, `refreshRate`, `frameBudgetMs`, `visibility`.
 * @returns {object} The same JSON as the Rust slot.
 */
export function profile(params = {}) {
  const warnings = [];
  const r = finite(arg(params, "refreshRate"));
  const refresh = r !== undefined ? clamp(r, 30, 360) : 120;
  const target = 1000 / refresh;
  const b = finite(arg(params, "frameBudgetMs"));
  const budget = b !== undefined ? clamp(b, 1, 1000) : DEFAULT_BUDGET_MS;
  const rafRaw = arg(params, "raf");
  const framesRaw = arg(params, "frames");

  let calls = [];
  let invalid = 0;
  let sourceLen;
  if (Array.isArray(rafRaw)) {
    sourceLen = rafRaw.length;
    for (const raw of rafRaw.slice(0, MAX_CALLS)) {
      const t = finite(field(raw, "t"));
      if (t === undefined) {
        invalid += 1;
        continue;
      }
      const cb = str(field(raw, "callback"));
      calls.push({ t, callback: cb !== undefined && trimAscii(cb) !== "" ? cb : "anonymous" });
    }
  } else if (Array.isArray(framesRaw)) {
    sourceLen = framesRaw.length;
    for (const raw of framesRaw.slice(0, MAX_CALLS)) {
      const t = finite(raw);
      if (t === undefined) invalid += 1;
      else calls.push({ t, callback: "anonymous" });
    }
  } else {
    calls = sampleRaf();
    sourceLen = calls.length;
  }
  if (sourceLen > MAX_CALLS) warnings.push(`Only the first ${MAX_CALLS} of ${sourceLen} RAF calls were profiled.`);
  if (invalid > 0) warnings.push(`Skipped ${invalid} entry(ies) without a finite timestamp.`);
  if (calls.some((c, i) => i > 0 && c.t < calls[i - 1].t)) {
    warnings.push("Timestamps were out of order and have been sorted.");
    calls.sort((x, y) => x.t - y.t);
  }

  const times = [];
  const loops = [];
  const index = new Map();
  for (const { t, callback } of calls) {
    if (times.length === 0 || times[times.length - 1] !== t) times.push(t);
    const frame = times.length - 1;
    const k = index.get(callback);
    if (k === undefined) {
      index.set(callback, loops.length);
      loops.push({ callback, frames: 1, calls: 1, firstFrame: frame, last: frame });
    } else {
      const l = loops[k];
      l.calls += 1;
      if (l.last !== frame) {
        l.frames += 1;
        l.last = frame;
      }
    }
  }
  const stats = frameStats(times, target, budget);
  if (!stats) warnings.push("Need at least two frames to profile.");
  const visibility = str(arg(params, "visibility"));
  const hidden = visibility !== undefined && asciiLower(visibility) === "hidden";
  const throttled = hidden || (stats !== null && stats.p50Ms >= 100);
  if (throttled) warnings.push("RAF is throttled (background tab); timings are not representative.");
  const overbudget = !throttled && stats !== null && stats.p95Ms > budget;
  const active = loops.filter((l) => l.frames >= 2).length;
  const duplicateCalls = loops.reduce((s, l) => s + (l.calls - l.frames), 0);

  // GPU contexts and shaders.
  const traced = rafRaw !== undefined || framesRaw !== undefined;
  const ctxRaw = arg(params, "contexts");
  const contextsRaw = Array.isArray(ctxRaw) ? ctxRaw : traced ? [] : sampleContexts();
  const contexts = [];
  const backends = [];
  const dump = [];
  let totalShaders = 0;
  let totalPrograms = 0;
  contextsRaw.forEach((raw, ci) => {
    const type = asciiLower(str(field(raw, "type")) ?? "");
    const backend = own(BACKENDS, type) ? BACKENDS[type] : undefined;
    if (!backend) {
      warnings.push(`Skipped context ${ci}: type must be webgl, webgl2, or webgpu.`);
      return;
    }
    if (!backends.includes(backend)) backends.push(backend);
    const wgsl = backend === "WebGPU";
    const label = str(field(raw, "label")) ?? `context-${ci}`;
    const programsRaw = field(raw, "programs");
    const programs = Array.isArray(programsRaw) ? [...programsRaw] : [];
    if (wgsl) {
      const modules = field(raw, "modules");
      for (const m of Array.isArray(modules) ? modules : []) {
        programs.push({ name: field(m, "label") ?? null, shaders: [{ stage: "module", source: field(m, "source") ?? null }] });
      }
    }
    let ctxShaders = 0;
    for (const prog of programs) {
      totalPrograms += 1;
      const pname = str(field(prog, "name")) ?? `program-${totalPrograms}`;
      const shaders = field(prog, "shaders");
      for (const sh of Array.isArray(shaders) ? shaders : []) {
        const stage = asciiLower(str(field(sh, "stage")) ?? "");
        const stages = wgsl ? ["vertex", "fragment", "compute", "module"] : ["vertex", "fragment"];
        const source = str(field(sh, "source"));
        if (source === undefined || !stages.includes(stage)) {
          warnings.push(
            `Skipped a shader of ${pname} in ${label}: it needs a ${stages.join("/")} stage and a source string.`,
          );
          continue;
        }
        totalShaders += 1;
        ctxShaders += 1;
        if (dump.length === MAX_DUMP) continue;
        let language;
        let entryPoints = [];
        let uniforms;
        if (wgsl) {
          language = "WGSL";
          ({ entryPoints, uniforms } = wgslSummary(source));
        } else {
          language = glslLanguage(source);
          uniforms = glslUniforms(source);
        }
        const chars = [...source];
        dump.push({
          context: label,
          program: pname,
          stage,
          language,
          lines: source === "" ? 0 : source.split("\n").length - (source.endsWith("\n") ? 1 : 0),
          chars: chars.length,
          hash: fnv1a(source),
          uniforms,
          entryPoints,
          source: chars.slice(0, MAX_SOURCE).join(""),
          truncated: chars.length > MAX_SOURCE,
        });
      }
    }
    contexts.push({ type, backend, label, shaders: ctxShaders });
  });
  if (totalShaders > MAX_DUMP) warnings.push(`Dumped the first ${MAX_DUMP} of ${totalShaders} shaders.`);
  const gpu = ["WebGPU", "WebGL2", "WebGL"].find((x) => backends.includes(x)) ?? "none";

  // Libraries.
  const g = arg(params, "globals");
  const globals = Array.isArray(g) ? g.filter((x) => typeof x === "string") : traced ? [] : ["THREE", "gsap"];
  const libraries = [];
  for (const name of globals) {
    const hit = LIBRARIES.find(([k]) => k === name);
    if (hit && !libraries.includes(hit[1])) libraries.push(hit[1]);
  }

  const fps = stats ? stats.fps : 0;
  return {
    fps,
    refreshRate: refresh,
    targetFrameMs: roundTo(target, 2),
    frameBudgetMs: budget,
    overbudget,
    throttled,
    frames: stats ? withoutFps(stats) : null,
    multiRaf: active > 1,
    loopCount: active,
    loops: loops.map((l) => ({
      callback: l.callback,
      frames: l.frames,
      calls: l.calls,
      firstFrame: l.firstFrame,
      loop: l.frames >= 2,
    })),
    duplicateCalls,
    gpu,
    backends,
    contexts,
    programs: totalPrograms,
    shaders: totalShaders,
    shaderDump: dump,
    libraries,
    telemetry: { fps, frameMs: stats ? stats.p50Ms : 0, loops: active },
    warnings,
  };
}

// --- Live profiler -----------------------------------------------------------------

/**
 * Instrument a window read-only and profile it on every tick.
 *
 * - `requestAnimationFrame` is wrapped to record `{ t, callback }` per
 *   invocation; callbacks are identified by function identity (their name,
 *   or `callback-N` for anonymous functions).
 * - `getContext` records WebGL / WebGL2 / WebGPU contexts; `shaderSource`,
 *   `attachShader`, and `createShaderModule` record shader sources.
 * - Every `tickMs` (default 1000), the last `window` frames (default 240)
 *   are profiled with {@link profile} and passed to `onTick`.
 *
 * @param {Window} win
 * @param {{ tickMs?: number, window?: number, refreshRate?: number, frameBudgetMs?: number,
 *   onTick?: (profile: object) => void }} [options]
 * @returns {{ snapshot: () => object, stop: () => void }}
 */
export function createFrameProfiler(win, options = {}) {
  const maxFrames = Math.max(2, options.window ?? 240);
  const restore = [];
  const ids = new WeakMap();
  let anon = 0;
  let calls = [];
  const contexts = [];
  const shaderInfo = new WeakMap();

  const idOf = (fn) => {
    if (!ids.has(fn)) ids.set(fn, fn.name || `callback-${(anon += 1)}`);
    return ids.get(fn);
  };
  const patch = (target, name, wrap) => {
    if (!target || typeof target[name] !== "function") return;
    const original = target[name];
    target[name] = wrap(original);
    restore.push(() => {
      target[name] = original;
    });
  };

  patch(win, "requestAnimationFrame", (original) =>
    function requestAnimationFrame(callback) {
      const id = typeof callback === "function" ? idOf(callback) : "anonymous";
      return original.call(this, (t) => {
        calls.push({ t, callback: id });
        if (calls.length > MAX_CALLS) calls = calls.slice(-MAX_CALLS);
        return callback(t);
      });
    },
  );

  const canvasProto = win.HTMLCanvasElement?.prototype;
  patch(canvasProto, "getContext", (original) =>
    function getContext(type, ...rest) {
      const ctx = original.call(this, type, ...rest);
      const kind = typeof type === "string" ? asciiLower(type) : "";
      if (ctx && own(BACKENDS, kind) && !contexts.some((c) => c.ctx === ctx)) {
        const label = this.id ? `canvas#${this.id}` : `canvas-${contexts.length}`;
        contexts.push({ ctx, type: kind, label, programs: new Map(), modules: [] });
      }
      return ctx;
    },
  );
  for (const proto of [win.WebGLRenderingContext?.prototype, win.WebGL2RenderingContext?.prototype]) {
    patch(proto, "shaderSource", (original) =>
      function shaderSource(shader, source) {
        const stage = this.getShaderParameter?.(shader, this.SHADER_TYPE) === this.VERTEX_SHADER ? "vertex" : "fragment";
        shaderInfo.set(shader, { stage, source: String(source) });
        return original.call(this, shader, source);
      },
    );
    patch(proto, "attachShader", (original) =>
      function attachShader(program, shader) {
        const entry = contexts.find((c) => c.ctx === this);
        if (entry) {
          if (!entry.programs.has(program)) entry.programs.set(program, []);
          entry.programs.get(program).push(shader);
        }
        return original.call(this, program, shader);
      },
    );
  }
  patch(win.GPUDevice?.prototype, "createShaderModule", (original) =>
    function createShaderModule(descriptor) {
      let entry = contexts.find((c) => c.type === "webgpu" && c.device === this);
      if (!entry) {
        entry = { ctx: null, device: this, type: "webgpu", label: `gpu-device-${contexts.length}`, programs: new Map(), modules: [] };
        contexts.push(entry);
      }
      entry.modules.push({ label: descriptor?.label ?? null, source: String(descriptor?.code ?? "") });
      return original.call(this, descriptor);
    },
  );

  const snapshot = () => {
    const frameTimes = [...new Set(calls.map((c) => c.t))];
    const keepFrom = frameTimes.length > maxFrames ? frameTimes[frameTimes.length - maxFrames] : -Infinity;
    calls = calls.filter((c) => c.t >= keepFrom);
    const globals = LIBRARIES.map(([k]) => k).filter((k) => {
      try {
        return win[k] !== undefined;
      } catch {
        return false;
      }
    });
    return profile({
      raf: calls,
      contexts: contexts.map((c, i) => ({
        type: c.type,
        label: c.label,
        programs: [...c.programs.entries()].map(([, shaders], j) => ({
          name: `program-${i}-${j}`,
          shaders: shaders.map((s) => shaderInfo.get(s)).filter(Boolean),
        })),
        modules: c.modules,
      })),
      globals,
      visibility: win.document?.visibilityState,
      refreshRate: options.refreshRate,
      frameBudgetMs: options.frameBudgetMs,
    });
  };

  const timer = options.onTick ? win.setInterval(() => options.onTick(snapshot()), options.tickMs ?? 1000) : null;

  return {
    snapshot,
    stop() {
      if (timer !== null) win.clearInterval(timer);
      for (const fn of restore.reverse()) fn();
    },
  };
}

/**
 * A frame profile ({@link profile}) as a Markdown report, for a bug or a PR:
 * timing, loops, GPU contexts, shaders (without their sources) and warnings.
 * @param {object} p A profile.
 * @param {{ url?: string, date?: string }} [meta]
 * @returns {string}
 */
export function profileMarkdown(p, { url = "", date = "" } = {}) {
  const f = p?.frames;
  const lines = ["# OxideFox frame report", ""];
  if (url) lines.push(`- Page: ${url}`);
  if (date) lines.push(`- Date: ${date}`);
  lines.push(`- Target: ${p?.refreshRate ?? "?"} Hz (${p?.targetFrameMs ?? "?"} ms per frame, budget ${p?.frameBudgetMs ?? "?"} ms)`);
  if (p?.throttled) lines.push("- The tab was hidden: the browser throttled its frames.");
  lines.push("", "## Timing", "");
  if (f) {
    lines.push("| fps | p50 | p95 | p99 | max | jitter | dropped | long frames |", "|---|---|---|---|---|---|---|---|");
    lines.push(`| ${p.fps} | ${f.p50Ms} ms | ${f.p95Ms} ms | ${f.p99Ms} ms | ${f.maxMs} ms | ${f.jitterMs} ms | ${f.dropped} | ${f.longFrameCount} |`);
    if (f.longFrames?.length) lines.push("", `Longest frames: ${f.longFrames.map((l) => `#${l.frame} ${l.ms} ms`).join(", ")}`);
  } else {
    lines.push("No frames recorded (the page drew nothing with requestAnimationFrame).");
  }
  const loops = (p?.loops ?? []).filter((l) => l.loop);
  if (loops.length) {
    lines.push("", "## Animation loops", "");
    for (const l of loops) lines.push(`- \`${l.callback}\`: ${l.frames} frames, ${l.calls} calls`);
    if (p.multiRaf) lines.push("", "Several loops run each frame: merge them into one requestAnimationFrame.");
  }
  if (p?.contexts?.length) {
    lines.push("", "## GPU", "");
    for (const c of p.contexts) lines.push(`- ${c.label}: ${c.backend}, ${c.shaders} shader${c.shaders === 1 ? "" : "s"}`);
    for (const d of p.shaderDump ?? []) {
      const uniforms = (d.uniforms ?? []).map((u) => `${u.name}: ${u.type}`).join(", ");
      lines.push(`  - ${d.program} ${d.stage} (${d.language}, ${d.lines} lines, #${d.hash})${uniforms ? ` — ${uniforms}` : ""}`);
    }
  }
  if (p?.libraries?.length) lines.push("", `Libraries: ${p.libraries.join(", ")}`);
  if (p?.warnings?.length) {
    lines.push("", "## Warnings", "");
    for (const w of p.warnings) lines.push(`- ${typeof w === "string" ? w : (w?.message ?? JSON.stringify(w))}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Render a shader viewer: one collapsible entry per dumped shader.
 * @param {HTMLElement} container
 * @param {object[]} shaderDump  The `shaderDump` of a profile.
 * @returns {HTMLElement} The viewer element.
 */
export function renderShaderViewer(container, shaderDump) {
  const doc = container.ownerDocument;
  const root = doc.createElement("div");
  root.className = "oxf-shader-viewer";
  for (const s of shaderDump) {
    const item = doc.createElement("details");
    const summary = doc.createElement("summary");
    const uniforms = s.uniforms.map((u) => `${u.type} ${u.name}`).join(", ");
    summary.textContent = `${s.context} › ${s.program} › ${s.stage} · ${s.language} · ${s.lines} lines · ${s.hash}${
      uniforms ? ` · ${uniforms}` : ""
    }`;
    const pre = doc.createElement("pre");
    pre.textContent = s.truncated ? `${s.source}\n… (truncated)` : s.source;
    item.append(summary, pre);
    root.append(item);
  }
  container.append(root);
  return root;
}

export default {
  id: "m07",
  name: "WebGL Shader Radar",
  summary: "Profile 120Hz frame timing, detect multi-RAF loops, and dump live shaders.",
  keyboardShortcut: "Alt+G",
  targetFiles: [
    "browser-ui/src/capabilities/m07-webgl-shader-radar/index.mjs",
    "crates/oxidefox-daemon/src/capabilities/m07_webgl_shader_radar.rs",
    "docs/specs/m07.md",
  ],

  ping() {
    return { id: this.id, name: this.name, ok: true };
  },

  describe() {
    return {
      id: this.id,
      name: this.name,
      summary: this.summary,
      keyboardShortcut: this.keyboardShortcut,
      targetFiles: this.targetFiles,
    };
  },

  executeSample(params = {}) {
    return profile(params);
  },
};
