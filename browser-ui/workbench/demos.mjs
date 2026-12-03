/**
 * Live demos: one mount function per slot, each driving the slot's real
 * exported API (the same code the HUD ships). A mount receives the demo
 * container and a context, and returns an optional cleanup function that the
 * shell calls when the user navigates away.
 *
 * Context (`ctx`):
 * - `show(result, source)`  update the slot page's tiles and result viewer;
 * - `run(params)`           call `capability.execute` through the bridge;
 * - `log(text, level)`      append to the run log;
 * - `chrome`                the live m15 Zen chrome driving this page;
 * - `onChrome(fn)`          subscribe to m15 repaints (returns unsubscribe);
 * - `profiler`              the live m07 frame profiler of this window;
 * - `openCommandBar()`      open the m11 command bar.
 */

import { h, append, esc, copyButton, jsonView, needsHttp } from "./ui.mjs";
import { distillElement } from "../src/core/dom-distiller.mjs";
import { installElementStealer } from "../src/capabilities/m01-element-stealer/index.mjs";
import { scanDocument, extract } from "../src/capabilities/m02-skill-extractor/index.mjs";
import { installConsolePipe } from "../src/capabilities/m03-console-error-pipe/index.mjs";
import { sampleImages, analyze, renderOverlay } from "../src/capabilities/m04-onion-skin-split/index.mjs";
import { createTweaker } from "../src/capabilities/m05-visual-vibe-tweaker/index.mjs";
import { createSyncWall, PRESET_SETS } from "../src/capabilities/m06-responsive-sync-wall/index.mjs";
import { renderShaderViewer } from "../src/capabilities/m07-webgl-shader-radar/index.mjs";
import { createSniffer, generate, renderPanelHtml, bundleGeneratedCode } from "../src/capabilities/m08-network-to-code/index.mjs";
import { createVault, installVaultShortcut } from "../src/capabilities/m09-skills-prompt-vault/index.mjs";
import { captureAccessibilityTree, buildOptInPrompt } from "../src/capabilities/m10-agent-tab-pilot/index.mjs";
import { scanPage, audit, watchAudit } from "../src/capabilities/m12-anti-slop-xray/index.mjs";
import { group, createWorkspaceSwitcher } from "../src/capabilities/m13-git-repo-workspaces/index.mjs";
import { fillForm, createIdGenerator, decodeJwt, hexToOklch, oklchToHex } from "../src/capabilities/m14-dev-test-armory/index.mjs";

const DEMO_PAGE = new URL("./demo-page.html", import.meta.url).href;
const FIXTURE = new URL("./fixtures/users.json", import.meta.url).href;

/** Same-origin access to a frame's document, or `null` (file://, cross-origin). */
function frameDoc(frame) {
  try {
    const doc = frame.contentDocument;
    return doc && doc.body ? doc : null;
  } catch {
    return null;
  }
}

/** Resolve once an iframe has loaded (or immediately if it already has). */
function frameReady(frame) {
  return new Promise((resolve) => {
    if (frameDoc(frame)?.readyState === "complete") resolve();
    else frame.addEventListener("load", () => resolve(), { once: true });
  });
}

function demoFrame(title) {
  return h("iframe", { class: "frame", src: DEMO_PAGE, title, loading: "lazy" });
}

function swatchesOf(colors) {
  return h(
    "div",
    { class: "swatches" },
    colors.map((c) =>
      h(
        "div",
        { class: "swatch", title: `${c.role ?? ""} ${c.oklch ?? ""}` },
        h("div", { style: { background: c.oklch ?? c.hex ?? c.value ?? c } }),
        h("span", {}, c.role ? `${c.role}` : ""),
        h("span", {}, c.hex ?? c.oklch ?? String(c)),
      ),
    ),
  );
}

// --- m01 Element Stealer ---------------------------------------------------------

function m01(el, ctx) {
  const zone = h(
    "div",
    { class: "steal-zone", id: "m01-zone" },
    h("header", { class: "hero dark", role: "banner", "data-api-key": "sk_live_demo" }, h("h2", {}, "Ship faster with Acme"), h("p", {}, "The deployment platform for teams who care about craft."), h("span", { class: "chip", tabindex: "0" }, "Start free")),
    h("div", { class: "cols" }, h("div", { class: "card", tabindex: "0" }, h("h3", {}, "Pricing card"), h("p", { class: "hint" }, "Steal me to get my layout, colors and motion as a prompt."))),
  );
  const armed = h("input", { type: "checkbox", id: "m01-armed" });
  const out = h("div", {});
  const render = (result) => {
    out.textContent = "";
    const prompt = result.prompt ?? "";
    append(out, [
      h("p", { class: "hint" }, h("b", {}, result.group ? `${result.count} elements` : `<${result.tag}>`), " · ", h("code", {}, result.selectorGroup ?? result.deepSelector ?? result.selector ?? "")),
      result.palette?.length ? swatchesOf(result.palette) : null,
      h("pre", { class: "code", style: { marginTop: "12px" } }, prompt),
      h("div", { class: "row", style: { marginTop: "8px" } }, copyButton("Copy prompt", () => prompt, "btn")),
    ]);
    ctx.show(result, "live: element stealer");
    ctx.log(`m01 stole ${result.group ? `${result.count} elements` : result.deepSelector ?? result.tag}`);
  };
  const uninstall = installElementStealer(document, { onCapture: render, highlightClass: "oxf-steal-highlight" });
  const onClick = (event) => {
    if (!armed.checked || event.altKey || !zone.contains(event.target)) return;
    event.preventDefault();
    render(distillElement(event.target));
  };
  zone.addEventListener("click", onClick, true);
  append(el, [
    h("p", { class: "hint" }, h("kbd", {}, "Alt"), "+Click any element (anywhere on this page) to steal it. ", h("kbd", {}, "Alt"), "+", h("kbd", {}, "Shift"), "+Click several, then release ", h("kbd", {}, "Alt"), " for a group. Focus an element and press ", h("kbd", {}, "Alt"), "+", h("kbd", {}, "Enter"), " for the keyboard path. Secrets such as ", h("code", {}, "data-api-key"), " are redacted."),
    h("div", { class: "row" }, h("label", { class: "ctl", for: "m01-armed" }, armed, "Plain click steals inside the zone (for systems where Alt+Click moves windows)")),
    zone,
    out,
  ]);
  return () => {
    uninstall();
    zone.removeEventListener("click", onClick, true);
  };
}

