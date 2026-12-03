## Télécharger (FR)

| Système | Fichier |
|---|---|
| **Windows 10/11 (x64)** | `OxideFox-…-windows-x64.zip` |
| Linux (x64) | `OxideFox-…-linux-x64.tar.gz` |
| macOS (Apple Silicon) | `OxideFox-…-macos-arm64.tar.gz` |
| Extension seule | `oxidefox-hud-….xpi` |

**Windows :** extrayez tout le `.zip`, puis double-cliquez sur **`OxideFox.cmd`**.

OxideFox fonctionne **par-dessus Firefox** (Developer Edition recommandé). Si Firefox est absent, le lanceur propose de télécharger l'installateur officiel depuis mozilla.org. OxideFox ouvre Firefox avec un **profil séparé** (votre Firefox habituel n'est pas touché), démarre le daemon Rust et installe le HUD.

Raccourcis : <kbd>Alt</kbd>+<kbd>K</kbd> barre de commandes · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> panneau HUD · <kbd>Alt</kbd>+clic voler un élément · <kbd>Alt</kbd>+<kbd>X</kbd> audit anti-slop · DevTools → onglet **OxideFox**.

> Version préliminaire : chaque archive est compilée et testée sur GitHub Actions (tests Rust et JS, daemon ↔ HUD de bout en bout, lanceur à sec), mais elle n'a pas encore été testée à la main dans un vrai Firefox. Windows SmartScreen peut avertir, car `oxidefox.exe` n'est pas signé : « Informations complémentaires » → « Exécuter quand même ». Signalez les problèmes dans les issues.

## Download (EN)

Extract the whole archive and run `OxideFox.cmd` (Windows) or `./oxidefox-launch.sh` (Linux/macOS). Firefox must be installed (Developer Edition recommended). OxideFox runs it with a separate hardened profile, the Rust daemon on `127.0.0.1:9477`, and the HUD extension. This is a preview: CI-built and CI-tested, not yet hand-tested in a real Firefox. Checksums are in `SHA256SUMS.txt`.
