/**
 * hud-i18n.mjs
 *
 * French for the in-page HUD: toasts, panel titles and buttons, the command
 * bar. The capability slots keep their English strings (their contracts and
 * tests use them); the overlay passes every visible string through
 * {@link translate} at display time. Unknown strings stay in English.
 */

/** Exact English → French strings. */
export const HUD_FR = Object.freeze({
  // Toasts.
  "Agent payload copied": "Contenu pour l'agent copié",
  "Console cleared": "Console vidée",
  Copied: "Copié",
  "Error feed copied": "Flux d'erreurs copié",
  "Focus a text field on the page, then reopen the vault": "Cliquez dans un champ de texte de la page, puis rouvrez le coffre",
  "Markdown report copied": "Rapport Markdown copié",
  "No form on this page": "Aucun formulaire sur cette page",
  "Pick an entry first": "Choisissez d'abord une entrée",
  "Re-auditing on every DOM change": "Nouvel audit à chaque changement de la page",
  "Report copied": "Rapport copié",
  "SKILL.md copied": "SKILL.md copié",
  "Element stolen — prompt copied to the clipboard": "Élément volé — prompt copié dans le presse-papiers",
  "Element stolen": "Élément volé",
  "URL copied": "Adresse copiée",
  "Clipboard unavailable": "Presse-papiers indisponible",
  "Tailwind classes copied": "Classes Tailwind copiées",
  "Could not copy": "Copie impossible",
  // Panels and their buttons.
  "Anti-slop X-Ray": "Rayons X anti-slop",
  "Console error pipe": "Erreurs de la console",
  "Design skill": "Style de conception",
  "Frame radar": "Radar des images par seconde",
  "Prompt vault": "Coffre à prompts",
  "Visual vibe tweaker": "Retouche visuelle",
  Apply: "Appliquer",
  "Close (Esc)": "Fermer (Échap)",
  Copy: "Copier",
  "Copy SKILL.md": "Copier SKILL.md",
  "Copy as Markdown": "Copier en Markdown",
  "Copy as Tailwind": "Copier en Tailwind",
  "Copy feed for an AI": "Copier le flux pour une IA",
  "Copy prompt": "Copier le prompt",
  "Copy report": "Copier le rapport",
  "Insert into field": "Insérer dans le champ",
  "Insert (focus a field first)": "Insérer (cliquez d'abord dans un champ)",
  Redo: "Rétablir",
  Reset: "Réinitialiser",
  "Save to vault (m09)": "Enregistrer dans le coffre (m09)",
  "Tweak this element (m05)": "Retoucher cet élément (m05)",
  Undo: "Annuler",
  "Watch live": "Suivre en direct",
  // Command bar.
  "Type a command, # to search tabs, bookmarks and history, ? for search engines…": "Tapez une commande, # pour chercher dans les onglets, favoris et historique, ? pour les moteurs…",
  "OxideFox command": "Commande OxideFox",
  "Searching tabs, bookmarks and history…": "Recherche dans les onglets, favoris et historique…",
  "Nothing in your tabs, bookmarks or history. Try @keyword words to search the web.": "Rien dans vos onglets, favoris ou historique. Essayez @mot-clé suivi de mots pour chercher sur le Web.",
  "Nuke Localhost Origin": "Effacer les données de localhost",
  "Scan Local Ports": "Scanner les ports locaux",
  "Toggle Theme": "Changer de thème",
  "Toggle Device Pixel Ratio": "Changer la densité de pixels",
  "Steal Element": "Voler un élément",
  "Extract Skill": "Extraire le style",
  "Pipe Console Errors": "Erreurs de la console",
  "Onion Skin Split": "Calque de comparaison",
  "Tweak Visual Vibe": "Retouche visuelle",
  "Responsive Sync Wall": "Mur responsive synchronisé",
  "WebGL Shader Radar": "Radar WebGL et images par seconde",
  "Network to Code": "Réseau vers code",
  "Open Prompt Vault": "Ouvrir le coffre à prompts",
  "Agent Tab Pilot": "Pilote d'onglet pour agent",
  "Anti-Slop X-Ray": "Rayons X anti-slop",
  "Git Repo Workspaces": "Espaces de travail Git",
  "Dev Test Armory": "Arsenal de test",
  "Vertical Zen Mode": "Mode zen vertical",
  "Hard Reload (Bypass Cache)": "Recharger sans le cache",
  "Copy Page URL": "Copier l'adresse de la page",
  "Clear Console": "Vider la console",
  "Toggle DevTools": "Ouvrir ou fermer les DevTools",
  "Screenshot Viewport": "Capture de la zone visible",
  "Open Settings": "Ouvrir les réglages",
});

/** Messages with a variable part: pattern → French. */
const PATTERNS = [
  [/^Rejected: (.*)$/s, (m) => `Refusé : ${m[1]}`],
  [/^Inserted “(.*)”$/s, (m) => `« ${m[1]} » inséré`],
  [/^Filled (\d+) fields? with deterministic test data$/, (m) => `${m[1]} champ${m[1] === "1" ? "" : "s"} rempli${m[1] === "1" ? "" : "s"} avec des données de test`],
  [/^Page copied as Markdown \((\d+) characters, (\d+) links(, cut)?\)$/, (m) => `Page copiée en Markdown (${m[1]} caractères, ${m[2]} liens${m[3] ? ", tronquée" : ""})`],
  [/^Saved “(.*)” to the vault( \(and the daemon\))?$/s, (m) => `« ${m[1]} » enregistré dans le coffre${m[2] ? " (et dans le démon)" : ""}`],
  [/^Not saved: (.*)$/s, (m) => `Non enregistré : ${m[1]}`],
];

let language = "";

/**
 * Set the HUD's language (the browser's UI language, e.g. `fr-FR`).
 * @param {string} lang
 */
export function setHudLanguage(lang) {
  language = String(lang ?? "");
}

/**
 * `text` in the HUD's language: French when the browser is in French and
 * the string is known, the original otherwise.
 * @param {unknown} text
 * @param {string} [lang] defaults to the language set by {@link setHudLanguage}
 * @returns {unknown}
 */
export function translate(text, lang = language) {
  if (typeof text !== "string" || !/^fr\b/i.test(lang)) return text;
  if (Object.prototype.hasOwnProperty.call(HUD_FR, text)) return HUD_FR[text];
  for (const [pattern, render] of PATTERNS) {
    const m = pattern.exec(text);
    if (m) return render(m);
  }
  return text;
}