// --- m02 Skill Extractor -----------------------------------------------------------

function m02(el, ctx) {
  const frame = demoFrame("Demo page for the skill extractor");
  const out = h("div", {});
  const runOn = (doc, view, label) => {
    const scan = scanDocument(doc, { view });
    const result = extract(scan);
    out.textContent = "";
    append(out, [
      h("p", { class: "hint" }, `${label}: ${scan.samples.length} elements sampled, ${Object.keys(scan.variables).length} CSS variables.`),
      swatchesOf(result.colors),
      h("div", { class: "row", style: { marginTop: "12px" } }, copyButton("Copy SKILL.md", () => result.markup, "btn")),
      h("pre", { class: "code" }, result.markup),
    ]);
    ctx.show(result, `live: ${label}`);
    ctx.log(`m02 extracted ${result.colors.length} colors from ${label}`);
  };
  const fromDemo = h("button", { class: "btn", type: "button" }, "Extract from demo page");
  fromDemo.addEventListener("click", async () => {
    await frameReady(frame);
    const doc = frameDoc(frame);
    if (!doc) {
      out.replaceChildren(needsHttp("Scanning the demo frame"));
      return;
    }
    runOn(doc, frame.contentWindow, "demo page");
  });
  const fromSelf = h("button", { class: "btn ghost", type: "button", onclick: () => runOn(document, window, "workbench") }, "Extract from this workbench");
  append(el, [h("p", { class: "hint" }, "Samples every visible element's computed colors and type, clusters them in OKLCH, fits a type scale, and writes a SKILL.md an AI can load."), h("div", { class: "row" }, fromDemo, fromSelf), frame, out]);
}

// --- m03 Console Error Pipe --------------------------------------------------------

