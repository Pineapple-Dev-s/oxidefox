import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AREAS, TYPES, VERSION_REQUEST, fold, triage } from "../../scripts/triage.mjs";

test("the type comes from the title first, in English or French", () => {
  assert.deepEqual(triage({ title: "Crash when opening the sidebar", body: "It would be nice to fix" }).labels, ["bug", "area: hud"]);
  assert.equal(triage({ title: "Idée : un thème sépia", body: "" }).labels[0], "enhancement");
  assert.equal(triage({ title: "Comment changer le moteur de recherche ?", body: "" }).labels[0], "question");
  assert.equal(triage({ title: "Le navigateur plante au démarrage", body: "" }).labels[0], "bug");
  assert.equal(triage({ title: "Hello", body: "the page is broken" }).labels[0], "bug", "else from the text");
  assert.deepEqual(triage({ title: "Hello", body: "" }).labels, []);
  // A template's type stays; no second type is added.
  assert.deepEqual(triage({ title: "Question about memory", body: "", labels: ["enhancement"] }).labels, ["area: memory"]);
});

test("areas are found as words, not inside other words", () => {
  const { labels, reasons } = triage({ title: "Mémoire trop haute sous Windows 11", body: "En mode Ultra-léger avec uBlock, 2 Go de RAM." });
  assert.deepEqual(labels, ["area: memory", "area: windows", "area: sites"]);
  assert.ok(reasons.includes("area: memory: “memoire”"));
  assert.deepEqual(triage({ title: "Programmatic access", body: "" }).labels, [], "'ram' inside a word does not count");
  assert.deepEqual(triage({ title: "Arch Linux package", body: "" }).labels, ["area: linux"]);
  assert.ok(triage({ title: "x", body: "phishing site" }).labels.includes("area: security"));
  assert.deepEqual(triage({ title: "Alt+K does nothing", body: "", labels: ["area: hud"] }).labels, [], "an area already set is not added again");
  assert.equal(fold("Éclosion À"), "eclosion a");
  for (const words of [...Object.values(AREAS), ...TYPES.map(([, w]) => w)]) for (const w of words) assert.equal(w, fold(w), `${w} is folded`);
});

test("a bug report without a version asks for oxidefox doctor, once", () => {
  assert.equal(triage({ title: "Crash on start", body: "nothing else" }).askVersion, true);
  assert.equal(triage({ title: "Crash on start", body: "OxideFox 0.11.0" }).askVersion, false);
  assert.equal(triage({ title: "Crash on start", body: "output of oxidefox doctor: …" }).askVersion, false);
  assert.equal(triage({ title: "Ugly", body: "", labels: ["bug"] }).askVersion, true);
  assert.equal(triage({ title: "Idea: dark mode", body: "" }).askVersion, false);
  assert.match(VERSION_REQUEST, /oxidefox doctor[\s\S]*Merci/);
});

test("the command, in dry run, reads the event file and changes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "triage-"));
  try {
    const file = join(dir, "event.json");
    // Hostile text stays data: it is never run.
    writeFileSync(file, JSON.stringify({ issue: { number: 7, title: "Bug: $(touch pwned) `id`", body: "crash", labels: [{ name: "bug" }] }, repository: { full_name: "o/r" } }));
    const out = execFileSync(process.execPath, [fileURLToPath(new URL("../../scripts/triage.mjs", import.meta.url)), "--dry-run", file], { encoding: "utf8", cwd: dir });
    assert.deepEqual(JSON.parse(out), { number: 7, labels: [], reasons: [], askVersion: true });
    assert.throws(() => readFileSync(join(dir, "pwned")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const workflow = readFileSync(new URL("../../.github/workflows/triage.yml", import.meta.url), "utf8");
  assert.ok(!/\$\{\{\s*github\.event\.issue/.test(workflow), "no issue text in the workflow");
  assert.match(workflow, /issues: write/);
});
