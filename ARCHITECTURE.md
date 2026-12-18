# OxideFox Architecture

OxideFox is a hardened, AI-native browser control plane. It is organized into
four layers connected by a single zero-dependency IPC bus, and ships **15
isolated capability slots** that both humans and AI agents can drive.

```
┌─────────────────────────────────────────────────────────┐
│ 1 · Hardened Gecko Runtime                              │
│    user.js · policies.json · userChrome.css · 120Hz    │
└─────────────────────────────────────────────────────────┘
                          ↕
┌─────────────────────────────────────────────────────────┐
│ 2 · Privileged Browser HUD & 15 UI Capabilities         │
│    browser-ui/ · manifest.json · content · devtools    │
└─────────────────────────────────────────────────────────┘
                          ↕  JSON-RPC 2.0 · WebSocket / HTTP / line TCP on 127.0.0.1:9477
┌─────────────────────────────────────────────────────────┐
│ 3 · Zero-Dep Multi-Threaded Rust Daemon                │
│    CapabilityRegistry · RingBuffer<T> · m01–m15        │
└─────────────────────────────────────────────────────────┘
                          ↕
┌─────────────────────────────────────────────────────────┐
│ 4 · AI Coding Agents                                   │
│    Claude Code · Cursor · Codex · CLI                  │
└─────────────────────────────────────────────────────────┘
```

## Layer 1 — Hardened Gecko Runtime (`engine/`)

