// @ts-check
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
  // OxideFox's own commands (dev-model.mjs HUD_COMMANDS).
  "Docker Containers": "Conteneurs Docker",
  "Open in Tor Browser": "Ouvrir dans Tor Browser",
  "Duplicate Tab": "Dupliquer l'onglet",
  "Close Duplicate Tabs": "Fermer les onglets en double",
  "Open Help": "Ouvrir l'aide",
  "Search With… (@keyword or !bang)": "Chercher avec… (@mot-clé ou !bang)",
  "Copy Page as Markdown": "Copier la page en Markdown",
  "Read Later (add this tab to the reading list)": "Lire plus tard (ajouter cet onglet à la liste de lecture)",
  "Open Library (reading list, sessions, bookmarks, extensions)": "Ouvrir la bibliothèque (liste de lecture, sessions, favoris, extensions)",
  "Free Memory Now (put background tabs to sleep)": "Libérer la mémoire (endormir les onglets en arrière-plan)",
  "What This Page Can Read About You (fingerprint)": "Ce que cette page peut lire sur vous (empreinte)",
  "Note on This Page (shown in the address bar)": "Note sur cette page (affichée dans la barre d'adresse)",
  "Accessibility Check (names, alt text, keyboard, roles)": "Contrôle d'accessibilité (noms, textes alternatifs, clavier, rôles)",
  "Open in Editor (github.dev, GitLab Web IDE)": "Ouvrir dans l'éditeur (github.dev, GitLab Web IDE)",
  "Open Local Clone in VS Code": "Ouvrir le clone local dans VS Code",
  "Forget This Site (cookies, storage, cache, history)": "Oublier ce site (cookies, stockage, cache, historique)",
  "Table to CSV (the selected or biggest table)": "Tableau en CSV (le tableau sélectionné ou le plus grand)",
  "Page Speed (LCP, CLS, FCP, TTFB)": "Vitesse de la page (LCP, CLS, FCP, TTFB)",
  "Full-Page Screenshot": "Capture de la page entière",
  "Annotate a Screenshot (arrows, text, masks)": "Annoter une capture (flèches, texte, masques)",
  "View as Phone or Tablet (its size and identification)": "Voir comme un téléphone ou une tablette (sa taille et son identité)",
  "View as Device": "Voir comme un appareil",
  "Opens this page in a window of the device's size; that window's requests carry the device's identification.": "Ouvre cette page dans une fenêtre à la taille de l'appareil ; les requêtes de cette fenêtre portent l'identité de l'appareil.",
  Phones: "Téléphones",
  Tablets: "Tablettes",
  "Screen density, touch and the identification read by scripts stay those of this PC.": "La densité d'écran, le tactile et l'identité lue par les scripts restent ceux de ce PC.",
  "Remind Me Tomorrow (close now, reopen at 9:00)": "Me le rappeler demain (fermer maintenant, rouvrir à 9 h)",
  "Watch This Page (notify when it changes)": "Surveiller cette page (prévenir quand elle change)",
  "Verify the Last Download (SHA-256 against the page)": "Vérifier le dernier téléchargement (SHA-256 de la page)",
  "API Sandbox (send HTTP requests, no cookies)": "Bac à sable d'API (requêtes HTTP, sans cookies)",
  "Compare JSON (differences between two documents)": "Comparer du JSON (différences entre deux documents)",
  "Summarize This Page (Ollama or another AI on this computer)": "Résumer cette page (Ollama ou une autre IA sur cet ordinateur)",
  Summary: "Résumé",
  "Summarized on this computer by": "Résumé sur cet ordinateur par",
  "Summarizing on this computer with": "Résumé en cours sur cet ordinateur avec",
  "This page contains text that looks like instructions to an AI: read the summary with care.": "Cette page contient du texte qui ressemble à des ordres donnés à une IA : lisez le résumé avec prudence.",
  "Words that looked like keys or passwords were masked before sending.": "Les mots qui ressemblaient à des clés ou mots de passe ont été masqués avant l'envoi.",
  "The assistant needs the OxideFox launcher": "L'assistant a besoin du lanceur OxideFox",
  "Choose an AI provider in the sidebar first (Alt+Shift+H)": "Choisissez d'abord un fournisseur d'IA dans la barre latérale (Alt+Maj+H)",
  "Summarize This Page uses only an AI on this computer (Ollama, LM Studio); for another provider, use Summarize in the sidebar (Alt+Shift+H), which asks first": "Résumer cette page n'utilise qu'une IA sur cet ordinateur (Ollama, LM Studio) ; pour un autre fournisseur, utilisez Résumer dans la barre latérale (Alt+Maj+H), qui demande d'abord votre accord",
  "Macros (record, play again, Playwright test)": "Macros (enregistrer, rejouer, test Playwright)",
  "Fill This Form Step by Step (from my details, never sent for you)": "Remplir ce formulaire pas à pas (depuis mes coordonnées, jamais envoyé à votre place)",
  "Fill This Form Step by Step": "Remplir ce formulaire pas à pas",
  "Snap Tabs Side by Side (again to put them back)": "Onglets côte à côte (à nouveau pour les regrouper)",
  "Snippets for This Site (your CSS and JavaScript)": "Extraits de code pour ce site (votre CSS et JavaScript)",
  Snippets: "Extraits de code",
  Run: "Lancer",
  "Manage snippets": "Gérer les extraits",
  "No snippet for this site yet.": "Aucun extrait pour ce site pour l'instant.",
  "every visit": "à chaque visite",
  "Select two to four tabs with Ctrl+Click on the tab strip, or open a second tab": "Sélectionnez deux à quatre onglets par Ctrl+clic dans la barre d'onglets, ou ouvrez un deuxième onglet",
  Fill: "Remplir",
  Skip: "Passer",
  "No form to fill on this page": "Aucun formulaire à remplir sur cette page",
  "Nothing is written until you press Fill, and the form is never sent for you.": "Rien n'est écrit avant d'appuyer sur Remplir, et le formulaire n'est jamais envoyé à votre place.",
  Macros: "Macros",
  "Stop and save": "Arrêter et enregistrer",
  Cancel: "Annuler",
  Record: "Enregistrer",
  Play: "Rejouer",
  "Copy as Playwright": "Copier en test Playwright",
  Delete: "Supprimer",
  Continue: "Continuer",
  Stop: "Arrêter",
  Stopped: "Arrêtée",
  Value: "Valeur",
  "Macro stopped": "Macro arrêtée",
  "Playwright test copied": "Test Playwright copié",
  "Could not copy to the clipboard": "Impossible de copier dans le presse-papiers",
  "No macro on this site yet.": "Aucune macro sur ce site pour l'instant.",
  "Nothing to save: no steps recorded": "Rien à enregistrer : aucune étape",
  "Click and type as usual. Passwords and card numbers are not recorded: replay asks for them.": "Cliquez et tapez comme d'habitude. Les mots de passe et numéros de carte ne sont pas enregistrés : ils seront demandés au moment de rejouer.",
});