function m03(el, ctx) {
  const list = h("ul", { class: "feed" });
  const counts = h("p", { class: "hint" });
  const seen = new Map();
  let captured = 0;
  const installed = installConsolePipe({
    target: window,
    onTrap: (trap) => {
      captured += 1;
      seen.set(trap.fingerprint, Math.max(seen.get(trap.fingerprint) ?? 0, trap.count ?? 1));
      queueMicrotask(render);
    },
  });
  function render() {
    const raw = installed.pipe.stats;
    const s = typeof raw === "function" ? raw.call(installed.pipe) : raw ?? null;
    list.textContent = "";
    for (const trap of installed.feed.slice(-12).reverse()) {
      list.append(
        h(
          "li",
          {},
          h("span", { class: `pill ${trap.level === "warn" ? "warn" : "err"}` }, trap.kind ?? trap.level),
          h("span", { class: "grow" }, trap.message, trap.source ? h("span", { class: "muted" }, ` — ${trap.source}${trap.line ? `:${trap.line}` : ""}`) : null),
          (seen.get(trap.fingerprint) ?? 1) > 1 ? h("span", { class: "pill info" }, `×${seen.get(trap.fingerprint)}`) : null,
          trap.redactions ? h("span", { class: "pill warn" }, `${trap.redactions} redacted`) : null,
        ),
      );
    }
    const feed = installed.feed;
    const stats = s && typeof s === "object" ? Object.entries(s).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k} ${v}`).join(" · ") : "";
    counts.textContent = `${feed.length} unique trap${feed.length === 1 ? "" : "s"} forwarded to the AI feed${stats ? ` · ${stats}` : ""}.`;
    if (!captured) return; // keep the deterministic sample until the first trap
    const redactions = feed.reduce((n, t) => n + (t.redactions ?? 0), 0);
    ctx.show({ captured, forwarded: feed.length, collapsed: s?.collapsed ?? captured - feed.length, redactions, evicted: s?.evicted ?? 0, feed: feed.slice(-12) }, "live: console pipe");
  }
  const fire = (label, fn) => h("button", { class: "btn ghost", type: "button", onclick: fn }, label);
  append(el, [
    h("p", { class: "hint" }, "The pipe is installed on this window while the panel is open. Trigger real errors: repeats collapse into one entry, secrets are redacted, and noise never reaches the AI feed."),
    h(
      "div",
      { class: "row" },
      fire("console.error", () => console.error(new TypeError("Cannot read properties of undefined (reading 'map')"))),
      fire("Uncaught exception", () => setTimeout(() => { throw new RangeError("Maximum call stack size exceeded (demo)"); })),
      fire("Unhandled rejection", () => { Promise.reject(new Error("fetch /api/cart failed: 502 Bad Gateway")); }),
      fire("Repeat ×5", () => { for (let i = 0; i < 5; i += 1) console.error("Hydration failed: server rendered 3 items, client 4"); }),
      fire("Leak a token", () => console.warn("Auth failed for token=sk_live_9f8e7d6c5b4a password=hunter2")),
    ),
    counts,
    list,
  ]);
  render();
  return () => installed.restore();
}

// --- m04 Onion Skin Split ------------------------------------------------------------

function drawImage(canvas, img) {
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx2d = canvas.getContext("2d");
  const data = ctx2d.createImageData(img.width, img.height);
  img.px.forEach((p, i) => data.data.set(p[3] === 0 ? [40, 40, 46, 255] : p, i * 4));
  ctx2d.putImageData(data, 0, 0);
}

function m04(el, ctx) {
  const [ref, loc] = sampleImages();
  const cRef = h("canvas", { class: "pix", "aria-label": "Reference snapshot" });
  const cLoc = h("canvas", { class: "pix", "aria-label": "Localhost snapshot" });
  const cOut = h("canvas", { class: "pix", "aria-label": "Diff overlay" });
  drawImage(cRef, ref);
  drawImage(cLoc, loc);
  const mode = h("select", {}, ["split", "onion", "diff", "side-by-side"].map((m) => h("option", { value: m }, m)));
  const blend = h("select", {}, ["pixel-diff", "normal"].map((b) => h("option", { value: b }, b)));
  const opacity = h("input", { type: "range", min: "0", max: "1", step: "0.05", value: "0.5" });
  const threshold = h("input", { type: "range", min: "0", max: "128", step: "1", value: "12" });
  const thLabel = h("span", { class: "mono" }, "12");
  const summary = h("p", { class: "hint" });
  const update = () => {
    thLabel.textContent = threshold.value;
    const settings = { mode: mode.value, blend: blend.value, opacity: Number(opacity.value), threshold: Number(threshold.value), rulers: true };
    const t0 = performance.now();
    const result = analyze(ref, loc, settings);
    const ms = performance.now() - t0;
    cOut.width = result.width;
    cOut.height = result.height;
    renderOverlay(cOut.getContext("2d"), result);
    const f = result.fields;
    summary.textContent = `${f.diff?.summary ?? ""} ${f.drift?.summary ?? ""} Analyzed in ${ms.toFixed(1)} ms.`.trim();
    ctx.show({ mode: settings.mode, blend: settings.blend, ...f, warnings: result.warnings }, "live: onion skin");
  };
  for (const c of [mode, blend, opacity, threshold]) c.addEventListener("input", update);
  const onKey = (e) => {
    if (e.target.closest?.("input, textarea, select")) return;
    if (e.key === "[" || e.key === "]") {
      opacity.value = String(Math.min(1, Math.max(0, Number(opacity.value) + (e.key === "]" ? 0.1 : -0.1))));
      update();
    } else if (["1", "2", "3"].includes(e.key) && !e.altKey && !e.metaKey && !e.ctrlKey) {
      mode.value = ["split", "onion", "diff"][Number(e.key) - 1];
      update();
    }
  };
  document.addEventListener("keydown", onKey);
  append(el, [
    h("p", { class: "hint" }, "The built-in pair: a 1× reference and a 2× localhost build where the button moved 2 px and a text line appeared. The 2× build is normalized to CSS pixels, then diffed and drift-searched. Keys: ", h("kbd", {}, "["), " ", h("kbd", {}, "]"), " opacity, ", h("kbd", {}, "1"), h("kbd", {}, "2"), h("kbd", {}, "3"), " mode."),
    h("div", { class: "row" }, h("label", { class: "ctl" }, "mode", mode), h("label", { class: "ctl" }, "blend", blend), h("label", { class: "ctl" }, "opacity", opacity), h("label", { class: "ctl" }, "threshold", threshold, thLabel)),
    h(
      "div",
      { class: "cols" },
      h("div", {}, cRef, h("p", { class: "pix-label" }, "reference · 96×64 @1×")),
      h("div", {}, cLoc, h("p", { class: "pix-label" }, "localhost · 192×128 @2×")),
      h("div", {}, cOut, h("p", { class: "pix-label" }, "overlay · orange = changed, green = match")),
    ),
    summary,
  ]);
  update();
  return () => document.removeEventListener("keydown", onKey);
}

// --- m05 Visual Vibe Tweaker -------------------------------------------------------

function m05(el, ctx) {
  const prompt = h("pre", { class: "code" });
  const patch = h("pre", { class: "code" });
  const tweaker = createTweaker(document, {
    storage: null,
    onChange: (result) => {
      prompt.textContent = result.prompt || "No changes yet. Move a control.";
      patch.textContent = result.patch || "";
      undo.disabled = !result.undoable;
      redo.disabled = !result.redoable;
      ctx.show(result, "live: vibe tweaker");
    },
  });
  const control = (label, input, apply) => {
    input.addEventListener("change", () => {
      const r = apply(input.value);
      if (r?.rejected?.length) ctx.log(`m05 rejected: ${r.rejected[0].error ?? JSON.stringify(r.rejected[0])}`, "warn");
    });
    return h("label", { class: "ctl" }, label, input);
  };
  const undo = h("button", { class: "btn ghost", type: "button", onclick: () => tweaker.undo() }, "Undo");
  const redo = h("button", { class: "btn ghost", type: "button", onclick: () => tweaker.redo() }, "Redo");
  const free = h("input", { type: "text", placeholder: "e.g. box-shadow: 0 8px 24px oklch(0% 0 0 / 0.2)", style: { flex: "1", minWidth: "260px" } });
  const freeBtn = h("button", { class: "btn ghost", type: "button" }, "Apply");
  freeBtn.addEventListener("click", () => {
    const m = /^\s*([a-z-]+)\s*:\s*(.+?);?\s*$/i.exec(free.value);
    if (!m) return ctx.log("m05: write `property: value`", "warn");
    const r = tweaker.set(".ox-vibe-card", m[1], m[2]);
    if (r.rejected?.length) ctx.log(`m05 rejected: ${r.rejected[0].error ?? JSON.stringify(r.rejected[0])}`, "warn");
  });
  append(el, [
    h("p", { class: "hint" }, "Every control is a validated mutation on an undoable AST; the preview stylesheet is the net result, and the prompt describes the exact code change. Unknown properties get suggestions."),
    h(
      "div",
      { class: "row" },
      control("button bg", h("input", { type: "color", value: "#0f172a" }), (v) => tweaker.set(".ox-vibe-btn", "background-color", v)),
      control("button text", h("input", { type: "color", value: "#ffffff" }), (v) => tweaker.set(".ox-vibe-btn", "color", v)),
      control("radius", h("input", { type: "range", min: "0", max: "28", value: "8" }), (v) => tweaker.set(".ox-vibe-btn", "border-radius", `${v}px`)),
      control("card radius", h("input", { type: "range", min: "0", max: "32", value: "12" }), (v) => tweaker.set(".ox-vibe-card", "border-radius", `${v}px`)),
      control("weight", h("select", {}, ["400", "500", "600", "700", "800"].map((w) => h("option", { value: w, selected: w === "600" }, w))), (v) => tweaker.set(".ox-vibe-btn", "font-weight", v)),
    ),
    h("div", { class: "row" }, free, freeBtn, undo, redo, h("button", { class: "btn ghost", type: "button", onclick: () => tweaker.dispose() || tweaker.state() }, "Reset")),
    h("div", { class: "vibe-stage" }, h("div", { class: "ox-vibe-card" }, h("h4", {}, "Upgrade to Pro"), h("p", {}, "Unlimited previews, faster builds, priority support."), h("button", { class: "ox-vibe-btn", type: "button" }, "Upgrade now"))),
    h("div", { class: "cols", style: { marginTop: "12px" } }, h("div", {}, h("p", { class: "pix-label" }, "AI prompt"), prompt, copyButton("Copy prompt", () => prompt.textContent)), h("div", {}, h("p", { class: "pix-label" }, "CSS patch"), patch)),
  ]);
  tweaker.state();
  return () => tweaker.dispose();
}

// --- m06 Responsive Sync Wall ------------------------------------------------------

function m06(el, ctx) {
  const wallBox = h("div", { class: "wall" });
  const preset = h("select", {}, Object.keys(PRESET_SETS).map((p) => h("option", { value: p }, p)));
  const toggles = ["scroll", "pointer", "input"].map((kind) => {
    const box = h("input", { type: "checkbox", checked: true });
    box.addEventListener("change", () => wall?.setSync(kind, box.checked));
    return h("label", { class: "ctl" }, box, kind);
  });
  let wall = null;
  const mount = () => {
    wall?.destroy();
    wallBox.textContent = "";
    wall = createSyncWall(wallBox, { url: DEMO_PAGE, preset: preset.value, sync: "scroll+pointer+input", onChange: (s) => ctx.show(s, "live: sync wall") });
    ctx.show(wall.state(), "live: sync wall");
  };
  preset.addEventListener("change", mount);
  append(el, [
    h("p", { class: "hint" }, "Each viewport is a real iframe of the demo page, scaled to fit. Scroll, move the pointer, or type in the sign-up form in any pane: the others follow. Password fields are never mirrored."),
    location.protocol === "file:" ? needsHttp("Driving the viewports") : null,
    h("div", { class: "row" }, h("label", { class: "ctl" }, "preset", preset), ...toggles),
    wallBox,
  ]);
  mount();
  return () => wall?.destroy();
}

// --- m07 WebGL Shader Radar ----------------------------------------------------------

const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
uniform float u_time;
uniform vec2 u_resolution;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  float r = 0.5 + 0.5 * sin(u_time + uv.x * 6.0);
  float g = 0.2 + 0.3 * sin(u_time * 0.7 + uv.y * 5.0);
  outColor = vec4(r, g * 0.6, 0.05, 1.0);
}`;

function startScene(canvas) {
  const gl = canvas.getContext("webgl2");
  if (!gl) return null;
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  gl.useProgram(program);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "a_pos");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uTime = gl.getUniformLocation(program, "u_time");
  const uRes = gl.getUniformLocation(program, "u_resolution");
  let raf = 0;
  let stopped = false;
  const renderScene = (t) => {
    if (stopped) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(uTime, t / 1000);
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    raf = requestAnimationFrame(renderScene);
  };
  raf = requestAnimationFrame(renderScene);
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}

