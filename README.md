<div align="center">

<img src="assets/brand/hero.jpg" alt="OxideFox — a Gecko browser that blocks trackers, stays light, and lets AI agents help, only with your permission" width="100%"/>

<p>
  <a href="https://github.com/Pineapple-Dev-s/oxidefox/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Pineapple-Dev-s/oxidefox?include_prereleases&style=flat-square&color=ff4f00&label=download"/></a>
  <a href="https://github.com/Pineapple-Dev-s/oxidefox/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Pineapple-Dev-s/oxidefox/actions/workflows/ci.yml/badge.svg"/></a>
  <img alt="Windows 10 · 11" src="https://img.shields.io/badge/Windows%2010%20·%2011-27272a?style=flat-square"/>
  <img alt="Telemetry: none" src="https://img.shields.io/badge/telemetry-none-10b981?style=flat-square"/>
  <img alt="License MPL-2.0" src="https://img.shields.io/badge/license-MPL--2.0-ffb000?style=flat-square"/>
</p>

<p>
  <a href="https://github.com/Pineapple-Dev-s/oxidefox/releases"><b>Download</b></a> ·
  <a href="docs/START.md"><b>Getting started</b></a> ·
  <a href="docs/COMMENCER.fr.md"><b>Commencer</b></a> ·
  <a href="docs/GUIDE.fr.md">Guide en français</a> ·
  <a href="docs/USAGE.md">Full reference</a> ·
  <a href="https://pineapple-dev-s.github.io/oxidefox/">Live workbench</a> ·
  <a href="docs/KNOWN_ISSUES.md">Known issues</a> ·
  <a href="docs/COMPARISON.md">Compared with other browsers</a> ·
  <a href="browser-ui/wallpapers/">Wallpapers</a>
</p>

</div>

**OxideFox** is a desktop browser built on **Gecko, the engine of Firefox**,
for people who sign in to Google every day *and* build websites. It ships
with uBlock Origin and strict protections that keep sign-ins working, trims
Gecko's memory **without ever unloading a tab behind your back**, and adds a
developer toolkit and a local API that AI coding agents can use — but only
after asking you. Everything stays on your computer.

> **Preview software.** The builds are not code-signed yet (Windows shows
> *SmartScreen*: **More info › Run anyway**, see
> [SIGNING.md](docs/SIGNING.md)), and some features are only
> tested in CI. What does not work yet is listed, honestly, in
> [KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) and the
> [self-critique](docs/AUTOCRITIQUE.md).

---

## Contents

