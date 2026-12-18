# OxideFox daemon API

The OxideFox daemon is a small Rust process (about 5 MB of memory) that
starts with the browser and listens on **`127.0.0.1:9477`** (the
`daemon_port` setting; the launcher picks the next free port when it is
taken). It speaks **JSON-RPC 2.0** and is what the HUD, the CLI and AI
agents use to reach the browser's capabilities.

- Contract version: **`api_version` "1.0"**, reported by `health.status`.
  It changes only for an incompatible change; new methods and new result
  fields keep it. Clients should ignore fields they do not know.
- Everything is local: the daemon binds to loopback only and never makes a
  network request on its own (the update check is done by the launcher).

## Connecting

One port, three framings of the same messages; the daemon tells them apart
from the first line of each connection.

| Framing | How | Typical client |
|---|---|---|
| Line | TCP, one JSON document per line, both ways | scripts, agents (`nc 127.0.0.1 9477`) |
| WebSocket | `GET /` with `Upgrade: websocket`, one JSON document per text message | the HUD extension |
| HTTP | `POST /rpc` with a JSON body; `GET /health` for a liveness probe | `curl`, the MCP server |

```sh
curl -s http://127.0.0.1:9477/rpc -d '{"jsonrpc":"2.0","id":1,"method":"health.status"}'
printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"ping"}' | nc -q1 127.0.0.1 9477
```

Ready-made clients: [`examples/python`](../examples/python),
[`examples/node`](../examples/node), and an MCP server for AI agents in
[`examples/mcp`](../examples/mcp).

### Limits and guards

- `Host` must be a loopback name (`127.0.0.1`, `localhost`, `[::1]`), which
  defeats DNS rebinding. Browser `Origin`s are refused unless they are
  extensions (`moz-extension://`, `chrome-extension://`) or listed with
  `oxidefox serve --allow-origin`. Clients that send no `Origin` (scripts,
  agents) are served.
- One message is at most 16 MiB; JSON nesting is limited to 128 levels.
  An HTTP request head has at most 64 header lines (more: `431`), each at
  most 8 KiB (longer: the connection is closed). WebSocket control frames
  (ping, pong, close) carry at most 125 bytes and are never fragmented.
- At most 256 connections at once (the next ones get `503`); the first
  request line and headers must arrive within 10 seconds.
- WebSocket pings are answered with pongs; binary frames close the
  connection with code 1003. A WebSocket silent for 30 seconds gets a ping
  (browsers answer by themselves); after two unanswered pings it is closed
  with code 1001.
- A plain TCP (line) connection that sends nothing for 10 minutes is
  closed. Each connection may send up to 1000 requests per second; beyond
  that its requests are slowed down, never refused.

Any program running as the same user can reach the daemon: it is a local
service with the same trust level as the user's own files.

## Messages

Requests and responses follow JSON-RPC 2.0. `params` may be omitted when a
method takes none.

```json
{"jsonrpc": "2.0", "id": 7, "method": "capability.execute", "params": {"id": "m11", "query": "zen"}}
{"jsonrpc": "2.0", "id": 7, "result": {"active_command": "zen-mode", "commands": 24, "...": "..."}}
{"jsonrpc": "2.0", "id": 8, "error": {"code": -32601, "message": "unknown method 'nope'"}}
```

### Error codes

The code says what happened; `message` says why, as one short line (no
final period, at most 300 characters) whichever part of OxideFox produced
it. Match on the code, never on the message.

