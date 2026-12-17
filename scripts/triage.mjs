#!/usr/bin/env node
/**
 * triage.mjs — labels for a new issue, from its title and text (English and
 * French). Run by `.github/workflows/triage.yml` when an issue is opened:
 * it reads the event file (never a shell-interpolated string: issue text is
 * untrusted), adds the labels that match and, when the issue looks like a
 * bug report without a version, asks for `oxidefox doctor` output in one
 * comment. It never closes, assigns or edits the text of an issue.
 *
 *   node scripts/triage.mjs "$GITHUB_EVENT_PATH"          (needs GH_TOKEN, gh)
 *   node scripts/triage.mjs --dry-run event.json          (prints, changes nothing)
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Area labels and the words (lower case, accents folded) that point to them. */
export const AREAS = Object.freeze({
  "area: search": ["search", "recherche", "bang", "moteur de recherche", "duckduckgo", "results", "resultats"],
  "area: memory": ["memory", "memoire", "ram", "ultra-light", "ultra-leger", "saver", "econome", "pss"],
  "area: security": ["security", "securite", "phishing", "hameconnage", "password", "mot de passe", "certificate", "certificat", "sandbox", "cve", "vulnerab"],
  "area: hud": ["hud", "command bar", "barre de commandes", "alt+k", "sidebar", "barre laterale", "assistant", "macro", "snippet", "extrait"],
  "area: windows": ["windows", "win11", "win10", "mica", "winget", "scoop", "choco", "dpapi"],
  "area: linux": ["linux", "ubuntu", "fedora", "arch", "aur", "flatpak", "debian", "wayland", "x11"],
  "area: sites": ["site", "page blanche", "blank page", "broken", "casse", "login", "connexion", "google", "ublock", "youtube"],
});

/** Types: the first that matches wins (a template's own label comes first). */
export const TYPES = Object.freeze([
  ["bug", ["crash", "plantage", "plante", "bug", "error", "erreur", "broken", "casse", "doesn't work", "does not work", "ne marche pas", "ne fonctionne pas", "freeze", "fige"]],
  ["enhancement", ["feature", "fonctionnalite", "idea", "idee", "suggestion", "proposal", "proposition", "would be nice", "ce serait bien", "please add", "ajouter"]],
  ["question", ["how do i", "how to", "comment faire", "comment ", "question", "?"]],
]);

/** Text folded for matching: lower case, accents removed. */
export function fold(text) {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Whether `word` appears in `text` (folded) as a word (or a phrase). */
function has(text, word) {
  if (word === "?") return text.includes("?");
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}`).test(text);
}

/**
 * The labels for an issue, with why.
 * @param {{ title?: string, body?: string, labels?: string[] }} issue
 * @returns {{ labels: string[], reasons: string[], askVersion: boolean }}
 */
export function triage(issue) {
  const title = fold(issue?.title);
  const text = `${title}\n${fold(issue?.body)}`;
  const existing = (issue?.labels ?? []).map(String);
  const labels = [];
  const reasons = [];
  const hasType = TYPES.some(([type]) => existing.includes(type));
  if (!hasType) {
    for (const [type, words] of TYPES) {
      // The type is read from the title first, then the whole text.
      const word = words.find((w) => has(title, w)) ?? words.find((w) => has(text, w));
      if (word) {
        labels.push(type);
        reasons.push(`${type}: “${word}”`);
        break;
      }
    }
  }
  for (const [area, words] of Object.entries(AREAS)) {
    const word = words.find((w) => has(text, w));
    if (word && !existing.includes(area)) {
      labels.push(area);
      reasons.push(`${area}: “${word}”`);
    }
  }
  const isBug = existing.includes("bug") || labels.includes("bug");
  const askVersion = isBug && !/\b\d+\.\d+\.\d+/.test(text) && !/oxidefox doctor|doctor --|version/.test(text);
  return { labels, reasons, askVersion };
}

/** The one comment asking for the details a bug report needs (English and French). */
export const VERSION_REQUEST =
  "Thanks for the report! Could you add the output of `oxidefox doctor` (it shows the version and the settings that matter, without personal data)?\n\nMerci pour le signalement ! Pouvez-vous ajouter la sortie de `oxidefox doctor` (version et réglages utiles, sans données personnelles) ?";

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const file = args.find((a) => !a.startsWith("--"));
  const event = JSON.parse(readFileSync(file, "utf8"));
  const issue = event.issue ?? {};
  const result = triage({ title: issue.title, body: issue.body, labels: (issue.labels ?? []).map((l) => l?.name ?? l) });
  process.stdout.write(`${JSON.stringify({ number: issue.number, ...result })}\n`);
  if (!dry && Number.isInteger(issue.number)) {
    const repo = event.repository?.full_name;
    const gh = (...a) => execFileSync("gh", [...a, "--repo", repo], { stdio: "inherit" });
    for (const label of result.labels.filter((l) => l.startsWith("area: "))) {
      // Area labels are created the first time they are needed.
      try {
        gh("label", "create", label, "--color", "c5def5", "--description", "Part of OxideFox this issue is about (set by triage)");
      } catch {
        // It exists already.
      }
    }
    if (result.labels.length) gh("issue", "edit", String(issue.number), "--add-label", result.labels.join(","));
    if (result.askVersion) gh("issue", "comment", String(issue.number), "--body", VERSION_REQUEST);
  }
}
