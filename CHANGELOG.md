# Changelog

All notable changes to OxideFox. Versions are preview releases; the download
for each one is on the [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases).

## Unreleased

- **Speed lab: try a lever from the run form.** Like the memory lab's, a
  `lever` input (browser-e2e options, checked to be options only) runs as a
  fourth column, saver with that lever, beside saver, standard and saver
  with Gecko's own collector settings. The memory lab's lever check now
  accepts pref names with underscores (`nursery.max_kb`), the same check
  as the speed lab's.
- **Start page: a failed save shows beside the button.** "Add a site" keeps
  the form open with what was typed and says why (profile full, storage
  unavailable) instead of closing as if it had worked.
- **Windows contrast themes: icons and status dots no longer vanish (W05).**
  Icons drawn as a mask over a background (the search magnifier on the
  start page and in the Alt+K bar, the tool icons, the sidebar's chevrons)
  and the daemon and connection dots took the theme's Canvas colour and
  disappeared; they now use the system text colour, and offline rings are
  borders. A test fails for a new masked icon without its rule.
- **Type checking reaches the sidebar, DevTools and seven more pages (JS02).**
  77 files are now checked from their JSDoc (was 61). `h()` types the
  element after its tag, which is what most errors needed.
- **Page probes are real functions (JS03).** The twelve scripts run in tabs
  and in DevTools' inspected page (accessibility audit, tab text, SHA-256
  lines, unsent input, table, Web Vitals, page size, fingerprint, console
  hook and drain) were JavaScript inside template strings, where a lone
  backslash was silently eaten. They are now functions in
  `page-probes.mjs`, linted and type checked; `probeCode` sends their
  source as written with their arguments as JSON. Tests run each in an
  empty `vm` context to prove it needs nothing from its module.
- **Memory and speed labs: more runs read.** Eleven Speedometer runs give a
  median saver/standard ratio of 0.946; a 32 MB nursery tried as a lever
  neither speeds saver up (0.976) nor changes its memory (739 MB at six
  sites, as saver); Gecko's heap growth recovers half the gap (0.962) for
  about 60 MB more at six sites, so saver keeps its slow growth. Recorded in
  docs/MEMORY-LAB.md.
- **Vault: a save the launcher could not write is reported.** On a full disk
  or a read-only folder, `vault.upsert` and `vault.remove` used to answer as
  if the change were kept for good; they now say `saved: false` with the
  reason (the change holds until the launcher stops), leave no stray
  temporary file, and the sidebar's vault says agents see the entry only
  until then.
- **background.mjs, two more parts out (JS01).** `reminders.mjs` (tabs back
  at their reminder, watched pages) and `site-guards.mjs` (look-alike sites,
  first visits, auto-containers), each tested on its own; no behaviour
  change.

- **The command bar (Alt+K), the in-page panels and the toasts wear the profile's accent and theme:** they were orange and followed the system's light or dark setting whatever the profile chose. A profile set to Paper or Nocturne now gets that palette on every page, and a profile that follows the system still does; without a profile (an installed Firefox) nothing changes. The search icon is drawn in the accent. The sidebar, the DevTools panel and the sync wall now also follow an accent or theme just saved in the settings without a restart, as the start page did.

