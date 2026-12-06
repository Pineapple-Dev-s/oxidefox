// Package-manager manifests (packaging/): Scoop, winget and Chocolatey must
// point at the same release archive with the same SHA-256.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("Scoop, winget and Chocolatey agree on the version and the archive's SHA-256", () => {
  const scoop = JSON.parse(read("packaging/scoop/oxidefox.json"));
  const version = scoop.version;
  const x64 = scoop.architecture["64bit"];
  const hash = x64.hash.toLowerCase();
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(x64.url, `https://github.com/Pineapple-Dev-s/oxidefox/releases/download/v${version}/OxideFox-v${version}-windows-x64.zip`);
  assert.equal(x64.extract_dir, `OxideFox-v${version}-windows-x64`);
  assert.ok(scoop.autoupdate.architecture["64bit"].url.includes("$version"));

  for (const file of ["PineappleDevs.OxideFox.yaml", "PineappleDevs.OxideFox.installer.yaml", "PineappleDevs.OxideFox.locale.en-US.yaml"]) {
    assert.match(read(`packaging/winget/${file}`), new RegExp(`^PackageVersion: ${version.replace(/\./g, "\\.")}$`, "m"), file);
  }
  const installer = read("packaging/winget/PineappleDevs.OxideFox.installer.yaml");
  assert.match(installer, new RegExp(`InstallerSha256: ${hash.toUpperCase()}`));
  assert.ok(installer.includes(x64.url));

  assert.match(read("packaging/choco/oxidefox.nuspec"), new RegExp(`<version>${version.replace(/\./g, "\\.")}</version>`));
  const choco = read("packaging/choco/tools/chocolateyinstall.ps1");
  assert.ok(choco.includes(`'${version}'`) && choco.includes(hash));

  // Never a version newer than the source tree.
  const cargo = read("Cargo.toml").match(/^version = "(\d+)\.(\d+)\.(\d+)"/m).slice(1).map(Number);
  const pkg = version.match(/^(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
  assert.ok(pkg[0] * 1e6 + pkg[1] * 1e3 + pkg[2] <= cargo[0] * 1e6 + cargo[1] * 1e3 + cargo[2], `${version} is newer than Cargo.toml`);
});

test("release notes add the version's CHANGELOG section, and releases wait for a green CI", async () => {
  const { changelogSection, releaseBody } = await import("../../scripts/release-notes.mjs");
  const log = "# Changelog\n\n## Unreleased\n\n- next\n\n## 0.8.0-preview.1\n\n- strict\n- tor\n\n## 0.7.0-preview.1\n\n- old\n";
  assert.equal(changelogSection(log, "v0.8.0-preview.1"), "- strict\n- tor");
  assert.equal(changelogSection(log, "0.7.0-preview.1"), "- old");
  assert.equal(changelogSection(log, "0.8.0"), null, "no prefix match");
  assert.equal(releaseBody("Summary\n- one\n", log, "v0.8.0-preview.1"), "Summary\n- one\n\n## Full changelog\n\n- strict\n- tor\n");
  assert.match(releaseBody("S", log, "v9.9.9"), /## Full changelog\n\n- next\n$/, "an untagged version falls back to Unreleased");
  assert.equal(releaseBody("S", "# Changelog\n", "v1"), "S\n");
  // The summary stays first, so its bullets remain the update highlights.
  const real = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  assert.ok(changelogSection(real, "v0.8.0-preview.1"));
  const workflow = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /needs: ci-green/);
  assert.match(workflow, /node scripts\/release-notes\.mjs "\$GITHUB_REF_NAME"/);
});