- `engine/prefs/oxidefox-hardened.js` applies documented preferences: zero
  telemetry/studies/Pocket/ads, WebRender pinned to 120 Hz, WebGPU enabled (the
  launcher's Paranoid level turns it off),
  `userChrome.css` enabled, the Remote Debugging Protocol enabled without a
  prompt (it only listens when launched with `--start-debugger-server`, on
  loopback; Strict brings the prompt back when the launcher does not use
  it), and unsigned side-loading allowed where the channel permits it.
- `engine/policies/policies.json` enforces enterprise anti-bloat policies and
  allows the HUD extension.
- `engine/chrome/userChrome.css` and
  `engine/chrome/slots/m15-vertical-zen-chrome.css` provide the Obsidian /
  Rust Oxide industrial chrome; `engine/chrome/userContent.css` styles
  internal pages.
- `oxidefox profile-build <dir>` (`crates/oxidefox-cli/src/profile.rs`) writes
  a complete profile from those sources: `user.js` (+ a generated block with
  the RDP and daemon ports), `chrome/userChrome.css` with the m15 sheet
  inlined, `chrome/userContent.css`, `distribution/policies.json` (with a
  `3rdparty` block that hands the daemon port to the HUD through
  `browser.storage.managed`), `oxidefox-profile.json`, and an
  `extensions/oxidefox@oxidefox.dev` proxy file pointing at `browser-ui/`.
- `scripts/launch-gecko.sh` runs the whole browser: build the CLI, build the
  profile, start the daemon (unless one already answers), launch an isolated
  `--no-remote --profile` Gecko with `--start-debugger-server 9478`
  (loopback-only through `devtools.debugger.force-local`), install the HUD as a temporary add-on over RDP
  (`oxidefox install-addon`, `crates/oxidefox-cli/src/rdp.rs`), and stop the
  daemon when the browser exits. `--install-policies` copies the policies
  next to the binary, the only place Firefox reads them from.

### Ports

| Port | Owner | Transports |
| --- | --- | --- |
| 9477 | `oxidefox serve` | JSON-RPC over line TCP, WebSocket (`ws://127.0.0.1:9477/`), HTTP (`GET /health`, `POST /rpc`) |
| 9478 | Gecko | Remote Debugging Protocol (`--start-debugger-server`), used by `install-addon` |

## Layer 2 — Privileged Browser HUD (`browser-ui/`)

A Gecko WebExtension (Manifest V2, Firefox 115+) plus a standalone workbench.

- `browser-ui/manifest.json` declares the background page, the content
  script, the sidebar (also the options page), the DevTools page, the
  browser action, and the keyboard commands (Alt+K command bar,
  Alt+Shift+H sidebar, Alt+X X-ray, Alt+Shift+Z zen, Alt+Shift+D duplicate
  tab, Ctrl+, settings, F1 help; steal, skill and test data have no default
  key, since Alt+T is Gecko's Tools menu and Alt+Shift+S/C are page access
  keys, and are reached from the command bar or given a key by the user).
- `browser-ui/src/hud/` is the HUD runtime:
  - `protocol.mjs` — the message types and the run plan that routes each of
    the 24 m11 commands to the page, the background, a panel, or DevTools.
  - `daemon-client.mjs` — `HudDaemon`, a resilient WebSocket JSON-RPC client
    with back-off reconnects, latency and health tracking, and an
    in-process fallback (`localDispatch`, the same table as `server.rs`), so
    every slot keeps working when the daemon is down.
  - `background.mjs` (loaded by `background/background.html`) — the hub:
    owns the daemon link, runs privileged commands (origin nuke via
    `browsingData`, port scan, zen fullscreen, screenshots), forwards page
    commands to the tab (injecting the content script on demand), stores
    m01 captures and settings in `storage.local`, groups real tabs for m13,
    and installs the context menus.
    Four parts with state of their own live beside it, each built by a
    factory the hub calls once: `tab-sleep.mjs` (tab sleep, awake-tab
    budget, battery mode), `connections-watch.mjs` (the Connections
    panel's recording), `local-recall.mjs` (the command bar's local search
    and the reading memory) and `agent-hub.mjs` (outside agents: their
    loop, tabs, confirmation window and sites).
    `page-tools.mjs` answers the palette's tools that read or save the
    page in a tab (screenshots, the accessibility, fingerprint and Web
    Vitals checks, table to CSV, forget this site, a download's SHA-256,
    the repository in an editor or a local clone) before the hub's own
    switch. `download-watch.mjs` resumes downloads cut by the network
    and notifies finished ones (programs always, the rest when OxideFox is
    in the background). `reminders.mjs` brings back tabs at their reminder
    and checks watched pages; `site-guards.mjs` warns about look-alike
    sites, answers the password hint's "first visit" and reopens bank and
    webmail pages in their container.
    The scripts it runs in tabs are plain functions in `page-probes.mjs`,
    turned into code by `probeCode` (source as written, arguments as JSON).
  - `content-loader.js` → `content.mjs` — the in-page HUD in a closed shadow
    root (`overlay.mjs`): m01 Alt+Click stealing, m02 skill extraction (saved
    into the m09 vault via `vault-store.mjs`), the m03 error pipe, m05
    tweaks, the m07 frame radar, m09 snippet insertion, the m10 opt-in
    consent flow, the m12 live X-ray, m14 form filling, and the m11 command
    bar (Ctrl/Cmd+K on local origins, Alt+K everywhere).
  - `devtools-bridge.mjs` — HAR → m08 `NetworkRecord` conversion and the
    page-world console hook used by the DevTools panel.
- `browser-ui/sidebar/` — daemon status, the m11 command list, the m15 tab
  rail and telemetry bar (fed by a real one-second IPC ping), the 15 slots,
  the m04 onion skin (from `tabs.captureVisibleTab`), m13 workspaces, m01
  captures, and settings.
- `browser-ui/devtools/` — the OxideFox DevTools panel: m08 code generation
  from real network traffic, the m03 console pipe on the inspected page, and
  a raw daemon console.
- `browser-ui/pages/sync-wall.html` — the m06 responsive wall for the active
  tab.
- `browser-ui/src/core/` holds the shared engine:
  - `daemon-bridge.mjs` — transport-agnostic JSON-RPC client (in-process
    for the workbench; the HUD uses `src/hud/daemon-client.mjs`).
  - `event-bus.mjs` — dependency-free pub/sub fan-out.
  - `dom-distiller.mjs` — turns a live DOM node into a framework-agnostic
    capture + AI prompt.
  - `slot-registry.mjs` — imports and validates the 15 UI capability modules.
- `browser-ui/src/capabilities/m01-*/index.mjs` … `m15-*/index.mjs` — one
  module per slot, each with `ping`, `describe`, and `execute_sample`.
- `browser-ui/workbench/` — the live site (deployed to GitHub Pages). It has
  no build step and no dependencies: `index.html` loads `app.mjs`, which
  imports the slot registry and routes JSON-RPC frames through
  `DaemonBridge` + `InProcessTransport` with the same dispatch as
  `server.rs`. Its chrome is m15 (`createZenChrome`), its telemetry is m07
  (`createFrameProfiler`) and m12, and Cmd/Ctrl+K is the m11 `CommandBar`.
  `demos.mjs` mounts one live demo per slot from the slot's exported API;
  `highlights.mjs` holds the pure, tested summary logic; `demo-page.html`
  and `fixtures/` are same-origin targets for the demos.
  `scripts/serve-workbench.mjs` serves it locally and
  `scripts/build-site.mjs` builds and link-checks the Pages artifact.

## Layer 3 — Zero-Dep Rust Daemon (`crates/`)

- `oxidefox-protocol` — a hand-rolled JSON implementation (no `serde`) plus
  strongly-typed message structs: `RpcRequest`, `RpcResponse`,
  `DomNodeCapture`, `CssRuleSlice`, `ConsoleTrap`, `NetworkRecord`,
  `SkillBlueprint`, `AuditIssue`, `CapabilityInfo`, `HealthReport`.
- `oxidefox-daemon` — a `std::net` server (`server.rs`) that sniffs each
  connection: line-delimited JSON-RPC, an RFC 6455 WebSocket upgrade
  (`ws.rs`, std-only SHA-1/base64), or plain HTTP. Every non-line request
  must carry a loopback `Host` (else `421`, against DNS rebinding) and either
  no `Origin`, a `moz-extension://`/`chrome-extension://` origin, or one
  passed with `--allow-origin` (else `403`). It also has:
  - `CapabilityRegistry` — stores `Arc<dyn CapabilityHandler>` keyed by slot
    ID. The `CapabilityHandler` trait is `Send + Sync`.
  - `RingBuffer<T>` — a bounded, thread-safe buffer (`Arc<Mutex<...>>`) that
    guarantees a flat memory footprint.
  - `capabilities/m01_*.rs` … `m15_*.rs` — the 15 pre-wired slots, each
    answering `ping`, `describe`, and `execute_sample`.
- `oxidefox-cli` — `status`, `capabilities`, `profile-build`, `serve`
  (loopback-only `--bind`), `call` (one JSON-RPC request, `--wait` for a
  starting daemon), `install-addon` (a std-only RDP client), and `exec`.

### The JSON-RPC contract

Requests and responses are single JSON documents (one per line on raw TCP,
one per text frame on WebSocket, one per body on HTTP):

```jsonc
// Request
{ "jsonrpc": "2.0", "id": 1, "method": "capability.execute", "params": { "id": "m01" } }

// Response
{ "jsonrpc": "2.0", "id": 1, "result": { "selector": "header.hero", "prompt": "…" } }
```

Methods: `ping`, `health.status`, `capability.list`, `capability.describe`,
`capability.ping`, `capability.execute`. Error codes follow JSON-RPC 2.0
(`-32700` parse error, `-32601` method not found, `-32602` invalid params).

#### Shared daemon state

Two slot features keep state in the daemon (`DaemonState` in `lib.rs`),
shared by every connection and lost when the daemon stops:

| Method | Params | Result |
|---|---|---|
| `traps.push` | `{ traps: [trap, …] }` or `{ trap }`, optional `pageOrigin` | `{ stored, collapsed, dropped, seq }` — the HUD's m03 pipe forwards each new error; the m03 pipeline redacts secrets and collapses repeats against what is already stored |
| `traps.recent` | `{ after?, limit? }` (default 50) | `{ traps: [{ …, seq }], seq, evicted }` — agents poll with `after` set to the last `seq` they saw; the log is a 256-entry ring buffer |
| `vault.upsert` | `{ entry }` (an m02 `{ vaultEntry }` is accepted) | `{ name, count, warnings }` — adds or replaces an m09 entry; the HUD's "Save to vault" also lands here |
| `vault.remove` | `{ name }` (case-insensitive) | `{ removed, count }` |
| `vault.search` | `{ query, kind?, limit?, pinned?, recent? }` | the m09 search result (fuzzy-ranked built-in and saved entries) |

#### Host methods (launcher only)

An embedding program can add methods through `Server::with_host_methods`.
They are consulted only for names the contract above does not define, so
they extend the wire contract but never change it. The OxideFox launcher
(`oxidefox launch`, `OxideFox.exe`) uses this to serve the settings page
(`crates/oxidefox-cli/src/browser_host.rs`):

| Method | Params | Result |
|---|---|---|
| `browser.info` | — | version, engine, bundled, profile, config path, daemon port, `restartNeeded`, `safeMode` |
| `browser.config.get` | — | `{ path, config, warnings, keys: [{ key, values, help, options? }], restartNeeded }` |
| `browser.config.set` | `{ "values": { key: value, … } }` | the same snapshot; `-32602` and nothing written when a value is invalid |
| `browser.config.reset` | — | the snapshot with the defaults |
| `browser.restart` | — | `{ "restarting": true }`: the HUD then closes the windows and the launcher starts Gecko again with the new settings |
| `browser.default.get` | — | `{ supported, isDefault }` |
| `browser.default.set` | — | `{ isDefault, confirmInSettings }` |
| `browser.backup.list` | — | `{ backups: [{ name, label, taken, bytes }], pending }` (newest first) |
| `browser.backup.request` | `{ action: "backup" \| "restore" \| "cancel", name? }` | like `browser.backup.list`; the action runs before the next engine start, while the SQLite files are closed |
| `browser.update.get` | — | `{ state, message, pending, current, supported }`; `state` is `idle`, `checking`, `downloading`, `ready`, `uptodate` or `error` |
| `browser.update.start` | — | starts check → download → SHA-256 check → staging in the background; poll `browser.update.get` |
| `browser.folder.open` | `{ which: "data" \| "log" }` | `{ opened, path }` — shows the data folder or the launch log in the system file manager |
| `browser.presets.get` | — | `{ presets: [{ name, about, values }] }` — the presets of `config::PRESETS`, typed for `browser.config.set` |
| `browser.agent.log` · `.get` · `.clear` | `{ entry }` · `{ limit? }` · — | the entry with its `time` · `{ count, entries }` (newest first) · `{ removed }` — the local agent action log, `agent-log.jsonl` in the data folder (typed text is never stored, only its length) |
| `browser.tor.get` · `browser.tor.open` | — · `{ url? }` | `{ found, path, download }` · `{ opened, path }` — hands an `http(s)` page to the separately installed, official Tor Browser |
| `browser.dev.docker` · `browser.dev.git` | — · `{ path }` | `{ available, containers, message }` · `{ repo, branch, ahead, behind, changed, untracked, conflicts, files, message }` — read-only developer context (`dev.rs`): the `docker` and `git` commands run without a console window and are stopped after 3 s |
| `browser.users.get` | — | `{ current, users, canOpen }` — the OxideFox profiles (`current: null` is the main one) |
| `browser.users.create` | `{ name }` | like `browser.users.get` plus `created` — a new profile with free ports and Start-menu / desktop shortcuts |
| `browser.users.open` | `{ name }` (`"default"`: the main profile) | `{ opened }` — starts OxideFox on that profile |

`-32010` means the settings file could not be written. A daemon started with
`oxidefox serve` has no host methods and answers `-32601`.

### The m01 selector algorithm

`selectorFromPath` (`browser-ui/src/core/dom-distiller.mjs`) and its Rust
twin (`m01_element_stealer.rs`) give the same selector for the same capture,
which the parity test checks. The walk starts at the stolen element and goes
up at most six levels, stopping at `body`:

1. A **stable id** anchors the selector and ends the walk. An id is stable
   when it is at most 64 characters long, has no `:` (React `useId`), does
   not start with a digit and has no run of four or more digits.
2. Otherwise the level uses up to **two stable classes**, skipping `ox-*`
   (the HUD's own), CSS-in-JS hashes (`css-`, `sc-`, `jsx-`, `emotion-`,
   `svelte-`, `astro-` followed by a token with a digit) and CSS-module
   suffixes (`Card__3xk9P`).
3. With no stable class, a **test hook** pins the level: `data-testid`,
   `data-test`, `data-cy`, `data-qa`, then `data-id`.
4. Without a test hook, `:nth-of-type(n)` is added when the parent has
   several children with the same tag.

The levels are joined with `>`. Inside shadow DOM the selector is computed
within the shadow root and prefixed with the host's own selector and `>>>`
(`deepSelector`), so agents know where to pierce.

## Memory

OxideFox is tuned to use less memory than a stock Firefox, without
breaking sites. The `memory` setting (`standard`, `saver` by default,
`extreme`) writes Gecko prefs through `personalize::memory_prefs`:

- **saver** — no spare pre-launched content process, no preloaded new tab,
  no tab warming, no page thumbnails, no local AI engine or Firefox Suggest
  data, a back/forward cache of two pages, shorter undo lists, no process
  kept alive for closed sites, no link prefetching or speculative
  connections, the refresh driver at the display's rate, a 256 MB disk
  cache (128 MB when the profile's disk has under 10 GB free, 32 MB under
  2 GB, unless you set `browser.cache.disk.capacity` yourself), session saves every 30 s, tabs restored only when shown (pinned
  ones too), a 25-entry per-tab history, a 16 MB media memory cache, a
  smaller history database, decoded images capped at 512 MB (Gecko allows a
  quarter of the RAM, up to 2 GB) and a JavaScript heap that grows 1.2x
  between garbage collections instead of 1.5x to 3x (a little more CPU,
  less memory held by busy pages). For the battery, background tabs'
  timers are throttled after 10 s instead of 30 s (tabs playing sound or in
  a call are exempt) and a hidden tab's video stops being decoded after 5 s
  (its sound keeps playing). Firefox's hidden new-tab machinery (the
  about:home cache, the story, discovery and weather feeds) stays off, no
  process is kept for Firefox's own about: pages, and animated images (GIF,
  APNG, animated WebP) play once and stop on their last frame
  (`image.animation_mode`; `prefs = {"image.animation_mode": "normal"}`
  keeps them looping): on Windows with six sites, up to about 100 MB less
  (half of six memory-lab runs; about even in the others) and the idle CPU
  around 2 % of a core instead of 4 to 5 % in most.
