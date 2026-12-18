# What OxideFox connects to

*[Version française](PRIVACY.fr.md)*

OxideFox sends no telemetry: nothing goes to its authors, and Mozilla's
reports, studies, experiments, crash-report uploads, Firefox Suggest and
sponsored content are turned off (by enterprise policy and by prefs). This
page lists every connection the browser itself still makes, with no page
open, why it exists and how to turn it off. Pages you visit connect wherever
they want, within what the protection level and uBlock Origin allow.
OxideFox counts on the computer how often each of its tools (m01 to m15)
is used, so you can see it in Settings > System > Tool use; the counts are
never sent, and you share them only by copying them yourself.

This list is honest, not a promise: Gecko is a large engine, and a future
engine version can add a connection before OxideFox notices it. Report one
you see (the network monitor of the Browser Toolbox, Ctrl+Alt+Shift+I,
shows them). CI checks part of it on every change: on Windows, the browser
is left a minute at rest with no page open (ten minutes in a weekly run),
Gecko logs every server name it
looks up, and any name this page does not list fails the build
(`scripts/network-inventory.mjs`). Connections that need an action (a
search, an update, the assistant) are not covered by that check.

| Connection | Server | When | Why | How to turn it off |
|---|---|---|---|---|
| Encrypted DNS | `dns.quad9.net` (Quad9, no ECS: no part of your IP address is passed on) | every new site name | DNS queries are encrypted, known malicious domains blocked | `oxidefox-cli config set doh off` (the system resolver, or your VPN's, is used instead), or another resolver |
| Search suggestions | the default search engine (DuckDuckGo by default) | as you type in the address bar | suggestions | `config set search_suggestions false` (preset `dev` and `paranoid` do it) |
| Safe Browsing lists | `safebrowsing.googleapis.com` | about every 30 minutes | downloads partial hashes of dangerous sites; checks happen on the computer, and no file or address is sent for a remote verdict | `config set safe_browsing false` (weakens protection; you are asked first) |
| uBlock Origin install | `addons.mozilla.org` (updates checked through `versioncheck-bg.addons.mozilla.org`) | extension updates (the release bundles a Mozilla-signed copy, so a new profile blocks from the first page; without it, at first start) | the content blocker | `config set adblock false` (weakens protection) |
| uBlock Origin lists | the list authors' servers (GitHub, jsDelivr, EasyList, AdGuard…), and `publicsuffix.org` (the list of domain suffixes uBlock uses to tell sites apart) | each list when the delay it declares itself is over (`! Expires:`, or `Diff-Expires` for the lists updated by small differences), 7 days for a list that declares none; uBlock checks shortly after the start, then regularly | fresh filter lists | uBlock's dashboard > Filter lists > auto-update |
| Remote settings | `firefox.settings.services.mozilla.com`, with its files (`firefox-settings-attachments.cdn.mozilla.net`) and the certificate that signs them (`content-signature-2.cdn.mozilla.net`) | a few times a day | certificate revocation (CRLite), the add-on blocklist, intermediate certificates | not recommended: these are security updates |
| Media plug-ins | `aus5.mozilla.org` (Mozilla's list of plug-ins), then `ciscobinary.openh264.org` (Cisco's OpenH264); with `drm` on, Widevine from Google (`update.googleapis.com`, `edgedl.me.gvt1.com`) | at the first start, then about once a day | OpenH264 is the H.264 video codec some video calls need; Widevine plays protected video (Netflix, Spotify) and is never asked for while `drm` is off (the default) | `prefs: {"media.gmp-manager.updateEnabled": false}` (some video calls may then fail); `config set drm false` |
| Certificate revocation | the certificate authority's OCSP server | only for certificates CRLite does not cover | revocation of sites' certificates | `prefs: {"security.OCSP.enabled": 0}` |
| Engine updates | none | never | Gecko is updated with OxideFox itself (`DisableAppUpdate`) | — |
| OxideFox update check | `api.github.com` (releases of Pineapple-Dev-s/oxidefox) | on the start page, at most once a day | tells you a release is out; nothing downloads unless you ask (`auto_update` is off); GitHub sees your IP address and the browser's user agent, no cookie | `config set check_updates false` |
| Update download | `github.com` / `objects.githubusercontent.com` | only when you click Update, or with `auto_update` on | the new release | do not click it; keep `auto_update` off |
| Translations | `firefox.settings.services.mozilla.com` | the first time you translate a language | downloads the on-device language model; the page itself never leaves the computer | `config set translations false` |
| AI assistant | the provider you chose (`ai_endpoint`: OpenRouter, OpenAI, Mistral…; nothing by default) | only when you press *Summarize*, *Explain* or *Ask* in the sidebar, or run `oxidefox ai ask` | your question and, when you ask for it, the page's main text (hidden text, menus and forms left out, key-like words masked) go to that provider; with *All tabs of this window*, the main text of up to 12 tabs of the window (never private windows, sleeping tabs, banks or webmail), after a question every time naming the provider, the number of tabs and characters; without a provider, *Ask* searches those tabs on the PC and sends nothing, which keeps them under its own policy; a local model (`http://localhost…`, Ollama) keeps everything on the PC | leave `ai_endpoint` empty (the default) |
| OxideFox Search | the sources you leave ticked: `html.duckduckgo.com` (web results), `fr.wikipedia.org` or `en.wikipedia.org`, `developer.mozilla.org` (MDN), `api.stackexchange.com` (Stack Overflow), `api.github.com`, `hn.algolia.com` (Hacker News), `registry.npmjs.org`; only once you tick them: `crates.io` (crates, and the docs.rs source, which links to docs.rs from the same answer), `pypi.org` (PyPI: your words looked up as a package name), `export.arxiv.org` (arXiv), `nominatim.openstreetmap.org` (OpenStreetMap places). Calculations, unit conversions and the time in a city are answered on the computer and sent nowhere | only when you search with `!all` (start page or address bar) or on the search page | your words, sent straight from the browser to each source, without cookies or referrer; nothing goes through OxideFox. Your matching tabs, bookmarks and history are looked up on the computer | untick sources on the search page, or do not use `!all` |
| Watch This Page | the pages you chose to watch (Alt+K → *Watch This Page*) | every 6 hours, only for pages you watch (20 at most) | a plain request for the page, without cookies or referrer, as a visitor who is not signed in; only a fingerprint of its text is kept, to tell whether it changed | run the command again on the page, or never use it |
| Network check | `dns.quad9.net`, `addons.mozilla.org`, `api.github.com` | only when you run `oxidefox doctor` or press *Check* in Settings > System | a TCP connection to port 443 of each, closed at once (nothing is sent), to tell offline from a blocked server | do not run it |
| Firefox Sync | `accounts.firefox.com` and `sync.services.mozilla.com`, or your own token server | only with `sync` set to `mozilla` or a URL (off by default) | bookmarks, history, passwords and open tabs, end-to-end encrypted with a key only your devices know | `config set sync off` (the default) |
| Breach alerts | `firefox.settings.services.mozilla.com` (with the other remote settings) | with remote settings | the list of known website breaches; about:logins compares it with your saved logins on the computer | — (nothing about your logins is sent) |
| Dead-bookmark check | the bookmarked sites (one-byte requests) | only when you press *Check links* in the Library panel | find bookmarks that no longer answer | do not press it |
| Extension check | `addons.mozilla.org` (the ids of your extensions) | only when you press *Check extensions* in the Library panel | when each extension was last updated | do not press it |
| Problem report | `github.com` (a new issue, pre-filled with the OxideFox and Gecko versions and the OS family) | only when you press *Report a problem* in the help (F1), and nothing is posted until you send it on GitHub | tell the project about a bug | do not press it |
| Interception check | `mitmdetection.services.mozilla.com` | only when a page fails with an unknown-issuer certificate error, once (again after an engine update) | one anonymous `HEAD` request (no cookie) that tells a system-wide interception (an antivirus, a company proxy) from a broken site; if it fails the same way, Firefox notes the issuer and may use the Windows certificate store (`security.certerrors.mitm.auto_enable_enterprise_roots`) | `security.certerrors.mitm.priming.enabled` to `false` in about:config |
| Location | Windows location service | only when a site asks and you allow it | geolocation through Windows instead of Google's service | refuse the prompt (Firefox's site permissions remember it) |

