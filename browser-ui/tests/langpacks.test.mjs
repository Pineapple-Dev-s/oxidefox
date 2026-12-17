import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { missingLocales, promisedLocales } from "../../scripts/langpacks.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("Q01: the languages the settings offer are exactly the bundled packs plus English", () => {
  const promised = promisedLocales(read("scripts/package-browser.py"));
  assert.ok(promised.length >= 8 && promised.includes("fr") && promised[0] === "en-US", promised.join(","));
  const rust = read("crates/oxidefox-cli/src/browser_host.rs");
  const start = rust.indexOf("pub const LANGUAGES");
  const offered = [...rust.slice(start, rust.indexOf("];", start)).matchAll(/\("([\w-]+)",/g)].map((m) => m[1]).filter((l) => l !== "auto");
  assert.deepEqual([...offered].sort(), [...promised].sort());
});

test("Q01: a missing language is named, case aside", () => {
  assert.deepEqual(promisedLocales('LANGPACKS = ["fr", "pt-BR"]\n'), ["en-US", "fr", "pt-BR"]);
  assert.deepEqual(promisedLocales("nothing here"), []);
  assert.deepEqual(missingLocales(["en-US", "fr", "pt-br"], ["en-US", "fr", "pt-BR", "pl"]), ["pl"]);
  assert.deepEqual(missingLocales(undefined, ["fr"]), ["fr"]);
});

test("Q01: the real-browser check fails on any promised language missing, not only French", () => {
  const e2e = read("scripts/browser-e2e.mjs");
  assert.match(e2e, /missingLocales\(l10n\.available, promisedLocales\(/);
});
