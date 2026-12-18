// JS02: the HUD's pure modules are type-checked from their JSDoc
// (browser-ui/jsconfig.json, run by CI's lint job with the TypeScript of
// scripts/lint-tools). A file is checked when it starts with // @ts-check:
// this keeps every model, and the modules already clean, in the list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const here = (path) => new URL(`../${path}`, import.meta.url);

/** Modules left out for now: they drive the WebExtension APIs or the page DOM. */
const UNCHECKED = new Set(["background.mjs", "content.mjs", "macro-page.mjs", "overlay.mjs"]);

test("every HUD module is type-checked, apart from the listed API-heavy ones", async () => {
  const files = (await readdir(here("src/hud"))).filter((f) => f.endsWith(".mjs"));
  const missing = [];
  for (const file of files) {
    const first = (await readFile(here(`src/hud/${file}`), "utf8")).split("\n", 1)[0];
    const checked = first.trim() === "// @ts-check";
    if (UNCHECKED.has(file)) assert.ok(!checked, `${file} is checked now: take it off UNCHECKED`);
    else if (!checked) missing.push(file);
  }
  assert.deepEqual(missing, [], "start these files with // @ts-check (and fix what tsc reports)");
  assert.ok(files.length - UNCHECKED.size >= 45, `${files.length - UNCHECKED.size} checked modules`);
});

test("pages, sidebar panels and DevTools already clean stay checked", async () => {
  // Checked since December 2026; a regression here is a type error to fix,
  // not a reason to drop the line.
  for (const file of ["pages/confirm.mjs", "pages/sync-wall.mjs", "pages/whats-new.mjs", "pages/help.mjs", "pages/reader.mjs", "pages/json-diff.mjs", "pages/snippets.mjs", "sidebar/connections.mjs", "sidebar/vault.mjs", "devtools/panel.mjs", "src/core/slot-registry.mjs", "src/capabilities/m01-element-stealer/index.mjs"]) {
    assert.equal((await readFile(here(file), "utf8")).split("\n", 1)[0].trim(), "// @ts-check", file);
  }
});

test("the type check covers the HUD and the pages, and CI runs it", async () => {
  const config = JSON.parse(await readFile(here("jsconfig.json"), "utf8"));
  assert.equal(config.compilerOptions.checkJs, false, "per file, through // @ts-check");
  assert.equal(config.compilerOptions.noEmit, true);
  assert.deepEqual(config.include, ["src/**/*.mjs", "pages/**/*.mjs", "sidebar/**/*.mjs", "devtools/**/*.mjs"]);
  const ci = await readFile(here("../.github/workflows/ci.yml"), "utf8");
  assert.match(ci, /node_modules\/\.bin\/tsc" -p browser-ui\/jsconfig\.json/);
  const tools = JSON.parse(await readFile(here("../scripts/lint-tools/package.json"), "utf8"));
  assert.match(tools.devDependencies.typescript ?? "", /^\d+\.\d+\.\d+$/, "an exact TypeScript version");
});
