## Télécharger (FR)

| Système | Fichier | Contenu |
|---|---|---|
| **Windows 10/11 (x64)** | `OxideFox-…-windows-x64.zip` | **navigateur complet** (moteur inclus) |
| Linux (x64) | `OxideFox-…-linux-x64.tar.gz` | **navigateur complet** (moteur inclus) |
| macOS (Apple Silicon) | `OxideFox-…-macos-arm64.tar.gz` | lanceur, nécessite Firefox |
| Extension seule | `oxidefox-hud-….xpi` | le HUD |

**Windows :** extrayez **tout** le `.zip`, puis double-cliquez sur **`OxideFox.exe`**. C'est tout, pas besoin d'installer Firefox.

> **Corrigé dans 0.6.1 :** jusqu'à la 0.6.0, une fenêtre noire (cmd) s'ouvrait puis se fermait au lieu du navigateur. L'outil en ligne de commande `oxidefox.exe` portait le même nom que `OxideFox.exe` pour Windows (qui ignore les majuscules) et l'écrasait. Il s'appelle maintenant `oxidefox-cli.exe`. Supprimez l'ancien dossier et extrayez la nouvelle archive.

L'archive contient le navigateur entier :
- le moteur **Gecko**, l'édition officielle *non marquée* de Mozilla, renommée OxideFox ;
- le daemon Rust, qui tourne dans le même processus ;
- le panneau OxideFox (HUD).

Le profil est séparé de tout autre navigateur. Il se trouve dans `%LOCALAPPDATA%\OxideFox\profile`, avec un journal dans `%LOCALAPPDATA%\OxideFox\launch.log`.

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

Windows and Linux: extract the whole archive and run **`OxideFox.exe`** (`./OxideFox` on Linux). It is a complete browser: Mozilla's official unbranded Gecko build, rebranded as OxideFox, plus the in-process Rust daemon and the HUD. No Firefox installation is needed.

macOS: the archive is the launcher package and needs an installed Firefox.

New in 0.8 (maximum protection, supervised agents): Strict protection by default that keeps Google sign-in working (strict tracking protection, trimmed cross-site referrers, punycode, strict pinning, Global Privacy Control, no silent tracking-protection exceptions; the old strict level is now Paranoid); a Maximum uBlock Origin list set (URL tracking, LAN intrusion, phishing, cookie notices, social widgets, annoyances, regional list); Quad9 DNS over HTTPS by default; tabs are never unloaded by default; m10 scans pages for prompt injection and makes secrets, irreversible clicks and suspected pages wait for your confirmation; 19 address-bar keyword engines (`@gh`, `@grep`, `@mdn`, `@wb`, `@onion`…) and more start-page bangs; `.onion` links and *Open link in Tor Browser* hand pages to the separately installed official Tor Browser (`oxidefox-cli tor`). Existing installs keep their settings: reset *Protection level*, *DNS over HTTPS* and *Put tabs to sleep* to adopt the new defaults.

New in 0.7 (sturdier, more personal): the engine restarts by itself after a mid-session crash (at most twice in ten minutes); power-cut-proof backups; updates check the free space first; `oxidefox-cli repair` reinstalls the current version; `doctor` checks that shortcuts open this folder (`--fix` recreates them); optional automatic updates, an update history and a settings history; `Installer OxideFox.cmd` / `oxidefox-cli install` and `uninstall`, portable mode, guest sessions and `import-firefox`; on the start page, past-search suggestions, site size or list view, light by day and dark at night, low-disk and wrong-clock notices; in Settings, theme preview, in-page dialogs, bookmarks HTML export and the skills vault as JSON or one `SKILL.md` per entry; the HUD can be turned off per site or hidden everywhere (presentation mode); m07/m12 Markdown reports, m08 `curl`/`fetch` replay, French form filling (m14), a Zen-mode Pomodoro; a notification for downloaded programs, a warning at 60 open tabs, a more visible tab loading state and colour-independent status marks.

New in 0.6 (lightest possible): a Memory use setting (Saver by default: no spare content process, no preloaded new tab, thumbnails, local AI or Suggest data, a shorter back/forward cache; Extreme: two content processes, isolation for sensitive sites only, no back/forward cache); sleeping tabs after 30 minutes (10 min to 4 h, or never; never pinned, audible or sharing tabs); the HUD loads into pages only on local servers or on use; m04 references from any address, cross-origin included; `traps.push`/`traps.recent` and `vault.upsert`/`vault.search` daemon methods for AI agents; the daemon refuses JSON nested deeper than 128 levels instead of crashing, and its connection threads use a quarter of the default stack.

New in 0.5: separate profiles (Settings > System > OxideFox profiles, or `oxidefox-cli users new Work`), each with its own bookmarks, passwords, settings, backups and an "OxideFox (Work)" shortcut, runnable side by side; container tabs and on-device page translation; autoplay blocking, Picture-in-Picture button and ask-where-to-save downloads; a What's new page after updates and a section bar in Settings; drag-and-drop (or <kbd>Alt</kbd>+arrows) reordering of pinned sites.

New in 0.4: a first-run welcome page (theme, accent, search engine, start background, default browser); in-browser settings with search, export/import and one-click restart (theme, accent, density, vertical tabs, bookmarks bar, font size, 9 languages, search engine or your own, suggestions, ad blocker, DoH, HTTPS-Only, clear on exit, close warning, recent-order Ctrl+Tab, strict privacy); a customisable start page (7 backgrounds or your photo, pinned sites, Recently closed, `!w`/`!yt`/`!gh` quick search, a <kbd>?</kbd> shortcuts sheet); built-in self-update with SHA-256 verification and rollback; profile backups and restore from the settings; safe mode after repeated start-up crashes; unreadable settings set aside instead of blocking the start; default-browser registration, Start-menu shortcut and icon; and the `config`, `doctor`, `backup`, `update`, `default-browser`, `shortcuts`, `profile-reset` and `profile-build --config` commands.

Each archive is started headless in CI with its bundled engine before it is published: the test checks that the HUD connects to the daemon, that the settings methods answer, and drives the browser over Marionette to open the start and settings pages and take screenshots. It has not been hand-tested yet. Checksums are in `SHA256SUMS.txt`.
