#!/usr/bin/env node
/**
 * memory-lab.mjs — the summary of one Memory lab job: OxideFox's runs and
 * Brave's runs on the same runner, their medians and the ratio between
 * them (what .github/workflows/memory-lab.yml compares from lever to lever).
 *
 *   node scripts/memory-lab.mjs lab.log [--name "lever name"]
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The median of a list of numbers, or null when it is empty.
 * @param {number[]} values
 * @returns {number | null}
 */
export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * The six-site figures of a lab log: OxideFox's (start-up idle, loaded) and
 * Brave's, in MB of PSS (runs labelled "warm-up" left out).
 * @param {string} text
 * blockerStopped counts the measured runs whose uBlock background page was
 * not running (their figure is not comparable: nothing was blocked).
 * diagnosis is the last measured run's explanation, when one was printed;
 * settledOxidefox and settledBrave are the --settle figures; braveTabs the
 * tabs Brave had open in each measured run (more than the sites plus one:
 * a previous session came back).
 * @returns {{ oxidefox: number[], idle: number[], brave: number[], processes: number[], blockerStopped: number, diagnosis: string, settledOxidefox: number[], settledBrave: number[], braveTabs: number[] }}
 */
export function parseLab(text) {
  const out = { oxidefox: [], idle: [], brave: [], processes: [], blockerStopped: 0, diagnosis: "", settledOxidefox: [], settledBrave: [], braveTabs: [] };
  for (const line of text.split(/\r?\n/)) {
    if (/uBlock background diagnosis/.test(line)) {
      if (!/\[[^\]]*warm-up/.test(line)) out.diagnosis = line.replace(/^.*?uBlock background diagnosis /, "");
      continue;
    }
    const blocker = /memory-bench .*? uBlock background (\S+)/.exec(line);
    if (blocker) {
      if (blocker[1] !== "running" && !/\[[^\]]*warm-up/.test(line)) out.blockerStopped += 1;
      continue;
    }
    // A run labelled "warm-up" only prepares a profile: not counted.
    if (/memory-bench [^[]*\[[^\]]*warm-up[^\]]*\]/.test(line)) continue;
    const settled = /memory-bench (.+?)(?: \[[^\]]*\])? \d+ sites, settled \d+ s later (\{.*\})\s*$/.exec(line);
    if (settled) {
      const usage = JSON.parse(settled[2]);
      if (usage?.pssMb) (settled[1] === "Brave" ? out.settledBrave : out.settledOxidefox).push(usage.pssMb);
      continue;
    }
    const loaded = /memory-bench (.+?)(?: \[[^\]]*\])? \d+ sites (?:\((\d+) tabs\) )?(\{.*\})\s*$/.exec(line);
    if (loaded) {
      const usage = JSON.parse(loaded[3]);
      if (!usage?.pssMb) continue;
      if (loaded[1] === "Brave") {
        out.brave.push(usage.pssMb);
        if (loaded[2]) out.braveTabs.push(Number(loaded[2]));
      }
      else {
        out.oxidefox.push(usage.pssMb);
        out.processes.push(usage.processes);
      }
      continue;
    }
    const idle = /memory-bench .+? start-up: .* idle (\{.*\})\s*$/.exec(line);
    if (idle) {
      const usage = JSON.parse(idle[1]);
      if (usage?.pssMb) out.idle.push(usage.pssMb);
    }
  }
  return out;
}

/**
 * The summary lines of a lab log.
 * @param {string} text
 * @param {string} name
 * @returns {string[]}
 */
export function summarize(text, name) {
  const lab = parseLab(text);
  const ox = median(lab.oxidefox);
  const brave = median(lab.brave);
  const ratio = ox && brave ? (ox / brave).toFixed(2) : "n/a";
  return [
    `${name}: OxideFox ${ox ?? "n/a"} MB (runs ${lab.oxidefox.join(", ") || "none"}; ${median(lab.processes) ?? "?"} processes; idle ${median(lab.idle) ?? "n/a"} MB)`,
    `Brave ${brave ?? "n/a"} MB (runs ${lab.brave.join(", ") || "none"}${lab.braveTabs.length ? `; tabs ${lab.braveTabs.join(", ")}` : ""}); OxideFox/Brave ${ratio}`,
    ...(lab.settledOxidefox.length || lab.settledBrave.length ? [`settled: OxideFox ${median(lab.settledOxidefox) ?? "n/a"} MB, Brave ${median(lab.settledBrave) ?? "n/a"} MB; OxideFox/Brave ${median(lab.settledOxidefox) && median(lab.settledBrave) ? (median(lab.settledOxidefox) / median(lab.settledBrave)).toFixed(2) : "n/a"}`] : []),
    ...(lab.blockerStopped ? [`WARNING: uBlock's background page was not running in ${lab.blockerStopped} measured run(s): not comparable`] : []),
    ...(lab.diagnosis ? [`diagnosis: ${lab.diagnosis.slice(0, 900)}`] : []),
  ];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const nameAt = args.indexOf("--name");
  const name = nameAt >= 0 ? args[nameAt + 1] : "lever";
  const file = args.find((a, i) => !a.startsWith("--") && i !== nameAt + 1);
  if (!file) {
    console.error("usage: node scripts/memory-lab.mjs lab.log [--name NAME]");
    process.exit(2);
  }
  console.log(summarize(readFileSync(file, "utf8"), name).join("\n"));
}
