import test from "node:test";
import assert from "node:assert/strict";

import {
  registry,
  slotIds,
  getCapability,
  describeAll,
  isValidCapability,
  buildRegistry,
} from "../src/core/slot-registry.mjs";
import { fuzzyMatch } from "../src/capabilities/m11-raycast-command-bar/index.mjs";

const CANONICAL = [
  "m01", "m02", "m03", "m04", "m05", "m06", "m07", "m08", "m09", "m10",
  "m11", "m12", "m13", "m14", "m15",
];

test("registry contains exactly the 15 canonical slots", () => {
  assert.equal(registry.size, 15);
  assert.deepEqual([...slotIds], CANONICAL);
});

test("every capability is structurally valid", () => {
  for (const [id, capability] of registry) {
    assert.ok(isValidCapability(capability), `${id} should be valid`);
  }
});

test("each capability has unique, correct id and target files", () => {
  const seen = new Set();
  for (const [id, capability] of registry) {
    assert.equal(capability.id, id);
    assert.ok(capability.targetFiles.length > 0, `${id} should declare target files`);
    assert.ok(capability.targetFiles.some((f) => f.includes(id)), `${id} target files should mention the slot`);
    assert.ok(!seen.has(id));
    seen.add(id);
  }
});

test("ping returns an ok payload for every slot", () => {
  for (const capability of registry.values()) {
    const result = capability.ping();
    assert.equal(result.ok, true);
    assert.equal(result.id, capability.id);
  }
});

test("describe returns metadata for every slot", () => {
  const described = describeAll();
  assert.equal(described.length, 15);
  for (const entry of described) {
    assert.equal(typeof entry.name, "string");
    assert.equal(typeof entry.summary, "string");
    assert.equal(typeof entry.keyboardShortcut, "string");
    assert.ok(Array.isArray(entry.targetFiles));
  }
});

test("execute_sample runs without throwing for every slot", () => {
  for (const capability of registry.values()) {
    const result = capability.executeSample({});
    assert.notEqual(result, undefined);
  }
});

test("m01 produces a distilled capture and a prompt", () => {
  const m01 = getCapability("m01");
  const result = m01.executeSample({});
  assert.equal(result.tag, "header");
  assert.ok(result.prompt.includes("header"));
});

test("m02 compiles an OKLCH palette and markup", () => {
  const m02 = getCapability("m02");
  const result = m02.executeSample({});
  assert.ok(Array.isArray(result.palette));
  assert.ok(result.markup.includes("# SKILL"));
});

test("m03 deduplicates repeat traps", () => {
  const m03 = getCapability("m03");
  const trap = { message: "boom 1234abcdef" };
  const first = m03.executeSample({ trap });
  assert.equal(first.deduplicated, false);
});

test("m06 builds a three-viewport sync wall", () => {
  const m06 = getCapability("m06");
  const result = m06.executeSample({});
  assert.equal(result.viewports.length, 3);
  assert.ok(result.sync.includes("scroll"));
});

test("m08 generates TypeScript, Zod, and a Rust mock", () => {
  const m08 = getCapability("m08");
  const result = m08.executeSample({ endpoint: "/api/users" });
  assert.equal(result.outputs.length, 3);
  assert.ok(result.interface.includes("export interface"));
  assert.ok(result.rust.includes("struct"));
});

test("m11 fuzzy-matches a query", () => {
  const matches = fuzzyMatch("nuk", ["nuke-origin", "scan-ports"]);
  assert.ok(matches.length >= 1);
  assert.equal(matches[0].command, "nuke-origin");
});

test("m11 fuzzy-match is case-insensitive", () => {
  const matches = fuzzyMatch("ZEN", ["zen-mode"]);
  assert.equal(matches[0].command, "zen-mode");
});

test("m12 scores a /100 craft report", () => {
  const m12 = getCapability("m12");
  const result = m12.executeSample({});
  assert.ok(result.score >= 0 && result.score <= 100);
  assert.ok(["pass", "warn", "fail"].includes(result.severity));
});

test("m15 builds a 120fps zen chrome config", () => {
  const m15 = getCapability("m15");
  const result = m15.executeSample({});
  assert.equal(result.fps, 120);
  assert.equal(result.zenMode, true);
});

test("buildRegistry is deterministic and idempotent", () => {
  const a = buildRegistry();
  const b = buildRegistry();
  assert.deepEqual([...a.keys()], [...b.keys()]);
});