function m07(el, ctx) {
  const canvas = h("canvas", { class: "scene", id: "radar-scene", width: "480", height: "270" });
  const viewer = h("div", {});
  const stats = h("p", { class: "hint" });
  const stopScene = startScene(canvas);
  let rogue = null;
  const rogueBtn = h("button", { class: "btn ghost", type: "button" }, "Start a rogue RAF loop");
  rogueBtn.addEventListener("click", () => {
    if (rogue) {
      rogue.stop = true;
      rogue = null;
      rogueBtn.textContent = "Start a rogue RAF loop";
      return;
    }
    rogue = { stop: false };
    const r = rogue;
    const rogueLoop = () => { if (!r.stop) requestAnimationFrame(rogueLoop); };
    requestAnimationFrame(rogueLoop);
    rogueBtn.textContent = "Stop the rogue loop";
  });
  const jank = h("button", { class: "btn ghost", type: "button" }, "Inject 3 long frames");
  jank.addEventListener("click", () => {
    let n = 0;
    const jankFrame = () => {
      const until = performance.now() + 45;
      while (performance.now() < until) { /* burn the frame budget on purpose */ }
      if ((n += 1) < 3) requestAnimationFrame(jankFrame);
    };
    requestAnimationFrame(jankFrame);
  });
  let shown = -1;
  const refresh = () => {
    const p = ctx.profiler.snapshot();
    if (!p.frames) {
      stats.textContent = "Collecting frames…";
      return;
    }
    stats.textContent = `${p.fps} fps · p50 ${p.frames.p50Ms} ms · p95 ${p.frames.p95Ms} ms · jitter ${p.frames.jitterMs} ms · ${p.loopCount} RAF loop${p.loopCount === 1 ? "" : "s"}${p.multiRaf ? " (multi-RAF!)" : ""} · ${p.gpu ?? "no GPU context"}`;
    if (p.shaderDump.length !== shown) {
      shown = p.shaderDump.length;
      viewer.textContent = "";
      renderShaderViewer(viewer, p.shaderDump);
    }
    ctx.show(p, "live: frame profiler");
  };
  const timer = setInterval(refresh, 1000);
  append(el, [
    h("p", { class: "hint" }, "The radar instruments this window read-only: every requestAnimationFrame callback, every WebGL context, every shader source. The scene below compiles two shaders; the chrome's own ", h("code", {}, "tick"), " loop and the scene's ", h("code", {}, "renderScene"), " loop both show up."),
    stopScene ? canvas : h("div", { class: "notice" }, "WebGL2 is unavailable in this browser; the profiler still measures frame timing."),
    h("div", { class: "row", style: { marginTop: "12px" } }, rogueBtn, jank),
    stats,
    viewer,
  ]);
  setTimeout(refresh, 300);
  return () => {
    clearInterval(timer);
    stopScene?.();
    if (rogue) rogue.stop = true;
  };
}

