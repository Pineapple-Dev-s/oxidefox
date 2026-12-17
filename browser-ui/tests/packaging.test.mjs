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
  const { changelogSection, releaseBody, checksumsSection } = await import("../../scripts/release-notes.mjs");
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  const sums = `${a}  OxideFox-v1-windows-x64.zip\n${a}  OxideFox-v1-windows-x64-setup.exe\n${b}  OxideFox-v1-linux-x64-files.txt\n${b} *OxideFox-v1-linux-x64-from-v0.tar.gz\n${b}  oxidefox-v1.cdx.json\n`;
  const section = checksumsSection(sums);
  assert.match(section, new RegExp(`${a}  OxideFox-v1-windows-x64.zip`), "the archive's hash is in the notes");
  assert.match(section, /oxidefox-v1\.cdx\.json/, "so is the SBOM's");
  assert.match(section, /-setup\.exe/, "and the installer's");
  assert.doesNotMatch(section, /files\.txt|-from-/, "not the file lists nor the delta archives");
  assert.equal(checksumsSection("garbage\n"), "", "nothing to show without a hash");
  assert.match(releaseBody("S", "", "v1", { sums }), /## Empreintes SHA-256 \/ Checksums/);
  const log = "# Changelog\n\n## Unreleased\n\n- next\n\n## 0.8.0-preview.1\n\n- strict\n- tor\n\n## 0.7.0-preview.1\n\n- old\n";
  assert.equal(changelogSection(log, "v0.8.0-preview.1"), "- strict\n- tor");
  assert.equal(changelogSection(log, "0.7.0-preview.1"), "- old");
  assert.equal(changelogSection(log, "0.8.0"), null, "no prefix match");
  assert.equal(releaseBody("Summary\n- one\n", log, "v0.8.0-preview.1"), "Summary\n- one\n\n## Full changelog\n\n- strict\n- tor\n");
  assert.match(releaseBody("S", log, "v9.9.9"), /## Full changelog\n\n- next\n$/, "an untagged version falls back to Unreleased");
  assert.equal(releaseBody("S", "# Changelog\n", "v1"), "S\n");
  // Each release publishes the memory its own CI measured, and the known issues.
  const { measurementsSection } = await import("../../scripts/release-notes.mjs");
  assert.equal(measurementsSection("nothing here"), "");
  const body = releaseBody("S", log, "v0.8.0-preview.1", {
    bench: "noise\nbrowser-e2e: memory-bench standard pss 842 MB\n",
    knownIssues: "# Known issues\n\n- the 1 GB goal is not met\n",
  });
  assert.match(body, /## Mémoire mesurée[\s\S]*```\nmemory-bench standard pss 842 MB\n```/);
  assert.match(body, /## Problèmes connus \/ Known issues\n\n- the 1 GB goal is not met\n$/);
  assert.ok(body.indexOf("Full changelog") < body.indexOf("Mémoire mesurée"));
  assert.ok(readFileSync(new URL("../../docs/KNOWN_ISSUES.md", import.meta.url), "utf8").startsWith("# "));
  // The summary stays first, so its bullets remain the update highlights.
  const real = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
  assert.ok(changelogSection(real, "v0.8.0-preview.1"));
  const workflow = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /needs: ci-green/);
  assert.match(workflow, /node scripts\/release-notes\.mjs "\$GITHUB_REF_NAME"/);
  assert.match(workflow, /gh run download/, "the release fetches its CI memory measurements");
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  assert.match(ci, /name: memory-bench/, "CI keeps them for the release");
});

test("the JS lint flags undocumented exports, eval, HTML injection and console.log", async () => {
  const { lintText } = await import("../../scripts/lint-js.mjs");
  const rules = (text, ui = true) => lintText(text, { ui }).map((f) => f.rule);
  assert.deepEqual(rules("/** Doc. */\nexport const A = 1;\n"), []);
  assert.deepEqual(rules("export function f() {}\n"), ["jsdoc"]);
  assert.deepEqual(rules("/**\n * Doc.\n */\n\nexport async function g() {}\n"), []);
  assert.deepEqual(rules("var x = 1; \n"), ["var", "whitespace"]);
  assert.deepEqual(rules("el.innerHTML = s;\nel.insertAdjacentHTML('x', s);\n"), ["html", "html"]);
  assert.deepEqual(rules("el.innerHTML = s;\nconsole.log(1);\n", false), [], "outside the UI");
  assert.deepEqual(rules("if (a.innerHTML === b) {}\nconsole.warn(1);\n"), []);
  assert.deepEqual(rules("eval(code);\nnew Function('x');\ndevtools.inspectedWindow.eval(s);\n"), ["eval", "eval"]);
  assert.deepEqual(rules(" * eval( and innerHTML = are named in comments\n"), []);
  assert.deepEqual(rules("debugger;\n"), ["debugger"]);
});

test("the engine watch flags a release whose Gecko is behind Mozilla's", async () => {
  const { compareVersions, verdict } = await import("../../scripts/engine-watch.mjs");
  assert.ok(compareVersions("146.0", "146.0.1") < 0);
  assert.equal(compareVersions("146.0.0", "146.0"), 0);
  assert.ok(compareVersions("147.0", "146.0.9") > 0);
  assert.equal(verdict("146.0.1", "146.0"), "behind: 146.0 < 146.0.1");
  assert.equal(verdict("146.0.1", "146.0.1"), "current");
  assert.equal(verdict("146.0.1", ""), "unknown");
  const release = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(release, /dist\/ENGINE-\*\.txt/, "releases publish their engine version");
  const watch = readFileSync(new URL("../../.github/workflows/engine-watch.yml", import.meta.url), "utf8");
  assert.match(watch, /schedule:/);
  assert.match(watch, /node scripts\/engine-watch\.mjs/);
  // How long the users wait, against the 48-hour target.
  const { delay, TARGET_HOURS } = await import("../../scripts/engine-watch.mjs");
  assert.equal(TARGET_HOURS, 48);
  const history = { "146.0.1": "2026-12-01" };
  assert.deepEqual(delay("146.0.1", history, Date.parse("2026-12-02T12:00:00Z")), { hours: 36, late: false, line: "Firefox 146.0.1 out since 2026-12-01 (36 h; target 48 h)" });
  assert.equal(delay("146.0.1", history, Date.parse("2026-12-04T00:00:00Z")).late, true);
  assert.equal(delay("146.0.1", history, Date.parse("2026-12-03T00:00:00Z")).late, false);
  assert.equal(delay("146.0.2", history, 0).hours, null);
  assert.match(watch, /--delay/);
});

// Linux packaging is paused (docs/PLATFORMS.md): its files stay at 0.13.
test("AUR and Flatpak use the same Linux archive, version and file checksums as each other", { skip: "Linux paused, see docs/PLATFORMS.md" }, async () => {
  const { createHash } = await import("node:crypto");
  const sha = (path) => createHash("sha256").update(readFileSync(new URL(`../../${path}`, import.meta.url))).digest("hex");
  const version = JSON.parse(read("packaging/scoop/oxidefox.json")).version;
  const pkgbuild = read("packaging/aur/PKGBUILD");
  assert.match(pkgbuild, new RegExp(`^_tag=v${version.replace(/\./g, "\\.")}$`, "m"));
  assert.match(pkgbuild, new RegExp(`^pkgver=${version.replace(/-/g, "").replace(/\./g, "\\.")}$`, "m"), "pkgver: the version without hyphens");
  const sums = [...pkgbuild.matchAll(/'([0-9a-f]{64})'/g)].map((m) => m[1]);
  assert.equal(sums.length, 3, "a real SHA-256 for each source, no SKIP");
  assert.equal(sums[1], sha("packaging/linux/oxidefox.desktop"), "PKGBUILD: oxidefox.desktop checksum");
  assert.equal(sums[2], sha("engine/branding/oxidefox.svg"), "PKGBUILD: oxidefox.svg checksum");
  const flatpak = read("packaging/flatpak/io.github.Pineapple_Dev_s.OxideFox.yml");
  const url = `https://github.com/Pineapple-Dev-s/oxidefox/releases/download/v${version}/OxideFox-v${version}-linux-x64.tar.gz`;
  assert.ok(flatpak.includes(`url: ${url}`), "Flatpak: the release archive");
  assert.ok(flatpak.includes(`sha256: ${sums[0]}`), "Flatpak and AUR: the same archive checksum");
  // The ids line up: desktop file, icon, AppStream id and launchable.
  const id = "io.github.Pineapple_Dev_s.OxideFox";
  assert.match(flatpak, new RegExp(`^id: ${id}$`, "m"));
  assert.match(read("packaging/linux/oxidefox.desktop"), new RegExp(`^Icon=${id}$`, "m"));
  const meta = read(`packaging/linux/${id}.metainfo.xml`);
  assert.ok(meta.includes(`<id>${id}</id>`) && meta.includes(`<launchable type="desktop-id">${id}.desktop</launchable>`));
  assert.ok(meta.includes(`<release version="${version}"`), "AppStream: the packaged version is listed");
  // The in-browser updater stands down for these installs (update.rs).
  const update = readFileSync(new URL("../../crates/oxidefox-cli/src/update.rs", import.meta.url), "utf8");
  for (const marker of ['"/opt/oxidefox/"', '"/app/"', '"/scoop/apps/"', '"/chocolatey/lib/"', '"/winget/packages/"']) assert.ok(update.includes(marker), marker);
});

test("release notes compare with the previous release: before/after for what both measured", async () => {
  const { beforeAfterSection, releaseBody } = await import("../../scripts/release-notes.mjs");
  const previous = "## Measured memory\n\n```\nmemory-bench saver+ublock start-up: HUD connected after 2.5 s, idle {}\nmemory-bench saver+ublock 6 sites {\"processes\":12,\"pssMb\":1300,\"rssMb\":2400}\nmemory-bench standard 6 sites {\"processes\":17,\"pssMb\":1730,\"rssMb\":3369}\nmemory-bench saver 6 sites {\"processes\":14,\"pssMb\":1400,\"rssMb\":2885}\n```";
  const bench = "browser-e2e: memory-bench saver+ublock start-up: HUD connected after 2.0 s, idle {}\nbrowser-e2e: memory-bench saver+ublock 6 sites {\"processes\":12,\"pssMb\":1170,\"rssMb\":2400}\nbrowser-e2e: memory-bench saver 6 sites {\"processes\":14,\"pssMb\":1400,\"rssMb\":2885}\nbrowser-e2e: memory-bench extreme+ublock 6 sites {\"processes\":9,\"pssMb\":1100,\"rssMb\":2000}\nbrowser-e2e: memory-bench standard 6 sites {\"processes\":17,\"pssMb\":1903,\"rssMb\":3369}";
  const table = beforeAfterSection(previous, "v0.11.0-preview.1", bench);
  assert.match(table, /^## Avant \/ après — Before \/ after/);
  assert.match(table, /\| Configuration \| v0\.11\.0-preview\.1 \| now \| change \|/);
  assert.match(table, /\| saver\+ublock 6 sites \| 1300 MB \| 1170 MB \| −10 % \|/);
  assert.match(table, /\| saver 6 sites \| 1400 MB \| 1400 MB \| = \|/);
  assert.match(table, /\| standard 6 sites \| 1730 MB \| 1903 MB \| \+10 % \|/, "a regression is shown as it is");
  assert.match(table, /\| start-up \(HUD ready, slowest\) \| 2\.5 s \| 2 s \| −20 % \|/);
  assert.doesNotMatch(table, /extreme/, "only what both releases measured");
  assert.equal(beforeAfterSection("", "v0.11.0-preview.1", bench), "", "no previous numbers: no table");
  assert.equal(beforeAfterSection(previous, "v0.11.0-preview.1", ""), "");
  assert.match(beforeAfterSection(previous, "", bench), /\| Configuration \| previous \|/);
  assert.doesNotMatch(beforeAfterSection(previous.replace(/start-up.*\n/, ""), "v0.11", bench), /start-up/, "start-up only when both have it");
  const body = releaseBody("# Summary", "## Unreleased\n\n- x\n", "v0.12.0-preview.1", { bench, previousNotes: previous, previousTag: "v0.11.0-preview.1" });
  assert.ok(body.indexOf("## Mémoire mesurée") < body.indexOf("## Avant / après"), "after this release's own numbers");
  assert.doesNotMatch(releaseBody("# Summary", "", "v1", { bench }), /Avant \/ après/);
});

test("PowerShell scripts never spell one variable two ways (names ignore case)", async () => {
  const { execFileSync } = await import("node:child_process");
  const scripts = execFileSync("git", ["ls-files", "*.ps1"], { cwd: new URL("../../", import.meta.url), encoding: "utf8" }).split("\n").filter(Boolean);
  assert.ok(scripts.includes("packaging/windows/build-installer.ps1"));
  for (const path of scripts) {
    const text = read(path).replace(/^\s*#.*$/gm, "");
    const spellings = new Map();
    for (const [, name] of text.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (/^(env|true|false|null|_|args|input|matches|lastexitcode|psscriptroot|erroractionpreference)$/i.test(name)) continue;
      const key = name.toLowerCase();
      const seen = spellings.get(key) ?? new Set();
      seen.add(name);
      spellings.set(key, seen);
    }
    for (const seen of spellings.values()) assert.equal(seen.size, 1, `${path}: ${[...seen].join(" / ")} are one variable in PowerShell`);
  }
});

test("the installer is named after the tag, like the zip", () => {
  const ps = read("packaging/windows/build-installer.ps1");
  assert.match(ps, /"\/DTag=\$Version"/);
  assert.match(ps, /OxideFox-\$Version-windows-x64-setup\.exe/);
  assert.doesNotMatch(ps.replace(/^\s*#.*$/gm, ""), /\$version\b/);
});

test("D04: the engine ships without Gecko's default-browser fox, which OxideFox never shows", () => {
  const packager = read("scripts/package-browser.py");
  const start = packager.indexOf("UNUSED_ENGINE_FILES = (");
  const list = packager.slice(start, packager.indexOf(")", start));
  assert.match(list, /"browser\/components\/shell\/assets\/kit\.gif"/);
  // Safe only while OxideFox opens the Windows settings itself, not
  // through Gecko's shell service (which draws the fox).
  assert.match(read("crates/oxidefox-cli/src/default_browser.rs"), /ms-settings:defaultapps/);
});

test("PR02: the version policy matches the tags the release tools make", async () => {
  const contributing = read("CONTRIBUTING.md");
  const fr = read("docs/CONTRIBUER.fr.md");
  assert.match(contributing, /\*\*Versions \(PR02\)\.\*\* Tags are SemVer, `vMAJOR\.MINOR\.PATCH-preview\.N`/);
  assert.match(contributing, /\*\*Calendar\.\*\* Mozilla ships a Firefox release every four weeks/);
  assert.match(fr, /## Versions et calendrier/);
  // The example of an engine-only release is the one engine-bump.mjs makes.
  const bump = read("scripts/engine-bump.mjs");
  assert.match(bump, /`v0\.13\.0-preview\.1`\s*\n?\s*\*?\s*→ `v0\.13\.0-preview\.2`/);
  assert.match(contributing, /`v0\.14\.0-preview\.1` → `v0\.14\.0-preview\.2`/);
  // The current version is written the way the policy says.
  const version = read("Cargo.toml").match(/^version = "([^"]+)"/m)?.[1] ?? "";
  assert.match(version, /^\d+\.\d+\.\d+(-preview\.\d+)?$/, version);
});