- **Robustness pass (bugs found by forcing failures on every HUD page):**
  - A HUD page opened before the HUD's background page was ready (sidebar at browser start, the DevTools panel) stayed broken: it now asks again, shows "offline" meanwhile and fills in when the answer comes. The DevTools panel no longer throws when the background page does not answer.
  - A failure nobody caught on a HUD page (a pin not saved because the profile's storage is full, the HUD not answering) now shows a short notice in the page's language instead of doing nothing.
  - "Save offline" and "Summarise this page" failed on a page whose elements nest thousands of levels deep (stack overflow); deeper than 200 levels, the text is kept as plain text. Network → Code (m08) had the same failure on a deeply nested response.
  - Compare JSON: a document nested 20,000 levels deep is compared (it overflowed the stack); the summary counts every difference, not only the 2,000 shown, so its figures add up; a preview no longer writes out a whole 50 MB branch to show 160 characters; a file over 20 MB says so instead of being ignored.
  - `oxidefox doctor --report` crashed when a log line had an e-mail address right after a character such as "«" or an emoji (the redaction cut inside a character).
  - Start page: a site without an icon shows the first real letter of its name (it showed half an emoji or "<" for a title such as `<b>Shop</b>`); the "your most visited sites appear here" line is centred.
  - Text cut for a tooltip or a list never keeps half an emoji any more. The in-page panel's fields get their intended 12.5 px size (an invalid `font` shorthand was ignored by the browser), and a test now rejects that kind of rule in every style sheet.

- **Responsive sync wall (m06):** the viewports are now scaled to the window; they were scaled to the wall's own height and came out a few dozen pixels tall. A proper toolbar, each viewport framed like a screen with its size above, the page's theme and accent. The DevTools panel and the sync wall take the profile's theme and accent like the sidebar (one shared `page-theme.mjs`), and the selected request is marked with the accent.

- The bundled language packs no longer update themselves from addons.mozilla.org: on 2026-12-17 a new French pack for the same Firefox replaced OxideFox's within minutes and brought "Firefox" back on the French error pages (seen by the engine checks). They now update with OxideFox (`updates_disabled` in the policies). The settings check of the screenshot tour waits for the page's last sections instead of a fixed 2 s.

- **A new look for the start page and the HUD.** Start page: a bigger greeting whose ink fades into the accent, the time in a small pill, a drawn arrow on the search button (no longer a font glyph), sites as larger app icons in centred rows (a short last row sits in the middle), sites without an icon shown as an initial on the accent's tint, section titles with a fading rule, and the OxideFox tools as a row of icon cards instead of a cloud of pills; the tip closes the page in a quiet box. Sidebar: every block on its own card, labels in small caps, controls in the page's font (they were in the monospace face), check boxes aligned with their labels, quiet buttons with one primary action per card, the selected tab marked with the accent instead of a solid orange bar, a scrolling vault, and the profile's theme and accent instead of the default orange. The header loses its frosted blur, like the start page's panes (H11). The command bar, panels and toasts over web pages use the same palette, rounder corners, a search glass in the field and round status marks.

- The oldest supported Rust goes from 1.70 to 1.82 (OxideFox ships binaries; Debian stable has 1.85): the code drops its work-arounds for `div_ceil`, `Option::is_none_or`, `io::Error::other`, `iter::repeat_n` and trimming with a char array.

- **The HUD's background page parses 494 KB of JavaScript at start instead of 932 KB:** the fifteen tool modules (needed only when the daemon is away) and the release notes (needed only after an update) load when first used. A test holds each always-on page to a budget.

- **Ultra-light caps repaints at 60 a second** on a 120 or 144 Hz screen (Gecko follows the screen otherwise, read in its source); a `frame_rate` setting still wins. Saver keeps the screen's rate.

- CI: the memory job also reads what OxideFox's own pages cost, five start pages and the HUD sidebar open against closed, as a figure to read rather than a gate (`--hud-cost`). First figures: about 17 MB per open start page and 23 to 67 MB for the open sidebar. The first runs opened Firefox's own `about:newtab` instead of the start page, which the harness no longer does.

- Start page: the frosted panes (`backdrop-filter`, one per tile) now appear only over a photo background. Over the default gradient the blur is invisible, yet it cost the compositor an offscreen copy per pane The render targets went from 184 to 152 MB, but the cost per start page did not move measurably: the blur was not the main cost.

- HUD: the page tools (screenshots, checks, CSV, forget this site, download hash, editor and clone) and the download watching left `background.mjs` for `page-tools.mjs` and `download-watch.mjs`, with tests of their own (1,893 lines left, no change in behaviour).

- Speed lab: a third column, saver with Gecko's own garbage collector values, splits saver's cost between the collector and the rest. Three runs give saver against standard ratios of 0.904, 1.039 and 0.943, which prove neither a cost nor parity. The garbage collector column scored like saver both times it ran, so saver's collector prefs cost no measurable speed. The release feed is now read 10 entries deep, so the lab's page copies (pre-releases that are not versions) cannot push the latest release out.

- Memory lab: a `frozen` workload measures the six sites from one pinned copy served locally, every other address cut off in both browsers, so figures stop following the day's news (docs/MEMORY-LAB.md).

- Memory lab: a lever can be tried from the run form (`lever`, `lever_workload`) without committing it; it is measured as one more row beside the shipped ones.

- Speed lab: Speedometer 3.1 at the saver and standard memory levels on the same runner, failing when saver is more than 5 % slower (docs/MEMORY-LAB.md).

- The HUD's background page is split: tab sleep, the Connections panel, local search with the reading memory, and outside agents are now modules of their own (2,590 → 2,062 lines), with no change in behaviour.

- Type checking from JSDoc in CI (TypeScript, no build step): every HUD model and most HUD modules, 48 files. It found and fixed out-of-date documentation of the per-tab connections, the federated search thumbnails and the pin folders.

- **Readable accent text in both themes (WCAG AA):** links and labels written in the accent colour fell under 4.5:1 for most of the eight offered accents (orange on the light theme 3.0:1, amber 2.0:1, blue on the dark one 3.6:1). They now use the accent mixed toward the text colour just enough to reach 4.5:1; text on an accent fill takes whichever of dark or white contrasts more (violet: 4.2 → 4.7:1). Tested for every offered accent and a wheel of 108 hues.

- Fewer wake-ups from pages left open: the start page's clock repaints once a minute and not while hidden (it woke every 10 s), the DevTools panel's console drain slows to 8 s on a quiet page, and the note icon no longer reads storage on every navigation.

- The HUD's reconnection to a daemon that stays away now backs off to one attempt every 30 s instead of every 5 s for ever; any HUD action tries again at once.

- **Sidebar at rest:** left open, it ran a frame loop (the status bar's frame counter, rebuilt four times a second) and a round trip to the daemon every second even with nobody using it. Both now stop 10 s after the last pointer, wheel, key or focus event and start again on the next one.

- **Measured against Chrome, Edge and stock Firefox on Windows** (memory lab, round 33; three jobs per row, each browser as it ships): with six sites OxideFox uses 0.85 × Edge's memory and 0.66 × stock Firefox's in every job (0.84 × Chrome's in the median, one Chrome job too low to claim it); with twenty sites Chrome's median is 1.41 × lighter, stock Firefox stays heavier (0.85 to 0.88 ×), and the Edge ratio is not a claim. Brave stays lighter than OxideFox. The README and COMPARISON.md drop the old Linux single runs for these.

- The engine no longer ships `kit.gif` (0.8 MB), the animated fox Gecko draws over the Windows settings when Firefox asks to be the default browser: OxideFox opens those settings itself.

- **Assistant:** a provider elsewhere that needs no API key now asks before every page leaves the PC, like the tabs already did (it sent the page on the first press). PRIVACY has a new section, *What OxideFox itself reads in your pages*: who reads page text, where it goes, and how the API key is stored (DPAPI, `ai-key.bin`).

- The real-browser check fails when any interface language the settings offer is missing from the engine, not only French (the list is read from the packager, and a test keeps the settings list equal to it).

- **Memory lab against Edge, Chrome and Firefox too** (T03): the rows
  moved to `scripts/lab-rows.json` (the warm and measure jobs read the same
  list) and each names the browser measured beside OxideFox. A manual run
  with *more browsers* adds six rows, six and twenty sites against the
  Edge, Chrome and Firefox already on GitHub's Windows runner, each with
  its own defaults (no blocker); the usual lab stays Brave only and within
  five minutes. Stock Firefox is now measured like the others: a kept
  profile, every tab opened at once, the settled figure and idle CPU.

- **Fixed: the installer's name keeps the "v" of the tag**
  (`OxideFox-v<version>-windows-x64-setup.exe`). PowerShell variable names
  ignore case, so `build-installer.ps1`'s `$version` (the tag without its
  "v") overwrote the `$Version` it was taken from, and 0.14.0-preview.1's
  installer was still published as `OxideFox-0.14.0-preview.1-…`. The
  script now checks the name it built, and a test refuses one variable
  spelt two ways in any PowerShell script (three harmless ones renamed in
  `measure-windows.ps1` and `OxideFox.ps1`).

## 0.14.0-preview.1

- **README pictures from the real browser on Windows**: the six
  screenshots (window, start page, Search, Settings, Customise, welcome
  page) now come from CI's Windows screenshot tour of the packaged build;
  a manual CI run with `publish_screenshots` commits fresh ones. The older
  Linux window and the pages rendered outside the browser are gone.
- **The HUD can no longer reach every local port** (X02). Its pages were
  allowed to connect to any port on `127.0.0.1`, so a flaw in one of them
  could reach the development servers, databases and admin consoles running
  on the PC. Each profile now runs the HUD from its own copy (in the profile
  folder, refreshed only when the HUD or the port changes) whose
  `connect-src` names that profile's daemon port only. *Scan Local Ports*
  and the workspaces' server radar are read by the launcher through the new
  `browser.dev.probe` method; without the launcher they say so instead of
  scanning.
- **Lab:** does the Windows memory trimmer cost idle CPU at twenty sites?
  Two lever rows (trimmer off; only the processes that rest, under 2 % of one
  core) through `OXIDEFOX_TRIM`, a lab switch. The first run halved idle CPU
  with either; the second, with "resting only" as the default, saw uBlock's
  process busy and idle CPU much higher. Nothing changes for users until
  several runs agree.

- **Firefox's hidden new-tab feeds stay off** in the Saver (default) and
  Extreme memory levels: the memory lab found Activity Stream's 60 modules
  loaded although the HUD replaces Firefox's new tab. The 18 feeds that only
  serve that page (sponsored content, wallpapers, travel, timers, widgets,
  inferred personalisation, a tick every 5 minutes…) no longer start; the
  ones about:preferences and the top sites read are kept. No memory figure
  is claimed before the lab's verdict.
- **A FAQ** (`docs/FAQ.md`, in French `docs/FAQ.fr.md`): why Gecko, why
  uBlock Origin and not a built-in blocker, why the files are not signed
  yet, what is sent, why Windows only. CONTRIBUTING has a guide to the
  memory lab (adding a row, reading its annotations). The lab now names the
  system modules loaded and the session's size, and a manual run can take
  the settled figure ten minutes later (`settle_at`).
- **uBlock Origin list updates spaced out** in the Saver (default) and
  Extreme memory levels: uBlock looks for due lists every 4 hours instead
  of every hour and waits 3 minutes after launch instead of 37 s. Each
  updated list makes it rebuild its whole engine, a CPU and memory peak.
  Lists more than twice past their expiry are still fetched right away.
  Checked in uBlock's code that the policy re-applied at each start keeps
  its compiled snapshot.
- **Launcher methods audited for paths**: `browser.dev.git` no longer runs
  Git in a repository whose own settings define a filter program (the
  user's global ones, such as Git LFS's, do not count), and always
  runs it with `core.fsmonitor=false` and without entering submodules, so
  a folder from a downloaded archive cannot start a program through its
  `.git/config`. Windows network and device paths (`\\server\share`,
  `\\?\…`) are refused by `browser.dev.git` and `browser.download.hash`
  (opening one connects the PC to that server). A backup name must be a
  plain folder name (`C:x` was accepted). SECURITY.md lists every method
  that takes a path or a name and its check.
- **WebSocket fixes**: a ping that arrived between two fragments of a
  message made the daemon drop the message and then close the connection
  on the next fragment; the message now arrives whole. Close frames are
  checked (code and reason), and a broken frame gets its close code before
  the daemon hangs up (1007 for text that is not UTF-8, 1009 for a message
  over 16 MB, 1002 otherwise) instead of a silent disconnect.
- **A stricter JSON parser**: the daemon's parser now passes all of
  JSONTestSuite (95 documents accepted, 186 refused, nothing panics). It
  used to accept numbers such as `01`, `1.` or `-.5` and raw tabs or line
  breaks inside strings; both are refused now, as browsers do. It also
  wrote a NUL character as `\0`, which is not JSON: it is `\u0000` now.
  `POST /rpc` refuses a body that is not UTF-8 (-32700), like the
  WebSocket and the line protocol already did. A `config.json` edited by
  hand with a raw tab inside a value is now reported and the defaults are
  used, as for any other syntax error.
- **A one-page start**: `docs/START.md` and `docs/COMMENCER.fr.md`, linked
  at the top of the README: install, first start, five shortcuts, what is
  already set up, what to do when something goes wrong. The French guide
  now starts with the installer, and the pages that still read as if Linux
  were supported say it is paused.
- **Agents only on the sites you allow**: the sidebar's Agents section has
  a switch, "Only on the sites I allow", a list of the sites agents may act
  on (each with its mode: you approve each action, read only, or only risky
  actions asked) and a button that adds the current tab's site. With the
  switch on, every other site refuses agents before anything reaches the
  page. Banks and payment pages cannot be added. The rules are the
  launcher's `agent_permissions` (`"*": "deny"` plus one rule per site),
  so `config.json` and the settings page show the same list.
- **Undo what agents typed**: the same section has "Undo what agents typed
  here", which puts back the text each field of the current tab had before
  an agent typed in it, newest first. A field you typed in since is left
  alone; clicks cannot be undone. The page keeps what it needs in memory
  only, and the undo goes to the agent log.
- **Fewer keyboard conflicts**: the element stealer (Alt+Shift+C), the
  skill extractor (Alt+Shift+S) and the test-data filler (Alt+T) no longer
  have a default key. Alt+T is the Tools menu on Windows, and Alt+Shift+S
  and Alt+Shift+C are page access keys (Wikipedia's Alt+Shift+S saves an
  edit). They stay one Alt+K away in the command bar, Alt+click still
  steals an element, and Settings › Keyboard shortcuts gives them a key
  again. A test now refuses any default key Gecko or common sites use.
- **Custom prefs that override a protection are named**: a `prefs` entry
  that touches the sandbox, site isolation, TLS and certificate checks,
  Safe Browsing, encrypted DNS, tracking or cookie protection, extension
  signatures or remote debugging now gets its own warning from
  `oxidefox config set` and `oxidefox doctor`, instead of only "custom
  prefs".
- **Agents never act on banks or payment pages**: a request for a bank, a
  payment service (PayPal, Revolut…) or a card form or wallet (Stripe
  Checkout, Google Pay, Klarna…) is refused before anything reaches the
  page, whatever the agent or your rules say.
- **Memory lab summary as data**: each run publishes `lab-summary.json`
  and a compact annotation with every row's figures.
- **The update check sends no cookie and no referrer**, and the privacy
  page says what GitHub sees (your IP address and the browser's user agent).
- **Secret files closed to other Windows accounts**: the daemon's client
  token and the AI key get a protected ACL (owner and SYSTEM only, nothing
  inherited), so a portable copy in a shared folder no longer lets another
  account on the PC read them.
- **Lighter download check**: the page script behind *verify download* sends
  back only the lines that hold a SHA-256 (at most 500) instead of up to
  2,000,000 characters of page text; a hash further down a very long page is
  now found.
- **Fixed: turning the ad blocker off now turns it off**: with `adblock`
  off, the policies only dropped uBlock Origin's entry, so the copy already
  in the profile (bundled, installed on the first start) kept running, with
  its background page and its idle CPU. Both blockers are now blocked by
  policy, which removes them; turning it back on installs uBlock Origin
  again (its own settings start over). Found by the memory lab's new
  "uBlock off" row.
- **CI linters locked**: ESLint from a lock file (`npm ci`, then `npm audit`),
  pyflakes, ShellCheck and codespell from a hash-pinned requirements file
  (`scripts/lint-tools/`), followed by Dependabot; `verify.sh` fails if
  `Cargo.lock` gains a third-party crate, and the CI checks that the Windows
  content sandbox keeps Gecko's own level.
- **Engine and uBlock Origin checked before packaging**: the engine archive's
  SHA-256 must match the chain-of-trust file of the Mozilla Taskcluster task
  that built it, and that file must carry a valid Ed25519 signature from a
  Mozilla worker key (checked with the standard library only). The uBlock
  Origin add-on from addons.mozilla.org must hold the same files as the
  Firefox build on its GitHub release. `oxidefox-engine.json` records both
  results.
- **Narrower extension CSP**: the HUD may reach the loopback only as
  `127.0.0.1` (the daemon, the port scan, the dev-server radar), no longer
  any `localhost` port; a test keeps names and host wildcards out.
- **Ten-minute network inventory**: a weekly CI run (or a manual one)
  leaves the browser ten minutes at rest instead of one before checking
  that every server it looked up is documented.
- **Outside programs ask first**: a script or an agent holding the
  daemon's token that asks OxideFox to act (restart, open a profile, Tor or
  a folder, send a web request, use the assistant, update) now waits until
  you allow it in a small OxideFox window; refusing answers `-32018`, three
  refusals in a row block outside programs until you allow them again from
  the sidebar, and every decision is in the agent log. A window left
  unanswered for a minute answers `-32015`, like other agent timeouts.
- **Agents side by side**: the sidebar runs requests from up to four agents
  at once (one agent's requests still run one after the other), so an agent
  waiting for you on its page no longer holds up another agent or an
  outside program's confirmation.
- **Connections at rest**: during the Windows network inventory, the TCP
  connections of the browser's processes are sampled every 5 s and matched
  with the addresses Gecko's resolver handed out, so a connection straight
  to an IP address no longer escapes the DNS log: one no lookup explains
  fails CI.
- **No thumbnail helper at Saver and Extreme**: thumbnails are off at these
  levels, but Firefox's per-window thumbnail helper still looked up the new
  tab page's top sites in the history database after every page load; the
  engine script no longer starts it (found with the idle profile).
- **Idle profile in the memory lab**: each run profiles every process's
  main thread for 12 s once settled (Gecko's labels and JS functions) and
  reports where the idle CPU goes.
- **Engine-only releases**: once the engine watch's pull request is merged
  and CI passes on main, the next version is tagged and released by itself,
  only when nothing but the engine floor and its changelog line changed
  since the last release (repository variable `ENGINE_AUTO_RELEASE = off`
  turns it off).
- **Idle CPU target**: at rest OxideFox should use at most Brave's idle CPU
  plus one point of one core; the memory lab says for every row whether it
  is met, and prints each run's idle CPU by process and by thread.
- **Clearer start failures**: a full disk or a read-only folder is named in
  the error window (in French too), and failing to write the daemon's token
  file no longer keeps the browser from opening.
- **Memory lab rule**: every row runs in three jobs, the summary gives the
  median and the range, and a lever counts as a gain only when its range
  does not overlap the shipped row's (`lab verdict`).
- **Interrupted updates are undone**: an update cut short (power cut,
  antivirus, killed process) used to lose the previous version at the next
  start, leaving a half-replaced folder. Each step is now noted before it
  happens, the launchers go last, and the next start puts the previous
  version back. Tested by killing a real process midway.
- **Prompt vault search, measured**: a miss or a several-word query in a
  large vault took up to 73 ms (the "did you mean" edit distance ran in
  full for every name); it is now bounded and the names are indexed once.
  A test measures about 1 ms for 1,000 entries; the README no longer
  claims "under 2 ms" without a size.
- **Every figure says where it comes from**: the README's older Linux
  figures give their round, version, runner and job count, and the site
  shows the current lab table with its full source instead of 0.9-era
  figures.
- **Network inventory in CI**: on Windows the browser is left a minute at
  rest, every server name Gecko looks up is logged, and a name
  `docs/PRIVACY.md` does not list fails the build. Its first run found real
  leaks, now fixed: the address-bar `@` engines made Gecko fetch about 35
  sites' icons at the first start (no icon address any more); Gecko's
  connectivity checks (example.org, cloudflare-dns.com, ipv4only.arpa,
  firefox-portal-detection.com) ran outside *paranoid* although the privacy
  page said they were off (off at every level now); Google's update service
  was asked about Widevine with DRM off (no longer). Cisco's OpenH264 for
  video calls, the extension update check and uBlock's public suffix list
  are now documented.
- **Tool use, counted on your PC only**: Settings > System > Tool use shows
  how often each tool (m01 to m15) was used; nothing is sent, and *Copy*
  puts the counts on the clipboard if you want to share them.
- **Honest assistant wording**: the help and "What's new" say the assistant
  sends text to the provider you chose or a local server, that no model is
  built in, and that every action asks first by default; a test keeps these
  claims out of the docs and the HUD.

- **Turning the daemon token off no longer hands the browser to every
  program on the PC**: without it, programs other than OxideFox's own pages
  may only read (`-32001` for anything that changes or drives the browser).

- **Measure OxideFox on your own Windows PC**: `scripts/measure-windows.ps1`
  runs the Memory lab's protocol (same sites, fresh temporary profiles,
  private working set, idle CPU) beside Brave, Edge and Chrome and writes a
  Markdown report; see docs/MEASURE-WINDOWS.md.

- **The extension's background page stays asleep when there is nothing to
  do**: the battery check runs only with battery mode on, the launcher
  health check only while an OxideFox window has the focus, and the
  reminders check only while a reminder or a page watch exists.

- **The built-in extension no longer holds `management` up front**: Firefox
  asks the first time you open the extensions check in the sidebar
  (listing and turning off other extensions, uBlock Origin included).

- **Every daemon method has a risk level** (read, change, act, supervised,
  HUD, user), listed in docs/API.md and checked against the code by a test.
  Outside programs and agents may no longer erase the agent log, install
  the previous release or restore a backup (`-32017`); OxideFox's own
  settings still can.

- **Ultra-light no longer locks out screen readers**: when Windows reports
  a running screen reader (Narrator, NVDA, JAWS), the accessibility engine
  stays on and the launcher says so in its log.

- **AI agents now ask before every action**: with no rule of your own for
  every site, `agent_permissions` defaults to `confirm_all` (each click,
  typing or focus waits for your click; reading does not) instead of `ask`
  (which let ordinary clicks through and stopped only secrets, irreversible
  commands and suspected prompt injections). A page can talk an agent into
  anything, and the injection check is a heuristic. Set
  `{"*": "ask"}` to get the previous behaviour.

- **An update without published checksums is refused**: from
  v0.12.0-preview.1 on, a release missing `SHA256SUMS.txt` is not installed
  (it used to be, with a warning). Checksums and GitHub provenance were
  already checked when present.

- **The AI assistant masks more secrets before a page leaves the PC**:
  besides key-shaped words, private key blocks, passwords and keys written
  after their label (`password:`, `api_key=`, also in French…), passwords
  inside addresses, bearer tokens, SendGrid keys, payment card numbers
  (Luhn-checked) and IBANs (mod-97-checked). A test runs 24 real formats
  (none may get through) and ordinary text (phone numbers, ISBNs, commit
  hashes, dates: none may be masked).

- **A power cut while OxideFox writes its settings no longer leaves an
  empty file**: `config.json`, the profile's `user.js` and other generated
  files, `policies.json`, the engine script, the update's `ready.txt` and
  probation marker, the backup checksums and the pending backup are written
  to a temporary file, flushed to the disk, then renamed over the old one.

- **The HUD asks for less and wakes less**: `activeTab` (redundant) is
  gone; web pages may load only the 25 modules of the in-page HUD instead
  of all its code; the Bank/Mail container listener is woken for banks and
  webmail only, and the Zen focus listener only during a focus run, instead
  of both holding every navigation until the extension answered.

- **Scripts and agents holding the daemon token may no longer weaken a
  protection**: changing ad blocking, DoH, HTTPS-only, Safe Browsing, the
  token, the daemon port, raw prefs, the AI endpoint, agent permissions,
  update or folder settings, resetting the settings, deleting a profile
  and handling the AI key are refused with `-32017`; only the HUD (the
  user) may.

- **Other programs can no longer drive OxideFox without its token**:
  `daemon_token` is now on by default. Scripts, agents and other programs on
  the PC (another Windows account included) must present the token the
  launcher writes at each launch to `daemon-token.txt` next to the settings;
  `oxidefox call`, the Node and Python clients and the MCP server read it by
  themselves. The HUD needs none. CI now checks that a web page cannot reach
  the daemon's methods (fetch, no-cors, WebSocket) and that a token-less
  local client gets nothing but `ping`. `daemon_token = false` brings the
  old behaviour back.

- **Lighter on Windows (memory lab against Brave, six sites):** the
  *Maximum* uBlock Origin lists leave out AdGuard's lists that repeat
  EasyList's (AdGuard Base, its cookie, social, widget, mobile-banner and
  other-annoyance lists; about 125 MB less, cookie notices, annoyances,
  phishing and URL tracking still blocked); *Saver* plays animated images
  (GIF, APNG, animated WebP) once instead of looping (up to about 100 MB
  less, in half of six lab runs, about even in the others; the idle CPU
  around 2 % of a core instead of 4 to 5 % in most;
  `prefs = {"image.animation_mode": "normal"}` keeps them looping) and no
  longer keeps a process running for Firefox's own about: pages. These
  apply to existing installs at their next start.
- **French is back in the engine's menus**: Gecko 162.0.1 shipped without
  its language packs (Mozilla had not published that dot release's folder
  yet); the packager now falls back to the 162.0 packs, then to
  addons.mozilla.org, and CI fails when French is missing.
- **Smaller installer**: LZMA2 at its maximum setting, 107.5 MB instead of
  about 129 MB.
- **More Windows checks in CI**: memory as shipped on six real sites (the
  release notes' figures), idle CPU per process and thread, the time to the
  first window (about 1.6 s), the file and link associations, the Internet
  zone mark on downloaded programs, long paths.
- **Windows only, for now** ([docs/PLATFORMS.md](docs/PLATFORMS.md)): the
  Linux archive and the macOS launcher package are paused; v0.13.0-preview.1
  is the last release with them. The release publishes the Windows
  installer, the Windows zip, its smaller update and the HUD extension.
  CI drops the Linux real-browser checks, the Linux memory bench (the
  Windows memory lab measures against Brave), the AUR, Flatpak and Linux
  reproducible-build jobs; the popular-sites check runs on Windows. Nothing
  was deleted: the commit before the pause holds every removed line.
- **The installer is named like the zip**: `OxideFox-v<version>-windows-x64-setup.exe`
  (it lacked the "v").
- **The signing workflow signs the installer too**, rebuilt around the
  signed executables (still off until a certificate exists).
- **Screenshot tour in five parts**: OxideFox Search and the agent probe
  have their own job, so a slow Windows runner stays under two minutes.
- **GitHub actions on Node 24** (cache 5, upload-artifact 6,
  download-artifact 7, setup-python 6, Pages 5): no more Node 20 warnings.
- **Memory lab, fairer and steadier**: both browsers follow the browsing
  chains side by side, each in its own tab; Brave's tabs are still opened
  one DevTools request after the other (sent together, Brave kept 12 to 18
  of its 21 tabs: that run was discarded); Brave's profile carried from
  another runner no longer keeps its lock (one Linux pair had no Brave
  figure); Brave's Linux package is cached a week.
- **CI**: Flathub's runtime cached a week for the Flatpak job (it once
  took 138 s); the reproducible Windows build uses the runner's Rust and
  stops if the two runners carry two versions.
- **Engine build from source works**: Gecko 162.0 compiled from Mozilla's
  source on a GitHub runner in 60 to 77 minutes, with the OxideFox name in
  its branding; the smoke test (its own job now, under 15 s, rerunnable on
  an earlier build) saw it start and draw a page. Releases still ship
  Mozilla's PGO build until this one is measured as light and as fast.

## 0.13.0-preview.1

- **Windows installer** (`OxideFox-…-windows-x64-setup.exe`, Inno Setup,
  `packaging/windows/`): a per-user install without administrator rights
  in `%LOCALAPPDATA%\Programs\OxideFox`, a Start-menu shortcut, an optional
  desktop one and an Installed apps entry; profiles stay in
  `%LOCALAPPDATA%\OxideFox`. CI and the release build it, install it
  silently, start it dry and uninstall it. The portable `.zip` stays.

- **Gecko built from Mozilla's source** (`scripts/engine-build.py`,
  `engine/build/mozconfig`, *Engine build* workflow, docs/ENGINE.md): the
  release source, its SHA-256 checked, OxideFox's branding compiled in and
  Mozilla's updater, crash reporter, maintenance service and
  default-browser agent left out. Linux x64 first, with a smoke test. The
  releases keep Mozilla's PGO-optimised build until this one is proven as
  fast and as light.
- **Signing ready, switched off** (docs/SIGNING.md,
  `sign-windows.yml`): SignPath Foundation (free for open source) or your
  own certificate; how to check a download and get past SmartScreen.
  `packaging/SUBMIT.md`: how the maintainer submits to Scoop, winget, AUR,
  Flathub and Chocolatey.
- The Spaces look reaches the vertical tab rail (m15), the JSON diff, the
  reader, the workbench site and "Try the search"; the dark theme is
  called **Nocturne**.
- **A new look, "Spaces" (issue #3)**, in the spirit of Arc and Zen after a
  round of design research (Arc, Zen, Linear's LCH themes, Refactoring UI,
  Butterick, Rams). The window is a soft gradient generated from your
  accent colour in OKLCH (two neighbouring hues, as in Zen's gradient
  generator) and the page floats on it as a rounded card; vertical tabs
  are cards in a rail that expands on hover, the address bar a soft pill
  with the accent's halo. New palettes, *Nocturne* (ink, dark) and *Paper*
  (warm off-white, light), with three text greys that all pass WCAG AA.
  Inter and Instrument Serif are bundled (OFL, 176 KB, never downloaded).
  The start page has a big serif greeting, one glass command field and
  app-like site tiles; settings get a sticky section list on the left,
  soft cards and new toggles; the welcome page, the tool pages, the HUD
  sidebar, the command bar and Firefox's own about: pages follow. Spacing
  and type now follow fixed scales (`docs/BRAND.md`).
- **Every check under two minutes (issue #2)**: each job of CI, the
  memory lab, the release and the popular-sites check now finishes in
  under 2 minutes (the longest about 1 min 50 s; queueing for a Windows
  runner not counted). The browser is built and packaged once per system,
  with the prepared engine cached for a week, and the checks run side by
  side on that package: the screenshot tour in four parts, the engine
  checks, the double-click entry point, Windows integration and the
  installer; the memory bench takes one browser launch per job (twenty
  tabs opened together); supply chain, Linux packages and the Windows
  reproducible build are split (`scripts/repro-check.sh --copy/--compare`,
  `scripts/mutate-all.sh`); the Gecko source for the prefs check is
  cached. The memory lab prepares the package, Brave and the used
  profiles once, then measures one pair per job, every tab opened at once
  in both browsers and the settled figure 45 s after the start (150 s
  until then: its ratios are not comparable with earlier rounds). The one
  exception is the engine build from source (2 to 3 hours), not used by
  releases yet. The lab's history moved to `docs/MEMORY-LAB.md`.

## 0.12.0-preview.1

- **A memory pass when uBlock Origin has finished its list work**: the
  engine script looks at the extension process every 30 s and, once it has
  grown by 48 MB and stays under 3 % of one core, runs a pass
  (`blocker-settled`, at most every 5 minutes; `oxidefox.memory.blocker_watch`
  turns it off). Aimed at uBlock's first compile (88 MB once left in its
  process on a Windows runner) and lists that expire mid-session. **Not
  proven yet**: in memory lab 48984826946 it never had to fire (the 88 MB
  did not come back), and whether its 30 s look costs anything on Windows
  is being measured. The memory lab now prints which passes ran.
- **`blocker = "lite"`: uBlock Origin Lite instead of uBlock Origin**, for
  the lightest setup (−59 MB settled, −125 MB at idle in the memory lab,
  installed then by an administrator policy). OxideFox's own policies now
  install it from addons.mozilla.org with optimal filtering, no first-run
  tab, and its cookie-notice, overlay and LAN-intrusion rulesets; uBlock
  Origin is removed (never two blockers), and switching back removes
  Lite. Settings ask before the switch, as uBlock Origin's
  own filters go with it; the protection summary, `doctor`, `version` and
  backups know Lite. It blocks less: `max` stays the default.
- **Windows: background tabs and the resting blocker give their memory
  back** (*saver* and *extreme*). Gecko moves the processes of background
  tabs to idle priority but, unlike Chromium, never empties their working
  set. The launcher now looks every 15 s and empties the working set of a
  content process that has been at idle priority for 30 s (again every 5
  minutes at most), and of the extension process (uBlock Origin's filter
  engine, 160–170 MB kept at normal priority) once the engine script has
  seen it use under 3 % of one core for a minute: it names it in
  `oxidefox-quiet.json` in the profile, cleared at each start. Never the
  active tab or the browser itself. No new dependency: kernel32 calls.
  Measured honestly: one lab run gave 290 MB settled on six sites (Brave
  215), but six more runs of the same build gave 396–421 MB (was 434
  before), so the background-tab part alone is worth about 30 MB on six
  sites. With the extension process too (lab round 15, three runs each):
  twenty sites 733 vs 889 MB settled (0.82 ×; was 879 vs 970, 0.91 ×,
  without it), uBlock's process down to 7 MB private; browsing 455 vs
  528 MB (0.86 ×). On six sites it does not fire within the bench's 150 s
  (uBlock's process still 160 MB, 413–414 vs 209–217 MB, 1.9 ×): it is
  not yet quiet for a minute by then. Windows' commit does not move (about
  935 vs 485 MB); the bench prints it, and names the largest processes: the main
  process commits 300–410 MB against Brave's browser process 100 MB.
- **Lighter than Brave when browsing** (six tabs that each follow two links,
  `--workload browse`): Linux 923 vs 1,184 MB settled (0.78 ×), 0.90 × on a
  brand-new profile. The bench also measures idle CPU once settled and
  Brave's memory before any site.
- **Memory, measured against Brave** (the "à fond" memory round). A new CI
  workflow, the *memory lab*, measures one memory lever per job against
  Brave on the same runner (three interleaved runs each, same six or twenty
  sites, same 1366 × 768 window, figures again 150 s later), with Gecko's
  own memory reporters (`--memory-report`) to see where the megabytes go.
  **Brave is still lighter**: settled, *saver* is at 1.30 × Brave on six
  sites and 1.27 × on twenty on a used profile (856 vs 660 MB, 1,759 vs
  1,380 MB), 1.26 × and 1.42 × on a brand-new one; *extreme* 1.19 × (used,
  six sites). A first version of these notes said "as light as Brave on a
  used profile": the bench reopened Brave's previous tabs on its second
  launch (14 tabs instead of 7). Fixed: a kept profile never restores the
  last session, for any browser, and the lab prints Brave's tab count.
  - uBlock Origin Lite measured instead of uBlock Origin (installed by an
    administrator's policy, `admin-policies.json`): −59 MB settled, −125 MB
    at idle; with *extreme* 1.14 × Brave. It blocks less, so it is not the
    default. With no blocker at all: only −32 MB.
  - Every memory pass lets the page-language detector's worker go (17 MB
    kept by Gecko for the whole session once a page was read); the total
    did not move measurably.
  - *saver*: JavaScript nursery capped at 8 MB (64 MB), balanced heap
    limits (growth factor 20), no spare 1 MB chunk, low-frequency growth
    1.1 × (about −100 MB, measured twice).
  - The first memory pass comes 30 s after the start (120 s before), a
    second one at 120 s; both wait while you type or move the mouse
    (`oxidefox.memory.startup_secs`). New profile, six sites, right after
    loading: 1,178 → 1,014 MB.
  - Measured and **not** shipped, as they gave nothing: extensions in the
    main process (also less safe), smaller caches, one content process per
    site, fewer GC threads, a 2 MB nursery, no optimising JIT, one
    WebRender thread, smaller WebRender tiles or surfaces, site isolation
    off.
  - The bench drew Brave and Chrome in an 800 × 600 window (Chromium's
    headless default) and OxideFox in 1366 × 768: every browser now gets
    1366 × 768. It also rewrote uBlock's extension UUID at every start,
    so on a second launch uBlock's background page never ran (the earlier
    "second launch" figures had no ad blocker): fixed, and the bench now
    checks that the page runs and says why when it does not.
  - Brave is also measured on a first and a second launch in the main CI
    bench; the memory budgets are lowered to about 30 % above the new
    figures (6 sites 1,300 MB, 20 sites 2,870 MB).
- **`oxidefox version` shows uBlock Origin's version** (it updates itself,
  apart from the engine), also in `--json`.
