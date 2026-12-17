// @ts-check
/**
 * a11y-model.mjs — an accessibility audit of a page, shared by CI (every
 * OxideFox page in the real engine, scripts/browser-e2e.mjs) and the
 * command bar's *Accessibility Check* on any web page.
 */

/**
 * Page script body (run inside a function): an accessibility audit of the page
 * (the rules axe calls name, label, image-alt, aria-roles, tabindex,
 * duplicate-id and html-lang). Returns the problems found, at most 30.
 */
export const A11Y_AUDIT = `
  const problems = [];
  const say = (rule, el) => {
    if (problems.length < 30) problems.push(rule + " " + (el.id ? "#" + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/)[0] : "")));
  };
  const visible = (el) => {
    if (el.closest("[hidden], [aria-hidden=true], template, dialog:not([open])")) return false;
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden";
  };
  const textOf = (el) => (el.textContent || "").replace(/\\s+/g, " ").trim();
  const nameOf = (el) => {
    const label = el.getAttribute("aria-label");
    if (label && label.trim()) return label.trim();
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const text = by.split(/\\s+/).map((id) => textOf(document.getElementById(id) || document.createElement("i"))).join(" ").trim();
      if (text) return text;
    }
    if (el.id) {
      const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (lab && textOf(lab)) return textOf(lab);
    }
    const wrap = el.closest("label");
    if (wrap && textOf(wrap)) return textOf(wrap);
    if (["BUTTON", "A", "SUMMARY", "OPTION"].includes(el.tagName) || el.getAttribute("role")) {
      const text = textOf(el) || [...el.querySelectorAll("img[alt]")].map((i) => i.alt).join(" ").trim();
      if (text) return text;
    }
    if (el.tagName === "INPUT" && ["submit", "button", "reset"].includes(el.type) && el.value) return el.value;
    return (el.getAttribute("title") || el.getAttribute("placeholder") || "").trim();
  };
  if (!document.documentElement.lang) problems.push("html-lang");
  if (!document.title.trim()) problems.push("document-title");
  const interactive = document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=option], [role=menuitem], [contenteditable=true]");
  for (const el of interactive) {
    if (!visible(el)) continue;
    if (!nameOf(el)) say("name", el);
    if (el.tabIndex < 0 && !el.disabled && !el.closest("[role=listbox], [role=tablist], [role=menu]")) say("not-focusable", el);
  }
  for (const el of document.querySelectorAll("[tabindex]")) if (Number(el.getAttribute("tabindex")) > 0) say("positive-tabindex", el);
  for (const img of document.querySelectorAll("img")) if (!img.hasAttribute("alt") && visible(img)) say("image-alt", img);
  const ROLES = new Set("alert alertdialog application article banner button cell checkbox columnheader combobox complementary contentinfo definition dialog directory document feed figure form grid gridcell group heading img link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status switch tab table tablist tabpanel term textbox timer toolbar tooltip tree treegrid treeitem".split(" "));
  for (const el of document.querySelectorAll("[role]")) for (const role of el.getAttribute("role").trim().split(/\\s+/)) if (!ROLES.has(role)) say("aria-role(" + role + ")", el);
  const seen = new Set();
  for (const el of document.querySelectorAll("[id]")) {
    if (seen.has(el.id)) say("duplicate-id", el);
    seen.add(el.id);
  }
  return problems;
`;

/** The audit as a page script for `tabs.executeScript`. */
export const A11Y_PROBE = `(() => {${A11Y_AUDIT}})()`;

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
