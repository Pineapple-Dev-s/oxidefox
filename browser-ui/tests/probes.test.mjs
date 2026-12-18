// JS03: the scripts the background page runs in tabs (`executeScript({ code })`),
// CI runs in the real engine and DevTools runs in the inspected page. They
// were JavaScript inside template strings, where a lone backslash is eaten
// before the page sees it. They are now functions (src/hud/page-probes.mjs)
// turned into code by `probeCode`, which keeps their source as written and
// passes their arguments as JSON. Checked here: every probe is one of those
// functions, uses nothing but the page's own globals, and does its job in
// a context that has nothing else.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import vm from "node:vm";
import * as probes from "../src/hud/page-probes.mjs";
import { probeCode, PROBE_FUNCTIONS } from "../src/hud/page-probes.mjs";

const PROBES = {
  "a11y-model.mjs": { A11Y_PROBE: ["a11yAudit"] },
  "ai-model.mjs": { TAB_TEXT_PROBE: ["tabText", "TAB_TEXT_MAX"] },
  "devtools-bridge.mjs": { CONSOLE_HOOK_SOURCE: ["consoleHook"], DRAIN_SOURCE: ["drainTraps"] },
  "download-model.mjs": { HASH_LINES_PROBE: ["hashLines"] },
  "memory-model.mjs": { UNSENT_INPUT_PROBE: ["unsentInput"] },
  "tools-model.mjs": { TABLE_PROBE: ["tableCells", "TABLE_LIMITS"], VITALS_PROBE: ["webVitals"], PAGE_SIZE_PROBE: ["pageSize"], FINGERPRINT_PROBE: ["fingerprint"] },
};

/** Run a probe's code in a fresh context that only has `globals`. */
function inPage(code, globals = {}) {
  return vm.runInNewContext(code, { ...globals }, { timeout: 2000 });
}

test("JS03: every page probe is a page-probes function run through probeCode, and compiles", async () => {
  let checked = 0;
  for (const [file, names] of Object.entries(PROBES)) {
    const mod = await import(`../src/hud/${file}`);
    const source = await readFile(new URL(`../src/hud/${file}`, import.meta.url), "utf8");
    for (const [name, [fn, arg]] of Object.entries(names)) {
      assert.equal(typeof PROBE_FUNCTIONS[fn], "function", `${fn} is listed in PROBE_FUNCTIONS`);
      assert.equal(mod[name], arg ? probeCode(PROBE_FUNCTIONS[fn], mod[arg]) : probeCode(PROBE_FUNCTIONS[fn]), `${file}: ${name} is probeCode(${fn})`);
      assert.doesNotMatch(source, new RegExp(`export const ${name} = \``), `${name}: no template string any more`);
      assert.doesNotThrow(() => new Function(`return ${mod[name]};`), `${name} compiles`);
      checked += 1;
    }
  }
  assert.equal(checked, Object.keys(PROBE_FUNCTIONS).length, "every probe function is used, every probe is a function");
});

