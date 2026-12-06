<div align="center">
  <img src="assets/brand/hero-banner.svg" alt="OxideFox — hardened, AI-native browser control plane" width="100%"/>
</div>

<div align="center">
  <img src="assets/brand/logo.svg" alt="OxideFox logo" width="72" height="72"/>
  <h1>OxideFox</h1>
  <p><strong>The hardened, AI-native browser control plane. Zero-dependency Rust core. 15 capability slots. Built for humans and an agent swarm, in parallel.</strong></p>
</div>

<div align="center">
  <a href="https://github.com/Pineapple-Dev-s/oxidefox/actions/workflows/ci.yml"><img alt="CI Status" src="https://github.com/Pineapple-Dev-s/oxidefox/actions/workflows/ci.yml/badge.svg" /></a>
  <img alt="License" src="https://img.shields.io/badge/License-MPL--2.0-FF4F00?style=flat-square" />
  <img alt="Rust" src="https://img.shields.io/badge/Rust-std%20only-FFB000?style=flat-square" />
  <img alt="Dependencies" src="https://img.shields.io/badge/dependencies-zero-27272A?style=flat-square" />
  <img alt="Telemetry" src="https://img.shields.io/badge/Telemetry-zero-A1A1AA?style=flat-square" />
  <img alt="PRs" src="https://img.shields.io/badge/PRs-welcome-FF4F00?style=flat-square" />
</div>

---

## Why OxideFox exists

**Chromium crippled ad-blockers with Manifest V3. Electron dev-browsers burn 4 GB of RAM. And AI coding agents are still flying blind outside `localhost`.**

**OxideFox** fixes all three.

It is a hardened, AI-native browser control plane built on a **zero-dependency Rust daemon** that speaks a line-oriented **JSON-RPC** protocol over TCP. A privileged browser HUD (a Gecko WebExtension plus a standalone workbench) exposes **15 capability slots** that turn the live page — its DOM, CSS, console, network, viewports, and design system — into structured, agent-ready signals. Humans get a 120 Hz, obsidian-grade browser. Agents get a deterministic, token-scoped, opt-in control surface they can drive in parallel.

No telemetry. No studies. No Pocket. No bloat. No `crates.io` at build time.

## Vision

A personal browser for people who build the web: one window for signing in
to Google every day and for developing, with the strongest protection that
keeps those sites working, the least memory Gecko allows **without ever
unloading a tab behind your back**, and AI agents that may do a lot but must
ask before anything important. Everything stays on your PC.

What OxideFox does **not** promise: zero tracking, zero viruses, or a blocker
no site can detect. It reduces tracking and blocks what its lists know; a
site can still notice or refuse. When a site breaks, OxideFox never lowers a
protection silently: it says what it costs and asks.

## How OxideFox compares

An honest comparison with browsers that share some of its goals (defaults as
shipped; each can be configured further):

| | **OxideFox** | Brave | LibreWolf | Mullvad Browser |
|---|---|---|---|---|
| Engine | Gecko (Firefox ESR / unbranded) | Chromium | Gecko | Gecko (Tor Browser's) |
| Ad and tracker blocking | uBlock Origin, Maximum lists, by policy | built-in Shields (Rust) | uBlock Origin | uBlock Origin |
| Full Manifest V2 blockers | ✅ | ⚠️ MV2 support is temporary | ✅ | ✅ |
| Google sign-in by default | ✅ (Strict level) | ✅ | ⚠️ some sites break (RFP on) | ⚠️ often challenged |
| Fingerprinting | strict ETP; full RFP only at *Paranoid* | randomisation | RFP on | uniform fingerprint (strongest) |
| Telemetry | none | some, opt-out | none | none |
| Sponsored content / crypto | none | Brave Rewards, Wallet, News (can be turned off) | none | none |
| Developer tooling | 15 HUD capabilities, local JSON-RPC daemon, agent bridge | DevTools | DevTools | DevTools |
| Supervised AI agents | ✅ confirmation, redaction, local log | Leo assistant | ❌ | ❌ |
| Memory | trimmed Gecko prefs, no tab unloading | Chromium (more per tab) | stock Gecko | stock Gecko |
| Anonymity by IP | ❌ (hands off to Tor Browser) | Tor windows | ❌ | ❌ (built for a VPN) |
| Signed builds and auto-updates | ❌ not yet (preview) | ✅ | ✅ | ✅ |

If you need anonymity, use **Tor Browser**; if you need the strongest
anti-fingerprinting with a VPN, **Mullvad Browser** is built for it.
OxideFox is for daily signed-in use and development with strong defaults.

### Why is Tor not built in?

Doing Tor well means Tor Browser's whole set of patches (uniform
fingerprint, circuit isolation, letterboxing) and a release cadence that
follows Tor's security fixes. A browser that merely routes through Tor
looks unique and leaks more than it hides. So OxideFox hands `.onion` links
and *Open link in Tor Browser* to the official Tor Browser, installed
separately (`oxidefox tor --install`), and never sends its own traffic
through Tor.

## Architecture

<div align="center">
  <img src="assets/brand/architecture-diagram.svg" alt="OxideFox four-layer architecture" width="100%"/>
</div>

OxideFox is four layers connected by one zero-dependency IPC bus:

