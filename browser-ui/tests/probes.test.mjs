// JS03: the scripts the background page runs in tabs (`executeScript({ code })`)
// and DevTools runs in the inspected page are JavaScript inside template
// strings. Their trap: a lone backslash in the template is eaten before the
// page sees it ("\d" turns into "d", "\n" into a line break). Every probe is
// checked here: it compiles, and every backslash in its template is doubled
// (the page then gets one), never alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const PROBES = {
  "a11y-model.mjs": ["A11Y_PROBE"],
  "ai-model.mjs": ["TAB_TEXT_PROBE"],
  "devtools-bridge.mjs": ["CONSOLE_HOOK_SOURCE", "DRAIN_SOURCE"],
  "download-model.mjs": ["HASH_LINES_PROBE"],
  "memory-model.mjs": ["UNSENT_INPUT_PROBE"],
  "tools-model.mjs": ["TABLE_PROBE", "VITALS_PROBE", "PAGE_SIZE_PROBE", "FINGERPRINT_PROBE"],
};

/** The template literal that defines `name` in `source`, from its backtick to the closing one. */
function templateOf(source, name) {
  const start = source.indexOf(`export const ${name} = \``);
  assert.ok(start >= 0, `${name} is a template string`);
  let i = source.indexOf("`", start) + 1;
  let depth = 0;
  for (; i < source.length; i += 1) {
    const c = source[i];
    if (c === "\\") {
      // A doubled backslash reaches the page as one: fine. A lone one is eaten.
      if (source[i + 1] !== "\\") return { lone: source.slice(Math.max(start, i - 40), i + 2) };
      i += 1;
      continue;
    }
    if (c === "$" && source[i + 1] === "{") depth += 1;
    else if (c === "}" && depth > 0) depth -= 1;
    else if (c === "`" && depth === 0) break;
  }
  return { lone: null };
}

test("JS03: every page probe compiles and no backslash in its template is alone", async () => {
  let checked = 0;
  for (const [file, names] of Object.entries(PROBES)) {
    const source = await readFile(new URL(`../src/hud/${file}`, import.meta.url), "utf8");
    const mod = await import(`../src/hud/${file}`);
    for (const name of names) {
      assert.equal(typeof mod[name], "string", `${file} exports ${name}`);
      assert.doesNotThrow(() => new Function(`return ${mod[name]};`), `${name} compiles`);
      const { lone } = templateOf(source, name);
      assert.equal(lone, null, `${name}: a lone backslash in the template is eaten before the page sees it; double it`);
      checked += 1;
    }
  }
  assert.equal(checked, 10);
  // The check itself: a lone backslash is caught, a doubled one passes.
  assert.notEqual(templateOf("export const X_PROBE = `/\\d+/`;", "X_PROBE").lone, null);
  assert.equal(templateOf("export const X_PROBE = `/\\\\d+/`;", "X_PROBE").lone, null);
});

test("JS03: no probe is missing from the list above", async () => {
  const { readdir } = await import("node:fs/promises");
  const listed = new Set(Object.values(PROBES).flat());
  for (const file of await readdir(new URL("../src/hud/", import.meta.url))) {
    if (!file.endsWith(".mjs")) continue;
    const source = await readFile(new URL(`../src/hud/${file}`, import.meta.url), "utf8");
    for (const [, name] of source.matchAll(/export const ([A-Z0-9_]+_(?:PROBE|SOURCE)) = `/g)) {
      assert.ok(listed.has(name), `${file}: ${name} is a page probe; add it to PROBES`);
    }
  }
});

test("JS03: the tab-text probe still folds runs of blank lines and cuts", async () => {
  const { TAB_TEXT_PROBE, TAB_TEXT_MAX } = await import("../src/hud/ai-model.mjs");
  const run = (innerText) => new Function("document", `return ${TAB_TEXT_PROBE};`)({ querySelector: () => ({ innerText }), body: null });
  assert.deepEqual(run("a\n\n\n\n\nb\n\nc\nd"), { text: "a\n\nb\n\nc\nd" });
  assert.equal(run("x".repeat(TAB_TEXT_MAX + 50)).text.length, TAB_TEXT_MAX);
});