- **extreme** — also two shared content processes (none kept idle), site
  isolation only for high-value sites (those you log in to, as on Android),
  no back/forward page cache, no background reader-mode parsing, no hover
  thumbnails, decoded images capped at 256 MB, Gecko's accessibility engine
  off even when a Windows tool asks for it (screen-reader users should pick
  `saver`) and reduced motion (`ui.prefersReducedMotion`: the interface
  and the sites that honour it skip their animations).

With `saver` and `extreme`, a bundled engine also gets the **memory
trimmer** (`crates/oxidefox-cli/src/autoconfig.rs`): a Gecko AutoConfig
script the launcher writes next to the engine, which runs Gecko's *Minimize
memory usage* 30 s and 120 s after the start (uBlock Origin's lists are
compiled by then; `oxidefox.memory.startup_secs`), once uBlock Origin's
process has grown by 48 MB and gone quiet (its lists compiled or updated;
checked every 30 s, at most every 5 minutes), after 5 minutes of inactivity, and once OxideFox has been in the
background for a minute (every window minimised or another program in
front: Gecko's idle timer only counts time without keyboard or mouse
anywhere, so working in another program never triggered it), at most every
10 minutes. CI
measured what such a pass gives back with every tab loaded: 20 mixed tabs
from 2,439 MB to 1,964 MB (Linux PSS), and the automatic pass, measured
in the real browser, from 2,414 MB to 2,034 MB. No tab is unloaded. At idle
(start page only, 10 s) the whole browser used 1.5% and 6.4% of one core
in two CI runs. The same run shows why `extreme` keeps uBlock's Maximum lists: once trimmed, 6 tabs used 961 MB with them and 1,025 MB with uBlock's standard lists, so lighter lists would buy nothing.