1. **Hardened Gecko Runtime** — `user.js`, `policies.json`, `userChrome.css`, WebRender pinned to 120 Hz.
2. **Privileged Browser HUD & 15 UI Capabilities** — `browser-ui/` WebExtension, content script, devtools panel, sidebar, and an interactive workbench.
3. **Zero-Dep Multi-Threaded Rust Daemon** — `crates/oxidefox-daemon`, a `std::net` TCP server with a `CapabilityRegistry` and a bounded, thread-safe `RingBuffer<T>`.
4. **AI Coding Agents** — `Claude Code`, `Cursor`, `Codex`, and the `oxidefox` CLI consume the JSON-RPC surface.

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full design.

## The 15 capability slots

Every slot is pre-wired on both the Rust and UI side, and owns a strict set of files. Each has a dedicated spec in [`docs/specs/`](docs/specs).

| ID | Capability | Status | Shortcut | Target files | Spec |
|---|---|---|---|---|---|
| `m01` | Element Stealer — Alt+Click surgical DOM/CSS/motion extractor | ✅ wired | `Alt+Click` | `browser-ui/src/capabilities/m01-element-stealer/`, `crates/.../m01_element_stealer.rs` | [`m01.md`](docs/specs/m01.md) |
| `m02` | Skill Extractor — design-system scanner → OKLCH + `SKILL.md` | ✅ wired | `Alt+Shift+S` | `browser-ui/src/capabilities/m02-skill-extractor/`, `crates/.../m02_skill_extractor.rs` | [`m02.md`](docs/specs/m02.md) |
| `m03` | Console Error Pipe — deduplicating error → agent feed | ✅ wired | `Alt+E` | `browser-ui/src/capabilities/m03-console-error-pipe/`, `crates/.../m03_console_error_pipe.rs` | [`m03.md`](docs/specs/m03.md) |
| `m04` | Onion Skin Split — reference ↔ localhost split-view overlay | ✅ wired | `Alt+O` | `browser-ui/src/capabilities/m04-onion-skin-split/`, `crates/.../m04_onion_skin_split.rs` | [`m04.md`](docs/specs/m04.md) |
| `m05` | Visual Vibe Tweaker — live CSS editor → exact code prompt | ✅ wired | `Alt+V` | `browser-ui/src/capabilities/m05-visual-vibe-tweaker/`, `crates/.../m05_visual_vibe_tweaker.rs` | [`m05.md`](docs/specs/m05.md) |
| `m06` | Responsive Sync Wall — synchronized multi-viewport matrix | ✅ wired | `Alt+R` | `browser-ui/src/capabilities/m06-responsive-sync-wall/`, `crates/.../m06_responsive_sync_wall.rs` | [`m06.md`](docs/specs/m06.md) |
| `m07` | WebGL Shader Radar — 120 Hz frame profiler & shader dumper | ✅ wired | `Alt+G` | `browser-ui/src/capabilities/m07-webgl-shader-radar/`, `crates/.../m07_webgl_shader_radar.rs` | [`m07.md`](docs/specs/m07.md) |
| `m08` | Network To Code — API sniffer → TS types, Zod, Rust mock | ✅ wired | `Alt+N` | `browser-ui/src/capabilities/m08-network-to-code/`, `crates/.../m08_network_to_code.rs` | [`m08.md`](docs/specs/m08.md) |
| `m09` | Skills Prompt Vault — sub-2 ms Rust-indexed skill vault | ✅ wired | `Cmd+Shift+S` | `browser-ui/src/capabilities/m09-skills-prompt-vault/`, `crates/.../m09_skills_prompt_vault.rs` | [`m09.md`](docs/specs/m09.md) |
| `m10` | Agent Tab Pilot — token-scoped tab automation bridge | ✅ wired | `Alt+Tab` | `browser-ui/src/capabilities/m10-agent-tab-pilot/`, `crates/.../m10_agent_tab_pilot.rs` | [`m10.md`](docs/specs/m10.md) |
| `m11` | Raycast Command Bar — zero-dep `<10 ms` `Cmd+K` fuzzy bar | ✅ wired | `Cmd+K` | `browser-ui/src/capabilities/m11-raycast-command-bar/`, `crates/.../m11_raycast_command_bar.rs` | [`m11.md`](docs/specs/m11.md) |
| `m12` | Anti-Slop X-Ray — live `/100` UI craft auditor | ✅ wired | `Alt+X` | `browser-ui/src/capabilities/m12-anti-slop-xray/`, `crates/.../m12_anti_slop_xray.rs` | [`m12.md`](docs/specs/m12.md) |
| `m13` | Git Repo Workspaces — repo-bound tabs & port radar | ✅ wired | `Alt+W` | `browser-ui/src/capabilities/m13-git-repo-workspaces/`, `crates/.../m13_git_repo_workspaces.rs` | [`m13.md`](docs/specs/m13.md) |
| `m14` | Dev Test Armory — offline form filler, JWT, UUIDv7, OKLCH lab | ✅ wired | `Alt+T` | `browser-ui/src/capabilities/m14-dev-test-armory/`, `crates/.../m14_dev_test_armory.rs` | [`m14.md`](docs/specs/m14.md) |
| `m15` | Vertical Zen Chrome — 120 fp collapsible tabs & Zen mode | ✅ wired | `Cmd+Shift+Z` | `browser-ui/src/capabilities/m15-vertical-zen-chrome/`, `engine/chrome/slots/m15-vertical-zen-chrome.css` | [`m15.md`](docs/specs/m15.md) |

## Download

The [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases) hosts the **standalone browser** for Windows (x64) and Linux (x64). Extract the whole archive and run `OxideFox.exe` (or `./OxideFox`). Nothing else is needed:

