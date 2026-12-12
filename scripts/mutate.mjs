#!/usr/bin/env node
/**
 * mutate.mjs — mutation testing without dependencies.
 *
 *     node scripts/mutate.mjs <module.mjs> <test file>... [--max N] [--min-score S]
 *
 * Each mutant changes one operator of the module (`===` into `!==`, `<`
 * into `<=`, `&&` into `||`, `true` into `false`…), the tests run against
 * it, and a mutant the tests still pass "survives": a line no test really
 * checks. The module is restored after every mutant, and at the end even if
 * the run is interrupted. Exit status 1 when the share of killed mutants is
 * below `--min-score` (0 to 1).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Operator swaps, the first matching one per site. */
export const SWAPS = Object.freeze([
  ["===", "!=="],
  ["!==", "==="],
  ["<=", "<"],
  [">=", ">"],
  ["&&", "||"],
  ["||", "&&"],
  ["??", "&&"],
  ["true", "false"],
  ["false", "true"],
  ["+ 1", "- 1"],
  ["- 1", "+ 1"],
]);

/**
 * The code of a line without its comment and string contents (so a swap
 * never lands inside text), same length as the line.
 * @param {string} line
 * @returns {string}
 */
export function codeOnly(line) {
  let out = "";
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (quote) {
      out += c === quote && line[i - 1] !== "\\" ? ((quote = null), c) : " ";
      continue;
    }
    if (c === "/" && line[i + 1] === "/") return out + " ".repeat(line.length - i);
    if (c === '"' || c === "'" || c === "`") quote = c;
    out += c;
  }
  return out;
}

/**
 * Every mutant of a source: `{ line, column, from, to, source }`, skipping
 * comment lines, imports and JSDoc.
 * @param {string} source
 * @returns {{ line: number, column: number, from: string, to: string, source: string }[]}
 */
export function mutants(source) {
  const lines = source.split("\n");
  const out = [];
  lines.forEach((text, n) => {
    const trimmed = text.trim();
    if (!trimmed || trimmed.startsWith("*") || trimmed.startsWith("/*") || trimmed.startsWith("//") || trimmed.startsWith("import ")) return;
    const code = codeOnly(text);
    for (const [from, to] of SWAPS) {
      let at = code.indexOf(from);
      while (at >= 0) {
        // Whole tokens only: `<=` is not mutated as `<`, `untrue` stays.
        const before = code[at - 1] ?? " ";
        const after = code[at + from.length] ?? " ";
        const word = /\w/.test(from[0]);
        const ok = word ? !/\w/.test(before) && !/\w/.test(after) : !/[=!<>&|?]/.test(before) && !/[=!<>&|?]/.test(after);
        if (ok) {
          const mutated = text.slice(0, at) + to + text.slice(at + from.length);
          out.push({ line: n + 1, column: at + 1, from, to, source: [...lines.slice(0, n), mutated, ...lines.slice(n + 1)].join("\n") });
        }
        at = code.indexOf(from, at + from.length);
      }
    }
  });
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? Number(args.splice(i, 2)[1]) : fallback;
  };
  const max = flag("max", Infinity);
  const minScore = flag("min-score", 0);
  const [file, ...tests] = args;
  if (!file || !tests.length) {
    console.error("usage: node scripts/mutate.mjs <module.mjs> <test file>... [--max N] [--min-score S]");
    process.exit(2);
  }
  // The tests must pass on the module as it is, or every mutant would
  // look killed.
  if (spawnSync(process.execPath, ["--test", ...tests], { stdio: "ignore", timeout: 120000 }).status !== 0) {
    console.error(`mutate: the tests fail on ${file} before any mutation; fix them first`);
    process.exit(2);
  }
  const original = readFileSync(file, "utf8");
  const restore = () => writeFileSync(file, original);
  process.on("SIGINT", () => (restore(), process.exit(130)));
  const all = mutants(original);
  // Spread the sample over the whole file when it is capped.
  const step = Math.max(1, all.length / Math.min(max, all.length));
  const picked = all.filter((_, i) => Math.floor(i % step) === 0).slice(0, max);
  const survivors = [];
  let killed = 0;
  try {
    for (const m of picked) {
      writeFileSync(file, m.source);
      const run = spawnSync(process.execPath, ["--test", ...tests], { stdio: "ignore", timeout: 120000 });
      if (run.status === 0) survivors.push(m);
      else killed += 1;
    }
  } finally {
    restore();
  }
  const score = picked.length ? killed / picked.length : 1;
  console.log(`mutate: ${file}: ${killed}/${picked.length} mutants killed (${(score * 100).toFixed(0)}%), ${all.length} possible`);
  for (const m of survivors) console.log(`  survived ${file}:${m.line}:${m.column} ${m.from} → ${m.to}`);
  process.exit(score < minScore ? 1 : 0);
}
