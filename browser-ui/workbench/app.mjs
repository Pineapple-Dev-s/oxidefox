/**
 * OxideFox workbench shell.
 *
 * Everything on this page is driven by the real capability modules:
 * - the rail, Zen mode, and the status bar are m15 (`createZenChrome`);
 * - the telemetry panel is m07 profiling this very window (`createFrameProfiler`);
 * - Cmd/Ctrl+K is the m11 `CommandBar` state machine and command registry;
 * - every "Run" goes through a real JSON-RPC 2.0 frame over the in-process
 *   `DaemonBridge`, dispatched exactly like `crates/oxidefox-daemon/src/server.rs`.
 *
 * No dependencies, no network: the page works from any static host.
 */

import { registry, slotIds } from "../src/core/slot-registry.mjs";
import { DaemonBridge, InProcessTransport } from "../src/core/daemon-bridge.mjs";
import { createFrameProfiler } from "../src/capabilities/m07-webgl-shader-radar/index.mjs";
import { CommandBar, COMMANDS, executeCommand } from "../src/capabilities/m11-raycast-command-bar/index.mjs";
import { audit, scanPage } from "../src/capabilities/m12-anti-slop-xray/index.mjs";
import { createZenChrome } from "../src/capabilities/m15-vertical-zen-chrome/index.mjs";
import { highlights, headline, parseParams, route } from "./highlights.mjs";
import { h, append, esc, card, tiles, jsonHtml, copyButton } from "./ui.mjs";
import { demos } from "./demos.mjs";

const REPO = "https://github.com/Pineapple-Dev-s/oxidefox";
/** Every release (previews included; the GitHub "latest" link skips pre-releases). */
const RELEASES = `${REPO}/releases`;
/** The newest published release; a test keeps it equal to the scoop manifest's version. */
const RELEASED = "v0.11.0-preview.1";
/** Direct downloads of that release, by system. */
const DOWNLOADS = [
  { os: "windows", label: "Windows 10/11 (x64, .zip)", file: `OxideFox-${RELEASED}-windows-x64.zip` },
  { os: "linux", label: "Linux (x64, .tar.gz)", file: `OxideFox-${RELEASED}-linux-x64.tar.gz` },
  { os: "mac", label: "macOS (Apple silicon, launcher)", file: `OxideFox-${RELEASED}-macos-arm64.tar.gz` },
];

/** The visitor's system, read locally from the browser (never sent anywhere). */
function visitorOs() {
  const p = `${navigator.userAgentData?.platform ?? ""} ${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`.toLowerCase();
  if (p.includes("win")) return "windows";
  if (p.includes("mac")) return "mac";
  if (p.includes("linux") || p.includes("x11")) return "linux";
  return "";
}
/** `PARITY_CASES.length` in `browser-ui/tests/parity-cases.mjs` (a test keeps it in step). */
const PARITY_CASE_COUNT = 80;
/** The newest release's highlights, shown on the overview. */
const NEWS = [
  ["0.9", "AI agents act on real tabs under supervision (only you can answer their prompts), a built-in AI assistant, automatic memory trims without unloading tabs, battery-friendly background tabs, engine integrity checks, an audit log, a network check, stay-signed-in cookies, command-bar searches (? lists the 36 @ engines and the bangs) and !all, per-site agent permissions, page-as-Markdown."],
  ["0.8", "Strict protection by default (built to keep Google and GitHub signed in), the Maximum uBlock Origin lists, DNS over HTTPS with Quad9, tabs never unloaded, supervised AI agents with prompt-injection checks, Tor Browser hand-off."],
];
/**
 * Memory measured by CI (Linux x64, real OxideFox build, proportional set
 * size of the whole process tree, every tab awake), commits 6abdd3b, 77b5a43 and 8c74dcc.
 */
