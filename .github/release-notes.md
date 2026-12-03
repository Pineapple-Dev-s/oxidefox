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

Each archive is started headless in CI with its bundled engine before it is published, and the test checks that the HUD connects to the daemon. It has not been hand-tested yet. Checksums are in `SHA256SUMS.txt`.
