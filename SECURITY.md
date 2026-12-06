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

## Hardening posture

- **Zero telemetry, zero studies, zero Pocket, zero ads** by policy.
- The daemon binds to the loopback interface only (`--bind` rejects any
  non-loopback address) and trusts no caller identity.
- Its WebSocket and HTTP endpoints refuse a non-loopback `Host` with `421`
  (DNS rebinding) and any `Origin` other than none, a `moz-extension://` /
  `chrome-extension://` origin, or one explicitly passed with
  `--allow-origin` with `403`, so a website you visit cannot drive the
  daemon. Messages are capped in size; malformed frames close the
  connection.
- The Remote Debugging Protocol only listens when the launcher passes
  `--start-debugger-server <port>`, and only on loopback
  (`devtools.debugger.force-local`). It is
  used once per launch to install the HUD.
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
- `policies.json` disables engine updates, telemetry, studies and network
  prediction. Safe Browsing stays on (local hash lists, no remote verdict
  on downloads); see [docs/PRIVACY.md](docs/PRIVACY.md) for every
  connection that remains.
- The workspace builds **offline** against the Rust standard library only,
  minimizing the supply-chain surface.

## Extension permissions

The built-in OxideFox extension (`browser-ui/manifest.json`) asks for what
its features use, and nothing else:

| Permission | Why |
|---|---|
| `<all_urls>` | the in-page HUD (Alt+K command bar, Alt+Click stealing, X-ray, error pipe) must run on any site the user opens; at the `extreme` memory level it is only injected on local origins, and elsewhere on demand when a command is run |
| `activeTab` | run a command on the current tab from the toolbar or a shortcut |
| `browserSettings` | the light/dark toggle for sites (`overrideContentColorScheme`) |
| `browsingData` | the "nuke this origin" command (cookies and storage of one site) |
| `clipboardWrite` | copy captures, prompts and reports from the HUD |
| `downloads` | save screenshots; recent downloads on the start page and the end-of-download notification |
| `menus` | the right-click entries (steal, extract, X-ray, close duplicates, "Search with") |
| `notifications` | tell the user a download finished while OxideFox was in the background |
| `storage` | captures, the m09 vault, the start page's pins and notes, settings handed over by the launcher (`storage.managed`) |
| `sessions` | "Recently closed" on the start page and restoring tabs after a restart |
| `tabs` | tab sleep, duplicate tabs, workspaces, the responsive wall |
| `topSites` | the start page's shortcuts |

The extension talks only to `https://api.github.com` (update check, once a
day at most) and to the local daemon on `127.0.0.1` (its CSP enforces both).

## Credentials

Never commit credentials, tokens, or private keys. The repository's CI and
local tooling require **no authentication** to build or test.
