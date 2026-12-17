# Known issues

*[Version française](KNOWN_ISSUES.fr.md)*

What is known not to work yet, or not as well as it should; each release
prints this list under its notes. Report a new problem with *Help > Report
a problem* (it opens a pre-filled GitHub issue; nothing is sent by itself).

- **Memory: Brave is lighter** on open tabs (CI memory lab on Windows,
  three runs each, *Saver* with uBlock Origin, used profile, private
  working set 45 s after the start, round 32): about 780 vs 430 MB on six
  sites (1.8 ×), 1,820 vs 1,230 MB on twenty (1.5 ×). uBlock Origin's own process and,
  on the GPU-less CI runners, software rendering buffers are the largest
  parts; `blocker = "lite"` brings six sites to about 1.3 ×. OxideFox is
  lighter when browsing (pages left behind: 0.92 ×). It also uses more CPU
  at rest than Brave on open tabs (5 to 11 % vs 1 to 2 % of one core on
  six sites, about 15 % vs 13 % on twenty; uBlock Origin's process is the
  largest part). It never unloads a tab to get there. / *Brave uses less
  memory and CPU with open tabs (1.8 × on six sites); OxideFox uses less
  when browsing.*
- **Windows SmartScreen** warns on the first start, and before the
  installer runs: the executables and the installer are not signed yet (no
  code-signing certificate). Check the download against `SHA256SUMS.txt`
  (see the guide). / *Unsigned executables and installer.*
- **Archives are checked by SHA-256 only**, not by a signature: they prove
  the download is intact, not who built it. / *No signature yet.*
- **Windows only for now:** Linux and macOS are paused (no new builds,
  checks or releases); v0.13.0-preview.1 is the last release with them.
  Windows ARM64 is not built. / *Windows x64 only for now.*
- **The engine** is Mozilla's unbranded Gecko build, renamed: a few
  Firefox names remain in menus and in about: pages. / *Some Firefox names
  remain.*
- **HTTP/3** is enabled but the CI network only ever used HTTP/2; it is
  not proven faster yet. / *HTTP/3 not observed in CI.*
- **Not tried on a real Windows PC by the project:** the double-click on a
  clean machine, the installer outside CI, Windows Defender scanning, Tor
  Browser hand-off, DPAPI key storage, a screen reader (NVDA, Narrator),
  `scripts/measure-windows.ps1`. CI runs them on Windows Server runners
  only. / *Not tried on a clean consumer Windows PC.*
- **Blocking is not undetectable:** some sites detect a blocker and refuse
  to work; OxideFox asks before weakening anything for them. / *Some
  sites detect the blocker.*
