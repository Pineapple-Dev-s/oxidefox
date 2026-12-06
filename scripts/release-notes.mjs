#!/usr/bin/env node
/**
 * release-notes.mjs — the body of a GitHub release (zero deps).
 *
 *   node scripts/release-notes.mjs v0.9.0-preview.1 > notes.md
 *
 * prints `.github/release-notes.md` (the hand-written summary, French and
 * English, whose first bullets the start page and `oxidefox update --check`
 * show as highlights), then the version's section of `CHANGELOG.md` under
 * "Full changelog", so the release page always lists every change. A
 * version missing from the changelog falls back to its `## Unreleased`
 * section; with neither, only the summary is printed.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The body of `## <version>` in a changelog (without the heading), trimmed,
 * or null. The leading `v` of a tag is ignored.
 * @param {string} changelog
 * @param {string} version e.g. `"v0.9.0-preview.1"` or `"0.9.0-preview.1"`
 * @returns {string | null}
 */
export function changelogSection(changelog, version) {
  const wanted = String(version ?? "").trim().replace(/^v/, "");
  if (!wanted) return null;
  const lines = String(changelog ?? "").split(/\r?\n/);
  const start = lines.findIndex((l) => /^## /.test(l) && l.slice(3).trim().replace(/^\[?v?/, "").split(/[\]\s]/)[0] === wanted);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  const body = (end < 0 ? rest : rest.slice(0, end)).join("\n").trim();
  return body || null;
}

/**
 * The full release body: the summary, then the changelog section.
 * @param {string} summary contents of `.github/release-notes.md`
 * @param {string} changelog contents of `CHANGELOG.md`
 * @param {string} version
 * @returns {string}
 */
export function releaseBody(summary, changelog, version) {
  const section = changelogSection(changelog, version) ?? changelogSection(changelog, "Unreleased");
  const head = String(summary ?? "").trimEnd();
  return section ? `${head}\n\n## Full changelog\n\n${section}\n` : `${head}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  if (!version) {
    console.error("usage: node scripts/release-notes.mjs <version>");
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const read = (path) => readFileSync(join(root, path), "utf8");
  process.stdout.write(releaseBody(read(".github/release-notes.md"), read("CHANGELOG.md"), version));
}