const MEMORY = {
  source: "CI · Linux x64 · commits 6abdd3b, 77b5a43 and 8c74dcc · PSS of all processes",
  rows: [
    ["6 everyday sites, standard", "968 MB"],
    ["6 sites, memory saver", "926 MB"],
    ["6 sites, saver + uBlock Origin (Maximum lists)", "1,358 MB"],
    ["20 mixed tabs (the reference), saver + uBlock Origin", "2,305 MB"],
    ["the same 20 tabs after the launcher's automatic trim, all still loaded", "2,034 MB"],
  ],
  note: "Above the 1 GB target: most of it is the sites themselves (video, web apps). Tabs are never unloaded, so the figure grows with what the pages do; since 0.9 the launcher runs that Minimize pass by itself after the start and when you are idle.",
};
/** Where OxideFox stands next to other browsers, without marketing. */
const COMPARE = [
  ["Stock Firefox", "Same Gecko engine; OxideFox adds strict defaults, uBlock Origin with the Maximum lists, DNS over HTTPS, the HUD, supervised agents and dev tools. Firefox has signed builds, automatic updates and Sync."],
  ["Brave", "Brave has its own built-in blocker, signed builds and mobile apps, on Chromium. OxideFox stays on Gecko, asks before any protection is lowered, and keeps every byte of data on your PC."],
  ["Chrome / Edge", "More sites are tested on Chromium first; OxideFox blocks ads and trackers by default and sends nothing to a vendor."],
  ["Tor Browser", "Tor Browser is for anonymity; OxideFox hands .onion links to it instead of pretending to be it."],
];
/** What OxideFox does not claim, said plainly. */
const NOT_PROMISED = [
  "Zero viruses or zero tracking: it blocks a lot (uBlock Origin, strict tracking protection, Quad9), not everything.",
  "Anonymity: Tor hand-off opens pages in the official Tor Browser, a separate program; OxideFox itself is not Tor.",
  "A memory figure: the goal is under 1 GB for 20 mixed tabs, but the result depends on the sites, so it is a target, not a promise.",
  "Signed executables yet: preview builds are unsigned, so Windows SmartScreen may warn the first time.",
  "Its own Gecko build: the engine is Mozilla's unbranded build, hardened by prefs and policies.",
];
const ids = [...slotIds];
const $ = (sel) => document.querySelector(sel);

// --- In-process daemon (same dispatch as server.rs) ---------------------------------

const ERR_NOT_FOUND = -32601;

/** Dispatch one JSON-RPC request against the UI registry, mirroring `Server::handle`. */
function dispatch(req) {
  const params = req.params && typeof req.params === "object" ? req.params : {};
  const slot = typeof params.id === "string" ? registry.get(params.id) : undefined;
  switch (req.method) {
    case "ping":
      return { ok: true, version: "workbench", capability_count: registry.size, memory_mb: 0, uptime_secs: 0 };
    case "capability.list":
      return [...registry.values()].map((c) => c.describe());
    case "capability.describe":
      return slot ? slot.describe() : new Error("slot not found");
    case "capability.ping":
      return slot ? slot.ping() : new Error("slot not found");
    case "capability.execute": {
      if (!slot) return new Error("slot not found");
      const inner = params.params && typeof params.params === "object" && !Array.isArray(params.params) ? params.params : {};
      return slot.executeSample(inner);
    }
    default:
      return Object.assign(new Error(`unknown method '${req.method}'`), { code: ERR_NOT_FOUND });
  }
}

const bridge = new DaemonBridge(new InProcessTransport(dispatch));
const runLog = [];
let lastIpcMs = 0;
let readySlots = 0;

/**
 * Execute a slot through a real JSON-RPC frame and time the round trip.
 * @param {string} id
 * @param {object} params
 */
async function execute(id, params = {}) {
  const t0 = performance.now();
  try {
    const result = await bridge.call("capability.execute", { id, params });
    lastIpcMs = performance.now() - t0;
    log(`${id} · capability.execute · ${lastIpcMs.toFixed(2)} ms`);
    return result;
  } catch (error) {
    lastIpcMs = performance.now() - t0;
    log(`${id} · ${error.message}`, "err");
    throw error;
  } finally {
    chrome?.setTelemetry({ ipcMs: Math.round(lastIpcMs * 100) / 100, slots: { ready: readySlots, total: ids.length } });
    renderTelemetry();
  }
}

