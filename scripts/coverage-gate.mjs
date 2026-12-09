#!/usr/bin/env node
/**
 * coverage-gate.mjs — the test-coverage floor checked on every commit. It
 * reads node's coverage report (`node --test --experimental-test-coverage`)
 * and llvm-cov's summary (`llvm-cov report --summary-only`), writes a table
 * to the job summary and fails when a figure falls under its floor, or when
 * a report has no figures at all (a broken coverage step must not pass).
 *
 * The floors sit about two points under what CI measured in December 2026
 * (JS: lines 92.49 %, branches 83.33 %, functions 84.72 %; Rust: regions
 * 81.97 %, functions 82.57 %, lines 81.95 %), so new code comes with tests
 * and a big untested addition is noticed, without failing on noise.
 *
 *   node scripts/coverage-gate.mjs js-coverage.txt rust-coverage.txt [--summary "$GITHUB_STEP_SUMMARY"]
 */

import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Floors in percent. */
export const COVERAGE_FLOOR = Object.freeze({
  "JS lines": 90,
  "JS branches": 81,
  "JS functions": 82,
  "Rust regions": 80,
  "Rust functions": 80,
  "Rust lines": 80,
});

/**
 * The totals of node's coverage report (`# all files | 92.49 | 83.33 | 84.72 |`).
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function parseNodeCoverage(text) {
  const lines = String(text ?? "")
    .split("\n")
    .filter((l) => /all files/.test(l));
  const last = lines.at(-1);
  if (!last) return {};
  const [line, branch, fn] = last
    .split("|")
    .slice(1, 4)
    .map((cell) => Number.parseFloat(cell));
  return Object.fromEntries(
    [
      ["JS lines", line],
      ["JS branches", branch],
      ["JS functions", fn],
    ].filter(([, v]) => Number.isFinite(v)),
  );
}

/**
 * The totals of llvm-cov's summary (`TOTAL  42150 7598 81.97%  3608 629 82.57%  33161 5986 81.95% …`).
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function parseLlvmCoverage(text) {
  const total = String(text ?? "")
    .split("\n")
    .find((l) => /^TOTAL\s/.test(l));
  if (!total) return {};
  const percents = [...total.matchAll(/(\d+(?:\.\d+)?)%/g)].map((m) => Number(m[1]));
  return Object.fromEntries(
    [
      ["Rust regions", percents[0]],
      ["Rust functions", percents[1]],
      ["Rust lines", percents[2]],
    ].filter(([, v]) => Number.isFinite(v)),
  );
}

/**
 * Each floor with its measured figure: `ok`, `under`, or `missing` (which
 * fails too: the coverage step broke).
 * @param {Record<string, number>} measured
 * @param {Record<string, number>} [floor]
 * @returns {{ label: string, percent: number | null, floor: number, state: "ok" | "under" | "missing" }[]}
 */
export function coverageVerdict(measured, floor = COVERAGE_FLOOR) {
  return Object.entries(floor).map(([label, min]) => {
    const percent = Number.isFinite(measured[label]) ? measured[label] : null;
    return { label, percent, floor: min, state: percent === null ? "missing" : percent < min ? "under" : "ok" };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [jsFile, rustFile] = process.argv.slice(2);
  const i = process.argv.indexOf("--summary");
  const summary = i > 0 ? process.argv[i + 1] : null;
  const read = (file) => {
    try {
      return readFileSync(file, "utf8");
    } catch {
      return "";
    }
  };
  const rows = coverageVerdict({ ...parseNodeCoverage(read(jsFile)), ...parseLlvmCoverage(read(rustFile)) });
  const table = [
    "| Coverage | Measured | Floor | |",
    "|---|---:|---:|---|",
    ...rows.map((r) => `| ${r.label} | ${r.percent === null ? "—" : `${r.percent} %`} | ${r.floor} % | ${{ ok: "✓", under: "✗ under the floor", missing: "✗ not measured" }[r.state]} |`),
  ].join("\n");
  process.stdout.write(`${table}\n`);
  if (summary) appendFileSync(summary, `### Coverage floor\n\n${table}\n`);
  const bad = rows.filter((r) => r.state !== "ok");
  for (const r of bad) process.stdout.write(`::error title=Coverage floor::${r.label}: ${r.percent === null ? "not measured" : `${r.percent} %`}, floor ${r.floor} %\n`);
  process.exitCode = bad.length ? 1 : 0;
}