```
OxideFox(.exe)    desktop entry point (oxidefox-browser): engine + profile + daemon + HUD
oxidefox-cli(.exe) CLI and daemon (`oxidefox-cli launch` is the same as OxideFox.exe, with flags)
gecko/            Mozilla's official unbranded Gecko build, rebranded OxideFox, with policies
browser-ui/       the HUD extension
```

The CLI is `oxidefox-cli` in the package (`oxidefox` in a source build): Windows file names ignore case, and an `oxidefox.exe` next to `OxideFox.exe` overwrote it in 0.6.0 and earlier, so a double-click opened the CLI, which printed its help and closed. The packager now refuses names that differ only by case and checks that `OxideFox.exe` is a GUI program, and CI starts `OxideFox.exe` exactly as a double-click does (`browser-e2e.mjs --gui`).

`scripts/package-browser.py` assembles the archive. It fetches the latest unbranded "add-on-devel" release build from Mozilla's Taskcluster index; that build accepts unsigned add-ons, so the HUD loads straight from the profile. The script then renames the brand strings in `browser/omni.ja`, writes `gecko/distribution/policies.json` and the `oxidefox-engine.json` marker, and archives the result. The macOS archive still runs on an installed Firefox; it contains a double-clickable `OxideFox.app` (unsigned: the first time, right-click > Open).

Pushing a `v*` tag builds, tests and publishes a release (`.github/workflows/release.yml`). Before upload, every standalone archive is started headless (`scripts/browser-e2e.mjs`). The test waits until the HUD, running inside the bundled Gecko, opens its WebSocket to the daemon. CI runs the same test on every push, against the runner's Firefox and against a freshly packaged standalone build.

## Run the browser

```bash
cargo run -q -p oxidefox-cli --offline -- launch            # bundled engine, else an installed Firefox
cargo run -q -p oxidefox-cli --offline -- launch --dry-run  # print the plan
cargo run -q -p oxidefox-cli --offline -- launch -- https://example.org   # engine args after --
```

`oxidefox launch [--gecko <firefox>] [--profile <dir>] [--config <file>] [--daemon-port n] [--rdp-port n] [--addon auto|rdp|profile] [--no-daemon]`:
1. Finds the engine: `gecko/` next to the executable first, then Firefox Developer Edition, Nightly, ESR, then release.
2. Reads `config.json` and writes the profile to `%LOCALAPPDATA%\OxideFox\profile`, `~/Library/Application Support/OxideFox/profile` or `~/.local/share/oxidefox/profile`. A weekly backup of the profile (and one before every engine update) is taken first.
3. Serves the daemon from a thread of the same process (the next free port if 9477 is taken), or reuses a running one.
4. Loads the HUD from the profile (unbranded engine) or installs it over RDP (branded Firefox).
5. Waits for the browser to exit, and starts it again when the settings page asked for a restart.

A second launch while OxideFox runs opens a new window in the running browser (links from other apps included). `oxidefox-cli open <url>` does the same from a terminal, and `oxidefox-cli logs` prints the end of the launch log (`--audit`: the audit log of sensitive calls — settings changes, AI key, agents unblocked, backups, updates, profiles — with time and outcome, never their parameters).

### Troubleshooting (Windows)

