// T05: the Speed lab's summary (scripts/speed-lab.mjs) and its workflow.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { median, parseSpeed, speedVerdict, SLOWER_BELOW } from "../../scripts/speed-lab.mjs";

const line = (level, run, result) => `browser-e2e: speedometer ${level} [run ${run}] ${JSON.stringify(result)}`;

test("the log's Speedometer lines are read by memory level, failures apart", () => {
  const log = [
    "browser-e2e: HUD connected",
    line("saver", "x", { score: 99 }).replace("[run x]", "[warm-up]"),
    line("saver", 1, { score: 20.1, delta: 0.4, iterations: 5, seconds: 110 }),
    line("standard", 1, { score: 20.6, delta: 0.3, iterations: 5, seconds: 108 }),
    line("saver", 2, { score: null, delta: null, iterations: 5, seconds: 300, error: "no result in time" }),
    "browser-e2e: speedometer saver [run 3] {broken",
    "browser-e2e: speedometer standard {\"score\":21}",
  ].join("\n");
  assert.deepEqual(parseSpeed(log), { saver: { scores: [20.1], failed: ["no result in time"] }, standard: { scores: [20.6, 21], failed: [] } });
});

test("saver against standard: a few per cent is noise, more is a verdict", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(median([]), null);
  const of = (saver, standard) => speedVerdict({ saver: { scores: saver, failed: [] }, standard: { scores: standard, failed: [] } });
  assert.equal(of([20, 21, 19.5], [20.5, 20, 21]).verdict, "same");
  assert.equal(of([18, 18.5, 18.2], [20.5, 20, 21]).verdict, "slower");
  assert.equal(of([23, 23, 24], [20.5, 20, 21]).verdict, "faster");
  assert.equal(of([20], [20, 21]).verdict, "unmeasured", "two runs of each at least");
  assert.match(of([20, 21, 19.5], [20.5, 20, 21]).line, /saver 20\.0, standard 20\.5 \(medians of 3 and 3 runs\), ratio 0\.976: no measurable difference/);
  assert.ok(SLOWER_BELOW >= 0.9 && SLOWER_BELOW < 1);
  assert.match(speedVerdict({ saver: { scores: [], failed: ["invalid run (Error)"] } }).line, /not enough runs \(saver 0, standard 0\): invalid run/);
});

test("the workflow alternates the two levels on one runner and gates on the summary", async () => {
  const yml = await readFile(new URL("../../.github/workflows/speed-lab.yml", import.meta.url), "utf8");
  assert.match(yml, /workflow_dispatch:/);
  assert.doesNotMatch(yml, /^\s+(push|schedule):/m, "about 10 minutes of runner: never on every push");
  assert.match(yml, /pull_request:\n {4}paths:\n( {6}- .+\n)* {6}- crates\/oxidefox-cli\/src\/personalize\/memory\.rs\n/, "when the memory levels change");
  assert.match(yml, /levels="saver standard saver-gc"/);
  assert.match(yml, /for level in \$levels/);
  assert.match(yml, /--speed-label "\$level"/);
  assert.match(yml, /--speedometer "\$its"/);
  assert.match(yml, /node scripts\/speed-lab\.mjs speed\.log/);
  const e2e = await readFile(new URL("../../scripts/browser-e2e.mjs", import.meta.url), "utf8");
  assert.match(e2e, /const SPEEDOMETER_URL = "https:\/\/browserbench\.org\/Speedometer3\.1\/";/);
  assert.match(e2e, /console\.log\(`browser-e2e: speedometer \$\{label\} \$\{JSON\.stringify\(result\)\}`\)/, "the line parseSpeed reads");
});

test("saver-gc sets back every garbage collector pref saver changes, and the line tells its share", async () => {
  const { GECKO_GC, speedVerdict } = await import("../../scripts/speed-lab.mjs");
  const rust = await readFile(new URL("../../crates/oxidefox-cli/src/personalize/memory.rs", import.meta.url), "utf8");
  const saverGc = [...rust.matchAll(/"(javascript\.options\.mem\.[\w.]+)"/g)].map((m) => m[1]);
  assert.ok(saverGc.length >= 7);
  assert.deepEqual([...new Set(saverGc)].sort(), Object.keys(GECKO_GC).sort(), "a new collector pref in saver needs its Gecko value here");
  const v = speedVerdict({ saver: { scores: [14, 14.2, 14.5], failed: [] }, standard: { scores: [15.7, 15.5, 16], failed: [] }, "saver-gc": { scores: [15.6, 15.4, 15.9], failed: [] } });
  assert.equal(v.verdict, "slower");
  assert.equal(v.gc, 0.994);
  assert.match(v.line, /; saver with Gecko's own garbage collector settings 15\.6, ratio 0\.994$/);
  assert.equal(speedVerdict({ saver: { scores: [15, 15], failed: [] }, standard: { scores: [15, 15], failed: [] } }).gc, null);
});

test("a lever can be tried from the speed lab's run form, as a fourth column", async () => {
  const { isLever, speedVerdict, parseSpeed } = await import("../../scripts/speed-lab.mjs");
  assert.ok(isLever("--pref javascript.options.mem.nursery.max_kb=32768"));
  assert.ok(isLever("--pref a.b=1 --trim off"));
  for (const bad of ["", "rm -rf /", "--pref a=$(id)", "--pref a;b", "--pref `x`", "--pref a b c", "--Pref x"]) assert.ok(!isLever(bad), bad);
  const line = (level, score) => `browser-e2e: speedometer ${level} ${JSON.stringify({ score })}`;
  const log = [line("saver", 12), line("saver", 12.2), line("standard", 12.6), line("standard", 12.4), line("saver-lever", 12.6), line("saver-lever", 12.6)].join("\n");
  const v = speedVerdict(parseSpeed(log));
  assert.equal(v.lever, 1.008);
  assert.match(v.line, /saver with the tried lever 12\.6, ratio 1\.008$/);
  assert.equal(speedVerdict(parseSpeed(log.split("\n").slice(0, 4).join("\n"))).lever, null);
  const wf = await readFile(new URL("../../.github/workflows/speed-lab.yml", import.meta.url), "utf8");
  assert.match(wf, /node scripts\/speed-lab\.mjs check-lever "\$LEVER"/, "checked before it reaches the command line");
});

test("the memory lab and the speed lab accept the same levers (a pref name has dots and underscores)", async () => {
  const { isLever } = await import("../../scripts/speed-lab.mjs");
  const wf = await readFile(new URL("../../.github/workflows/memory-lab.yml", import.meta.url), "utf8");
  const source = /if \(lever && !\/(.+?)\/\.test\(lever\)\)/.exec(wf)?.[1];
  assert.ok(source, "the memory lab checks its lever");
  const memoryLever = new RegExp(source);
  for (const lever of ["--pref javascript.options.mem.nursery.max_kb=32768", "--trim off", "--pref a=1 --trim off", "rm -rf /", "--pref a=$(id)", "--pref a;b"]) {
    assert.equal(memoryLever.test(lever), isLever(lever), lever);
  }
});
