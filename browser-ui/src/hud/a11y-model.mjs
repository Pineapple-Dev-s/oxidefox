// @ts-check
/**
 * a11y-model.mjs — an accessibility audit of a page, shared by CI (every
 * OxideFox page in the real engine, scripts/browser-e2e.mjs) and the
 * command bar's *Accessibility Check* on any web page.
 */

import { probeCode, a11yAudit } from "./page-probes.mjs";

/**
 * Page script body (run inside a function): an accessibility audit of the page
 * (the rules axe calls name, label, image-alt, aria-roles, tabindex,
 * duplicate-id and html-lang). Returns the problems found, at most 30.
 */
export const A11Y_AUDIT = `return ${probeCode(a11yAudit)};`;

/** The audit as a page script for `tabs.executeScript`. */
export const A11Y_PROBE = probeCode(a11yAudit);

/** What each rule means, in both languages. */
const RULES = Object.freeze({
  en: { name: "controls without a name", "image-alt": "images without alt text", "html-lang": "no page language", "document-title": "no page title", "not-focusable": "controls out of keyboard reach", "positive-tabindex": "positive tabindex (jumbled tab order)", "aria-role": "unknown ARIA roles", "duplicate-id": "duplicate ids" },
  fr: { name: "commandes sans nom", "image-alt": "images sans texte alternatif", "html-lang": "langue de la page absente", "document-title": "titre de page absent", "not-focusable": "commandes hors de portée du clavier", "positive-tabindex": "tabindex positif (ordre de tabulation brouillé)", "aria-role": "rôles ARIA inconnus", "duplicate-id": "id en double" },
});

/**
 * The audit's findings, counted by rule, as one line.
 * @param {string[] | null} problems as returned by {@link A11Y_AUDIT}
 * @param {string} [lang]
 * @returns {{ counts: Record<string, number>, total: number, line: string }}
 */
export function a11ySummary(problems, lang = "en") {
  const fr = String(lang).startsWith("fr");
  const words = fr ? RULES.fr : RULES.en;
  /** @type {Record<string, number>} */
  const counts = {};
  for (const p of problems ?? []) {
    const rule = String(p).split(/[\s(]/)[0];
    counts[rule] = (counts[rule] ?? 0) + 1;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const capped = (problems?.length ?? 0) >= 30 ? "+" : "";
  const parts = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([rule, n]) => `${n} ${words[rule] ?? rule}`);
  const line = total === 0 ? (fr ? "Aucun problème trouvé par les règles de base (nom, alt, langue, titre, clavier, rôles, id)." : "No problem found by the basic rules (name, alt, language, title, keyboard, roles, ids).") : `${total}${capped} ${fr ? "problèmes" : "problems"}: ${parts.join(", ")}.`;
  return { counts, total, line };
}
