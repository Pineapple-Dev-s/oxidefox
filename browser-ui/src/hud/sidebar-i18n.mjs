// @ts-check
/**
 * sidebar-i18n.mjs
 *
 * French for the HUD sidebar (its fixed HTML, the Library and the Vault).
 * The panels build their DOM in English; {@link translateTree} rewrites the
 * text nodes and the `title`, `placeholder` and `aria-label` attributes it
 * knows, and the sidebar runs it again on every change (a MutationObserver),
 * so lists drawn later are translated too. Unknown text stays as it is:
 * names of pages, bookmarks and extensions are never touched, since only
 * whole, exact strings (or the patterns below) are replaced.
 */

/** What a risky extension permission allows, in French (see library-model.mjs). */
const RISKS_FR = Object.freeze({
  "reads and changes every site": "lire et modifier tous les sites",
  "talks to programs on this PC": "parler à des programmes de ce PC",
  "routes your traffic": "faire passer votre trafic par ailleurs",
  "debugs pages": "déboguer les pages",
  "manages other extensions": "gérer les autres extensions",
  "changes requests as they happen": "modifier les requêtes au vol",
  "reads cookies": "lire les cookies",
  "reads your history": "lire votre historique",
  "erases browsing data": "effacer des données de navigation",
  "reads the clipboard": "lire le presse-papiers",
  "changes privacy settings": "changer les réglages de vie privée",
  "downloads files": "télécharger des fichiers",
  "opens downloaded files": "ouvrir des fichiers téléchargés",
});

