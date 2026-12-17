# Package manager manifests

Manifests for installing OxideFox with the Windows package managers (and,
paused, the Linux ones). They point at the release archive on GitHub and
check its SHA-256. **Windows only for now** ([docs/PLATFORMS.md](../docs/PLATFORMS.md)):
the AUR, Flatpak and desktop/AppStream files stay at 0.13.0-preview.1, no
longer built or checked by CI and not to be submitted until Linux comes
back.

| Manager | Files | Install once published |
|---|---|---|
| Installer (Windows) | `windows/oxidefox.iss` (Inno Setup 6), `windows/build-installer.ps1`, `windows/test-installer.ps1` | run `OxideFox-…-windows-x64-setup.exe` from the release (per user, no administrator rights, `%LOCALAPPDATA%\Programs\OxideFox`; silent: `/VERYSILENT /SUPPRESSMSGBOXES /CURRENTUSER`). CI builds it from the package, installs, starts dry and uninstalls it |
| Scoop | `scoop/oxidefox.json` (with `checkver` / `autoupdate`) | `scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json` |
| winget | `winget/*.yaml` (manifest 1.6, portable zip) | `winget install PineappleDevs.OxideFox` after the manifest is accepted in `microsoft/winget-pkgs`; before that, `winget install --manifest packaging\winget` |
| Chocolatey | `choco/oxidefox.nuspec`, `choco/tools/*.ps1` | `choco pack packaging\choco\oxidefox.nuspec` then `choco install oxidefox --source .` |
| AUR (Arch Linux) | `aur/PKGBUILD` (`oxidefox-bin`, the release archive in `/opt/oxidefox`), with `linux/oxidefox.desktop` and `engine/branding/oxidefox.svg` beside it | `makepkg -si` in a folder holding the three files, or your AUR helper once published |
| Flatpak | `flatpak/io.github.Pineapple_Dev_s.OxideFox.yml`, `linux/*.desktop`, `linux/*.metainfo.xml` | `flatpak-builder --user --install --force-clean build packaging/flatpak/io.github.Pineapple_Dev_s.OxideFox.yml` |

Your profiles and settings are never inside the package folder: they live in
`%LOCALAPPDATA%\OxideFox` (Linux: `~/.local/share/oxidefox`, in a Flatpak
`~/.var/app/io.github.Pineapple_Dev_s.OxideFox/data/oxidefox`), so upgrading
or removing the package keeps them. From the next release, `oxidefox update`
and the in-browser updater recognise a managed copy (Scoop, winget,
Chocolatey, `/opt/oxidefox`, Flatpak) and point at the manager instead.
Update through the package manager (`scoop update oxidefox`, `winget
upgrade`, `choco upgrade`) rather than the in-browser updater, which would
write into the manager's folder.

After each release, bump the version, URL and SHA-256 in every file to the
published archive (its SHA-256 is in the release's `SHA256SUMS.txt`); the
test `browser-ui/tests/packaging.test.mjs` checks that the files agree with
each other and never point at a version newer than `Cargo.toml`.
Nothing here is signed yet: Windows SmartScreen may warn on first start
(docs/SIGNING.md explains it, and the signing workflow waiting for a
certificate). How to submit each manifest, by the maintainer only:
[SUBMIT.md](SUBMIT.md).
