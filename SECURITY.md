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
- The daemon binds to the loopback interface and speaks a line-oriented
  JSON-RPC protocol with no implicit trust of caller identity.
- DevTools remote is enabled **only on `127.0.0.1`**.
- `policies.json` disables update checks, safebrowsing, and network prediction.
- The workspace builds **offline** against the Rust standard library only,
  minimizing the supply-chain surface.

## Credentials

Never commit credentials, tokens, or private keys. The repository's CI and
local tooling require **no authentication** to build or test.