// --- m08 Network To Code -----------------------------------------------------------

function m08(el, ctx) {
  const sniffer = createSniffer(window, { filter: (url) => url.includes("/fixtures/") });
  const panel = h("div", {});
  const showResult = (result) => {
    panel.innerHTML = renderPanelHtml(result);
    panel.querySelectorAll("[data-m08-copy]").forEach((btn) => {
      btn.className = "btn ghost";
      const file = btn.getAttribute("data-m08-copy");
      btn.addEventListener("click", async () => {
        const text = bundleGeneratedCode(result, file === "*" ? undefined : file);
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = "Copied ✓";
        } catch {
          btn.textContent = "Copy failed";
        }
      });
    });
    panel.querySelectorAll("pre").forEach((pre) => pre.classList.add("code"));
    ctx.show(result, "live: network to code");
  };
  const fetchBtn = h("button", { class: "btn", type: "button" }, "fetch(\"fixtures/users.json\")");
  fetchBtn.addEventListener("click", async () => {
    try {
      const res = await fetch(FIXTURE, { headers: { Authorization: "Bearer sk_live_demo_secret", Accept: "application/json" } });
      await res.text();
      await new Promise((r) => setTimeout(r, 0));
      const records = sniffer.records();
      ctx.log(`m08 sniffed ${records.length} request(s)`);
      showResult(generate({ records }));
    } catch (error) {
      panel.replaceChildren(needsHttp("Sniffing a real fetch"), h("p", { class: "err-text" }, String(error)));
    }
  });
  const pasted = h("textarea", { spellcheck: "false" });
  pasted.value = JSON.stringify({ id: "ord_123", total: 49.9, currency: "EUR", items: [{ sku: "OX-1", qty: 2 }], shipped: false, coupon: null }, null, 2);
  const endpoint = h("input", { type: "text", value: "/api/orders/:id" });
  const genBtn = h("button", { class: "btn ghost", type: "button" }, "Generate from JSON");
  genBtn.addEventListener("click", () => {
    try {
      showResult(generate({ endpoint: endpoint.value, method: "GET", sample: JSON.parse(pasted.value) }));
    } catch (error) {
      ctx.log(`m08: ${error.message}`, "warn");
    }
  });
  append(el, [
    h("p", { class: "hint" }, "A real fetch with an Authorization header goes through the sniffer: the header is redacted before it is stored, and the response becomes a TypeScript interface, a Zod schema, a typed client, and a Rust mock route."),
    h("div", { class: "row" }, fetchBtn),
    h("div", { class: "row" }, h("label", { class: "ctl" }, "endpoint", endpoint), genBtn),
    pasted,
    h("div", { style: { marginTop: "12px" } }, panel),
  ]);
  return () => sniffer.restore();
}

// --- m09 Skills Prompt Vault -------------------------------------------------------

function m09(el, ctx) {
  let storage = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  const vault = createVault({ storage, storageKey: "oxidefox:workbench:m09" });
  const input = h("input", { type: "search", placeholder: "Search skills, rules, snippets… (try “buton”)", style: { flex: "1" }, "aria-label": "Search the vault" });
  const kind = h("select", {}, h("option", { value: "" }, "all kinds"), ["skill", "rule", "snippet"].map((k) => h("option", { value: k }, k)));
  const results = h("ul", { class: "feed" });
  const meta = h("p", { class: "hint" });
  const preview = h("pre", { class: "code" }, "Pick a result to preview it.");
  const target = h("textarea", { placeholder: "Insert target: a plain text field (snippets go in as text, never HTML)." });
  let current = null;
  const mark = (text, ranges) => {
    let html = "";
    let at = 0;
    const chars = Array.from(text);
    for (const [s, e] of ranges ?? []) {
      html += esc(chars.slice(at, s).join("")) + `<mark>${esc(chars.slice(s, e).join(""))}</mark>`;
      at = e;
    }
    return html + esc(chars.slice(at).join(""));
  };
  const runSearch = () => {
    const out = vault.search(input.value, { kind: kind.value || undefined, limit: 8 });
    results.textContent = "";
    for (const r of out.results) {
      const li = h(
        "li",
        { style: { cursor: "pointer" }, tabindex: "0" },
        h("span", { class: `pill ${r.pinned ? "warn" : "info"}` }, r.kind),
        h("span", { class: "grow" }, h("b", { html: mark(r.name, r.highlights) }), h("span", { class: "muted" }, ` — ${r.preview}`)),
        h("span", { class: "muted" }, r.match),
      );
      const pick = () => {
        current = vault.get(r.name);
        preview.textContent = current?.body ?? "";
      };
      li.addEventListener("click", pick);
      li.addEventListener("keydown", (e) => e.key === "Enter" && pick());
      results.append(li);
    }
    meta.textContent = `${out.total} result${out.total === 1 ? "" : "s"} of ${vault.size} entries · measured ${out.measuredMs} ms (budget ${out.budgetMs} ms)${out.suggestion ? ` · did you mean “${out.suggestion}”?` : ""}${out.message ? ` · ${out.message}` : ""}`;
    ctx.show(out, "live: vault search");
  };
  input.addEventListener("input", runSearch);
  kind.addEventListener("change", runSearch);
  const insert = h("button", { class: "btn ghost", type: "button" }, "Insert into field");
  insert.addEventListener("click", () => {
    if (current) vault.insertSnippet(target, current.name);
  });
  const uninstall = installVaultShortcut(document, () => input.focus());
  append(el, [
    h("p", { class: "hint" }, "Trie + fuzzy index with real latency measurement. ", h("kbd", {}, "Ctrl/Cmd"), "+", h("kbd", {}, "Shift"), "+", h("kbd", {}, "S"), " focuses the search. Entries and pins stay in this browser's local storage."),
    h("div", { class: "row" }, input, kind),
    meta,
    results,
    h("div", { class: "cols", style: { marginTop: "12px" } }, preview, h("div", {}, target, h("div", { class: "row", style: { marginTop: "8px" } }, insert, copyButton("Copy", () => preview.textContent)))),
  ]);
  input.value = "button";
  runSearch();
  return uninstall;
}

