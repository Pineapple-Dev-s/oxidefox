#!/usr/bin/env node
/**
 * memory-gate.mjs — the memory budget checked on every commit. It reads the
 * `memory-bench` lines that `browser-e2e.mjs --memory-bench` printed (PSS of
 * the whole process tree, Linux), writes a table to the job summary and
 * fails when a measured configuration goes over its budget.
 *
 * The budgets sit about 30 % above the figures CI measured in December
 * 2026 after the memory lab (six real sites: saver with uBlock Origin
 * 1 006 MB, extreme 961 MB, saver without a blocker 1 066 MB; twenty sites:
 * 2 210 MB, CI of commit cc03ef3):
 * real sites change from day to day, so only a real regression (a leak, a
 * pref that stopped applying) should cross them. A configuration that was
 * not measured (a site down, the bench skipped) is reported, not failed.
 *
 *   node scripts/memory-gate.mjs bench.log [--summary "$GITHUB_STEP_SUMMARY"]
 */

import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Budgets in MB of PSS, by bench label. */
export const MEMORY_BUDGET = Object.freeze({
  "saver+ublock 6 sites": 1300,
  "extreme+ublock 6 sites": 1250,
  "saver 6 sites": 1390,
  "saver+ublock 20 sites": 2870,
});

/**
 * Seconds from the launcher's start to the HUD connected from inside the
 * engine, at most, in any bench launch (2 s measured in December 2026; the
 * runners vary, a real regression such as a blocking start-up step or an
 * add-on cache rebuilt at every start crosses it).
 */
export const STARTUP_BUDGET_S = 10;

/**
 * The slowest start-up of a bench log, in seconds, or null.
 * @param {string} text
 * @returns {number | null}
 */
export function slowestStartup(text) {
  let slowest = null;
  for (const m of String(text).matchAll(/start-up: HUD connected after ([\d.]+) s/g)) {
    const s = Number(m[1]);
    if (Number.isFinite(s) && (slowest === null || s > slowest)) slowest = s;
  }
  return slowest;
}

/**
 * The PSS of each configuration in a bench log (the first figure printed
 * for a label: all tabs awake, before any trim). A Windows figure (the
 * private working set, Task Manager's "Memory": Windows has no PSS) gets
 * its own key, "<label> <n> sites (Windows)", so it is never compared with
 * a Linux one.
 * @param {string} text
 * @returns {Record<string, number>}
 */
export function parseBench(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /memory-bench (\S+) (\d+) sites (\{.*\})\s*$/.exec(line);
    if (!m) continue;
    try {
      const usage = JSON.parse(m[3]);
      const linux = Number.isFinite(usage.pssMb);
      const key = linux ? `${m[1]} ${m[2]} sites` : `${m[1]} ${m[2]} sites (Windows)`;
      const mb = linux ? usage.pssMb : usage.privateMb;
      if (Number.isFinite(mb) && !(key in out)) out[key] = mb;
    } catch {
      // A cut line: skipped.
    }
  }
  return out;
}

/**
 * The other browsers measured on the same sites (`--compare`: Chrome, Edge,
 * Brave, stock Firefox), next to OxideFox as shipped (Saver with uBlock
 * Origin) on the same number of sites. Information only: nothing fails on
 * it. A figure the bench itself flagged ("do not compare": too few
 * processes counted) is left out.
 * @param {string} text
 * @returns {{ name: string, sites: number, pssMb: number, oxidefoxMb: number | null }[]}
 */
export function otherBrowsers(text) {
  const lines = String(text).split(/\r?\n/);
  const flagged = new Set();
  for (const line of lines) {
    const m = /memory-bench (\S+): only \d+ processes for \d+ (?:tabs|sites)/.exec(line);
    if (m) flagged.add(m[1]);
  }
  const ours = parseBench(text);
  const rows = [];
  for (const line of lines) {
    const m = /memory-bench (\S+) (\d+) sites \((?:\d+ tabs|stock profile)\) (\{.*\})\s*$/.exec(line);
    if (!m || flagged.has(m[1])) continue;
    try {
      const { pssMb } = JSON.parse(m[3]);
      const sites = Number(m[2]);
      if (!Number.isFinite(pssMb) || rows.some((r) => r.name === m[1] && r.sites === sites)) continue;
      const oxidefoxMb = ours[`saver+ublock ${sites} sites`] ?? null;
      rows.push({ name: m[1], sites, pssMb, oxidefoxMb });
    } catch {
      // A cut line: skipped.
    }
  }
  return rows;
}

/**
 * Each budgeted configuration with its state.
 * @param {Record<string, number>} measured
 * @param {Record<string, number>} [budget]
 * @returns {{ label: string, pssMb: number | null, budgetMb: number, state: "ok" | "over" | "missing" }[]}
 */
export function memoryVerdict(measured, budget = MEMORY_BUDGET) {
  return Object.entries(budget).map(([label, budgetMb]) => {
    const pssMb = Number.isFinite(measured[label]) ? measured[label] : null;
    return { label, pssMb, budgetMb, state: pssMb === null ? "missing" : pssMb > budgetMb ? "over" : "ok" };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file] = process.argv.slice(2);
  const i = process.argv.indexOf("--summary");
  const summary = i > 0 ? process.argv[i + 1] : null;
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    text = "";
  }
  const rows = memoryVerdict(parseBench(text));
  const startup = slowestStartup(text);
  const slow = startup !== null && startup > STARTUP_BUDGET_S;
  const table = ["| Configuration | PSS | Budget | |", "|---|---:|---:|---|", ...rows.map((r) => `| ${r.label} | ${r.pssMb === null ? "—" : `${r.pssMb} MB`} | ${r.budgetMb} MB | ${{ ok: "✓", over: "✗ over budget", missing: "not measured" }[r.state]} |`), `| start-up (HUD ready), slowest launch | ${startup === null ? "—" : `${startup} s`} | ${STARTUP_BUDGET_S} s | ${startup === null ? "not measured" : slow ? "✗ over budget" : "✓"} |`].join("\n");
  process.stdout.write(`${table}\n`);
  if (summary) appendFileSync(summary, `### Memory budget\n\n${table}\n`);
  const others = otherBrowsers(text);
  if (others.length) {
    const versus = [
      "| Browser | Sites | PSS | OxideFox (Saver + uBlock) |",
      "|---|---:|---:|---:|",
      ...others.map((r) => `| ${r.name} | ${r.sites} | ${r.pssMb} MB | ${r.oxidefoxMb === null ? "—" : `${r.oxidefoxMb} MB`} |`),
    ].join("\n");
    process.stdout.write(`${versus}\n`);
    if (summary) appendFileSync(summary, `\n### Other browsers, same sites (information only)\n\n${versus}\n`);
  }
  const over = rows.filter((r) => r.state === "over");
  for (const r of over) process.stdout.write(`::error title=Memory budget::${r.label}: ${r.pssMb} MB, budget ${r.budgetMb} MB\n`);
  if (slow) process.stdout.write(`::error title=Start-up budget::the HUD was ready after ${startup} s, budget ${STARTUP_BUDGET_S} s\n`);
  process.exitCode = over.length || slow ? 1 : 0;
}
