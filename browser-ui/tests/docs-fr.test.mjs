import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const ticks = (text) => new Set([...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
const rows = (text) => text.split("\n").filter((l) => /^\| [^-]/.test(l)).length;

test("the privacy page says the same in French: same servers, settings and table rows", () => {
  const en = read("docs/PRIVACY.md");
  const fr = read("docs/PRIVACY.fr.md");
  const a = ticks(en);
  const b = ticks(fr);
  assert.deepEqual([...a].filter((t) => !b.has(t)), [], "named in English only");
  assert.deepEqual([...b].filter((t) => !a.has(t)), [], "named in French only");
  assert.equal(rows(fr), rows(en), "the connection table has the same rows");
  assert.equal(fr.split("\n## ").length, en.split("\n## ").length, "the same sections");
  assert.match(en, /\[Version française\]\(PRIVACY\.fr\.md\)/);
  assert.match(fr, /\[English version\]\(PRIVACY\.md\)/);
});

test("the known issues: the same points in French", () => {
  const en = read("docs/KNOWN_ISSUES.md");
  const fr = read("docs/KNOWN_ISSUES.fr.md");
  const points = (text) => text.split("\n").filter((l) => l.startsWith("- **")).length;
  assert.equal(points(fr), points(en));
  // The memory figures match in both languages.
  const flat = (text) => text.replace(/\s+/g, " ");
  for (const [e, f] of [["780 vs 430 MB", "780 contre 430 Mo"], ["1,820 vs 1,230 MB", "1 820 contre 1 230 Mo"], ["0.92 ×", "0,92 ×"], ["5 to 11 % vs 1 to 2 %", "5 à 11 % contre 1 à 2 %"], ["15 % vs 13 %", "15 % contre 13 %"]]) {
    assert.ok(flat(en).includes(e), e);
    assert.ok(flat(fr).includes(f), f);
  }
});

test("the French pages and their English twins exist, and the README links the French ones", () => {
  const pairs = [
    ["docs/PRIVACY.fr.md", "docs/PRIVACY.md"],
    ["docs/GUIDE.fr.md", "docs/USAGE.md"],
    ["docs/CONTRIBUER.fr.md", "CONTRIBUTING.md"],
    ["docs/KNOWN_ISSUES.fr.md", "docs/KNOWN_ISSUES.md"],
    ["docs/COMMENCER.fr.md", "docs/START.md"],
  ];
  for (const [fr, en] of pairs) {
    assert.ok(existsSync(new URL(`../../${fr}`, import.meta.url)), fr);
    assert.ok(existsSync(new URL(`../../${en}`, import.meta.url)), en);
  }
  const readme = read("README.md");
  for (const [fr] of pairs) assert.ok(readme.includes(fr.replace(/^docs\//, "docs/")), `README links ${fr}`);
});

test("the one-page start says the same in both languages and stays one page (DOC01)", () => {
  const en = read("docs/START.md");
  const fr = read("docs/COMMENCER.fr.md");
  assert.equal(fr.split("\n## ").length, en.split("\n## ").length, "the same sections");
  assert.equal(rows(fr), rows(en), "the same shortcut rows");
  for (const page of [en, fr]) {
    assert.ok(page.split("\n").length <= 90, "one page");
    assert.match(page, /windows-x64-setup\.exe/);
  }
  // The shortcuts it teaches are the manifest's.
  const manifest = JSON.parse(read("browser-ui/manifest.json"));
  const keys = new Set(Object.values(manifest.commands ?? {}).map((c) => c.suggested_key?.default).filter(Boolean));
  for (const key of ["Alt+K", "Alt+Shift+H", "F1"]) assert.ok(keys.has(key), key);
});
