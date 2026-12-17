#!/usr/bin/env node
/**
 * release-notes.mjs — the body of a GitHub release (zero deps).
 *
 *   node scripts/release-notes.mjs v0.9.0-preview.1 [memory-bench.txt [previous-notes.md previous-tag]] > notes.md
 *
 * prints `.github/release-notes.md` (the hand-written summary, French and
 * English, whose first bullets the start page and `oxidefox update --check`
 * show as highlights), then the version's section of `CHANGELOG.md` under
 * "Full changelog", so the release page always lists every change. A
 * version missing from the changelog falls back to its `## Unreleased`
 * section; with neither, only the summary is printed.
 *
 * Then, when given, the memory measured by the CI run of the tagged commit
 * (the `memory-bench:` lines of the Windows memory job, so every release publishes
 * its own numbers), with a before/after table against the previous
 * release (its own notes carry its numbers), and `docs/KNOWN_ISSUES.md`
 * (what users reported and what is still true), so a release never hides
 * a known problem.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBench, slowestStartup } from "./memory-gate.mjs";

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
    "Mesuré par la CI sur ce commit, sites réels (Windows : mémoire privée de tous les processus, la colonne « Mémoire » du Gestionnaire des tâches) — measured by CI on this commit, real sites (Windows: private working set of every process, Task Manager's Memory column):",
    "",
    "```",
    ...lines.map((l) => l.replace(/^browser-e2e: /, "")),
    "```",
  ].join("\n");
}

/**
 * Before/after: the memory and start-up of the previous release (read from
 * its release notes, which carry its CI numbers) against this one's, for
 * every configuration both measured; "" when either has no numbers.
 * @param {string} previousNotes the previous release's body
 * @param {string} previousTag e.g. `"v0.11.0-preview.1"`
 * @param {string} bench this commit's memory-bench log
 * @returns {string}
 */
export function beforeAfterSection(previousNotes, previousTag, bench) {
  const before = parseBench(previousNotes);
  const now = parseBench(bench);
  const labels = Object.keys(now).filter((label) => label in before);
  if (!labels.length) return "";
  const change = (a, b) => {
    const pct = Math.round(((b - a) / a) * 100);
    return pct === 0 ? "=" : `${pct > 0 ? "+" : "−"}${Math.abs(pct)} %`;
  };
  const rows = labels.map((label) => `| ${label} | ${before[label]} MB | ${now[label]} MB | ${change(before[label], now[label])} |`);
  const startBefore = slowestStartup(previousNotes);
  const startNow = slowestStartup(bench);
  if (startBefore !== null && startNow !== null) rows.push(`| start-up (HUD ready, slowest) | ${startBefore} s | ${startNow} s | ${change(startBefore, startNow)} |`);
  const tag = String(previousTag ?? "").trim() || "previous";
  return [
    "## Avant / après — Before / after",
    "",
    `${tag} → this release, CI (Windows: private working set of the whole browser; Linux: PSS), real sites that change from day to day: a few per cent is noise. Lower is better.`,
    "",
    `| Configuration | ${tag} | now | change |`,
    "|---|---:|---:|---:|",
    ...rows,
  ].join("\n");
}

/**
 * The SHA-256 of each download, copied from `SHA256SUMS.txt` into the notes
 * so they can be checked without opening another file: the archives, the
 * installer, the HUD and the SBOM only (not the per-file lists nor the
 * engine reports).
 * @param {string} [sums] contents of `SHA256SUMS.txt` (`<hash>  <name>` lines)
 * @returns {string} a section, or "" when there is nothing to show
 */
export function checksumsSection(sums) {
  const rows = String(sums ?? "")
    .split("\n")
    .map((line) => /^([0-9a-f]{64}) [ *]?(\S+)$/.exec(line.trim()))
    .filter((m) => m && /\.(?:exe|zip|tar\.gz|xpi|cdx\.json)$/.test(m[2]) && !/-from-/.test(m[2]))
    .map((m) => `${m[1]}  ${m[2]}`);
  if (!rows.length) return "";
  return [
    "## Empreintes SHA-256 / Checksums",
    "",
    "Comparez avec `Get-FileHash <fichier>` (Windows) ou `sha256sum <fichier>`. / Compare with `Get-FileHash <file>` (Windows) or `sha256sum <file>`.",
    "",
    "```",
    ...rows,
    "```",
  ].join("\n");
}

/**
 * The full release body: the summary, then the changelog section, then the
 * measurements, the checksums and the known issues when given.
 * @param {string} summary contents of `.github/release-notes.md`
 * @param {string} changelog contents of `CHANGELOG.md`
 * @param {string} version
 * @param {{ bench?: string, knownIssues?: string, previousNotes?: string, previousTag?: string, sums?: string }} [extras]
 * @returns {string}
 */
export function releaseBody(summary, changelog, version, extras = {}) {
  const section = changelogSection(changelog, version) ?? changelogSection(changelog, "Unreleased");
  const head = String(summary ?? "").trimEnd();
  const parts = [head];
  if (section) parts.push(`## Full changelog\n\n${section}`);
  const bench = measurementsSection(extras.bench);
  if (bench) parts.push(bench);
  const compared = beforeAfterSection(extras.previousNotes, extras.previousTag, extras.bench);
  if (compared) parts.push(compared);
  const sums = checksumsSection(extras.sums);
  if (sums) parts.push(sums);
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
      previousNotes: optional(process.argv[4]),
      previousTag: process.argv[5] ?? "",
      sums: optional(process.argv[6]),
      knownIssues: optional(join(root, "docs/KNOWN_ISSUES.md")),
    }),
  );
}
