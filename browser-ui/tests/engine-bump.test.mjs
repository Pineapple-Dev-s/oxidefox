import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FLOOR_FILE, floorVerdict, isRelease, readFloor, withEngineLine } from "../../scripts/engine-bump.mjs";

const root = new URL("../../", import.meta.url);

test("the floor is read and compared with Mozilla's latest release", () => {
  assert.equal(readFloor("162.0\n"), "162.0");
  assert.equal(readFloor("163.0.1\nnote"), "163.0.1");
  for (const bad of ["", "latest", "1.0", "162", null]) assert.equal(readFloor(bad), null, String(bad));
  assert.equal(floorVerdict("162.0", "163.0"), "behind: 162.0 < 163.0");
  assert.equal(floorVerdict("162.0", "162.0.1"), "behind: 162.0 < 162.0.1");
  assert.equal(floorVerdict("162.0.1", "162.0.1"), "current");
  assert.equal(floorVerdict("163.0", "162.0"), "current", "never lowered");
  assert.equal(floorVerdict(null, "163.0"), "unknown");
  assert.equal(floorVerdict("162.0", "163.0; rm -rf /"), "unknown", "only a version number goes into the branch name");
  assert.equal(isRelease("146.0.1"), true);
  assert.equal(isRelease("146.0b3"), false);
  // The repository's own floor is a valid version.
  assert.ok(readFloor(readFileSync(new URL(FLOOR_FILE, root), "utf8")));
});

test("the CHANGELOG gets one engine line at the top of Unreleased", () => {
  const log = "# Changelog\n\nIntro.\n\n## Unreleased\n\n- **Search:** better.\n\n## 0.11.0-preview.1\n\n- old\n";
  const once = withEngineLine(log, "163.0");
  assert.equal(once, "# Changelog\n\nIntro.\n\n## Unreleased\n\n- **Engine:** Gecko 163.0 (Firefox 163.0, Mozilla's latest release, with its security fixes; raised by the engine watch).\n- **Search:** better.\n\n## 0.11.0-preview.1\n\n- old\n");
  const twice = withEngineLine(once, "163.0.1");
  assert.equal((twice.match(/\*\*Engine:\*\*/g) ?? []).length, 1, "replaced, not added");
  assert.match(twice, /Gecko 163\.0\.1/);
  assert.match(twice, /## 0\.11\.0-preview\.1\n\n- old\n$/, "older sections untouched");
  assert.equal(withEngineLine("no section", "163.0"), "no section");
  assert.match(withEngineLine("## Unreleased\n- a\n", "163.0"), /^## Unreleased\n\n- \*\*Engine:\*\* Gecko 163\.0 .*\n- a\n$/);
});

test("--check prints the verdict and changes nothing; the workflow opens a PR and starts CI", () => {
  const script = fileURLToPath(new URL("../../scripts/engine-bump.mjs", import.meta.url));
  const before = readFileSync(new URL(FLOOR_FILE, root), "utf8");
  assert.match(execFileSync(process.execPath, [script, "--check", "999.0"], { encoding: "utf8" }), /^behind: .* < 999\.0\n$/);
  assert.equal(execFileSync(process.execPath, [script, "1.0"], { encoding: "utf8" }), "unknown\n");
  assert.equal(readFileSync(new URL(FLOOR_FILE, root), "utf8"), before);
  const watch = readFileSync(new URL(".github/workflows/engine-watch.yml", root), "utf8");
  assert.match(watch, /node scripts\/engine-bump\.mjs --check "\$latest"/);
  assert.match(watch, /gh pr create/);
  assert.match(watch, /gh workflow run ci\.yml/);
  assert.match(watch, /pull-requests: write/);
  const ci = readFileSync(new URL(".github/workflows/ci.yml", root), "utf8");
  assert.match(ci, /^\s+workflow_dispatch:/m, "CI can be started on the PR");
  const packager = readFileSync(new URL("scripts/package-browser.py", root), "utf8");
  assert.match(packager, /engine-floor\.txt/);
  assert.match(packager, /raise SystemExit\(f"error: \{message\}"\)/);
});

test("K01: the next tag only bumps the last number", async () => {
  const { nextTag } = await import("../../scripts/engine-bump.mjs");
  assert.equal(nextTag("v0.13.0-preview.1"), "v0.13.0-preview.2");
  assert.equal(nextTag("v0.13.0-preview.9"), "v0.13.0-preview.10");
  assert.equal(nextTag("v0.13.0"), "v0.13.1");
  assert.equal(nextTag("v1.2.19"), "v1.2.20");
  assert.equal(nextTag(" v1.0.0-rc.2 "), "v1.0.0-rc.3");
  for (const bad of ["", "0.13.0", "v0.13", "v0.13.0-preview", "v0.13.0-preview.", "v0.13.0.1", "latest", null, undefined]) assert.equal(nextTag(bad), null, String(bad));
});

test("K01: an engine-only release needs the floor raised and nothing else changed", async () => {
  const { engineRelease, ENGINE_ONLY_FILES, FLOOR_FILE } = await import("../../scripts/engine-bump.mjs");
  assert.deepEqual(ENGINE_ONLY_FILES, ["packaging/engine-floor.txt", "CHANGELOG.md"]);
  assert.equal(engineRelease("v0.13.0-preview.1", [FLOOR_FILE, "CHANGELOG.md", ""]), "release v0.13.0-preview.2");
  assert.equal(engineRelease("v0.13.0", [" packaging/engine-floor.txt "]), "release v0.13.1");
  assert.equal(engineRelease("v0.13.0", ["CHANGELOG.md"]), "no release: packaging/engine-floor.txt did not change since v0.13.0");
  assert.equal(engineRelease("v0.13.0", []), "no release: packaging/engine-floor.txt did not change since v0.13.0");
  assert.equal(engineRelease("v0.13.0", [FLOOR_FILE, "src/a.rs"]), "no release: more than the engine changed since v0.13.0 (src/a.rs): cut it by hand");
  assert.equal(engineRelease("v0.13.0", [FLOOR_FILE, "a", "b", "c", "d", "e", "f"]), "no release: more than the engine changed since v0.13.0 (a, b, c, d, e, …): cut it by hand");
  assert.equal(engineRelease("v0.13.0", [FLOOR_FILE, "a", "b", "c", "d", "e"]), "no release: more than the engine changed since v0.13.0 (a, b, c, d, e): cut it by hand");
  assert.equal(engineRelease("nightly", [FLOOR_FILE]), 'no release: the last tag "nightly" is not vX.Y.Z or vX.Y.Z-name.N');
  const out = execFileSync(process.execPath, [fileURLToPath(new URL("../../scripts/engine-bump.mjs", import.meta.url)), "--release", "v0.13.0-preview.1"], { input: "packaging/engine-floor.txt\nCHANGELOG.md\n", encoding: "utf8" });
  assert.equal(out, "release v0.13.0-preview.2\n");
});
