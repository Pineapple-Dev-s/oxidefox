# Code signing and Windows SmartScreen

OxideFox's Windows executables and its installer
(`OxideFox-…-windows-x64-setup.exe`) are **not signed yet**. This page says what
that means for users, and what the maintainer has to do to sign them. The
signing workflow is ready and switched off until a certificate exists.

## For users: the SmartScreen warning

On first start Windows may show *"Windows protected your PC"* (*« Windows a
protégé votre ordinateur »*). It appears for any new program that is not
signed or has not yet been downloaded by many people; it does not mean a
virus was found.

1. **Check the download first.** In PowerShell, in the folder of the zip:

   ```powershell
   Get-FileHash .\OxideFox-v0.12.0-preview.1-windows-x64.zip -Algorithm SHA256
   ```

   Compare the result with the line for the zip in the release's
   `SHA256SUMS.txt` (or the SHA-256 shown on the release page). If they
   differ, delete the file and download it again from the
   [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases) only.
2. **Unblock the zip before extracting** (right-click › Properties ›
   *Unblock* › OK, or `Unblock-File .\OxideFox-*.zip`). Windows then does not
   mark every extracted file as coming from the Internet.
3. If the blue window still appears: **More info › Run anyway** (in French: see
   [GUIDE.fr.md](GUIDE.fr.md)). Windows remembers
   the choice for that file.
4. Installed with **winget, Scoop or Chocolatey** (once published), the
   package manager checks the SHA-256 for you.
5. **The installer** (`…-setup.exe`) shows the same blue window before it
   starts: check its SHA-256 the same way (its own line in
   `SHA256SUMS.txt`), then *More info › Run anyway*.

What OxideFox does not ask: no administrator rights, no driver, no
service. It runs from its folder (the installer puts it in
`%LOCALAPPDATA%\Programs\OxideFox`, for the current user only) and writes
to `%LOCALAPPDATA%\OxideFox`.

## For the maintainer: getting a certificate

SmartScreen trusts a program through its **signature** and the
**reputation** that signature builds up as people download it. Options,
from the user's situation (Guadeloupe, individual, open source):

| Option | Cost | Eligible | Notes |
|---|---|---|---|
| **SignPath Foundation** (free for open source) | free | yes: OSI licence (MPL-2.0), active project, released binaries, CI builds | apply at <https://signpath.org/apply>; the certificate is SignPath Foundation's; each release is approved by hand in SignPath; MFA required; the home page needs a "Code signing policy" section (see below) |
| **Certum Open Source Code Signing** | about €25–70 / year + a card reader or cloud key | yes, worldwide, individuals | identity check by documents; the key stays on Certum's SimplySign cloud or a smart card |
| Azure Artifact Signing (Trusted Signing) | $9.99 / month | **no**: individuals only in the USA and Canada | not usable from Guadeloupe |
| EV certificate (DigiCert, Sectigo…) | €300–600 / year | companies | immediate SmartScreen reputation, but needs a registered business |

Recommended order: **SignPath Foundation** first (free, made for projects
like this), Certum if it is refused or too slow.

Only **OxideFox's own executables** are signed (`OxideFox.exe`,
`oxidefox-cli.exe`). Mozilla's files inside `gecko/` keep Mozilla's
signatures or none; signing them would claim authorship of code we did not
build.

### SignPath: the "Code signing policy" section

SignPath Foundation asks for a section like this on the project's home
page (README) before it signs anything:

> **Code signing policy.** Free code signing provided by
> [SignPath.io](https://about.signpath.io), certificate by
> [SignPath Foundation](https://signpath.org). Committers and approvers:
> the repository's maintainers ([@MaxLananas](https://github.com/MaxLananas)).
> Every release is built by GitHub Actions from this repository and approved
> by hand. Privacy: OxideFox sends nothing to its authors; see
> [PRIVACY.md](https://github.com/Pineapple-Dev-s/oxidefox/blob/main/docs/PRIVACY.md).

(It is not in the README yet: it must only appear once SignPath has accepted
the project.)

## Switching the signing workflow on

`.github/workflows/sign-windows.yml` signs a **published** release's
Windows zip: it takes the two executables out, signs them, checks the
signatures, rebuilds the zip, the files list and the smaller update that
carry them, rebuilds the installer around the signed executables and signs
the installer too, then replaces all of them and their lines in
`SHA256SUMS.txt`. With SignPath that is two signing requests to approve
(the executables, then the installer). It does nothing until the repository
variable `SIGNING` is set (Settings › Secrets and variables › Actions ›
Variables):

- **SignPath**: `SIGNING = signpath`; variables `SIGNPATH_ORGANIZATION_ID`,
  `SIGNPATH_PROJECT`, `SIGNPATH_POLICY` (e.g. `release-signing`); secret
  `SIGNPATH_API_TOKEN`. In SignPath, create the project with the *GitHub
  Actions* trusted build system and an artifact configuration that signs
  `*.exe` in the uploaded artifact (it serves both requests).
- **Own certificate (Certum…)**: `SIGNING = pfx`; secrets `SIGNING_PFX`
  (the `.pfx` file in base64: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("code.pfx"))`)
  and `SIGNING_PFX_PASSWORD`. With a cloud-only key (SimplySign), sign on
  your PC with `signtool` instead and upload the zip by hand.

Then, after each release: Actions › *Sign the Windows release* › Run
workflow › the tag. The run's summary prints the zip's new SHA-256: put it
in `packaging/winget` (upper case), `packaging/scoop` and `packaging/choco`
before submitting them (see [packaging/SUBMIT.md](../packaging/SUBMIT.md)).

## macOS

Paused, like Linux ([PLATFORMS.md](PLATFORMS.md)): v0.13.0-preview.1 has the
last macOS archive. It is a launcher for a Gecko that is downloaded on first
start; it is not notarised. Notarisation needs an Apple Developer
membership ($99 / year); until then macOS asks to confirm in System
Settings › Privacy & Security › *Open Anyway*.