Turned off by OxideFox (no connection at all): telemetry and the usage
ping, studies, Nimbus experiments and Nimbus "rollouts" (features and
settings Mozilla switches on remotely, which Firefox keeps on even with
studies off: the `DisableRemoteImprovements` policy and
`nimbus.rollouts.enabled` stop them), crash-report uploads, Pocket, Firefox
Suggest and its weather and Yelp results, sponsored tiles (Contile), the
region lookup, the captive-portal and connectivity checks, push notifications, network
prediction and prefetching, link pre-connections, Firefox accounts and
Sync (unless you turn `sync` on), the default-browser agent (a scheduled task that reports to Mozilla
on Windows), the Mozilla VPN promotion and hyperlink auditing (`ping=`).
(Firefox's privacy-preserving attribution of ads no longer exists in the
bundled Gecko.)

Firefox's own AI features are blocked by the `AIControls` policy: the
sidebar chatbot (which sends pages to a third-party provider), AI
summaries in link previews, smart tab groups, PDF alt-text generation, the
smart window, on-device speech recognition and custom widgets (Google Lens
in the context menu is off by its own policy, `VisualSearchEnabled`). Several of them
download machine-learning models and keep them in memory. Page translation
stays available (it runs on this PC; its language models are downloaded
from Mozilla the first time you translate into a language). None of this is
locked: Firefox's own settings (`about:preferences`) can turn a feature
back on. OxideFox's assistant is separate and off until you give it a key.

