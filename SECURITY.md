# Security Policy

## Reporting a vulnerability

OxideFox is a hardened browser control plane that runs with privileged access
to page content and a local IPC daemon. Security matters.

**Do not open a public issue for a security vulnerability.**

Instead, report it privately:

1. Open a private security advisory via the **Security** tab of the repository
   (if enabled), or
2. Email the maintainers with a description, reproduction steps, and impact.

We aim to acknowledge reports within **3 business days** and to ship a fix or
mitigation within **30 days**.

## Scope

In scope:

- The Rust daemon's IPC surface (`oxidefox-daemon`).
- The privileged browser HUD and its content-script / devtools privileges.
- The profile-generation and `policies.json` pipeline.
- The JSON / JSON-RPC protocol implementation in `oxidefox-protocol`.

Out of scope:

- Vulnerabilities in upstream Gecko / Firefox itself (report to Mozilla).
- Vulnerabilities in third-party sites you browse.

## Threat model

What OxideFox defends against, and what it does not:

| Threat | Defence | Limit |
|---|---|---|
| Trackers and ads | strict tracking protection, uBlock Origin at Maximum, GPC, partitioned storage | a site can still refuse to work without them; no blocker is undetectable |
| A website driving the local daemon | loopback-only bind, `Host` and `Origin` checks | another local program can reach loopback ports; `daemon_token` (on by default) makes it present a token |
| Another local program driving the daemon | `daemon_token` (on by default): every client but the HUD must present a per-launch token (`daemon-token.txt`, owner-only: mode 0600 on Unix, an owner-only ACL on Windows), compared in constant time; `ping` and `GET /health` stay open. The port stays fixed on purpose: a random one hides nothing from a program that scans the 65,535 loopback ports, and would break instance detection and the documented agent clients. Turned off, the browser's daemon answers only read methods to those programs (`-32001` for the rest; docs/API.md › Who may call what) | a program running as the same user can read the token file; with the token off, any local program can read the browser's settings and agent log |
| A script or agent weakening protections | a client holding the token still may not change protective settings (ad blocking, DoH, HTTPS-only, Safe Browsing, the token itself, the daemon port, raw prefs, the AI endpoint, agent permissions, update and folder settings), reset the settings, delete a profile or touch the AI key: only the HUD may (`-32017`). What *acts* (restart, open a profile, Tor or a folder, send a web request, use the assistant, update) waits until the user allows it in an OxideFox window (`-32018` when refused; three refusals in a row block outside programs until the user allows them again from the sidebar) | a program running as the same user can edit `config.json` or impersonate the HUD; this stops a prompt-injected agent, not malware |
| Another extension driving the daemon | inside OxideFox only the HUD's own `moz-extension://<uuid>` origin is let in (the UUID Gecko recorded in the profile) | on the very first start, before Gecko has recorded the UUID, any extension origin is accepted |
| Prompt injection against agents | m10 phrase scan, hidden-text count, mandatory confirmation, per-site `agent_permissions` imposed by the launcher; on real tabs (`browser.agent.act`) the prompts are shown by the HUD in the page and only the HUD, holding a per-launch secret from the engine's policies, can answer, so an agent cannot confirm for the user; an agent blocked after three denied prompts in a row | phrasing it does not know gets through; when in doubt, the user decides; an agent that also runs shell commands as the same user can read that secret |
| Secrets leaking to an agent | redaction of key-like text and password / `protected` fields; credential query parameters (`?token=`, `?api_key=`, `X-Amz-Signature`) masked in m01 captures, m08 records and replayed requests | a secret in an unusual format can be missed |
| Local project details exposed | `browser.dev.docker` / `browser.dev.git` are launcher host methods (same `Host`/`Origin` checks), read-only, bounded to 3 s, and `dev.git` needs an absolute folder the user typed | the extension can read the branch and changed file names of any folder it is given |
| Silent loss of protection | every weakening is reported and confirmed | a user who confirms gets the weaker setting |
| Network observers | HTTPS-First, encrypted DNS (Quad9), ECH where offered | the IP address and the site's address are still visible; use a VPN or Tor Browser |
| Tracking by IP | not handled by OxideFox | Tor Browser (a separate program) through the hand-off |
| The AI provider key stolen | stored in `ai-key.bin` encrypted with DPAPI (Windows; the user's own file elsewhere), never returned by any RPC method, passed to `curl` on its standard input, used only after the user allows it for a session (60 minutes), `browser.ai.*` refused to content scripts by the HUD hub | a program running as the same user can ask DPAPI too; a page sent to the provider is read by that provider |
| A damaged engine | the engine's executables and libraries are listed with size and SHA-256; sizes checked at each start, hashes by `oxidefox doctor` | detects damage (extraction, disk, antivirus quarantine), not someone who rewrites the list too; the archives are not signed yet |
| Malware downloads | Safe Browsing lists, a warning before opening programs, a second download without a click is stopped (the Downloads panel offers Allow) | no antivirus inside the browser |
| Sensor fingerprinting | Strict and Paranoid give pages no motion or orientation readings; the battery API is reserved to the browser by Gecko | the screen size, fonts and GPU still differ between PCs (Paranoid's fingerprinting resistance reduces that) |

## Hardening posture

- **Zero telemetry, zero studies, zero remote rollouts, zero ads** by policy (Pocket no longer exists in Firefox).
- The launcher of a bundled engine writes a Gecko AutoConfig script
  (`gecko/oxidefox.cfg`, enabled from
  `gecko/defaults/pref/oxidefox-autoconfig.js`) and two small window-actor
  modules (`gecko/oxidefox-actors/`) at every start. The script runs with
  chrome privileges and does three things only: *Minimize memory usage*
  after the start and when you are idle (`memory: saver`, the default, or
  `extreme`), the HTTPS-Only exceptions you listed (`https_exceptions`), and
  the **clipboard guard**: a password or user name copied from the password
  manager (about:logins) is emptied from the clipboard 30 seconds later, if
  the clipboard still holds it (only a SHA-256 of it is kept meanwhile;
  what you copied since is never touched; Firefox alone never clears it).
  The delay is the `about:config` pref `oxidefox.clipboard.clear_secs`
  (`0` turns it off). Anyone who can write the engine folder could already
  replace the engine itself.
- The daemon binds to the loopback interface only (`--bind` rejects any
  non-loopback address) and trusts no caller identity.
- Its WebSocket and HTTP endpoints refuse a non-loopback `Host` with `421`
  (DNS rebinding) and any `Origin` other than none, a `moz-extension://` /
  `chrome-extension://` origin, or one explicitly passed with
  `--allow-origin` with `403`, so a website you visit cannot drive the
  daemon. Inside OxideFox the extension origins are narrowed further to
  the HUD's own UUID, so another installed extension gets `403` too.
  Messages are capped in size; malformed frames close the connection;
  at most 256 connections and 1000 requests per second per connection.
- Audit of the daemon's surface (each line is a test in
  `crates/oxidefox-daemon/src/server.rs` or `ws.rs`): a non-loopback
  `Host` → 421; a website, `null` or unknown-extension `Origin` → 403
  (WebSocket and plain HTTP alike); oversized lines and frames refused
  without buffering them; a silent WebSocket pinged then dropped; 1000
  requests from 10 clients answered with flat memory; on exit, running
  requests finish and new ones get `-32000`; a daemon thread that panics
  is restarted (five times at most).
- The Remote Debugging Protocol only listens when the launcher passes
  `--start-debugger-server <port>`, and only on loopback
  (`devtools.debugger.force-local`). It is
  used once per launch to install the HUD. The connection prompt is off
  (`devtools.debugger.prompt-connection`), because the launcher connects
  unattended; any local program could therefore connect to that port while
  the browser runs. Run untrusted programs under another Windows account.
  When the launcher does not need that server (the standalone OxideFox
  loads the HUD from the profile), the Strict and Paranoid levels turn the
  prompt back on, so a connection (the Browser Toolbox included) asks first.
- Extension signatures are not required (`xpinstall.signatures.required`
  false, honoured by ESR and unbranded builds), so the unsigned HUD can be
  installed. To keep that from becoming a door, `ExtensionSettings` only
  allows installs from `addons.mozilla.org`, and `extensions.enabledScopes`
  ignores add-ons dropped in the user's or the system's folders. Gecko
  still checks the Mozilla signature of every add-on in the profile (at
  install, then each day), but with signatures not required it would load
  one whose signature is missing or broken: OxideFox's engine script turns
  such an extension off, at start and when one is installed or turned on
  (every extension but the HUD; `oxidefox.extensions.unsigned_disabled`
  lists them). uBlock Origin from addons.mozilla.org is signed.
- Mozilla's quarantined domains stay on (`extensions.quarantinedDomains.enabled`,
  never changed by OxideFox): on a short list of sensitive sites that
  Mozilla maintains through remote settings, extensions cannot run unless
  they are privileged, recommended by Mozilla, or allowed by the user
  (*Add-ons › the extension › Run on sites with restrictions*). The bundled
  uBlock Origin is Mozilla-signed and recommended, so it keeps blocking
  there; the HUD is not, so its page tools do not run on those sites
  unless you allow it.
