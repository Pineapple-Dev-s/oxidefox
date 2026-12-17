# Submitting OxideFox to the package managers

The files in this folder are ready; **nobody has submitted them**. Each
submission is made by the maintainer, from their own account, when they
decide to. Before any of them: the release must be published, the
version and SHA-256 in every file must match it (`node --test
browser-ui/tests/packaging.test.mjs` checks they agree), and, if the
Windows zip was signed afterwards (docs/SIGNING.md), the new SHA-256 must
be in the Windows files.

Order that makes sense: **Scoop** (no review, works today) → **winget**
(reviewed by Microsoft's bots, an unsigned portable zip is accepted but may
be flagged by SmartScreen checks) → Chocolatey (moderated, rejects unsigned
executables less often than it delays them). **AUR and Flathub: not now**,
Linux is paused ([docs/PLATFORMS.md](../docs/PLATFORMS.md)); their sections
below stay for when it comes back.

## Scoop — no submission needed

Anyone can already install from this repository:

```powershell
scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json
```

(once the branch is merged into `main`). To be in a bucket so that
`scoop install oxidefox` works: either create your own bucket repository
(`Pineapple-Dev-s/scoop-bucket` with `bucket/oxidefox.json`; users run
`scoop bucket add pineapple https://github.com/Pineapple-Dev-s/scoop-bucket`),
or open a pull request adding the file to `ScoopInstaller/Extras` (they
require a stable release, not a preview).

## winget

1. Install the tool: `winget install Microsoft.WingetCreate`.
2. Check the manifest locally: `winget validate packaging\winget` then
   `winget install --manifest packaging\winget` (needs
   `winget settings --enable LocalManifestFiles` as administrator once).
3. Submit: `wingetcreate submit --token <a GitHub token with public_repo> packaging\winget`.
   It forks `microsoft/winget-pkgs` on your account and opens the pull
   request. The bots run the installer in a sandbox; answer their comments
   in the pull request.
4. Next releases: `wingetcreate update PineappleDevs.OxideFox --version <new> --urls <zip URL> --submit`.

The SHA-256 must be in **upper case** in `PineappleDevs.OxideFox.installer.yaml`.

## AUR (Arch Linux)

1. An AUR account with your SSH key (<https://aur.archlinux.org/register>).
2. ```sh
   git clone ssh://aur@aur.archlinux.org/oxidefox-bin.git
   cp packaging/aur/PKGBUILD packaging/linux/oxidefox.desktop engine/branding/oxidefox.svg oxidefox-bin/
   cd oxidefox-bin && makepkg --printsrcinfo > .SRCINFO && makepkg -si   # test it
   git add PKGBUILD .SRCINFO oxidefox.desktop oxidefox.svg && git commit -m "oxidefox-bin 0.12.0preview.1" && git push
   ```
3. Next releases: bump `_tag`, `pkgver`, `sha256sums`, regenerate `.SRCINFO`, push.

## Flathub

1. Read <https://docs.flathub.org/docs/for-app-authors/submission>. Flathub
   wants the app ID to match a domain or code host you control:
   `io.github.Pineapple_Dev_s.OxideFox` matches this GitHub organisation.
2. Test: `flatpak-builder --user --install --force-clean build packaging/flatpak/io.github.Pineapple_Dev_s.OxideFox.yml`
   and `flatpak run --command=flatpak-builder-lint org.flatpak.Builder manifest packaging/flatpak/io.github.Pineapple_Dev_s.OxideFox.yml`.
3. Fork `flathub/flathub`, branch from `new-pr`, add the manifest (and the
   metainfo and desktop files it references), open the pull request
   against `new-pr`. A reviewer will ask questions; a browser built from a
   prebuilt binary is accepted with an `extra-data` or archive source.
4. Once accepted, Flathub creates `flathub/io.github.Pineapple_Dev_s.OxideFox`;
   releases are then pull requests to that repository.

## Chocolatey

1. An account on <https://community.chocolatey.org> and its API key.
2. `choco pack packaging\choco\oxidefox.nuspec`, test with
   `choco install oxidefox --source . -y`, then
   `choco push oxidefox.<version>.nupkg --source https://push.chocolatey.org/ --api-key <key>`.
3. Moderation takes days; prerelease versions are accepted but hidden
   unless users pass `--pre`.
