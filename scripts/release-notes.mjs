#!/usr/bin/env node
/**
 * release-notes.mjs — the body of a GitHub release (zero deps).
 *
 *   node scripts/release-notes.mjs v0.9.0-preview.1 [memory-bench.txt] > notes.md
 *
 * prints `.github/release-notes.md` (the hand-written summary, French and
 * English, whose first bullets the start page and `oxidefox update --check`
 * show as highlights), then the version's section of `CHANGELOG.md` under
 * "Full changelog", so the release page always lists every change. A
 * version missing from the changelog falls back to its `## Unreleased`
 * section; with neither, only the summary is printed.
 *
 * Then, when given, the memory measured by the CI run of the tagged commit
 * (the `memory-bench:` lines of the Linux job, so every release publishes
 * its own numbers), and `docs/KNOWN_ISSUES.md` (what users reported and
 * what is still true), so a release never hides a known problem.
 */

import { existsSync, readFileSync } from "node:fs";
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
 * The release section of the CI memory measurements, or "" without any
 * `memory-bench:` line.
 * @param {string} bench the CI's memory-bench log
 * @returns {string}
 */
export function measurementsSection(bench) {
  const lines = String(bench ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("browser-e2e: memory-bench") || l.startsWith("memory-bench"));
  if (!lines.length) return "";
  return [
    "## Mémoire mesurée / Measured memory",
    "",
    "Mesuré par la CI sur ce commit (Linux, PSS, sites réels) — measured by CI on this commit:",
    "",
    "```",
    ...lines.map((l) => l.replace(/^browser-e2e: /, "")),
    "```",
  ].join("\n");
}

/**
 * The full release body: the summary, then the changelog section, then the
 * measurements and the known issues when given.
 * @param {string} summary contents of `.github/release-notes.md`
 * @param {string} changelog contents of `CHANGELOG.md`
 * @param {string} version
 * @param {{ bench?: string, knownIssues?: string }} [extras]
 * @returns {string}
 */
export function releaseBody(summary, changelog, version, extras = {}) {
  const section = changelogSection(changelog, version) ?? changelogSection(changelog, "Unreleased");
  const head = String(summary ?? "").trimEnd();
  const parts = [head];
  if (section) parts.push(`## Full changelog\n\n${section}`);
  const bench = measurementsSection(extras.bench);
  if (bench) parts.push(bench);
  const issues = String(extras.knownIssues ?? "").replace(/^# .*\n+/, "").trim();
  if (issues) parts.push(`## Problèmes connus / Known issues\n\n${issues}`);
  return `${parts.join("\n\n")}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2];
  if (!version) {
    console.error("usage: node scripts/release-notes.mjs <version>");
    process.exit(2);
  }
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const read = (path) => readFileSync(join(root, path), "utf8");
  const optional = (path) => (path && existsSync(path) ? readFileSync(path, "utf8") : "");
  process.stdout.write(
    releaseBody(read(".github/release-notes.md"), read("CHANGELOG.md"), version, {
      bench: optional(process.argv[3]),
      knownIssues: optional(join(root, "docs/KNOWN_ISSUES.md")),
    }),
  );
}
