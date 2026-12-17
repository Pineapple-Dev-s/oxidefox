# Using OxideFox — the full reference

Everything the [README](../README.md) leaves out: what the downloads
contain, how the launcher starts the browser, **every setting** in
`config.json`, **every command** of `oxidefox` / `oxidefox-cli`, the keyboard
shortcuts, building from source, the live workbench and the repository
layout. Tests keep this page complete: a settings key or a command missing
here fails CI.

En français : [GUIDE.fr.md](GUIDE.fr.md).

## Contents

- [Download](#download) · [Run the browser](#run-the-browser) · [Troubleshooting (Windows)](#troubleshooting-windows)
- [Personalise it: every setting](#personalise-it) · [Keep it running: every command](#keep-it-running)
- [Quickstart (pieces)](#quickstart-pieces) · [Live workbench](#live-workbench) · [Repository layout](#repository-layout) · [Verification](#verification)

## Download

The [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases) hosts the **standalone browser** for Windows (x64): the installer (`OxideFox-…-setup.exe`) or the archive. Extract the whole archive and run `OxideFox.exe`. Linux and macOS are paused since December 2026: 0.13.0-preview.1 is their last release, with no updates ([PLATFORMS.md](PLATFORMS.md)); the Linux notes below stay for reference. Nothing else is needed:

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

A second launch while OxideFox runs opens a new window in the running browser (links from other apps included). `oxidefox-cli open <url>` does the same from a terminal, and `oxidefox-cli logs` prints the end of the launch log (`--follow`: then what is added to it, until Ctrl+C; `--audit`: the audit log of sensitive calls — settings changes, AI key, agents unblocked, backups, updates, profiles — with time and outcome, never their parameters; `--report`: a report for a bug report after a crash, printed and never sent: the versions, the start-up crash counter and the end of the launch log, with the home folder, account name, e-mail addresses, page addresses and secrets taken out).

### Troubleshooting (Windows)

| Symptom | Cause and fix |
|---|---|
| A black window opens and closes at once (0.6.0) | `OxideFox.exe` had been overwritten by the command-line tool: Windows file names ignore case, and 0.6.0 shipped `oxidefox.exe` next to it. Fixed in 0.6.1, where the tool is `oxidefox-cli.exe`. Delete the old folder, extract the new archive, double-click `OxideFox.exe`. |
| "opened from inside the .zip file" | Explorer runs programs from a zip without the files next to them. Right-click the zip > **Extract All…**, then run `OxideFox.exe` from the extracted folder. |
| "the engine is incomplete" | The archive was only partly extracted (or an antivirus quarantined a file in `gecko\`). Extract it again into a fresh folder. |
| "Windows protected your PC" (SmartScreen) | The preview builds are not code-signed yet. Click **More info** > **Run anyway**. |
| Nothing happens | Read `%LOCALAPPDATA%\OxideFox\launch.log` (or run `oxidefox-cli logs`), then `oxidefox-cli doctor`. To report it, paste `oxidefox-cli logs --report` in the bug report. |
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
| `adblock` · `drm` · `passwords` · `restore_session` · `vertical_tabs` | `true` / `false` (`adblock` off removes the blocker from the profile, its own settings with it, and on again installs it from addons.mozilla.org; hovering a tab, vertical or not, shows Gecko's preview with a thumbnail; no thumbnail at `extreme`) | uBlock Origin on, DRM off, the rest on |
| `blocker` | uBlock Origin lists: `standard` (its defaults) or `max` (adds AdGuard URL tracking, LAN intrusion, phishing, cookie notices, social widgets, annoyances including AdGuard's pop-up overlays, and the regional list; AdGuard's lists that repeat EasyList are left out, about 125 MB lighter; re-applied at each start) or `lite`: uBlock Origin Lite instead of uBlock Origin (about 60 MB lighter in the lab, its filters run inside Gecko; optimal filtering, plus its cookie-notice, overlay and LAN-intrusion rulesets; blocks less: no dynamic filtering, no custom filters). Switching to `lite` removes uBlock Origin **and the filters you added in it** (Settings ask first); switching back removes Lite | `max` |
| `density` · `bookmarks_bar` | `normal`, `compact`, `touch` · `always`, `newtab`, `never` | `normal` · `newtab` |
| `font_size` · `smooth_scrolling` | page text size 10–32 px · `true` / `false` | `16` · `true` |
| `autoplay` · `downloads_ask` · `pip_button` | `allow` / `block_audio` / `block_all` · ask where to save · Picture-in-Picture button | `block_audio` · `false` · `true` |
| `containers` · `translations` | container tabs · on-device page translation | `true` · `true` |
| `memory` · `tab_sleep` | `standard`, `saver`, `extreme` (see [Memory](../ARCHITECTURE.md#memory); `saver` and `extreme` also minimize memory 30 s and 2 minutes after the start and when you are idle, without unloading tabs, and on Windows hand the memory of background tabs' processes back to Windows after 30 s at rest — the pages come back when the tab is used; `extreme` also turns Gecko's accessibility engine off, except when Windows reports a running screen reader such as Narrator or NVDA, which keeps it on) · unload unused background tabs after `off`, `10m`, `30m`, `1h`, `4h`; with `off`, Firefox never unloads a tab, even when memory runs low (except with Settings › *Battery mode*, off by default: while the PC runs on battery or with Windows' Battery saver on, background tabs unused for 15 minutes sleep and watched pages wait for the mains) | `saver` · `off` |
| `awake_tabs` | a memory budget: `off`, `5`, `10` or `20` loaded tabs at most; past it the least recently used background tabs sleep first (as with `tab_sleep`: never pinned, playing, sharing, holding unsent text or listed in `sleep_exceptions`), checked when a tab opens and every minute | `off` |
| `site_theme` | colour scheme sites are asked for: `browser`, `system`, `dark`, `light` | `browser` |
| `warn_on_close` · `ctrl_tab_recent` | ask before closing several tabs · Ctrl+Tab in recently used order | `true` · `false` |
| `search_suggestions` | address-bar suggestions from the search engine (sends what you type) | `true` |
| `shortcuts` · `check_updates` | Start-menu shortcut · start-page notice when a release is out | `true` |
| `auto_update` | download a new release in the background (3 minutes after the start); it installs at the next start | `false` |
| `download_dir` · `dblclick_close` · `search_bar` | downloads folder (empty: system Downloads) · close a tab by double-click · separate search box | `""` · `false` · `false` |
| `ui_text_scale` · `sleep_exceptions` | interface text size 100–200 % · hosts whose tabs never sleep (`mail.example.org, music.example`) | `100` · `""` |
| `federated_search` | the search shortcuts opened in background tabs besides your engine by `oxidefox search … !all --tabs` and by *Open in tabs* on the OxideFox Search page (on the start page and in the address bar, `!all <words>` opens OxideFox Search: several sources at once, one merged list without duplicates), at most 5 | `"w, gh, so, mdn, yt"` |
| `backup_every` · `backup_keep` · `update_channel` | days between automatic backups (1–90) · backups kept (1–30) · `preview` or `stable` (no pre-releases) | `7` · `5` · `preview` |
| `backup_dir` | where backups go, e.g. an external drive (each profile gets its own `OxideFox backups - <name>` folder there; empty: `backups` in the data folder) | `""` |
| `reduce_motion` | no interface animations; sites are asked for reduced motion | `false` |
| `daemon_port` · `rdp_port` · `prefs` | ports · extra Gecko prefs `{"name": value}` | `9477` · `9478` · `{}` |
| `keep_error_log` | keep the error feed of local sites (m03, redacted) between launches, in `errors.json` next to the settings | `false` |
| `max_downloads` | downloads that may run at once; the others wait, paused, and resume in order (0–20, 0: no limit) | `0` |
| `bookmarks_file` | keep bookmarks in step between PCs through an `.html` file (e.g. in OneDrive): written when OxideFox closes, imported at launch when another PC changed it (the last PC closed wins) | `""` |
| `daemon_token` | daemon clients other than the HUD must present the token written at each launch to `daemon-token.txt` next to the settings (`oxidefox call` and the examples read it, or take `--token` / `OXIDEFOX_TOKEN`); off lets any program on this PC, another Windows account included, read the browser's state (settings, memory, profiles, agent log) without a token, but no longer change or drive anything | `true` |
| `agent_permissions` | what AI agents may do per site, `{"pattern": mode}` with `example.org`, `*.example.org` (the domain and its subdomains) or `*`; modes `deny` (no page, no action), `read` (read only), `confirm_all` (every action waits for you), `ask` (secrets, irreversible commands and suspected injections wait). The most specific pattern wins, then the strictest. The launcher hands these rules to m10 on every call, replacing any an agent sends; without a `*` rule, every other site is `confirm_all`. `"*": "deny"` makes it an allowlist: agents act only on the sites named (the sidebar's Agents section has a switch and an "Allow this tab's site" button). Banks and payment pages are refused whatever the rules | `{}` (every site: `confirm_all`) |
| `mica` · `frame_rate` | Windows 11 Mica backdrop behind the tabs, under the Spaces gradient (System theme) · repaint rate `auto` (the screen's: 144 a second on a 144 Hz screen; 60 at most with memory `extreme`), `60`, `30` (battery; background tabs are never repainted) | `false` · `auto` |
| `translate_to` · `ua_compat` | language on-device translation offers first (`auto`: the interface's) · hosts that refuse Gecko and get Chrome's user-agent, nowhere else | `auto` · `""` |
| `history_days` · `https_exceptions` | erase history older than this many days (0–3650, 0 keeps all) · hosts allowed over plain HTTP despite HTTPS-Only (bundled engine; each is a lowered protection) | `0` · `""` |
| `primary_password` · `sync` | ask for a primary password (encrypts saved passwords) · Firefox Sync, end-to-end encrypted: `off`, `mozilla`, or a self-hosted `https://` token server (a lowered protection: data leaves the PC) | `false` · `off` |
| `locked` · `update_speed_limit` | setting keys Settings and agents cannot change (a family profile; only `config.json` changes them) · background update download limit in KB/s (0: none) | `""` · `0` |
| `ai_endpoint` · `ai_model` | the AI assistant's OpenAI-compatible provider (`https://…/v1`, or `http://localhost:…/v1` for a local model such as Ollama) and the model it asks; the API key is stored apart (`oxidefox ai key` or the sidebar), encrypted with DPAPI on Windows, and used only after you allow it for the session | `""` · `""` |

```bash
oxidefox config show                     # every value; `keys` documents them
oxidefox config set theme light          # validated; "restart OxideFox to apply"
                                         # (a mistyped key: "did you mean 'memory'?")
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

The start page shows your pinned sites (★ to pin, + to add an address, × to remove or hide) before the most visited ones; drag a pinned site, or press Alt+← / Alt+→ on it, to reorder; pinned sites can be grouped in **folders**, and the whole layout (pins, folders, hidden sites) exported to a file and imported on another PC. An **Import bookmarks** button brings them in from another browser. Its ⚙ button opens **Customize**: ten backgrounds (accent glow, plain, aurora, sunset, ocean, forest, ember, and three OxideFox wallpapers: Oxide, Bloom and Dunes, the light one, on which the page switches to the light theme) or your own photo (scaled to 1920 px, optionally blurred and darkened), which sections to show (including an optional **notepad**, saved as you type) and in which order (*Section order*, ↑ ↓); changes apply instantly and need no restart. A **Recently closed** list reopens a closed tab or a whole window in one click, and pressing **?** shows every keyboard shortcut. The search box understands quick-search shortcuts: `!w`, `!we`, `!yt`, `!gh`, `!m` (OpenStreetMap), `!mdn`, `!rs`, `!g`, `!ddg`, `!so`, `!code` (grep.app), `!crates`, `!npm`, `!pypi`, `!hn`, `!wb` (Wayback Machine), `!ia` (Internet Archive), `!marg` (Marginalia, the small web), `!onion` (Ahmia's `.onion` index), `!caniuse`, `!osv` (package vulnerabilities), `!learn` (Microsoft Learn), `!winget`, other engines (`!b` Bing, `!br` Brave Search, `!sp` Startpage, `!q` Qwant, `!eco` Ecosia, `!moj` Mojeek), `!img` and `!news` (DuckDuckGo images and news), `!maps` (Google Maps), `!wikt` (Wiktionary), `!tr` (DeepL), `!r` (Reddit), `!imdb`, before or after the words (`!w Guadeloupe`, `rust traits !gh`). Your own bangs are added in Settings → *Your bangs* as `!word https://…{q}…` pairs (https only, up to 50, kept on the computer); they work on the start page, in OxideFox Search and in the command bar, and cannot replace a built-in one. The address bar has the same reach through keyword engines: `@gh`, `@grep`, `@sg`, `@mdn`, `@dd`, `@so`, `@crates`, `@docs`, `@npm`, `@pypi`, `@go`, `@docker`, `@hn`, `@arxiv`, `@wb`, `@ia`, `@marg`, `@mojeek`, `@onion`, `@caniuse`, `@rfc`, `@osv`, `@cve`, `@learn`, `@winget`, `@scoop`, `@choco`, `@reddit`, `@hf` (Hugging Face), `@codeberg`, `@gitlab`, `@man`, `@ghi` (GitHub issues), `@std` (Rust std), `@py` (Python docs), `@dockerdocs` (`@gh tokio spawn`); the start-page box understands them too. After an update to a new feature release, a **What's new** page lists the highlights once. On the very first start, a **welcome page** offers the theme, the accent colour, the interface language, the protection level, the search engine, the start-page background and the default-browser switch in one screen.

**OxideFox Search** (`!all <words>` on the start page or in the address bar) asks several sources at once and merges their answers into one list without duplicates (tracking parameters removed from the links). By default the sources are DuckDuckGo, Wikipedia, MDN, Stack Overflow, GitHub, Hacker News and npm. crates.io, docs.rs, PyPI, arXiv and OpenStreetMap are off until you tick them (docs.rs links each crate crates.io finds to its documentation without asking another site; PyPI has no search, so your words are looked up as a package name: `requests` or `zope.interface` finds it, a sentence finds nothing), and the *Everyday*, *Developer*, *Knowledge* and *Places* lenses tick a ready-made set in one click. It answers some questions itself, without sending them anywhere: a calculation (`(1+2)^3/4`, `100 + 20%`, `sqrt(2)`), a unit conversion (`10 km en miles`, `72 °F in C`, `1,5 Go en Mo`, `100 km/h to mph`) and the time in a city (`heure à Tokyo`, `time in new york`). When Wikipedia or MDN has the page whose title is your query, its summary shows first (*In short*). Operators: `-word` leaves out results that mention it, `site:docs.rs` keeps one site, `-site:pinterest.com` leaves one out (its subdomains too), `type:pdf` keeps one kind of file, `after:2024` (or `after:2024-06-01`) asks Stack Overflow, GitHub and Hacker News for newer pages only (the other sources cannot filter by date), `lang:fr` picks the language of Wikipedia, MDN and the web results, and `"borrow checker"` (quotes) keeps the results whose title, extract or address has those words in that order, punctuation ignored. Each new search is a step in the tab's history: *Back* brings the previous search (and its filter) back. *Copy the top 10 as Markdown* (beside the results) copies them as a list of links, tracking parameters removed, for a ticket or a note. Your matching tabs, bookmarks and history come first. A loaded tab is also found by the words on the page (the text is read in the browser, never sent, and sleeping tabs are not woken for it), and a typo still finds a tab or a bookmark (`tokoi` finds Tokio).

Personal Gecko prefs that `config.json` does not cover go in `user-overrides.js` next to it; it is appended last to `user.js`.

The engine script (an AutoConfig file the launcher writes next to Gecko) keeps its own state in `oxidefox.*` prefs, visible in `about:config`:

| Pref | What it is |
|---|---|
| `oxidefox.autoconfig` | set by the script when it ran: `false` or missing means the script did not load |
| `oxidefox.memory.background_secs` | seconds in the background before a memory pass (default 60, `0` turns it off) |
| `oxidefox.memory.startup_secs` | seconds after the start before the first memory pass (default 30, at least 5; it waits while you are typing or moving the mouse); a second one follows 120 s after the start |
| `oxidefox.memory.blocker_watch` | `false` stops the pass that follows uBlock Origin's list work (default `true`: once its process has grown by 48 MB and gone quiet, checked every 30 s, at most every 5 minutes) and, on Windows, the trim of its working set once it has rested for a minute |
| `oxidefox.memory.trims` · `oxidefox.memory.last_trim` · `oxidefox.memory.background_requests` · `oxidefox.memory.skipped_playing` · `oxidefox.memory.skipped_downloading` | how many passes ran, the reason of the last one (`startup`, `startup-late`, `idle`, `background`), the passes asked by the background timer, and the passes put off because a tab was playing sound or a download was running (the background one tries again after the same delay) |
| `oxidefox.thumbnails_helper_off` | read-only, Saver and Extreme: `true` once Firefox's page thumbnail helper was kept from starting (thumbnails are off at these levels, but it still looked up the new tab page's top sites after every page load) |
| `oxidefox.search_bar` · `oxidefox.search_bar.placed` | the separate search box asked for (`search_bar` in `config.json`), and whether the script already put it next to the address bar |
| `oxidefox.firefox_view.removed` | Firefox View's button was taken off the tab strip once (put it back from *Customize toolbar* and it stays) |
| `oxidefox.https_exceptions` | the sites HTTPS-Only leaves alone (`https_exceptions` in `config.json`) |
| `oxidefox.tab_memory` · `oxidefox.tab_memory.shown` · `oxidefox.tab_memory.last` | the memory line of the tab preview (hover a tab: the memory of its processes and how many other tabs share them; a sleeping tab "uses no memory"), `false` hides it; how many lines were shown; why the last opening showed none (`shown` when it did). Freeing one tab is Firefox's *Unload Tab* in the tab's context menu |
| `oxidefox.extensions.checked` · `oxidefox.extensions.unsigned_disabled` | read-only: how many extensions had their Mozilla signature checked since the start; the ones turned off because their signature is missing or broken (comma-separated ids). Every extension except the OxideFox HUD must be signed by Mozilla (all of addons.mozilla.org is); one loaded for a test from *about:debugging* is not checked |
| `oxidefox.clipboard.guard` · `oxidefox.clipboard.clear_secs` · `oxidefox.clipboard.clears` | the clipboard guard for login details copied from about:logins: `true` once it is registered, the delay before clearing (`0` turns it off), how many times it cleared | The settings page saves through the daemon's `browser.config.*` methods and can restart the browser itself: the launcher applies the new settings and Gecko restores your tabs.

### Keep it running

| Command | What it does |
|---|---|
| `oxidefox doctor [--fix] [--json]` | checks the engine (and its age), HUD, config, profile, disk space, ports, policies, crashes, backups, the default browser and a second, forgotten OxideFox data folder (portable copy next to an earlier install), and tells you what to fix; `--fix` rewrites a broken config, moves a taken port and clears the crash counter |
| `oxidefox doctor --security [--json]` | a security score out of 100: each protection the config lowers (content blocker off, Safe Browsing off, HTTPS-Only off, balanced level, DNS unencrypted, standard lists, Sync, HTTPS exceptions, custom prefs) with the points it costs and the `oxidefox config set …` command that restores it; exit status 1 under 100, so a script can gate on it |
| `oxidefox default-browser [--status] [--remove]` | registers OxideFox per user, without admin rights (Windows registry under `HKCU`, `xdg-settings` on Linux) for web links, web pages (`.html`, `.svg`…) and PDF documents, each with OxideFox's icon in Explorer; the settings page has the same button |
| `oxidefox install [--desktop]` · `oxidefox uninstall [--delete-data] [--yes]` | copies the extracted folder to `%LOCALAPPDATA%\Programs\OxideFox` (`~/.local/opt/oxidefox` on Linux) without admin rights, with a Start-menu shortcut and an entry in Windows' *Installed apps*; its *Uninstall* button (or `uninstall`) removes the shortcuts, the default-browser registration, the entry and the program folder, and your profiles only when you ask; deployment tools can pass `/S` to either for a silent run |
| `oxidefox shortcuts [--desktop] [--remove]` | Start-menu / desktop shortcut (also refreshed automatically when the folder moves) |
| `oxidefox backup [list \| now \| verify [name] \| restore <name> \| bookmarks <name> \| export <name\|latest> [file] \| export --full [file] \| import <file>]` | profile backups: bookmarks, history, passwords, cookies, permissions, session, uBlock Origin's settings and filters, the HUD's vault; every `backup_every` days, `backup_keep` are kept, each with a `SHA256SUMS.txt` that is checked before a restore (a damaged copy is refused), and a restore saves the current state first. `bookmarks <name>` brings back only the bookmarks: the backup's daily bookmark snapshots join the Library's Import and Backup > Restore list, history, passwords and tabs untouched. `export` packs a backup and the settings (without ports and shortcuts) into one compressed `.tar.gz` to carry to another PC (a damaged backup is refused); `import` checks every path and checksum, adds it to that PC's backups and changes nothing until `backup restore` (and `config import` for the settings). `export --full` packs the whole profile instead (extensions and their data, site storage, certificates; caches and lock files left out), and `import` of such a file puts it in place of the profile, the previous one kept aside as `profile.before-import-<date>`. The settings page lists them too and queues a backup or a restore for the next restart. Its **My OxideFox data** row exports what OxideFox's own interface keeps (pins and folders, start-page look, notepad, page notes, snippets, macros, your bangs, reading memory, watched pages, reminders, prompt vault, HUD settings) to one readable `oxidefox-data-<date>.json` and imports it on another PC after showing what it replaces; your contact details and the API sandbox history are left out unless you tick the box |
| `oxidefox import-firefox [--list] [--from <dir>]` | copies bookmarks, history, passwords (with their key), cookies, form history, permissions and per-site zoom from a Firefox profile (both browsers closed; the OxideFox profile is backed up first) |
| `oxidefox tor [<url>] [--status [--json]] [--install]` | opens a page in the official Tor Browser, installed separately (`oxidefox tor --install` runs `winget install --id TorProject.TorBrowser`, Scoop or Chocolatey; `OXIDEFOX_TOR_BROWSER` for other places). `.onion` links clicked in OxideFox and *Open link in Tor Browser* (right-click) go there too; OxideFox itself never routes traffic through Tor |
| `oxidefox memory [--json] [--watch]` | memory used by the running browser (all its processes), also shown in Settings > System; `--watch` measures every 2 seconds until Ctrl+C; `--json` adds `mb` for status bars (yasb) and `details` (every process: `pid`, `kind` — `main`, `tab`, `gpu`, `rdd`… on Linux — and `bytes`, largest first); the text line also gives the number of page processes and the largest |
| `oxidefox cache [size \| clear]` | how much the rebuildable caches weigh, or delete them (bookmarks and logins untouched) |
| `oxidefox agent-log [--limit N] [--json] [--clear]` | what AI agents did through OxideFox (opt-ins, page reads, refusals), newest first, from the local `agent-log.jsonl`; typed text is never stored. Settings › *AI agent log* shows the same, and with *Pictures in the log* ticked (off by default) a small picture of the tab after each agent request: 30 at most, kept in the browser on this PC, never for a private window, only the site noted |
| `oxidefox ai [status \| key \| forget \| ask <words…>] [--json]` | the AI assistant from a terminal: its provider (`ai_endpoint`, `ai_model`), `key` stores the API key read from standard input (encrypted with DPAPI on Windows, never on a command line), `forget` deletes it, `ask` sends one question (written to the agent log: provider and size, never the text) |
| `oxidefox search <words…> [@alias \| !all [--tabs]] [--print]` | opens a search in OxideFox from a terminal, with your engine or an `@` keyword engine anywhere in the words (`oxidefox search tokio spawn @gh`); `!all` opens OxideFox Search (several sources, one merged list), `!all --tabs` one tab per engine instead; `--print` only prints the address |
| `oxidefox dev [<folder>] [--json]` | the developer context in one look: local servers answering on the usual dev ports (3000, 5173, 8080…), running Docker containers with their published ports, and the Git state of a folder (branch, ahead/behind, changed files). Read-only; Docker and Git each get at most 3 seconds, and a missing or stopped tool is a message, not an error |
| `oxidefox version` · `oxidefox status` | launcher, engine (Gecko), HUD and uBlock Origin versions, and folders · the wired capability slots (`--json`) |
| `oxidefox capabilities` · `oxidefox call <method> [json]` · `oxidefox exec <id> [json]` · `oxidefox serve` | for developers and agents: list the 15 HUD capabilities, call a daemon method, run a capability offline, or start a standalone daemon |
| `oxidefox profile-build <dir>` · `oxidefox install-addon [dir]` | write a hardened Gecko profile without launching · install the HUD into a running Firefox over the debugging protocol |
| `oxidefox policies [admx <folder>]` | settings an administrator imposes (Group Policy under `Software\Policies\OxideFox`, or `/etc/oxidefox/policies.json`), each one locked; `admx` writes the `OxideFox.admx` / `.adml` template for the Group Policy editor |
| `oxidefox help <command>` (or `oxidefox <command> --help`) · `oxidefox completions <bash \| powershell>` | usage of one command (typos get a "did you mean") · tab completion for your shell |
| `oxidefox update [--check]` | self-update: downloads the newest release for this platform, checks it against the release's `SHA256SUMS.txt`, asks GitHub for the build provenance of that exact archive (refused without one from 0.12.0-preview.1 on; check the signature yourself with `gh attestation verify <archive> -R Pineapple-Dev-s/oxidefox`) and installs it (at the next start when OxideFox is running; a failed install rolls back). From the previous release it downloads only the files that changed (`…-from-<your version>.tar.gz`, same checks), rebuilds the rest from your folder and checks every file against the release's `…-files.txt`; on any difference it downloads the whole release. The start page and the settings page offer the same in one click |
| `oxidefox update --previous` | goes back to the release just before this one (same checks; settings > Updates > *Go back to the previous version* does the same); automatic updates then skip the version you left |
| `oxidefox repair` | downloads this very version again, checks it against `SHA256SUMS.txt` and reinstalls it over the release folder (files an antivirus removed, an interrupted extraction); profiles and settings are untouched |
| `oxidefox profile-reset` | moves the profile aside and starts fresh |
| `oxidefox users [list \| new <name> [--desktop] \| copy <from> <name> \| guest \| remove <name> [--delete-data]]` | separate OxideFox profiles (Perso, Travail…): each has its own settings, bookmarks, passwords, backups, ports, accent colour and an `OxideFox (name)` shortcut; a new profile takes the main one's language, look and search engine. `copy` duplicates a closed profile; `guest` (or `OxideFox --guest`) opens a throw-away profile in the temporary folder, deleted when its window closes; `remove` keeps the data aside in `removed-profiles/` unless `--delete-data`. Settings > System and the start page's profile menu do the same |
| portable mode | an empty `portable.txt` next to `OxideFox.exe` keeps the profile, settings, backups and logs in a `data` folder beside it (USB stick); `OXIDEFOX_HOME=<folder>` does the same for any folder |
| colours | `doctor` marks are coloured in a terminal; `NO_COLOR=1` (or a pipe, or `TERM=dumb`) keeps the output plain |
| `oxidefox --user <name> <command>` | runs any command (`launch`, `config`, `backup`…) for that profile; `OxideFox --user <name>` starts it |
| exit status | **0** done; **1** the command ran and failed, or a check did not pass (`doctor`, `doctor --security` under 100), or no command was given (the help is printed); **2** a usage error — unknown command, unknown option, missing value, unknown settings key. Every command answers an unknown option with 2 (tested in `crates/oxidefox-cli/tests/cli_help.rs`) |

If the engine crashes at start-up twice in a row, the next start uses **safe mode** (holding **Shift** while OxideFox starts on Windows, or `OXIDEFOX_SAFE_MODE=1`, asks for it for one session): it leaves out the extra `prefs` and `user-overrides.js`, the usual culprits, and says so on the start and settings pages. Right after an update, the previous version stays beside the new one (`*.old-update`) until the new one has started once without crashing; if it crashes at start-up in safe mode too, the launcher puts the previous version back, skips that release for automatic updates, notes it in the update history and starts the previous version. `launch.log` keeps the three previous runs, with a time on every line.

The script launchers remain available:

```bash
scripts/launch-gecko.sh                 # Firefox Developer Edition / Nightly / ESR / release
scripts/launch-gecko.sh --dry-run       # print the plan without running it
```

One command builds the CLI, writes a hardened isolated profile (prefs, policies, the Spaces chrome with the m15 rail, the HUD extension linked from `browser-ui/`), starts the Rust daemon on `127.0.0.1:9477`, launches Gecko with `--no-remote --profile` and a loopback debugger server on `9478`, installs the HUD over the Remote Debugging Protocol, and stops the daemon when the browser exits.

In the browser:

| Keys | What happens |
|---|---|
| <kbd>Alt</kbd>+<kbd>K</kbd> (or <kbd>Ctrl/Cmd</kbd>+<kbd>K</kbd> on `localhost`) | m11 command bar over the page: all 24 commands plus the HUD's own; type `?` to list the `@` engines and `!` bangs, `@gh tokio spawn` or `!w Guadeloupe` to search one in a new tab; `#words` (or words that match no command) searches your open tabs, bookmarks and history, on the computer, and the pages of the reading memory when it is on (Settings › *Reading memory*: the text of pages left open 20 seconds, kept 1, 7 or 30 days; never private windows, banks or webmail). The HUD's own commands include **Free Memory Now** (every background tab that may sleep goes to sleep at once; Firefox's `about:processes` shows the memory of each tab), **Forget This Site** (its cookies, site storage, cache and history, then a reload), **Table to CSV** (the table holding the selection, else the biggest one; a cell that a spreadsheet would run as a formula is neutralised), **Page Speed** (LCP, CLS, FCP and time to first byte as the browser measured them, rated with Google's thresholds), **Full-Page Screenshot**, **Annotate a Screenshot** (the visible part of the page opens in an annotator: arrow, frame, pen, text and opaque masks, keys A R P T M, Ctrl+Z / Ctrl+Y; saved as a PNG or copied; masks are filled boxes, never a blur that could be reversed; nothing is sent), **View as Phone or Tablet** (pick iPhone SE or 15, Pixel 8, Galaxy S24, iPad mini, Air or Pro: the page opens in its own window with that viewport, and that window's requests carry the device's identification — Safari on iOS for Apple devices, Firefox for Android otherwise; screen density, touch and the identification scripts read stay the PC's; closing the window ends it), **Remind Me Tomorrow** (closes the tab, reopens it at 9:00 the next day), **Watch This Page** (run again to stop: up to 20 pages, fetched without your cookies every 6 hours, with a notification when the visible text changes), **What This Page Can Read About You** (run inside the page, so with the protection the page gets: system and browser version, languages, time zone, screen size and cores, whether canvas readings come back scrambled, whether the graphics card is hidden, and whether Global Privacy Control is sent), **Note on This Page** (a short note kept for the page's address, query and anchor left out; a note icon then shows in the address bar on that page, hovering it shows the note, clicking it edits it; empty removes it; kept on the computer), **Accessibility Check** (the audit CI runs on OxideFox's own pages, on any page: controls without a name, images without alt text, no language or title, controls out of keyboard reach, unknown ARIA roles, duplicate ids), **Open in Editor** (a GitHub repository, file or pull request in github.dev, a GitLab one in its Web IDE), **Open Local Clone in VS Code** (the launcher finds your clone of that GitHub, GitLab or Codeberg repository in `src`, `code`, `Projects`, `source/repos`, `Documents/GitHub`… by its Git remote, and VS Code opens it at the file and line you were reading; Gecko asks once before handing the address to VS Code), **API Sandbox** (a page to send GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS requests with your headers and body, sent by the launcher through `curl`, outside the browser: no cookies, no logged-in session; the answer's status, time, size, headers and body, JSON indented; copy the request as `curl` or `fetch`; the last 20 requests are kept with their secrets masked; opened from a web page, it starts from that page's address), **Macros** (*Record*, then click and type as usual: clicks, typed values, choices, boxes ticked and Enter become steps, also across page loads on the same site; values typed into password, one-time-code, card and similar fields are never recorded and are asked for at replay; *Play* does the steps again, waiting up to 5 seconds for each element and stopping at the first it cannot do; *Copy as Playwright* gives a `@playwright/test` file with role, label and test-id locators, secrets read from `OXIDEFOX_SECRET_1`…; 20 macros per site, kept in this browser only), **Fill This Form Step by Step** (the form holding the focused field, else the biggest one: each field is shown and outlined in turn with a proposed value — what it holds, or your details for name, e-mail, phone, company, address, postal code, city, country and date of birth, recognised from `autocomplete`, its name or its English or French label; *Fill*, *Skip* or *Stop*; *Remember as my…* keeps a value for next time; passwords, one-time codes, cards and files are never visited, and the form is never sent for you), **Summarize This Page** (only with an AI on this computer — Ollama, LM Studio — chosen in the sidebar assistant: the page text goes to the launcher, then to the local model, and the summary shows in the page with *Copy*; key-like words are masked, text that tries to instruct the AI is flagged; with a provider elsewhere it refuses and points to the sidebar's *Summarize*, which asks first), **Compare JSON** (two documents pasted or opened from files; the differences as paths such as `$.users[2].name`, added, removed or changed, with before and after; lists of objects that all have a unique `id` are matched by `id`; a broken document says its line and column; *Copy the report* gives a plain-text list; runs in the page, nothing is sent), **Snippets for This Site** (your own CSS or JavaScript for a site — `example.com` also covers its subdomains, `*` every site — run from the panel or, with *Run on every visit*, each time one of its pages loads; edited on the page *Snippets*, kept in this browser; JavaScript runs like an extension's content script: it sees the page, not the page's own variables), **Snap Tabs Side by Side** (the tabs selected with Ctrl+Click on the tab strip, two to four, else the current tab and the next, each in its own window laid out like Windows 11's Snap — two halves, a half and two quarters, four quarters — over the current window; run it again from one of them and they go back into the first window, which gets its size back) and **Verify the Last Download** (the launcher computes the SHA-256 of the newest finished download; it is looked for in the page the file came from when still open, else in the current tab, or in the text you selected: *matches*, *another SHA-256 for this file* (do not open it), or none on the page, and then the file's SHA-256 is copied to compare by hand; a checksum published only in a separate file is not fetched). A download cut by the network (not one you cancelled, nor a full disk) resumes by itself after 5 s, 20 s and 60 s when the server allows it. In Zen mode (Alt+Shift+Z) the 25-minute focus timer also keeps YouTube, X, Facebook, Instagram, TikTok, Reddit, Twitch and Netflix from opening until it ends |
| <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>H</kbd> | HUD sidebar: daemon status, the AI assistant (*All tabs of this window* asks a question over up to 12 tabs of the window — never private windows, sleeping tabs, banks or webmail — and the answer cites its tabs as [1], [2] with buttons that bring them forward; without a provider, it shows the passages of those tabs that hold the question's words, computed on the PC), the Library (read later — each page added keeps an **offline copy** of its main text, opened with *Offline* in a reader page without the network: text, headings, lists, code and tables, links kept, images named; 60 copies at most —, named sessions, duplicate and dead bookmarks, extensions without updates — the two checks run only when you press them), Connections (live, while open: the hosts the current tab talks to, other sites and Firefox's tracker classes marked, the 10 heaviest requests and the last 20 failed or blocked ones — host and path, never the query —, and the requests made outside tabs; nothing recorded while closed), m15 tab rail and telemetry, the 15 slots, m04 onion skin, m13 workspaces, m01 captures |
| <kbd>Alt</kbd>+Click | m01: steal the element under the pointer into an AI prompt |
| <kbd>Alt</kbd>+<kbd>X</kbd> · <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | anti-slop X-ray · Zen. Steal (pick mode), extract SKILL.md and fill the form have no default key (Alt+T and Alt+Shift+S/C belong to Gecko and to pages): run them from <kbd>Alt</kbd>+<kbd>K</kbd>, or give them a key in Settings › Keyboard shortcuts |
| DevTools → **OxideFox** | m08 code generation from real traffic, the m03 console pipe, a raw daemon console |

The HUD talks to the daemon over WebSocket; if the daemon is down, every slot keeps running in-process and the HUD reconnects with back-off (250 ms doubling up to one try every 30 s; any HUD action tries again at once). On release Firefox the HUD is a temporary add-on (re-installed by each launch); Developer Edition, Nightly and ESR also load it from the profile directly.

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

If a system Rust toolchain is unavailable, the repo ships a 15-second bootstrap — see [`AGENTS.md`](../AGENTS.md).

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
| m09 | Fuzzy-search the prompt vault (about 1 ms for 1,000 entries) |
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

## Repository layout

```
oxidefox/
├── assets/brand/            # logo, hero, wallpaper, architecture diagram (scripts/brand.py draws the logo)
├── assets/screenshots/      # the README's screenshots (CI's Windows tour)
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
