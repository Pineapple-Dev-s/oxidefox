// OxideFox help page content (`pages/help.html`, opened with F1). Plain data
// so it is testable without a DOM: sections of titled paragraphs and lists.

/**
 * @typedef {{ title: string, id: string, body: Array<string | string[]> }} HelpSection
 * A string is a paragraph; an array of strings is a bulleted list.
 */

/** Help sections per language. */
export const HELP = Object.freeze({
  fr: {
    title: "Aide d'OxideFox",
    subtitle: "Tout ce qu'il faut savoir, sans connexion : cette page est dans le navigateur.",
    search: "Rechercher dans l'aide",
    noMatch: "Aucune section ne correspond.",
    sections: [
      {
        id: "start",
        title: "Bien démarrer",
        body: [
          "OxideFox est un navigateur complet : le moteur Gecko (celui de Firefox) est inclus, rien d'autre à installer.",
          [
            "Windows : extrayez TOUT le .zip (clic droit > Extraire tout…), puis double-cliquez sur OxideFox.exe.",
            "Au premier lancement, la page d'accueil vous fait choisir le thème, la couleur, le moteur de recherche et propose d'être le navigateur par défaut.",
            "Les Réglages OxideFox : Ctrl+, ou le bouton Réglages de la page de démarrage.",
            "Cette aide : F1.",
          ],
        ],
      },
      {
        id: "import",
        title: "Venir de Chrome, Edge ou Firefox",
        body: [
          "Menu ≡ > Favoris > Gérer les favoris > Importation et sauvegarde > Importer des données d'un autre navigateur : favoris, historique et mots de passe de Chrome, Edge, Brave, Opera ou Firefox.",
          "Depuis un profil Firefox : fermez Firefox et OxideFox, puis lancez « oxidefox-cli import-firefox » (favoris, historique, mots de passe, cookies, formulaires).",
          "Les extensions Firefox s'installent normalement depuis addons.mozilla.org ; un fichier .xpi s'installe en le glissant sur la fenêtre.",
        ],
      },
      {
        id: "tabs",
        title: "Onglets",
        body: [
          [
            "Groupes d'onglets : clic droit sur un onglet > Ajouter à un nouveau groupe (nom et couleur).",
            "Aperçu : survolez un onglet. Recherche dans les onglets ouverts : tapez % puis un mot dans la barre d'adresse.",
            "Écran partagé (selon la version du moteur) : clic droit sur un onglet > Ouvrir en vue partagée.",
            "Clic droit sur un onglet > Dupliquer, Épingler, Couper le son, ou « OxideFox : fermer les onglets en double ».",
            "Glissez un onglet hors de la fenêtre pour en faire une nouvelle fenêtre.",
            "Onglets en veille : après 30 minutes sans usage (réglable), un onglet libère sa mémoire ; il apparaît estompé et se recharge au clic. Un onglet où vous avez tapé un texte pas encore envoyé reste éveillé.",
            "Gestionnaire des tâches : Maj+Échap montre la mémoire et le processeur utilisés par chaque onglet et chaque extension ; on peut y fermer un onglet gourmand.",
            "Onglets conteneurs : clic droit sur + pour séparer cookies et connexions (travail, achats…).",
          ],
        ],
      },
      {
        id: "keys",
        title: "Raccourcis utiles",
        body: [
          [
            "Ctrl+T nouvel onglet · Ctrl+W fermer · Ctrl+Maj+T rouvrir l'onglet fermé · Ctrl+Maj+P fenêtre privée (teintée de violet)",
            "Alt+Maj+D dupliquer l'onglet · Ctrl+M couper le son · « % » puis des mots dans la barre d'adresse : chercher parmi les onglets ouverts · Maj+Échap : gestionnaire de tâches",
            "Ctrl+L barre d'adresse · Ctrl+F chercher dans la page · Ctrl+D ajouter aux favoris",
            "Ctrl+Maj+S capture d'écran (page entière possible) · F9 mode lecture · F11 plein écran",
            "Ctrl+Maj+] Picture-in-Picture · Ctrl+molette ou Ctrl+/− zoom (mémorisé par site)",
            "Clic du milieu sur un lien : nouvel onglet en arrière-plan · clic du milieu dans la page : défilement automatique",
            "Alt+K barre de commandes OxideFox · Alt+Maj+H panneau OxideFox · Ctrl+, Réglages · F1 aide",
            "? sur la page de démarrage : la liste complète",
          ],
        ],
      },
      {
        id: "reading",
        title: "Lecture, PDF et médias",
        body: [
          [
            "Mode lecture (F9) : police, taille, largeur et thème réglables ; lecture à voix haute sur l'ordinateur. Il ne garde que le texte et les images de l'article.",
            "Mode Zen (Alt+Shift+Z) : plein écran sans barres, avec un minuteur de 25 minutes de concentration suivi de 5 minutes de pause (une notification à chaque étape).",
            "PDF : surligner, dessiner, écrire, ajouter une image ou une signature, puis enregistrer.",
            "Traduction des pages sur l'ordinateur (rien n'est envoyé) quand une page est dans une autre langue.",
            "Lecture automatique : muette jusqu'au clic par défaut ; exception par site dans le panneau du cadenas.",
            "Les touches multimédia du clavier contrôlent la vidéo ou la musique en cours.",
          ],
        ],
      },
      {
        id: "privacy",
        title: "Vie privée et sécurité",
        body: [
          [
            "Zéro télémétrie : aucune donnée n'est envoyée à OxideFox ni à Mozilla.",
            "Pisteurs bloqués et cookies isolés par site ; uBlock Origin installé au démarrage (réglable).",
            "Mode HTTPS uniquement : les sites non chiffrés demandent confirmation ; exception par site dans le panneau du cadenas.",
            "Protection contre les sites dangereux : listes vérifiées sur l'ordinateur.",
            "Liens nettoyés des paramètres de pistage ; clic droit > Copier le lien nettoyé.",
            "Mots de passe : générateur sur les formulaires d'inscription ; mot de passe principal dans about:preferences#privacy pour verrouiller le profil.",
            "Autorisations (caméra, micro, position, notifications) : about:preferences#privacy > Autorisations, ou le cadenas de chaque site.",
          ],
        ],
      },
      {
        id: "extensions",
        title: "Extensions recommandées",
        body: [
          "Toutes les extensions Firefox fonctionnent (addons.mozilla.org). Chacune consomme de la mémoire : gardez celles qui servent.",
          [
            "uBlock Origin — publicités et pisteurs bloqués ; installé d'office (Réglages > Navigation > Bloqueur de publicités) ; il active de lui-même la liste française quand OxideFox est en français.",
            "Bitwarden — gestionnaire de mots de passe libre, synchronisé entre vos appareils (addons.mozilla.org/firefox/addon/bitwarden-password-manager).",
            "Dark Reader — thème sombre sur tous les sites (addons.mozilla.org/firefox/addon/darkreader) ; Réglages > Thème des sites suffit souvent.",
            "SponsorBlock — saute les passages sponsorisés des vidéos YouTube (addons.mozilla.org/firefox/addon/sponsorblock).",
            "Firefox Multi-Account Containers — travail et perso séparés dans le même profil (addons.mozilla.org/firefox/addon/multi-account-containers).",
          ],
        ],
      },
      {
        id: "data",
        title: "Où sont mes données ?",
        body: [
          "Windows : %LOCALAPPDATA%\\OxideFox — profile\\ (favoris, mots de passe, historique), config.json (réglages), backups\\ (sauvegardes), launch.log (journal).",
          "Supprimer le dossier du programme ne supprime pas vos données. Une sauvegarde du profil est faite chaque semaine et avant chaque mise à jour du moteur (Réglages > Sauvegardes du profil).",
          "Les favoris sont aussi copiés en HTML (bookmarks.html dans le profil) à chaque fermeture.",
          "Historique jour par jour : Ctrl+Maj+H (Aujourd'hui, Hier, 7 derniers jours…). Clic droit sur une page > « Oublier ce site » efface en une fois son historique, ses cookies et ses données.",
          "Effacer une période : Ctrl+Maj+Suppr (dernière heure, 2 heures, 4 heures, aujourd'hui ou tout), téléchargements compris.",
          "Hors connexion : Alt > Fichier > Travailler hors connexion affiche les pages déjà visitées depuis le cache, sans réseau ; même menu pour revenir en ligne.",
          "Si le moteur plante en cours de route, OxideFox le relance tout seul (deux fois au plus en dix minutes) et propose de restaurer les onglets.",
          "Après un plantage, OxideFox rouvre vos onglets (réglage « Rouvrir les onglets au démarrage ») ; si cela se répète, il affiche la liste des onglets pour cocher ceux à rouvrir.",
        ],
      },
      {
        id: "trouble",
        title: "Dépannage",
        body: [
          [
            "Une fenêtre noire s'ouvre et se ferme (0.6.0) : supprimez l'ancien dossier et extrayez la dernière version.",
            "« Ouvert depuis l'intérieur du .zip » : extrayez toute l'archive, puis lancez OxideFox.exe depuis le dossier extrait.",
            "« Windows a protégé votre ordinateur » : Informations complémentaires > Exécuter quand même (les préversions ne sont pas encore signées).",
            "OxideFox ne démarre pas : ouvrez un terminal dans le dossier et lancez « oxidefox-cli doctor », puis « oxidefox-cli logs ».",
            "« Daemon hors ligne » sur la page de démarrage : OxideFox a démarré mais le HUD ne joint pas son démon. Fermez et rouvrez OxideFox ; si cela dure, « oxidefox-cli doctor » vérifie le port (daemon_port) et « oxidefox-cli logs » affiche la fin du journal launch.log.",
            "Un site ne marche pas : essayez le bouclier de la barre d'adresse (protection renforcée) ou uBlock Origin (désactiver pour ce site).",
            "Mode sans échec : maintenez Maj en lançant OxideFox (préférences avancées mises de côté, et Gecko propose son mode dépannage sans extensions), ou « oxidefox-cli launch -- --safe-mode » pour le seul mode dépannage de Gecko.",
          ],
        ],
      },
      {
        id: "agents",
        title: "Pour les développeurs et les agents IA",
        body: [
          "Le démon OxideFox écoute sur 127.0.0.1:9477 (JSON-RPC 2.0 par WebSocket, HTTP POST /rpc ou ligne par ligne). La documentation est dans docs/API.md ; un serveur MCP est fourni dans examples/mcp.",
          "Le panneau OxideFox (Alt+Maj+H) et la barre de commandes (Alt+K) donnent accès aux 15 outils : voler un élément, extraire une charte, comparer visuellement, X-Ray accessibilité…",
          "Un site réagit mal à la touche Alt ? Clic droit sur la page > « OxideFox: turn the HUD off or on for this site » : le HUD n'y charge plus que sur un raccourci ou un menu.",
          "Partage d'écran ou démo : clic droit > « OxideFox: presentation mode » masque le HUD sur toutes les pages ; le même menu le réaffiche.",
        ],
      },
      {
        id: "limits",
        title: "Limites connues",
        body: [
          [
            "Préversion : les exécutables ne sont pas encore signés (avertissement SmartScreen).",
            "Pas de synchronisation entre appareils : exportez les réglages (Réglages > Exporter) et utilisez les sauvegardes.",
            "macOS : seul le lanceur est fourni ; il utilise un Firefox installé.",
          ],
        ],
      },
      {
        id: "credits",
        title: "Remerciements et licences",
        body: [
          "OxideFox est sous licence MPL-2.0. Il s'appuie sur le moteur Gecko de Mozilla (MPL-2.0, édition non marquée) et installe uBlock Origin de Raymond Hill (GPL-3.0). La liste complète est dans THIRD-PARTY.md.",
        ],
      },
    ],
  },
  en: {
    title: "OxideFox help",
    subtitle: "Everything you need, offline: this page lives in the browser.",
    search: "Search the help",
    noMatch: "No section matches.",
    sections: [
      {
        id: "start",
        title: "Getting started",
        body: [
          "OxideFox is a complete browser: the Gecko engine (Firefox's) is included, nothing else to install.",
          [
            "Windows: extract the WHOLE .zip (right-click > Extract All…), then double-click OxideFox.exe.",
            "On first start, the welcome page lets you pick the theme, colour and search engine, and offers to become the default browser.",
            "OxideFox settings: Ctrl+, or the Settings button on the start page.",
            "This help: F1.",
          ],
        ],
      },
      {
        id: "import",
        title: "Coming from Chrome, Edge or Firefox",
        body: [
          "Menu ≡ > Bookmarks > Manage bookmarks > Import and Backup > Import Data from Another Browser: bookmarks, history and passwords from Chrome, Edge, Brave, Opera or Firefox.",
          "From a Firefox profile: close Firefox and OxideFox, then run \"oxidefox-cli import-firefox\" (bookmarks, history, passwords, cookies, form data).",
          "Firefox extensions install as usual from addons.mozilla.org; drop an .xpi file on the window to install it.",
        ],
      },
      {
        id: "tabs",
        title: "Tabs",
        body: [
          [
            "Tab groups: right-click a tab > Add Tab to New Group (name and colour).",
            "Preview: hover a tab. Search open tabs: type % and a word in the address bar.",
            "Split view (depending on the engine version): right-click a tab > Open in split view.",
            "Right-click a tab > Duplicate, Pin, Mute, or \"OxideFox: close duplicate tabs\".",
            "Drag a tab out of the window to make it a new window.",
            "Sleeping tabs: after 30 minutes unused (adjustable), a tab frees its memory; it looks dimmed and reloads when clicked. A tab where you typed something not yet sent stays awake.",
            "Task manager: Shift+Esc shows the memory and CPU each tab and extension uses; you can close a greedy tab from there.",
            "Container tabs: right-click + to keep cookies and logins apart (work, shopping…).",
          ],
        ],
      },
      {
        id: "keys",
        title: "Useful shortcuts",
        body: [
          [
            "Ctrl+T new tab · Ctrl+W close · Ctrl+Shift+T reopen closed tab · Ctrl+Shift+P private window (tinted purple)",
            "Alt+Shift+D duplicate the tab · Ctrl+M mute it · \"%\" then words in the address bar: search the open tabs · Shift+Esc: task manager",
            "Ctrl+L address bar · Ctrl+F find in page · Ctrl+D bookmark",
            "Ctrl+Shift+S screenshot (full page possible) · F9 reader view · F11 full screen",
            "Ctrl+Shift+] Picture-in-Picture · Ctrl+wheel or Ctrl+/− zoom (remembered per site)",
            "Middle-click a link: new background tab · middle-click in a page: autoscroll",
            "Alt+K OxideFox command bar · Alt+Shift+H OxideFox panel · Ctrl+, settings · F1 help",
            "? on the start page: the full list",
          ],
        ],
      },
      {
        id: "reading",
        title: "Reading, PDF and media",
        body: [
          [
            "Reader view (F9): font, size, width and theme; read-aloud on the computer. It keeps only the article's text and images.",
            "Zen mode (Alt+Shift+Z): full screen without bars, with a 25-minute focus timer followed by a 5-minute break (a notification at each step).",
            "PDF: highlight, draw, write, add an image or a signature, then save.",
            "On-device page translation (nothing is sent) when a page is in another language.",
            "Autoplay: silent until clicked by default; per-site exception in the padlock panel.",
            "Keyboard media keys control the video or music playing.",
          ],
        ],
      },
      {
        id: "privacy",
        title: "Privacy and security",
        body: [
          [
            "Zero telemetry: nothing is sent to OxideFox or Mozilla.",
            "Trackers blocked and cookies isolated per site; uBlock Origin installed at start (adjustable).",
            "HTTPS-Only mode: unencrypted sites ask first; per-site exception in the padlock panel.",
            "Dangerous site protection: lists checked on the computer.",
            "Links cleaned of tracking parameters; right-click > Copy Clean Link.",
            "Passwords: generator on sign-up forms; a primary password in about:preferences#privacy locks the profile.",
            "Permissions (camera, microphone, location, notifications): about:preferences#privacy > Permissions, or each site's padlock.",
          ],
        ],
      },
      {
        id: "extensions",
        title: "Recommended extensions",
        body: [
          "Every Firefox extension works (addons.mozilla.org). Each one uses memory: keep the ones you need.",
          [
            "uBlock Origin — ads and trackers blocked; installed by default (Settings > Browsing > Ad blocker); it turns on the regional list of the browser language by itself.",
            "Bitwarden — free password manager, synced across your devices (addons.mozilla.org/firefox/addon/bitwarden-password-manager).",
            "Dark Reader — a dark theme on every site (addons.mozilla.org/firefox/addon/darkreader); Settings > Website theme is often enough.",
            "SponsorBlock — skips sponsored segments in YouTube videos (addons.mozilla.org/firefox/addon/sponsorblock).",
            "Firefox Multi-Account Containers — work and personal kept apart in one profile (addons.mozilla.org/firefox/addon/multi-account-containers).",
          ],
        ],
      },
      {
        id: "data",
        title: "Where is my data?",
        body: [
          "Windows: %LOCALAPPDATA%\\OxideFox — profile\\ (bookmarks, passwords, history), config.json (settings), backups\\, launch.log.",
          "Deleting the program folder keeps your data. The profile is backed up every week and before every engine update (Settings > Profile backups).",
          "Bookmarks are also copied as HTML (bookmarks.html in the profile) on every exit.",
          "History day by day: Ctrl+Shift+H (Today, Yesterday, Last 7 days…). Right-click a page > \"Forget About This Site\" erases its history, cookies and data at once.",
          "Clear a time range: Ctrl+Shift+Del (last hour, 2 hours, 4 hours, today or everything), downloads included.",
          "Offline: Alt > File > Work Offline shows pages you already visited from the cache, without the network; the same menu goes back online.",
          "If the engine crashes mid-session, OxideFox starts it again by itself (at most twice in ten minutes) and offers to restore the tabs.",
          "After a crash, OxideFox reopens your tabs (setting \"Reopen tabs at start\"); if it happens again, it lists the tabs so you can tick the ones to reopen.",
        ],
      },
      {
        id: "trouble",
        title: "Troubleshooting",
        body: [
          [
            "A black window opens and closes (0.6.0): delete the old folder and extract the latest release.",
            "\"Opened from inside the .zip\": extract the whole archive, then run OxideFox.exe from the extracted folder.",
            "\"Windows protected your PC\": More info > Run anyway (previews are not code-signed yet).",
            "OxideFox does not start: open a terminal in the folder and run \"oxidefox-cli doctor\", then \"oxidefox-cli logs\".",
            "\"Daemon offline\" on the start page: OxideFox started but the HUD cannot reach its daemon. Close and reopen OxideFox; if it persists, \"oxidefox-cli doctor\" checks the port (daemon_port) and \"oxidefox-cli logs\" shows the end of launch.log.",
            "A site breaks: try the shield in the address bar (enhanced protection) or uBlock Origin (disable for this site).",
            "Safe mode: hold Shift while starting OxideFox (advanced prefs left out, and Gecko offers its troubleshoot mode without extensions), or \"oxidefox-cli launch -- --safe-mode\" for Gecko's troubleshoot mode alone.",
          ],
        ],
      },
      {
        id: "agents",
        title: "For developers and AI agents",
        body: [
          "The OxideFox daemon listens on 127.0.0.1:9477 (JSON-RPC 2.0 over WebSocket, HTTP POST /rpc or line by line). See docs/API.md; an MCP server ships in examples/mcp.",
          "The OxideFox panel (Alt+Shift+H) and command bar (Alt+K) reach the 15 tools: steal an element, extract a design skill, visual diff, accessibility X-Ray…",
          "A site misbehaves with the Alt key? Right-click the page > \"OxideFox: turn the HUD off or on for this site\": the HUD then loads there only from a shortcut or a menu.",
          "Screen sharing or a demo? Right-click > \"OxideFox: presentation mode\" hides the HUD on every page; the same menu shows it again.",
        ],
      },
      {
        id: "limits",
        title: "Known limits",
        body: [
          [
            "Preview: the executables are not code-signed yet (SmartScreen warning).",
            "No sync between devices: export the settings (Settings > Export) and use the backups.",
            "macOS: only the launcher ships; it uses an installed Firefox.",
          ],
        ],
      },
      {
        id: "credits",
        title: "Credits and licences",
        body: [
          "OxideFox is MPL-2.0. It builds on Mozilla's Gecko engine (MPL-2.0, unbranded edition) and installs Raymond Hill's uBlock Origin (GPL-3.0). The full list is in THIRD-PARTY.md.",
        ],
      },
    ],
  },
});

/**
 * The sections matching `query` (every word, accent- and case-insensitive),
 * or all of them for an empty query.
 * @param {HelpSection[]} sections
 * @param {string} query
 * @returns {HelpSection[]}
 */
export function filterHelp(sections, query) {
  const fold = (text) =>
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return sections;
  return sections.filter((section) => {
    const text = fold([section.title, ...section.body.flat()].join(" "));
    return words.every((word) => text.includes(word));
  });
}