// --- m10 Agent Tab Pilot -----------------------------------------------------------

function m10(el, ctx) {
  const frame = demoFrame("Demo page for the agent tab pilot");
  const dialog = h("div", {});
  const treeBox = h("div", {});
  const ask = h("button", { class: "btn", type: "button" }, "Request agent access to the demo page");
  ask.addEventListener("click", async () => {
    await frameReady(frame);
    const doc = frameDoc(frame);
    const root = doc?.body ?? document.querySelector("#panel");
    const source = doc ? "demo page" : "workbench panel";
    const prompt = buildOptInPrompt({ tabId: 7, origin: doc ? location.origin : "workbench", scope: { maxActions: 12, maxDepth: 6, expiresInMs: 60000 } });
    dialog.replaceChildren(
      h(
        "div",
        { class: "card", role: "alertdialog", "aria-label": prompt.title, style: { borderColor: "var(--ox-amber)" } },
        h("h3", {}, prompt.title),
        h("p", { class: "hint" }, prompt.message),
        h("ul", { class: "hint" }, prompt.details.map((d) => h("li", {}, d))),
        h(
          "div",
          { class: "row" },
          prompt.actions.map((a) =>
            h(
              "button",
              {
                class: a.id === "deny" ? "btn ghost" : "btn",
                type: "button",
                autofocus: a.id === prompt.defaultAction,
                onclick: async () => {
                  dialog.textContent = "";
                  const tree = captureAccessibilityTree(root, { maxNodes: 2000 });
                  const result = await ctx.run({ ...a.params, tree });
                  renderTree(result, source);
                },
              },
              a.label,
            ),
          ),
        ),
      ),
    );
    dialog.querySelector("[autofocus]")?.focus();
  });
  function renderTree(result, source) {
    treeBox.textContent = "";
    if (!result.optIn) {
      treeBox.append(h("p", { class: "hint" }, "Denied: the agent received nothing, not even the tree."));
      return;
    }
    append(treeBox, [
      h("p", { class: "hint" }, `${source}: ${result.treeNodes} nodes compressed to ${result.compressedNodes} (${Math.round(result.compression * 100)}%). Token ${result.token?.id ?? ""} is ${result.token?.status}, scoped to ${result.scope?.maxActions} actions.`),
      h(
        "div",
        { class: "tree" },
        (result.tree ?? []).map((n) => h("div", { style: { paddingLeft: `${(n.depth ?? 0) * 14}px` } }, h("span", { class: "role" }, n.role), n.name ? ` “${n.name}”` : "", n.states?.length ? h("span", { class: "muted" }, ` [${n.states.join(", ")}]`) : "", h("span", { class: "muted" }, ` #${n.id}`))),
      ),
    ]);
  }
  append(el, [
    h("p", { class: "hint" }, "Nothing is automated without an explicit, per-tab opt-in. Deny is the default. On allow, the live accessibility tree of the demo page is captured and compressed into the semantic skeleton the agent sees."),
    h("div", { class: "row" }, ask),
    dialog,
    treeBox,
    frame,
  ]);
}

// --- m11 Raycast Command Bar -------------------------------------------------------

function m11(el, ctx) {
  const input = h("input", { type: "search", placeholder: "Type a query, e.g. “nuke” or “zen”", style: { flex: "1" } });
  const list = h("ul", { class: "feed" });
  const exec = h("div", {});
  const run = async (keys = []) => {
    const result = await ctx.run({ query: input.value, keys, origin: "http://localhost:3000" });
    list.textContent = "";
    result.matched.slice(0, 8).forEach((m, i) => {
      const chars = Array.from(m.command);
      const hit = new Set(m.positions);
      const li = h(
        "li",
        { style: { cursor: "pointer" } },
        h("span", { class: "grow", html: chars.map((c, j) => (hit.has(j) ? `<mark>${esc(c)}</mark>` : esc(c))).join("") }),
        h("span", { class: "muted" }, `${m.title} · ${m.category} · ${m.score}`),
      );
      li.addEventListener("click", () => run([...Array(i).fill("ArrowDown"), "Enter"]));
      list.append(li);
    });
    if (result.emptyState) list.append(h("li", {}, h("span", { class: "grow muted" }, result.emptyState)));
    exec.replaceChildren(result.executed ? jsonView(result.executed) : h("p", { class: "hint" }, `${result.matched.length} matches · modeled latency ${result.latencyMs} ms (${result.telemetry.model}). Click a command to execute it.`));
  };
  input.addEventListener("input", () => run());
  append(el, [
    h("p", { class: "hint" }, "The bar you open with ", h("kbd", {}, "Ctrl/Cmd"), "+", h("kbd", {}, "K"), " anywhere on this site is m11. Below, every keystroke goes through ", h("code", {}, "capability.execute"), "; clicking a result replays the arrow keys and Enter, and shows the command's effect (the nuke only ever targets loopback origins)."),
    h("div", { class: "row" }, input, h("button", { class: "btn", type: "button", onclick: () => ctx.openCommandBar() }, "Open the real bar")),
    list,
    h("div", { style: { marginTop: "12px" } }, exec),
  ]);
  run();
}

// --- m12 Anti-Slop X-Ray -----------------------------------------------------------

