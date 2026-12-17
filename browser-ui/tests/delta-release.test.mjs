// Smaller updates: the delta and manifest built for each release
// (scripts/delta-release.mjs), read by the updater (update.rs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, statSync, chmodSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { listFiles, hashTree, manifestText, diffTrees, buildDelta } from "../../scripts/delta-release.mjs";

const script = fileURLToPath(new URL("../../scripts/delta-release.mjs", import.meta.url));
const sha = (text) => createHash("sha256").update(text).digest("hex");

function release(files) {
  const root = mkdtempSync(join(tmpdir(), "oxidefox-delta-"));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, ...rel.split("/").slice(0, -1)), { recursive: true });
    writeFileSync(join(root, ...rel.split("/")), body);
  }
  return root;
}

test("only new and changed files go into the delta", () => {
  const old = release({ "gecko/libxul.so": "engine", "OxideFox": "v1", "browser-ui/a.js": "a", "gone.txt": "x" });
  const next = release({ "gecko/libxul.so": "engine", "OxideFox": "v2", "browser-ui/a.js": "a", "browser-ui/b.js": "b" });
  const out = join(mkdtempSync(join(tmpdir(), "oxidefox-delta-out-")), "d");
  try {
    if (process.platform !== "win32") chmodSync(join(next, "OxideFox"), 0o755);
    const { changed, removed, bytes, total } = buildDelta(old, next, out);
    assert.deepEqual(changed, ["OxideFox", "browser-ui/b.js"]);
    assert.deepEqual(removed, ["gone.txt"]);
    assert.equal(bytes, 3);
    assert.equal(total, 10);
    assert.deepEqual(listFiles(out), ["OxideFox", "browser-ui/b.js"]);
    assert.equal(readFileSync(join(out, "OxideFox"), "utf8"), "v2");
    // The launcher stays executable once rebuilt.
    if (process.platform !== "win32") assert.equal(statSync(join(out, "OxideFox")).mode & 0o111, 0o111);
    assert.equal(existsSync(join(out, "gecko")), false);
  } finally {
    for (const dir of [old, next, out]) rmSync(dir, { recursive: true, force: true });
  }
});

test("an unchanged release gives an empty delta folder (still created)", () => {
  const a = release({ "gecko/x": "1" });
  const b = release({ "gecko/x": "1" });
  const out = join(mkdtempSync(join(tmpdir(), "oxidefox-delta-out-")), "d");
  try {
    assert.deepEqual(buildDelta(a, b, out).changed, []);
    assert.ok(existsSync(out));
  } finally {
    for (const dir of [a, b, out]) rmSync(dir, { recursive: true, force: true });
  }
});

test("the manifest is what update.rs parse_manifest accepts", () => {
  const root = release({ "gecko/libxul.so": "engine", "OxideFox": "x", "browser-ui/sidebar/s.css": "" });
  try {
    const text = manifestText(hashTree(root));
    const lines = text.split("\n").filter(Boolean);
    assert.deepEqual(lines, [
      `${sha("x")}  OxideFox`,
      `${sha("")}  browser-ui/sidebar/s.css`,
      `${sha("engine")}  gecko/libxul.so`,
    ]);
    // update.rs: 64 hex digits, two spaces, a relative `/` path with no
    // `.`/`..`/empty part, no `\` or `:`.
    for (const line of lines) {
      const [hash, path] = [line.slice(0, 64), line.slice(66)];
      assert.match(hash, /^[0-9a-f]{64}$/);
      assert.equal(line.slice(64, 66), "  ");
      assert.ok(!path.startsWith("/") && !/[\\:]/.test(path) && path.split("/").every((p) => p && p !== "." && p !== ".."), path);
    }
    // The command line prints the same.
    const cli = spawnSync(process.execPath, [script, "manifest", root], { encoding: "utf8" });
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(cli.stdout, text);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("diffTrees compares by content", () => {
  const before = new Map([["a", "1"], ["b", "2"], ["c", "3"]]);
  const after = new Map([["a", "1"], ["b", "9"], ["d", "4"]]);
  assert.deepEqual(diffTrees(before, after), { changed: ["b", "d"], removed: ["c"] });
});

test("the command line refuses wrong arguments", () => {
  const run = spawnSync(process.execPath, [script, "delta", "only-one"], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage/);
});

test("the release publishes the delta and manifest, and the updater checks both", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /delta-release\.mjs manifest/);
  assert.match(workflow, /delta-release\.mjs delta/);
  assert.match(workflow, /-from-\$prev\.tar\.gz/);
  assert.match(workflow, /dist\/\*-files\.txt/);
  const rust = readFileSync(new URL("../../crates/oxidefox-cli/src/update.rs", import.meta.url), "utf8");
  assert.match(rust, /-from-\{from\}\.tar\.gz/);
  assert.match(rust, /-files\.txt/);
  assert.match(rust, /downloading the whole release/);
});
