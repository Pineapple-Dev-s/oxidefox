// @ts-check
// What's new in each OxideFox feature release, shown once after an update
// (`runtime.onInstalled`, reason "update") by `pages/whats-new.html`.

/**
 * Release highlights, newest first. `version` is a feature version
 * (`major.minor`); patch releases add nothing here.
 */
export const RELEASE_NOTES = Object.freeze([
  {
    version: "0.14",
    fr: [
      "Les agents IA demandent avant chaque clic ou saisie, jamais sur une banque ou une page de paiement ; vous pouvez les limiter aux sites que vous autorisez et annuler ce qu'ils ont tapé.",
      "Les autres programmes du PC doivent présenter le jeton d'OxideFox, demandent votre accord avant d'agir et ne peuvent plus affaiblir une protection.",
      "Moins de travail en arrière-plan (sans gain de mémoire promis) : listes d'uBlock Origin mises à jour moins souvent, flux cachés de la page Nouvel onglet de Firefox coupés, page d'arrière-plan de l'extension endormie quand elle n'a rien à faire.",
      "Désactiver le bloqueur le désactive vraiment, une mise à jour interrompue est annulée au démarrage suivant, et le français revient dans les menus du moteur.",
    ],
    en: [
      "AI agents ask before every click or typing, never act on banks or payment pages; you can limit them to the sites you allow and undo what they typed.",
      "Other programs on the PC must present OxideFox's token, ask you before acting and can no longer weaken a protection.",
      "Less background work (no memory gain claimed): uBlock Origin's lists updated less often, Firefox's hidden new-tab feeds off, the extension's background page asleep when it has nothing to do.",
      "Turning the blocker off really turns it off, an interrupted update is undone at the next start, and French is back in the engine's menus.",
    ],
  },
  {
    version: "0.13",
    fr: [
      "Nouveau look « Spaces », dans l'esprit d'Arc et de Zen : un dégradé doux tiré de votre couleur d'accent, la page posée dessus comme une carte, des onglets verticaux en cartes et une barre d'adresse en pilule.",
      "Nouvelles palettes Nocturne (sombre) et Papier (claire), avec les polices Inter et Instrument Serif incluses : jamais téléchargées.",
      "Windows : un installateur (…-setup.exe), pour vous seul et sans droits administrateur, avec un raccourci dans le menu Démarrer ; le .zip portable reste là.",
      "Chaque vérification automatique tient maintenant en moins de 2 minutes : les corrections arrivent plus vite.",
    ],
    en: [
      "A new look, Spaces, in the spirit of Arc and Zen: a soft gradient drawn from your accent colour, the page resting on it like a card, card-style vertical tabs and a pill-shaped address bar.",
      "New palettes, Nocturne (dark) and Paper (light), with the Inter and Instrument Serif fonts bundled: never downloaded.",
      "Windows: an installer (…-setup.exe), for you only and without administrator rights, with a Start-menu shortcut; the portable .zip stays.",
      "Every automatic check now runs in under 2 minutes, so fixes ship sooner.",
    ],
  },
  {
    version: "0.12",
    fr: [
      "Windows : les onglets en arrière-plan et uBlock Origin au repos rendent leur mémoire à Windows (niveaux Économe et Ultra-léger) ; Gecko ne le faisait jamais, Chromium si.",
      "Nouveau choix de bloqueur : uBlock Origin Lite (Réglages › Navigation › Listes de blocage) — environ 60 Mo de moins, mais il bloque moins ; Maximum reste le défaut.",
      "Plus léger que Brave quand on navigue de lien en lien (mesuré en CI : 0,78 × sous Linux) ; avec beaucoup d'onglets ouverts, Brave reste plus léger, et nous le disons.",
      "Mémoire : tas JavaScript plus serré et passes mémoire 30 s et 2 min après le démarrage, sans jamais décharger d'onglet.",
      "Sécurité : une extension sans signature Mozilla valide est désactivée ; la Recherche OxideFox n'envoie ni cookie ni référent (vérifié en CI).",
    ],
    en: [
      "Windows: background tabs and a resting uBlock Origin hand their memory back to Windows (Saver and Ultra-light levels); Gecko never did, Chromium does.",
      "A new blocker choice: uBlock Origin Lite (Settings › Browsing › Block lists) — about 60 MB less, but it blocks less; Maximum stays the default.",
      "Lighter than Brave when you browse from link to link (measured in CI: 0.78 × on Linux); with many open tabs Brave stays lighter, and we say so.",
      "Memory: a tighter JavaScript heap and memory passes 30 s and 2 min after the start, never unloading a tab.",
      "Security: an extension without a valid Mozilla signature is turned off; OxideFox Search sends no cookie and no referrer (checked in CI).",
    ],
  },
  {
    version: "0.11",
    fr: [
      "Recherche OxideFox : tapez « !all » après vos mots (page de démarrage ou barre d'adresse) et sept sources répondent en même temps — DuckDuckGo, Wikipédia, MDN, Stack Overflow, GitHub, Hacker News, npm — fusionnées en une seule liste sans doublons ; vos onglets, favoris et historique correspondants en tête.",
      "13 nouveaux raccourcis de recherche : !b (Bing), !br (Brave), !sp (Startpage), !q (Qwant), !eco (Ecosia), !img, !news, !maps, !tr, !r (Reddit), !imdb, !wikt, !moj.",
      "Un look Windows 11 natif : palette Mica, Segoe UI Variable, coins Windows, onglet actif discret, barre d'adresse soulignée de la couleur d'accent ; plus de dégradés ni de lueurs.",
      "Moteur allégé : pas de processus de rapport de plantage, des parties inutiles de Gecko retirées ; le niveau mémoire « Extrême » s'appelle désormais « Ultra-léger ».",
      "Sécurité : les protocoles Windows utilisés par les attaques de type Follina (ms-msdt:, search-ms:, ms-officecmd:) ne font plus rien depuis une page.",
    ],
    en: [
      "OxideFox Search: type “!all” after your words (start page or address bar) and seven sources answer at once — DuckDuckGo, Wikipedia, MDN, Stack Overflow, GitHub, Hacker News, npm — merged into one list without duplicates; your matching tabs, bookmarks and history first.",
      "13 new search shortcuts: !b (Bing), !br (Brave), !sp (Startpage), !q (Qwant), !eco (Ecosia), !img, !news, !maps, !tr, !r (Reddit), !imdb, !wikt, !moj.",
      "A native Windows 11 look: Mica palette, Segoe UI Variable, Windows corners, a quiet current tab, an address bar underlined in the accent colour; no more gradients or glows.",
      "A lighter engine: no crash-reporter process, unused parts of Gecko left out; the “Extreme” memory level is now called “Ultra-light”.",
      "Security: the Windows protocols used by Follina-style attacks (ms-msdt:, search-ms:, ms-officecmd:) do nothing from a page any more.",
    ],
  },
  {
    version: "0.10",
    fr: [
      "Nouveau logo : un renard géométrique, net de la barre des tâches au Dock, sur toutes les icônes d'OxideFox.",
      "Presse-papiers protégé : un mot de passe copié depuis le gestionnaire de mots de passe s'efface 30 secondes plus tard, sauf si vous avez copié autre chose entre-temps.",
      "Changer de PC : « oxidefox-cli backup export » emporte une sauvegarde et vos réglages dans un seul fichier, « export --full » le profil entier ; « backup import » vérifie tout avant de l'installer.",
      "OxideFox parle français partout : panneaux, notifications, menus du clic droit, noms des raccourcis, pages d'erreur et outils de développement, avec le nom OxideFox.",
      "Page de démarrage : dossiers de raccourcis, disposition exportable, bouton « Importer les favoris » ; les PDF ont leur propre icône OxideFox.",
    ],
    en: [
      "A new logo: a geometric fox, sharp from the taskbar to the Dock, on every OxideFox icon.",
      "A guarded clipboard: a password copied from the password manager is cleared 30 seconds later, unless you copied something else since.",
      "Moving to another PC: “oxidefox-cli backup export” packs a backup and your settings into one file, “export --full” the whole profile; “backup import” checks everything before putting it in place.",
      "OxideFox speaks French everywhere: panels, notifications, right-click menus, shortcut names, error pages and developer tools, under the OxideFox name.",
      "Start page: shortcut folders, an exportable layout, an Import bookmarks button; PDF files get their own OxideFox icon.",
    ],
  },
  {
    version: "0.9",
    fr: [
      "Agents IA sur de vrais onglets, sous votre contrôle : un agent (Claude Code, Codex…) peut ouvrir une page, la lire et y agir, mais c'est OxideFox qui vous demande l'accord dans la page, et seul vous pouvez répondre. Trois refus de suite bloquent l'agent.",
      "Assistant IA dans le panneau latéral (résumer, expliquer, demander) : il envoie votre demande au fournisseur de votre choix (OpenAI, Mistral…) ou à un serveur local (Ollama, LM Studio), aucun modèle n'est intégré ; la clé reste chiffrée sur ce PC.",
      "Mémoire : le navigateur se fait maigrir tout seul après le démarrage et quand vous êtes inactif, sans jamais décharger un onglet ; onglets en arrière-plan plus économes sur batterie.",
      "Sécurité : intégrité du moteur vérifiée à chaque démarrage, journal d'audit des actions sensibles, diagnostic réseau (Quad9 bloqué par un VPN ?), proxy Windows suivi par les mises à jour.",
      "Confort : rester connecté à Google tout en effaçant les autres cookies à la fermeture, raccourcis clavier modifiables, focus clavier toujours visible, recherche fédérée !all.",
    ],
    en: [
      "AI agents on real tabs, under your control: an agent (Claude Code, Codex…) can open a page, read it and act on it, but OxideFox asks you in the page and only you can answer. Three refusals in a row block the agent.",
      "An AI assistant in the sidebar (summarize, explain, ask): it sends your request to the provider you choose (OpenAI, Mistral…) or to a local server (Ollama, LM Studio), no model is built in; the key stays encrypted on this PC.",
      "Memory: the browser trims itself after the start and when you are idle, without ever unloading a tab; background tabs are lighter on battery.",
      "Security: the engine's integrity is checked at each start, an audit log of sensitive actions, a network check (is Quad9 blocked by a VPN?), and updates follow the Windows proxy.",
      "Comfort: stay signed in to Google while every other cookie is erased on closing, changeable keyboard shortcuts, keyboard focus always visible, !all federated search.",
    ],
  },
  {
    version: "0.8",
    fr: [
      "Protection Stricte par défaut, compatible avec votre compte Google : anti-pistage renforcé, Global Privacy Control, aucune exception silencieuse. L'anti-empreinte total devient le niveau Paranoïaque.",
      "Bloqueur Maximum : uBlock Origin bloque aussi le pistage par URL, les attaques du réseau local, l'hameçonnage, les bannières de cookies et les gênes. DNS chiffré Quad9 par défaut.",
      "Vos onglets ne sont plus jamais déchargés par défaut, même quand la mémoire manque.",
      "Agents IA surveillés : injections de prompt détectées (même en texte caché) ; mots de passe, suppressions, paiements et publications attendent votre accord.",
      "Recherche élargie (@gh, @mdn, @so, @wb, @onion… dans la barre d'adresse) et liens .onion ouverts dans le Tor Browser officiel.",
    ],
    en: [
      "Strict protection by default that keeps your Google account working: stronger anti-tracking, Global Privacy Control, no silent exceptions. Full anti-fingerprinting becomes the Paranoid level.",
      "Maximum blocker: uBlock Origin also blocks URL tracking, local-network attacks, phishing, cookie notices and annoyances. Quad9 encrypted DNS by default.",
      "Your tabs are never unloaded by default, even when memory runs low.",
      "Supervised AI agents: prompt injections are detected (hidden text included); passwords, deletions, payments and posts wait for your approval.",
      "Wider search (@gh, @mdn, @so, @wb, @onion… in the address bar) and .onion links opened in the official Tor Browser.",
    ],
  },
  {
    version: "0.7",
    fr: [
      "Plus solide : le moteur est relancé tout seul s'il plante, les sauvegardes résistent aux coupures de courant, les mises à jour vérifient la place libre, et « oxidefox-cli repair » réinstalle la version abîmée.",
      "Mises à jour automatiques en option (Réglages > Vie privée), avec un historique des mises à jour et un historique de vos réglages.",
      "Page de démarrage : vos recherches passées, taille des sites ou affichage en liste, clair le jour et sombre la nuit, alerte si l'horloge de l'ordinateur est fausse.",
      "Session invité, installation dans le menu Démarrer (Installer OxideFox.cmd), import depuis Firefox, mode portable et export des favoris en HTML.",
      "Outils : HUD désactivable par site ou partout (mode présentation), coffre exportable en SKILL.md, rapports en Markdown, requêtes rejouées en curl ou fetch, Pomodoro du mode Zen.",
    ],
    en: [
      "Sturdier: the engine restarts by itself after a crash, backups survive power cuts, updates check the free space, and \"oxidefox-cli repair\" reinstalls a damaged copy.",
      "Optional automatic updates (Settings > Privacy), with an update history and a history of your settings.",
      "Start page: your past searches, site size or a list view, light by day and dark at night, a warning when the computer's clock is wrong.",
      "Guest sessions, Start-menu installation (Installer OxideFox.cmd), import from Firefox, portable mode and bookmarks exported as HTML.",
      "Tools: the HUD can be turned off per site or everywhere (presentation mode), the vault exports as SKILL.md, reports copy as Markdown, requests replay as curl or fetch, Zen mode runs a Pomodoro.",
    ],
  },
  {
    version: "0.6",
    fr: [
      "Moins de mémoire : le réglage « Utilisation de la mémoire » est sur Économe (processus de réserve, préchargements et IA locale retirés). Extrême réduit encore l'empreinte.",
      "Onglets en veille : les onglets inutilisés depuis 30 minutes libèrent leur mémoire et se rechargent au clic (jamais les épinglés, ni ceux qui jouent du son).",
      "Les outils OxideFox ne se chargent plus dans chaque page : seulement quand vous les utilisez.",
      "Comparaison visuelle (m04) avec n'importe quel site de référence, même d'un autre domaine.",
      "Les erreurs des pages et les compétences enregistrées sont partagées avec vos agents IA par le démon.",
    ],
    en: [
      "Less memory: the \"Memory use\" setting is on Saver (spare processes, preloading and local AI removed). Extreme goes further.",
      "Sleeping tabs: tabs unused for 30 minutes free their memory and reload when clicked (never pinned ones, nor those playing sound).",
      "OxideFox's tools no longer load into every page: only when you use them.",
      "Visual comparison (m04) against any reference site, even on another domain.",
      "Page errors and saved skills are shared with your AI agents through the daemon.",
    ],
  },
  {
    version: "0.5",
    fr: [
      "Plusieurs profils (Perso, Travail…) : Réglages > Système > Profils OxideFox. Chacun a ses favoris, mots de passe et réglages, et son raccourci.",
      "Onglets conteneurs (clic droit sur +) et traduction des pages sur l'ordinateur, sans rien envoyer en ligne.",
      "Lecture automatique bloquée à votre choix, bouton Picture-in-Picture, choix du dossier de chaque téléchargement.",
      "Réordonnez les sites épinglés en les glissant (ou Alt+← / Alt+→).",
      "Une barre de sections en haut des Réglages, et cette page après chaque mise à jour.",
    ],
    en: [
      "Separate profiles (Personal, Work…): Settings > System > OxideFox profiles. Each has its own bookmarks, passwords, settings and shortcut.",
      "Container tabs (right-click +) and on-device page translation: nothing is sent online.",
      "Autoplay blocking as you like, a Picture-in-Picture button, and a choice of folder for each download.",
      "Reorder pinned sites by dragging them (or Alt+← / Alt+→).",
      "A section bar at the top of Settings, and this page after every update.",
    ],
  },
  {
    version: "0.4",
    fr: [
      "Réglages dans le navigateur : thème, couleur, thème des sites, densité, langue, moteur de recherche, vie privée, lecture automatique, téléchargements… avec une recherche, l'export et l'import.",
      "Page de démarrage à votre goût (bouton ⚙) : fonds ou votre photo, sites épinglés, « Récemment fermés », bloc-notes.",
      "Recherche rapide : « !w Guadeloupe » cherche sur Wikipédia, !yt sur YouTube, !gh sur GitHub. Touche ? : tous les raccourcis.",
      "Mises à jour intégrées, vérifiées (SHA-256) et annulées automatiquement en cas de problème.",
      "Sauvegardes du profil chaque semaine et à la demande, mode sans échec après deux plantages au démarrage.",
      "Navigateur par défaut en un clic, « Copier le diagnostic » pour signaler un problème.",
    ],
    en: [
      "In-browser settings: theme, accent, website theme, density, language, search engine, privacy, autoplay, downloads… with search, export and import.",
      "A start page made yours (⚙ button): backgrounds or your photo, pinned sites, Recently closed, a notepad.",
      "Quick search: “!we Guadeloupe” searches Wikipedia, !yt YouTube, !gh GitHub. Press ? for every shortcut.",
      "Built-in updates, verified (SHA-256) and rolled back automatically if something goes wrong.",
      "Weekly and on-demand profile backups, safe mode after two start-up crashes.",
      "Default browser in one click, Copy diagnostic for bug reports.",
    ],
  },
]);

