## Télécharger (FR)

| Système | Fichier | Contenu |
|---|---|---|
| **Windows 10/11 (x64)** | `OxideFox-…-windows-x64.zip` | **navigateur complet** (moteur inclus) |
| Linux (x64) | `OxideFox-…-linux-x64.tar.gz` | **navigateur complet** (moteur inclus) |
| macOS (Apple Silicon) | `OxideFox-…-macos-arm64.tar.gz` | lanceur, nécessite Firefox |
| Extension seule | `oxidefox-hud-….xpi` | le HUD |

**Windows :** extrayez **tout** le `.zip`, puis double-cliquez sur **`OxideFox.exe`**. C'est tout, pas besoin d'installer Firefox.

L'archive contient le navigateur entier :
- le moteur **Gecko**, l'édition officielle *non marquée* de Mozilla, renommée OxideFox ;
- le daemon Rust, qui tourne dans le même processus ;
- le panneau OxideFox (HUD).

Le profil est séparé de tout autre navigateur. Il se trouve dans `%LOCALAPPDATA%\OxideFox\profile`, avec un journal dans `%LOCALAPPDATA%\OxideFox\launch.log`.

**Nouveau dans 0.5 :**
- **Plusieurs profils** (Perso, Travail, Famille…) : Réglages > Système > « Profils OxideFox ». Chaque profil a ses favoris, mots de passe, cookies, réglages et sauvegardes, et son raccourci « OxideFox (Travail) » dans le menu Démarrer et sur le bureau. Ils peuvent être ouverts en même temps ; la page de démarrage affiche le profil en cours.
- **Onglets conteneurs** (clic droit sur +) et **traduction des pages sur l'ordinateur**, sans rien envoyer en ligne.
- **Onglets, médias et téléchargements** : bloquer la lecture automatique (son ou tout), bouton Picture-in-Picture, demander où enregistrer chaque téléchargement.
- **Page « Nouveautés »** après chaque mise à jour, et une **barre de sections** en haut des Réglages.
- **Page de démarrage** : réordonnez les sites épinglés par glisser-déposer ou <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd>.
- En ligne de commande : `oxidefox users new Travail`, et `--user <nom>` pour toute commande.

**Nouveau dans 0.4 :**
- **Page d'accueil au premier lancement** : thème, couleur, moteur de recherche, fond de la page de démarrage et navigateur par défaut, sur un seul écran.
- **Réglages dans le navigateur** (bouton « Réglages » de la page de démarrage) : thème, couleur d'accent, densité, onglets verticaux, barre personnelle, taille du texte, langue (9 langues incluses), moteur de recherche (ou le vôtre), suggestions, bloqueur de pubs, DNS chiffré, mode HTTPS uniquement, effacement à la fermeture, confirmation de fermeture, Ctrl+Tab par ordre d'utilisation… Une **barre de recherche** filtre les réglages ; **Exporter / Importer** transfère vos réglages sur un autre PC. « Enregistrer et redémarrer » applique tout, vos onglets sont restaurés.
- **Page de démarrage personnalisable** (bouton ⚙) : 7 fonds ou votre photo, sections affichées, sites épinglés (★), « Récemment fermés », recherche rapide (`!w`, `!yt`, `!gh`, `!m`…) et la touche <kbd>?</kbd> pour tous les raccourcis clavier.
- **Mises à jour intégrées** : OxideFox télécharge la nouvelle version, vérifie son empreinte SHA-256 et l'installe au redémarrage suivant (retour arrière automatique en cas d'échec).
- **Robustesse** : sauvegardes du profil (chaque semaine, avant chaque mise à jour, ou à la demande depuis les Réglages, avec restauration), mode sans échec après deux plantages au démarrage, réglages illisibles mis de côté (`config.broken.json`) au lieu de bloquer le démarrage, port de secours si 9477 est pris, journaux conservés, bouton « Ouvrir le dossier / Voir le journal ».
- **Navigateur par défaut** en un clic, raccourci dans le menu Démarrer, icône OxideFox.
- **En ligne de commande** : `oxidefox config`, `doctor`, `backup`, `update`, `default-browser`, `shortcuts`, `profile-reset`, et `profile-build --config` pour préparer un profil avec vos réglages.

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

New in 0.5: separate profiles (Settings > System > OxideFox profiles, or `oxidefox users new Work`), each with its own bookmarks, passwords, settings, backups and an "OxideFox (Work)" shortcut, runnable side by side; container tabs and on-device page translation; autoplay blocking, Picture-in-Picture button and ask-where-to-save downloads; a What's new page after updates and a section bar in Settings; drag-and-drop (or <kbd>Alt</kbd>+arrows) reordering of pinned sites.

New in 0.4: a first-run welcome page (theme, accent, search engine, start background, default browser); in-browser settings with search, export/import and one-click restart (theme, accent, density, vertical tabs, bookmarks bar, font size, 9 languages, search engine or your own, suggestions, ad blocker, DoH, HTTPS-Only, clear on exit, close warning, recent-order Ctrl+Tab, strict privacy); a customisable start page (7 backgrounds or your photo, pinned sites, Recently closed, `!w`/`!yt`/`!gh` quick search, a <kbd>?</kbd> shortcuts sheet); built-in self-update with SHA-256 verification and rollback; profile backups and restore from the settings; safe mode after repeated start-up crashes; unreadable settings set aside instead of blocking the start; default-browser registration, Start-menu shortcut and icon; and the `config`, `doctor`, `backup`, `update`, `default-browser`, `shortcuts`, `profile-reset` and `profile-build --config` commands.

Each archive is started headless in CI with its bundled engine before it is published: the test checks that the HUD connects to the daemon, that the settings methods answer, and drives the browser over Marionette to open the start and settings pages and take screenshots. It has not been hand-tested yet. Checksums are in `SHA256SUMS.txt`.
