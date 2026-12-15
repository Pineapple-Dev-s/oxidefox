/**
 * Workbench tests: the DOM-free logic the site relies on, and a check that
 * every relative import the workbench makes resolves to a real file.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { registry, slotIds } from "../src/core/slot-registry.mjs";
import { highlights, headline, parseParams, route } from "../workbench/highlights.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const workbench = resolve(here, "../workbench");

test("every slot sample yields four complete highlight tiles", async () => {
  for (const id of slotIds) {
    const out = await registry.get(id).executeSample({});
    const tiles = highlights(id, out);
    assert.equal(tiles.length, 4, `${id} should have 4 tiles`);
    for (const t of tiles) {
      assert.equal(typeof t.label, "string");
      assert.equal(typeof t.value, "string");
      assert.ok(!/undefined|NaN/.test(t.value), `${id} tile ${t.label} = ${t.value}`);
      assert.ok(["ok", "warn", "err", "info"].includes(t.tone), `${id} tone ${t.tone}`);
    }
    assert.deepEqual(headline(id, out), tiles[0]);
  }
});

test("highlights fall back to primitive fields for partial live results", () => {
  const tiles = highlights("m14", { filled: 3, skipped: 0, fields: [] });
  assert.deepEqual(
    tiles.map((t) => [t.label, t.value]),
    [["filled", "3"], ["skipped", "0"]],
  );
  assert.deepEqual(highlights("m01", null), []);
  assert.equal(headline("m99", {}), null);
});

test("highlight tones follow the slot's own verdicts", () => {
  assert.equal(highlights("m12", { score: 40, severity: "fail", level: "AA", signals: [] })[0].tone, "err");
  assert.equal(highlights("m07", { fps: 30, overbudget: true, frames: { p95Ms: 40 }, loopCount: 2, multiRaf: true, shaders: 0, gpu: null })[2].tone, "warn");
});

test("parseParams accepts objects only", () => {
  assert.deepEqual(parseParams(""), { ok: true, value: {} });
  assert.deepEqual(parseParams('  {"mode":"onion"} '), { ok: true, value: { mode: "onion" } });
  assert.equal(parseParams("[1]").ok, false);
  assert.equal(parseParams("42").ok, false);
  assert.equal(parseParams("null").ok, false);
  assert.match(parseParams("{bad").error, /^Invalid JSON/);
});

test("route maps hashes to slots or the overview", () => {
  const ids = [...slotIds];
  assert.deepEqual(route("", ids), { view: "overview" });
  assert.deepEqual(route("#", ids), { view: "overview" });
  assert.deepEqual(route("#m04", ids), { view: "slot", id: "m04" });
  assert.deepEqual(route("#/M15", ids), { view: "slot", id: "m15" });
  assert.deepEqual(route("#m16", ids), { view: "overview" });
  assert.deepEqual(route(undefined, ids), { view: "overview" });
});

test("every workbench import and asset reference resolves", () => {
  const files = ["app.mjs", "demos.mjs", "ui.mjs", "highlights.mjs", "index.html"];
  let checked = 0;
  for (const name of files) {
    const text = readFileSync(resolve(workbench, name), "utf8");
    const refs = [
      ...[...text.matchAll(/from\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]),
      ...[...text.matchAll(/new URL\(\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]),
      ...[...text.matchAll(/(?:src|href)[=:]\s*["'](\.{1,2}\/[^"'#?]+)["']/g)].map((m) => m[1]),
    ];
    for (const ref of refs) {
      // Image paths in app.mjs are relative to the page (the workbench dir).
      assert.ok(existsSync(resolve(workbench, ref)), `${name}: ${ref} does not exist`);
      checked += 1;
    }
  }
  assert.ok(checked > 20, `expected many references, found ${checked}`);
});

test("the demo fixture is valid JSON with a secret to redact", () => {
  const users = JSON.parse(readFileSync(resolve(workbench, "fixtures/users.json"), "utf8"));
  assert.ok(Array.isArray(users.data) && users.data.length > 0);
  assert.equal(typeof users.token, "string");
});

test("the overview's parity count and keyword count follow the real lists", async () => {
  const { readFileSync } = await import("node:fs");
  const { PARITY_CASES } = await import("./parity-cases.mjs");
  const { KEYWORDS } = await import("../src/hud/start-model.mjs");
  const app = readFileSync(new URL("../workbench/app.mjs", import.meta.url), "utf8");
  assert.match(app, new RegExp(`const PARITY_CASE_COUNT = ${PARITY_CASES.length};`));
  // When the overview counts the @ engines, the count is the real one.
  for (const m of app.matchAll(/the (\d+) @ engines/g)) assert.equal(Number(m[1]), Object.keys(KEYWORDS).length);
  const scoop = JSON.parse(readFileSync(new URL("../../packaging/scoop/oxidefox.json", import.meta.url), "utf8"));
  assert.match(app, new RegExp(`const RELEASED = "v${scoop.version.replace(/\./g, "\\.")}";`));
  assert.doesNotMatch(app, /releases\/latest/, "GitHub's /releases/latest skips pre-releases");
});

test("the site's memory figures say where they come from and match the README", () => {
  const app = readFileSync(new URL("../workbench/app.mjs", import.meta.url), "utf8");
  const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
  const source = app.match(/source: "([^"]+)"/)[1];
  for (const part of ["December 2026", "OxideFox 0.13", "windows-latest", "no GPU", "jobs"]) assert.ok(source.includes(part), part);
  for (const figure of ["756–821 MB", "416–468 MB", "1,838–1,864 MB", "1,193–1,216 MB", "804 MB", "900 MB"]) {
    assert.ok(app.includes(figure) && readme.includes(figure), figure);
  }
});
