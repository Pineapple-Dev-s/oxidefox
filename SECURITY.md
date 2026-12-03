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
- `policies.json` disables update checks, safebrowsing, and network prediction.
- The workspace builds **offline** against the Rust standard library only,
  minimizing the supply-chain surface.

## Credentials

Never commit credentials, tokens, or private keys. The repository's CI and
local tooling require **no authentication** to build or test.