| Symptom | Cause and fix |
|---|---|
| A black window opens and closes at once (0.6.0) | `OxideFox.exe` had been overwritten by the command-line tool: Windows file names ignore case, and 0.6.0 shipped `oxidefox.exe` next to it. Fixed in 0.6.1, where the tool is `oxidefox-cli.exe`. Delete the old folder, extract the new archive, double-click `OxideFox.exe`. |
| "opened from inside the .zip file" | Explorer runs programs from a zip without the files next to them. Right-click the zip > **Extract All…**, then run `OxideFox.exe` from the extracted folder. |
| "the engine is incomplete" | The archive was only partly extracted (or an antivirus quarantined a file in `gecko\`). Extract it again into a fresh folder. |
| "Windows protected your PC" (SmartScreen) | The preview builds are not code-signed yet. Click **More info** > **Run anyway**. |
| Nothing happens | Read `%LOCALAPPDATA%\OxideFox\launch.log` (or run `oxidefox-cli logs`), then `oxidefox-cli doctor`. |
| Where are my data? | `%LOCALAPPDATA%\OxideFox`: `profile\`, `config.json`, `backups\`, `launch.log`. Deleting the program folder keeps them. |

### Personalise it

Every setting lives in one file, `config.json`, in the data folder. You can change it in three ways: the **Settings** button on the start page (the HUD's options page), `oxidefox config`, or a text editor.

| Key | Values | Default |
|---|---|---|
| `homepage` | `start` (the OxideFox start page) or a URL | `start` |
| `search` | `duckduckgo`, `google`, `bing`, `qwant`, `startpage`, `brave`, `ecosia`, `wikipedia`, or your own `https://…{q}…` | `duckduckgo` |
| `theme` · `accent` | `dark`, `light`, `system` · `#rrggbb` | `dark` · `#ff4f00` |
| `language` | `auto`, `fr`, `en-US`, `de`, `es-ES`, `it`, `pt-BR`, `nl`, `pl` (language packs ship with the engine) | `auto` |
| `privacy` | `balanced`; `strict` (strict tracking protection, trimmed cross-site referrers, punycode domains, no TLS early data, strict pinning — sign-ins still work); `paranoid` (strict plus fingerprinting resistance, memory-only cache, DoH without fallback). Global Privacy Control is always sent | `strict` |
| `https_only` · `doh` | HTTPS-Only mode · `off`, `cloudflare`, `quad9` (blocks known malware domains), `mullvad`, `nextdns`, a URL | `true` · `quad9` |
| `clear_on_exit` · `keep_cookies` | `none`, `cookies`, `history`, `all` · hosts whose cookies survive it, to stay signed in (`google.com, accounts.google.com`) | `none` · `""` |
| `safe_browsing` · `notifications` · `full_urls` | warnings for dangerous sites and downloads (local lists) · `ask`, `block` · show `https://` and `www.` | `true` · `ask` · `false` |
| `adblock` · `drm` · `passwords` · `restore_session` · `vertical_tabs` | `true` / `false` | uBlock Origin on, DRM off, the rest on |
| `blocker` | uBlock Origin lists: `standard` (its defaults) or `max` (adds AdGuard base, URL tracking, LAN intrusion, phishing, cookie notices, social widgets, annoyances and the regional list; re-applied at each start) | `max` |
| `density` · `bookmarks_bar` | `normal`, `compact`, `touch` · `always`, `newtab`, `never` | `normal` · `newtab` |
| `font_size` · `smooth_scrolling` | page text size 10–32 px · `true` / `false` | `16` · `true` |
| `autoplay` · `downloads_ask` · `pip_button` | `allow` / `block_audio` / `block_all` · ask where to save · Picture-in-Picture button | `block_audio` · `false` · `true` |
| `containers` · `translations` | container tabs · on-device page translation | `true` · `true` |
| `memory` · `tab_sleep` | `standard`, `saver`, `extreme` (see [Memory](ARCHITECTURE.md#memory); `saver` and `extreme` also minimize memory 2 minutes after the start and when you are idle, without unloading tabs) · unload unused background tabs after `off`, `10m`, `30m`, `1h`, `4h`; with `off`, Firefox never unloads a tab, even when memory runs low | `saver` · `off` |
| `site_theme` | colour scheme sites are asked for: `browser`, `system`, `dark`, `light` | `browser` |
| `warn_on_close` · `ctrl_tab_recent` | ask before closing several tabs · Ctrl+Tab in recently used order | `true` · `false` |
| `search_suggestions` | address-bar suggestions from the search engine (sends what you type) | `true` |
| `shortcuts` · `check_updates` | Start-menu shortcut · start-page notice when a release is out | `true` |
| `auto_update` | download a new release in the background (3 minutes after the start, Windows and Linux releases); it installs at the next start | `false` |
| `download_dir` · `dblclick_close` · `search_bar` | downloads folder (empty: system Downloads) · close a tab by double-click · separate search box | `""` · `false` · `false` |
| `ui_text_scale` · `sleep_exceptions` | interface text size 100–200 % · hosts whose tabs never sleep (`mail.example.org, music.example`) | `100` · `""` |
| `federated_search` | the search shortcuts `!all <words>` opens in background tabs besides your engine (start page and `oxidefox search … !all`), at most 5 | `"w, gh, so, mdn, yt"` |
| `backup_every` · `backup_keep` · `update_channel` | days between automatic backups (1–90) · backups kept (1–30) · `preview` or `stable` (no pre-releases) | `7` · `5` · `preview` |
| `backup_dir` | where backups go, e.g. an external drive (each profile gets its own `OxideFox backups - <name>` folder there; empty: `backups` in the data folder) | `""` |
| `reduce_motion` | no interface animations; sites are asked for reduced motion | `false` |
| `daemon_port` · `rdp_port` · `prefs` | ports · extra Gecko prefs `{"name": value}` | `9477` · `9478` · `{}` |
| `keep_error_log` | keep the error feed of local sites (m03, redacted) between launches, in `errors.json` next to the settings | `false` |
| `max_downloads` | downloads that may run at once; the others wait, paused, and resume in order (0–20, 0: no limit) | `0` |
| `bookmarks_file` | keep bookmarks in step between PCs through an `.html` file (e.g. in OneDrive): written when OxideFox closes, imported at launch when another PC changed it (the last PC closed wins) | `""` |
| `daemon_token` | daemon clients other than the HUD must present the token written at each launch to `daemon-token.txt` next to the settings (`oxidefox call` reads it, or takes `--token`) | `false` |
| `agent_permissions` | what AI agents may do per site, `{"pattern": mode}` with `example.org`, `*.example.org` (the domain and its subdomains) or `*`; modes `deny` (no page, no action), `read` (read only), `confirm_all` (every action waits for you), `ask` (secrets, irreversible commands and suspected injections wait). The most specific pattern wins, then the strictest. The launcher hands these rules to m10 on every call, replacing any an agent sends | `{}` (every site: `ask`) |
| `mica` · `frame_rate` | Windows 11 Mica backdrop behind the tabs (System theme) · repaint rate `auto`, `60`, `30` (battery; background tabs are never repainted) | `false` · `auto` |
| `translate_to` · `ua_compat` | language on-device translation offers first (`auto`: the interface's) · hosts that refuse Gecko and get Chrome's user-agent, nowhere else | `auto` · `""` |
| `history_days` · `https_exceptions` | erase history older than this many days (0–3650, 0 keeps all) · hosts allowed over plain HTTP despite HTTPS-Only (bundled engine; each is a lowered protection) | `0` · `""` |
| `primary_password` · `sync` | ask for a primary password (encrypts saved passwords) · Firefox Sync, end-to-end encrypted: `off`, `mozilla`, or a self-hosted `https://` token server (a lowered protection: data leaves the PC) | `false` · `off` |
| `locked` · `update_speed_limit` | setting keys Settings and agents cannot change (a family profile; only `config.json` changes them) · background update download limit in KB/s (0: none) | `""` · `0` |
| `ai_endpoint` · `ai_model` | the AI assistant's OpenAI-compatible provider (`https://…/v1`, or `http://localhost:…/v1` for a local model such as Ollama) and the model it asks; the API key is stored apart (`oxidefox ai key` or the sidebar), encrypted with DPAPI on Windows, and used only after you allow it for the session | `""` · `""` |

```bash
oxidefox config show                     # every value; `keys` documents them
oxidefox config set theme light          # validated; "restart OxideFox to apply"
oxidefox config set search "https://kagi.com/search?q={q}"
oxidefox config export settings.json      # portable copy (no ports, shortcuts or backup folder)
oxidefox config import settings.json      # on the other computer; bad values are skipped
oxidefox config diff                     # what differs from the defaults; lowered protections are marked
oxidefox config preset daily             # or dev, paranoid (the previous settings are kept beside config.json)
oxidefox users new Dev --preset dev      # a separate profile for development
oxidefox agent-log                       # what AI agents did (local log; --clear empties it)
oxidefox config reset
```

`config set`, the doctor and the settings history all point out a setting that lowers a protection below the defaults (balanced level, standard lists, HTTPS-Only off, Safe Browsing off, unencrypted DNS, custom prefs); nothing is ever lowered silently.

The start page shows your pinned sites (★ to pin, + to add an address, × to remove or hide) before the most visited ones; drag a pinned site, or press Alt+← / Alt+→ on it, to reorder; pinned sites can be grouped in **folders**, and the whole layout (pins, folders, hidden sites) exported to a file and imported on another PC. An **Import bookmarks** button brings them in from another browser. Its ⚙ button opens **Customize**: seven backgrounds (accent glow, plain, aurora, sunset, ocean, forest, ember) or your own photo (scaled to 1920 px, optionally blurred and darkened), and which sections to show (including an optional **notepad**, saved as you type); changes apply instantly and need no restart. A **Recently closed** list reopens a closed tab or a whole window in one click, and pressing **?** shows every keyboard shortcut. The search box understands quick-search shortcuts: `!w`, `!we`, `!yt`, `!gh`, `!m` (OpenStreetMap), `!mdn`, `!rs`, `!g`, `!ddg`, `!so`, `!code` (grep.app), `!crates`, `!npm`, `!pypi`, `!hn`, `!wb` (Wayback Machine), `!ia` (Internet Archive), `!marg` (Marginalia, the small web), `!onion` (Ahmia's `.onion` index), `!caniuse`, `!osv` (package vulnerabilities), `!learn` (Microsoft Learn), `!winget`, before or after the words (`!w Guadeloupe`, `rust traits !gh`). The address bar has the same reach through keyword engines: `@gh`, `@grep`, `@sg`, `@mdn`, `@dd`, `@so`, `@crates`, `@docs`, `@npm`, `@pypi`, `@go`, `@docker`, `@hn`, `@arxiv`, `@wb`, `@ia`, `@marg`, `@mojeek`, `@onion`, `@caniuse`, `@rfc`, `@osv`, `@cve`, `@learn`, `@winget`, `@scoop`, `@choco`, `@reddit`, `@hf` (Hugging Face), `@codeberg`, `@gitlab`, `@man`, `@ghi` (GitHub issues), `@std` (Rust std), `@py` (Python docs), `@dockerdocs` (`@gh tokio spawn`); the start-page box understands them too. After an update to a new feature release, a **What's new** page lists the highlights once. On the very first start, a **welcome page** offers the theme, the accent colour, the interface language, the protection level, the search engine, the start-page background and the default-browser switch in one screen.

Personal Gecko prefs that `config.json` does not cover go in `user-overrides.js` next to it; it is appended last to `user.js`. The settings page saves through the daemon's `browser.config.*` methods and can restart the browser itself: the launcher applies the new settings and Gecko restores your tabs.

### Keep it running

| Command | What it does |
|---|---|
| `oxidefox doctor [--fix] [--json]` | checks the engine (and its age), HUD, config, profile, disk space, ports, policies, crashes, backups, the default browser and a second, forgotten OxideFox data folder (portable copy next to an earlier install), and tells you what to fix; `--fix` rewrites a broken config, moves a taken port and clears the crash counter |
| `oxidefox default-browser [--status] [--remove]` | registers OxideFox per user, without admin rights (Windows registry under `HKCU`, `xdg-settings` on Linux) for web links, web pages (`.html`, `.svg`…) and PDF documents, each with OxideFox's icon in Explorer; the settings page has the same button |
| `oxidefox install [--desktop]` · `oxidefox uninstall [--delete-data] [--yes]` | copies the extracted folder to `%LOCALAPPDATA%\Programs\OxideFox` (`~/.local/opt/oxidefox` on Linux) without admin rights, with a Start-menu shortcut and an entry in Windows' *Installed apps*; its *Uninstall* button (or `uninstall`) removes the shortcuts, the default-browser registration, the entry and the program folder, and your profiles only when you ask; deployment tools can pass `/S` to either for a silent run |
| `oxidefox shortcuts [--desktop] [--remove]` | Start-menu / desktop shortcut (also refreshed automatically when the folder moves) |
| `oxidefox backup [list \| now \| verify [name] \| restore <name> \| bookmarks <name> \| export <name\|latest> [file] \| export --full [file] \| import <file>]` | profile backups: bookmarks, history, passwords, cookies, permissions, session, uBlock Origin's settings and filters, the HUD's vault; every `backup_every` days, `backup_keep` are kept, each with a `SHA256SUMS.txt` that is checked before a restore (a damaged copy is refused), and a restore saves the current state first. `bookmarks <name>` brings back only the bookmarks: the backup's daily bookmark snapshots join the Library's Import and Backup > Restore list, history, passwords and tabs untouched. `export` packs a backup and the settings (without ports and shortcuts) into one compressed `.tar.gz` to carry to another PC (a damaged backup is refused); `import` checks every path and checksum, adds it to that PC's backups and changes nothing until `backup restore` (and `config import` for the settings). `export --full` packs the whole profile instead (extensions and their data, site storage, certificates; caches and lock files left out), and `import` of such a file puts it in place of the profile, the previous one kept aside as `profile.before-import-<date>`. The settings page lists them too and queues a backup or a restore for the next restart |
| `oxidefox import-firefox [--list] [--from <dir>]` | copies bookmarks, history, passwords (with their key), cookies, form history, permissions and per-site zoom from a Firefox profile (both browsers closed; the OxideFox profile is backed up first) |
| `oxidefox tor [<url>] [--status [--json]] [--install]` | opens a page in the official Tor Browser, installed separately (`oxidefox tor --install` runs `winget install --id TorProject.TorBrowser`, Scoop or Chocolatey; `OXIDEFOX_TOR_BROWSER` for other places). `.onion` links clicked in OxideFox and *Open link in Tor Browser* (right-click) go there too; OxideFox itself never routes traffic through Tor |
| `oxidefox memory [--json] [--watch]` | memory used by the running browser (all its processes), also shown in Settings > System; `--watch` measures every 2 seconds until Ctrl+C; `--json` adds `mb` for status bars (yasb) and `details` (every process: `pid`, `kind` — `main`, `tab`, `gpu`, `rdd`… on Linux — and `bytes`, largest first); the text line also gives the number of page processes and the largest |
| `oxidefox cache [size \| clear]` | how much the rebuildable caches weigh, or delete them (bookmarks and logins untouched) |
| `oxidefox agent-log [--limit N] [--json] [--clear]` | what AI agents did through OxideFox (opt-ins, page reads, refusals), newest first, from the local `agent-log.jsonl`; typed text is never stored |
| `oxidefox ai [status \| key \| forget \| ask <words…>] [--json]` | the AI assistant from a terminal: its provider (`ai_endpoint`, `ai_model`), `key` stores the API key read from standard input (encrypted with DPAPI on Windows, never on a command line), `forget` deletes it, `ask` sends one question (written to the agent log: provider and size, never the text) |
| `oxidefox search <words…> [@alias \| !all] [--print]` | opens a search in OxideFox from a terminal, with your engine or an `@` keyword engine anywhere in the words (`oxidefox search tokio spawn @gh`); `--print` only prints the address |
| `oxidefox dev [<folder>] [--json]` | the developer context in one look: local servers answering on the usual dev ports (3000, 5173, 8080…), running Docker containers with their published ports, and the Git state of a folder (branch, ahead/behind, changed files). Read-only; Docker and Git each get at most 3 seconds, and a missing or stopped tool is a message, not an error |
| `oxidefox version` · `oxidefox status` | launcher, engine and HUD versions and folders · the wired capability slots (`--json`) |
| `oxidefox capabilities` · `oxidefox call <method> [json]` · `oxidefox exec <id> [json]` · `oxidefox serve` | for developers and agents: list the 15 HUD capabilities, call a daemon method, run a capability offline, or start a standalone daemon |
| `oxidefox profile-build <dir>` · `oxidefox install-addon [dir]` | write a hardened Gecko profile without launching · install the HUD into a running Firefox over the debugging protocol |
| `oxidefox policies [admx <folder>]` | settings an administrator imposes (Group Policy under `Software\Policies\OxideFox`, or `/etc/oxidefox/policies.json`), each one locked; `admx` writes the `OxideFox.admx` / `.adml` template for the Group Policy editor |
| `oxidefox help <command>` · `oxidefox completions <bash \| powershell>` | usage of one command (typos get a "did you mean") · tab completion for your shell |
| `oxidefox update [--check]` | self-update: downloads the newest release for this platform, checks it against the release's `SHA256SUMS.txt` and installs it (at the next start when OxideFox is running; a failed install rolls back). The start page and the settings page offer the same in one click |
| `oxidefox update --previous` | goes back to the release just before this one (same checks; settings > Updates > *Go back to the previous version* does the same); automatic updates then skip the version you left |
| `oxidefox repair` | downloads this very version again, checks it against `SHA256SUMS.txt` and reinstalls it over the release folder (files an antivirus removed, an interrupted extraction); profiles and settings are untouched |
| `oxidefox profile-reset` | moves the profile aside and starts fresh |
| `oxidefox users [list \| new <name> [--desktop] \| copy <from> <name> \| guest \| remove <name> [--delete-data]]` | separate OxideFox profiles (Perso, Travail…): each has its own settings, bookmarks, passwords, backups, ports, accent colour and an `OxideFox (name)` shortcut; a new profile takes the main one's language, look and search engine. `copy` duplicates a closed profile; `guest` (or `OxideFox --guest`) opens a throw-away profile in the temporary folder, deleted when its window closes; `remove` keeps the data aside in `removed-profiles/` unless `--delete-data`. Settings > System and the start page's profile menu do the same |
| portable mode | an empty `portable.txt` next to `OxideFox.exe` keeps the profile, settings, backups and logs in a `data` folder beside it (USB stick); `OXIDEFOX_HOME=<folder>` does the same for any folder |
| colours | `doctor` marks are coloured in a terminal; `NO_COLOR=1` (or a pipe, or `TERM=dumb`) keeps the output plain |
| `oxidefox --user <name> <command>` | runs any command (`launch`, `config`, `backup`…) for that profile; `OxideFox --user <name>` starts it |

If the engine crashes at start-up twice in a row, the next start uses **safe mode** (holding **Shift** while OxideFox starts on Windows, or `OXIDEFOX_SAFE_MODE=1`, asks for it for one session): it leaves out the extra `prefs` and `user-overrides.js`, the usual culprits, and says so on the start and settings pages. `launch.log` keeps the three previous runs, with a time on every line.

The script launchers remain available:

```bash
scripts/launch-gecko.sh                 # Firefox Developer Edition / Nightly / ESR / release
scripts/launch-gecko.sh --dry-run       # print the plan without running it
```

One command builds the CLI, writes a hardened isolated profile (prefs, policies, Obsidian chrome with the m15 rail, the HUD extension linked from `browser-ui/`), starts the Rust daemon on `127.0.0.1:9477`, launches Gecko with `--no-remote --profile` and a loopback debugger server on `9478`, installs the HUD over the Remote Debugging Protocol, and stops the daemon when the browser exits.

In the browser:

| Keys | What happens |
|---|---|
| <kbd>Alt</kbd>+<kbd>K</kbd> (or <kbd>Ctrl/Cmd</kbd>+<kbd>K</kbd> on `localhost`) | m11 command bar over the page: all 24 commands plus the HUD's own; type `?` to list the `@` engines and `!` bangs, `@gh tokio spawn` or `!w Guadeloupe` to search one in a new tab; `#words` (or words that match no command) searches your open tabs, bookmarks and history, on the computer |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | HUD sidebar: daemon status, the AI assistant, the Library (read later, named sessions, duplicate and dead bookmarks, extensions without updates — the two checks run only when you press them), m15 tab rail and telemetry, the 15 slots, m04 onion skin, m13 workspaces, m01 captures |
| <kbd>Alt</kbd>+Click | m01: steal the element under the pointer into an AI prompt |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> · <kbd>Alt</kbd>+<kbd>X</kbd> · <kbd>Alt</kbd>+<kbd>T</kbd> · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | steal (pick mode) · extract SKILL.md · anti-slop X-ray · fill the form · Zen |
| DevTools → **OxideFox** | m08 code generation from real traffic, the m03 console pipe, a raw daemon console |

The HUD talks to the daemon over WebSocket; if the daemon is down, every slot keeps running in-process and the HUD reconnects with back-off. On release Firefox the HUD is a temporary add-on (re-installed by each launch); Developer Edition, Nightly and ESR also load it from the profile directly.

## Quickstart (pieces)

```bash
# 1. Build & test the entire workspace offline (no crates.io, < 1s).
cargo test --workspace --offline

# 2. Inspect the 15 slots.
cargo run -q -p oxidefox-cli --offline -- capabilities

# 3. Generate a hardened Firefox profile (HUD linked from browser-ui/).
cargo run -q -p oxidefox-cli --offline -- profile-build ./oxidefox-profile
#    (add --config path/to/config.json to apply your OxideFox settings too)

# 4. Launch the daemon: line TCP, ws://127.0.0.1:9477/, GET /health, POST /rpc.
cargo run -q -p oxidefox-cli --offline -- serve --port 9477

# 5. Talk to it.
cargo run -q -p oxidefox-cli --offline -- call capability.execute '{"id":"m12"}'

# 6. Install the HUD into a Firefox started with --start-debugger-server 9478.
cargo run -q -p oxidefox-cli --offline -- install-addon browser-ui --rdp-port 9478
```

If a system Rust toolchain is unavailable, the repo ships a 15-second bootstrap — see [`AGENTS.md`](AGENTS.md).

## Live workbench

**[pineapple-dev-s.github.io/oxidefox](https://pineapple-dev-s.github.io/oxidefox/)** — every capability slot running live in your browser.

The workbench is not a mock-up: each page imports the real slot module from `browser-ui/src/capabilities/` and sends every call as a JSON-RPC 2.0 frame through the in-process daemon bridge, so it returns the same JSON as `oxidefox exec`. The chrome is itself m15 (vertical rail, Zen mode, status bar), the telemetry panel is m07 profiling the page, m12 audits it, and <kbd>Ctrl/Cmd</kbd>+<kbd>K</kbd> is the m11 command bar.

| Slot | What you can do on its page |
|---|---|
| m01 | Alt+Click any element and get its prompt (secrets redacted) |
| m02 | Extract an OKLCH palette and a SKILL.md from a demo page |
| m03 | Raise real errors and watch them dedupe and redact |
| m04 | Diff a 1× and a 2× snapshot: split, onion, diff, thresholds |
| m05 | Restyle a card with undoable mutations and copy the change prompt |
| m06 | Scroll, point, and type across three synced viewports |
| m07 | Profile a WebGL2 scene, spawn a rogue RAF loop, read its shaders |
| m08 | Sniff a real `fetch` and get TypeScript, Zod, and a Rust mock |
| m09 | Fuzzy-search the prompt vault in well under 2 ms |
| m10 | Opt in, then see the compressed accessibility tree an agent gets |
| m11 | Rank and run commands (loopback-only origin nuke, port scan) |
| m12 | Audit a page live, inject AI slop, watch the score drop |
| m13 | Switch Git workspaces with the port radar and cookie partitions |
| m14 | Fill forms per seed, mint UUIDv7/ULIDs, decode JWTs, convert HEX ↔ OKLCH |
| m15 | Toggle Zen and the rail; inspect the layers and the status ring buffer |

Run it locally (zero dependencies):

```bash
node scripts/serve-workbench.mjs     # http://localhost:8000
node scripts/build-site.mjs          # static build in _site/ (what Pages deploys)
```

The site deploys from `main` through `.github/workflows/pages.yml` (repository **Settings → Pages → Source: GitHub Actions**).

## Contribute in 5 minutes: Zero-Conflict Slot Architecture

OxideFox is built around **15 isolated capability slots**. Each slot owns a strict, non-overlapping set of files on the Rust side, the UI side, and in `docs/specs/`. That means **you can claim a slot and ship real work without ever conflicting with another contributor or agent**.

1. Pick an unclaimed slot from the table above (or propose a new one via [`capability_proposal.yml`](.github/ISSUE_TEMPLATE/capability_proposal.yml)).
2. Open the matching issue (`[m01]` … `[m15]`) and leave a comment claiming it.
3. Work only inside your slot's **Allowed Files**. The CI check `scripts/check-slot-boundaries.mjs` enforces the boundary.
4. Run `bash scripts/verify.sh`. When it's green, open a PR and reference your issue with `Closes #<number>`.

No npm install, no lockfile drama, no network. Just `cargo --offline` and `node --test`.

## Repository layout

```
oxidefox/
├── assets/brand/            # hero banner, architecture diagram, logo (SVG)
├── browser-ui/              # Gecko WebExtension (the HUD) + interactive workbench
│   ├── manifest.json        # MV2: background page, content script, sidebar, devtools, commands
│   ├── background/ sidebar/ devtools/ pages/   # extension pages
│   ├── src/hud/             # HUD runtime: daemon client, background hub, in-page overlay
│   ├── src/core/            # daemon bridge, event bus, DOM distiller, slot registry
│   ├── src/capabilities/    # m01 … m15 UI modules
│   ├── workbench/           # live site: all 15 slots, real modules
│   └── tests/               # node --test suite
├── crates/
│   ├── oxidefox-protocol/   # zero-dep JSON / JSON-RPC + typed structs
│   ├── oxidefox-daemon/     # multi-threaded daemon (line TCP, WebSocket, HTTP) + 15 slots
│   └── oxidefox-cli/        # status / capabilities / profile-build / serve / call / install-addon / exec
├── engine/                  # hardened Gecko prefs, policies, chrome CSS
├── docs/specs/              # m01 … m15 technical specifications
├── scripts/                 # verify.sh, slot-boundary checker, launcher
└── .github/                 # CI, issue & PR templates
```

## Verification

```bash
bash scripts/verify.sh
```

Runs the slot-boundary check, the JS/UI tests (including the HUD: manifest, routing, daemon client, background hub), the Rust workspace tests, a `profile-build` smoke test, Rust ↔ UI parity, an end-to-end check of the HUD daemon client against a real `oxidefox serve` over WebSocket (origin and host guards included), a launcher dry run, the workbench build, and `cargo fmt --check`. CI runs the exact same command on every push.

## Governance

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — slot rules, PR flow, agent coexistence.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — full system design.
- [`SECURITY.md`](SECURITY.md) — responsible disclosure.
- [`docs/PRIVACY.md`](docs/PRIVACY.md) — every connection the browser itself makes, and how to turn each off.
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — community standards.
- [`AGENTS.md`](AGENTS.md) — the contract for AI agents working in this repo.
- [`docs/API.md`](docs/API.md) — the daemon's JSON-RPC API; clients and an MCP server in [`examples/`](examples).
- [`docs/GUIDE.fr.md`](docs/GUIDE.fr.md) — guide de démarrage en français.
- [`docs/MIGRATION.md`](docs/MIGRATION.md) — moving from Chrome, Edge or Firefox (français · English).
- [`docs/PROMPTS.md`](docs/PROMPTS.md) — the exact prompts m01, m02, m05 and the AI assistant write.
- [`docs/BRAND.md`](docs/BRAND.md) — name, colours, type, logo and voice.
- [`docs/CONTRIBUER.fr.md`](docs/CONTRIBUER.fr.md) — guide de contribution en français.
- [`docs/ENTERPRISE.md`](docs/ENTERPRISE.md) — deploying, `admin-policies.json`, network.
- [`docs/ROADMAP.md`](docs/ROADMAP.md) · [`docs/AUTOCRITIQUE.md`](docs/AUTOCRITIQUE.md) — what comes next, and every known gap.
- [`docs/KNOWN_ISSUES.md`](docs/KNOWN_ISSUES.md) — what does not work yet, with workarounds.
- [`docs/openrpc.json`](docs/openrpc.json) — the daemon's API as an OpenRPC document (generated from the method table).
- [`THIRD-PARTY.md`](THIRD-PARTY.md) — Gecko, language packs, uBlock Origin and their licenses.

## License

Licensed under the Mozilla Public License 2.0 — see [`LICENSE`](LICENSE).