function log(text, level = "ok") {
  runLog.unshift({ text, level, at: new Date().toLocaleTimeString() });
  runLog.length = Math.min(runLog.length, 10);
  const box = $("#run-log");
  if (box) box.replaceChildren(...runLog.map((e) => h("div", { style: { color: e.level === "err" ? "var(--ox-red)" : e.level === "warn" ? "var(--ox-amber)" : "" } }, `${e.at}  ${e.text}`)));
}

// --- m07: profile this window (installed before any RAF loop starts) ----------------

const profiler = createFrameProfiler(window, { window: 240 });

// --- Rail ---------------------------------------------------------------------------

const railTabs = $("#tabbrowser-tabs");
for (const id of ids) {
  const cap = registry.get(id);
  railTabs.append(
    h(
      "button",
      { class: "rail-btn tabbrowser-tab", type: "button", "data-slot": id, title: `${cap.name} — ${cap.keyboardShortcut}`, onclick: () => go(id) },
      h("span", { class: "id" }, id.toUpperCase()),
      h("span", { class: "name" }, cap.name),
    ),
  );
}

// --- m15: the chrome itself ---------------------------------------------------------

const chromeListeners = new Set();
let fpsHistory = [];
const chrome = createZenChrome(document, {
  fps: 60,
  zen: false,
  collapsed: false,
  onChange: (r) => {
    // Mirror m15's attributes onto the shell's layout hooks.
    document.body.dataset.zen = String(r.zenMode);
    document.body.dataset.collapsed = String(r.rail.collapsed && !r.rail.overlay);
    document.body.dataset.overlay = String(r.rail.overlay);
    $("#zen-btn")?.setAttribute("aria-pressed", String(r.zenMode));
    if (typeof r.telemetry?.fps === "number") {
      fpsHistory.push(r.telemetry.fps);
      if (fpsHistory.length > 60) fpsHistory = fpsHistory.slice(-60);
    }
    const bar = $("#ox-telemetry-status");
    if (bar && !bar.querySelector(".spacer")) {
      append(bar, [h("span", { class: "spacer" }), h("span", { class: "muted" }, r.zenMode ? "zen · Ctrl/Cmd+Shift+Z to exit" : "Ctrl/Cmd+K commands · Ctrl/Cmd+Shift+Z zen")]);
    }
    drawSpark();
    for (const fn of chromeListeners) fn(r);
  },
});
$("#zen-btn").addEventListener("click", () => chrome.toggleZen());
$("#rail-btn").addEventListener("click", () => chrome.toggleRail());