/** Page strings. */
export const WHATS_NEW_STRINGS = Object.freeze({
  fr: {
    title: "OxideFox est à jour",
    subtitle: (version) => `Vous utilisez maintenant OxideFox ${version}. Voici les nouveautés.`,
    heading: (version) => `Nouveau dans ${version}`,
    settings: "Ouvrir les Réglages",
    close: "Continuer",
    all: "Toutes les notes de version",
  },
  en: {
    title: "OxideFox is up to date",
    subtitle: (version) => `You are now using OxideFox ${version}. Here is what's new.`,
    heading: (version) => `New in ${version}`,
    settings: "Open Settings",
    close: "Continue",
    all: "All release notes",
  },
});

/**
 * The feature version (`major.minor`) of a version string.
 * @param {unknown} version e.g. `"0.4.2"`, `"v0.4.0-preview.1"`
 * @returns {[number, number] | null}
 */
export function featureVersion(version) {
  const match = /^v?(\d+)\.(\d+)/.exec(String(version ?? ""));
  return match ? [Number(match[1]), Number(match[2])] : null;
}

/**
 * Notes for the feature releases after `previous`, up to `current`
 * (newest first). Empty for a patch update, a downgrade or unknown versions.
 * @param {unknown} previous version before the update
 * @param {unknown} current version now installed
 * @returns {typeof RELEASE_NOTES[number][]}
 */
export function notesSince(previous, current) {
  const from = featureVersion(previous);
  const to = featureVersion(current);
  if (!from || !to) return [];
  const cmp = (a, b) => a[0] - b[0] || a[1] - b[1];
  return RELEASE_NOTES.filter((note) => {
    const v = featureVersion(note.version);
    return v && cmp(v, from) > 0 && cmp(v, to) <= 0;
  });
}
