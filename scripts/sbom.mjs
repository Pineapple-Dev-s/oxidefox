#!/usr/bin/env node
/**
 * sbom.mjs — the software bill of materials of an OxideFox build, in
 * CycloneDX 1.5 JSON: the Rust crates from Cargo.lock (OxideFox has no
 * third-party crate today; any that appears is listed with its registry
 * checksum), the HUD extension, and — for a standalone package — the Gecko
 * engine and uBlock Origin read from its `oxidefox-engine.json` marker.
 *
 * The output is reproducible: no clock (the timestamp comes from
 * SOURCE_DATE_EPOCH when set, else it is left out) and a serial number
 * derived from the content, so two runs on the same tree give the same file.
 *
 *   node scripts/sbom.mjs [--engine dist/…/gecko/oxidefox-engine.json] [--out file.cdx.json]
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The `[[package]]` entries of a Cargo.lock.
 * @param {string} text
 * @returns {{ name: string, version: string, source?: string, checksum?: string }[]}
 */
export function parseCargoLock(text) {
  const out = [];
  for (const block of String(text).split(/^\[\[package\]\]\s*$/m).slice(1)) {
    const field = (k) => block.match(new RegExp(`^${k} = "([^"]*)"`, "m"))?.[1];
    const name = field("name");
    const version = field("version");
    if (!name || !version) continue;
    const entry = { name, version };
    const source = field("source");
    const checksum = field("checksum");
    if (source) entry.source = source;
    if (checksum) entry.checksum = checksum;
    out.push(entry);
  }
  return out;
}

/**
 * A CycloneDX 1.5 document.
 * @param {{ version: string, license?: string, crates: ReturnType<typeof parseCargoLock>, hud?: string, engine?: { gecko?: string, ublock?: string | null, source?: string } | null, epoch?: number | null }} input
 * @returns {object}
 */
export function buildSbom({ version, license = "MPL-2.0", crates, hud, engine = null, epoch = null }) {
  const components = crates.map((c) => {
    const local = !c.source;
    const comp = {
      type: local ? "application" : "library",
      "bom-ref": `pkg:cargo/${c.name}@${c.version}`,
      name: c.name,
      version: c.version,
      purl: `pkg:cargo/${c.name}@${c.version}`,
      ...(local ? { licenses: [{ license: { id: license } }] } : {}),
    };
    if (c.checksum) comp.hashes = [{ alg: "SHA-256", content: c.checksum }];
    if (c.source) comp.externalReferences = [{ type: "distribution", url: c.source.replace(/^registry\+/, "") }];
    return comp;
  });
  if (hud) components.push({ type: "application", "bom-ref": "oxidefox-hud", name: "oxidefox-hud", version: hud, description: "OxideFox HUD browser extension", licenses: [{ license: { id: license } }] });
  if (engine?.gecko) {
    components.push({
      type: "application",
      "bom-ref": "gecko",
      name: "firefox-unbranded",
      version: engine.gecko,
      supplier: { name: "Mozilla" },
      licenses: [{ license: { id: "MPL-2.0" } }],
      purl: `pkg:generic/mozilla/firefox@${engine.gecko}`,
      ...(engine.source ? { externalReferences: [{ type: "distribution", url: engine.source }] } : {}),
    });
  }
  if (engine?.ublock) {
    components.push({ type: "application", "bom-ref": "ublock-origin", name: "uBlock Origin", version: engine.ublock, supplier: { name: "Raymond Hill" }, licenses: [{ license: { id: "GPL-3.0-only" } }], purl: `pkg:github/gorhill/uBlock@${engine.ublock}` });
  }
  const body = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      ...(Number.isFinite(epoch) && epoch !== null ? { timestamp: new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, "Z") } : {}),
      tools: { components: [{ type: "application", name: "oxidefox scripts/sbom.mjs" }] },
      component: { type: "application", "bom-ref": "oxidefox", name: "oxidefox", version, licenses: [{ license: { id: license } }] },
    },
    components,
  };
  // A serial number derived from the content (UUID v5-like shape).
  const h = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
  return { bomFormat: body.bomFormat, specVersion: body.specVersion, serialNumber: `urn:uuid:${uuid}`, version: 1, metadata: body.metadata, components };
}

/**
 * The SBOM of the working tree.
 * @param {{ engine?: string | null, epoch?: number | null }} [opts]
 * @returns {object}
 */
export function sbomOfTree({ engine = null, epoch = null } = {}) {
  const crates = parseCargoLock(readFileSync(join(ROOT, "Cargo.lock"), "utf8"));
  const toml = readFileSync(join(ROOT, "Cargo.toml"), "utf8");
  const version = toml.match(/^version = "([^"]+)"/m)?.[1] ?? "0.0.0";
  const license = toml.match(/^license = "([^"]+)"/m)?.[1] ?? "MPL-2.0";
  const hud = JSON.parse(readFileSync(join(ROOT, "browser-ui", "manifest.json"), "utf8")).version;
  const marker = engine ? JSON.parse(readFileSync(engine, "utf8")) : null;
  return buildSbom({ version, license, crates, hud, engine: marker, epoch });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  const epoch = process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) : null;
  const text = `${JSON.stringify(sbomOfTree({ engine: opt("--engine"), epoch }), null, 2)}\n`;
  const out = opt("--out");
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
}
