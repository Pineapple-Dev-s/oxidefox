import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACCENTS, THEMES, WELCOME_STRINGS, searchChoices, languageChoices, privacyChoices, blockerChoices, welcomeValues } from "../src/hud/welcome-model.mjs";

test("welcome: strings in both languages, valid palette", () => {
  assert.deepEqual(Object.keys(WELCOME_STRINGS.fr).sort(), Object.keys(WELCOME_STRINGS.en).sort());
  for (const lang of ["fr", "en"]) assert.deepEqual(Object.keys(WELCOME_STRINGS[lang].themes), [...THEMES]);
  for (const a of ACCENTS) assert.match(a, /^#[0-9a-f]{6}$/);
  assert.equal(new Set(ACCENTS).size, ACCENTS.length);
});

test("welcome: search choices come from the launcher's list, custom URLs excluded", () => {
  const snapshot = {
    keys: [
      { key: "theme", options: [{ value: "dark", label: "Dark" }] },
      { key: "search", options: [{ value: "duckduckgo", label: "DuckDuckGo" }, { value: "qwant", label: "Qwant" }, { value: "https://x/?q={q}", label: "x" }, { label: "broken" }] },
    ],
  };
  assert.deepEqual(searchChoices(snapshot), [
    { value: "duckduckgo", label: "DuckDuckGo" },
    { value: "qwant", label: "Qwant" },
  ]);
  assert.deepEqual(searchChoices(null), []);
});

test("welcome: only changed values are saved", () => {
  const current = { theme: "dark", accent: "#ff4f00", search: "duckduckgo" };
  assert.deepEqual(welcomeValues(current, { theme: "dark", accent: "#2563eb", search: "duckduckgo" }), { accent: "#2563eb" });
  assert.deepEqual(welcomeValues(current, { ...current }), {});
  assert.deepEqual(welcomeValues(current, { theme: "light", search: "" }), { theme: "light" });
});

test("welcome page: module script, no inline code, opened by the background on install", () => {
  const html = readFileSync(new URL("../pages/welcome.html", import.meta.url), "utf8");
  assert.match(html, /<script type="module" src="welcome\.mjs"><\/script>/);
  assert.doesNotMatch(html, /<script>(?!<)/, "no inline scripts (extension CSP)");
  assert.doesNotMatch(html, /\son[a-z]+="/, "no inline handlers");
  const bg = readFileSync(new URL("../src/hud/background.mjs", import.meta.url), "utf8");
  assert.match(bg, /pages\/welcome\.html/);
});

test("welcome: bundled languages, automatic relabelled, saved only when changed", () => {
  const snapshot = {
    keys: [{ key: "language", options: [{ value: "auto", label: "Automatic (system)" }, { value: "fr", label: "Français" }, { value: "de", label: "Deutsch" }] }],
  };
  assert.deepEqual(languageChoices(snapshot, "fr"), [
    { value: "auto", label: "Comme le système" },
    { value: "fr", label: "Français" },
    { value: "de", label: "Deutsch" },
  ]);
  assert.deepEqual(languageChoices({}, "en"), []);
  assert.deepEqual(welcomeValues({ language: "auto" }, { language: "fr" }), { language: "fr" });
  assert.deepEqual(welcomeValues({ language: "fr" }, { language: "fr" }), {});
});

test("welcome: protection levels relabelled, saved only when changed", () => {
  const snapshot = { keys: [{ key: "privacy", options: [{ value: "balanced", label: "Balanced" }, { value: "strict", label: "Strict" }] }] };
  const fr = privacyChoices(snapshot, "fr");
  assert.equal(fr.length, 2);
  assert.match(fr[1].label, /^Stricte/);
  assert.deepEqual(welcomeValues({ privacy: "balanced" }, { privacy: "strict" }), { privacy: "strict" });
  assert.deepEqual(welcomeValues({ privacy: "strict" }, { privacy: "strict" }), {});
});

test("welcome: the blocker choice puts Maximum first, and a profile tip in both languages", () => {
  const snapshot = { keys: [{ key: "blocker", options: [{ value: "standard", label: "standard" }, { value: "max", label: "max" }] }] };
  const fr = blockerChoices(snapshot, "fr");
  assert.deepEqual(fr.map((o) => o.value), ["max", "standard"]);
  assert.match(fr[0].label, /recommandé/);
  assert.match(blockerChoices(snapshot, "en")[1].label, /less protection/);
  assert.deepEqual(welcomeValues({ blocker: "max" }, { blocker: "max" }), {});
  for (const lang of ["fr", "en"]) assert.match(WELCOME_STRINGS[lang].profilesTip, /Dev/);
  for (const lang of ["fr", "en"]) assert.match(WELCOME_STRINGS[lang].pinTip, /barre des tâches|taskbar/);
  const html = readFileSync(new URL("../pages/welcome.html", import.meta.url), "utf8");
  for (const id of ["blocker-title", "blocker-levels", "profiles-tip"]) assert.ok(html.includes(`id="${id}"`), id);
});
