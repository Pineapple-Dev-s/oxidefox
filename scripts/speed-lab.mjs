#!/usr/bin/env node
/**
 * speed-lab.mjs — the summary of a Speed lab job (T05): Speedometer 3.1
 * scores of OxideFox at two memory levels on the same runner, their medians
 * and the ratio. The memory levels change the engine's garbage collector
 * and caches: saver must not cost speed.
 *
 *   node scripts/speed-lab.mjs speed.log   (exit 1 when saver is clearly slower)
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Below this share of the standard level's median, saver is slower for
 * real: Speedometer's own run-to-run spread on a shared runner is a few
 * per cent, so a smaller gap is noise, not a verdict.
 */
export const SLOWER_BELOW = 0.95;

/**
 * Gecko's own values (modules/libpref/init/all.js) of every garbage
 * collector pref the saver level changes: the \`saver-gc\` runs set them
 * back, so the lab tells the collector's share of saver's cost from the
 * rest (caches, frame rate, feeds).
 */
export const GECKO_GC = {
  "javascript.options.mem.nursery.max_kb": 65536,
  "javascript.options.mem.gc_balanced_heap_limits": false,
  "javascript.options.mem.gc_heap_growth_factor": 50,
  "javascript.options.mem.gc_min_empty_chunk_count": 1,
  "javascript.options.mem.gc_low_frequency_heap_growth": 150,
  "javascript.options.mem.gc_high_frequency_large_heap_growth": 150,
  "javascript.options.mem.gc_high_frequency_small_heap_growth": 300,
};

/**
 * The median of a list of numbers, or null when it is empty.
 * @param {number[]} values
 * @returns {number | null}
 */
export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The Speedometer results of a log, by memory level (failed runs counted
 * apart, runs labelled "warm-up" left out).
 * @param {string} text the browser-e2e output of every run
 * @returns {Record<string, { scores: number[], failed: string[] }>}
 */
export function parseSpeed(text) {
  /** @type {Record<string, { scores: number[], failed: string[] }>} */
  const levels = {};
  for (const [, level, label, json] of String(text).matchAll(/^browser-e2e: speedometer ([\w-]+)(?: \[([^\]]*)\])? (\{.*\})$/gm)) {
    if (label === "warm-up") continue;
    let result;
    try {
      result = JSON.parse(json);
    } catch {
      continue;
    }
    levels[level] ??= { scores: [], failed: [] };
    if (typeof result.score === "number" && Number.isFinite(result.score) && result.score > 0) levels[level].scores.push(result.score);
    else levels[level].failed.push(String(result.error ?? "no score"));
  }
  return levels;
}

/**
 * Medians, ratio and verdict: saver against standard. When the log also
 * has \`saver-gc\` runs (saver with Gecko's own garbage collector settings,
 * GECKO_GC), the line says how much of the gap the collector explains;
 * the verdict stays saver against standard.
 * @param {Record<string, { scores: number[], failed: string[] }>} levels
 * @returns {{ saver: number | null, standard: number | null, ratio: number | null, gc: number | null, lever?: number | null, runs: { saver: number, standard: number }, verdict: "same" | "slower" | "faster" | "unmeasured", line: string }}
 */
export function speedVerdict(levels) {
  const saver = median(levels.saver?.scores ?? []);
  const standard = median(levels.standard?.scores ?? []);
  const runs = { saver: levels.saver?.scores.length ?? 0, standard: levels.standard?.scores.length ?? 0 };
  if (saver === null || standard === null || runs.saver < 2 || runs.standard < 2) {
    const failed = [...(levels.saver?.failed ?? []), ...(levels.standard?.failed ?? [])];
    return { saver, standard, ratio: null, gc: null, runs, verdict: "unmeasured", line: `not enough runs (saver ${runs.saver}, standard ${runs.standard})${failed.length ? `: ${failed[0]}` : ""}` };
  }
  const ratio = Math.round((saver / standard) * 1000) / 1000;
  const verdict = ratio < SLOWER_BELOW ? "slower" : ratio > 1 / SLOWER_BELOW ? "faster" : "same";
  const words = { same: "no measurable difference", slower: "saver is slower", faster: "saver is faster" };
  const gcScores = levels["saver-gc"]?.scores ?? [];
  const gc = gcScores.length >= 2 ? Math.round(((median(gcScores) ?? 0) / standard) * 1000) / 1000 : null;
  const gcLine = gc === null ? "" : `; saver with Gecko's own garbage collector settings ${(median(gcScores) ?? 0).toFixed(1)}, ratio ${gc.toFixed(3)}`;
  const leverScores = levels["saver-lever"]?.scores ?? [];
  const lever = leverScores.length >= 2 ? Math.round(((median(leverScores) ?? 0) / standard) * 1000) / 1000 : null;
  const leverLine = lever === null ? "" : `; saver with the tried lever ${(median(leverScores) ?? 0).toFixed(1)}, ratio ${lever.toFixed(3)}`;
  return { saver, standard, ratio, gc, lever, runs, verdict, line: `Speedometer 3.1: saver ${saver.toFixed(1)}, standard ${standard.toFixed(1)} (medians of ${runs.saver} and ${runs.standard} runs), ratio ${ratio.toFixed(3)}: ${words[verdict]}${gcLine}${leverLine}` };
}

/**
 * Whether `text` is a lever the speed lab may try: browser-e2e options
 * (`--name` and an optional plain value), as the memory lab accepts.
 * @param {string} text
 */
export function isLever(text) {
  return /^--[a-z][a-z0-9-]*( [A-Za-z0-9._=:,]+)?( --[a-z][a-z0-9-]*( [A-Za-z0-9._=:,]+)?)*$/.test(String(text));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "check-lever") {
    // A tried lever: browser-e2e options and plain values, nothing a shell
    // could read as more than words (it comes from the run form).
    const lever = String(process.argv[3] ?? "").trim();
    if (!isLever(lever)) {
      console.error(`not a lever: ${lever}`);
      process.exit(2);
    }
    process.exit(0);
  }
  if (process.argv[2] === "gc-args") {
    // The browser-e2e arguments of a saver-gc run.
    console.log(Object.entries(GECKO_GC).map(([name, value]) => `--pref ${name}=${value}`).join(" "));
    process.exit(0);
  }
  const file = process.argv[2];
  if (!file) {
    console.error("usage: speed-lab.mjs speed.log");
    process.exit(2);
  }
  const result = speedVerdict(parseSpeed(readFileSync(file, "utf8")));
  console.log(result.line);
  process.exit(result.verdict === "slower" ? 1 : 0);
}
