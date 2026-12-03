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

**Nouveau dans 0.4 :**
- **Réglages dans le navigateur** (bouton « Réglages » de la page de démarrage) : thème, couleur d'accent, langue (9 langues incluses), moteur de recherche (ou le vôtre), bloqueur de pubs, DNS chiffré, mode HTTPS uniquement, effacement à la fermeture, vie privée stricte… « Enregistrer et redémarrer » applique tout, vos onglets sont restaurés.
- **Page de démarrage OxideFox** (nouvel onglet et accueil) : horloge, recherche, sites favoris, outils, avis de nouvelle version.
- **Navigateur par défaut** en un clic, raccourci dans le menu Démarrer, icône OxideFox.
- **Robustesse** : sauvegarde automatique du profil (chaque semaine et avant chaque mise à jour du moteur), mode sans échec après deux plantages au démarrage, port de secours si 9477 est pris, journaux conservés.
- **En ligne de commande** : `oxidefox config`, `oxidefox doctor`, `oxidefox backup`, `oxidefox default-browser`, `oxidefox shortcuts`, `oxidefox profile-reset`.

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

New in 0.4: in-browser settings with one-click restart (theme, accent, 9 languages, search engine or your own, ad blocker, DoH, HTTPS-Only, clear on exit, strict privacy), the OxideFox start page, default-browser registration, Start-menu shortcut and icon, automatic profile backups, safe mode after repeated start-up crashes, daemon port fallback, and the `config`, `doctor`, `backup`, `default-browser`, `shortcuts` and `profile-reset` commands.

Each archive is started headless in CI with its bundled engine before it is published: the test checks that the HUD connects to the daemon, that the settings methods answer, and drives the browser over Marionette to open the start and settings pages and take screenshots. It has not been hand-tested yet. Checksums are in `SHA256SUMS.txt`.
