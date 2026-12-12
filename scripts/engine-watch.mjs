#!/usr/bin/env node
/**
 * engine-watch.mjs — is the Gecko in the latest OxideFox release behind
 * Mozilla's latest Firefox release? (zero deps; used by
 * `.github/workflows/engine-watch.yml`)
 *
 *   node scripts/engine-watch.mjs 146.0.1 146.0   → "behind: …"
 *
 * Prints `current`, `behind: <bundled> < <latest>`, or `unknown` when the
 * bundled version could not be read (an older release without ENGINE files).
 */

import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Compare two Firefox versions ("146.0.1", "146.0", "140.5.0esr"); returns
 * a negative number when `a` is older than `b`, 0 when equal.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function compareVersions(a, b) {
  const parts = (v) =>
    String(v ?? "")
      .replace(/esr$/i, "")
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The verdict line for the workflow.
 * @param {string} latest Mozilla's latest Firefox release
 * @param {string} bundled the Gecko of the latest OxideFox release ("" unknown)
 * @returns {string}
 */
export function verdict(latest, bundled) {
  if (!/^\d+\.\d+/.test(String(bundled ?? ""))) return "unknown";
  return compareVersions(bundled, latest) < 0 ? `behind: ${bundled} < ${latest}` : "current";
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${verdict(process.argv[2], process.argv[3])}\n`);
}