- **`oxidefox logs --follow`**: the end of the launch log, then what is
  added to it until Ctrl+C (a rotated log is read again from its start).
- **Builds with Rust 1.70 again** (`rust-version`): a char-array trim
  needed 1.74; a CI job now builds and tests with 1.70.
- **OxideFox Search sends no cookie and no referrer, proven in CI**: the
  real browser records the headers of its 7 requests after a Wikipedia
  visit (16 cookies): none carries either, on Linux and Windows.
- **Edge and Brave measured whole**: their sandboxed renderers were
  unreadable to the benchmark (not dumpable); it now reads them with
  `sudo -n` on CI. CI 48434517734: Edge 158 1,207 MB on 6 sites and
  1,759 MB on 20; Brave 771 and 1,574 MB (the earlier 289 / 316 MB missed
  its renderers).
- **Exit statuses documented and tested**: 0 done, 1 failed, 2 usage error;
  every command answers an unknown option with 2 (`capabilities` ignored
  it).
- **Doc-tests**: the JSON API of `oxidefox-protocol` has runnable examples,
  checked by `cargo test`.
- **No memory pass while a download runs** (counted in
  `oxidefox.memory.skipped_downloading`; the background pass tries again
  later). Not yet checked with a real download.
- **Start-page shortcuts never contact a site for their icon**: only an
  icon Firefox already holds (a `data:` image) is shown, otherwise the
  letter.