The paranoid level also turns off the connectivity checks and WebRTC.

## What pages can read

- **The clipboard:** a page can read it only right after you click or type
  in it, and Firefox then shows a *Paste* button you must press (Gecko's
  rule; OxideFox does not loosen it). Copying *to* the clipboard is not
  restricted.
- **Notifications:** a page can only ask after you clicked in it (a request
  without a click is refused silently by Gecko). Background push messages
  are off, so a site you closed cannot notify you. Set `notifications` to
  `block` to stop the questions; Paranoid blocks them.
- **Motion and orientation sensors:** off in Strict and Paranoid (a
  laptop's or tablet's accelerometer can identify the device). The battery
  level is never available to pages: Gecko reserves that API to the
  browser.
- **Private windows** keep no history, cookies or form data after they
  close. They hide nothing from the network: your internet provider, your
  employer's network, the DNS resolver and the sites themselves still see
  the visits. For that, use a VPN or Tor Browser (see the threat model in
  [SECURITY.md](../SECURITY.md)).

## What OxideFox itself reads in your pages

The HUD is a built-in extension with access to every page (`<all_urls>`):
it has to, to put tabs to sleep, search them and drive them for an agent.
Its scripts can therefore read the text of any page you open. What it does
with it, and the one rule that holds everywhere: **nothing it reads leaves
the PC unless you press a button that says so.**

| What reads page text | Where the text goes |
|---|---|
| Searching your tabs (OxideFox Search, the command bar) | memory only, about 3 MB at most (below) |
| *Reading memory* (off by default) and *Read later* | the HUD's storage in the profile, on this PC (below) |
| An agent you started (a program holding the daemon token) | that program, on this PC; key-like words and password fields are masked, and an agent may never act on a bank or payment page (SECURITY.md) |
| The assistant: *Summarize*, *Explain*, *Ask* | the provider you chose, only after the press. A provider elsewhere asks first: with your API key, once per 60-minute session naming the provider; without a key, before every page; several tabs, every time with their number and size. A model on this PC (Ollama, LM Studio) sends nothing out |
| *Summarize This Page* from the page's menu | a model on this PC only; a provider elsewhere is refused there |

*Summarize* and *Explain* read only the tab in front of you; *All tabs of
this window* never reads private windows, sleeping tabs, banks or webmail.
**The API key** is stored next to `config.json` in `ai-key.bin`:
encrypted with Windows DPAPI (only your Windows account on this PC can read
it; a copied file, a backup or another account cannot), readable by your
user alone on Linux and macOS. No method of the daemon returns it, and
`curl` receives it on its standard input, never on a command line. The
limit: a program running under your account can ask DPAPI too, as it can
read your profile.

## Seeing what a page connects to

The sidebar's **Connections** panel (closed by default) lists, live, the
hosts the current tab talks to: requests, bytes, whether a host belongs to
another site, what Firefox's tracking protection calls it, and how many
requests a blocker stopped; the 10 heaviest requests and the last 20 failed
or blocked ones (host and path, never the `?…` part); plus the requests made outside any tab (the
browser and its extensions). It records only while the panel is open, keeps
the list in memory (a new page starts it again) and forgets it when the
panel closes; nothing is written or sent. Requests Firefox makes for itself
that extensions cannot see (some update and safety checks) are not listed.

The **API sandbox** (command bar › *API Sandbox*) sends only the requests
you type, to the address you type, from the launcher through `curl`:
without your cookies, logged-in sessions or browser cache. Its *Recent
requests* (20 at most) stay in the HUD's extension storage in the profile
with secret header values, credentials in the address and secret-looking
query values masked, the body cut at 4 000 characters; *Clear* erases them.
Answers are not kept.

**Macros** (command bar › *Macros*) are kept in the HUD's extension
storage in the profile, per site (20 at most), and never sent anywhere.
They hold the addresses, the elements clicked and the values typed, except
in password, one-time-code, card and similar fields, which are never
recorded. *Delete* removes a macro; *Forget This Site* does not.

**My details** (*Fill This Form Step by Step* › *Remember as my…*) are kept
in the HUD's extension storage in the profile, only the ones you chose to
remember, and are written into a page only when you press *Fill*.

