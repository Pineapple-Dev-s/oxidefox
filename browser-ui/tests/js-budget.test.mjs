// JS05: the JavaScript each always-on page parses at start, measured from
// its static imports and held to a budget. Dynamic `import()` is the way to
// add weight that only some actions need.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Every file reached through static imports from `entry`, with its size in bytes. */
function staticClosure(entry) {
  const seen = new Map();
  const stack = [resolve(UI, entry)];
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    const source = readFileSync(file, "utf8");
    seen.set(file, Buffer.byteLength(source));
    for (const m of source.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+["'](\.[^"']+)["']/gms)) stack.push(resolve(dirname(file), m[1]));
    for (const m of source.matchAll(/^\s*import\s+["'](\.[^"']+)["']/gm)) stack.push(resolve(dirname(file), m[1]));
  }
  return seen;
}

const kb = (files) => Math.round([...files.values()].reduce((a, b) => a + b, 0) / 1024);
const names = (files) => [...files.keys()].map((f) => relative(UI, f).replaceAll("\\", "/"));

// Budgets in KB, a little above today's size: growing past one is a
// decision to write down here, not an accident.
const BUDGETS = {
  // The persistent background page: 932 KB before JS05 (it pulled in the
  // fifteen capability modules for the in-process fallback), 494 KB after.
  "src/hud/background.mjs": 540,
  // What every web page gets: the loader only (H05).
  "src/hud/content-loader.js": 8,
  // The start page, opened with every new tab.
  "pages/start.mjs": 220,
};

test("JS05: each always-on page parses no more JavaScript than its budget", () => {
  const report = [];
  for (const [entry, budget] of Object.entries(BUDGETS)) {
    const files = staticClosure(entry);
    report.push(`${entry}: ${kb(files)} KB in ${files.size} files (budget ${budget})`);
    assert.ok(kb(files) <= budget, report.at(-1));
  }
  console.log(report.join("\n"));
});

test("JS05: the background page loads the capability registry and release notes only when used", () => {
  const background = names(staticClosure("src/hud/background.mjs"));
  assert.ok(!background.includes("src/core/slot-registry.mjs"), "the in-process fallback loads the registry on its first call");
  assert.ok(!background.includes("src/hud/whats-new-model.mjs"), "release notes load on an update only");
  for (const id of ["m01", "m02", "m03", "m04", "m05", "m06", "m07", "m08", "m09", "m12", "m13", "m14", "m15"]) {
    assert.ok(!background.some((f) => f.startsWith(`src/capabilities/${id}-`)), `${id} stays out of the background page`);
  }
});
