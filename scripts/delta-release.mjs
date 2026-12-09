#!/usr/bin/env node
/**
 * delta-release.mjs — smaller updates (zero deps).
 *
 *   node scripts/delta-release.mjs manifest <release-folder>            > files.txt
 *   node scripts/delta-release.mjs delta <old-folder> <new-folder> <out-folder>
 *
 * `manifest` prints the SHA-256 and path of every file of an extracted
 * release (`sha256sum` format, `/` separators, sorted): the updater checks
 * the folder it rebuilds against it, file by file.
 *
 * `delta` copies into `<out-folder>` only the files of the new release that
 * are new or differ from the old one. Published as
 * `OxideFox-<tag>-<target>-from-<previous tag>.tar.gz`, it lets a copy of the
 * previous release update by downloading a few megabytes instead of the
 * whole archive when the engine did not change: the updater takes every
 * other file from the installed folder, checks the result against the new
 * release's manifest, and falls back to the full archive on any difference.
 * Files that the new release no longer has are simply not rebuilt.
 */

import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every regular file under `root`, as `/`-separated relative paths (links
 * and other special files are left out: a release has none).
 * @param {string} root
 * @returns {string[]} sorted
 */
export function listFiles(root) {
  const out = [];
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) out.push(rel);
    }
  };
  walk(root, "");
  return out.sort();
}

/**
 * The SHA-256 of every file of a release folder.
 * @param {string} root
 * @returns {Map<string, string>} path → hex digest
 */
export function hashTree(root) {
  const map = new Map();
  for (const rel of listFiles(root)) map.set(rel, createHash("sha256").update(readFileSync(join(root, ...rel.split("/")))).digest("hex"));
  return map;
}

/**
 * The manifest text of a hashed tree (`sha256sum` format).
 * @param {Map<string, string>} tree
 */
export function manifestText(tree) {
  return [...tree].map(([rel, sha]) => `${sha}  ${rel}\n`).join("");
}

/**
 * What a delta from `before` to `after` must carry: the new or changed
 * files; and what the new release dropped (only reported).
 * @param {Map<string, string>} before
 * @param {Map<string, string>} after
 * @returns {{ changed: string[], removed: string[] }}
 */
export function diffTrees(before, after) {
  const changed = [...after.keys()].filter((rel) => before.get(rel) !== after.get(rel));
  const removed = [...before.keys()].filter((rel) => !after.has(rel));
  return { changed, removed };
}

/**
 * Copy the changed files of `newRoot` into `outDir`.
 * @param {string} oldRoot
 * @param {string} newRoot
 * @param {string} outDir
 * @returns {{ changed: string[], removed: string[], bytes: number, total: number }}
 */
export function buildDelta(oldRoot, newRoot, outDir) {
  const after = hashTree(newRoot);
  const { changed, removed } = diffTrees(hashTree(oldRoot), after);
  let bytes = 0;
  let total = 0;
  for (const rel of after.keys()) total += lstatSync(join(newRoot, ...rel.split("/"))).size;
  for (const rel of changed) {
    const from = join(newRoot, ...rel.split("/"));
    const to = join(outDir, ...rel.split("/"));
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    bytes += lstatSync(from).size;
  }
  mkdirSync(outDir, { recursive: true });
  return { changed, removed, bytes, total };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "manifest" && args.length === 1) {
    process.stdout.write(manifestText(hashTree(args[0])));
  } else if (command === "delta" && args.length === 3) {
    const { changed, removed, bytes, total } = buildDelta(args[0], args[1], args[2]);
    const mb = (n) => (n / 1_048_576).toFixed(1);
    console.log(`delta: ${changed.length} new or changed files (${mb(bytes)} MB of ${mb(total)} MB), ${removed.length} dropped`);
  } else {
    console.error("usage: delta-release.mjs manifest <folder> | delta <old-folder> <new-folder> <out-folder>");
    process.exit(2);
  }
}