function m12(el, ctx) {
  const frame = demoFrame("Demo page for the anti-slop x-ray");
  const gauge = h("div", { class: "gauge" }, h("div", {}, "—"));
  const checks = h("div", {});
  let watcher = null;
  const render = (report, label) => {
    const color = { pass: "var(--ox-green)", warn: "var(--ox-amber)", fail: "var(--ox-red)" }[report.severity] ?? "var(--ox-muted)";
    gauge.style.setProperty("--v", String(report.score));
    gauge.style.setProperty("--c", color);
    gauge.firstChild.textContent = String(report.score);
    checks.replaceChildren(
      h("p", { class: "hint" }, `${label}: ${report.summary}`),
      h(
        "table",
        { class: "t" },
        h("tr", {}, ["rule", "weight", "value", "threshold", ""].map((t) => h("th", {}, t))),
        report.checks.map((c) => h("tr", {}, h("td", {}, c.rule), h("td", {}, c.weight), h("td", {}, String(c.value)), h("td", {}, String(c.threshold)), h("td", {}, h("span", { class: `pill ${c.pass ? "" : "err"}` }, c.pass ? "pass" : "fail")))),
      ),
      report.signals?.length ? h("ul", { class: "hint" }, report.signals.map((s) => h("li", {}, `${s.signal}: ${s.detail}`))) : null,
    );
    ctx.show(report, `live: x-ray (${label})`);
  };
  const auditDemo = h("button", { class: "btn", type: "button" }, "Watch the demo page");
  auditDemo.addEventListener("click", async () => {
    await frameReady(frame);
    const doc = frameDoc(frame);
    if (!doc) return checks.replaceChildren(needsHttp("Auditing the demo frame"));
    watcher?.stop();
    watcher = watchAudit(doc, { view: frame.contentWindow, debounceMs: 250, onReport: (r) => render(r, "demo page") });
  });
  const slop = h("button", { class: "btn ghost", type: "button" }, "Inject AI slop");
  slop.addEventListener("click", async () => {
    await frameReady(frame);
    const doc = frameDoc(frame);
    if (!doc) return checks.replaceChildren(needsHttp("Editing the demo frame"));
    if (!watcher) auditDemo.click();
    const s = doc.createElement("section");
    s.setAttribute("data-slop", "");
    s.innerHTML = `<div style="background:linear-gradient(135deg,#7c3aed,#ec4899);padding:13px 27px;border-radius:22px;box-shadow:0 0 40px #a855f7;color:#e9d5ff"><h2 style="font-size:31px">Unlock the power of seamless, cutting-edge synergy</h2><p style="color:#f5d0fe">Elevate your workflow with our revolutionary, game-changing platform. Delve into a robust tapestry of innovation.</p><a href="#" style="font-size:10px;padding:1px">learn more</a></div>`;
    doc.querySelector("main")?.prepend(s);
  });
  const clean = h("button", { class: "btn ghost", type: "button" }, "Remove slop");
  clean.addEventListener("click", () => frameDoc(frame)?.querySelectorAll("[data-slop]").forEach((n) => n.remove()));
  const self = h("button", { class: "btn ghost", type: "button", onclick: () => render(audit(scanPage(document)), "workbench") }, "Audit this workbench");
  append(el, [
    h("p", { class: "hint" }, "Measures the live DOM: WCAG contrast, layout shift, tap targets, spacing scale, and AI-slop tells (purple gradients, glow, buzzwords). The watcher re-audits on every DOM change."),
    h("div", { class: "row" }, auditDemo, slop, clean, self),
    h("div", { class: "cols" }, h("div", { style: { display: "grid", placeItems: "center" } }, gauge), frame),
    checks,
  ]);
  return () => watcher?.stop();
}

// --- m13 Git Repo Workspaces -------------------------------------------------------

function m13(el, ctx) {
  const result = group({});
  const table = h("div", {});
  const box = h("div", {});
  const showWorkspace = (name) => {
    const w = result.workspaces.find((x) => x.name === name);
    if (!w) return;
    const tabs = result.tabs.filter((t) => w.tabs.includes(t.id));
    table.replaceChildren(
      h("p", { class: "hint" }, `${w.name} · ${w.kind}${w.root ? ` · ${w.root}` : ""}${w.partition ? ` · cookie partition ${w.partition}` : ""}`),
      h("table", { class: "t" }, h("tr", {}, ["tab", "url", "matched via"].map((t) => h("th", {}, t))), tabs.map((t) => h("tr", {}, h("td", {}, t.id), h("td", {}, t.url ?? ""), h("td", {}, t.via ?? "")))),
    );
    ctx.log(`m13 switched to ${name}`);
  };
  const switcher = createWorkspaceSwitcher(box, result, { onSwitch: showWorkspace });
  append(el, [
    h("p", { class: "hint" }, "Tabs grouped by Git repository, with the local dev-server port radar and per-workspace cookie partitions. ", h("kbd", {}, "Alt"), "+", h("kbd", {}, "W"), " cycles workspaces."),
    box,
    table,
    h(
      "div",
      { class: "cols", style: { marginTop: "12px" } },
      h("div", {}, h("p", { class: "pix-label" }, "port radar"), h("ul", { class: "feed" }, result.radar.map((r) => h("li", {}, h("span", { class: `pill ${r.open ? "" : "info"}` }, `:${r.port}`), h("span", { class: "grow" }, r.open ? `${r.server ?? "http"} · ${r.status ?? ""} → ${r.workspace ?? "unbound"}` : "closed"))))),
      h("div", {}, h("p", { class: "pix-label" }, "conflicts & cookie risks"), h("ul", { class: "feed" }, [
            ...result.conflicts.map((c) => h("li", {}, h("span", { class: "pill warn" }, c.kind), h("span", { class: "grow" }, c.message))),
            ...(result.isolation?.sharedCookieRisks ?? []).map((c) =>
              h("li", {}, h("span", { class: `pill ${c.mitigated ? "" : "err"}` }, c.mitigated ? "isolated" : "shared"), h("span", { class: "grow" }, `${c.workspaces.join(" ↔ ")} share localhost cookies across :${c.ports.join(", :")}${c.mitigated ? "; partitioned per workspace" : ""}`)),
            ),
          ]),
        ),
    ),
  ]);
  showWorkspace(result.active);
  ctx.show(result, "live: workspaces");
  return () => switcher.destroy();
}

// --- m14 Dev Test Armory -----------------------------------------------------------

