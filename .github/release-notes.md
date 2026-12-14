## Télécharger (FR)

| Système | Fichier | Contenu |
|---|---|---|
| **Windows 10/11 (x64)** | `OxideFox-…-windows-x64-setup.exe` | **installateur** : navigateur complet, pour vous seul, sans droits administrateur |
| Windows 10/11 (x64), portable | `OxideFox-…-windows-x64.zip` | **navigateur complet** (moteur inclus), sans installation |
| Linux (x64) | `OxideFox-…-linux-x64.tar.gz` | **navigateur complet** (moteur inclus) |
| macOS (Apple Silicon) | `OxideFox-…-macos-arm64.tar.gz` | lanceur, nécessite Firefox |
| Extension seule | `oxidefox-hud-….xpi` | le HUD |

**Windows :** lancez **`OxideFox-…-setup.exe`** : OxideFox s'installe pour vous seul dans `%LOCALAPPDATA%\Programs\OxideFox`, avec un raccourci dans le menu Démarrer, et se désinstalle depuis « Applications installées ». Ou bien extrayez **tout** le `.zip` et double-cliquez sur **`OxideFox.exe`**. Dans les deux cas, pas besoin d'installer Firefox.

> **Corrigé dans 0.6.1 :** jusqu'à la 0.6.0, une fenêtre noire (cmd) s'ouvrait puis se fermait au lieu du navigateur. L'outil en ligne de commande `oxidefox.exe` portait le même nom que `OxideFox.exe` pour Windows (qui ignore les majuscules) et l'écrasait. Il s'appelle maintenant `oxidefox-cli.exe`. Supprimez l'ancien dossier et extrayez la nouvelle archive.

L'archive contient le navigateur entier :
- le moteur **Gecko**, l'édition officielle *non marquée* de Mozilla, renommée OxideFox ;
- le daemon Rust, qui tourne dans le même processus ;
- le panneau OxideFox (HUD).

Le profil est séparé de tout autre navigateur. Il se trouve dans `%LOCALAPPDATA%\OxideFox\profile`, avec un journal dans `%LOCALAPPDATA%\OxideFox\launch.log`.

**Nouveau dans 0.13 — nouveau look « Spaces », installateur Windows :**
- **Nouveau look « Spaces »**, dans l'esprit d'Arc et de Zen : la fenêtre est un dégradé doux tiré de votre couleur d'accent et la page flotte dessus comme une carte arrondie ; onglets verticaux en cartes, barre d'adresse en pilule. Nouvelles palettes *Nocturne* (sombre) et *Papier* (claire), polices Inter et Instrument Serif incluses (jamais téléchargées). La page de démarrage, les Réglages, la page d'accueil, les pages d'outils et le HUD suivent.
- **Installateur Windows** (`OxideFox-…-windows-x64-setup.exe`) : pour vous seul, sans droits administrateur, raccourci dans le menu Démarrer (et sur le bureau si vous le cochez), désinstallation depuis « Applications installées ». Vos profils restent dans `%LOCALAPPDATA%\OxideFox`. Avant chaque publication, la CI l'installe, le démarre à sec et le désinstalle. Le `.zip` portable reste disponible.
- **Vérifications en moins de 2 minutes** : chaque tâche de la CI, du labo mémoire, de la publication et du contrôle des sites populaires tient en moins de 2 minutes, car elles tournent côte à côte. Seule exception, dite franchement : la compilation du moteur depuis les sources de Mozilla (2 à 3 heures), pas encore utilisée par les versions publiées.
- **Signature prête, pas encore active** : `docs/SIGNING.md` explique comment vérifier un téléchargement et passer l'avertissement SmartScreen.
- Toujours vrai : une installation existante garde ses réglages.

