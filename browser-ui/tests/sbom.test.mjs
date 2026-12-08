import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseCargoLock, buildSbom, sbomOfTree } from "../../scripts/sbom.mjs";

const LOCK = `version = 3

[[package]]
name = "oxidefox-cli"
version = "0.11.0"
dependencies = [
 "serde",
]

[[package]]
name = "serde"
version = "1.0.200"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "${"ab".repeat(32)}"
`;

test("Cargo.lock entries, with registry checksums", () => {
  assert.deepEqual(parseCargoLock(LOCK), [
    { name: "oxidefox-cli", version: "0.11.0" },
    { name: "serde", version: "1.0.200", source: "registry+https://github.com/rust-lang/crates.io-index", checksum: "ab".repeat(32) },
  ]);
});

test("a CycloneDX 1.5 document: crates, HUD, engine and blocker, reproducible", () => {
  const input = { version: "0.12.0", crates: parseCargoLock(LOCK), hud: "0.12.0", engine: { gecko: "162.0", ublock: "1.77.4", source: "https://archive.mozilla.org/x" }, epoch: 1764633600 };
  const bom = buildSbom(input);
  assert.equal(bom.bomFormat, "CycloneDX");
  assert.equal(bom.specVersion, "1.5");
  assert.match(bom.serialNumber, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(bom.metadata.timestamp, "2025-12-02T00:00:00Z");
  assert.deepEqual(bom.components.map((c) => c.purl ?? c.name), ["pkg:cargo/oxidefox-cli@0.11.0", "pkg:cargo/serde@1.0.200", "oxidefox-hud", "pkg:generic/mozilla/firefox@162.0", "pkg:github/gorhill/uBlock@1.77.4"]);
  assert.deepEqual(bom.components[1].hashes, [{ alg: "SHA-256", content: "ab".repeat(32) }]);
  assert.equal(bom.components[3].licenses[0].license.id, "MPL-2.0");
  assert.deepEqual(buildSbom(input), bom, "same input, same file");
  assert.notEqual(buildSbom({ ...input, hud: "0.12.1" }).serialNumber, bom.serialNumber);
  assert.equal(buildSbom({ ...input, epoch: null }).metadata.timestamp, undefined, "no clock");
});

test("the tree's SBOM lists every workspace crate and the tree's license", () => {
  const bom = sbomOfTree();
  const lock = parseCargoLock(readFileSync(new URL("../../Cargo.lock", import.meta.url), "utf8"));
  assert.equal(bom.components.filter((c) => c.purl?.startsWith("pkg:cargo/")).length, lock.length);
  assert.equal(bom.metadata.component.licenses[0].license.id, "MPL-2.0");
});
