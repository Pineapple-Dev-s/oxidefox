#!/usr/bin/env node
/**
 * engine-bump.mjs — the engine floor (`packaging/engine-floor.txt`, the
 * oldest Gecko a release may ship; `package-browser.py` refuses an older
 * download) and the change that raises it when Mozilla ships a newer
 * Firefox. `.github/workflows/engine-watch.yml` runs it and opens a pull
 * request with the result, so CI tests the new engine in the real browser
 * before a release carries it (zero deps).
 *
 *   node scripts/engine-bump.mjs --check 163.0.1   → "behind: 162.0 < 163.0.1" or "current"
 *   node scripts/engine-bump.mjs 163.0.1           → writes the floor and a CHANGELOG line
 *   node scripts/engine-bump.mjs --release v0.13.0 < changed-files
 *                                                  → "release v0.13.1" or "no release: …"
 *     (`.github/workflows/engine-release.yml`: an engine-only release once
 *     nothing but the floor and its CHANGELOG line changed since the last one)
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./engine-watch.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The floor file, from the repository root. */
export const FLOOR_FILE = "packaging/engine-floor.txt";

/**
 * Whether `version` is a Firefox release number (`163.0`, `163.0.1`).
 * @param {unknown} version
 * @returns {boolean}
 */
export function isRelease(version) {
  return /^\d{2,4}\.\d{1,3}(\.\d{1,3})?$/.test(String(version ?? ""));
}

/**
 * The floor read from the file's text (first line), or null.
 * @param {string} text
 * @returns {string | null}
 */
export function readFloor(text) {
  const first = String(text ?? "").split("\n")[0].trim();
  return isRelease(first) ? first : null;
}

/**
 * `behind: <floor> < <latest>` when Mozilla's latest release is newer than
 * the floor, else `current` (`unknown` for unreadable input).
 * @param {string | null} floor
 * @param {string} latest
 * @returns {string}
 */
export function floorVerdict(floor, latest) {
  if (!floor || !isRelease(latest)) return "unknown";
  return compareVersions(floor, latest) < 0 ? `behind: ${floor} < ${latest}` : "current";
}

/**
 * The CHANGELOG with an engine line at the top of `## Unreleased` (an
 * earlier engine line there is replaced: one release, one engine).
 * @param {string} changelog
 * @param {string} version
 * @returns {string}
 */
export function withEngineLine(changelog, version) {
  const line = `- **Engine:** Gecko ${version} (Firefox ${version}, Mozilla's latest release, with its security fixes; raised by the engine watch).`;
  const text = String(changelog ?? "");
  const head = text.indexOf("## Unreleased");
  if (head < 0) return text;
  const start = text.indexOf("\n", head) + 1;
  const next = text.indexOf("\n## ", start);
  const end = next < 0 ? text.length : next + 1;
  const section = text
    .slice(start, end)
    .split("\n")
    .filter((l) => !l.startsWith("- **Engine:** Gecko "))
    .join("\n")
    .replace(/^\n+/, "");
  return `${text.slice(0, start)}\n${line}\n${section}${text.slice(end)}`;
}

/** The only files an engine-only release may differ by from the last release. */
export const ENGINE_ONLY_FILES = [FLOOR_FILE, "CHANGELOG.md"];

/**
 * The tag after `tag`: the last number goes up by one (`v0.13.0-preview.1`
 * → `v0.13.0-preview.2`, `v0.13.0` → `v0.13.1`); null for anything else.
 * @param {string} tag
 * @returns {string | null}
 */
export function nextTag(tag) {
  const m = /^(v\d+\.\d+\.)(\d+)(-[a-z]+\.)?(\d+)?$/.exec(String(tag ?? "").trim());
  if (!m || Boolean(m[3]) !== Boolean(m[4])) return null;
  return m[3] ? `${m[1]}${m[2]}${m[3]}${Number(m[4]) + 1}` : `${m[1]}${Number(m[2]) + 1}`;
}

/**
 * Whether main can ship as an engine-only release: since the last release
 * tag, the floor was raised and nothing changed but the floor and the
 * CHANGELOG (the engine watch's pull request, merged after CI went green).
 * @param {string} lastTag the latest release's tag
 * @param {string[]} changed files changed since that tag
 * @returns {string} "release <tag>" or "no release: <why>"
 */
export function engineRelease(lastTag, changed) {
  const files = changed.map((f) => f.trim()).filter(Boolean);
  const next = nextTag(lastTag);
  if (!next) return `no release: the last tag ${JSON.stringify(lastTag)} is not vX.Y.Z or vX.Y.Z-name.N`;
  if (!files.includes(FLOOR_FILE)) return `no release: ${FLOOR_FILE} did not change since ${lastTag}`;
  const other = files.filter((f) => !ENGINE_ONLY_FILES.includes(f));
  if (other.length) return `no release: more than the engine changed since ${lastTag} (${other.slice(0, 5).join(", ")}${other.length > 5 ? ", …" : ""}): cut it by hand`;
  return `release ${next}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "--release") {
    process.stdout.write(`${engineRelease(args[1] ?? "", readFileSync(0, "utf8").split("\n"))}\n`);
    process.exit(0);
  }
  const latest = args.find((a) => !a.startsWith("--")) ?? "";
  const floor = readFloor(readFileSync(join(ROOT, FLOOR_FILE), "utf8"));
  const verdict = floorVerdict(floor, latest);
  if (args.includes("--check") || !verdict.startsWith("behind")) {
    process.stdout.write(`${verdict}\n`);
  } else {
    writeFileSync(join(ROOT, FLOOR_FILE), `${latest}\n`);
    const changelog = join(ROOT, "CHANGELOG.md");
    writeFileSync(changelog, withEngineLine(readFileSync(changelog, "utf8"), latest));
    process.stdout.write(`raised: ${floor} → ${latest}\n`);
  }
}