/** Exact English → French strings. */
export const SIDEBAR_FR = Object.freeze({
  // Fixed HTML.
  "Daemon status": "État du démon",
  "connecting…": "connexion…",
  "in-process": "dans le navigateur",
  Command: "Commande",
  "Run a command… (m11)": "Lancer une commande… (m11)",
  Agents: "Agents",
  Tabs: "Onglets",
  "Collapse the rail (m15)": "Replier le rail (m15)",
  Slots: "Modules",
  "m04 · Onion skin": "m04 · Calque de comparaison",
  "Capture a reference — the visible tab, or any address (cross-origin sites too) — change your code, then compare. Orange = changed, green = match.":
    "Capturez une référence — l'onglet visible ou n'importe quelle adresse (autres sites compris) — modifiez votre code, puis comparez. Orange = changé, vert = identique.",
  "Reference address": "Adresse de référence",
  "Capture address": "Capturer l'adresse",
  "Capture reference": "Capturer la référence",
  "Compare with now": "Comparer avec maintenant",
  threshold: "seuil",
  "Forget reference": "Oublier la référence",
  "Reference ← drag → now": "Référence ← glisser → maintenant",
  "Comparison picture: drag across it to move the seam between the reference and the page now":
    "Image de comparaison : glissez dessus pour déplacer la limite entre la référence et la page actuelle",
  "m13 · Workspaces": "m13 · Espaces de travail",
  "Group open tabs": "Grouper les onglets ouverts",
  "Group open tabs to list running containers.": "Groupez les onglets ouverts pour lister les conteneurs lancés.",
  "Project folder": "Dossier du projet",
  "Git state": "État Git",
  "m01 · Stolen elements": "m01 · Éléments capturés",
  "Alt+Click any element on a page.": "Alt+clic sur n'importe quel élément d'une page.",
  Output: "Sortie",
  "Run a command or a slot.": "Lancez une commande ou un module.",
  "Copy JSON": "Copier le JSON",
  Settings: "Réglages",
  "Open OxideFox settings": "Ouvrir les réglages d'OxideFox",
  "Daemon port": "Port du démon",
  "Start the daemon with": "Démarrez le démon avec",
  "(default 9477). Without it, every slot runs in-process with identical results.": "(9477 par défaut). Sans lui, chaque module tourne dans le navigateur, avec les mêmes résultats.",
  // Sidebar script.
  "Close tab": "Fermer l'onglet",
  "Copy prompt": "Copier l'invite",
  "Delete this capture": "Supprimer cette capture",
  "Put this capture's prompt in the AI assistant's question box": "Mettre l'invite de cette capture dans la question de l'assistant IA",
  "Docker is not running.": "Docker n'est pas lancé.",
  "Docker: no running container.": "Docker : aucun conteneur lancé.",
  "Docker: start OxideFox with its launcher to see containers.": "Docker : démarrez OxideFox avec son lanceur pour voir les conteneurs.",
  "Git state unavailable (start OxideFox with its launcher).": "État Git indisponible (démarrez OxideFox avec son lanceur).",
  "Type the full path of a project folder.": "Tapez le chemin complet d'un dossier de projet.",
  "New tab": "Nouvel onglet",
  "No comparable pixels.": "Aucun pixel comparable.",
  "Reference forgotten for this project.": "Référence oubliée pour ce projet.",
  "Run sample": "Lancer l'exemple",
  Show: "Afficher",
  // Connections.
  Connections: "Connexions",
  "Live, while this panel is open; nothing is recorded otherwise, nor kept. Reload the page to see all it loads.": "En direct, tant que ce panneau est ouvert ; rien n'est enregistré sinon, ni conservé. Rechargez la page pour voir tout ce qu'elle charge.",
  "Reload the page": "Recharger la page",
  "Outside tabs (the browser, extensions)": "Hors onglets (le navigateur, les extensions)",
  "other site": "autre site",
  fingerprinting: "empreinte",
  cryptomining: "minage",
  "social tracker": "traqueur social",
  "ad tracker": "traqueur publicitaire",
  analytics: "mesure d'audience",
  tracker: "traqueur",
  "Nothing recorded for this tab yet.": "Rien d'enregistré pour cet onglet pour l'instant.",
  "No request since the panel opened: reload the page.": "Aucune requête depuis l'ouverture du panneau : rechargez la page.",
  "None since the panel opened.": "Aucune depuis l'ouverture du panneau.",
  "Connections are not available.": "Connexions indisponibles.",
  "Heaviest requests": "Requêtes les plus lourdes",
  "Failed or blocked requests": "Requêtes en échec ou bloquées",
  "None yet.": "Aucune pour l'instant.",
  "None: every request succeeded.": "Aucune : toutes les requêtes ont abouti.",
  // Library.
  Library: "Bibliothèque",
  "Read later": "À lire plus tard",
  "Add this tab": "Ajouter cet onglet",
  "Nothing to read later. Alt+K → Read Later, or the button above.": "Rien à lire plus tard. Alt+K → Lire plus tard, ou le bouton ci-dessus.",
  "Open and remove from the list": "Ouvrir et retirer de la liste",
  Read: "Lire",
  Remove: "Retirer",
  Sessions: "Sessions",
  "Session name": "Nom de la session",
  "Session name (e.g. Invoices)": "Nom de la session (par ex. Factures)",
  "Save this window": "Enregistrer cette fenêtre",
  "No saved session.": "Aucune session enregistrée.",
  "Open in a new window": "Ouvrir dans une nouvelle fenêtre",
  "Open these tabs (pinned ones pinned) every time OxideFox starts": "Ouvrir ces onglets (épinglés compris) à chaque démarrage d'OxideFox",
  "Open at start": "Ouvrir au démarrage",
  "Stop opening at start": "Ne plus ouvrir au démarrage",
  Open: "Ouvrir",
  Bookmarks: "Favoris",
  "Find duplicates": "Trouver les doublons",
  "Check links": "Vérifier les liens",
  "No duplicate bookmark.": "Aucun favori en double.",
  "Start OxideFox with its launcher for this check.": "Démarrez OxideFox avec son lanceur pour cette vérification.",
  "Archived copy": "Copie archivée",
  Delete: "Supprimer",
  Extensions: "Extensions",
  "Check extensions": "Vérifier les extensions",
  "Asks addons.mozilla.org when each extension was last updated. Turning one off affects this profile only.":
    "Demande à addons.mozilla.org la date de dernière mise à jour de chaque extension. En désactiver une ne touche que ce profil.",
  "Asking addons.mozilla.org…": "Interrogation d'addons.mozilla.org…",
  "No extension besides OxideFox's own (uBlock Origin shows here when installed).": "Aucune extension en dehors de celles d'OxideFox (uBlock Origin apparaît ici quand il est installé).",
  "Turn off in this profile": "Désactiver dans ce profil",
  "Turn on": "Activer",
  // Vault.
  "Vault": "Coffre",
  "New entry": "Nouvelle entrée",
  "+ New": "+ Nouvelle",
  "Search the vault": "Chercher dans le coffre",
  "Search the vault…": "Chercher dans le coffre…",
  "No entry matches.": "Aucune entrée ne correspond.",
  Name: "Nom",
  Kind: "Type",
  Text: "Texte",
  "The text an agent or a field receives": "Le texte que reçoit un agent ou un champ",
  "Tags (comma-separated)": "Étiquettes (séparées par des virgules)",
  Skill: "Compétence",
  Snippet: "Extrait",
  Rule: "Règle",
  Pin: "Épingler",
  Unpin: "Désépingler",
  Edit: "Modifier",
  Save: "Enregistrer",
  Cancel: "Annuler",
});