- **uBlock Origin missing or off: Settings say so** under the Ad blocker
  switch (removed, turned off by hand, or turned off for a missing
  signature).
- **Back brings the previous search back** on the OxideFox Search page
  (each new query is a history step; the same query twice is not).
- **Oldest supported Rust checked in CI**: a job builds and tests with
  Rust 1.70, the `rust-version` of Cargo.toml.
- **Unsigned extensions turned off**: signatures are not required (the HUD
  is unsigned), so Gecko would load an extension whose Mozilla signature is
  missing or broken. The engine script now turns such an extension off, at
  start and on install (every extension but the HUD); uBlock Origin is
  checked in CI's real browser.
- **Checksums in the release notes**: the SHA-256 of each archive, the HUD
  and the SBOM, copied from `SHA256SUMS.txt`.
- **Stock Firefox measured like OxideFox**: driven tab by tab over
  Marionette. CI 48427712923 (Linux): Firefox 162 1,413 MB on 6 sites and
  2,853 MB on 20 (62 processes), OxideFox saver + uBlock 1,296 and
  2,398 MB (28 processes); Chrome 1,199 and 1,639 MB. Edge did not start
  (its sandbox helper is not setuid root on the runner): CI now fixes it.
- **OxideFox Search answers and finds more:**
  - calculations, unit conversions and the time in a city are answered on the computer, without sending anything;
  - an *In short* card shows the Wikipedia or MDN summary when the query is the page title;
  - five optional sources (crates.io, docs.rs, PyPI, arXiv, OpenStreetMap) and four lenses (Everyday, Developer, Knowledge, Places); PyPI has no search API, so the words are looked up as a package name;
  - `type:pdf`, `after:2024`, `lang:fr` and `-site:` join `-word` and `site:`;
  - your own bangs (Settings → *Your bangs*, `!word https://…{q}…`) work on the start page, in Search and in the command bar;
  - loaded tabs are found by the text on the page (sleeping tabs are not woken), and a typo still finds a tab or a bookmark;
  - merged links lose their tracking parameters, and highlights no longer mark "en" inside "comprehensive";
  - a reference bench checks that the merged ranking beats the best single source (nDCG@10 0.84 against 0.72).
- **Everyday tools in the command bar (Alt+K):** *Forget This Site*,
  *Table to CSV* (formula-safe), *Page Speed* (Core Web Vitals),
  *Full-Page Screenshot*, *Remind Me Tomorrow* and *Watch This Page*
  (fetched without cookies every 6 hours, notified when its text changes).
  Zen's 25-minute focus timer now keeps distracting sites closed.
  *What This Page Can Read About You* shows what the page itself can read
  (system, languages, time zone, screen) and what is protected (canvas
  scrambling, hidden graphics card, GPC), measured inside the page.
  *Note on This Page* keeps a note for an address; a note icon in the
  address bar shows it when you come back.
  For developers: *Accessibility Check* runs CI's audit (names, alt text,
  keyboard reach, ARIA roles, duplicate ids) on any page, and *Open in
  Editor* opens a GitHub page in github.dev or a GitLab one in its Web IDE.
- **Banks in a container of their own:** a bank you open yourself
  (typed address, bookmark, search result) is reopened in the *Bank*
  container, its cookies apart from every other site; a card payment's
  3-D Secure step and posted forms are never moved. Webmail can join
  (Settings → *Banks and webmail kept apart*). Checked in the real engine
  in CI.
- **A word before a password on a new site:** the first password field you
  click on a site whose pages you never visited before today (browser
  history, read on this computer) shows *First visit to …: check the
  address*; once per site, never in private windows or on local addresses.
- **Lookalike sites are flagged:** an address that imitates a site you visit
  often or a much-phished brand (`paypa1.com`, `ameli-remboursement.fr`)
  brings a warning, once per site.
- **`oxidefox doctor --security`:** a score out of 100, each lowered
  protection with its cost and the command that restores it (exit status 1
  under 100). The Library's extension check also names risky permissions.
- **Memory budget:** the new `awake_tabs` setting (off, 5, 10 or 20) keeps
  at most that many tabs loaded, putting the least recently used background
  tabs to sleep first (never pinned, playing, sharing or holding unsent
  text); *Free Memory Now* in the command bar sleeps them all at once. CI
  now fails a commit whose memory on six real sites goes over budget.
- **No broken sites, checked weekly:** sixty popular sites (worldwide and
  French) are loaded in the real browser with and without uBlock Origin;
  the run fails when too many show an error or a blank page, or when
  uBlock alone breaks more than two (`scripts/sites.mjs`). The first run:
  58 of 62 loaded, and uBlock broke none. The same run counts the cookie
  banners left on screen with and without uBlock (for information: the
  runners are not in the EU, where most banners show).
- **Windows contrast themes:** the selected search tab, lens, swatch,
  welcome choice and command-bar entry were marked only with shadows and
  accent colours, which contrast themes remove; they now get an outline in
  the system highlight colour.
- **Disk cache sized to the free space:** 256 MB as before, 128 MB when the
  profile's disk has under 10 GB free and 32 MB under 2 GB, so a nearly
  full disk is not filled further by cached pages.
- **Reading memory** (Settings, off by default): the text of pages left
  open 20 seconds stays on the computer for 1, 7 or 30 days, and the command
  bar (`#words`) finds a closed page by a sentence from it. Never private
  windows, banks or webmail; *Off* erases it at once.
- **A report for crashes:** `oxidefox-cli logs --report` prints the
  versions, the start-up crash counter and the end of the launch log with
  the home folder, account name, e-mail addresses, page addresses and
  secrets taken out, ready to paste in the bug report (the form asks for
  it). Nothing is sent; Firefox's crash reporter stays off (it costs a
  process).
- **Ultra-light: animated images play once** (`image.animation_mode`):
  a GIF stops on its last frame instead of being decoded again in a loop.
- **Battery mode** (Settings, off by default): while the PC runs on battery
  or with Windows' Battery saver on, background tabs unused for 15 minutes
  go to sleep (never one with unsent text) and watched pages wait for the
  mains. The launcher reads the power state (`browser.power.get`).
- **Three OxideFox wallpapers** (Oxide, Bloom, Dunes) on the start page
  (Customize) and for the desktop, in `browser-ui/wallpapers/` (1920×1080,
  under 170 KB each); the panel shows small pictures, so the full images
  load only when chosen. On Dunes, the light one, the page turns light.
- **Before/after in release notes:** each release compares its CI memory
  and start-up with the previous release's, regressions included.
- **Smaller updates:** each Windows and Linux release also publishes the
  files changed since the previous one (`…-from-<previous tag>.tar.gz`) and
  the SHA-256 of every file (`…-files.txt`), both in `SHA256SUMS.txt` and
  covered by the build provenance. A copy of the previous release downloads
  only those and rebuilds the rest from its own folder, every file checked;
  on any difference it downloads the whole release as before.
- **API sandbox** (command bar › *API Sandbox*): send GET, POST, PUT,
  PATCH, DELETE, HEAD or OPTIONS requests with headers and a body, read the
  status, time, headers and body (JSON indented), copy the request as `curl`
  or `fetch`. The launcher sends them through `curl`, outside the browser:
  no cookies, no session. The last 20 are kept with their secrets masked.
  New daemon method `browser.http.send`.
- **Ask your tabs:** the assistant's *All tabs of this window* asks a
  question over up to 12 tabs (never private windows, sleeping tabs, banks
  or webmail); the answer cites [1], [2] with buttons to each tab, and the
  tabs leave the PC only after a question naming the provider and the size.
  Without a provider, it finds the passages of those tabs that hold the
  question's words, on the PC.
- **Copy search results as Markdown:** OxideFox Search copies its first ten
  results as a Markdown list (links, tracking parameters removed) for a
  ticket or a note.
- **Exact phrases in OxideFox Search:** `"borrow checker"` keeps the
  results that have those words in that order (punctuation ignored).
- **Engine script settings file checked:** a file over 1 MB, not JSON or
  of the wrong shape is ignored (the defaults apply, the start goes on).
- **Documented from the sources:** Mozilla's quarantined domains (kept;
  uBlock Origin exempt, the HUD not), the certificate-interception check
  (`mitmdetection.services.mozilla.com`) and how often uBlock updates each
  list.
- **A hundred popular sites** in the weekly site check (was 62): WhatsApp,
  ChatGPT, Steam, Reuters, DeepL, Google Maps, 20 Minutes, Cdiscount, Fnac,
  France Travail, Boursorama and more, with and without uBlock Origin.
  First run: 90 of 100 fine with uBlock, the same 6 broken without it, none
  broken by uBlock alone; 14 cookie banners on screen without uBlock, 0
  with it.
- **Reproducible build checked on Windows too:** CI builds the Windows
  launcher twice in two folders and compares the bytes; the MSVC linker
  gets `/Brepro` (no build time in the executables), in releases as well.
- **Memory bench against Edge and stock Firefox:** CI now also measures
  Microsoft Edge and Mozilla's own Firefox (fresh profile, its defaults) on
  the same sites, and the job summary puts each next to OxideFox.
- **The privacy page and the known issues in French** (`docs/PRIVACY.fr.md`,
  `docs/KNOWN_ISSUES.fr.md`), kept in step with the English ones by a test;
  the memory figures of the known issues are those CI measures now (2.4 GB
  for 20 heavy tabs; Chrome uses less).
- **A light network inspector in Connections:** the 10 heaviest requests
  of the tab and the last 20 that failed (HTTP 400 and up, network errors,
  or blocked), with type, status and size; host and path only, never the
  query, and still only while the panel is open. DevTools (F12) stays the
  full inspector.
- **View as Phone or Tablet** (command bar): the page opens in a window
  with the viewport of an iPhone, a Pixel, a Galaxy or an iPad, whose
  requests (only that window's) carry the device's identification; the
  window size is measured and fitted. Density, touch and the identification
  read by scripts stay the PC's. Proven in the real browser on Linux and
  Windows by CI.
- **Illustrated agent log** (opt-in, Settings › AI agent log › *Pictures in
  the log*): a small picture of the tab after each agent request, 30 at
  most, on this PC only; never a private window, never exported, only the
  site noted. *Clear* removes them with the log.
- **Memory per tab:** hovering a tab adds a line to its preview with the
  memory of the tab's processes and how many other tabs share them (a
  sleeping tab "uses no memory"); read only while the preview opens.
  A page of the browser itself (Settings, a blank tab) says it lives in the
  main process. Firefox's *Unload Tab* (tab context menu) frees one tab.
  The engine script notes why a preview showed no line
  (`oxidefox.tab_memory.last`). Proven in CI's real browser on Linux and
  Windows, on a web page.
- **Tab previews on hover** (vertical tabs too) are written into the profile
  instead of relying on Mozilla's default: title, address and a thumbnail
  (no thumbnail in Ultra-light). Checked in the real browser by CI.
- **Engine updates as pull requests:** when Mozilla ships a newer Firefox,
  the daily engine watch opens a pull request raising the engine floor
  (`packaging/engine-floor.txt`, the oldest Gecko a release may ship; the
  packager refuses an older download) with its CHANGELOG line, and starts
  CI on it so the real-browser tests run on the new engine first.
- **Read later, offline:** a page added to the reading list keeps its main
  text; *Offline* in the Library opens it in a reader page without the
  network (text, headings, lists, code, tables; links kept, images named;
  built as DOM nodes, never parsed as HTML; 60 copies, 4 M characters).
- **Annotate a Screenshot** (command bar): the visible part of the page in
  an annotator (arrow, frame, pen, text, opaque masks; undo and redo), saved
  as a PNG or copied. The capture is handed to the page once, never to a
  web page; masks are filled boxes, not a reversible blur.
- **Back to the previous version after a broken update:** the replaced
  version is kept until the new one starts once without crashing; if the new
  one crashes at every start, safe mode included, the launcher puts the
  previous one back, skips the release for automatic updates and starts it.
- **My OxideFox data** (Settings): the interface's own data (pins, notes,
  snippets, macros, bangs, watched pages, prompt vault, HUD settings…) in one
  readable JSON file, and its import on another PC after a summary; contact
  details and the API sandbox history only when ticked. The rest of the
  browser stays with `oxidefox backup export --full`.
- **Open Local Clone in VS Code** (command bar, on a GitHub, GitLab or
  Codeberg page): the launcher finds your clone by its Git remote in the usual
  code folders (read-only, at most 4,000 folders) and VS Code opens it at the
  file and line of the page (`browser.dev.clone`).
- **Issue triage:** a new issue gets a type and area labels from its title
  and text (English and French), and a bug report without a version one
  comment asking for `oxidefox doctor` (`.github/workflows/triage.yml`).
- **Coverage floors in CI:** the coverage job now fails under JS 90 % lines,
  81 % branches, 82 % functions, or Rust 80 % (regions, functions, lines),
  or when a report is missing (`scripts/coverage-gate.mjs`).
- **Start page sections in your order:** *Customize* › *Section order*
  moves the sites, recent tabs (with downloads), notes and tools up or down;
  kept with the layout export.