**Windows working sets** (`crates/oxidefox-cli/src/working_set.rs`).
Gecko's process priority manager puts the content processes of background
tabs at `IDLE_PRIORITY_CLASS` (`hal/windows/WindowsProcessPriority.cpp`)
but never calls `SetProcessWorkingSetSize` or `EmptyWorkingSet`; Chromium
does, which is most of Brave's lead on Windows. With `saver` or `extreme`,
the launcher runs one thread beside the engine: every 15 s it lists the
engine's descendants (Toolhelp32), and empties the working set of each one
that has been at idle priority for 30 s, again at most every 5 minutes. The
decision (`Policy::due`) is pure and unit-tested; the Win32 part is four
kernel32 calls, no crate. A process that refuses (access denied) is counted
and logged, and tried again 5 minutes later at the earliest. The pages stay committed: Windows puts
them on its standby list and faults them back in if the tab comes forward,
so commit (private bytes) does not move while the working set does; the
memory lab prints both. The extension process (uBlock Origin's filter
engine) stays at normal priority, so the engine script, which sees its CPU
time through `ChromeUtils.requestProcInfo`, writes its id to
`oxidefox-quiet.json` in the profile once it has used under 3 % of one
core for a minute (and clears it when it works again); the launcher treats
a listed descendant like a background tab. The file is deleted before each
start, so a stale id never names another process.