const EXT_STATE_FR = Object.freeze({
  "no update for over a year": "pas de mise à jour depuis plus d'un an",
  "not from addons.mozilla.org": "hors d'addons.mozilla.org",
  "not checked": "non vérifiée",
  maintained: "maintenue",
});

/** Sentences with numbers or names in them: [pattern, French]. */
/** `12 KB` → `12 Ko` (French writes octets). */
const octets = (text) => text.replace(/\b(\d+(?:\.\d+)?) (B|KB|MB)\b/g, (_, n, u) => `${n.replace(".", ",")} ${{ B: "o", KB: "Ko", MB: "Mo" }[u]}`);

/** @type {[RegExp, (m: RegExpExecArray) => string][]} */
const PATTERNS = [
  [/^(\d+) requests? · (.+?)(?: · (\d+) blocked)?$/, (m) => `${m[1]} ${Number(m[1]) <= 1 ? "requête" : "requêtes"} · ${octets(m[2])}${m[3] ? ` · ${m[3]} ${Number(m[3]) <= 1 ? "bloquée" : "bloquées"}` : ""}`],
  [/^([a-z_ ]+(?: · HTTP \d{3})?) · blocked((?: · .+)?)$/, (m) => `${m[1]} · bloquée${m[2]}`],
  [/^and (\d+) more requests to other hosts$/, (m) => `et ${m[1]} requêtes de plus vers d'autres hôtes`],
  [/^(.+): (\d+) hosts, (\d+) sites?, (\d+) from other sites, (\d+) classed as trackers by Firefox\.$/s, (m) => `${m[1] === "This tab" ? "Cet onglet" : m[1]} : ${m[2]} hôtes, ${m[3]} ${Number(m[3]) <= 1 ? "site" : "sites"}, ${m[4]} d'autres sites, ${m[5]} classés traqueurs par Firefox.`],
  [/^daemon · (\S+) ms$/, (m) => `démon · ${m[1]} ms`],
  [/^(.+) unreachable — slots run in-process \((.*)\)$/s, (m) => `${m[1]} injoignable — les modules tournent dans le navigateur (${m[2]})`],
  [/^(\d+) tabs? · (.+?)( · opens at every start)?$/, (m) => `${m[1]} ${Number(m[1]) <= 1 ? "onglet" : "onglets"} · ${m[2]}${m[3] ? " · s'ouvre à chaque démarrage" : ""}`],
  [/^Saved “(.+)”\.$/s, (m) => `« ${m[1]} » enregistré.`],
  [/^Saved “(.+)” \(agents see it too\)\.$/s, (m) => `« ${m[1]} » enregistré (les agents le voient aussi).`],
  [/^Deleted “(.+)”\.$/s, (m) => `« ${m[1]} » supprimé.`],
  [/^Not saved: (.+)\.$/s, (m) => `Non enregistré : ${m[1]}.`],
  [/^Checking (\d+) of (\d+)…$/, (m) => `Vérification de ${m[1]} sur ${m[2]}…`],
  [/^All (\d+) bookmarks answer\.$/, (m) => `Les ${m[1]} favoris répondent.`],
  [/^(\d+) bookmarks? no longer answers? \(404, 410 or no server\)\.$/, (m) => `${m[1]} ${Number(m[1]) <= 1 ? "favori ne répond" : "favoris ne répondent"} plus (404, 410 ou serveur absent).`],
  [/^(\d+) addresses are bookmarked more than once\.$/, (m) => `${m[1]} ${Number(m[1]) <= 1 ? "adresse est" : "adresses sont"} en favori plusieurs fois.`],
  [/^(\d+) without an update for over a year, (\d+) not from addons\.mozilla\.org\.$/, (m) => `${m[1]} sans mise à jour depuis plus d'un an, ${m[2]} hors d'addons.mozilla.org.`],
  [/^Can: (.+)$/, (m) => `Peut : ${m[1].split(", ").map((x) => RISKS_FR[x] ?? x).join(", ")}`],
  [/^(.*) · also in (.*)$/, (m) => `${m[1]} · aussi dans ${m[2]}`],
  [/^no answer · (.+)$/, (m) => `pas de réponse · ${m[1]}`],
  [
    /^(no update for over a year|not from addons\.mozilla\.org|not checked|maintained)( · last update (\d{4}-\d{2}-\d{2}))?( · .+)?$/,
    (m) => `${EXT_STATE_FR[m[1]]}${m[3] ? ` · dernière mise à jour ${m[3]}` : ""}${m[4] ?? ""}`,
  ],
  [/^Delete all (\d+) captures$/, (m) => `Supprimer les ${m[1]} captures`],
  [/^Capturing (.+)…$/s, (m) => `Capture de ${m[1]}…`],
  [/^Capture failed: (.+)$/s, (m) => `Échec de la capture : ${m[1]}`],
  [/^Compare failed: (.+)$/s, (m) => `Échec de la comparaison : ${m[1]}`],
  [/^Reference captured \((\d+×\d+)\), remembered for this project\.$/, (m) => `Référence capturée (${m[1]}), gardée pour ce projet.`],
  [/^Reference captured from (.+) \((\d+×\d+)\)\. Now open your build and compare\.$/s, (m) => `Référence capturée depuis ${m[1]} (${m[2]}). Ouvrez maintenant votre version et comparez.`],
  [/^Reference for (.+) restored \((.+)\)\.$/s, (m) => `Référence de ${m[1]} restaurée (${m[2]}).`],
];

