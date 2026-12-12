#!/usr/bin/env node
/**
 * parity.mjs — check that the Rust daemon and the UI module of a slot return
 * identical JSON for the same parameters.
 *
 * Usage:
 *   node scripts/parity.mjs                 # every case in PARITY_CASES
 *   node scripts/parity.mjs m02 '{"..."}'   # one ad-hoc case
 *
 * Requires a built CLI (`cargo build -p oxidefox-cli --offline`); the binary
 * path can be overridden with OXIDEFOX_BIN. Objects are compared with sorted
 * keys, since the Rust JSON model serializes keys in sorted order.
 */

import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { getCapability } from "../browser-ui/src/core/slot-registry.mjs";
import { PARITY_CASES } from "../browser-ui/tests/parity-cases.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = process.env.OXIDEFOX_BIN ?? join(ROOT, "target/debug/oxidefox");

/** Canonical JSON: sorted keys, numbers as JSON prints them. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function rust(slot, params) {
  const out = execFileSync(BIN, ["exec", slot, JSON.stringify(params)], { encoding: "utf8" });
  return JSON.parse(out);
}

function js(slot, params) {
  return getCapability(slot).executeSample(structuredClone(params));
}

const cases = process.argv[2]
  ? [{ slot: process.argv[2], name: "ad-hoc", params: JSON.parse(process.argv[3] ?? "{}") }]
  : PARITY_CASES;

let failed = 0;
for (const { slot, name, params } of cases) {
  const a = canonical(rust(slot, params));
  const b = canonical(js(slot, params));
  if (a === b) {
    console.log(`  ✓ ${slot} ${name}`);
  } else {
    failed += 1;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i += 1;
    console.log(`  ✗ ${slot} ${name} — first difference at char ${i}`);
    console.log(`      rust: …${a.slice(Math.max(0, i - 80), i + 120)}`);
    console.log(`      js  : …${b.slice(Math.max(0, i - 80), i + 120)}`);
  }
}
console.log(failed ? `\nPARITY: FAIL (${failed}/${cases.length})` : `\nPARITY: PASS (${cases.length} cases)`);
process.exit(failed ? 1 : 0);
