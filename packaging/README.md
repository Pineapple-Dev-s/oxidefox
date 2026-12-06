# Package manager manifests

Manifests for installing OxideFox with the Windows package managers. They
point at the release archive on GitHub and check its SHA-256.

| Manager | Files | Install once published |
|---|---|---|
| Scoop | `scoop/oxidefox.json` (with `checkver` / `autoupdate`) | `scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json` |
| winget | `winget/*.yaml` (manifest 1.6, portable zip) | `winget install PineappleDevs.OxideFox` after the manifest is accepted in `microsoft/winget-pkgs`; before that, `winget install --manifest packaging\winget` |
| Chocolatey | `choco/oxidefox.nuspec`, `choco/tools/*.ps1` | `choco pack packaging\choco\oxidefox.nuspec` then `choco install oxidefox --source .` |

Your profiles and settings are never inside the package folder: they live in
`%LOCALAPPDATA%\OxideFox`, so upgrading or removing the package keeps them.
Update through the package manager (`scoop update oxidefox`, `winget
upgrade`, `choco upgrade`) rather than the in-browser updater, which would
write into the manager's folder.

After each release, bump the version, URL and SHA-256 in every file to the
published archive (its SHA-256 is in the release's `SHA256SUMS.txt`); the
test `browser-ui/tests/packaging.test.mjs` checks that the files agree with
each other and never point at a version newer than `Cargo.toml`.
Nothing here is signed yet: Windows SmartScreen may warn on first start.