- **Summarize This Page** (command bar): with Ollama or another AI on this
  computer only, the summary in the page; a remote provider is refused
  (the sidebar asks for consent).
- **Compare JSON** (command bar, page *Compare JSON*): the differences
  between two documents as paths, lists matched by `id`, line and column
  of a syntax error, a copyable report; nothing is sent.
- **Audio tour in French** (`docs/VISITE-AUDIO.fr.md`, `docs/audio/`): five
  chapters, 4 min 30, with the exact transcript.
- **Try OxideFox search** (`browser-ui/workbench/try.html`, linked from the
  workbench): the browser's own instant answers, bangs, operators, result
  fusion (on a fixed sample) and lookalike guard, running in any browser
  with no network, in English and French.
- **Snippets for This Site** (command bar, page *Snippets*): your CSS or
  JavaScript per site (host, subdomains, or every site), run from the panel
  or on every visit; kept locally, never fetched.
- **Snap Tabs Side by Side** (command bar): two to four selected tabs (or
  the current one and the next) in windows laid out like Windows 11's Snap
  over the current window; run again to put them back.
- **Fill This Form Step by Step** (command bar): each field of the form is
  shown and outlined in turn with a proposed value (your details, kept on
  this computer, matched by `autocomplete`, name or English or French
  label); nothing is written before *Fill*, passwords, one-time codes,
  cards and files are never visited, and the form is never sent for you.
- **Macros** (command bar › *Macros*): record clicks, typed values,
  choices and Enter on a site, also across its page loads; play them again
  (each element awaited up to 5 s, a stop at the first step that fails, with
  its name); copy one as a Playwright test. Password, one-time-code and card
  fields are never recorded: replay asks for them, the test reads them from
  `OXIDEFOX_SECRET_1`…
- **The command bar in French:** OxideFox's own 31 commands now have
  French titles too, checked by a test.
- **MCP with a protected daemon:** the MCP server sends `OXIDEFOX_TOKEN`
  (the `daemon_token`) as a bearer token and says so when the daemon
  refuses it.
- **MCP: real tabs, within your per-site rules:** the MCP server
  (`examples/mcp`) gains `oxidefox_browse` (read and act on a tab through
  `browser.agent.act`, with your approval), `oxidefox_site_permission` (what
  the agent may do on a site under `agent_permissions`) and
  `oxidefox_agent_status`. Each MCP client appears under its own name
  (`mcp-claude-desktop`) and cannot send its own rules or another name.
- **Connections panel:** the sidebar lists, live, the hosts the current tab
  talks to (other sites and Firefox's tracker classes marked) and the
  requests made outside tabs; it records only while open.
- **Downloads:** a download cut by the network resumes by itself (three
  tries); *Verify the Last Download* checks the file's SHA-256 against the
  one published on its page.
- **AUR and Flatpak:** `packaging/aur/PKGBUILD` and a Flatpak manifest
  package the Linux release; CI builds and starts both. `oxidefox update`
  and the in-browser updater now leave a copy installed by Scoop, winget,
  Chocolatey, the AUR or Flatpak to its package manager.
- **Scoop, winget and Chocolatey install again:** their SHA-256 for the
  0.11 Windows archive was wrong (every install was refused); it is now the
  one GitHub publishes for the asset, and CI compares the two.
- **Start-up budgeted:** CI measures the start to the quarter second and
  fails a commit whose slowest launch takes over 10 s (2 s today).
- **Mutation testing:** `scripts/mutate.mjs` (no dependency) flips each
  operator of a module in turn and reruns its tests; CI requires every
  mutant of the lookalike guard, the bank containers and the page notes to
  be caught. It found two untested branches and a dead one, now fixed.
- **Compared with other browsers:** `docs/COMPARISON.md`, including where
  Chrome uses less memory in our measurements.
- **Supply chain:** releases carry a CycloneDX SBOM and Sigstore build
  provenance (`gh attestation verify`), and `oxidefox update` refuses an
  archive GitHub holds no provenance for; CI checks that two builds of the
  launcher are byte-for-byte identical, audits crates against RustSec and
  fuzzes the daemon's inputs (200 000 cases per target). The fuzzer found
  that a huge number (`1e999`) was printed as `inf`, which is not JSON: it
  is now `null`. A request with two `Host` or `Origin` headers is refused.
- **The sidebar speaks French:** on a French Firefox the Library, the
  Vault, the slots, the tab rail and the daemon pill are now in French too
  (they were the last English panels); page, bookmark and tab names are
  left as they are. English counts say "1 tab" and "1 bookmark".
- **No memory pass while a tab plays sound:** the background trim waits
  until music or a call stops (`oxidefox.memory.skipped_playing` counts the
  waits), so a hidden window playing audio is never interrupted.
- **Downloads and sensors:** a page that starts a second download without
  a click is stopped (Firefox's spam protection, off in release Firefox;
  the Downloads panel offers Allow), and Strict and Paranoid give pages no
  motion or orientation sensor readings. PRIVACY.md now says what pages
  can read (clipboard, notifications, sensors, battery), what a private
  window does not hide, and what Firefox Sync encrypts.
- **Firefox's AI features blocked by default** (`AIControls` policy, new in
  Firefox 149): the sidebar chatbot, link-preview summaries, smart tab
  groups, PDF alt text, the smart window and custom widgets, which download
  models and hold memory. Local page translation stays available; nothing
  is locked. Checked in the real browser in CI, and the policy audit now
  understands policies that read their settings from a feature table.
- **Self-critique of 500 points** (`docs/AUTOCRITIQUE.md`): 25 domains of
  20, each ticked point with its proof (a test, a CI job, a Gecko source
  file); the open ones are the roadmap. The real-browser CI run now also
  checks that the Firefox View button is gone, and the Gecko audit puts
  its one-line result on the CI run's page.
- **Small gaps closed:** every one of the 36 start-page bangs is in the
  usage guide (a test keeps it so), a tip of the day presents `!all`, and
  the daemon's HTTP limits (64 header lines of 8 KiB, `431` beyond) are
  documented and tested.
- **Faster starts:** the launcher no longer deletes Firefox's add-on
  registry (`extensions.json`) at every start, which made Gecko rebuild it
  each time; it is dropped only when the HUD moved or its manifest changed
  (Gecko does not notice an add-on edited in place by itself).
- **`oxidefox search … !all`** opens the OxideFox Search page (several
  sources, one merged list), like `!all` in the address bar; `--tabs` keeps
  the old one-tab-per-engine behaviour.
- **Regional French** (fr-CA, fr-BE, fr-CH) gets French numbers and
  plurals on the search page, tested; the search page says "Wikipédia" in
  French. A *Regression or broken site* issue
  form asks for `oxidefox version --json`, the levels, and whether a
  private window or pausing uBlock Origin changes anything.
- **Daemon WebSocket:** a control frame (ping, pong, close) larger than
  125 bytes or fragmented is refused before its payload is read (RFC 6455
  §5.5); tests cover oversized frames and messages.
- **Windows build fixed** after `deny(unsafe_code)`: each Win32 call is
  allowed one function at a time, and the CI summary step no longer fails
  when a search finds nothing.
- **Policies checked too, and a dead one found:** `gecko-prefs.py` now also
  checks every enterprise policy (and each of its settings) against
  Gecko's `Policies.sys.mjs`. `DisablePocket` and `FirefoxHome.Snippets` no
  longer exist (Pocket is gone from Firefox) and are removed. Google Lens
  in the context menu (*visual search*) is off and locked by policy, the
  daily upload of the add-on list to addons.mozilla.org is off, Firefox's
  own profile manager is hidden (`oxidefox users` does profiles), and the
  paranoid level turns WebGPU off.
- **OxideFox Search:** `-word` leaves out the results that mention a word
  and `site:docs.rs` keeps one site (DuckDuckGo gets them as typed, the
  other sources the plain words, the merged list is filtered); `!gh tokio`
  typed there opens that site; ↓ ↑ (or j k) walk the results, Escape goes
  back to the box, 1 to 6 pick a filter, which stays in the address
  (`&f=code`) to share; the filter chips are a real tab list (arrow keys,
  one tab stop); a source that did not answer is asked again with a click;
  "1 result" is singular; a start-up error shows instead of a blank page.
- **Readable light theme:** the faint text colour of the light theme was
  3.1:1 on the background; it is 4.8:1 now, and a test checks every text
  colour on both surfaces in both themes. The sidebar's "offline" badge
  follows the theme.
- **Command line:** `oxidefox <command> --help` (or `-h`) prints that
  command's usage (it used to fail with "--help needs a value"); a
  mistyped settings key gets a suggestion (`memry` → did you mean
  `memory`?); `https_exceptions` accepts `HTTP://Router.Home/` in capitals.
  The profile files are written only when they change (every launch used
  to rewrite them).
- **Safety nets:** the protocol and daemon crates forbid unsafe code, the
  CLI allows it only for the Windows DPAPI calls; every extension page is
  checked for inline scripts and handlers (the CSP would block them), a
  language, a title and alt text; Windows' "Animation effects" off now
  stops every animation on every page; links to a `#section` of the
  documentation are checked; the CI shows a summary table of the test
  counts; Settings > About shows uBlock Origin's version.
- **Why Gecko:** the README and the French guide explain why the engine is
  Gecko rather than Chromium (full uBlock Origin) or Servo (not ready for
  daily browsing).
- **CI hardening:** every GitHub Action is pinned to a commit (Dependabot
  proposes updates), tokens are read-only by default (only the job that
  publishes a release can write), checkouts keep no credentials, and a new
  lint job runs ESLint's recommended rules, pyflakes and ShellCheck
  (installed outside the repository; the code still has no dependency).
  The engine scripts are syntax-checked with Node in the Rust tests, and
  every `oxidefox.*` pref they use is documented in docs/USAGE.md.

- **Every engine pref checked against Gecko's source:** Gecko ignores a pref
  it does not know, without an error. The new `scripts/gecko-prefs.py`
  looks up each of the ~290 prefs OxideFox sets in the source of Mozilla's
  release branch (the engine the packager bundles), and a new CI job fails
  on an unknown one. It found 26 that had quietly stopped working. The ones
  that mattered are fixed: the **separate search bar** (`search_bar`) now
  really appears (the engine script places it with Firefox's toolbar API,
  at once when the setting changes, and only removes a box it placed
  itself); **Ultra-light** really reduces motion (`ui.prefersReducedMotion`);
  the browser console shows page messages again
  (`devtools.browsertoolbox.scope`); closing the last tab keeps the window
  (`browser.tabs.closeWindowWithLastTab`, was misspelt); Firefox View's
  button leaves the tab strip once. The rest were switches for features
  Mozilla had already removed (Pocket, coverage pings, the what's-new panel,
  ad attribution…) and are gone.
- **No remote changes from Mozilla:** Firefox's "rollouts" (features and
  settings Mozilla turns on remotely) are separate from studies and stayed
  on with studies off; the `DisableRemoteImprovements` policy and
  `nimbus.rollouts.enabled` now stop them.
- **Local network:** at Strict, scripts known as trackers can no longer
  reach your router, printer or dev servers (`network.lna.block_trackers`);
  at Paranoid, HTTP pages cannot reach the local network at all and XSLT is
  off.
- **Background memory pass:** with `saver` or `extreme`, Gecko's *Minimize
  memory usage* also runs once OxideFox has been in the background for a
  minute (every window minimised or another program in front;
  `oxidefox.memory.background_secs`), still at most every 10 minutes and
  with every tab loaded. Gecko's idle timer only counts time without any
  keyboard or mouse, so working in another program never triggered a pass.

## 0.11.0-preview.1

- **OxideFox Search** (`pages/search.html`): `!all <words>` on the start
  page or in the address bar asks DuckDuckGo, Wikipedia, MDN, Stack
  Overflow, GitHub, Hacker News and npm at once, straight from the browser
  (no cookies, no referrer), and merges the answers by reciprocal-rank
  fusion into one list without duplicates (tracking parameters, `www.`,
  fragments ignored); a page several sources agree on ranks first. Your
  matching tabs, bookmarks and history are shown above. Filters (Web, Docs,
  Code, Discussions, Yours), per-source timing, and links to nine other
  engines. 13 new bangs: `!b`, `!br`, `!sp`, `!q`, `!eco`, `!moj`, `!img`,
  `!news`, `!maps`, `!wikt`, `!tr`, `!r`, `!imdb`.
- **Native Windows 11 look**: the browser frame and every OxideFox page now
  use Fluent's Mica palette (`#202020` / `#f3f3f3`), Segoe UI Variable,
  4 px control and 8 px surface corners. The current tab is a quiet layer
  merging into the toolbar instead of a rust block; the address bar is a
  Windows text box with an accent underline; toggles are Windows toggles;
  the glows, gradients, uppercase labels and bordered cards are gone. With
  `mica: true` the tab strip is left transparent so real Mica shows.
- **Lighter engine**: Gecko starts with the crash reporter off
  (`MOZ_CRASHREPORTER_DISABLE=1`: no crash-helper process); the release
  leaves out the crash window, the private-browsing stub, the update
  manifests and the search-hijack telemetry add-on as well; `saver` turns
  off the about:home cache and the hidden new-tab feeds.
- **Hardening**: the `ms-msdt:`, `search-ms:`, `search:` and `ms-officecmd:`
  protocols do nothing from a page (Follina-style attacks), Mozilla's list
  of pre-approved sites is empty, insecure TLS renegotiation shows a broken
  padlock. Revocation is enforced with CRLite; the defaults that would
  break sites (mandatory OCSP, no WebAssembly) are left alone, see
  SECURITY.md.
- **HUD panels** (agent prompts, command bar, toasts) follow the same
  Windows 11 palette, with a selection bar instead of an orange block; the
  vertical tab rail sits on the base colour with a hairline.
