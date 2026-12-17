// @ts-check
// OxideFox help page content (`pages/help.html`, opened with F1). Plain data
// so it is testable without a DOM: sections of titled paragraphs and lists.

import { BANGS, KEYWORDS } from "./start-model.mjs";

/** `@gh` (GitHub code), `@mdn` (MDN Web Docs)…: every keyword engine. */
const KEYWORD_LIST = Object.entries(KEYWORDS)
  .map(([key, { name }]) => `@${key} (${name})`)
  .join(", ");
/** `!w`, `!yt`…: every start-page shortcut. */
const BANG_LIST = Object.keys(BANGS)
  .map((key) => `!${key}`)
  .join(" ");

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
    report: "Signaler un problème",
    reportHint: "Ouvre un ticket GitHub prérempli avec la version d'OxideFox et le système, rien d'autre ; vous relisez tout avant d'envoyer.",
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
            "Aucun onglet n'est mis en veille ni déchargé par défaut (Réglages > Mettre les onglets en veille : « Jamais ») : ce que vous avez ouvert reste ouvert. Si vous activez la veille, un onglet inutilisé libère sa mémoire, apparaît estompé et se recharge au clic ; un onglet où vous avez tapé un texte pas encore envoyé reste éveillé.",
            "Gestionnaire des tâches : Maj+Échap montre la mémoire et le processeur utilisés par chaque onglet et chaque extension ; on peut y fermer un onglet gourmand.",
            "Onglets conteneurs : clic droit sur + pour séparer cookies et connexions (travail, achats…).",
            "Changer de profil : clic droit sur un onglet > Déplacer l'onglet vers le profil ; la page s'ouvre dans l'autre profil OxideFox (avec ses propres connexions) et l'onglet se ferme ici.",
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
            "Alt+K barre de commandes OxideFox (? liste les moteurs @ et !, « @gh mots » cherche directement) · Alt+Maj+H panneau OxideFox · Ctrl+, Réglages · F1 aide",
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
            "Aucune télémétrie : OxideFox n'envoie rien à ses auteurs ni à Mozilla (rapports, études, expériences, Firefox Suggest et publicités coupés). Les connexions qui restent sont listées dans docs/PRIVACY.md.",
            "Trois niveaux (Réglages > Vie privée) : Strict par défaut (pisteurs, cookies tiers et scripts d'empreinte bloqués ; Google et GitHub restent utilisables), Équilibré (le plus compatible), Paranoïaque (résistance à l'empreinte, rien sur le disque, pas de WebRTC ni de JIT ; des connexions et des sites cassent).",
            "Global Privacy Control est toujours envoyé : les sites sont priés de ne pas vendre ni partager vos données.",
            "uBlock Origin avec les listes Maximum : publicités, pisteurs, bandeaux de cookies, widgets sociaux, nuisances, hameçonnage et la liste de votre langue. Le réseau attend que les listes soient chargées : aucune pub au premier affichage.",
            "DNS chiffré par Quad9 (bloque aussi les domaines malveillants connus). Les noms de développement (.test, .localhost, .internal, .lan, .local) restent sur le DNS du système.",
            "Rien n'est affaibli en silence : baisser une protection dans les Réglages demande confirmation et la ligne l'indique « Moins protégé que recommandé » ; « oxidefox-cli doctor » et « oxidefox-cli config diff » listent ce qui l'est.",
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
            "Un site est cassé, dans l'ordre : 1) rechargez avec Ctrl+F5 ; 2) bouclier à gauche de l'adresse > désactiver la protection renforcée pour ce site (vous seul décidez, rien n'est débloqué automatiquement) ; 3) icône uBlock Origin > mode « bloquer moins » pour ce site, ou signalez le site depuis uBlock ; 4) une fenêtre privée pour comparer. Les publicités ne sont jamais autorisées : si un site exige qu'on les voie, l'élément anti-bloqueur peut souvent être masqué avec la pipette d'uBlock.",
            "Aucun bloqueur n'est indétectable à 100 % : un site peut toujours constater qu'une publicité ne s'est pas chargée. uBlock Origin et ses listes « Quick fixes » contournent la plupart des détections ; OxideFox ne promet pas le reste.",
            "Mode sans échec : maintenez Maj en lançant OxideFox (préférences avancées mises de côté, et Gecko propose son mode dépannage sans extensions), ou « oxidefox-cli launch -- --safe-mode » pour le seul mode dépannage de Gecko.",
            "Vérifier une archive téléchargée : dans PowerShell, « Get-FileHash .\\OxideFox-…-windows-x64.zip » doit afficher la même empreinte que la ligne du fichier dans SHA256SUMS.txt (même release). Les mises à jour faites par OxideFox vérifient cette empreinte elles-mêmes.",
            "Signaler un problème : bouton en haut de cette page. Les problèmes connus sont listés dans les notes de chaque version.",
          ],
        ],
      },
      {
        id: "search",
        title: "Rechercher partout",
        body: [
          "Dans la barre d'adresse et sur la page de démarrage, un mot-clé choisit le moteur : « @gh tokio spawn », « @mdn grid », « @osv lodash ». La liste complète :",
          [KEYWORD_LIST],
          `Sur la page de démarrage, les raccourcis « ! » marchent avant ou après les mots (« !w Guadeloupe », « rust traits !gh ») : ${BANG_LIST}. La touche ? les affiche.`,
          [
            "Archives : @wb (Wayback Machine) et @ia (Internet Archive) retrouvent une page disparue.",
            "Petit web et index indépendants : @marg (Marginalia), @mojeek.",
            "Sites .onion : @onion cherche dans l'index Ahmia ; un lien .onion s'ouvre dans le Tor Browser officiel (installé à part, Réglages > Tor Browser).",
            "« !all » suivi de vos mots (page de démarrage ou barre d'adresse) ouvre la Recherche OxideFox : le web (DuckDuckGo), Wikipédia, MDN, Stack Overflow, GitHub, Hacker News et npm interrogés à la fois, une seule liste classée sans doublons, vos onglets, favoris et historique au-dessus. Vos mots ne partent que vers les sources cochées. « -mot » écarte les résultats qui le citent, « site:docs.rs » garde un seul site, « !gh tokio » ouvre directement ce site. Clavier : « / » revient à la case, ↓ ↑ (ou j k) parcourent les résultats, Échap remonte, 1 à 6 changent de filtre (gardé dans l'adresse pour le partager), une source sans réponse se relance d'un clic.",
            "Texte sélectionné : clic droit > Rechercher avec… (DuckDuckGo, Wikipédia, YouTube, OpenStreetMap, GitHub, MDN, Google).",
          ],
        ],
      },
      {
        id: "memory",
        title: "Mémoire sans décharger d'onglets",
        body: [
          "OxideFox ne ferme ni ne décharge jamais un onglet de lui-même. Pour garder la mémoire basse :",
          [
            "Réglages > Mémoire : « Économe » (par défaut) réduit les caches sans effet visible ; « Ultra-léger » (memory: extreme) réduit encore (moins de processus, isolation des sites limitée aux sites sensibles, moteur d'accessibilité coupé : à éviter avec un lecteur d'écran).",
            "Au démarrage, seuls les onglets affichés se chargent ; les autres attendent d'être ouverts, sans rien perdre.",
            "Maj+Échap (gestionnaire de tâches) montre l'onglet gourmand ; « oxidefox-cli memory » donne le total.",
            "Les sites WebGL, les éditeurs en ligne et les vidéos pèsent le plus : regroupez-les dans une fenêtre que vous fermez quand vous avez fini.",
            "uBlock Origin en mode Maximum économise souvent plus de mémoire qu'il n'en coûte, en évitant les scripts publicitaires.",
          ],
        ],
      },
      {
        id: "ai",
        title: "Agents IA supervisés",
        body: [
          "Un agent (Claude, un serveur MCP, un script) peut piloter un onglet par le démon, avec votre accord pour cet onglet et pour une durée limitée. Il voit un arbre d'accessibilité compressé, jamais vos mots de passe : les clés visibles dans la page y sont masquées.",
          [
            "Il redemande avant de taper dans un champ secret (mot de passe, jeton, clé API, carte) ou de taper quelque chose qui ressemble à une clé.",
            "Il redemande avant un clic difficile à annuler : supprimer, payer, envoyer, publier, fusionner, se déconnecter, révoquer, valider…",
            "Si la page semble contenir des instructions cachées pour les agents (injection), chaque clic et chaque saisie attendent votre accord.",
            "Chaque action peut être notée dans le journal des agents (Réglages > Journal des agents IA), sur ce PC uniquement ; le texte tapé n'y est jamais écrit, seulement sa longueur.",
          ],
          "La détection d'injection reconnaît des phrases connues et le texte caché ; elle peut être trompée. Relisez avant toute action importante.",
        ],
      },
      {
        id: "agents",
        title: "Pour les développeurs et les agents IA",
        body: [
          "Le démon OxideFox écoute sur 127.0.0.1:9477 (JSON-RPC 2.0 par WebSocket, HTTP POST /rpc ou ligne par ligne). La documentation est dans docs/API.md ; un serveur MCP est fourni dans examples/mcp.",
          "Le panneau OxideFox (Alt+Maj+H) et la barre de commandes (Alt+K) donnent accès aux 15 outils : voler un élément, extraire une charte, comparer visuellement, X-Ray accessibilité…",
          "Un site réagit mal à la touche Alt ? Clic droit sur la page > « OxideFox : activer ou couper le HUD sur ce site » : le HUD n'y charge plus que sur un raccourci ou un menu.",
          "Partage d'écran ou démo : clic droit > « OxideFox: presentation mode » masque le HUD sur toutes les pages ; le même menu le réaffiche.",
          [
            "Outils de développement : F12 ou Ctrl+Maj+I · console Ctrl+Maj+K · réseau Ctrl+Maj+E · inspecteur Ctrl+Maj+C · vue adaptative Ctrl+Maj+M · console du navigateur Ctrl+Maj+J.",
            "La console et le journal réseau sont conservés d'une navigation à l'autre, avec l'heure de chaque message.",
            "Profil séparé pour le développement : « oxidefox-cli users new Dev --preset dev » (Google reste dans le profil principal).",
            "Moteurs pour développeurs : @gh, @ghi, @grep, @sg, @mdn, @caniuse, @dd, @so, @crates, @docs, @std, @npm, @pypi, @py, @go, @docker, @dockerdocs, @osv, @cve, @rfc, @learn, @man.",
          ],
        ],
      },
      {
        id: "hud",
        title: "Outils du HUD (un par un)",
        body: [
          [
            "Barre de commandes (m11) : Alt+K, ou Ctrl+K sur localhost ; tapez quelques lettres d'un outil puis Entrée. Alt+Maj+H ouvre le panneau latéral.",
            "Voleur d'élément (m01) : Alt+clic sur un élément ; son HTML, son CSS et ses animations deviennent une demande propre pour une IA, copiée.",
            "Extracteur de compétence (m02) : depuis la barre de commandes (Alt+K) ; les couleurs, polices et espacements de la page deviennent un fichier SKILL.md, rangé dans le coffre.",
            "Erreurs de console (m03) : sur localhost, les erreurs, promesses rejetées et réponses 5xx sont dédoublonnées dans le panneau, prêtes à donner à une IA.",
            "Calque comparatif (m04) : superpose une maquette à la page, avec transparence réglable, pour vérifier un rendu au pixel.",
            "Retouche visuelle (m05) : modifiez le CSS à la souris ; chaque changement s'annule, et l'ensemble devient une demande de modification de code exacte.",
            "Mur responsive (m06) : la page en mobile, tablette et bureau côte à côte, avec défilement, souris et saisie synchronisés.",
            "Radar WebGL (m07) : mesure le rythme des images (jusqu'à 120 Hz), repère les boucles d'animation en double et affiche les shaders actifs.",
            "Réseau vers code (m08) : observe les réponses d'API de la page et en tire des interfaces TypeScript, des schémas Zod et un faux serveur Rust.",
            "Coffre (m09) : compétences, règles et extraits réutilisables ; panneau latéral > Coffre pour en créer, modifier, épingler ou supprimer ; export en fichiers SKILL.md dans les Réglages.",
            "Pilote d'onglet (m10) : un agent IA agit dans un onglet, sous surveillance ; par défaut chaque action demande votre accord (règles par site dans les réglages) et tout est journalisé.",
            "Rayons X anti-« slop » (m12) : Alt+X ; une note sur 100 (contraste WCAG, décalages de mise en page, cibles tactiles, motifs d'interface générés à la chaîne).",
            "Espaces Git (m13) : regroupe les onglets par dépôt Git, repère les serveurs de développement locaux et sépare les cookies de chaque espace.",
            "Arsenal de test (m14) : depuis la barre de commandes (Alt+K), remplit le formulaire actif avec des données de test reproductibles ; aussi inspecteur JWT et cookies, générateur UUIDv7/ULID, convertisseur HEX↔OKLCH.",
            "Mode zen (m15) : Alt+Maj+Z ; plein écran sans bordure et onglets verticaux.",
          ],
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
            "Mémoire : l'objectif est de rester sous 1 Go avec 20 onglets, mais ce n'est pas garanti ; certains sites (WebGL, éditeurs, vidéos) en demandent beaucoup plus.",
            "Détection des injections pour agents IA : des phrases connues en cinq langues et le texte caché ; un texte reformulé peut passer. Dans le doute, l'agent demande, mais ne lui confiez rien d'irréversible sans relire.",
            "Aucun navigateur n'empêche tout pistage ni tous les logiciels malveillants : OxideFox réduit beaucoup l'exposition, il ne la supprime pas.",
            "Tor n'est pas intégré : les adresses .onion s'ouvrent dans le Tor Browser officiel, installé à part, seul à offrir une vraie protection d'anonymat.",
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
    report: "Report a problem",
    reportHint: "Opens a pre-filled GitHub issue with the OxideFox version and the system, nothing else; you read everything before sending.",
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
            "No tab is put to sleep or unloaded by default (Settings > Put tabs to sleep: \"Never\"): what you opened stays open. If you turn sleeping on, an unused tab frees its memory, looks dimmed and reloads when clicked; a tab where you typed something not yet sent stays awake.",
            "Task manager: Shift+Esc shows the memory and CPU each tab and extension uses; you can close a greedy tab from there.",
            "Container tabs: right-click + to keep cookies and logins apart (work, shopping…).",
            "Another profile: right-click a tab > Move tab to profile; the page opens in that OxideFox profile (with its own sign-ins) and the tab closes here.",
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
            "Alt+K OxideFox command bar (? lists the @ and ! engines, “@gh words” searches directly) · Alt+Shift+H OxideFox panel · Ctrl+, settings · F1 help",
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
            "No telemetry: OxideFox sends nothing to its authors or to Mozilla (reports, studies, experiments, Firefox Suggest and ads are off). The connections that remain are listed in docs/PRIVACY.md.",
            "Three levels (Settings > Privacy): Strict by default (trackers, third-party cookies and fingerprinting scripts blocked; Google and GitHub still work), Balanced (the most compatible), Paranoid (fingerprinting resistance, nothing on disk, no WebRTC or JIT; sign-ins and sites break).",
            "Global Privacy Control is always sent: sites are asked not to sell or share your data.",
            "uBlock Origin with the Maximum lists: ads, trackers, cookie notices, social widgets, annoyances, phishing and your language's list. The network waits for the lists to load: no ad slips through on the first page.",
            "DNS encrypted by Quad9 (which also blocks known malicious domains). Development names (.test, .localhost, .internal, .lan, .local) stay on the system DNS.",
            "Nothing is lowered silently: lowering a protection in Settings asks first and the row then says \"Less protected than recommended\"; \"oxidefox-cli doctor\" and \"oxidefox-cli config diff\" list what is.",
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
            "A site breaks, in order: 1) reload with Ctrl+F5; 2) the shield left of the address > turn enhanced protection off for this site (only you decide; nothing is unblocked automatically); 3) the uBlock Origin icon > \"block less\" for this site, or report the site from uBlock; 4) a private window to compare. Ads are never allowed: when a site demands them, uBlock's element picker can often hide the anti-blocker wall.",
            "No blocker is 100% undetectable: a site can always notice that an ad did not load. uBlock Origin and its \"Quick fixes\" list get around most detection; OxideFox does not promise the rest.",
            "Safe mode: hold Shift while starting OxideFox (advanced prefs left out, and Gecko offers its troubleshoot mode without extensions), or \"oxidefox-cli launch -- --safe-mode\" for Gecko's troubleshoot mode alone.",
            "Check a downloaded archive: in PowerShell, \"Get-FileHash .\\OxideFox-…-windows-x64.zip\" must print the same hash as the file's line in SHA256SUMS.txt (same release). Updates made by OxideFox check that hash themselves.",
            "Report a problem: the button at the top of this page. Known problems are listed in every release's notes.",
          ],
        ],
      },
      {
        id: "search",
        title: "Search everywhere",
        body: [
          "In the address bar and on the start page, a keyword picks the engine: \"@gh tokio spawn\", \"@mdn grid\", \"@osv lodash\". The full list:",
          [KEYWORD_LIST],
          `On the start page, "!" shortcuts work before or after the words ("!we Guadeloupe", "rust traits !gh"): ${BANG_LIST}. Press ? to see them.`,
          [
            "Archives: @wb (Wayback Machine) and @ia (Internet Archive) find a page that is gone.",
            "The small web and independent indexes: @marg (Marginalia), @mojeek.",
            ".onion sites: @onion searches the Ahmia index; a .onion link opens in the official Tor Browser (installed separately, Settings > Tor Browser).",
            "“!all” followed by your words (start page or address bar) opens OxideFox Search: the web (DuckDuckGo), Wikipedia, MDN, Stack Overflow, GitHub, Hacker News and npm asked at once, one ranked list without duplicates, your tabs, bookmarks and history above it. Your words go only to the sources you tick. “-word” leaves out the results that mention it, “site:docs.rs” keeps one site, “!gh tokio” opens that site directly. Keyboard: “/” goes back to the box, ↓ ↑ (or j k) walk the results, Escape goes back up, 1 to 6 pick a filter (kept in the address to share it), a source that did not answer is asked again with a click.",
            "Selected text: right-click > Search with… (DuckDuckGo, Wikipedia, YouTube, OpenStreetMap, GitHub, MDN, Google).",
          ],
        ],
      },
      {
        id: "memory",
        title: "Memory without unloading tabs",
        body: [
          "OxideFox never closes or unloads a tab on its own. To keep memory low:",
          [
            "Settings > Memory: \"Saver\" (the default) trims caches with no visible effect; \"Ultra-light\" (memory: extreme) trims more (fewer processes, site isolation for sensitive sites only, accessibility engine off: avoid it with a screen reader).",
            "At start-up only the tabs on screen load; the others wait until opened, losing nothing.",
            "Shift+Esc (task manager) shows the greedy tab; \"oxidefox-cli memory\" gives the total.",
            "WebGL sites, online editors and video weigh the most: keep them in a window you close when done.",
            "uBlock Origin with the Maximum lists often saves more memory than it costs, by keeping ad scripts out.",
          ],
        ],
      },
      {
        id: "ai",
        title: "Supervised AI agents",
        body: [
          "An agent (Claude, an MCP server, a script) can drive a tab through the daemon, with your consent for that tab and for a limited time. It sees a compressed accessibility tree, never your passwords: keys shown on the page are redacted.",
          [
            "It asks again before typing into a secret field (password, token, API key, card) or typing anything that looks like a key.",
            "It asks again before a hard-to-undo click: delete, pay, send, publish, merge, sign out, revoke, submit…",
            "If the page seems to hold instructions hidden for agents (an injection), every click and every keystroke waits for you.",
            "Each action can be recorded in the agent log (Settings > AI agent log), on this PC only; typed text is never written there, only its length.",
          ],
          "Injection detection recognises known phrases and hidden text; it can be fooled. Check before anything important.",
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
          [
            "Developer tools: F12 or Ctrl+Shift+I · console Ctrl+Shift+K · network Ctrl+Shift+E · inspector Ctrl+Shift+C · responsive design Ctrl+Shift+M · browser console Ctrl+Shift+J.",
            "The console and the network log are kept across navigations, with a time on each message.",
            "A separate profile for development: \"oxidefox-cli users new Dev --preset dev\" (Google stays in the main profile).",
            "Engines for developers: @gh, @ghi, @grep, @sg, @mdn, @caniuse, @dd, @so, @crates, @docs, @std, @npm, @pypi, @py, @go, @docker, @dockerdocs, @osv, @cve, @rfc, @learn, @man.",
          ],
        ],
      },
      {
        id: "hud",
        title: "HUD tools (one by one)",
        body: [
          [
            "Command bar (m11): Alt+K, or Ctrl+K on localhost; type a few letters of a tool, then Enter. Alt+Shift+H opens the sidebar.",
            "Element stealer (m01): Alt+click an element; its HTML, CSS and motion become a clean AI prompt, copied.",
            "Skill extractor (m02): from the command bar (Alt+K); the page's colours, fonts and spacing become a SKILL.md file, kept in the vault.",
            "Console errors (m03): on localhost, errors, rejected promises and 5xx responses are deduplicated in the panel, ready for an AI.",
            "Onion skin (m04): lays a mock-up over the page, with adjustable opacity, to check a rendering pixel by pixel.",
            "Visual tweaker (m05): edit CSS with the mouse; every change can be undone, and the whole becomes an exact code-change prompt.",
            "Responsive wall (m06): the page as phone, tablet and desktop side by side, with scrolling, pointer and typing kept in sync.",
            "WebGL radar (m07): profiles frame timing (up to 120 Hz), spots duplicate animation loops and dumps the live shaders.",
            "Network to code (m08): watches the page's API responses and generates TypeScript interfaces, Zod schemas and a Rust mock.",
            "Vault (m09): reusable skills, rules and snippets; sidebar > Vault to create, edit, pin or delete them; export as SKILL.md files in Settings.",
            "Tab pilot (m10): an AI agent acts in a tab, under supervision; by default every action asks for your approval (per-site rules in Settings) and everything is logged.",
            "Anti-slop X-ray (m12): Alt+X; a score out of 100 (WCAG contrast, layout shifts, tap targets, mass-produced interface patterns).",
            "Git workspaces (m13): groups tabs by Git repository, spots local dev servers and keeps each workspace's cookies apart.",
            "Test armory (m14): from the command bar (Alt+K), fills the focused form with reproducible test data; also a JWT and cookie inspector, a UUIDv7/ULID generator and a HEX↔OKLCH converter.",
            "Zen mode (m15): Alt+Shift+Z; borderless full screen and vertical tabs.",
          ],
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
            "Memory: the goal is under 1 GB with 20 tabs, but it is not guaranteed; some sites (WebGL, editors, video) need much more.",
            "Prompt-injection detection for AI agents: known phrases in five languages and hidden text; reworded text can get through. When in doubt the agent asks, but do not hand it anything irreversible without checking.",
            "No browser stops all tracking or all malware: OxideFox greatly reduces exposure, it does not remove it.",
            "Tor is not built in: .onion addresses open in the official Tor Browser, installed separately, the only one that gives real anonymity.",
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

/** Where problems are reported. */
export const ISSUES_URL = "https://github.com/Pineapple-Dev-s/oxidefox/issues/new";

/**
 * A pre-filled "new issue" link: the OxideFox version, the engine version
 * and the operating system family, nothing else (no address, no tab, no
 * setting); the user reads and completes it on GitHub before sending.
 * @param {{ version?: string, engine?: string, os?: string, lang?: string }} facts
 * @returns {string}
 */
export function reportUrl(facts = {}) {
  const fr = facts.lang === "fr";
  const clean = (value) =>
    String(value ?? "")
      .replace(/[^\w .()-]/g, "")
      .slice(0, 40) || "?";
  const body = [
    fr ? "**Ce qui se passe :**" : "**What happens:**",
    "",
    fr ? "**Ce qui devrait se passer :**" : "**What should happen:**",
    "",
    fr ? "**Étapes :**" : "**Steps:**",
    "1. ",
    "",
    `OxideFox ${clean(facts.version)} · Gecko ${clean(facts.engine)} · ${clean(facts.os)}`,
  ].join("\n");
  const params = new URLSearchParams({ title: "", body, labels: "bug" });
  return `${ISSUES_URL}?${params.toString()}`;
}

/**
 * The operating system family from a user agent (Windows, macOS, Linux).
 * @param {string} userAgent
 * @returns {string}
 */
export function osFamily(userAgent) {
  const ua = String(userAgent ?? "");
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macOS";
  if (/Linux|X11/i.test(ua)) return "Linux";
  return "other";
}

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