/**
 * `text` in French when the language is French and the text is known,
 * unchanged otherwise. Spaces around the text are kept.
 * @param {string} text
 * @param {string} lang e.g. `fr-FR`
 * @returns {string}
 */
export function translateText(text, lang) {
  if (typeof text !== "string" || !/^fr\b/i.test(String(lang ?? ""))) return text;
  const core = text.trim();
  if (!core) return text;
  let out = Object.prototype.hasOwnProperty.call(SIDEBAR_FR, core) ? SIDEBAR_FR[core] : null;
  if (out === null) {
    for (const [pattern, render] of PATTERNS) {
      const m = pattern.exec(core);
      if (m) {
        out = render(m);
        break;
      }
    }
  }
  if (out === null) return text;
  const start = text.indexOf(core);
  return text.slice(0, start) + out + text.slice(start + core.length);
}

const ATTRIBUTES = ["title", "placeholder", "aria-label"];
/** Elements whose text is never ours: code, fields, and names (bold: page,
 * bookmark, session and extension names; tab titles). */
const SKIP = /^(PRE|CODE|TEXTAREA|SCRIPT|STYLE|B|STRONG|KBD)$/;

/**
 * Whether an element holds someone else's text.
 * @param {Element} el
 * @returns {boolean}
 */
function foreign(el) {
  return SKIP.test(el.nodeName) || el.classList?.contains("tab-label-container") || el.hasAttribute?.("data-no-translate");
}

/**
 * Translate a DOM subtree in place: text nodes and the attributes people
 * see or hear. Code blocks and editable fields are left alone.
 * @param {Node} root
 * @param {string} lang
 * @returns {number} how many strings changed
 */
export function translateTree(root, lang) {
  if (!root || !/^fr\b/i.test(String(lang ?? ""))) return 0;
  let changed = 0;
  const visit = (node) => {
    if (node.nodeType === 3) {
      const parent = node.parentNode;
      if (parent && parent.nodeType === 1 && foreign(parent)) return;
      const next = translateText(node.nodeValue, lang);
      if (next !== node.nodeValue) {
        node.nodeValue = next;
        changed += 1;
      }
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (foreign(node)) return;
      for (const name of ATTRIBUTES) {
        const value = node.getAttribute(name);
        if (value === null) continue;
        const next = translateText(value, lang);
        if (next !== value) {
          node.setAttribute(name, next);
          changed += 1;
        }
      }
    }
    for (const child of [...node.childNodes]) visit(child);
  };
  visit(root);
  return changed;
}