function drawSpark() {
  const canvas = $("#spark");
  if (!canvas || !canvas.offsetParent) return;
  const ctx = canvas.getContext("2d");
  const { width: w, height: hgt } = canvas;
  ctx.clearRect(0, 0, w, hgt);
  if (fpsHistory.length < 2) return;
  const max = Math.max(60, ...fpsHistory);
  ctx.strokeStyle = "#ff4f00";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  fpsHistory.forEach((v, i) => {
    const x = (i / (fpsHistory.length - 1)) * (w - 4) + 2;
    const y = hgt - 4 - (v / max) * (hgt - 8);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

// --- Telemetry panel (m07 snapshot each second) -------------------------------------

function stat(id, value, level = "ok") {
  const row = $(id);
  if (!row) return;
  row.className = `stat ${level === "ok" ? "" : level}`;
  row.lastElementChild.textContent = value;
}

function renderTelemetry() {
  let p = null;
  try {
    p = profiler.snapshot();
  } catch {
    p = null;
  }
  if (p?.frames) {
    stat("#s-fps", String(p.fps), p.fps < 30 ? "err" : p.fps < 50 ? "warn" : "ok");
    stat("#s-p95", `${p.frames.p95Ms} ms`, p.frames.p95Ms > 33 ? "err" : p.frames.p95Ms > 17 ? "warn" : "ok");
    stat("#s-jitter", `${p.frames.jitterMs} ms`, p.frames.jitterMs > 4 ? "warn" : "ok");
    stat("#s-loops", `${p.loopCount}${p.multiRaf ? " (multi)" : ""}`, p.multiRaf ? "warn" : "ok");
  }
  stat("#s-slots", `${readySlots}/${ids.length} ready`, readySlots === ids.length ? "ok" : "warn");
  stat("#s-last", `${lastIpcMs.toFixed(2)} ms`, lastIpcMs > 16 ? "warn" : "ok");
  // Keep m15's status bar fresh: telemetry that stops updating is flagged stale.
  chrome.setTelemetry({ ipcMs: Math.round(lastIpcMs * 100) / 100 || 0.01, slots: { ready: readySlots, total: ids.length } });
  const r = chrome.result();
  if (r) stat("#s-ring", `${r.telemetry.buffered}/${r.telemetry.capacity}`);
  stat("#s-mode", location.protocol === "file:" ? "file:// (limited)" : "http", location.protocol === "file:" ? "warn" : "ok");
}
setInterval(renderTelemetry, 1000);

// --- Command bar (m11) --------------------------------------------------------------

const bar = new CommandBar();
const cmdbar = $("#cmdbar");
const cmdInput = $("#cmd-input");
const cmdList = $("#cmd-list");
const WORKBENCH_ACTIONS = [
  { title: "Go to overview", run: () => go(null) },
  { title: "Toggle Zen mode", run: () => chrome.toggleZen() },
  { title: "Toggle rail", run: () => chrome.toggleRail() },
  { title: "Open on GitHub", run: () => window.open(REPO, "_blank", "noopener") },
];

function openBar() {
  bar.open();
  cmdInput.value = "";
  cmdbar.classList.add("open");
  renderBar();
  cmdInput.focus();
}
function closeBar() {
  bar.close();
  cmdbar.classList.remove("open");
}
function renderBar() {
  cmdList.textContent = "";
  bar.matches.slice(0, 12).forEach((m, i) => {
    const cmd = COMMANDS[m.index];
    const hit = new Set(m.positions);
    const id = Array.from(cmd.id).map((c, j) => (hit.has(j) ? `<mark>${esc(c)}</mark>` : esc(c))).join("");
    const item = h("div", { class: `cmd-item${i === bar.active ? " active" : ""}`, role: "option", "aria-selected": String(i === bar.active) }, h("span", { html: `${id} <span class="cat">· ${esc(cmd.title)}</span>` }), h("span", { class: "cat" }, cmd.action.target ?? cmd.category));
    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
      bar.active = i;
      runCommand(cmd);
    });
    cmdList.append(item);
  });
  if (bar.isEmptyState()) cmdList.append(h("div", { class: "cmd-item" }, h("span", { class: "cat" }, "No command matches. Workbench actions: overview, zen, rail, github.")));
  const q = cmdInput.value.trim().toLowerCase();
  for (const a of WORKBENCH_ACTIONS) {
    if (!q || a.title.toLowerCase().includes(q)) {
      const item = h("div", { class: "cmd-item" }, h("span", {}, a.title), h("span", { class: "cat" }, "workbench"));
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        closeBar();
        a.run();
      });
      cmdList.append(item);
    }
  }
  cmdList.append(h("div", { class: "cmd-foot" }, "↑↓ navigate · Enter run · Esc close — ranked by the m11 fuzzy matcher"));
}
function runCommand(cmd) {
  closeBar();
  const target = cmd.action?.target;
  if (cmd.action?.type === "slot" && ids.includes(target)) {
    go(target);
    return;
  }
  if (cmd.id === "zen-mode") return chrome.toggleZen();
  const effect = executeCommand(cmd, { origin: "http://localhost:3000" });
  log(`m11 · ${cmd.id} → ${effect.ok ? "ok" : effect.error}`, effect.ok ? "ok" : "err");
  go("m11");
  setTimeout(() => showResult(effect, `command: ${cmd.id}`), 250);
}
cmdInput.addEventListener("input", () => {
  bar.setQuery(cmdInput.value);
  renderBar();
});
cmdInput.addEventListener("keydown", (e) => {
  if (["ArrowDown", "ArrowUp", "Home", "End", "Escape", "Enter"].includes(e.key)) {
    e.preventDefault();
    const outcome = bar.press(e.key);
    if (outcome.type === "execute") runCommand(outcome.command);
    else if (!bar.isOpen) closeBar();
    else renderBar();
  }
});
cmdbar.addEventListener("mousedown", (e) => {
  if (e.target === cmdbar) closeBar();
});
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey !== e.ctrlKey && (e.metaKey || e.ctrlKey);
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (cmdbar.classList.contains("open")) closeBar();
    else openBar();
  }
});
$("#cmd-btn").addEventListener("click", openBar);