[Why OxideFox](#why-oxidefox) · [Screenshots](#screenshots) ·
[Get started](#get-started) · [What's inside](#whats-inside) ·
[Measured, not promised](#measured-not-promised) ·
[How it compares](#how-oxidefox-compares) · [Architecture](#architecture) ·
[The 15 HUD tools](#the-15-hud-tools) · [Build from source](#build-from-source) ·
[Contribute](#contribute) · [Documentation](#documentation) ·
[Code signing policy](#code-signing-policy)

## Why OxideFox

| | |
|---|---|
| 🛡️ **Protected by default** | uBlock Origin with its strongest lists, strict tracking protection, HTTPS-Only, encrypted DNS (Quad9), Global Privacy Control — and Google, banks and video sites still work. A lowered protection is always named and asked for, never silent. |
| 🪶 **Light, without surprises** | Memory levels that trim Gecko after the start and when you are idle. Tab sleep is **off** by default: your tabs stay loaded until *you* decide otherwise. |
| 🧰 **Made for building the web** | Alt+Click any element to get its HTML and CSS as an AI prompt, a design-system extractor, a responsive wall, a UI craft audit, network-to-TypeScript, a form filler — 15 tools, offline. |
| 🤖 **AI agents on a leash** | Claude Code, Codex or Cursor can read and drive real tabs through a local JSON-RPC daemon, but OxideFox asks you before every click or typing, only you can answer, never on a bank or payment page, only on the sites you allow if you wish, and every action is logged on your PC. |
| 🇫🇷 **French and English, first-class** | The interface, the HUD, the menus, the help and the guides; 8 interface languages ship with the engine. |
| 🔓 **Open and local** | No account, no telemetry, no sponsored content. MPL-2.0. A Rust core with zero third-party crates. |

## Screenshots

<p align="center"><img src="assets/screenshots/browser-window.png" alt="The real OxideFox window on Windows: the vertical tab rail on the left, a pill-shaped address bar, uBlock Origin and the HUD in the toolbar, the page floating as a rounded card on the accent gradient"/></p>
<p align="center"><sub><b>The packaged browser on Windows</b> (Gecko 162, captured by CI): the vertical tab rail, the pill-shaped address bar, the page as a card on the accent gradient.</sub></p>

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/start.png" alt="The start page: greeting and clock, the search box, shortcuts and OxideFox tools"/></td>
    <td width="50%"><img src="assets/screenshots/search.png" alt="OxideFox Search: forty results from seven sources merged into one list, with filters and per-source timing"/></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Start page</b> — search, shortcuts, the OxideFox tools; the note at the top says that protections are lowered</sub></td>
    <td align="center"><sub><b>OxideFox Search</b> (<code>!all</code>) — seven sources answered in 585 ms, 40 results in one list without duplicates, each source's timing</sub></td>
  </tr>
  <tr>
    <td><img src="assets/screenshots/settings.png" alt="Settings: the protection summary, with the blocker off and custom prefs shown in yellow, and the appearance section"/></td>
    <td><img src="assets/screenshots/customize.png" alt="Customising the start page: backgrounds and what to show"/></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Settings</b> — the protection level at a glance; CI runs with the blocker off and test prefs, and Settings says so in yellow instead of hiding it</sub></td>
    <td align="center"><sub><b>Customise</b> — ten backgrounds or your own photo, and what the start page shows</sub></td>
  </tr>
  <tr>
    <td><img src="assets/screenshots/welcome.png" alt="The welcome page: look, accent colour and browser language"/></td>
    <td valign="middle"><sub><b>Welcome page</b> — on the first start: Nocturne or Paper, the accent colour, the language (eight ship with the engine), then search engine, import and default browser.</sub></td>
  </tr>
</table>

<sub>Every picture here is the real packaged browser on GitHub's <code>windows-latest</code> runner (Windows Server, no GPU), taken by CI's screenshot tour on the 0.14 code; a manual CI run with <i>publish_screenshots</i> refreshes them. CI captures the real browser at every push (artifacts <code>OxideFox-screenshots-*</code>).</sub>

## Get started

| System | Download | What you get |
|---|---|---|
| **Windows 10/11** (x64), installer | `OxideFox-…-windows-x64-setup.exe` | the complete browser, installed for you only (no administrator rights) |
| **Windows 10/11** (x64), portable | `OxideFox-…-windows-x64.zip` | the same browser, to extract anywhere |
| Extension only | `oxidefox-hud-….xpi` | the HUD, for an existing Firefox |

1. Download the installer (or the zip) from the
   [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases).
2. Run the installer; with the zip, **extract the whole archive**
   (right-click › *Extract All…*).
3. Start **OxideFox** from the Start menu, or double-click **`OxideFox.exe`**.
   Windows may warn about an unknown publisher the first time (the program
   is not signed yet): [SIGNING.md](docs/SIGNING.md) explains why and what
   to click.

OxideFox is built for **Windows only for now**: the Linux and macOS
packages are paused ([PLATFORMS.md](docs/PLATFORMS.md));
v0.13.0-preview.1 is the last release that has them.

The welcome page lets you choose the theme, accent colour and search engine,
import from another browser, and make OxideFox your default browser.
Your data live in `%LOCALAPPDATA%\OxideFox`, apart from any other browser;
uninstalling or deleting the program folder keeps them.

<details>
<summary><b>Other ways to install</b></summary>

```powershell
scoop install https://raw.githubusercontent.com/Pineapple-Dev-s/oxidefox/main/packaging/scoop/oxidefox.json
winget install --manifest packaging\winget
oxidefox-cli install --desktop      # copy to %LOCALAPPDATA%\Programs, no admin rights
```

An empty `portable.txt` next to `OxideFox.exe` keeps everything in a `data`
folder beside it (USB stick). Administrators: [ENTERPRISE.md](docs/ENTERPRISE.md)
(Group Policy templates, `policies.json`, silent install).
</details>

<details>
<summary><b>Something went wrong?</b></summary>

- **A window opens and closes / "opened from inside the .zip file":** extract
  the whole archive first, then run `OxideFox.exe` from the extracted folder.
- **"Windows protected your PC":** previews are not signed yet — *More info › Run anyway*.
- **Nothing happens:** run `oxidefox-cli doctor` (it says what to fix, and
  `--fix` repairs the usual problems), or read `launch.log` with `oxidefox-cli logs`.
- More in [USAGE.md › Troubleshooting](docs/USAGE.md#troubleshooting-windows)
  and [KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).
</details>

**Shortcuts to remember:** <kbd>Alt</kbd>+<kbd>K</kbd> command bar ·
<kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> HUD sidebar (AI assistant,
library, tools) · <kbd>Alt</kbd>+Click copy an element as a prompt ·
<kbd>Alt</kbd>+<kbd>X</kbd> UI audit · <kbd>F1</kbd> help · <kbd>Ctrl</kbd>+<kbd>,</kbd> settings.

## What's inside

### Privacy and security

- **Three levels** — *Balanced*, *Strict* (default: sign-ins keep working) and
  *Paranoid* (fingerprinting resistance, memory-only cache, DNS over HTTPS
  without fallback). Settings show the current level at a glance.
- **uBlock Origin** bundled and signed, with the *Maximum* lists (URL
  tracking, phishing, cookie notices, annoyances, your region) or its
  standard set.
- **Clipboard guard** — a password copied from the password manager leaves
  the clipboard 30 seconds later, unless you copied something else since.
- **Clear error pages** — an expired certificate or an unknown site stops on
  an explanatory page; CI checks both on the packaged engine.
- **Engine integrity** checked at every start, an **audit log** of sensitive
  actions, a network check, and self-updates verified against `SHA256SUMS.txt`
  with a one-click rollback.
- **Tor, done right** — `.onion` links and *Open link in Tor Browser* go to
  the official Tor Browser; OxideFox never pretends to anonymise
  ([why](#why-is-tor-not-built-in)).
- Every connection the browser makes, and how to turn it off:
  [PRIVACY.md](docs/PRIVACY.md) ([en français](docs/PRIVACY.fr.md)). Reporting a vulnerability: [SECURITY.md](SECURITY.md).

### Everyday comfort

- **OxideFox Search**: add `!all` to your words and DuckDuckGo, Wikipedia,
  MDN, Stack Overflow, GitHub, Hacker News and npm answer at once, merged
  into one list without duplicates (pages several sources agree on first),
  straight from your browser; `-word` and `site:` narrow it, the arrow keys
  walk it; 36 `!bangs` (`!w`, `!gh`, `!yt`, `!maps`…) for the rest.
- A **"Spaces" look** in the spirit of Arc and Zen: the window is a soft
  gradient generated from your accent colour, the page floats on it as a
  rounded card, tabs live in a vertical rail that expands on hover; Inter
  and Instrument Serif bundled (never downloaded); light or dark with the
  system.
- A **start page** with search suggestions, shortcuts in folders (keyboard
  friendly), recent downloads and closed tabs, and a layout you can export.
- **Profiles** (Perso, Travail…), a guest window, **backups** every week with
  checksums, and `backup export --full` to move a whole profile to another PC.
- **Import** from Chrome, Edge or Firefox; bookmarks kept in step between PCs
  through a file (OneDrive…); container tabs; on-device translation.
- **French everywhere** — the HUD's panels and toasts, the right-click menus,
  the shortcut names, the error pages and DevTools follow the browser's language.

### For developers and AI agents

- **15 HUD tools** (below), the **DevTools › OxideFox** panel and the
  sidebar's AI assistant (your provider, your key, encrypted on your PC).
- A **local daemon** speaking JSON-RPC over TCP, WebSocket and HTTP on
  `127.0.0.1` — [API.md](docs/API.md), an [OpenRPC description](docs/openrpc.json),
  clients and an MCP server in [examples/](examples).
- **Supervised agents** — per-site permissions (`deny`, `read`, `confirm_all`…),
  in-page confirmation that only you can answer, secrets redacted, three
  refusals block the agent, a local `agent-log.jsonl`.
- `oxidefox dev` shows local servers, Docker containers and the Git state
  of a folder in one look; `oxidefox search`, `oxidefox memory --watch`, and
  32 commands in all — see [USAGE.md › Keep it running](docs/USAGE.md#keep-it-running).

## Measured, not promised

**Against Brave, on Windows 11** (December 2026, OxideFox 0.13, *saver*
with uBlock Origin, a used profile; GitHub's `windows-latest` runners,
which have **no GPU**; private working set of every process, read 45 s
after the tabs open; three runs per job and, for six sites, three jobs per
run; [the memory lab](.github/workflows/memory-lab.yml), round 29 in
[MEMORY-LAB.md](docs/MEMORY-LAB.md)):

| Workload | OxideFox | Brave | OxideFox / Brave |
|---|---|---|---|
| 6 sites open (6 jobs, two lab runs) | 756–821 MB (medians 805 and 772) | 416–468 MB | 1.62–1.97 × |
| 20 sites open | 1,838–1,864 MB | 1,193–1,216 MB | 1.53–1.54 × |
| Browsing (6 tabs following links) | 804 MB | 900 MB | 0.89 × |
| Idle CPU, 6 sites | 1.8–6.6 % of a core | 0.9–2.2 % | — |

**Brave is lighter with tabs open, by 1.5 to 2 ×; OxideFox is lighter only
when browsing from link to link.** On these runners about 90 MB of
OxideFox's main process is software rendering (`gfx/webrender/swgl`) that
a PC with a graphics card does not pay; it has not yet been measured on a
real PC ([MEASURE-WINDOWS.md](docs/MEASURE-WINDOWS.md) runs the same
measurement on yours). One run of a six-site job can differ from the next by 100 MB, so
no gain under that is claimed from a single job.

Rounds 30 to 32, on the 0.14 code, gave the same picture: six sites
751–809 MB against about 430 MB, twenty sites 1,822 MB against 1,230 MB
with the shipped trimmer, browsing 794 MB against 863 MB (0.92 ×), and
idle CPU at rest above Brave's (twenty sites 14.6 % against 12.7 % of a
core, six sites 5 to 11.5 % against 1 to 1.6 %). The 0.14 changes that cut
background work (uBlock's list checks, Firefox's hidden new-tab feeds) are
**not claimed as a memory or CPU gain**: the runs disagree.

**Against Chrome, Edge and stock Firefox, on Windows** (round 33, the same
lab and runners; each browser as it ships, a used profile, no blocker
added, OxideFox *saver* with uBlock Origin; three jobs per row; the
runner's own Chrome, Edge and Firefox 161.0.1):

| Workload | OxideFox | Chrome | Edge | Firefox |
|---|---|---|---|---|
| 6 sites open | 739–828 MB | 894 MB | 977 MB | 1,111–1,156 MB |
| OxideFox / that browser, 6 sites | — | 0.84 × | 0.85 × | 0.66–0.68 × |
| 20 sites open | 1,540–2,003 MB | 1,406 MB | 1,735 MB | 2,098–2,268 MB |
| OxideFox / that browser, 20 sites | — | **1.41 ×** | 0.89 × | 0.85–0.88 × |

**With six tabs OxideFox uses less memory than Edge and stock Firefox** in
every job (ranges 616–841 MB against Edge's 913–1,046; against Firefox,
three runs, never an overlap). Against Chrome the six-site median is lower
too, but one Chrome job settled at 419 MB, so that one is not a claim.
**With twenty tabs Chrome's median is lighter by 1.4 ×**, stock Firefox
stays heavier than OxideFox (no overlap in two runs of three), and the Edge
ratio is not a claim: in each twenty-site row one OxideFox job of three
fell to about 1,000 MB, which widens its range. Brave stays the lightest of all (table above). Part
of OxideFox's lead with six sites is uBlock Origin, which keeps ads out of
the pages; the others ran without a blocker, as they ship.

Failures are published as plainly as gains: [MEMORY-LAB.md › Every lever
at a glance](docs/MEMORY-LAB.md#every-lever-at-a-glance) lists every lever
tried, including the many that gained nothing.

Older rounds (Linux, paused since December 2026; Windows before round 17,
read after the launcher's 2-minute memory pass) gave lower ratios and are
kept in [MEMORY-LAB.md](docs/MEMORY-LAB.md), not compared with these.

From the older Linux rounds (rounds 8 and 9 of the lab, December 2026,
OxideFox 0.11, GitHub `ubuntu-latest` runners without GPU, PSS, **one job
per row**: indications, not claims, under today's rule of three jobs and
non-overlapping ranges), where OxideFox's megabytes go (six sites, settled,
Gecko's own reporters):
the main process about 255 MB (of which 87 MB of software rendering on the
GPU-less CI machine), six site processes 280 MB, uBlock Origin's own process
130 MB (its filter lists, 91 MB). What was measured, one lever at a time:

- shipped in *saver*: a tighter JavaScript heap (8 MB nursery, balanced
  limits: about −100 MB) and memory passes 30 s and 120 s after the start;
- uBlock's default lists instead of the Maximum ones: −31 MB (1.25 ×);
- *extreme* (sites share processes except the sensitive ones): −53 MB;
- **uBlock Origin Lite** instead of uBlock Origin (its filters run inside
  Gecko, no page kept running): −59 MB (1.17 ×), −125 MB at idle; with
  *extreme*, 745 vs 656 MB (1.14 ×; 1.03 × right after loading). It blocks
  less (no dynamic filtering, cosmetic filters need a permission): not the
  default, but one setting away (`oxidefox config set blocker lite`);
- no blocker at all: only −32 MB, as ads then fill the pages;
- nothing measurable, so not shipped: extensions in the main process (and
  less safe), smaller caches, one process per site, fewer GC threads, a
  2 MB nursery, no optimising JIT, one WebRender thread, smaller WebRender
  tiles or surfaces, site isolation off.

The first CI bench (December 2026, OxideFox 0.10, one GitHub
`ubuntu-latest` runner without GPU, one run; proportional memory, PSS, of
every browser process; 6 real sites, then minimised, then idle tabs slept),
before that work, so you can judge for yourself:

| Configuration | Idle | 6 sites | After the trim | Idle tabs slept |
|---|---|---|---|---|
| OxideFox, *saver* + uBlock, first launch | 1,012 MB | 1,277 MB | 969 MB | 739 MB |
| OxideFox, *saver* + uBlock, second launch (uBlock's background page did not run in this one, a bench bug since fixed) | 486 MB | 943 MB | 793 MB | 580 MB |
| Chrome 158, same sites | — | 1,146 MB | — | — |
| Firefox 162 (stock profile), same sites, driven the same way | — | 1,413 MB | — | — |
| Edge 158 · Brave (Chromium 159), same sites | — | 1,207 MB · 771 MB | — | — |

With 20 sites (same bench, one run), Chrome used **1,662 MB** and OxideFox *saver* + uBlock
**2,405 MB** (2,047 MB after its automatic trim): Chrome is lighter there,
and we say so (round 33 on Windows, above, says the same: 1.41 ×). Stock Firefox 162 on those 20 sites, opened the same way
(tab by tab over Marionette): **2,853 MB** in 62 processes, against
OxideFox's **2,398 MB** in 28 in the same run; Edge 1,759 MB, Brave
1,574 MB (CI 48434517734, OxideFox 0.12, one Linux runner, one run). uBlock blocked or neutralised 5 of 5 test ad servers. The
complete, dated measurements are in the [CHANGELOG](CHANGELOG.md) and the
CI logs.

## How OxideFox compares

An honest comparison with browsers that share some of its goals (defaults as
shipped; each can be configured further):

| | **OxideFox** | Brave | LibreWolf | Mullvad Browser |
|---|---|---|---|---|
| Engine | Gecko (Mozilla's unbranded build) | Chromium | Gecko | Gecko (Tor Browser's) |
| Ad and tracker blocking | uBlock Origin, Maximum lists | built-in Shields | uBlock Origin | uBlock Origin |
| Full Manifest V2 blockers | ✅ | ⚠️ temporary | ✅ | ✅ |
| Google sign-in by default | ✅ (Strict level) | ✅ | ⚠️ some sites break (RFP on) | ⚠️ often challenged |
| Fingerprinting | strict ETP; full RFP at *Paranoid* | randomisation | RFP on | uniform fingerprint (strongest) |
| Telemetry | none | some, opt-out | none | none |
| Sponsored content / crypto | none | Rewards, Wallet, News (can be turned off) | none | none |
| Developer tooling | 15 HUD tools, local JSON-RPC daemon | DevTools | DevTools | DevTools |
| Supervised AI agents | ✅ confirmation, redaction, local log | Leo assistant | ❌ | ❌ |
| Memory | trimmed Gecko prefs, no tab unloading by default | Chromium (more per tab) | stock Gecko | stock Gecko |
| Anonymity by IP | ❌ (hands off to Tor Browser) | Tor windows | ❌ | ❌ (built for a VPN) |
| Signed builds and auto-updates | ❌ not yet (preview) | ✅ | ✅ | ✅ |

If you need anonymity, use **Tor Browser**; for the strongest
anti-fingerprinting with a VPN, **Mullvad Browser** is built for it.
OxideFox is for daily signed-in use and development with strong defaults.

### Why Gecko, and not Chromium or Servo?

- **Chromium** dropped full Manifest V2: uBlock Origin, the blocker that
  keeps sites light and private, only runs in its reduced "Lite" form
  there. On Gecko it runs in full, with dynamic filtering and cosmetic
  rules. Gecko also gives an independent engine (one more than the
  Chromium monoculture), Fission site isolation, and enterprise policies
  and prefs deep enough to change the engine's behaviour without
  rebuilding it.
- **Servo** is a promising Rust engine, but it does not yet load the web
  people use every day reliably (Google sign-in, complex web apps, video
  calls), has no extension system for a blocker, and no security update
  process for a daily browser. OxideFox's Rust is in the launcher, the
  daemon and the tooling around the engine; the engine stays Gecko,
  tuned (every pref checked against Gecko's source in CI).

### Why is Tor not built in?

Doing Tor well means Tor Browser's whole set of patches (uniform
fingerprint, circuit isolation, letterboxing) and a release cadence that
follows Tor's security fixes. A browser that merely routes through Tor
looks unique and leaks more than it hides. So OxideFox hands `.onion` links
to the official Tor Browser, installed separately (`oxidefox tor --install`),
and never sends its own traffic through Tor.

## Architecture

<div align="center">
  <img src="assets/brand/architecture-diagram.svg" alt="OxideFox's four layers: hardened Gecko, the HUD, the Rust daemon, AI agents" width="100%"/>
</div>

1. **Hardened Gecko** — Mozilla's official unbranded build, renamed OxideFox,
   with OxideFox's prefs, enterprise policies, chrome styles and language packs.
2. **The HUD** (`browser-ui/`) — a WebExtension: start, settings and help
   pages, the sidebar, the in-page overlay and the 15 tools.
3. **The Rust launcher and daemon** (`crates/`) — one executable that finds
   the engine, writes the profile, serves the daemon from a thread and keeps
   backups and updates; standard library only, no third-party crates.
4. **Clients** — the `oxidefox` CLI, AI agents and your scripts, all on `127.0.0.1`.

Details in [ARCHITECTURE.md](ARCHITECTURE.md).

## The 15 HUD tools

Each tool is a *slot* with its own files on the Rust side, the UI side and
a spec, so contributors and agents never collide.

| ID | Tool | Open it with | Spec |
|---|---|---|---|
| `m01` | **Element Stealer** — Alt+Click an element, get its DOM, CSS and motion as a prompt | <kbd>Alt</kbd>+Click · command bar | [m01](docs/specs/m01.md) |
| `m02` | **Skill Extractor** — a page's design system as OKLCH tokens and a `SKILL.md` | command bar (<kbd>Alt</kbd>+<kbd>K</kbd>) | [m02](docs/specs/m02.md) |
| `m03` | **Console Error Pipe** — deduplicated, redacted errors for your agent | DevTools › OxideFox | [m03](docs/specs/m03.md) |
| `m04` | **Onion Skin Split** — compare a reference and your localhost | HUD sidebar | [m04](docs/specs/m04.md) |
| `m05` | **Visual Vibe Tweaker** — edit CSS live, get the exact change as a prompt | command bar | [m05](docs/specs/m05.md) |
| `m06` | **Responsive Sync Wall** — several viewports scrolling together | start page › *Responsive wall* | [m06](docs/specs/m06.md) |
| `m07` | **WebGL Shader Radar** — frame profiler and shader dump | command bar | [m07](docs/specs/m07.md) |
| `m08` | **Network To Code** — real API traffic as TypeScript, Zod and a Rust mock | DevTools › OxideFox | [m08](docs/specs/m08.md) |
| `m09` | **Skills Prompt Vault** — your prompts; 1,000 of them searched in about 1 ms (median, a CI test) | command bar | [m09](docs/specs/m09.md) |
| `m10` | **Agent Tab Pilot** — the opt-in bridge that lets agents drive a tab | agent opt-in, per tab | [m10](docs/specs/m10.md) |
| `m11` | **Command Bar** — every command, search engine and open tab | <kbd>Alt</kbd>+<kbd>K</kbd> | [m11](docs/specs/m11.md) |
| `m12` | **Anti-Slop X-Ray** — a live /100 audit of a page's UI craft | <kbd>Alt</kbd>+<kbd>X</kbd> | [m12](docs/specs/m12.md) |
| `m13` | **Git Repo Workspaces** — tabs bound to a repository, port radar | HUD sidebar | [m13](docs/specs/m13.md) |
| `m14` | **Dev Test Armory** — form filler, JWT decoder, UUIDv7, OKLCH lab | command bar (<kbd>Alt</kbd>+<kbd>K</kbd>) | [m14](docs/specs/m14.md) |
| `m15` | **Vertical Zen Chrome** — collapsible vertical tabs and Zen mode | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | [m15](docs/specs/m15.md) |

Try them all in your browser, no install: **[the live workbench](https://pineapple-dev-s.github.io/oxidefox/)**
runs the real modules against the same in-process daemon bridge.

## Build from source

You need Rust 1.70 or newer and Node.js (CI uses 22); nothing is downloaded
at build time.

```bash
cargo test --workspace --offline                                   # the Rust workspace
cargo run -q -p oxidefox-cli --offline -- launch                   # bundled engine, else an installed Firefox
cargo run -q -p oxidefox-cli --offline -- launch --dry-run         # print the plan only
cargo run -q -p oxidefox-cli --offline -- call capability.execute '{"id":"m12"}'
bash scripts/verify.sh                                             # everything CI runs
```

`python3 scripts/package-browser.py --target windows-x64` builds the
standalone archive (it fetches Mozilla's unbranded Gecko). Every setting,
every command and the building blocks are in **[docs/USAGE.md](docs/USAGE.md)**;
no Rust toolchain at hand? [AGENTS.md](AGENTS.md) has a 15-second bootstrap.

## Contribute

1. Pick a free slot in the [table above](#the-15-hud-tools) (or propose one
   with the [capability proposal](.github/ISSUE_TEMPLATE/capability_proposal.yml)).
2. Claim it in its issue (`[m01]` … `[m15]`) and stay inside its files —
   `scripts/check-slot-boundaries.mjs` checks it.
3. Run `bash scripts/verify.sh`; when it is green, open a pull request with
   `Closes #<number>`.

No npm install, no lockfile, no network: `cargo --offline` and `node --test`.
Read [CONTRIBUTING.md](CONTRIBUTING.md) ([en français](docs/CONTRIBUER.fr.md))
and the [code of conduct](CODE_OF_CONDUCT.md); AI agents follow [AGENTS.md](AGENTS.md).

## Documentation

| For | Read |
|---|---|
| Using OxideFox | [FAQ.md](docs/FAQ.md) ([en français](docs/FAQ.fr.md)) · [GUIDE.fr.md](docs/GUIDE.fr.md) (français) · [USAGE.md](docs/USAGE.md) (every setting and command) · [MIGRATION.md](docs/MIGRATION.md) (from Chrome, Edge, Firefox) · [KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md) ([en français](docs/KNOWN_ISSUES.fr.md)) |
| Privacy and security | [PRIVACY.md](docs/PRIVACY.md) ([en français](docs/PRIVACY.fr.md)) · [SECURITY.md](SECURITY.md) · [THIRD-PARTY.md](THIRD-PARTY.md) |
| Administrators | [ENTERPRISE.md](docs/ENTERPRISE.md) |
| Developers and agents | [ARCHITECTURE.md](ARCHITECTURE.md) · [API.md](docs/API.md) · [openrpc.json](docs/openrpc.json) · [PROMPTS.md](docs/PROMPTS.md) · [specs](docs/specs) |
| The project | [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](docs/ROADMAP.md) · [AUTOCRITIQUE.md](docs/AUTOCRITIQUE.md) · [BRAND.md](docs/BRAND.md) |

## Code signing policy

**Status: OxideFox's Windows files are not signed yet**, so SmartScreen
warns on first start; [SIGNING.md](docs/SIGNING.md) says how to check a
download and get past the warning. An application to the SignPath
Foundation's free signing for open source is being prepared; until it is
granted, no file of a release claims a signature.

When releases are signed, this is how:

- **What is signed**: only files built by this repository's
  [release workflow](.github/workflows/release.yml) from a tagged commit on
  GitHub's runners (`OxideFox.exe`, `oxidefox-cli.exe` and the installer). The
  bundled engine stays Mozilla's own signed build; uBlock Origin stays
  signed by Mozilla's add-on store.
- **Roles**: committer and reviewer: [MaxLananas](https://github.com/MaxLananas)
  (every change goes through a pull request and CI); approver of each
  signing request: the same maintainer, by hand, release by release, with
  two-factor authentication on GitHub and SignPath.
- **Provenance**: every release archive already carries a GitHub build
  attestation and a `SHA256SUMS.txt`, which OxideFox's own updater checks
  before installing anything.
- **Privacy**: OxideFox sends nothing about you to its authors; the
  connections it does make (update check, filter lists, the search engine
  and AI provider you choose) are listed in [PRIVACY.md](docs/PRIVACY.md).

## License

[Mozilla Public License 2.0](LICENSE). OxideFox is built on Gecko by Mozilla
and bundles uBlock Origin (GPLv3) and Mozilla's language packs; see
[THIRD-PARTY.md](THIRD-PARTY.md). Firefox is a trademark of the Mozilla
Foundation; OxideFox is an independent project, not endorsed by Mozilla.
