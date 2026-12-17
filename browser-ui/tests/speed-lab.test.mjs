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
  assert.doesNotMatch(yml, /^\s+(push|schedule):/m, "about 25 minutes of runner: never on every push");
  assert.match(yml, /pull_request:\n    paths:\n(      - .+\n)*      - crates\/oxidefox-cli\/src\/personalize\/memory\.rs\n/, "when the memory levels change");
  assert.match(yml, /for level in saver standard/);
  assert.match(yml, /--speedometer "\$its"/);
  assert.match(yml, /node scripts\/speed-lab\.mjs speed\.log/);
  const e2e = await readFile(new URL("../../scripts/browser-e2e.mjs", import.meta.url), "utf8");
  assert.match(e2e, /const SPEEDOMETER_URL = "https:\/\/browserbench\.org\/Speedometer3\.1\/";/);
  assert.match(e2e, /console\.log\(`browser-e2e: speedometer \$\{label\} \$\{JSON\.stringify\(result\)\}`\)/, "the line parseSpeed reads");
});