**Start-up.** In CI the HUD is connected from inside the engine about 2 s
after the launcher starts, first launch or not; `scripts/memory-gate.mjs`
fails a commit whose slowest bench launch takes over 10 s. The first launch
of a new profile costs memory rather than time: idle, it used 1,198 MB
against 479 MB at the second launch of the same profile (December 2026),
mostly uBlock Origin compiling its lists once; later starts reuse them.

The same script places Firefox's separate search box for `search_bar`
(through the toolbar API, since Firefox no longer has a pref for it) and
takes Firefox View's button off the tab strip once.

**Prefs that still exist.** Gecko ignores a pref it does not know, without
an error. `scripts/gecko-prefs.py` checks every pref OxideFox sets against
the source of Mozilla's release branch (the engine the packager bundles);
CI's *Gecko prefs still exist* job fails on an unknown one. Its first run
found 26 that had quietly stopped working (renamed or removed by Mozilla
since they were written, one a typo): among them the separate search bar,
the reduced-motion part of `extreme`, the browser console's page messages
and keeping the window open when its last tab closes; the rest were
telemetry and promotion switches for features Mozilla had already removed.

`tab_sleep` (`off` by default, `10m`, `30m`, `1h`, `4h`) makes the HUD
discard background tabs that have not been used for that long — never the
pinned ones, those playing sound or those sharing the camera, microphone or
screen. They reload on click. With `off`, `browser.tabs.unloadOnLowMemory` is
off too: no tab is ever unloaded behind the user's back, the memory savings
come from the prefs above instead.