- The HUD's privileged actions are bounded: "Nuke origin" refuses
  non-loopback origins; m10 tab automation only runs after an explicit,
  time-boxed opt-in; m01, m03 and m08 redact tokens, passwords and
  credential headers before anything is copied or sent to an agent; the
  in-page HUD lives in a closed shadow root and never uses `innerHTML`;
  the m09 vault lives in extension storage, not in page `localStorage`.
- Agents are supervised (m10): page text is scanned for prompt-injection
  phrases (several languages, invisible characters stripped, hidden
  elements counted); key-like strings and password or `protected` fields
  are replaced by `[redacted]` before an agent sees them; typing a secret,
  submitting, paying, deleting or signing out, or acting on a page that
  looks like an injection, always needs the user's confirmation. Each
  action can be written to the local agent log (`agent-log.jsonl`, typed
  text never stored), shown and cleared in the settings.
- Lowering protection is never silent: the CLI warns, `config diff` and the
  doctor show it, and the settings page asks before saving it.
- Sensitive launcher calls (settings changes, the AI key, AI consent,
  agents unblocked, backups, updates, profiles, the Tor hand-off) are
  written to `audit.log` with the time and the outcome, never their
  parameters (`oxidefox logs --audit`). Whoever can write that file can
  edit it: it is a record for the user, not tamper-proof evidence.
