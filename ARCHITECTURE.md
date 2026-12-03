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
                          ↕  JSON-RPC (line-oriented TCP)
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

- `engine/prefs/oxidefox-hardened.js` applies
  60+ documented preferences: zero telemetry/studies/Pocket/ads, WebRender
  pinned to 120 Hz, WebGPU enabled, remote DevTools restricted to loopback.
- `engine/policies/policies.json` enforces enterprise anti-bloat policies.
- `engine/chrome/userChrome.css` and
  `engine/chrome/slots/m15-vertical-zen-chrome.css` provide the Obsidian /
  Rust Oxide industrial chrome.
- `scripts/launch-gecko.sh` generates a profile via the CLI and launches an
  isolated `--no-remote --profile` Firefox instance.

## Layer 2 — Privileged Browser HUD (`browser-ui/`)

A Gecko-compatible WebExtension plus a standalone workbench.

- `browser-ui/manifest.json` declares background, content script, devtools
  panel, sidebar, and keyboard commands.
- `browser-ui/src/core/` holds the shared engine:
  - `daemon-bridge.mjs` — transport-agnostic JSON-RPC client (WebSocket or
    in-process).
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
- `oxidefox-daemon` — a `std::net` TCP server with:
  - `CapabilityRegistry` — stores `Arc<dyn CapabilityHandler>` keyed by slot
    ID. The `CapabilityHandler` trait is `Send + Sync`.
  - `RingBuffer<T>` — a bounded, thread-safe buffer (`Arc<Mutex<...>>`) that
    guarantees a flat memory footprint.
  - `capabilities/m01_*.rs` … `m15_*.rs` — the 15 pre-wired slots, each
    answering `ping`, `describe`, and `execute_sample`.
- `oxidefox-cli` — `status`, `capabilities`, `profile-build`, and `serve`.

### The JSON-RPC contract

Requests and responses are single-line JSON documents:

```jsonc
// Request
{ "jsonrpc": "2.0", "id": 1, "method": "capability.execute", "params": { "id": "m01" } }

// Response
{ "jsonrpc": "2.0", "id": 1, "result": { "selector": "header.hero", "prompt": "…" } }
```

Methods: `ping`, `health.status`, `capability.list`, `capability.describe`,
`capability.ping`, `capability.execute`. Error codes follow JSON-RPC 2.0
(`-32700` parse error, `-32601` method not found, `-32602` invalid params).

## Layer 4 — AI Coding Agents

Agents consume the JSON-RPC surface. `m10` (Agent Tab Pilot) provides
token-scoped, opt-in tab automation with a 90%-compressed semantic
accessibility tree, so agents operate on a bounded, compressed view rather
than the raw DOM.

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