**Nouveau dans 0.12 — mémoire mesurée face à Brave, uBlock Origin Lite :**
- **Windows rend la mémoire des onglets en arrière-plan** (niveaux *Économe* et *Ultra-léger*) : Gecko met ces processus en priorité basse mais ne vidait jamais leur mémoire vive, contrairement à Chromium. Le lanceur le fait maintenant après 30 s, et aussi pour le processus d'uBlock Origin quand il se repose depuis une minute. Jamais l'onglet actif ni le navigateur lui-même.
- **uBlock Origin Lite au choix** : `oxidefox config set blocker lite` ou Réglages › Navigation › Listes de blocage. Environ 60 Mo de moins, mais il bloque moins (pas de filtrage dynamique) ; uBlock Origin et vos filtres sont alors supprimés (les Réglages le demandent avant). *Maximum* reste le défaut.
- **Mesuré honnêtement contre Brave** (labo mémoire de la CI, même machine, trois passages) : OxideFox est plus léger quand on navigue de lien en lien (0,78 × sous Linux, 0,86 × sous Windows) et avec vingt onglets au repos sous Windows (0,82 ×, uBlock rendant 160 Mo) ; **Brave reste plus léger** avec six onglets ouverts (1,3 × sous Linux, environ 1,9 × sous Windows, 1,3 × avec uBlock Origin Lite).
- **Mémoire** : tas JavaScript plus serré (environ −100 Mo), passes mémoire 30 s et 2 min après le démarrage, et une passe quand uBlock a fini de compiler ses listes.
- **Sécurité** : une extension sans signature Mozilla valide est désactivée au démarrage et à l'installation ; la Recherche OxideFox n'envoie ni cookie ni référent (vérifié en CI, Linux et Windows).
- Toujours vrai : une installation existante garde ses réglages.