`awake_tabs` (`off` by default, `5`, `10`, `20`) is a memory budget counted
in loaded tabs, since a WebExtension cannot read the memory of one tab:
past the limit, the least recently used background tabs sleep first, with
the same exclusions, checked when a tab opens and every minute. *Free Memory
Now* (command bar) sleeps every eligible tab at once.

**Measuring.** CI's *Memory with six real sites* step runs
`scripts/browser-e2e.mjs --memory-bench` once per level (proportional set
size of the whole process tree, Linux) and once with the reference scenario,
`--workload mixed20`: twenty tabs mixing development (MDN, docs.rs, GitHub,
crates.io, npm, Stack Overflow, Docker Hub…) and everyday sites (news,
YouTube, OpenStreetMap, a Google sign-in page), all kept loaded, at `saver`
with uBlock Origin. The goal for that scenario is under 1 GB; it is a
target, not a promise, because a single heavy site can exceed it alone.
The results are in the step's notice. The next step,
`scripts/memory-gate.mjs`, fails the commit when a configuration goes over
its budget (about 30 % above the figures CI measured in December 2026, so that daily changes in the
sites do not trip it) and writes the table to the job summary.

**No broken sites.** The weekly *Popular sites* workflow
(`.github/workflows/sites.yml`) loads a hundred popular sites, worldwide and
French (Google, YouTube, Amazon, Le Monde, impots.gouv.fr, Doctolib…), in
the standalone browser, once with uBlock Origin as shipped and once
without. `scripts/sites.mjs` sorts each page into ok, blank, error page or
bot wall (a "Just a moment…" check, common from a data centre, reported but
not counted), and fails when more than 15 % are broken or when more than
two break only with uBlock, the sign of a filter that breaks a site.

The HUD itself costs almost nothing per tab: the background page registers a
small loader (`content-loader.js`) that imports the HUD modules only on
local dev servers or on first use (a shortcut, a menu, the Alt key), and in
`extreme` only on local dev servers.

At every level the launcher starts Gecko with `MOZ_CRASHREPORTER_DISABLE=1`:
no crash-helper process runs beside the browser, and the release archive
leaves out the crash window, the dump analyzer, Mozilla's updater and its
service, the telemetry ping sender, the default-browser agent, the
Start-menu private-browsing stub and the search-hijack telemetry add-on
(`scripts/package-browser.py`, `UNUSED_ENGINE_FILES`; the packaging log
lists the system add-ons it keeps). The daemon is a single std-only process
whose threads use small stacks; `health.status` reports its resident memory.