test("JS03: a probe uses nothing from its module (the page has none of it)", () => {
  const moduleNames = Object.keys(probes);
  for (const [name, fn] of Object.entries(PROBE_FUNCTIONS)) {
    const body = String(fn).replace(/^function \w+/, "");
    for (const other of moduleNames) assert.doesNotMatch(body, new RegExp(`\\b${other}\\b`), `${name} uses ${other}, which the page does not have`);
    assert.doesNotMatch(body, /\bimport\b|\brequire\(/, name);
  }
  // probeCode itself: source kept as written, arguments as JSON.
  function withBackslash(limit) {
    return "a1b22".replace(/\d/g, "#").slice(0, limit);
  }
  assert.equal(inPage(probeCode(withBackslash, 4)), "a#b#");
  assert.equal(probeCode(withBackslash, { a: "x\"y" }).endsWith(`({"a":"x\\"y"})`), true);
});

test("JS03: no probe is missing from the list above", async () => {
  const listed = new Set(Object.values(PROBES).flatMap((names) => Object.keys(names)));
  for (const file of await readdir(new URL("../src/hud/", import.meta.url))) {
    if (!file.endsWith(".mjs")) continue;
    const source = await readFile(new URL(`../src/hud/${file}`, import.meta.url), "utf8");
    // A probe is code for a page: a template string or a probeCode(...) call.
    for (const [, name] of source.matchAll(/export const ([A-Z0-9_]+_(?:PROBE|SOURCE)) = (?:`|probeCode\()/g)) {
      assert.ok(listed.has(name), `${file}: ${name} is a page probe; add it to PROBES`);
    }
  }
});

test("JS03: the tab-text probe folds runs of blank lines and cuts, in a bare context", async () => {
  const { TAB_TEXT_PROBE, TAB_TEXT_MAX } = await import("../src/hud/ai-model.mjs");
  const run = (innerText) => inPage(TAB_TEXT_PROBE, { document: { querySelector: () => ({ innerText }), body: null } });
  assert.deepEqual({ ...run("a\n\n\n\n\nb\n\nc\nd") }, { text: "a\n\nb\n\nc\nd" });
  assert.equal(run("x".repeat(TAB_TEXT_MAX + 50)).text.length, TAB_TEXT_MAX);
});

test("JS03: the hash-lines probe keeps only lines with a SHA-256, CRLF or LF", async () => {
  const { HASH_LINES_PROBE } = await import("../src/hud/download-model.mjs");
  const hash = "a".repeat(64);
  const text = `intro\r\n${hash}  tool.zip\r\nnothing\n${"b".repeat(64)} other.zip\nend`;
  assert.equal(inPage(HASH_LINES_PROBE, { getSelection: () => "", document: { body: { innerText: text } } }), `${hash}  tool.zip\n${"b".repeat(64)} other.zip`);
  const long = `${"x".repeat(5000)}${hash}${"y".repeat(5000)}`;
  assert.equal(inPage(HASH_LINES_PROBE, { getSelection: () => long, document: { body: null } }).length, 4000);
});

test("JS03: the unsent-input probe, the table probe and the page-size probe in a bare context", async () => {
  const { UNSENT_INPUT_PROBE } = await import("../src/hud/memory-model.mjs");
  const field = (value, defaultValue = "", autofill = false) => ({ value, defaultValue, matches: () => autofill });
  const doc = (fields, active = null) => ({ querySelectorAll: () => fields, activeElement: active });
  assert.equal(inPage(UNSENT_INPUT_PROBE, { document: doc([field("draft")]) }), true);
  assert.equal(inPage(UNSENT_INPUT_PROBE, { document: doc([field("same", "same"), field("auto", "", true)]) }), false);
  assert.equal(inPage(UNSENT_INPUT_PROBE, { document: doc([], { isContentEditable: true, textContent: " note " }) }), true);

  const { TABLE_PROBE, PAGE_SIZE_PROBE } = await import("../src/hud/tools-model.mjs");
  const cell = (t) => ({ innerText: t });
  const table = (rows, caption = null) => ({ rows: rows.map((r) => ({ cells: r.map(cell) })), caption: caption && { innerText: ` ${caption} ` } });
  const small = table([["a"]]);
  const big = table([["h 1", "h\n2"], ["x", "y"]], "Prices");
  const got = inPage(TABLE_PROBE, { document: { querySelectorAll: () => [small, big] }, getSelection: () => null });
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { caption: "Prices", rows: [["h 1", "h 2"], ["x", "y"]], tables: 2 });
  assert.equal(inPage(TABLE_PROBE, { document: { querySelectorAll: () => [] }, getSelection: () => null }), null);
  const size = inPage(PAGE_SIZE_PROBE, { document: { documentElement: { scrollWidth: 800, scrollHeight: 600 }, body: { scrollWidth: 900, scrollHeight: 5000 } } });
  assert.deepEqual({ ...size }, { width: 900, height: 5000 });
});

test("JS03: the DevTools hook buffers errors once and the drain empties the buffer", async () => {
  const { CONSOLE_HOOK_SOURCE, DRAIN_SOURCE } = await import("../src/hud/devtools-bridge.mjs");
  const listeners = {};
  const logged = [];
  const context = vm.createContext({ console: { error: (...a) => logged.push(a), warn: () => {} }, JSON });
  context.window = context;
  context.addEventListener = (type, fn) => (listeners[type] = fn);
  assert.equal(vm.runInContext(CONSOLE_HOOK_SOURCE, context), "attached");
  assert.equal(vm.runInContext(CONSOLE_HOOK_SOURCE, context), "already attached");
  vm.runInContext(`console.error("boom", 1)`, context);
  assert.equal(logged.length, 1, "the page's own console still gets it");
  listeners.unhandledrejection({ reason: "nope" });
  const drained = JSON.parse(vm.runInContext(DRAIN_SOURCE, context));
  assert.deepEqual(drained.map((t) => t.message), ["boom 1", "nope"]);
  assert.equal(vm.runInContext(DRAIN_SOURCE, context), "[]");
});