- `policies.json` disables engine updates, telemetry, studies, remote
  "rollouts" (Mozilla changing features or settings from afar) and network
  prediction. Safe Browsing stays on (local hash lists, no remote verdict
  on downloads); see [docs/PRIVACY.md](docs/PRIVACY.md) for every
  connection that remains.
- Every level closes Windows-specific doors pages have been used to open:
  `\\server` links (they would send your Windows credentials), the
  `ms-msdt:`, `search-ms:` and `ms-officecmd:` protocols (used by the
  Follina exploit and by phishing pages that open a remote folder), and
  Mozilla's built-in list of pre-approved sites (add-on installs from
  addons.mozilla.org ask like any other site).
- The release leaves out the parts of Gecko OxideFox never runs (Mozilla's
  updater and maintenance service, the crash window and dump analyzer, the
  telemetry ping sender, the default-browser agent): less code on disk to
  attack or to replace, and the launcher starts Gecko with the crash
  reporter off (`MOZ_CRASHREPORTER_DISABLE=1`), so Gecko writes no crash
  dump (a copy of a page's memory) of its own.
- Left at Gecko's default on purpose: TLS 1.2 minimum and pop-up blocking
  are already Gecko's defaults; revocation is checked with CRLite rather
  than by making OCSP mandatory (a hard OCSP failure blocks sites whenever
  a certificate authority's responder is slow); WebAssembly stays on
  (Google Meet, Figma and many web apps need it). Turning these into
  stricter values would break the Google sign-in and site compatibility
  OxideFox keeps.
- The workspace builds **offline** against the Rust standard library only,
  minimizing the supply-chain surface.

### Launcher methods that take a path or a name

Every launcher method was read for what reaches the disk or a program
(December 2026). The ones that take a path or a name, and what stops them:

| Method | Input | Check |
|---|---|---|
| `browser.dev.git` | a folder | absolute; no network or device path (`\\server\share`, `\\?\…`: opening one makes Windows connect to the server and may send the user's NTLM credentials); a repository whose own settings (its `config`, the files it includes, its `config.worktree`) define a `filter.*` program is left alone, while the user's global and system settings (where Git LFS puts its filter) are not held against it; `git` runs with `core.fsmonitor=false`, without optional locks and without entering submodules, so a downloaded folder's `.git/config` cannot start a program |
| `browser.download.hash` | a file | absolute, no network or device path, a regular file only (no folder, device or pipe) |
| `browser.backup.request` (`restore`) | a backup name | one plain folder name: no separator, no leading dot, no drive (`C:x`), no `:` and no control character, and the backup's manifest must exist; checked again when the restore runs |
| `browser.users.*` | a profile name | 1 to 32 letters, digits, `-` or `_`; an existing profile for `duplicate`, `remove` and `open` |
| `browser.dev.clone` | host, owner, repository | three known hosts; owner and repository checked as names, searched only under the usual folders of the home directory |
| `browser.folder.open`, `browser.page.open` | a word | one of a fixed list; the folders and pages are the launcher's own |
| `browser.tor.open` | an address | `http` or `https` only, at most one start per second |

The JSON parser under all of them follows RFC 8259 and passes
JSONTestSuite; a request body that is not UTF-8 is refused.

## Supply chain

How to check that a download is the code in this repository, and what CI
checks on every push:

- **Checksums:** every release has a `SHA256SUMS.txt`; `oxidefox update`
  refuses a download whose SHA-256 does not match it, and from
  v0.12.0-preview.1 on a release without one.
- **Engine updates:** the target is an OxideFox release within **48 hours**
  of a Firefox release (they usually carry security fixes). The daily
  engine watch opens an issue when the bundled Gecko is behind, with how
  many hours users have waited against that target, and a pull request
  raising the engine floor; CI runs the real browser on the new engine.
  Once that pull request is merged and CI passes on main, the engine
  release workflow (`.github/workflows/engine-release.yml`) tags the next
  version and publishes it, but only when nothing else changed since the
  last release (otherwise a maintainer cuts it). The repository variable
  `ENGINE_AUTO_RELEASE = off` turns it off. The package-manager manifests
  (winget, Scoop) are still submitted by hand.
- **API sandbox:** the HUD's pages keep their narrow `connect-src`; the
  sandbox's requests are sent by the launcher (`browser.http.send`, through
  `curl`: http and https only, redirects too, no cookies), which a content
  script in a web page may not call. The address and headers reach curl on
  its standard input, never on a command line.
- **Macros:** only real (trusted) clicks and keys are recorded, so a page
  cannot write steps into a recording; values of password, one-time-code,
  card and secret-named fields are never stored (replay asks for them, the
  Playwright file reads them from environment variables). A recording or a
  replay stays on the site (origin) it started on: it ends when the tab
  goes to another site, and only that tab's own pages reach it.
- **Smaller updates:** the delta archive (`…-from-<previous tag>.tar.gz`)
  goes through the same checksum and provenance checks as a whole archive;
  its file manifest (`…-files.txt`) must match `SHA256SUMS.txt`, its paths
  may not leave the release folder (no absolute path, `..`, `\` or `:`),
  and every file rebuilt from the delta or the installed folder must match
  its SHA-256 before anything is installed. Otherwise the whole release is
  downloaded.
- **Build provenance (Sigstore):** the release workflow attests every
  archive, the `.xpi` and the SBOM with GitHub's build provenance, signed
  through Sigstore. Check a download with
  `gh attestation verify OxideFox-<version>-windows-x64.zip -R Pineapple-Dev-s/oxidefox`:
  it proves the file was built by this repository's release workflow from
  the tagged commit. `oxidefox update` also asks GitHub, after the checksum,
  whether this repository holds a build provenance for exactly that
  archive's SHA-256, and refuses one without (from 0.12.0-preview.1, the
  first attested release; GitHub out of reach is only a warning). It does
  not check the Sigstore signature itself, which needs a TLS and X.509
  stack the launcher does not carry: `gh attestation verify` does.
- **SBOM:** `oxidefox-<version>.cdx.json` (CycloneDX 1.5) lists what a
  release contains: the Rust crates from `Cargo.lock` (none from third
  parties today), the HUD, the Gecko engine and uBlock Origin with their
  versions and licences. `node scripts/sbom.mjs` writes it for a checkout.
- **Advisories:** CI runs `cargo audit --deny warnings` against the RustSec
  database (vulnerable, unmaintained or yanked crates).
- **Reproducible build:** `bash scripts/repro-check.sh` builds the launcher
  twice, from two copies of the tree in different folders, and fails unless
  the bytes are identical; CI runs it on Linux. A release build carries no
  build path (`--remap-path-prefix`, no checkout lookup when
  `OXIDEFOX_RELEASE` is set). On Windows the linker also gets `/Brepro`
  (no build time in the executables), and CI runs the same check on a
  Windows runner (a job of its own); macOS builds are not compared.
- **Fuzzing:** `crates/oxidefox-daemon/tests/fuzz.rs` mutates real requests
  (every daemon method and capability) and checks that nothing panics, that
  every reply is one well-formed JSON-RPC response, that JSON round-trips,
  that WebSocket frames announcing huge payloads are refused before
  allocation, and that a repeated `Host`, `Origin`, `Content-Length` or
  `Sec-WebSocket-Key` header invalidates the request. CI runs 200 000 cases
  per target; its first run found that `1e999` was printed as `inf`
  (invalid JSON), now `null`.

## Extension permissions

The built-in OxideFox extension (`browser-ui/manifest.json`) asks for what
its features use, and nothing else:

| Permission | Why |
|---|---|
| `<all_urls>` | the in-page HUD (Alt+K command bar, Alt+Click stealing, X-ray, error pipe) must run on any site the user opens; at the `extreme` memory level it is only injected on local origins, and elsewhere on demand when a command is run |
| `bookmarks` | the command bar's local search (bookmarks), duplicate and dead-bookmark checks in the sidebar |
| `browserSettings` | the light/dark toggle for sites (`overrideContentColorScheme`) |
| `browsingData` | the "nuke this origin" command and *Forget this site* (cookies, storage and cache of one site); required up front because both start from the command bar or a shortcut, where Firefox cannot show its permission prompt |
| `clipboardWrite` | copy captures, prompts and reports from the HUD |
| `contextualIdentities` | the *Bank* and *Mail* containers: a bank's (and, if you choose, a webmail's) page you open yourself is reopened in a container of its own, its cookies apart from every other site |
| `cookies` | needed by Firefox for the containers above: it tells which container a page loads in; OxideFox reads and changes no cookie with it |
| `downloads` | save screenshots; recent downloads on the start page and the end-of-download notification |
| `history` | `history_days` (erase history older than the chosen days, on its own), the warning on a password field of a site never visited before (read on its own, never in a private window), the command bar's local search and *Forget this site* (its history entries); required up front since none of these is a click where Firefox could ask |
| `management` | optional: Firefox asks the first time you open the extensions check in the sidebar (extensions without an update for a long time, turning one off for this profile); refused, nothing is read |
| `menus` | the right-click entries (steal, extract, X-ray, close duplicates, "Search with") |
| `notifications` | tell the user a download finished while OxideFox was in the background, and that an AI agent was blocked after refusals |
| `storage` | captures, the m09 vault, the start page's pins and notes, settings handed over by the launcher (`storage.managed`) |
| `sessions` | "Recently closed" on the start page and restoring tabs after a restart |
| `tabs` | tab sleep, duplicate tabs, workspaces, the responsive wall |
| `topSites` | the start page's shortcuts (most visited sites); reads nothing `history` does not already allow, and Firefox shows no extra warning for it |
| `webRequest` | five listeners, each woken only for its own requests: `ua_compat` (the User-Agent of the hosts the user listed becomes Chrome's; not registered when the list is empty), the address-bar search redirect (the search engine's host), View as Device (the User-Agent of its own window), the Bank/Mail containers (the bank and webmail sites listed in `container-model.mjs`) and the Zen focus timer (the distracting sites, only while a focus run lasts). None reads request bodies or responses; a test fails if a blocking listener is registered for every address |
| `webRequestBlocking` | lets those listeners change the header, redirect or cancel the navigation before it leaves |

The extension's pages may connect only to the hosts its CSP lists: the
daemon's own port on `127.0.0.1` and no other local port (each profile
runs the HUD from its own copy, `oxidefox-hud` in the profile folder, whose
manifest the launcher rewrites with that profile's daemon port; the
shipped manifest names the default, 9477; the name `localhost` is not
allowed either). The command bar's *Scan ports* and the workspaces'
dev-server radar are read by the launcher (`browser.dev.probe`: a `GET /`
to `127.0.0.1` only, the first 4 KB of the answer), so a compromised
extension page cannot reach the development servers, databases or admin
consoles listening on the machine. `https://api.github.com` (update
check, once a day at most) and the sources of OxideFox Search and the
command bar's answers (DuckDuckGo HTML, Wikipedia, MDN, Stack Exchange,
Hacker News Algolia, npm, crates.io, PyPI, arXiv, OpenStreetMap
Nominatim), contacted only when you search. Web pages may load only the
modules of the in-page HUD (`web_accessible_resources` lists them one by
one, never the background, the daemon client or the AI code) and the
search page.
The AI assistant does not widen this: requests to the provider are sent by
the launcher with the system `curl`, so the extension never holds the key.
*All tabs of this window* reads the tabs with a small page script run by
the background (only OxideFox's own pages may ask for it); private windows,
sleeping tabs, banks and webmail are never read, key-like words are masked,
and phrasing that looks like a prompt injection in any tab is flagged
before anything is sent.

*Summarize This Page* (command bar) reads the page and calls
`browser.ai.chat` from the background only when the launcher reports the
provider as local (`browser.ai.get` → `local`) and the endpoint is a
loopback address; anything else is refused before the page is read.

*First visit* notices: the HUD loader (in every page) sends one message
when a trusted focus lands on a password field; the background answers only
whether the site's registrable domain appears in the history before
yesterday (never the history itself), at most once per site per session,
never for private windows, local or IP addresses, or an empty history.

*Snippets* run code you wrote (CSS with `tabs.insertCSS`, JavaScript with
`tabs.executeScript`, in the content-script world: the page's DOM, not its
script variables) in pages whose host matches the snippet's site. Only the
snippets page (an extension page) writes them; a web page's panel can list
the names of its own site's snippets and ask to run one of them by id, and
the background checks that the id belongs to that site. A JavaScript
snippet has the power of an extension on its site, which the page says.

## Credentials

Never commit credentials, tokens, or private keys. The repository's CI and
local tooling require **no authentication** to build or test.