## Protection

The `privacy` level (`balanced`, `strict` by default, `paranoid`) selects the
pref sets in `personalize.rs`: `base_prefs` (every level), `strict_prefs`
and `paranoid_prefs` (applied last, so it wins). Global Privacy Control is
always sent. The user's own `prefs` are written after all of them.

uBlock Origin is installed by policy (`adblock`). Its configuration comes
from **managed storage**: the launcher writes
`3rdparty.Extensions["uBlock0@raymondhill.net"]` in the generated
`policies.json` with `userSettings` (WebRTC local IP hidden, network held
until the lists are loaded, no prefetching, hyperlink auditing or CSP
reports, no cloud storage) and, with `blocker: max`, `toOverwrite.filterLists`
(the default lists plus AdGuard, URL tracking, LAN intrusion, phishing,
cookie notices, social widgets, annoyances and the regional list for the
interface language). uBlock re-reads it at every start, so the lists
cannot drift. Every list id is checked against a frozen copy of uBlock's
catalog in the tests.

Lowering protection is never silent: `config::weakened()` lists the keys
below their default protection, and every surface that changes settings
(CLI, settings page, presets) reports or asks before writing them.

**Presets** (`config::PRESETS`: `daily`, `dev`, `paranoid`) are sets of
values applied together by `oxidefox config preset` or `users new --preset`;
the previous file is kept in `config.before-preset.json`.

**Tor** is never built in: `tor.rs` finds the official Tor Browser
(`OXIDEFOX_TOR_BROWSER`, then the usual install places) and hands it a URL
as a separate process; `.onion` navigations and *Open link in Tor Browser*
go there. OxideFox's own traffic never goes through Tor.

## Layer 4 — AI Coding Agents

Agents consume the JSON-RPC surface. `m10` (Agent Tab Pilot) provides
token-scoped, opt-in tab automation with a 90%-compressed semantic
accessibility tree, so agents operate on a bounded, compressed view rather
than the raw DOM.

**Agents on real tabs** (`browser.agent.act`, `crates/oxidefox-cli/src/agent_bridge.rs`):
an agent's request waits in the launcher; the HUD's background picks it up
with a long poll on the daemon's `POST /rpc` (so it never holds the HUD's
WebSocket), and the content script of the agent's tab (a new background tab
for `open`, else the active one) shows the m10 opt-in and confirmation
prompts, runs m10 on the live accessibility tree with the user's
`agent_permissions`, and applies the allowed actions
(`browser-ui/src/hud/agent-act.mjs`). Only the HUD can pick requests up and
answer, with a per-launch secret the launcher writes into the bundled
engine's policies (`storage.managed`); denials are counted per agent.

The built-in **AI assistant** (sidebar) is the user's own agent. Its pure
logic lives in `browser-ui/src/hud/ai-model.mjs` (provider presets, the
messages for each task, secret masking and the prompt-injection check
reused from m10); the panel is `browser-ui/sidebar/assistant.mjs`. The
request is sent by the launcher (`crates/oxidefox-cli/src/ai.rs`,
`browser.ai.chat`) with the system `curl`, so there is no TLS code in
OxideFox and the API key, encrypted with DPAPI on Windows, never reaches
the extension. `browser.ai.allow` opens a time-limited session after the
user agrees; the HUD hub refuses `browser.ai.*` to content scripts.

## The Zero-Dependency Contract

- **Rust**: every `Cargo.toml` has an empty `[dependencies]` (except the
  intra-workspace `path` deps). `cargo test --workspace --offline` compiles
  in under a second with no network.
- **JS**: no `npm install`. Tests run with `node --test` against ESM modules.

This is intentional: it makes the build reproducible, air-gap friendly, and
fast enough for a 15-agent swarm to compile in parallel.

## Slot Boundaries

Each slot owns exactly three artifacts (Rust, UI, spec). The
`scripts/check-slot-boundaries.mjs` script verifies that every slot's files
exist and that both registries wire them, preventing cross-slot edits. See
[`CONTRIBUTING.md`](CONTRIBUTING.md) for the contributor contract.