| Code | Meaning |
|---|---|
| `-32700` | the message is not valid JSON or not a JSON-RPC request |
| `-32601` | unknown method (`unknown method '…'`), or unknown capability id (`slot not found`) |
| `-32602` | invalid parameters (the message says which) |
| `-32001` | with `daemon_token` off, the browser's daemon lets clients other than the HUD only **read** (the `read` methods of [Who may call what](#who-may-call-what) and the daemon's `ping`, `health.status`, `capability.list`, `capability.describe`, `capability.ping`, `traps.recent`, `vault.search`); anything else gets this code. With `daemon_token` on, the client did not present the token: send `{"method":"auth","params":{"token":…}}` first on a line connection, or `Authorization: Bearer <token>` over HTTP and WebSocket (HTTP answers `401`) |
| `-32000` | the daemon is shutting down (OxideFox is closing): it finishes the requests it was answering and takes no new one |
| `-32010` | the launcher could not save a setting or a file (`browser.*`) |
| `-32011` | Tor Browser is not installed, did not start, or was already opened less than a second ago (`browser.tor.open`) |
| `-32012` | the AI assistant has no provider or model yet, or may not use the stored API key (call `browser.ai.allow` after the user agreed) |
| `-32013` | the AI provider could not be reached or refused the request (the message gives its reason: key, model, rate limit…) |
| `-32014` | agent actions refused: the agent is blocked after three denied prompts, too many requests wait, agent actions are unavailable (an installed Firefox), or a HUD-only method was called without the HUD's secret |
| `-32015` | an agent request got no answer in time: the user did not decide, or OxideFox is closed |
| `-32016` | the API sandbox's request got no answer (`browser.http.send`: the address does not resolve, refuses the connection, times out…; the message gives curl's reason). An HTTP error status is an answer, not this error |
| `-32017` | only the user may do this: an outside program (a script, an agent, anything holding the token rather than the HUD) tried to change a protective setting (`privacy`, `adblock`, `blocker`, `doh`, `https_only`, `safe_browsing`, `daemon_token`, `daemon_port`, `prefs`, `ai_endpoint`, `agent_permissions`, update and folder settings…; the message names them) or to call `browser.config.reset`, `browser.users.remove`, `browser.ai.key.set`/`.clear`, `browser.ai.allow` or `browser.agent.log.clear`, to install the previous release (`browser.update.start` with `previous`) or to restore a backup (see [Who may call what](#who-may-call-what)). Change them in OxideFox's settings or in `config.json` |
| `-32018` | the user refused, in OxideFox, what an outside program asked: an `act` method (see [Who may call what](#who-may-call-what)) called by a client other than the HUD waits for the user's answer in a small OxideFox window (60 s at most: `-32015` when nobody answers; after three refusals in a row outside programs get `-32014` until the user allows `outside-program` again from the sidebar) |

## Methods

The same list, machine-readable: [`openrpc.json`](openrpc.json) (OpenRPC
1.2.6, generated from these tables by `node scripts/openrpc.mjs`; a test
fails when it is stale).

### Core

| Method | Params | Result |
|---|---|---|
| `ping` | — | `"pong"` |
| `health.status` | — | `daemon_up`, `version`, `api_version`, `port`, `capability_count`, `memory_mb`, `uptime_secs`, `transports`, `clients` (connections per framing since start), `requests_total`, `errors_total`, `open_connections`, `methods` (calls per method; at most 64 names, the rest under `other`) |
| `capability.list` | — | array of `{id, name, summary, keyboard_shortcut, target_files}` |
| `capability.describe` | `{id}` | the capability's description and parameters |
| `capability.ping` | `{id}` | a liveness answer from one capability |
| `capability.execute` | `{id, ...params}` | the capability's JSON result; deterministic and offline |
| `events.subscribe` | `{topics: ["traps" \| "vault"…]}` (WebSocket only) | `{topics}` kept; the socket then receives notifications (see below) |

#### Client token

With `daemon_token` on (the default), the launcher writes a fresh token at each launch to
`daemon-token.txt` next to the settings. Every client but the HUD presents it:
`Authorization: Bearer <token>` (or `?token=` on the WebSocket URL), or, on a
line connection, `{"jsonrpc":"2.0","id":0,"method":"auth","params":{"token":"…"}}`
as the first message (answer `{authorized: true}`; a wrong token closes the
connection with `-32001`). `ping` and `GET /health` need no token.
`oxidefox call` reads the file itself, or takes `--token`.
With `daemon_token` off, no token is written and the browser's daemon lets
those clients only read (`-32001` for any other method); a standalone
`oxidefox serve` without `--token` stays fully open to loopback clients.

#### Notifications (server → client)

After `events.subscribe` on a WebSocket, the daemon pushes JSON-RPC
notifications (no `id`) on that socket: `traps.new {traps, seq}` when
errors reach the feed, `vault.changed {name, removed}` when a vault entry is
saved or removed. At most 32 sockets subscribe; one that cannot take a
notification within 10 s is dropped from the list. Over HTTP or a line
connection `events.subscribe` answers `-32602`.

The 15 capabilities (`m01`–`m15`) are listed by `oxidefox-cli capabilities`
and specified in [`docs/specs`](specs).

#### Agent supervision (m10)

`capability.execute` with `{"id": "m10", …}` returns, besides the compressed
tree, the supervision fields agents must honour
([full spec](specs/m10.md)):

| Field | Meaning |
|---|---|
| `injection` | `{ suspected, nodes, count, hidden }` — names that read like instructions planted for agents; `hidden` counts those a person cannot see |
| `dispatched[]` | each action `{ index, type, target, status: "applied" \| "rejected", reason? }`; the `reason` of a refusal includes `confirm_secret` (typing into a password / `protected` field, or key-like text), `confirm_important` (submit, pay, delete, send, publish, sign out…), `confirm_injection` (any action on a suspected page) |
| `confirm` (param) | the indices of the actions the **user** approved; the agent never fills it on its own |

Key-like text in the page and password field values arrive as
`[redacted]`.

### Error feed (m03)

| Method | Params | Result |
|---|---|---|
| `traps.push` | `{traps: [object…]}` or `{trap: object}`, optional `pageOrigin` | `{stored, collapsed, dropped, seq}` — errors are redacted (tokens, e-mails) and deduplicated |
| `traps.recent` | `{after?: seq, limit?: 1…capacity}` (default 50) | `{traps, seq, evicted}` |

With `keep_error_log` on, the launcher keeps the feed between launches in
`errors.json` next to `config.json` (redacted traps only; renumbered on
load; a broken file is set aside as `errors.json.broken`).

### Skills and prompts vault (m09)

| Method | Params | Result |
|---|---|---|
| `vault.upsert` | `{entry}` (an m02 `vaultEntry` works as is) | `{name, count, saved, warnings}` |
| `vault.remove` | `{name}` | `{removed, count, saved, warnings?}` |
| `vault.search` | `{query, kind?, limit?, pinned?, recent?}` | ranked entries |

Inside the launcher, saved and removed entries are kept between launches in
`vault.json` next to `config.json` (a broken file is set aside as
`vault.json.broken`); `oxidefox serve` keeps them in memory only. When the
file cannot be written (full disk, read-only folder), the change still holds
until the launcher stops and the answer says so: `saved: false`, and a
warning with the reason.

### Browser (only when the daemon runs inside the launcher)

| Method | Params | Result |
|---|---|---|
| `browser.info` | — | versions, engine (`engineAgeDays`: days since its build), folders, `safeMode`, `restartNeeded` |
| `browser.config.get` | — | `{config, keys, warnings, weakened, restartNeeded, history, …}`: every setting with its documentation, default and options; `weakened` lists the protections lowered below the defaults as `{key, cost}`; `history` lists the 15 latest saved changes (`"<UTC time> key: old -> new"`, newest first, from `config-history.txt` beside `config.json`) |
| `browser.config.set` | `{values: {key: value, …}}` | the new snapshot; invalid values are refused with `-32602` |
| `browser.config.reset` | — | the default snapshot |
| `browser.restart` | — | `{restarting: true}`; the launcher restarts the engine, tabs are restored |
| `browser.default.get` / `browser.default.set` | — | default-browser state / opens the system dialog |
| `browser.update.get` / `browser.update.start` | — | update state (`idle`, `checking`, `downloading` with `progress {received, total, percent}`, `ready` (with `waitingFor`: another open OxideFox profile that must close first, or `null`), `uptodate`, `cancelled`, `error`) and `history` (the last 10 events, newest first: checks, downloads, installs, failures) / start a check and download (resumes a partial one); `{previous: true}` downloads the release just before this version instead (it installs at the next start, and automatic updates then skip the current version), `{auto: true}` (the launcher's background check) skips that version |
| `browser.memory` | — | memory of the running browser: `{running, processes, bytes, measure, contentProcesses, largestContent}` (`"PSS"` on Linux, `"working set"` on Windows; `contentProcesses` counts the processes rendering pages, known on Linux, `largestContent` is the biggest one's bytes or `null`) |
| `browser.disk` | — | free space on the profile's disk: `{freeBytes, low, critical}` (under 1 GiB / 200 MiB; `freeBytes` is `null` when unknown) |
| `browser.update.cancel` | — | stops the download in progress, keeping the partial file for a later resume; `{cancelled}` |
| `browser.backup.list` | — | `{backups: [{name, label, taken, bytes}], pending, lastError}` (`lastError`: the last failed backup, until one succeeds) |
| `browser.backup.request` | `{action: "backup" \| "restore" \| "cancel", name?}` | the queued action, run at the next start |
| `browser.folder.open` | `{which: "data" \| "log" \| "bookmarks"}` | `{opened, path}`; `"bookmarks"` copies the profile's `bookmarks.html` (written at every exit) to the Downloads folder as `OxideFox-bookmarks-<date>.html` and opens that folder; `path` is the copy |
| `browser.page.open` | `{page: "logins" \| "privacy" \| "permissions" \| "https" \| "import" \| "sync" \| "protections" \| "crashes" \| "addons" \| "support" \| "memory" \| "processes" \| "translations" \| "downloads" \| "policies"}` | `{opened, url}`; opens that engine page (`about:logins`, `about:preferences#privacy`, `about:protections`…), which extensions may not open, in a new tab of the running browser |
| `browser.links.check` | `{urls: string[]}` (at most 100) | `{results: [{url, status, verdict}]}` with `verdict` `ok`, `dead` (404, 410, no answer), `moved` (a redirect, not followed), `blocked` (401, 403, 429), `error` (5xx) or `skipped`; one-byte requests through the system `curl`. Loopback, private, link-local and `.local` addresses are `skipped` and never contacted |
| `browser.extensions.info` | `{ids: string[]}` (at most 50) | `{extensions: [{id, listed, lastUpdated, version}]}` from addons.mozilla.org; `listed: false` for an extension AMO does not know |
| `browser.presets.get` | — | `{ presets: [{ name, about, values }] }` — the settings presets (`daily`, `dev`, `paranoid`) with typed values, ready for `browser.config.set` |
| `browser.network.check` | — | `{ok, verdict, targets: [{host, for, state: reached\|no-name\|blocked, ms}]}`: resolves and opens a TCP connection to port 443 of `dns.quad9.net`, `addons.mozilla.org` and `api.github.com` (nothing is sent), 3 s each, and says whether the PC is offline, HTTPS is blocked, or only Quad9 is (company networks, some VPNs); also in `oxidefox doctor` and Settings > System |
| `browser.power.get` | — | `{known, onBattery, percent, saver}`: whether the computer runs on battery (`percent` is `null` without a battery; `saver` is Windows' Battery saver). Windows: `GetSystemPowerStatus`; Linux: `/sys/class/power_supply`; elsewhere `known: false`. The HUD's battery mode asks it every 2 minutes |
| `browser.download.hash` | `{path}` | `{sha256, bytes}`: the SHA-256 of a downloaded file, read in full by the launcher (an extension cannot read files). Only an absolute path to a regular file; anything else is an `invalid params` error. The HUD's *Verify the Last Download* compares it with the hashes shown on the download page |
| `browser.tor.get` / `browser.tor.open` | — / `{url?}` (`http://` or `https://` only) | `{found, path, download}` / `{opened, path}`: hands the page to the official Tor Browser, installed separately (`.onion` sites, anonymous visits); OxideFox never routes traffic through Tor itself |
| `browser.dev.docker` | — | `{available, containers: [{id, name, image, status, ports: [{host, container, proto}]}], message}`: running containers through the `docker` command, at most 3 s and 64 containers; Docker missing or stopped gives `available: false` and a `message`, never an error. The HUD adds the published TCP ports to the m13 server radar |
| `browser.dev.git` | `{path}` (absolute folder) | `{path, repo, branch, upstream, ahead, behind, changed, untracked, conflicts, files: [{state, path}], message}`: read-only `git status` (optional locks off), at most 3 s and 50 files; not a repository gives `repo: false` and a `message` |
| `browser.dev.probe` | `{ports: [1–65535], timeout_ms?}` (at most 1,024 ports; 50–2,000 ms, 400 by default) | `{probes: [{port, open, status, headers, body}]}`: what answers on each `127.0.0.1` port, read by the launcher (`GET /`, HTTP/1.0, the first 4 KB of the page, header names in lower case); `status`, `headers` and `body` only for open ports. The HUD's port radar and "Scan Local Ports" use it, so the extension itself needs no access to local ports |
| `browser.dev.clone` | `{host, owner, repo}` (host `github.com`, `gitlab.com` or `codeberg.org`; names of letters, digits, `.`, `-`, `_`) | `{found, path, searched}`: the folder of the local clone of that repository, the one whose `.git/config` has a remote pointing to it, looked for in `src`, `code`, `dev`, `git`, `repos`, `projects`, `Code`, `source/repos`, `Documents/GitHub`, `GitHub`, `ghq`, `go/src` and the home folder (at the usual places, then two levels deep, at most 4,000 folders, no hidden folder or link followed); read-only. Only OxideFox's own pages and the HUD itself may call it |
| `browser.agent.log` | `{entry: {action, target?, status?, reason?, origin?, agent?, tab?, text?}}` | records one AI-agent action in `agent-log.jsonl` beside `config.json` (on this PC only); `text` is never stored, only `textLength`; returns the stored entry with its `time` (ms). The file rotates at 512 KiB to `agent-log.1.jsonl` |
| `browser.agent.act` | `{agent, actions?: [{type: "click" \| "focus" \| "read" \| "scroll" \| "type", target: "n12", text?}], open?: "https://…", fingerprint?, timeoutMs?}` (24 actions at most; `timeoutMs` 1,000–600,000, default 120,000) | acts on a real tab under the user's supervision (see [Agents on real tabs](#agents-on-real-tabs)); waits for the answer: `{url, title, optIn, fingerprint, tree, injection?, dispatched: [{index, type, target, status, reason?}], reads: [{index, text}], allowed, denied, blocked}` |
| `browser.agent.status` | — | `{available, pending, blocked: [agents], denials: {agent: n}}` |
| `browser.agent.next` / `browser.agent.done` / `browser.agent.unblock` | `{secret, waitMs?}` / `{secret, id, agent, result, denied, allowed}` / `{secret, agent}` | the HUD's side of `browser.agent.act` (refused with `-32014` without the per-launch secret): the next request or `null` after `waitMs` (25 s at most); the answer (`{accepted, blocked}`); let a blocked agent ask again (`{unblocked}`) |
| `browser.agent.log.get` / `browser.agent.log.clear` | `{limit?}` (default 100, at most 2000) / — | `{count, entries, file}`, newest first / `{removed}` |
| `browser.ai.get` | — | `{endpoint, model, host, local, keyStored, protection, allowedSeconds}`: the assistant's provider (config keys `ai_endpoint`, `ai_model`); `protection` is `"dpapi"` on Windows (the key file is encrypted for this Windows account) or `"file-permissions"`; the key itself is never returned by any method |
| `browser.ai.key.set` / `browser.ai.key.clear` | `{key}` / — | stores the API key in `ai-key.bin` beside `config.json` / deletes it and ends the session (`removed`); both return the `browser.ai.get` state |
| `browser.ai.allow` | `{minutes}` (1–480, `0` withdraws) | lets `browser.ai.chat` use the stored key for that long; the browser calls it only after the user agreed |
| `browser.ai.chat` | `{messages: [{role: "system" \| "user" \| "assistant", content}]}` (200,000 characters at most) | `{reply, model, promptTokens?, completionTokens?}`: an OpenAI-compatible `/chat/completions` request sent by the launcher through the system `curl` (the key goes to curl on its standard input); a local endpoint (`http://localhost…`) needs no key. Each request is written to the agent log (provider, size, model; never the content) |
| `browser.http.send` | `{url, method?: "GET" \| "POST" \| "PUT" \| "PATCH" \| "DELETE" \| "HEAD" \| "OPTIONS", headers?: [[name, value]], body?, follow?, timeoutMs?}` (http/https only, 50 headers, 1 MiB body, `timeoutMs` 1,000–120,000, default 30,000; `follow` follows up to 10 redirects) | `{status, statusText, headers: [[name, value]], body, binary, size, truncated, timeMs, url}`: the API sandbox's request, sent by the launcher through the system `curl` with no cookies or browser session; the address and headers reach curl on its standard input; 2 MiB of answer are kept. Nothing is stored or logged. Only OxideFox's own pages may call it through the HUD |
| `browser.users.get` / `browser.users.create` / `browser.users.open` | — / `{name}` / `{name}` | OxideFox profiles (`users.create` also adds Start-menu and desktop shortcuts) |
| `browser.users.open` with `{name: "guest", guest: true}` | — | starts a guest session: a temporary profile deleted when its window closes |
| `browser.users.open` with `{name, url}` | — | opens that profile on `url` (an http(s) address): the tab's *Move to profile* menu; anything else is refused |
| `browser.users.remove` | `{name}` | removes another profile (never the main or current one): shortcuts deleted, data moved to `removed-profiles/`; returns the profiles and `keptIn` |
| `browser.users.duplicate` | `{from, name}` | copies a closed profile (`"default"`: the main one) into a new one with its own ports; returns the profiles and `created` |

The settings keys, their values and defaults are listed by
`oxidefox-cli config keys`.

### Who may call what

Anything holding the token (a script, an MCP server, an agent) can call the
methods above; what each one may do decides what it gets. Levels, from the
least to the most guarded:

- **read**: returns a state, changes nothing;
- **change**: changes OxideFox's own state, undoable;
- **act**: does something visible on the PC or the network; called by an
  outside program (not the HUD), it waits until the user allows it in a
  small OxideFox window that names the method and, at most, a site or a
  name (never a path, a query, headers, a body or a conversation):
  `-32018` when refused, `-32015` after 60 s without an answer. Each
  decision goes to the agent log. With an installed Firefox instead of
  OxideFox's engine there is no HUD to ask, and the call goes on as before;
- **supervised**: acts on a page only as the user's per-site agent rules
  allow (`confirm_all` by default: the user approves every action);
- **hud**: needs the HUD's per-launch secret (`-32014` otherwise);
- **user**: the user's alone, refused to outside programs with `-32017`
  (OxideFox's own pages and settings may).

The daemon's own methods: `ping`, `health.status`, `capability.list`,
`capability.describe` and `traps.recent` read; `capability.ping`,
`traps.push`, `vault.upsert` and `vault.remove` change; `vault.search`
reads; `capability.execute` runs a module (m10, the agent pilot, is
supervised: it always uses the user's own rules, whatever the caller sends).

| Method | Level | Why |
|---|---|---|
| `browser.info` | read | versions and folders |
| `browser.config.get` | read | settings (never the AI key) |
| `browser.default.get` | read | default-browser state |
| `browser.update.get` | read | update state |
| `browser.backup.list` | read | backup names and sizes |
| `browser.links.check` | read | one-byte requests to public addresses only |
| `browser.extensions.info` | read | asks addons.mozilla.org |
| `browser.tor.get` | read | whether Tor Browser is installed |
| `browser.power.get` | read | battery state |
| `browser.download.hash` | read | the hash of a file the caller names (no content returned) |
| `browser.network.check` | read | TCP connections, nothing sent |
| `browser.presets.get` | read | preset values |
| `browser.agent.log.get` | read | what agents did |
| `browser.agent.status` | read | pending and blocked agents |
| `browser.dev.docker` | read | running containers |
| `browser.dev.git` | read | `git status` of a folder |
| `browser.dev.probe` | read | which local ports answer, and with what |
| `browser.dev.clone` | read | where a clone is |
| `browser.ai.get` | read | provider and model; the key is never returned |
| `browser.memory` | read | memory figures |
| `browser.disk` | read | free space |
| `browser.users.get` | read | profile names |
| `browser.config.set` | change | harmless settings only; protective ones are `user` (-32017) |
| `browser.agent.log` | change | adds a log line (typed text never stored) |
| `browser.backup.request` | change | queues a backup; `restore` is `user` (-32017) |
| `browser.update.cancel` | change | stops a download |
| `browser.users.create` | change | adds a profile and its shortcuts |
| `browser.users.duplicate` | change | copies a closed profile |
| `browser.restart` | act | restarts the engine, tabs restored |
| `browser.default.set` | act | opens Windows' default-apps dialog (the user still chooses) |
| `browser.folder.open` | act | shows the data folder or the log |
| `browser.page.open` | act | opens an engine page by name, from a fixed list |
| `browser.tor.open` | act | starts Tor Browser on an http(s) address, once a second at most |
| `browser.http.send` | act | a request with no cookies or session |
| `browser.ai.chat` | act | uses the AI session the user allowed (logged) |
| `browser.update.start` | act | downloads the latest release (checksum checked); `previous` is `user` (-32017) |
| `browser.users.open` | act | opens a profile window |
| `browser.agent.act` | supervised | every action goes through the per-site rules; default `confirm_all`: the user approves each one |
| `browser.agent.next` | hud | the HUD's side of agent supervision |
| `browser.agent.done` | hud | the HUD's side of agent supervision |
| `browser.agent.unblock` | hud | the user lets a blocked agent ask again |
| `browser.config.reset` | user | resets every setting |
| `browser.users.remove` | user | removes a profile |
| `browser.ai.key.set` | user | stores the AI key |
| `browser.ai.key.clear` | user | deletes the AI key |
| `browser.ai.allow` | user | lets the AI use the key |
| `browser.agent.log.clear` | user | an agent must not erase its own traces |

## Stability promise

Within `api_version` 1.x, existing methods keep their names, parameters and
result fields. Deprecations are announced in the
[CHANGELOG](../CHANGELOG.md) one minor release before removal.

## Agents on real tabs

`browser.agent.act` lets an agent (Claude Code, Codex, a script) read and act
on a real tab, with the user in control. The launcher queues the request;
the OxideFox HUD inside Gecko picks it up, and:

1. with `open`, opens that address in a new background tab, which becomes
   the agent's tab (later requests act on it; without one, on the active
   tab);
2. refuses at once, before anything reaches the page, when the tab is a
   bank, a payment service or a card form or wallet (the HUD's
   `agentForbidden`: the *Bank* container's sites and `PAYMENT_HOSTS`);
   the answer has `ok: false` and `refused: "bank"` or `"payment"`, and no
   setting or rule lifts it;
3. the first time this agent acts on a page, shows the m10 opt-in prompt in
   the page (the tab comes to the front);
4. captures the page's accessibility tree and runs m10 with the user's
   per-site `agent_permissions`, so `deny` and `read` sites refuse actions
   (the sidebar's "Only on the sites I allow" switch sets `"*": "deny"`
   and lists each allowed site by its exact host: agents act nowhere else);
5. shows the m10 confirmation prompt for a click on a destructive or paying
   control, typing into a secret field, any click or typing on a page
   suspected of prompt injection, and everything on `confirm_all` sites;
   the agent cannot pass `confirm` itself;
6. applies the allowed actions to the page (click, focus, scroll, type with
   `input`/`change` events, read the text of a node, secrets masked) and
   answers with the new compressed tree and its `fingerprint`. The page
   remembers what each typing replaced (in memory, never sent), so the
   sidebar's "Undo what agents typed here" can put it back; clicks cannot
   be undone.

Node ids (`n12`) come from the `tree` of the previous answer: send that
answer's `fingerprint` with the next actions, and if the page changed in
between, nothing is applied (`reason: "page_changed"`) and the fresh tree
comes back. Start with `{agent, actions: []}` to get the tree. Three denied
prompts in a row block the agent (`-32014`) until the user allows it again
in the sidebar. Every request is in the agent log (the site, never the
path, the query or the typed text).

```sh
curl -s http://127.0.0.1:9477/rpc -d '{"jsonrpc":"2.0","id":1,"method":"browser.agent.act","params":{"agent":"claude","open":"https://developer.mozilla.org/"}}'
```

Limits, honestly: an agent that also runs shell commands as the same user
can read the HUD's secret (it is in the engine's `distribution/policies.json`)
and the configuration file; this supervises what agents do through the
browser, it is not a sandbox. Pages may change between two requests; the
fingerprint catches it, but a page can also react to a click in ways the
tree did not show.