**First password on a new site:** when a password field gets focus, the
background looks up that site in your Firefox history (`history.search`,
`history.getVisits`, on this computer) to see whether you visited it more
than a day ago. Nothing is stored or sent; private windows are never
checked.

**Snippets** (*Snippets for This Site*, page *Extraits de code* /
*Snippets*) are kept in the same extension storage; they are written by
you, never fetched from anywhere, and a site cannot add, read or list them
(its page only sees the names of its own snippets when you open the panel).

## Banks and webmail in containers

A bank's page you open yourself (typed address, bookmark, start page, a
search result) is reopened in a Firefox container named *Bank*: its
cookies, storage and cache are kept apart from every other site, so no
tracker cookie follows you there and no other page can use the bank's
session. A bank reached in the middle of another site's flow (a card
payment's 3-D Secure step, a form sent with POST) is left where it is, so
payments keep working, and a tab you put in a container yourself is never
moved. *Settings > Banks and webmail kept apart* chooses *Off*, *Banks* (the
default) or *Banks and webmail* (Gmail, Outlook, Proton Mail, La Poste,
Orange…; not the default because it signs you out of your webmail once,
in the normal tabs). The list of sites is in
`browser-ui/src/hud/container-model.mjs`; nothing is sent anywhere.

## Firefox Sync, when you turn it on

`sync` is off by default (`mozilla` or the address of your own sync server
turns it on). Bookmarks, history, passwords, open tabs, add-ons and
settings are then encrypted on this PC, with a key derived from your Mozilla
account password, before they are sent: the sync server (Mozilla's or
yours) stores data it cannot read. Mozilla still sees your account's email
address, the list of your devices and when they sync. Resetting a forgotten
password erases the server's copy unless you saved an account recovery
key; what is on your devices stays.

## Behind a VPN

Encrypted DNS goes to Quad9 even when a VPN is connected, bypassing the
VPN's own resolver. That is usually fine (Quad9 sees the names, not who you
are behind the VPN). If your VPN requires its own DNS (some company VPNs
resolve internal names), turn encrypted DNS off: OxideFox then uses the
system's DNS, which the VPN controls. Not sure? *Settings > System >
Network check* (or `oxidefox-cli doctor`) says when Quad9 is blocked on the
current network. Development names (`.test`,
`.localhost`, `.internal`, `.lan`, `.home.arpa`, `.local`) always use the
system's DNS.

A SOCKS proxy (a VPN client's local proxy, or Tor's) resolves names itself:
`network.proxy.socks_remote_dns` is on, so no DNS query leaks around it.

## Where your data lives

Everything (profile, settings, backups, the agent log and, only if you tick
*Pictures in the log* in Settings, a small picture of the tab after each
agent request (30 at most, never a private window, never exported), the audit log of
sensitive calls in `audit.log`, your own prompts-vault entries in
`vault.json`, the error feed in `errors.json` when `keep_error_log` is on) stays on this PC: in `%LOCALAPPDATA%\OxideFox`, in the `data`
folder of a portable copy, or in `$OXIDEFOX_HOME`. Nothing is synchronised
unless you turn on `sync` (off by default; see the table above), or set
`bookmarks_file` to a file in a folder your cloud client (OneDrive, Dropbox…)
copies: OxideFox itself only reads and writes that file; your cloud client
then sends it to its own servers.

When you search your tabs (OxideFox Search or the command bar, three letters
or more), the HUD reads the visible text of the tabs that are already loaded
and keeps it in memory, never on disk and never sent. It holds about 3 MB at
most and forgets a page when it changes or closes. Sleeping tabs are not
woken for it.

The **reading memory** (Settings › *Reading memory*, off by default) does
write to disk: with it on, the text of a page left open 20 seconds (20 000
characters at most) is kept in the HUD's extension storage in the profile,
so the command bar finds it after the tab is closed. Private windows, banks
and webmail are never kept. Pages expire after the chosen 1, 7 or 30 days,
the whole memory stays under 3 million characters, and choosing *Off*
erases it at once. Nothing is sent.

**Read later** keeps, for each page added (60 at most), an offline copy of
its main text in the HUD's extension storage in the profile, so *Offline*
in the Library shows it without the network; removing the entry removes the
copy. Images are not kept. Nothing is sent.

## No OxideFox server

OxideFox has no server of its own: no account, no sync service, no
telemetry endpoint, nothing that can be "down". The only OxideFox-related
addresses it contacts are GitHub's (update check and downloads, above); if
GitHub is unreachable, the browser works the same and the update check
simply says it could not check. Crash reports are never uploaded
automatically; `about:crashes` lists any that Gecko kept on this PC.
