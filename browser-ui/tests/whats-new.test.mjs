import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RELEASE_NOTES, WHATS_NEW_STRINGS, featureVersion, notesSince } from "../src/hud/whats-new-model.mjs";

test("what's new: notes in both languages, newest first, current release covered", () => {
  assert.deepEqual(Object.keys(WHATS_NEW_STRINGS.fr).sort(), Object.keys(WHATS_NEW_STRINGS.en).sort());
  for (const note of RELEASE_NOTES) {
    assert.ok(note.fr.length > 0 && note.fr.length === note.en.length, note.version);
  }
  const versions = RELEASE_NOTES.map((n) => featureVersion(n.version));
  for (let i = 1; i < versions.length; i += 1) assert.ok(versions[i - 1][0] * 1000 + versions[i - 1][1] > versions[i][0] * 1000 + versions[i][1]);
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const [major, minor] = featureVersion(manifest.version);
  assert.equal(RELEASE_NOTES[0].version, `${major}.${minor}`, "the newest notes describe the manifest's feature release");
});

test("what's new: feature updates only", () => {
  assert.deepEqual(featureVersion("v0.4.0-preview.1"), [0, 4]);
  assert.equal(featureVersion("banana"), null);
  assert.equal(notesSince("0.3.0", "0.4.0").length, 1);
  assert.equal(notesSince("0.4.0", "0.4.3").length, 0);
  assert.equal(notesSince("0.5.0", "0.4.0").length, 0);
  assert.equal(notesSince(undefined, "0.4.0").length, 0);
});