/** Messages with a variable part: pattern → French. */
/** @type {[RegExp, (m: RegExpExecArray) => string][]} */
const PATTERNS = [
  [/^Rejected: (.*)$/s, (m) => `Refusé : ${m[1]}`],
  [/^Inserted “(.*)”$/s, (m) => `« ${m[1]} » inséré`],
  [/^Filled (\d+) fields? with deterministic test data$/, (m) => `${m[1]} champ${m[1] === "1" ? "" : "s"} rempli${m[1] === "1" ? "" : "s"} avec des données de test`],
  [/^Page copied as Markdown \((\d+) characters, (\d+) links(, cut)?\)$/, (m) => `Page copiée en Markdown (${m[1]} caractères, ${m[2]} liens${m[3] ? ", tronquée" : ""})`],
  [/^Saved “(.*)” to the vault( \(and the daemon\))?$/s, (m) => `« ${m[1]} » enregistré dans le coffre${m[2] ? " (et dans le démon)" : ""}`],
  [/^Not saved: (.*)$/s, (m) => `Non enregistré : ${m[1]}`],
  // First password on a new site.
  [/^First visit to (.+): check the address before typing your password$/, (m) => `Première visite sur ${m[1]} : vérifiez l'adresse avant de taper votre mot de passe`],
  // Snippets.
  [/^Snippet “(.*)” run$/s, (m) => `Extrait « ${m[1]} » lancé`],
  // Form, step by step (form-page.mjs).
  [/^Field (\d+) of (\d+): (.*)$/s, (m) => `Champ ${m[1]} sur ${m[2]} : ${m[3]}`],
  [/^Remember as my (.*)$/s, (m) => `Retenir comme ${m[1]}`],
  [/^Filled (\d+) of (\d+) fields\. Check the form, then send it yourself\.$/, (m) => `${m[1]} champ${m[1] === "1" || m[1] === "0" ? "" : "s"} rempli${m[1] === "1" || m[1] === "0" ? "" : "s"} sur ${m[2]}. Vérifiez le formulaire, puis envoyez-le vous-même.`],
  // Macros (macro-page.mjs, macro-model.mjs).
  [/^Recording: (\d+) steps$/, (m) => `Enregistrement : ${m[1]} étape${m[1] === "1" ? "" : "s"}`],
  [/^(\d+) steps$/, (m) => `${m[1]} étape${m[1] === "1" ? "" : "s"}`],
  [/^Saved “(.*)” \((\d+) steps\)$/s, (m) => `« ${m[1]} » enregistrée (${m[2]} étapes)`],
  [/^Macro “(.*)” played \((\d+) steps\)$/s, (m) => `Macro « ${m[1]} » rejouée (${m[2]} étapes)`],
  [/^Macros of (.*), kept in this browser only\.$/s, (m) => `Macros de ${m[1]}, gardées dans ce navigateur uniquement.`],
  [/^Step (\d+) of (\d+): (.*)$/s, (m) => `Étape ${m[1]} sur ${m[2]} : ${translate(m[3], "fr")}`],
  [/^Macro stopped at step (\d+): (.*)$/s, (m) => `Macro arrêtée à l'étape ${m[1]} : ${translate(m[2], "fr")}`],
  [/^Not found on the page: (.*)$/s, (m) => `Introuvable sur la page : ${translate(m[1], "fr")}`],
  [/^This step needs a value that was not recorded: (.*)$/s, (m) => `Cette étape demande une valeur qui n'a pas été enregistrée : ${translate(m[1], "fr")}`],
  [/^Open (https?:\/\/\S+)$/, (m) => `Ouvrir ${m[1]}`],
  [/^Click “(.*)”$/s, (m) => `Cliquer sur « ${m[1]} »`],
  [/^Type a secret into “(.*)” \(asked at replay\)$/s, (m) => `Taper un secret dans « ${m[1]} » (demandé en rejouant)`],
  [/^Type “(.*)” into “(.*)”$/s, (m) => `Taper « ${m[1]} » dans « ${m[2]} »`],
  [/^Choose “(.*)” in “(.*)”$/s, (m) => `Choisir « ${m[1]} » dans « ${m[2]} »`],
  [/^Check “(.*)”$/s, (m) => `Cocher « ${m[1]} »`],
  [/^Uncheck “(.*)”$/s, (m) => `Décocher « ${m[1]} »`],
  [/^Press (\w+) in “(.*)”$/s, (m) => `Appuyer sur ${m[1] === "Enter" ? "Entrée" : m[1]} dans « ${m[2]} »`],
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