- **Ultra-light**: the `extreme` memory level is labelled *Ultra-léger* /
  *Ultra-light* in Settings (same value in `config.toml`).
- **Search ranking**: a page one source lists several times counts once,
  so only agreement between different sources lifts a result.

## 0.10.0-preview.1

- **New logo and README:** a geometric fox head (rust and amber facets, green eyes) on an obsidian tile, picked from generated concepts and redrawn as vectors by `scripts/brand.py`, which writes every icon (SVG, 16–1024 px PNG, `.ico`, `.icns`, the HUD icon, the wallpaper) and the README banner; `verify.sh` fails if a logo file drifts from it. The README is rewritten as a short tour with screenshots and CI measurements; every setting and command moved to the new [docs/USAGE.md](docs/USAGE.md). CI's real-browser screenshots are now published at 1280 px.
- **Clipboard guard:** a password or user name copied from the password manager (about:logins) leaves the clipboard 30 seconds later, if the clipboard still holds it; what you copied since is never touched (only a SHA-256 is kept meanwhile). Firefox itself never clears it. A small window actor installed by the launcher's engine script does it; `oxidefox.clipboard.clear_secs` in about:config changes the delay (`0`: off). Checked in the real browser on Windows and Linux in CI.
- **Move to another PC:** `oxidefox backup export <name|latest> [file]` packs a backup and the settings (without ports and shortcuts) into one compressed `.tar.gz`; `backup export --full` packs the whole profile instead (extensions and their data, site storage, certificates; caches and lock files left out). `backup import <file>` checks every path, refuses links and damaged checksums, and either adds the backup (nothing changes until `backup restore`) or puts the full profile in place, the previous one kept aside as `profile.before-import-<date>`. The settings that came along are applied only with `config import`.
- **French everywhere:** on a French browser the HUD's toasts, panel titles and buttons, the command bar, the right-click menu entries, the toolbar tooltip and the keyboard-shortcut names (about:addons) are in French, and the help quotes the French menu labels. The bundled language packs now really install (they were missing when the engine is newer than Mozilla's published release: the release candidates are used then) and carry OxideFox's name: CI checks that French and DevTools in French are available and that no error page still says "Firefox".
- **Error pages checked:** CI loads a site with an expired certificate and an unknown host in the bundled engine; both stop on Gecko's explanatory pages (about:certerror, about:neterror), named OxideFox.
- **Clippy clean:** the last 44 findings are fixed and CI now fails on any clippy warning.
- **Windows shortcuts:** the natively written `.lnk` files now carry a target item list, so Windows (and `WScript.Shell`) reports their target; CI's desktop-integration checks pass 18 of 18.
- **doctor:** points out a second OxideFox data folder (a portable copy next to an earlier install, or the reverse) that holds bookmarks, passwords or cookies; nothing is touched.
- **Start page:** pinned sites in folders, the whole layout exported and imported (another profile or PC), an *Import bookmarks* button, and every tile action reachable by keyboard.
- **Default browser:** PDF documents get their own OxideFox file type and icon.
- **Logo:** every size from 16 to 1024 px, a macOS `.icns`, and a double-clickable `OxideFox.app` in the macOS package (unsigned: right-click > Open the first time).
- **Firefox's own pages, menus and panels** follow the chosen theme and accent; extra profiles show a badge with their name; the compact density tightens OxideFox's chrome too; `oxidefox backup bookmarks <name>` brings back only the bookmarks.
- **CI measurements:** a second launch on the same profile (uBlock's lists already compiled) starts faster and lighter: HUD after 2 s instead of 3 s, 486 MB at idle instead of 1,012 MB, 943 MB with 6 sites instead of 1,277 MB (Linux PSS). Chrome on the same sites: 1,146 MB for 6, 1,662 MB for 20 (OxideFox saver + uBlock: about 2,400 MB for 20, so Chrome is lighter there). Brave's figures missed its renderers and are now measured over its whole process tree. The ad probe: 5 of 5 ad servers blocked or neutralized.
- Also since 0.9.0-preview.1: rollback to the previous release, help for every HUD tool, an OpenRPC description of the API, the vault editor and move-a-tab-to-another-profile, a bundled signed uBlock Origin, the HUD in light theme, *Copy as Tailwind*, a draggable onion-skin slider, lazily loaded m11/m13, WebP start-page photos, WebSocket notifications (`events.subscribe`), an optional daemon token (`daemon_token`), `keep_error_log`, `bookmarks_file`, `max_downloads`, administrator policies (ADMX/ADML and `/etc/oxidefox/policies.json`), a trimmed engine, codespell on the docs, a start-up notice, a taskbar-pin tip, start-page search suggestions, the language-pack check, and Windows desktop-integration and coverage jobs in CI.

## 0.9.0-preview.1

- **Local formats:** the agent log shows your local time (it showed UTC), and the low-disk notice on the start page says `600 Mo` / `2,5 Go` in French.
- **Silent find:** find-in-page no longer beeps when nothing matches (`accessibility.typeaheadfind.enablesound` off; Firefox beeps by default on Windows). OxideFox makes no sound of its own.
- **Proxies:** on Windows, update checks, update downloads and the AI assistant now go through the proxy set in Windows Settings > Network > Proxy (curl does not read it by itself; `HTTPS_PROXY` still wins, local addresses never use it). The browser itself already follows the system proxy (Firefox's default, left untouched).
- **Network check:** Settings > System > *Network check*, `oxidefox doctor` and `browser.network.check` try Quad9, addons.mozilla.org and api.github.com (name resolution, then a TCP connection to port 443, nothing sent, 3 s each, in parallel) and say whether the PC is offline, HTTPS is blocked, or only Quad9 is — common behind company networks and some VPNs — with the fix (another encrypted DNS, or the network's own).
- **Visible keyboard focus everywhere:** every OxideFox page (start page, settings, help, sidebar, DevTools panel, welcome, what's new) now shows a 2 px accent ring on the focused control (Windows' highlight colour in high-contrast mode); a test refuses a page that hides the ring without a replacement.
- **Audit log:** every sensitive launcher call (settings changes, AI key and consent, agents unblocked, agent log cleared, backups, updates, profiles, default browser, Tor hand-off) is appended to `audit.log` with the time and whether it worked, never its parameters; it rotates at 256 KB. `oxidefox logs --audit` prints it.
- **Keyboard shortcuts in Settings:** Settings > System lists OxideFox's current shortcuts and *Change* opens Firefox's page where each one can be reassigned (with the manual path when that page cannot be opened). The `dev` preset now also sets a teal accent, so the dev profile is never mistaken for the everyday one.
- **Engine integrity:** releases list every executable and library of the engine with its size and SHA-256 (`gecko/oxidefox-engine.sha256`). Each start compares sizes (a few stat calls) and writes a warning in `launch.log` when a file is missing or changed, naming the likely causes (interrupted extraction, disk error, antivirus quarantine) and the fix (`oxidefox repair`); `oxidefox doctor` also compares every SHA-256. This detects damage, not an attacker who can rewrite the list too.
- **Stay signed in while erasing cookies:** new setting `keep_cookies` (Settings > Privacy, *Stay signed in to*): with `clear_on_exit` set to `cookies` or `all`, the listed sites (for example `google.com, accounts.google.com, youtube.com`) keep their cookies through Firefox's `Cookies.Allow` policy, so your Google account stays signed in while every other site is forgotten at closing.
- **Agents on real tabs:** `browser.agent.act` lets an AI agent (Claude Code, Codex, a script: `oxidefox call browser.agent.act '{"agent":"claude","open":"https://…"}'` or `POST /rpc`) open a page in its own background tab, read its accessibility tree and click, type, focus, scroll or read nodes. The user stays in charge: the first action on a page shows the m10 opt-in in that page, destructive, paying, secret and suspected-injection actions show the m10 confirmation, per-site `agent_permissions` apply, and only the HUD (with a per-launch secret from the engine's policies) can answer — an agent cannot confirm for the user. Three refusals in a row block the agent until the sidebar's *Agents* list allows it again (with a notification). A `fingerprint` stops actions on a page that changed. Every request is in the agent log (site only). Bundled engine only.
- **Battery (saver, extreme):** a background tab's timers are throttled after 10 s instead of 30 s (tabs playing sound or in a call are exempt), and a hidden tab's video stops being decoded after 5 s while its sound keeps playing. Nothing is unloaded.
- **CI measurements:** the real-browser job now also reports the CPU the whole browser uses at idle (10 s, start page only), how long a new tab takes to show the start page, and the memory of 20 mixed tabs after the launcher's automatic trim.
- **Memory trimmer:** with `memory: saver` (default) or `extreme`, the launcher writes a small Gecko AutoConfig script next to the bundled engine that runs *Minimize memory usage* 2 minutes after the start and after 5 idle minutes (at most every 10 minutes). No tab is unloaded. CI measured what one pass gives back with 20 mixed tabs loaded: 2,439 → 1,964 MB (Linux PSS); with 6 tabs, uBlock's Maximum lists cost about the same as its standard lists once trimmed (961 vs 1,025 MB). `memory: standard` removes the script. In the real browser in CI, the automatic pass ran once and took the 20 tabs from 2,414 to 2,034 MB.
- **AI assistant:** the sidebar's *AI assistant* talks to any OpenAI-compatible provider (OpenRouter, OpenAI, Mistral, Groq, Gemini, DeepSeek presets, or a local Ollama): summarize the page, explain the selection, or ask anything. The API key is encrypted with Windows DPAPI in `ai-key.bin`, never returned by any method, and handed to the system `curl` by the launcher on its standard input; it is used only after you allow it for 60 minutes. Pages are sent as data (the model is told not to follow them), with key-like words masked, and a page with prompt-injection phrasing asks first. Every request goes to the agent log (provider and size, never the text). An m01 capture's *→ Assistant* button puts its prompt in the question box, to review before sending (to a local model too). New config keys `ai_endpoint`, `ai_model`; new `oxidefox ai [status|key|forget|ask]`; new `browser.ai.*` methods, refused to content scripts.
- **m14 test keys:** API key, token and secret fields are filled with `EXAMPLE-NOT-A-REAL-KEY-0042`-style placeholders (Rust and JS, parity-checked) instead of lorem ipsum, so secret scanners and reviewers never mistake test data for a leak.
- **Memory benchmark:** CI also measures uBlock Origin with its standard lists next to the Maximum ones, and the memory after Gecko's *Minimize memory usage* with every tab still awake.
- **Leaner pages (saver):** decoded images are capped at 512 MB (Gecko allowed a quarter of the RAM, up to 2 GB) and the JavaScript heap grows 1.2x between collections instead of 1.5x to 3x; still no tab unloaded. CI's 20-tab benchmark measured 2.3 GB before this change, so the 1 GB target is still far.
- **Site:** the workbench overview has a download card (direct links to the newest release, the visitor's system first, scoop and winget lines, the French guide), the memory CI measured (20 mixed tabs: 2.3 GB, above the 1 GB target, said plainly), an honest comparison with other browsers, the newest release highlights, an honest *What OxideFox does not promise* list, and a parity count kept in step with the tests.
- **Page as Markdown:** Alt+K > *Copy Page as Markdown* copies the main content (headings, lists, links, code, quotes, tables) for an AI agent or a note; hidden text, scripts, forms, menus and footers are left out and tokens in links are masked; capped at 60,000 characters.
- **JS lint:** `scripts/lint-js.mjs` (no dependency, part of `verify.sh`) requires JSDoc on every export and forbids `eval`, HTML injection (`innerHTML =`) and `console.log` in the browser UI; the 17 exports that lacked documentation now have it.
- **Downloads ask first:** a file type seen for the first time (a program, a script) asks whether to open or save it (`browser.download.always_ask_before_handling_new_types`). Tests cover a `.onion` tab without history (it closes) and the French and English Tor Browser notice.
- **Checked in the real browser:** the CI tour now fails if a web page does not see `navigator.globalPrivacyControl` or if Gecko does not run with the Strict prefs (GPC, strict tracking protection, partitioned cookies, fingerprinting protection); `privacy.globalprivacycontrol.functionality.enabled` is set so pages see the signal.
- **The real Desktop:** desktop shortcuts, `oxidefox doctor` and the Tor Browser search use the Desktop folder Windows really uses (the known folder, which follows OneDrive or a move to another drive) and, on Linux, `XDG_DESKTOP_DIR` (`~/Bureau`); `OXIDEFOX_DESKTOP` overrides it. A test finds Tor Browser under a user folder with accents.
- **Backups keep uBlock Origin:** profile backups now include the storage of uBlock Origin (your settings, filters and list choices) and of the HUD (vault, captures); a folder over 100 MB (uBlock's rebuildable cache) is left out.
- **Blocker lists in the settings:** with the Maximum blocker, *Settings > Browsing* folds out the uBlock Origin lists it turns on, by group (core, tracking, security, cookie notices, social, annoyances) plus the one for your language.
- **Releases:** the release page now adds the version's full CHANGELOG section after the summary (`scripts/release-notes.mjs`), and the Release workflow only builds a tag whose commit passed CI (it waits for a CI run in progress).
- **Debugger prompt and a smaller memory cache:** when the launcher does not start Gecko's debugger server (the standalone build), Strict and Paranoid make every remote-debugging connection ask first. With the disk cache on, the memory cache is capped at 16 MB instead of Gecko's automatic size.
- **X-Ray password advice:** the m12 panel lists password fields with a missing, generic or wrong `autocomplete` and suggests `current-password`, `new-password` or `one-time-code`. Advisory only; the score is unchanged.
- **Command bar searches:** in the Alt+K bar, `?` (or a bare `@` / `!`) lists the 36 keyword engines and the bangs with a filter; `@gh tokio spawn` or `!w Guadeloupe` opens that search in a new tab next to the current one. The background parses the query again, so a page can only open a known engine.
- Federated search: `!all <words>` on the start page (or `oxidefox search … !all`) opens your engine plus the shortcuts of the new `federated_search` setting (default `w, gh, so, mdn, yt`) in background tabs, six at most; the CLI uses the same bang addresses as the start page (a test compares them).
- Protection at a glance: a Protection card heads the settings (level, blocker, encrypted DNS, HTTPS, Safe Browsing, custom prefs, agent rules — lowered rows marked and one click from their setting), the start page says when protections are lowered, and the sidebar shows the level next to the daemon pill. One rule (`protection-model.mjs`) feeds all three and the settings' warnings.
- Update notices say what changes before anything is downloaded: the start page's update pill shows the release's first bullet points (tooltip) and marks a security fix with 🔒; `oxidefox update --check` prints them and says when a release fixes a security flaw (security fix, MFSA or CVE in the notes).
- `oxidefox memory` names the number of page processes and the largest one; `--json` and `browser.memory` add `contentProcesses`, `largestContent` and, in the CLI, `details` per process (pid, kind, bytes), so a heavy tab is easy to spot.
- Agent permissions per site: the `agent_permissions` setting (*Settings > AI agents*) maps `example.org`, `*.example.org` or `*` to `deny`, `read`, `confirm_all` or `ask`; m10 applies the most specific, then strictest, rule (Rust and UI, parity-tested) and the launcher imposes the user's rules on every m10 call, so an agent cannot widen its access. Three denied confirmations in a row block an agent until access is granted again (`createDenialGuard`).
- Developer context: `oxidefox dev [<folder>] [--json]` lists local dev servers, running Docker containers with their published ports and the Git state of a folder; the launcher answers `browser.dev.docker` and `browser.dev.git` (read-only, 3-second limit, Docker or Git missing is a message, never an error). Docker's published ports join the m13 server radar, the sidebar's Workspaces panel lists containers and reads a project's Git state, and the command bar gains *Docker Containers* and *Open in Tor Browser* (HUD commands; m11 keeps its 24).
- Credentials in addresses are masked: m01 captures and m08 network records replace the value of `token`, `api_key`, `X-Amz-Signature`, `code` and similar query parameters with `[REDACTED]` (Rust and UI, parity-tested).
- Protection at every level: UNC paths blocked, downloads kept in a temporary folder until finished, single words never looked up as host names, HTTPS-First, CRLite revocation, post-quantum key exchange (ML-KEM) and ECH over HTTP/3, bounce and email tracking protection, partitioned cookies (CHIPS), Global Privacy Control in private windows, SOCKS proxies resolve names themselves, geolocation through Windows instead of Google, the remaining telemetry, promotions and Firefox View off. Encrypted DNS skips development names (`.test`, `.localhost`, `.internal`, `.lan`, `.home.arpa`, `.local`).
- Strict also turns PDF scripts off, blocks passive mixed content and stops storing cards; Paranoid (applied last) sends no cross-site referrer, turns WebRTC and the JavaScript JIT off, stops connectivity checks and denies notifications and location.
- Memory: tabs restored lazily (pinned ones too), shorter session history, capped media cache and history; Extreme also drops Gecko's accessibility engine and interface animations. Still no tab is ever unloaded unless you ask for it.
- uBlock Origin gets its privacy settings with the standard lists too (local IP hidden from WebRTC, network held until the lists are loaded, no cloud storage); 15 more regional lists. New policies: no Firefox account, no terms-of-use prompt, no Firefox Labs, add-ons only from addons.mozilla.org; add-ons dropped into the user's or the system's extension folders by another program are ignored.
- Search: 36 `@` keyword engines (17 more, also understood by the start-page box) and the bangs `!caniuse`, `!osv`, `!learn`, `!winget`.
- Agents (m10): injection phrases in Spanish, German and Italian too, invisible characters stripped before matching; key-like text (`sk-`, `ghp_`, `AKIA`, JWT…) and `protected` fields are replaced by `[redacted]` before an agent sees the page, typing one needs confirmation, and so does signing out; opt-in and confirmation prompts in French and English.
- Local agent action log: `browser.agent.log`, `browser.agent.log.get`, `browser.agent.log.clear` write and read `agent-log.jsonl` in the data folder (typed text never stored, only its length; rotates at 512 KiB). The settings page lists and clears it (*AI agent log*).
- Lowering protection is never silent: `oxidefox config set` warns, the settings history marks it, `oxidefox config diff` lists every change from the defaults with the weaker ones flagged, `oxidefox doctor` has a *protection* line, `browser.config.get` returns `weakened`, and the settings page marks those rows and asks before saving a weaker value.
- Presets: `oxidefox config preset daily|dev|paranoid` (the previous settings are kept in `config.before-preset.json`) and `oxidefox users new <name> --preset <name>`, e.g. a `dev` profile beside the daily one.
- Settings: a Tor Browser row (opens it, or its download page), the agent log, and search aliases (`pub`, `uBlock`, `VPN`, `pisteurs`, `RAM`… find the right row). `browser.tor.open` starts Tor Browser at most once a second. `oxidefox doctor` also reports Tor Browser.
- Help: new *Search everywhere*, *Memory* and *AI* sections, every `@` engine and bang listed, the broken-site steps, why no blocker is undetectable, and the limits (memory, prompt injection, Tor) said plainly. Settings help for encrypted DNS behind a VPN, tab sleep (off by default) and Extreme memory.
- `oxidefox agent-log [--limit N] [--json] [--clear]` shows or empties the agent log; a half-written last line (power cut) no longer swallows the next entry. The in-page Agent Tab Pilot records each opt-in, refusal and page read, warns on a page that may hide instructions for agents, and its confirmation prompt names each target and suspect node by role and visible name.
- New commands: `oxidefox search <words…> [@alias]` opens a search in OxideFox from a terminal (`oxidefox search tokio spawn @gh`); `oxidefox tor --install` installs the official Tor Browser with winget; `oxidefox tor --status --json`. `oxidefox doctor` also reports the Maximum blocker and whether a Docker engine is reachable.
- Settings: a *Presets* row (Everyday, Development, Paranoid) fills the form from the launcher's presets (`browser.presets.get`, one source shared with the CLI); nothing is saved before *Save*, and a weaker value still asks first.
- Welcome page: the blocker choice (Maximum first and recommended) and a tip to keep a separate Dev profile beside the everyday Google one.
- Package-manager manifests in `packaging/`: Scoop (with `checkver`/`autoupdate`), winget (portable zip, manifest 1.6) and Chocolatey, checked against each other by a test. Profiles stay in `%LOCALAPPDATA%\OxideFox` across package upgrades.
- `oxidefox memory --watch` measures every 2 seconds until Ctrl+C; `--json` adds `mb` (for a yasb widget).
- README: a *Vision* section saying what OxideFox does not promise, an honest comparison with Brave, LibreWolf and Mullvad Browser (replacing the old Chrome/Electron table), and why Tor is not built in. CONTRIBUTING: how to add a search shortcut, a uBlock list or a setting.
- Guide: installing with Scoop, winget or Chocolatey; adopting new defaults after an update; memory tips for 20 tabs without unloading; a Google profile and a dev profile step by step; what to do when Google asks for verification; komorebi rules, a yasb widget and mkcert certificates.
- Guide: an *AI agents* chapter, presets, the dev profile and the full `@` list. Docs: threat model and the remote-debugging and unsigned-HUD trade-offs in SECURITY, uBlock managed storage, presets and Tor in ARCHITECTURE, m10 supervision fields in the API reference.
- New [docs/PRIVACY.md](docs/PRIVACY.md): every connection the browser itself still makes, why, and how to turn it off.

## 0.8.0-preview.1

- Protection is **Strict** by default, now built to keep signed-in sites (Google, GitHub) working: strict tracking protection, cross-site referrers trimmed to the origin, punycode for look-alike domains, no TLS early data, strict certificate pinning, no DNS/TCP pre-connections, insecure downloads blocked on HTTPS pages, and Firefox's tracking-protection allow-list off (no silent exceptions: a broken site is fixed only when you turn its shield off). Global Privacy Control is always sent. The former strict level (fingerprinting resistance, memory-only cache, DoH without fallback) is now **Paranoid**.
- New `blocker` setting, **Maximum** by default: uBlock Origin also gets AdGuard Base, URL-tracking parameters, LAN-intrusion blocking, phishing domains, cookie notices, social widgets, annoyances and the regional list for your language (FRA-0 in French), re-applied at every start through managed storage; link prefetching, hyperlink auditing and CSP reports are off in uBlock too.
- DNS over HTTPS is on by default with Quad9 (blocks known malware domains), falling back to the system DNS when Quad9 is unreachable.
- Tabs are never unloaded by default (`tab_sleep` is `off`), and with `off` Firefox no longer unloads tabs when memory runs low either.
- Agent Tab Pilot (m10) supervises agents: every name in the page, hidden text included, is scanned for prompt-injection phrasing (`injection` in the result); typing into a secret field, clicking a delete/pay/send/publish/merge/install… control, and any click or typing on a suspected page wait for the user (`confirm_secret`, `confirm_important`, `confirm_injection`) until `confirm` lists them; `buildConfirmPrompt()` gives the HUD prompt model.
- Search reaches further: 19 address-bar keyword engines (`@gh`, `@grep`, `@sg`, `@mdn`, `@dd`, `@so`, `@crates`, `@docs`, `@npm`, `@pypi`, `@go`, `@docker`, `@hn`, `@arxiv`, `@wb`, `@ia`, `@marg`, `@mojeek`, `@onion`) and ten more start-page bangs (`!so`, `!code`, `!crates`, `!npm`, `!pypi`, `!hn`, `!wb`, `!ia`, `!marg`, `!onion`).
- Tor Browser hand-off: `oxidefox tor [<url>] [--status]`, the `browser.tor.get` / `browser.tor.open` daemon methods (error `-32011` when it is missing), *Open link in Tor Browser* on links, and `.onion` pages opened in OxideFox go to the official Tor Browser (installed separately; `OXIDEFOX_TOR_BROWSER` for unusual places). OxideFox never routes traffic through Tor itself.

## 0.7.0-preview.1

- The launcher starts the engine again when it crashes mid-session (access violation, SIGSEGV…; not a normal close or a task-manager kill), at most twice in ten minutes; Gecko then offers to restore the tabs. On Unix, crash signals now show up as exit code 128 + signal.
- Start page: a wrong system clock (before 2026, or 12 hours off GitHub's clock during the release check) gets a notice explaining the coming certificate errors and how to fix the time.
- Settings > Skills vault: *SKILL.md* saves one folder per entry with its `SKILL.md` (YAML front matter `name`/`description`) in `Downloads/oxidefox-skills`; rows with many buttons keep room for their label.
- New setting `auto_update` (*Update automatically*, off by default): 3 minutes after the start, a new release downloads in the background and installs at the next start, after the usual backup.
- Browser frame: a loading tab shows an accent bar along its bottom edge and an accent spinner.
- Colour-blind friendly states: HUD toasts and Settings banners carry ✓ / ! / ✕, and the start page shows "daemon offline" as a hollow ring instead of only a colour change.
- `oxidefox doctor` checks that the Start-menu and desktop shortcuts open this copy of OxideFox (not an older folder); `--fix` recreates them.
- Downloads: a finished program or script (`.exe`, `.msi`, `.bat`, `.ps1`, `.sh`, `.AppImage`…) gets a notification asking to open it only if its source is trusted.
- Settings > System: *Export bookmarks (HTML)* copies the profile's `bookmarks.html` to the Downloads folder (`browser.folder.open` with `which: "bookmarks"`).
- Help: clearing a time range (Ctrl+Shift+Del) and Work Offline.
- Settings history: every saved change (Settings, `oxidefox config`, reset) is noted in `config-history.txt` beside `config.json` (60 lines) and listed at the bottom of the Settings page (`browser.config.get` → `history`).
- Settings: picking a theme previews it on the page before saving (like the accent colour); *Discard changes* puts the saved theme back.
- Start page: when the HUD cannot reach the daemon, the status pill links to *What to do?* (help, troubleshooting: `oxidefox-cli doctor`, `oxidefox-cli logs`).
- HUD presentation mode: right-click > *OxideFox: presentation mode* hides every HUD overlay on all pages (open ones included) for screen sharing; the same menu shows it again.
- Start page: *Customize > Light by day, dark at night* switches the page theme at 7:00 and 19:00 (the browser frame keeps its theme).
- Start page: *Customize > Site size* (small, medium, large tiles) and *Sites as a list* (one column); the "Add a site" tile now matches the height of its neighbours.
- Start page: the search box suggests your last 20 searches, kept on this computer only; *Customize > Suggest my past searches* turns it off and erases them.
- The HUD can be turned off per site (page context menu): it then loads there only from a shortcut, a menu or the command bar, never on the Alt key or by itself; the same entry turns it back on.
- Linux: updating a release older than 0.6.1 turns its stale `oxidefox` CLI into a link to `oxidefox-cli`, so scripts calling `oxidefox` keep working with the new version.
- Update history: checks, downloads, installs and failures are recorded (`<data>/update/history.txt`, last 40) and the last 10 are shown under Settings > System > Updates (`browser.update.get` → `history`).
- m01 captures in the sidebar show when they were taken and can be deleted one by one or all at once.
- Many open tabs: at 60 tabs one notification points at tab sleep and the Shift+Esc task manager; it comes back only after dropping below 45.
- m07 frame radar: "Copy report" (JSON) and "Copy as Markdown" (timing table, animation loops, GPU contexts and shaders without their sources, warnings) in the panel.
- m14 form filler: French pages (`<html lang="fr">`, or `locale: "fr"`) get French labels understood ("Prénom", "Code postal", "Ville", "Date de naissance"…) and French data (names, `06 12 34 56 78` phones, five-digit postcodes, "12 rue Victor Hugo"); English output is unchanged.
- Updates check the free disk space before downloading (archive plus about three times its size) and say how much is missing, instead of failing half-way.
- A downloaded update that waits for another open OxideFox profile says so: `browser.update.get` → `waitingFor`, shown in Settings and on the start page's update pill.
- Settings: removing or duplicating a profile, restoring a backup and resetting all settings ask in a styled in-page dialog (in OxideFox's language, with a red button for destructive actions) instead of the browser's blocking `confirm()`/`prompt()` boxes.
- Backups survive power cuts: every file is flushed to disk before the backup becomes visible, and the `.partial` folders of interrupted backups are deleted (after an hour) instead of piling up.
- Slow start-up steps (backup, requested restore, profile preparation) write a warning to `launch.log` with how long they took, their usual time and the likely cause.
- Ghost profile locks (Linux): a `lock` whose pid now belongs to another program (after a reboot) is removed, so Gecko no longer says "already running, but is not responding".
- Disk space: `browser.disk` (`{freeBytes, low, critical}` for the profile's disk) and a start-page notice under 1 GB free (stronger under 200 MB); the free-space probe no longer opens a console window on Windows.
- `oxidefox repair`: downloads this very version again, checks it against `SHA256SUMS.txt` and reinstalls it over the release folder (files an antivirus removed, an interrupted extraction), profiles untouched; the start-failure dialog suggests it.
- Port radar (`scan-ports`): each open port is named after the framework that actually answers (Vite, Next.js, Astro, SvelteKit, Angular…, read from its headers and page), and falls back to the port's usual owner.
- Zen mode (Alt+Shift+Z) runs a Pomodoro: a notification after 25 minutes of focus and another when the 5-minute break is over; leaving Zen mode stops it. The help page describes Zen mode and what reader view keeps.
- DevTools > OxideFox (m08): every captured request also replays as a `curl` command and a `fetch` call; headers the browser sets are left out and redacted ones (tokens, cookies) are listed for you to add.
- Anti-slop X-Ray (m12): "Copy as Markdown" puts a ready-to-paste report (score, checks table, the first elements to fix, slop tells) on the clipboard for an issue or a pull request.
- Skills vault: Settings > System exports your own entries to a JSON file and imports one (an exported vault, an array of entries or a single entry; invalid entries are counted and skipped), into the HUD and the daemon.
- Help (F1): the task manager (Shift+Esc: memory per tab and extension), where to find the history by day, "Forget About This Site", the tab list after repeated crashes, and that uBlock Origin turns on the French list by itself in French.
- Start page: "Add a site" opens an inline form (address, optional name, error shown in place) instead of blocking dialog boxes; settings buttons all start with a verb ("Read the release notes", "Reset all").
- Robustness: guest-session folders left behind by a crash or a power cut are deleted at the next start (never one in use); a single `launch.log` stops at 1 MB; `oxidefox-cli /S` installs silently and `uninstall /S` removes silently, for deployment tools.
- Backups: a new `backup_dir` setting (Settings > Backups) sends them to another folder, e.g. an external drive; each profile gets its own `OxideFox backups - <name>` folder there. It is not exported with the other settings.
- Settings > System warns when the Gecko engine is more than four weeks old (it may miss security fixes), like `oxidefox-cli doctor`; `browser.info` gains `engineAgeDays`.
- Tab sleep: a background tab where you typed something not yet sent (a text field, a draft in a rich editor; auto-filled fields do not count) is never put to sleep.
- Polish: the pages use the system interface font (no web font is downloaded); every setting choice has an English label too; `oxidefox-cli help | more` no longer prints a "Broken pipe" panic when the pager closes early; the launcher's timeouts are named constants.
- Installation: `oxidefox-cli install [--desktop]` (or the new *Installer OxideFox.cmd* in the Windows zip) copies OxideFox to `%LOCALAPPDATA%\Programs\OxideFox` without admin rights, with a Start-menu shortcut and an *Installed apps* entry; `oxidefox-cli uninstall [--delete-data] [--yes]` (the entry's *Uninstall* button) removes shortcuts, default-browser registration, the entry and the program, and the profiles only on request.
- Settings: downloads folder, close a tab by double-click, separate search bar, interface text size (100–200 %), sites whose tabs never sleep, backup frequency and number kept, and an update channel (`stable` skips pre-releases); a new Backups section on the settings page.
- Backups: every backup carries a `SHA256SUMS.txt`; a damaged backup is refused before a restore; `oxidefox-cli backup verify [name]`; `backup list` shows the total size.
- `oxidefox-cli import-firefox [--list] [--from <dir>]`: bookmarks, history, passwords (with their key), cookies, form history, permissions and per-site zoom from a Firefox profile, after backing up the OxideFox profile.
- CLI: `cache [size | clear]`, `help <command>`, "did you mean" for mistyped commands, `completions <bash | powershell>`; `doctor` reports portable mode.
- Portable mode: an empty `portable.txt` next to `OxideFox.exe` keeps all data in a `data` folder beside it; `OXIDEFOX_HOME` moves it anywhere.
- Enterprise: an `admin-policies.json` next to `OxideFox.exe` is merged over the generated policies at every start (website filter, locked preferences, proxy, certificates…); see `docs/ENTERPRISE.md`.
- Daemon: `health.status` reports `api_version`, `errors_total`, `open_connections` and calls per method.
- Browser: F1 opens a built-in help page (French and English, searchable); native Gecko features turned on: tab groups, tab hover previews, split view, open-tab suggestions, PDF highlight and signature, read aloud, full-page screenshots, media keys, password generator, an "insecure" label on HTTP pages, a warning before quitting with downloads running, automatic HTML export of bookmarks; Firefox accounts are turned off explicitly.
- Docs and examples: `docs/API.md`, `docs/GUIDE.fr.md`, `docs/ENTERPRISE.md`, `docs/ROADMAP.md`, `THIRD-PARTY.md`; Python and Node clients and an MCP server for AI agents in `examples/` (also shipped in the release archives).
- Smaller binaries: the release profile uses LTO and size optimisation (launcher 2.5 MB → 1.9 MB); `launch.log` uses CRLF on Windows.
- Daemon hardening: WebSockets are pinged after 30 quiet seconds and closed (1001) after two unanswered pings, so dead peers are detected while an idle HUD stays connected; silent TCP connections close after 10 minutes; each connection is paced to 1000 requests per second, and fuzz/property tests cover the JSON, HTTP and WebSocket parsers.
- Settings page: fields are checked as you type (addresses, folders, hosts, numbers) with the problem shown under the field, a "Discard changes" button, advanced settings folded by default, a "Preview" badge on pre-releases, and a note that settings apply on restart. New `reduce_motion` setting turns off interface animations.
- CLI: `doctor --fix` rewrites a broken config, moves a taken daemon port and clears the crash counter; `doctor` also checks free disk space and warns when the engine is more than four weeks old; `--json` on `status`, `version`, `doctor`, `users list`, `backup list` and `cache size`; `users list` shows each profile's size.
- Settings: an "About OxideFox" row with the release, Gecko, HUD and API versions. New Alt+Shift+D shortcut duplicates the tab; the shortcuts page and help list Ctrl+M (mute), `%` (search open tabs) and Shift+Esc (task manager). The HUD only polls the daemon while an OxideFox window has the focus.
- A failed backup is remembered and shown on the settings page (and by `doctor`) until a backup succeeds; every daemon error code is checked against `docs/API.md` by a test.
- Command bar (Alt+K): the five most recently run commands come first, and search ignores accents ("ecran" finds "Écran"), in the UI module and the Rust slot alike.
- Help page: a "Recommended extensions" section (Bitwarden, Dark Reader, SponsorBlock, Multi-Account Containers) and the Shift safe mode; a test makes sure start-up never calls the network.
- Guest sessions: `OxideFox --guest`, `oxidefox users guest`, Settings > System or the start page's profile menu open a throw-away profile (temporary folder, own ports, grey accent, no saved passwords or session) that is deleted when its window closes.
- Start page: the profile pill opens a menu to start another OxideFox profile; Settings > About opens every release's notes inside the browser (`whats-new.html?all`).
- Right-click a selection: "Search with" DuckDuckGo, Wikipedia, YouTube, OpenStreetMap, GitHub, MDN or Google (opens next to the tab).
- Downloads: a "show in folder" button on the start page, and a system notification when a download finishes while OxideFox is in the background (new `notifications` permission).
- Safe mode on request: hold Shift while OxideFox starts (Windows) or set `OXIDEFOX_SAFE_MODE=1`.
- Docs: SECURITY.md explains every extension permission (a test keeps it complete); a test fails on any dead relative link in the Markdown files. The update check runs at most once a day.
- Start page: recent downloads (opened in one click), a tip of the day, and a quiet daemon indicator (just a green dot while all is well).
- Error pipe panel: filter by level and group by source file.
- Settings: accent and theme apply at once to the OxideFox pages (start page, settings, open tabs included) and are marked so; the other settings say they wait for a restart.
- Memory: `oxidefox memory [--json]` and a *Memory in use* row in Settings > System (`browser.memory`): the browser's total (PSS of the engine and its children on Linux, working set via `tasklist` on Windows) and the daemon's.
- Daemon: read timeouts are set on the socket handle that is actually read; on Windows a cloned handle does not share them, so WebSocket pings never fired there (caught by the Windows CI, whose Rust test failures are now raised as an annotation).
- CLI: `doctor` marks are coloured in a terminal (off with `NO_COLOR`, in pipes and with `TERM=dumb`; the Windows console's ANSI mode is switched on).
- Updates: the start-page pill shows the download size, then the progress in percent, with a *Cancel* button; an interrupted or cancelled download resumes where it stopped (`browser.update.cancel`, `progress` in `browser.update.get`).
- Profiles: *Duplicate* and *Remove* buttons in Settings > System (also `oxidefox users copy <from> <name>`); a removed profile's shortcuts go and its data moves to `removed-profiles/` instead of being erased (`--delete-data` erases it).
- Private windows get a purple accent; checkboxes on every internal page use the accent colour; the debugger port moves to the next free one when taken.

## 0.6.2-preview.1

- Windows: a clear message (in French on French systems) when OxideFox is run from inside the `.zip` instead of an extracted folder; the most common start errors are explained in French in the error dialog.
- CLI: `oxidefox-cli open <url>…` opens pages in the running window; `oxidefox-cli logs [--lines n] [--path]` prints the end of the launch log.
- Daemon: request and header lines are bounded (no unbounded buffering of a newline-free stream), a new connection must finish its handshake within 10 seconds, at most 256 connections are served at once, and a failed accept no longer stops it.
- Settings: "Dangerous site protection" (Safe Browsing with local lists, on), "Website notifications" (ask or block the requests) and "Show the full address"; every changed setting shows its default with a Reset button; Ctrl+, opens the settings.
- Tab context menu: close duplicate tabs.
- CLI: `oxidefox-cli version` and documented exit codes.
- Privacy: tracking parameters (`fbclid`, `gclid`, …) are stripped from links, with "Copy Clean Link" in the context menu.
- Memory saver: a fixed 256 MB disk cache and session saves every 30 seconds.
- Middle-click autoscroll on every system.
- Browser chrome: sleeping tabs are dimmed; visible keyboard focus rings; reduced motion and Windows high-contrast themes are honoured.
- The launch log starts with the OxideFox version, the system and the program path.
- README: a Windows troubleshooting table; live CI badge.
- `docs/AUTOCRITIQUE.md`: a 510-point self-review of the browser, with what is done and what is open.

## 0.6.1-preview.1

- **Fix:** double-clicking `OxideFox.exe` flashed a console window and closed. Windows file names ignore case, so the command-line tool `oxidefox.exe` overwrote `OxideFox.exe` during extraction. The tool is now `oxidefox-cli.exe`; packaging refuses names that differ only by case and checks that `OxideFox.exe` is a GUI program; CI and the release workflow launch `OxideFox.exe` exactly as a double-click does.
- Double-clicking `oxidefox-cli.exe` starts the browser instead of printing the help and closing.

## 0.6.0-preview.1

- Memory levels (standard, saver, extreme) and sleeping tabs, measured in CI on six real sites.
- The HUD content script loads on demand.
- A byte-based JSON parser (−37 % peak memory, 1.7× faster).
- The daemon shares a trap log and a skills vault between the HUD and agents.
- Updates are staged once for all profiles and installed only when every profile is closed.

## 0.5.0-preview.1

- Separate OxideFox profiles (`--user`, `oxidefox users`, Settings > System > Profiles), each with its own accent.
- Container tabs and on-device page translation.
- Autoplay, downloads and Picture-in-Picture settings; a sticky section bar in Settings.
- Reorderable pinned sites; a What's new page after a feature update.

## 0.4.0-preview.1

- Welcome page on first start (theme, accent, search engine, background, default browser, language, protection level).
- Self-update with SHA-256 verification; automatic profile backups.
- Default-browser registration, crash guard with safe mode, log rotation.
- Many settings: HTTPS-Only, clear on exit, custom search engines, density, bookmarks bar, text size, smooth scrolling, website dark mode, search suggestions.
- Start page: pinned sites, recently closed tabs, notepad, quick-search bangs, keyboard-shortcuts sheet, custom backgrounds.
- Start-failure dialog in French with an Open-the-log button.

## 0.3.0-preview.1

- The standalone browser: `oxidefox launch`, the `OxideFox` desktop entry point, a bundled unbranded Gecko engine and real-browser CI.

## 0.2.0-preview.1

- The 15 capability slots implemented for real, the WebSocket daemon, the hardened profile, the HUD extension and the first Windows release.