// --- Views --------------------------------------------------------------------------

const panel = $("#panel");
let cleanup = null;
let current = null;
let resultBox = null;
let tilesBox = null;
let sourceLabel = null;
const samples = new Map();

function setActiveRail(id) {
  for (const btn of railTabs.querySelectorAll(".rail-btn")) {
    if (btn.dataset.slot === id) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  $("#urlbar").textContent = id ? `oxidefox://workbench/${id} — ${registry.get(id).name}` : "oxidefox://workbench";
  document.title = id ? `${registry.get(id).name} · OxideFox Workbench` : "OxideFox Workbench — 15 live capability slots";
}

function go(id) {
  const hash = id ? `#${id}` : "#";
  if (location.hash !== hash && !(id === null && location.hash === "")) {
    history.pushState(null, "", id ? hash : location.pathname + location.search);
  }
  render();
}

function unmount() {
  try {
    cleanup?.();
  } catch (error) {
    console.warn("demo cleanup failed", error);
  }
  cleanup = null;
  resultBox = tilesBox = sourceLabel = null;
}

let renderedKey = null;

/** Re-render on navigation events, once per actual route change. */
function onNavigate() {
  const r = route(location.hash, ids);
  const key = r.view === "slot" ? r.id : "overview";
  if (key !== renderedKey) render();
}

function render() {
  unmount();
  const r = route(location.hash, ids);
  renderedKey = r.view === "slot" ? r.id : "overview";
  current = r.view === "slot" ? r.id : null;
  setActiveRail(current);
  panel.textContent = "";
  panel.scrollTop = 0;
  if (r.view === "slot") renderSlot(r.id);
  else renderOverview();
  scheduleSelfAudit();
}

let auditTimer = 0;
/** m12 audits the workbench itself shortly after each navigation. */
function scheduleSelfAudit() {
  clearTimeout(auditTimer);
  auditTimer = setTimeout(() => {
    try {
      const report = audit(scanPage(document, { maxElements: 800 }));
      stat("#s-xray", `${report.score}/100 ${report.severity}`, report.severity === "pass" ? "ok" : report.severity === "warn" ? "warn" : "err");
    } catch {
      stat("#s-xray", "n/a", "warn");
    }
  }, 1200);
}

function showResult(result, source) {
  if (!resultBox || !current) return;
  tilesBox.replaceChildren(tiles(highlights(current, result)));
  resultBox.innerHTML = jsonHtml(result);
  resultBox.dataset.raw = JSON.stringify(result, (_, v) => (v instanceof Uint8Array ? `Uint8Array(${v.length})` : v), 2);
  sourceLabel.textContent = source;
}

function renderOverview() {
  const grid = h("div", { class: "grid" });
  for (const id of ids) {
    const cap = registry.get(id);
    const top = headline(id, samples.get(id));
    grid.append(
      h(
        "button",
        { class: "slot-card", type: "button", onclick: () => go(id) },
        h("div", { class: "top" }, h("span", {}, id.toUpperCase()), h("kbd", {}, cap.keyboardShortcut)),
        h("div", { class: "name" }, cap.name),
        h("div", { class: "sum" }, cap.summary),
        top ? h("div", { class: "metric" }, h("span", { class: "muted" }, `${top.label} `), h("span", { class: `pill ${top.tone === "ok" ? "" : top.tone}` }, top.value)) : null,
      ),
    );
  }
  append(panel, [
    h(
      "div",
      { class: "hero" },
      h("img", { src: "../../assets/brand/logo.svg", alt: "OxideFox logo" }),
      h(
        "div",
        {},
        h("h1", {}, "Oxide", h("span", {}, "Fox"), " workbench"),
        h("p", {}, "A hardened, AI-native developer browser: Gecko for rendering, a zero-dependency Rust daemon for the heavy lifting, and 15 capability slots. Every panel here runs the real slot code in your browser, and produces byte-for-byte the same output as the Rust daemon."),
      ),
    ),
    tiles([
      { label: "capability slots", value: `${ids.length}`, tone: "ok" },
      { label: "Rust ↔ JS parity cases", value: `${PARITY_CASE_COUNT}`, tone: "ok" },
      { label: "external dependencies", value: "0", tone: "ok" },
      { label: "network calls", value: "0", tone: "ok" },
    ]),
    card(
      "Download OxideFox",
      h("p", { class: "hint" }, "The standalone browser for Windows (and Linux): unzip, double-click OxideFox. The engine, the HUD and the daemon are included; your data stay on your PC."),
      h(
        "div",
        { class: "row" },
        ...[...DOWNLOADS]
          .sort((a, b) => (b.os === visitorOs()) - (a.os === visitorOs()))
          .map((d, i) => h("a", { class: i === 0 && d.os === visitorOs() ? "btn" : "btn ghost", href: `${RELEASES}/download/${RELEASED}/${d.file}`, style: { textDecoration: "none" } }, `⭳ ${d.label}`)),
      ),
      h("p", { class: "hint" }, `${RELEASED} — checksums in SHA256SUMS.txt on the release page.`),
      h(
        "div",
        { class: "row" },
        h("a", { class: "btn ghost", href: RELEASES, target: "_blank", rel: "noopener", style: { textDecoration: "none" } }, "All releases →"),
        h("a", { href: `${REPO}/actions/workflows/ci.yml`, target: "_blank", rel: "noopener", title: "Build status (GitHub Actions)" }, h("img", { src: `${REPO}/actions/workflows/ci.yml/badge.svg`, alt: "CI status", height: 20 })),
        h("a", { class: "btn ghost", href: `${REPO}/blob/main/docs/GUIDE.fr.md`, target: "_blank", rel: "noopener", style: { textDecoration: "none" } }, "Guide (français)"),
      ),
      h("pre", { class: "code" }, ["scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json", "winget install --manifest packaging\\winget"].join("\n")),
    ),
    card("What's new", h("table", { class: "t" }, NEWS.map(([v, text]) => h("tr", {}, h("td", {}, h("b", {}, v)), h("td", {}, text))))),
    card("Measured memory", h("p", { class: "hint" }, MEMORY.source), h("table", { class: "t" }, MEMORY.rows.map(([k, v]) => h("tr", {}, h("td", {}, k), h("td", {}, h("b", {}, v))))), h("p", { class: "hint" }, MEMORY.note)),
    card("Compared honestly", h("table", { class: "t" }, COMPARE.map(([k, v]) => h("tr", {}, h("td", {}, h("b", {}, k)), h("td", {}, v))))),
    card("What OxideFox does not promise", h("ul", {}, NOT_PROMISED.map((line) => h("li", { class: "hint" }, line)))),
    h("div", { class: "row" }, h("button", { class: "btn", type: "button", onclick: () => go("m01") }, "Start with m01 →"), h("button", { class: "btn ghost", type: "button", onclick: openBar }, "Open the command bar ⌘K"), h("a", { class: "btn ghost", href: REPO, target: "_blank", rel: "noopener", style: { textDecoration: "none" } }, "Source on GitHub")),
    h("h3", { class: "pix-label", style: { margin: "24px 0 10px" } }, "THE 15 SLOTS — headline numbers from each executeSample, computed live"),
    grid,
    card(
      "Architecture",
      h("p", { class: "hint" }, "The browser UI talks to the Rust daemon over line-delimited JSON-RPC 2.0. In this workbench, the same frames go to an in-process transport that dispatches to the JavaScript twins of the Rust slots."),
      h("img", { class: "diagram", src: "../../assets/brand/architecture-diagram.svg", alt: "OxideFox architecture: Gecko UI, HUD, JSON-RPC bridge, Rust daemon with 15 capability slots" }),
    ),
    card(
      "Run it locally",
      h(
        "pre",
        { class: "code" },
        [
          "git clone https://github.com/Pineapple-Dev-s/oxidefox && cd oxidefox",
          "node scripts/serve-workbench.mjs            # this site on http://localhost:8000",
          "cargo run -q -p oxidefox-cli -- exec m04 '{\"mode\":\"onion\"}'   # same slot, in Rust",
          "bash scripts/verify.sh                      # tests, boundaries, Rust↔JS parity",
        ].join("\n"),
      ),
    ),
    card(
      "Keyboard",
      h(
        "table",
        { class: "t" },
        [
          ["Ctrl/Cmd+K", "Command bar (m11)"],
          ["Ctrl/Cmd+Shift+Z", "Zen mode (m15)"],
          ["Ctrl/Cmd+Alt+B", "Collapse or expand the rail (m15)"],
          ["Alt+Click", "Steal an element (m01, on its page)"],
          ["Ctrl/Cmd+Shift+S", "Focus the prompt vault (m09, on its page)"],
          ["Alt+W", "Cycle workspaces (m13, on its page)"],
        ].map(([k, v]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, v))),
      ),
    ),
  ]);
}