function m14(el, ctx) {
  const seed = h("input", { type: "text", value: "oxidefox", "aria-label": "Seed" });
  const form = h(
    "form",
    { class: "armory-form", onsubmit: (e) => e.preventDefault() },
    ...[["full_name", "Full name", "text"], ["email", "Email", "email"], ["phone", "Phone", "tel"], ["birthdate", "Birth date", "date"], ["company", "Company", "text"], ["website", "Website", "url"], ["zip", "Postal code", "text"], ["password", "Password", "password"]].map(([name, label, type]) =>
      h("label", { class: "ctl", style: { display: "grid" } }, label, h("input", { type, name, id: `m14-${name}` })),
    ),
  );
  const fill = h("button", { class: "btn", type: "button" }, "Fill form");
  fill.addEventListener("click", () => {
    const r = fillForm(form, { seed: seed.value || "oxidefox" });
    ctx.show(r, "live: form filler");
    ctx.log(`m14 filled ${r.filled} field(s) with seed “${seed.value}”`);
  });
  const ids = h("pre", { class: "code" });
  const gen = createIdGenerator();
  const genBtn = h("button", { class: "btn ghost", type: "button" }, "Generate 5 UUIDv7 + ULID");
  genBtn.addEventListener("click", () => {
    const rows = Array.from({ length: 5 }, () => `${gen.uuidv7()}  ${gen.ulid()}`);
    ids.textContent = rows.join("\n");
  });
  const jwt = h("textarea", { spellcheck: "false", style: { minHeight: "80px" } });
  jwt.value = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzQyIiwibmFtZSI6IkFkYSIsInJvbGUiOiJhZG1pbiIsImlhdCI6MTczMzAwMDAwMCwiZXhwIjoxNzMzMDAzNjAwfQ.c2lnbmF0dXJl";
  const jwtOut = h("div", {});
  const decode = () => {
    const r = decodeJwt(jwt.value.trim(), Date.now() / 1000);
    jwtOut.replaceChildren(h("p", { class: "hint" }, `status: `, h("span", { class: `pill ${r.status === "active" ? "" : "warn"}` }, r.status ?? (r.valid ? "valid" : "invalid")), ` · ${r.algorithm ?? ""} · signature not verified (offline)`), jsonView({ header: r.header, payload: r.payload, error: r.error }));
  };
  jwt.addEventListener("input", decode);
  const color = h("input", { type: "color", value: "#ff4f00" });
  const hex = h("input", { type: "text", value: "#ff4f00" });
  const colorOut = h("div", { class: "row" });
  const convert = (value) => {
    const r = hexToOklch(value);
    if (!r.valid) {
      colorOut.replaceChildren(h("span", { class: "err-text" }, r.error ?? "invalid color"));
      return;
    }
    const back = oklchToHex(r.oklchPrecise ?? r.oklch);
    colorOut.replaceChildren(
      h("span", { class: "color-chip", style: { background: r.hex } }),
      h("span", { class: "color-chip", style: { background: r.oklch } }),
      h("code", {}, r.oklch),
      h("span", { class: "muted mono" }, `L ${r.l} · C ${r.c} · H ${r.h} → ${back.hex ?? back.error ?? ""}`),
      copyButton("Copy", () => r.oklch),
    );
    ctx.show(r, "live: color lab");
  };
  color.addEventListener("input", () => {
    hex.value = color.value;
    convert(color.value);
  });
  hex.addEventListener("change", () => convert(hex.value));
  append(el, [
    h("p", { class: "hint" }, "Four offline tools. The filler is deterministic per seed (same seed, same data, in Rust and JS); IDs here use the real clock and stay monotonic."),
    h("div", { class: "row" }, h("label", { class: "ctl" }, "seed", seed), fill),
    form,
    h("div", { class: "cols" }, h("div", {}, h("div", { class: "row" }, genBtn), ids), h("div", {}, h("p", { class: "pix-label" }, "HEX ↔ OKLCH"), h("div", { class: "row" }, color, hex), colorOut)),
    h("p", { class: "pix-label", style: { marginTop: "12px" } }, "JWT inspector"),
    jwt,
    jwtOut,
  ]);
  genBtn.click();
  decode();
  convert(hex.value);
}

// --- m15 Vertical Zen Chrome -------------------------------------------------------

function m15(el, ctx) {
  const state = h("div", {});
  const render = (r) => {
    state.replaceChildren(
      h(
        "div",
        { class: "cols" },
        h(
          "div",
          {},
          h("p", { class: "pix-label" }, "rail"),
          h("table", { class: "t" }, Object.entries(r.rail).filter(([, v]) => typeof v !== "object").map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", {}, String(v))))),
        ),
        h(
          "div",
          {},
          h("p", { class: "pix-label" }, "layers (z-order)"),
          h("div", { class: "layers" }, r.layers.map((l) => h("div", { class: `layer ${l.visible ? "" : "off"}` }, h("span", {}, l.name), h("span", {}, l.z)))),
          h("p", { class: "pix-label", style: { marginTop: "12px" } }, "status bar"),
          h("div", { class: "layers" }, r.status.map((s) => h("div", { class: "layer" }, h("span", {}, s.key), h("span", { class: `pill ${s.level === "ok" ? "" : s.level === "warn" ? "warn" : "err"}` }, s.text)))),
        ),
      ),
    );
    ctx.show(r, "live: zen chrome");
  };
  append(el, [
    h("p", { class: "hint" }, "This page's own chrome is m15: the rail on the left, the status bar at the bottom, and Zen mode. The FPS readout is measured from real frames into a 120-sample ring buffer and repainted 4 times per second."),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn", type: "button", onclick: () => ctx.chrome.toggleZen() }, "Toggle Zen (Ctrl/Cmd+Shift+Z)"),
      h("button", { class: "btn ghost", type: "button", onclick: () => ctx.chrome.toggleRail() }, "Toggle rail (Ctrl/Cmd+Alt+B)"),
    ),
    state,
  ]);
  const current = ctx.chrome.result();
  if (current) render(current);
  let last = 0;
  return ctx.onChrome((r) => {
    const now = performance.now();
    if (now - last < 500) return;
    last = now;
    render(r);
  });
}

/** Slot id → live demo mount. */
export const demos = { m01, m02, m03, m04, m05, m06, m07, m08, m09, m10, m11, m12, m13, m14, m15 };
