# OxideFox compared with other browsers

> **OxideFox ships for Windows only for now** (Linux and macOS paused since
> December 2026, [PLATFORMS.md](PLATFORMS.md)). Older figures below that
> name Linux come from before the pause.

An honest comparison, including where others do better. OxideFox's own
figures come from CI runs on a GitHub runner (proportional memory of
the whole process tree, six or twenty real sites, see
[ARCHITECTURE.md](../ARCHITECTURE.md)); what is said of other browsers is
their documented default behaviour, not a test of ours.

## At a glance

"–" means not checked for this page.

| | OxideFox | Firefox | Chrome | Brave | LibreWolf |
|---|---|---|---|---|---|
| Engine | Gecko (Mozilla's release build) | Gecko | Blink | Blink | Gecko |
| Full uBlock Origin | yes, installed at Maximum | you install it | no (Manifest V3: uBlock Origin Lite only) | built-in Shields blocker | yes, preinstalled |
| Tracking protection by default | Strict | Standard (cookies partitioned per site) | third-party cookies allowed | Shields on | Strict, resist fingerprinting |
| Telemetry and studies | off and locked by policy | on | on | some, opt-out | removed |
| Mozilla's remote rollouts | off (`DisableRemoteImprovements`) | on | not applicable | not applicable | – |
| Built-in AI features | blocked by default (`AIControls`) | available | available | Leo assistant | – |
| Banks in a container of their own | yes, by default | containers available, manual | no | no | containers available, manual |
| Encrypted DNS by default | Quad9 (blocks known malicious domains) | in some countries (United States, Canada…) | when your DNS provider offers it | like Chrome | – |
| Sign-in to Google services | works at Strict | works | works | works | may need exceptions (fingerprinting resistance) |
| Tools for developers and AI agents | local daemon with a JSON-RPC API, 15 HUD tools | DevTools | DevTools | DevTools | DevTools |
| Platforms | Windows (Linux and macOS paused) | Windows, Linux, macOS, mobile | Windows, Linux, macOS, mobile | Windows, Linux, macOS, mobile | Windows, Linux, macOS |

Microsoft Edge is Chromium like Chrome (Manifest V3, no full uBlock
Origin) and has its own tracking prevention, *Balanced* by default.

## Memory

OxideFox's goal is the least memory without unloading your tabs behind your
back. On Windows (round 33 of the memory lab, GitHub runners without GPU,
each browser as it ships, a used profile, three jobs per row), OxideFox
*saver* with uBlock Origin against the runner's own browsers:

| Scenario | OxideFox | Chrome | Edge | Firefox 161 |
|---|---|---|---|---|
| Six sites | 739–828 MB | 894 MB (0.84 ×) | 977 MB (0.85 ×) | 1,111–1,156 MB (0.66–0.68 ×) |
| Twenty sites | 1,540–2,003 MB | 1,406 MB (**1.41 ×**) | 1,735 MB (0.89 ×) | 2,098–2,268 MB (0.85–0.88 ×) |

Lighter than Edge and Firefox with six tabs in every job; lighter than
Chrome in the six-site median, not a claim (one Chrome job settled at
419 MB). With twenty, Chrome's median is lighter, stock Firefox stays
heavier (no overlap in two runs of three), and the Edge ratio is not a
claim (one OxideFox job of three fell to about 1,000 MB in each row). Brave is lighter than OxideFox in both
(below). The older figures (December 2026, Linux runner, the same sites for
both browsers, one run) were:

| Scenario | OxideFox `saver` + uBlock Origin | Chrome (headless, same sites) |
|---|---|---|
| Six everyday sites | about 1250 MB | about 1180 MB |
| Twenty mixed sites | about 2360 MB | about 1650 MB |

Chrome measured here used less memory, especially with twenty tabs; Gecko
keeps more per site in this workload. `awake_tabs` or tab sleep go much
lower by unloading background tabs, which is off by default.

Since then (December 2026, the CI *memory lab*: Brave on the same runner,
same sites, same 1366 × 768 window, three runs each, figures 150 s after
loading; since round 17 the lab reads them 45 s after the start, every tab
opened at once, see [MEMORY-LAB.md](MEMORY-LAB.md)): Brave is still lighter. `saver` is at 1.30 × Brave's memory with
six sites and 1.27 × with twenty on a used profile, 1.26 × and 1.42 × on a
brand-new one; `extreme` 1.19 × (used, six sites), 1.14 × with uBlock Origin
Lite instead of uBlock Origin. OxideFox is lighter when browsing (tabs
that follow links: 0.78 × on Linux, 0.86 × on Windows) and with twenty
resting tabs on Windows (0.82 ×), where the launcher empties the working
set of background-tab processes and of the resting uBlock process; with six sites on Windows Brave stays
about 1.9 × lighter, and Windows' *commit* stays higher (about 935 vs
485 MB). The figures and every lever measured are in
the README (*Measured, not promised*).

## Choosing

- **Pick OxideFox** for full uBlock Origin, strict defaults that keep Google
  sign-in working, no telemetry, banks kept apart, and the developer and
  agent tools, on Windows or Linux.
- **Pick Firefox** for the same engine with Mozilla's defaults and Sync
  without changes, on every platform.
- **Pick Chrome** (or Edge) if the lowest memory in our measurements, or a
  Chromium-only site or extension, matters more than full uBlock Origin.
- **Pick Brave** for a Chromium browser with a built-in blocker.
- **Pick LibreWolf** for the strongest fingerprinting resistance on Gecko,
  accepting that some sites break.