**Nouveau dans 0.11 — Recherche OxideFox, look Windows 11, moteur allégé :**
- **Recherche OxideFox** : `vos mots !all` (page de démarrage ou barre d'adresse) interroge en même temps DuckDuckGo, Wikipédia, MDN, Stack Overflow, GitHub, Hacker News et npm, directement depuis le navigateur (sans cookies ni référent), puis fusionne les réponses en une seule liste **sans doublons** (paramètres de pistage, `www.` et ancres ignorés) ; une page sur laquelle plusieurs sources s'accordent passe en tête. Filtres Web / Docs / Code / Discussions / Les vôtres, temps de réponse par source, liens vers neuf autres moteurs. Vérifié dans le vrai navigateur en CI (Linux et Windows : 7 sources sur 7, 40 résultats fusionnés).
- **13 nouveaux raccourcis** : `!b`, `!br`, `!sp`, `!q`, `!eco`, `!moj`, `!img`, `!news`, `!maps`, `!wikt`, `!tr`, `!r`, `!imdb`.
- **Look Windows 11 natif** : palette Mica (`#202020` / `#f3f3f3`), Segoe UI Variable, coins de 4 px et 8 px, onglet actif discret, barre d'adresse soulignée de la couleur d'accent, interrupteurs Windows ; les panneaux du HUD suivent. Plus de dégradés, de lueurs ni de majuscules.
- **Moteur allégé** : Gecko démarre sans processus de rapport de plantage ; l'archive laisse de côté la fenêtre de plantage, le lanceur de navigation privée et l'extension de télémétrie de recherche. Le niveau « Extrême » s'appelle **Ultra-léger**.
- **Sécurité** : `ms-msdt:`, `search-ms:`, `search:` et `ms-officecmd:` ne font plus rien depuis une page (attaques de type Follina), liste de sites pré-approuvés de Mozilla vide, renégociation TLS non sûre signalée.
- Toujours vrai : une installation existante garde ses réglages.

**Nouveau dans 0.10 — nouveau logo, presse-papiers protégé, changer de PC :**
- **Nouveau logo** : un renard géométrique (facettes rouille et ambre, yeux verts) sur toutes les icônes : fenêtre, barre des tâches, `OxideFox.exe`, `OxideFox.app`, le HUD et le fond d'écran.
- **Presse-papiers protégé** : un mot de passe ou un identifiant copié depuis le gestionnaire de mots de passe (about:logins) s'efface **30 secondes** plus tard, seulement si le presse-papiers le contient encore. Firefox ne le fait pas.
- **Changer de PC** : `oxidefox-cli backup export <nom|latest>` emporte une sauvegarde et les réglages dans un seul `.tar.gz` ; `backup export --full` le profil entier (extensions, données des sites, certificats). `backup import` vérifie chaque chemin et chaque empreinte ; rien n'est appliqué sans `backup restore` (ou, pour un profil entier, l'ancien est gardé de côté).
- **En français partout** : notifications, panneaux et barre de commandes du HUD, menus du clic droit, info-bulle, noms des raccourcis ; les modules de langue s'installent vraiment (8 langues) et disent « OxideFox » sur les pages d'erreur, vérifié en CI.
- **Page de démarrage** : dossiers de raccourcis, disposition exportée/importée, bouton *Importer les favoris*, tout au clavier. Les PDF ont leur propre type de fichier et icône OxideFox.
- **Qualité** : zéro avertissement clippy (bloquant en CI), raccourcis Windows `.lnk` lisibles par Windows (18/18 vérifications d'intégration), pages d'erreur (certificat expiré, site inconnu) vérifiées dans le vrai moteur, `doctor` signale un second dossier de données oublié.
- Toujours vrai : une installation existante garde ses réglages.

**Nouveau dans 0.9 — agents sur de vrais onglets, mémoire, sécurité :**
- **Agents IA sur de vrais onglets** (Claude Code, Codex, un script) : `browser.agent.act` ouvre une page dans un onglet en arrière-plan, la lit et y clique ou tape. OxideFox affiche **dans la page** la demande d'autorisation puis une confirmation pour tout ce qui supprime, paie, publie, touche un secret ou une page suspecte ; **seul vous pouvez répondre** (l'agent n'a pas le secret du HUD). Trois refus de suite bloquent l'agent (notification, et *Agents* dans le panneau latéral pour le débloquer). Limite honnête : un agent qui lance aussi des commandes sous votre compte Windows peut lire ce secret ; c'est une supervision, pas un bac à sable.
- **Assistant IA** dans le panneau latéral (résumer, expliquer, demander), avec le fournisseur choisi (OpenRouter, OpenAI, Mistral, un modèle local…) ; clé chiffrée (DPAPI), consentement d'une heure.
- **Mémoire** : passe « Minimiser la mémoire » automatique 2 minutes après le démarrage et après 5 minutes d'inactivité (modes économe et extrême), **sans jamais décharger d'onglet** ; minuteries des onglets en arrière-plan ralenties et vidéos cachées suspendues. Mesuré en CI sur 20 onglets mixtes : 2 414 → 2 034 Mo. **L'objectif de 1 Go n'est pas atteint** avec 20 onglets lourds.
- **Sécurité** : liste d'intégrité du moteur (tailles vérifiées à chaque démarrage, SHA-256 par `oxidefox-cli doctor` ; signale une quarantaine antivirus), **journal d'audit** des actions sensibles (`oxidefox-cli logs --audit`), **diagnostic réseau** (Réglages > Système : hors ligne, HTTPS bloqué, ou Quad9 bloqué par un VPN/réseau d'entreprise), proxy Windows suivi par les mises à jour et l'assistant.
- **Confort** : *Rester connecté à* (`keep_cookies`) garde Google connecté quand les autres cookies sont effacés à la fermeture ; raccourcis clavier listés et modifiables ; focus clavier toujours visible ; recherche fédérée `!all` ; page en Markdown pour les agents ; le préréglage *dev* a sa propre couleur.
- Toujours vrai : une installation existante garde ses réglages.

**Nouveau dans 0.8 — protection maximale, agents surveillés :**
- **Protection Stricte par défaut**, compatible avec un compte Google connecté : anti-pistage strict, référents coupés entre sites, domaines trompeurs affichés en punycode, épinglage strict des certificats, Global Privacy Control, et **aucune exception silencieuse** (un site cassé n'est débloqué que si vous coupez son bouclier). L'ancien niveau strict (anti-empreinte total) s'appelle **Paranoïaque**.
- **Bloqueur Maximum** (uBlock Origin) : en plus des listes habituelles, pistage par URL, attaques du réseau local, hameçonnage, bannières de cookies, widgets sociaux, gênes et la liste française.
- **DNS chiffré Quad9** par défaut (bloque les domaines malveillants connus).
- **Aucun onglet n'est jamais déchargé** par défaut, même quand la mémoire manque.
- **Agents IA surveillés** (m10) : détection des injections de prompt (texte caché compris) ; mots de passe, clés API, suppressions, paiements, envois, publications et pages suspectes attendent votre confirmation.
- **Recherche élargie** : `@gh`, `@grep`, `@mdn`, `@so`, `@crates`, `@npm`, `@wb` (archives), `@marg` (petit web), `@onion`… dans la barre d'adresse, et de nouveaux raccourcis `!` sur la page de démarrage.
- **Tor Browser** : les liens `.onion` et « Ouvrir le lien dans Tor Browser » passent au Tor Browser officiel (installé à part : `winget install --id TorProject.TorBrowser`) ; `oxidefox-cli tor`.
- Une installation existante garde ses réglages : pour adopter les nouveaux défauts, cliquez « Rétablir » sur *Niveau de protection*, *DNS chiffré* et *Mettre les onglets en veille* (ou `oxidefox-cli config reset`).

**Nouveau dans 0.7 — plus solide, plus personnalisable :**
- **Robustesse** : le moteur est relancé tout seul s'il plante en cours de route (deux fois au plus en dix minutes) ; sauvegardes à l'épreuve des coupures de courant ; mises à jour qui vérifient la place libre et disent ce qui manque ; **`oxidefox-cli repair`** retélécharge et réinstalle la version en cours ; `oxidefox-cli doctor` vérifie aussi que les raccourcis ouvrent bien ce dossier (`--fix` les recrée).
- **Mises à jour automatiques** en option (Réglages > Vie privée > « Mettre à jour automatiquement »), **historique des mises à jour** et **historique des réglages** dans les Réglages.
- **Installation** : `Installer OxideFox.cmd` (ou `oxidefox-cli install`) copie OxideFox dans vos programmes avec un raccourci ; `oxidefox-cli uninstall` ; mode portable (`portable.txt`) ; **session invité** ; import depuis Firefox (`oxidefox-cli import-firefox`).
- **Page de démarrage** : vos 20 dernières recherches proposées (désactivable), taille des sites ou liste, clair le jour et sombre la nuit, alerte si le disque est presque plein ou si l'horloge de l'ordinateur est fausse, lien « Que faire ? » si le démon ne répond pas.
- **Réglages** : aperçu du thème avant d'enregistrer, boîtes de dialogue intégrées, **Exporter les favoris (HTML)**, coffre de compétences exportable (JSON ou un `SKILL.md` par entrée).
- **Outils** : HUD désactivable par site, **mode présentation** qui le masque partout, rapports m07/m12 en Markdown, requêtes rejouées en `curl` ou `fetch` (m08), remplissage de formulaires en français (m14), Pomodoro du mode Zen, radar de ports qui reconnaît les serveurs.
- Notification pour un programme téléchargé (`.exe`, `.msi`, `.ps1`…), avertissement à 60 onglets ouverts, chargement des onglets plus visible, états lisibles sans les couleurs.

**Nouveau dans 0.6.2 :**
- Si OxideFox est lancé depuis l'intérieur du `.zip` (sans l'extraire), un message clair explique quoi faire ; les erreurs de démarrage les plus courantes sont expliquées en français.
- Réglages > Vie privée : **Protection contre les sites dangereux** (activée), **Notifications des sites** (demander ou bloquer les demandes), **Afficher l'adresse complète**.
- Chaque réglage modifié affiche sa valeur par défaut, avec un bouton **Rétablir**. **Ctrl+,** ouvre les Réglages.
- Clic droit sur un onglet > **Fermer les onglets en double**.
- Les liens sont nettoyés des paramètres de pistage (`fbclid`, `gclid`…), avec « Copier le lien nettoyé » dans le menu contextuel ; défilement au clic du milieu ; onglets en veille estompés ; focus clavier visible ; animations réduites et contraste élevé de Windows respectés.
- `oxidefox-cli open <adresse>`, `oxidefox-cli logs`, `oxidefox-cli version` ; `oxidefox-cli doctor` vérifie le dossier de données, la longueur du chemin et OneDrive.
- Démon plus robuste : lignes et en-têtes bornés, délai de connexion, 256 connexions au plus, et une erreur d'acceptation ne l'arrête plus.
- L'autocritique en 510 points (`docs/AUTOCRITIQUE.md`) dit ce qui est fait et ce qui reste à faire.

**Nouveau dans 0.6 — le plus léger possible :**
- **Utilisation de la mémoire** (Réglages > Mémoire et performances) : *Économe* par défaut retire ce qui consomme sans servir (processus de réserve, nouvel onglet préchargé, miniatures, IA locale, données Firefox Suggest, cache arrière/avant réduit) ; *Extrême* garde deux processus de contenu, réserve l'isolation aux sites sensibles et supprime le cache arrière/avant.
- **Onglets en veille** : après 30 minutes (réglable de 10 minutes à 4 heures, ou jamais), un onglet inutilisé libère sa mémoire et se recharge au clic. Jamais les onglets épinglés, ceux qui jouent du son ou partagent la caméra.
- Les outils OxideFox ne sont plus chargés dans chaque page : seulement sur les serveurs locaux ou quand vous les utilisez.
- **Comparaison visuelle** avec n'importe quelle adresse de référence, même d'un autre domaine (panneau latéral > Onion skin > « Capture address »).
- Pour les agents IA : `traps.push` / `traps.recent` (erreurs des pages, secrets masqués) et `vault.upsert` / `vault.search` (compétences enregistrées) sur le démon.
- Le démon refuse les requêtes JSON imbriquées à plus de 128 niveaux au lieu de planter, et ses fils de connexion utilisent 4 fois moins de pile.

**Nouveau dans 0.5 :**
- **Plusieurs profils** (Perso, Travail, Famille…) : Réglages > Système > « Profils OxideFox ». Chaque profil a ses favoris, mots de passe, cookies, réglages et sauvegardes, et son raccourci « OxideFox (Travail) » dans le menu Démarrer et sur le bureau. Ils peuvent être ouverts en même temps ; la page de démarrage affiche le profil en cours.
- **Onglets conteneurs** (clic droit sur +) et **traduction des pages sur l'ordinateur**, sans rien envoyer en ligne.
- **Onglets, médias et téléchargements** : bloquer la lecture automatique (son ou tout), bouton Picture-in-Picture, demander où enregistrer chaque téléchargement.
- **Page « Nouveautés »** après chaque mise à jour, et une **barre de sections** en haut des Réglages.
- **Page de démarrage** : réordonnez les sites épinglés par glisser-déposer ou <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd>.
- En ligne de commande : `oxidefox-cli users new Travail`, et `--user <nom>` pour toute commande.

**Nouveau dans 0.4 :**
- **Page d'accueil au premier lancement** : thème, couleur, moteur de recherche, fond de la page de démarrage et navigateur par défaut, sur un seul écran.
- **Réglages dans le navigateur** (bouton « Réglages » de la page de démarrage) : thème, couleur d'accent, densité, onglets verticaux, barre personnelle, taille du texte, langue (9 langues incluses), moteur de recherche (ou le vôtre), suggestions, bloqueur de pubs, DNS chiffré, mode HTTPS uniquement, effacement à la fermeture, confirmation de fermeture, Ctrl+Tab par ordre d'utilisation… Une **barre de recherche** filtre les réglages ; **Exporter / Importer** transfère vos réglages sur un autre PC. « Enregistrer et redémarrer » applique tout, vos onglets sont restaurés.
- **Page de démarrage personnalisable** (bouton ⚙) : 7 fonds ou votre photo, sections affichées, sites épinglés (★), « Récemment fermés », recherche rapide (`!w`, `!yt`, `!gh`, `!m`…) et la touche <kbd>?</kbd> pour tous les raccourcis clavier.
- **Mises à jour intégrées** : OxideFox télécharge la nouvelle version, vérifie son empreinte SHA-256 et l'installe au redémarrage suivant (retour arrière automatique en cas d'échec).
- **Robustesse** : sauvegardes du profil (chaque semaine, avant chaque mise à jour, ou à la demande depuis les Réglages, avec restauration), mode sans échec après deux plantages au démarrage, réglages illisibles mis de côté (`config.broken.json`) au lieu de bloquer le démarrage, port de secours si 9477 est pris, journaux conservés, bouton « Ouvrir le dossier / Voir le journal ».
- **Navigateur par défaut** en un clic, raccourci dans le menu Démarrer, icône OxideFox.
- **En ligne de commande** : `oxidefox-cli config`, `doctor`, `backup`, `update`, `default-browser`, `shortcuts`, `profile-reset`, et `profile-build --config` pour préparer un profil avec vos réglages.

**Raccourcis :**
- <kbd>Alt</kbd>+<kbd>K</kbd> : barre de commandes
- <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> : panneau HUD
- <kbd>Alt</kbd>+clic : voler un élément
- <kbd>Alt</kbd>+<kbd>X</kbd> : audit anti-slop
- DevTools → onglet **OxideFox**

> **Version préliminaire.** Avant d'être publiée, chaque archive est démarrée sur GitHub Actions avec son propre moteur, en mode sans fenêtre (headless). Le test vérifie que le HUD se connecte au daemon depuis l'intérieur du navigateur. L'archive n'a pas encore été testée à la main.
>
> Windows SmartScreen peut afficher un avertissement, car les exécutables ne sont pas signés : cliquez sur « Informations complémentaires », puis « Exécuter quand même ».

## Download (EN)

Windows: run **`OxideFox-…-windows-x64-setup.exe`** (installs for you only, without administrator rights, in `%LOCALAPPDATA%\Programs\OxideFox`, with a Start-menu shortcut and an Installed apps entry), or extract the whole `.zip` and run **`OxideFox.exe`**. Linux: extract the archive and run `./OxideFox`. It is a complete browser: Mozilla's official unbranded Gecko build, rebranded as OxideFox, plus the in-process Rust daemon and the HUD. No Firefox installation is needed.

macOS: the archive is the launcher package and needs an installed Firefox.

New in 0.13 (the Spaces look, a Windows installer): a new look in the spirit of Arc and Zen, the window a soft gradient drawn from your accent colour with the page floating on it as a rounded card, card-style vertical tabs and a pill-shaped address bar, new *Nocturne* (dark) and *Paper* (light) palettes with Inter and Instrument Serif bundled (never downloaded), followed by the start page, Settings, the welcome page, the tool pages and the HUD; a Windows installer (`OxideFox-…-windows-x64-setup.exe`: per user, no administrator rights, Start-menu shortcut, uninstall from Installed apps, profiles kept in `%LOCALAPPDATA%\OxideFox`), installed, started dry and uninstalled in CI before every release, the portable `.zip` still there; every job of CI, the memory lab, the release and the popular-sites check now finishes in under 2 minutes, the one exception being the engine build from Mozilla's source (2 to 3 hours, not used by releases yet); signing is ready but off (`docs/SIGNING.md`: checking a download, getting past SmartScreen). An existing install keeps its settings.

New in 0.12 (memory measured against Brave, uBlock Origin Lite): on Windows, with *Saver* or *Ultra-light*, the launcher empties the working set of background-tab processes after 30 s at idle priority (Gecko lowers their priority but never did this; Chromium does) and of uBlock Origin's process once it has rested for a minute, never the active tab or the browser itself; `blocker = "lite"` swaps uBlock Origin for uBlock Origin Lite (about 60 MB less, blocks less, removes uBlock Origin and its filters after asking; *Maximum* stays the default); measured against Brave on the same CI machines, three runs each: OxideFox is lighter when browsing from link to link (0.78 × on Linux, 0.86 × on Windows) and with twenty resting tabs on Windows (0.82 ×, uBlock giving back 160 MB), **Brave stays lighter** with six open tabs (1.3 × on Linux, about 1.9 × on Windows, 1.3 × with Lite); a tighter JavaScript heap (about −100 MB), memory passes 30 s and 2 min after the start and once uBlock has compiled its lists; an extension without a valid Mozilla signature is turned off; OxideFox Search sends no cookie and no referrer (checked in CI). An existing install keeps its settings.

New in 0.11 (OxideFox Search, native Windows 11 look, lighter engine): `your words !all` on the start page or in the address bar asks DuckDuckGo, Wikipedia, MDN, Stack Overflow, GitHub, Hacker News and npm at once, straight from the browser (no cookies, no referrer), and merges the answers into one deduplicated list where pages several sources agree on rank first (checked in the real browser in CI on Linux and Windows: 7 of 7 sources, 40 merged results); 13 new bangs (`!b`, `!br`, `!sp`, `!q`, `!eco`, `!moj`, `!img`, `!news`, `!maps`, `!wikt`, `!tr`, `!r`, `!imdb`); the browser frame, every OxideFox page and the HUD use Windows 11's Mica palette, Segoe UI Variable and Windows corners; Gecko starts without the crash-reporter process and the archive leaves out more unused parts; the `extreme` memory level is labelled Ultra-light; `ms-msdt:`, `search-ms:`, `search:` and `ms-officecmd:` do nothing from a page. An existing install keeps its settings.

New in 0.10 (new logo, guarded clipboard, moving to another PC): a new geometric fox logo on every icon (window, taskbar, `OxideFox.exe`, `OxideFox.app`, the HUD, the wallpaper); a password or user name copied from the password manager leaves the clipboard 30 seconds later if it is still there; `oxidefox-cli backup export` packs a backup and the settings into one `.tar.gz`, `export --full` the whole profile, and `backup import` checks every path and checksum before anything is applied; French everywhere (HUD toasts, panels and command bar, right-click menus, tooltip, shortcut names), with language packs that really install (8 languages) and say OxideFox on error pages, checked in CI; start-page shortcut folders, an exportable layout and an Import bookmarks button; PDF files get their own OxideFox file type and icon; zero clippy warnings (blocking in CI), Windows `.lnk` shortcuts that Windows can read (18/18 integration checks), error pages checked in the real engine, and `doctor` points out a forgotten second data folder.

New in 0.9 (agents on real tabs, memory, security): `browser.agent.act` lets an AI agent open a page in a background tab, read it and click or type, while OxideFox shows the opt-in and the confirmations in the page and only you can answer (three refusals block the agent; honest limit: an agent that also runs shell commands as your user can read the HUD's secret); a sidebar AI assistant with your own provider (DPAPI-encrypted key, one-hour consent); an automatic Minimize-memory pass after start and when idle, never unloading a tab (20 mixed tabs in CI: 2,414 → 2,034 MB; the 1 GB goal is not met with 20 heavy tabs), throttled background timers and suspended hidden video; an engine integrity list checked at each start (sizes) and by `doctor` (SHA-256); an audit log of sensitive calls (`oxidefox-cli logs --audit`); a network check that spots a blocked Quad9; the Windows proxy for updates and the assistant; `keep_cookies` to stay signed in to Google while other cookies are erased on exit; changeable keyboard shortcuts; visible keyboard focus everywhere.

New in 0.8 (maximum protection, supervised agents): Strict protection by default that keeps Google sign-in working (strict tracking protection, trimmed cross-site referrers, punycode, strict pinning, Global Privacy Control, no silent tracking-protection exceptions; the old strict level is now Paranoid); a Maximum uBlock Origin list set (URL tracking, LAN intrusion, phishing, cookie notices, social widgets, annoyances, regional list); Quad9 DNS over HTTPS by default; tabs are never unloaded by default; m10 scans pages for prompt injection and makes secrets, irreversible clicks and suspected pages wait for your confirmation; 19 address-bar keyword engines (`@gh`, `@grep`, `@mdn`, `@wb`, `@onion`…) and more start-page bangs; `.onion` links and *Open link in Tor Browser* hand pages to the separately installed official Tor Browser (`oxidefox-cli tor`). Existing installs keep their settings: reset *Protection level*, *DNS over HTTPS* and *Put tabs to sleep* to adopt the new defaults.

New in 0.7 (sturdier, more personal): the engine restarts by itself after a mid-session crash (at most twice in ten minutes); power-cut-proof backups; updates check the free space first; `oxidefox-cli repair` reinstalls the current version; `doctor` checks that shortcuts open this folder (`--fix` recreates them); optional automatic updates, an update history and a settings history; `Installer OxideFox.cmd` / `oxidefox-cli install` and `uninstall`, portable mode, guest sessions and `import-firefox`; on the start page, past-search suggestions, site size or list view, light by day and dark at night, low-disk and wrong-clock notices; in Settings, theme preview, in-page dialogs, bookmarks HTML export and the skills vault as JSON or one `SKILL.md` per entry; the HUD can be turned off per site or hidden everywhere (presentation mode); m07/m12 Markdown reports, m08 `curl`/`fetch` replay, French form filling (m14), a Zen-mode Pomodoro; a notification for downloaded programs, a warning at 60 open tabs, a more visible tab loading state and colour-independent status marks.

New in 0.6 (lightest possible): a Memory use setting (Saver by default: no spare content process, no preloaded new tab, thumbnails, local AI or Suggest data, a shorter back/forward cache; Extreme: two content processes, isolation for sensitive sites only, no back/forward cache); sleeping tabs after 30 minutes (10 min to 4 h, or never; never pinned, audible or sharing tabs); the HUD loads into pages only on local servers or on use; m04 references from any address, cross-origin included; `traps.push`/`traps.recent` and `vault.upsert`/`vault.search` daemon methods for AI agents; the daemon refuses JSON nested deeper than 128 levels instead of crashing, and its connection threads use a quarter of the default stack.

New in 0.5: separate profiles (Settings > System > OxideFox profiles, or `oxidefox-cli users new Work`), each with its own bookmarks, passwords, settings, backups and an "OxideFox (Work)" shortcut, runnable side by side; container tabs and on-device page translation; autoplay blocking, Picture-in-Picture button and ask-where-to-save downloads; a What's new page after updates and a section bar in Settings; drag-and-drop (or <kbd>Alt</kbd>+arrows) reordering of pinned sites.

New in 0.4: a first-run welcome page (theme, accent, search engine, start background, default browser); in-browser settings with search, export/import and one-click restart (theme, accent, density, vertical tabs, bookmarks bar, font size, 9 languages, search engine or your own, suggestions, ad blocker, DoH, HTTPS-Only, clear on exit, close warning, recent-order Ctrl+Tab, strict privacy); a customisable start page (7 backgrounds or your photo, pinned sites, Recently closed, `!w`/`!yt`/`!gh` quick search, a <kbd>?</kbd> shortcuts sheet); built-in self-update with SHA-256 verification and rollback; profile backups and restore from the settings; safe mode after repeated start-up crashes; unreadable settings set aside instead of blocking the start; default-browser registration, Start-menu shortcut and icon; and the `config`, `doctor`, `backup`, `update`, `default-browser`, `shortcuts`, `profile-reset` and `profile-build --config` commands.

Each archive is started headless in CI with its bundled engine before it is published: the test checks that the HUD connects to the daemon, that the settings methods answer, and drives the browser over Marionette to open the start and settings pages and take screenshots. It has not been hand-tested yet. Checksums are in `SHA256SUMS.txt`.
