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

| Code | Meaning |
|---|---|
| `-32700` | the message is not valid JSON or not a JSON-RPC request |
| `-32601` | unknown method (`unknown method '…'`), or unknown capability id (`slot not found`) |
| `-32602` | invalid parameters (the message says which) |
| `-32010` | the launcher could not save a setting or a file (`browser.*`) |
| `-32011` | Tor Browser is not installed, did not start, or was already opened less than a second ago (`browser.tor.open`) |
| `-32012` | the AI assistant has no provider or model yet, or may not use the stored API key (call `browser.ai.allow` after the user agreed) |
| `-32013` | the AI provider could not be reached or refused the request (the message gives its reason: key, model, rate limit…) |

## Methods

### Core

| Method | Params | Result |
|---|---|---|
| `ping` | — | `"pong"` |
| `health.status` | — | `daemon_up`, `version`, `api_version`, `port`, `capability_count`, `memory_mb`, `uptime_secs`, `transports`, `clients` (connections per framing since start), `requests_total`, `errors_total`, `open_connections`, `methods` (calls per method; at most 64 names, the rest under `other`) |
| `capability.list` | — | array of `{id, name, summary, keyboard_shortcut, target_files}` |
| `capability.describe` | `{id}` | the capability's description and parameters |
| `capability.ping` | `{id}` | a liveness answer from one capability |
| `capability.execute` | `{id, ...params}` | the capability's JSON result; deterministic and offline |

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

### Skills and prompts vault (m09)

| Method | Params | Result |
|---|---|---|
| `vault.upsert` | `{entry}` (an m02 `vaultEntry` works as is) | `{name, count, warnings}` |
| `vault.remove` | `{name}` | `{removed, count}` |
| `vault.search` | `{query, kind?, limit?, pinned?, recent?}` | ranked entries |

### Browser (only when the daemon runs inside the launcher)

