import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COVERAGE_FLOOR, parseNodeCoverage, parseLlvmCoverage, coverageVerdict } from "../../scripts/coverage-gate.mjs";

const NODE = "ℹ start of coverage report\n# file | line % | branch % | funcs % | uncovered lines\n# x.mjs | 50.00 | 40.00 | 30.00 | 1-3\n# all files | 92.49 | 83.33 | 84.72 |\nℹ end of coverage report\n";
const LLVM = "Filename Regions Missed Cover Functions Missed Executed Lines Missed Cover Branches Missed Cover\n-----\nTOTAL 42150 7598 81.97% 3608 629 82.57% 33161 5986 81.95% 0 0 -\n";

test("the two reports are read", () => {
  assert.deepEqual(parseNodeCoverage(NODE), { "JS lines": 92.49, "JS branches": 83.33, "JS functions": 84.72 });
  assert.deepEqual(parseLlvmCoverage(LLVM), { "Rust regions": 81.97, "Rust functions": 82.57, "Rust lines": 81.95 });
  // The last "all files" line counts (node prints one per run).
  assert.deepEqual(parseNodeCoverage(`${NODE}# all files | 10 | 20 | 30 |\n`), { "JS lines": 10, "JS branches": 20, "JS functions": 30 });
  assert.deepEqual(parseNodeCoverage("# all files | x | | |"), {});
  assert.deepEqual(parseNodeCoverage(""), {});
  assert.deepEqual(parseNodeCoverage(null), {});
  assert.deepEqual(parseLlvmCoverage("TOTAL 1 1 50.5%"), { "Rust regions": 50.5 });
  assert.deepEqual(parseLlvmCoverage("SUBTOTAL 1 1 50%\n"), {});
  assert.deepEqual(parseLlvmCoverage(undefined), {});
});

test("each floor is checked; a missing figure fails", () => {
  const rows = coverageVerdict({ ...parseNodeCoverage(NODE), ...parseLlvmCoverage(LLVM) });
  assert.ok(rows.every((r) => r.state === "ok"), "December 2026's figures pass");
  assert.equal(rows.length, Object.keys(COVERAGE_FLOOR).length);
  assert.deepEqual(coverageVerdict({ a: 79.99, b: 80 }, { a: 80, b: 80, c: 1 }), [
    { label: "a", percent: 79.99, floor: 80, state: "under" },
    { label: "b", percent: 80, floor: 80, state: "ok" },
    { label: "c", percent: null, floor: 1, state: "missing" },
  ]);
  for (const [label, floor] of Object.entries(COVERAGE_FLOOR)) assert.ok(floor >= 80 && floor <= 92, label);
});

test("the command fails under a floor or without a report, and writes the summary", () => {
  const dir = mkdtempSync(join(tmpdir(), "covgate-"));
  const script = fileURLToPath(new URL("../../scripts/coverage-gate.mjs", import.meta.url));
  const run = (js, rust) => {
    writeFileSync(join(dir, "js.txt"), js);
    writeFileSync(join(dir, "rust.txt"), rust);
    try {
      return { code: 0, out: execFileSync(process.execPath, [script, join(dir, "js.txt"), join(dir, "rust.txt"), "--summary", join(dir, "summary.md")], { encoding: "utf8" }) };
    } catch (err) {
      return { code: err.status, out: String(err.stdout) };
    }
  };
  try {
    const good = run(NODE, LLVM);
    assert.equal(good.code, 0);
    assert.match(readFileSync(join(dir, "summary.md"), "utf8"), /### Coverage floor[\s\S]*\| JS lines \| 92.49 % \| 90 % \| ✓ \|/);
    const low = run(NODE.replace("92.49", "70.00"), LLVM);
    assert.equal(low.code, 1);
    assert.match(low.out, /::error title=Coverage floor::JS lines: 70 %, floor 90 %/);
    const none = run(NODE, "");
    assert.equal(none.code, 1);
    assert.match(none.out, /Rust lines: not measured/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