function renderSlot(id) {
  const cap = registry.get(id);
  const editor = h("textarea", { spellcheck: "false", "aria-label": "Params (JSON)", style: { minHeight: "90px" } });
  editor.value = "{}";
  const err = h("div", { class: "err-text" });
  const runBtn = h("button", { class: "btn", type: "button" }, "Run capability.execute");
  const frame = h("pre", { class: "code", style: { maxHeight: "120px" } });
  const cli = h("pre", { class: "code", style: { maxHeight: "120px" } });
  const syncFrames = () => {
    const parsed = parseParams(editor.value);
    const params = parsed.ok ? parsed.value : {};
    frame.textContent = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "capability.execute", params: { id, params } });
    const json = JSON.stringify(params).replace(/'/g, "'\\''");
    cli.textContent = `cargo run -q -p oxidefox-cli -- exec ${id} '${json}'`;
  };
  editor.addEventListener("input", syncFrames);
  const runEditor = async () => {
    const parsed = parseParams(editor.value);
    if (!parsed.ok) {
      err.textContent = parsed.error;
      return;
    }
    err.textContent = "";
    try {
      const result = await execute(id, parsed.value);
      showResult(result, `capability.execute · ${lastIpcMs.toFixed(2)} ms round trip`);
    } catch (error) {
      err.textContent = error.message;
    }
  };
  runBtn.addEventListener("click", runEditor);
  editor.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      runEditor();
    }
  });
  tilesBox = h("div", {});
  resultBox = h("pre", { class: "json" });
  sourceLabel = h("span", { class: "muted mono", style: { fontSize: "11px", textTransform: "none", letterSpacing: "0" } });
  const demoBox = h("div", {});
  const files = cap.targetFiles.map((f) => h("a", { href: `${REPO}/blob/main/${f}`, target: "_blank", rel: "noopener", class: "mono", style: { fontSize: "12px", display: "block" } }, f));
  const i = ids.indexOf(id);
  const prev = ids[(i + ids.length - 1) % ids.length];
  const next = ids[(i + 1) % ids.length];
  append(panel, [
    h("h1", { class: "title" }, cap.name),
    h("div", { class: "sub" }, h("span", { class: "pill" }, id.toUpperCase()), h("kbd", {}, cap.keyboardShortcut), h("span", {}, "Rust ↔ JS parity"), h("span", { class: "spacer" })),
    h("p", { class: "lead" }, cap.summary),
    tilesBox,
    h("div", { class: "card" }, h("h3", {}, "Live demo"), demoBox),
    h(
      "div",
      { class: "card" },
      h("h3", {}, h("span", { class: "grow" }, "Result"), sourceLabel, copyButton("Copy JSON", () => resultBox.dataset.raw ?? "")),
      resultBox,
    ),
    h(
      "div",
      { class: "card" },
      h("h3", {}, "Daemon call"),
      h("p", { class: "hint" }, "Params go out as a JSON-RPC 2.0 frame through the daemon bridge, exactly as the HUD sends them to the Rust daemon. Paste the CLI line in a checkout to get the identical result from Rust. ", h("kbd", {}, "Ctrl/Cmd"), "+", h("kbd", {}, "Enter"), " runs."),
      editor,
      h("div", { class: "row", style: { marginTop: "8px" } }, runBtn, h("button", { class: "btn ghost", type: "button", onclick: () => { editor.value = "{}"; syncFrames(); runEditor(); } }, "Reset to sample"), err),
      h("div", { class: "cols" }, h("div", {}, h("p", { class: "pix-label" }, "wire frame"), frame), h("div", {}, h("p", { class: "pix-label" }, "same call in Rust"), cli, copyButton("Copy CLI", () => cli.textContent))),
    ),
    h("div", { class: "card" }, h("h3", {}, "Files owned by this slot"), files),
    h("div", { class: "row" }, h("button", { class: "btn ghost", type: "button", onclick: () => go(prev) }, `← ${registry.get(prev).name}`), h("span", { class: "grow", style: { flex: "1" } }), h("button", { class: "btn ghost", type: "button", onclick: () => go(next) }, `${registry.get(next).name} →`)),
  ]);
  syncFrames();
  // Show the deterministic sample first; the demo replaces it with live data.
  const cached = samples.get(id);
  if (cached) showResult(cached, "executeSample({}) — deterministic sample");
  else runEditor();
  const ctx = {
    show: (result, source) => showResult(result, source),
    run: async (params) => {
      const result = await execute(id, params);
      showResult(result, `capability.execute · ${lastIpcMs.toFixed(2)} ms round trip`);
      editor.value = JSON.stringify(params, (k, v) => (k === "tree" ? "[captured tree]" : v), 2);
      syncFrames();
      return result;
    },
    log,
    chrome,
    profiler,
    openCommandBar: openBar,
    onChrome(fn) {
      chromeListeners.add(fn);
      return () => chromeListeners.delete(fn);
    },
  };
  try {
    const dispose = demos[id]?.(demoBox, ctx);
    cleanup = typeof dispose === "function" ? dispose : null;
  } catch (error) {
    demoBox.replaceChildren(h("p", { class: "err-text" }, `Demo failed to start: ${error.message}`));
    log(`${id} demo: ${error.message}`, "err");
  }
}

window.addEventListener("popstate", onNavigate);
window.addEventListener("hashchange", onNavigate);

// --- Boot: run every slot's sample through the bridge, then render ------------------

async function boot() {
  for (const id of ids) {
    try {
      const out = await bridge.call("capability.execute", { id, params: {} });
      samples.set(id, out);
      readySlots += 1;
    } catch (error) {
      log(`${id} failed: ${error.message}`, "err");
    }
  }
  const ping = await bridge.ping();
  log(`bridge ready · ${ping.capability_count} capabilities · ${readySlots}/${ids.length} samples ok`);
  chrome.setTelemetry({ ipcMs: 0.1, slots: { ready: readySlots, total: ids.length } });
  render();
  renderTelemetry();
}

boot();