| Method | Params | Result |
|---|---|---|
| `browser.info` | — | versions, engine (`engineAgeDays`: days since its build), folders, `safeMode`, `restartNeeded` |
| `browser.config.get` | — | `{config, keys, warnings, weakened, restartNeeded, history, …}`: every setting with its documentation, default and options; `weakened` lists the protections lowered below the defaults as `{key, cost}`; `history` lists the 15 latest saved changes (`"<UTC time> key: old -> new"`, newest first, from `config-history.txt` beside `config.json`) |
| `browser.config.set` | `{values: {key: value, …}}` | the new snapshot; invalid values are refused with `-32602` |
| `browser.config.reset` | — | the default snapshot |
| `browser.restart` | — | `{restarting: true}`; the launcher restarts the engine, tabs are restored |
| `browser.default.get` / `browser.default.set` | — | default-browser state / opens the system dialog |
| `browser.update.get` / `browser.update.start` | — | update state (`idle`, `checking`, `downloading` with `progress {received, total, percent}`, `ready` (with `waitingFor`: another open OxideFox profile that must close first, or `null`), `uptodate`, `cancelled`, `error`) and `history` (the last 10 events, newest first: checks, downloads, installs, failures) / start a check and download (resumes a partial one) |
| `browser.memory` | — | memory of the running browser: `{running, processes, bytes, measure, contentProcesses, largestContent}` (`"PSS"` on Linux, `"working set"` on Windows; `contentProcesses` counts the processes rendering pages, known on Linux, `largestContent` is the biggest one's bytes or `null`) |
| `browser.disk` | — | free space on the profile's disk: `{freeBytes, low, critical}` (under 1 GiB / 200 MiB; `freeBytes` is `null` when unknown) |
| `browser.update.cancel` | — | stops the download in progress, keeping the partial file for a later resume; `{cancelled}` |
| `browser.backup.list` | — | `{backups: [{name, label, taken, bytes}], pending, lastError}` (`lastError`: the last failed backup, until one succeeds) |
| `browser.backup.request` | `{action: "backup" \| "restore" \| "cancel", name?}` | the queued action, run at the next start |
| `browser.folder.open` | `{which: "data" \| "log" \| "bookmarks"}` | `{opened, path}`; `"bookmarks"` copies the profile's `bookmarks.html` (written at every exit) to the Downloads folder as `OxideFox-bookmarks-<date>.html` and opens that folder; `path` is the copy |
| `browser.presets.get` | — | `{ presets: [{ name, about, values }] }` — the settings presets (`daily`, `dev`, `paranoid`) with typed values, ready for `browser.config.set` |
| `browser.tor.get` / `browser.tor.open` | — / `{url?}` (`http://` or `https://` only) | `{found, path, download}` / `{opened, path}`: hands the page to the official Tor Browser, installed separately (`.onion` sites, anonymous visits); OxideFox never routes traffic through Tor itself |
| `browser.dev.docker` | — | `{available, containers: [{id, name, image, status, ports: [{host, container, proto}]}], message}`: running containers through the `docker` command, at most 3 s and 64 containers; Docker missing or stopped gives `available: false` and a `message`, never an error. The HUD adds the published TCP ports to the m13 server radar |
| `browser.dev.git` | `{path}` (absolute folder) | `{path, repo, branch, upstream, ahead, behind, changed, untracked, conflicts, files: [{state, path}], message}`: read-only `git status` (optional locks off), at most 3 s and 50 files; not a repository gives `repo: false` and a `message` |
| `browser.agent.log` | `{entry: {action, target?, status?, reason?, origin?, agent?, tab?, text?}}` | records one AI-agent action in `agent-log.jsonl` beside `config.json` (on this PC only); `text` is never stored, only `textLength`; returns the stored entry with its `time` (ms). The file rotates at 512 KiB to `agent-log.1.jsonl` |
| `browser.agent.log.get` / `browser.agent.log.clear` | `{limit?}` (default 100, at most 2000) / — | `{count, entries, file}`, newest first / `{removed}` |
| `browser.ai.get` | — | `{endpoint, model, host, local, keyStored, protection, allowedSeconds}`: the assistant's provider (config keys `ai_endpoint`, `ai_model`); `protection` is `"dpapi"` on Windows (the key file is encrypted for this Windows account) or `"file-permissions"`; the key itself is never returned by any method |
| `browser.ai.key.set` / `browser.ai.key.clear` | `{key}` / — | stores the API key in `ai-key.bin` beside `config.json` / deletes it and ends the session (`removed`); both return the `browser.ai.get` state |
| `browser.ai.allow` | `{minutes}` (1–480, `0` withdraws) | lets `browser.ai.chat` use the stored key for that long; the browser calls it only after the user agreed |
| `browser.ai.chat` | `{messages: [{role: "system" \| "user" \| "assistant", content}]}` (200,000 characters at most) | `{reply, model, promptTokens?, completionTokens?}`: an OpenAI-compatible `/chat/completions` request sent by the launcher through the system `curl` (the key goes to curl on its standard input); a local endpoint (`http://localhost…`) needs no key. Each request is written to the agent log (provider, size, model; never the content) |
| `browser.users.get` / `browser.users.create` / `browser.users.open` | — / `{name}` / `{name}` | OxideFox profiles (`users.create` also adds Start-menu and desktop shortcuts) |
| `browser.users.open` with `{name: "guest", guest: true}` | — | starts a guest session: a temporary profile deleted when its window closes |
| `browser.users.remove` | `{name}` | removes another profile (never the main or current one): shortcuts deleted, data moved to `removed-profiles/`; returns the profiles and `keptIn` |
| `browser.users.duplicate` | `{from, name}` | copies a closed profile (`"default"`: the main one) into a new one with its own ports; returns the profiles and `created` |

The settings keys, their values and defaults are listed by
`oxidefox-cli config keys`.

## Stability promise

Within `api_version` 1.x, existing methods keep their names, parameters and
result fields. Deprecations are announced in the
[CHANGELOG](../CHANGELOG.md) one minor release before removal.
