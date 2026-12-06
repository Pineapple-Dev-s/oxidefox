# Known issues

What is known not to work yet, or not as well as it should; each release
prints this list under its notes. Report a new problem with *Help > Report
a problem* (it opens a pre-filled GitHub issue; nothing is sent by itself).

- **Memory:** about 2 GB for 20 heavy tabs, 600–850 MB for six usual sites
  (CI, Linux). The 1 GB goal for 20 tabs is **not** met; OxideFox never
  unloads a tab to get there. / *~2 GB for 20 heavy tabs; the 1 GB goal is
  not met.*
- **Windows SmartScreen** warns on the first start: the executables are
  not signed yet (no code-signing certificate). Check the archive against
  `SHA256SUMS.txt` (see the guide). / *Unsigned executables.*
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
  clean machine, Windows Defender scanning, Tor Browser hand-off, DPAPI
  key storage. CI runs them on Windows Server runners only. / *Not tried
  on a clean consumer Windows PC.*
- **Blocking is not undetectable:** some sites detect a blocker and refuse
  to work; OxideFox asks before weakening anything for them. / *Some
  sites detect the blocker.*
- **Clippy style advice is not cleared yet:** CI fails on compiler warnings
  and on clippy's correctness and suspicious lints, and only counts its
  style, complexity and performance advice (written before clippy ran in
  CI). / *Clippy style advice remains.*
