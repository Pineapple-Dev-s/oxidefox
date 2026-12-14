# Known issues

*[Version française](KNOWN_ISSUES.fr.md)*

What is known not to work yet, or not as well as it should; each release
prints this list under its notes. Report a new problem with *Help > Report
a problem* (it opens a pre-filled GitHub issue; nothing is sent by itself).

- **Memory: Brave is lighter** on open tabs (CI memory lab, three runs
  each, settled). Linux, *Saver* with uBlock Origin, used profile: 856 vs
  660 MB on six sites (1.30 ×), 1,759 vs 1,380 MB on twenty (1.27 ×).
  Windows, six sites: about 400 vs 215 MB of private working set (1.9 ×),
  uBlock Origin's process being the largest part; `blocker = "lite"`
  brings it to 1.30 ×. OxideFox is lighter when browsing (pages left
  behind: 0.78 × on Linux, 0.86 × on Windows) and with twenty resting tabs
  on Windows (0.82 ×). It never unloads a tab to get there. / *Brave
  uses less with open tabs (1.3 × on Linux, 1.9 × on Windows with six
  sites); OxideFox uses less when browsing.*
- **Windows SmartScreen** warns on the first start, and before the
  installer runs: the executables and the installer are not signed yet (no
  code-signing certificate). Check the download against `SHA256SUMS.txt`
  (see the guide). / *Unsigned executables and installer.*
- **Archives are checked by SHA-256 only**, not by a signature: they prove
  the download is intact, not who built it. / *No signature yet.*
- **macOS** gets the launcher only (an installed Firefox is needed);
  Windows ARM64 is not built. / *macOS: launcher only; no Windows ARM64.*
- **The engine** is Mozilla's unbranded Gecko build, renamed: a few
  Firefox names remain in menus and in about: pages. / *Some Firefox names
  remain.*
- **HTTP/3** is enabled but the CI network only ever used HTTP/2; it is
  not proven faster yet. / *HTTP/3 not observed in CI.*
- **Not tried on a real Windows PC by the project:** the double-click on a
  clean machine, the installer outside CI, Windows Defender scanning, Tor
  Browser hand-off, DPAPI key storage. CI runs them on Windows Server runners only. / *Not tried
  on a clean consumer Windows PC.*
- **Blocking is not undetectable:** some sites detect a blocker and refuse
  to work; OxideFox asks before weakening anything for them. / *Some
  sites detect the blocker.*
