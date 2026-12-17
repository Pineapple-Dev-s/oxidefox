# AGENTS.md — OxideFox Agent Contract

This file is the operating contract for AI agents working in this repository.
Read it before making any change. It exists so that many agents — and human
contributors — can work in parallel without colliding.

## ⚠️ Zero-network Rust bootstrap (read this first)

In sandboxed environments where `static.rust-lang.org` and `crates.io` are
unreachable, **do not** attempt `rustup` or any `crates.io` access. Install a
real `rustc` + `cargo` in **15 seconds** via PyPI instead:

```bash
python3 -m venv /tmp/oxidefox-rust && /tmp/oxidefox-rust/bin/pip install -q rustc-bin
export PATH="/tmp/oxidefox-rust/bin:$PATH"
export RUSTFLAGS="-C link-self-contained=no -C linker-features=-lld"
cargo --version && rustc --version
```

`scripts/verify.sh` and `scripts/launch-gecko.sh` auto-detect this shim when a
system `cargo` is absent, so you rarely need to set it up manually. On GitHub
Actions, a system `cargo` is already present and is used directly.

## Golden rules

1. **Zero external dependencies.** Rust crates use `std` only (empty
   `[dependencies]`, intra-workspace `path` deps allowed). UI code runs under
   `node --test` with **no `npm install`**. Never add a crates.io or npm
   dependency.
2. **Touch only your slot's files.** Each capability slot (`m01`–`m15`) owns a
   Rust module, a UI module, and a spec. Do not edit another slot or shared
   core files without a proposal.
3. **Keep `execute_sample` deterministic and offline.** Slot samples must not
   require network, a live daemon, or a clock.
4. **Keep the wire contract stable.** The JSON-RPC methods
   (`ping`, `health.status`, `capability.list`, `capability.describe`,
   `capability.ping`, `capability.execute`) and the typed structs in
   `oxidefox-protocol` are public API.
5. **Always verify before finishing.** Run `bash scripts/verify.sh`. It must be
   green. If you touched a slot, ensure the slot-boundary check still passes.

## Repository layout

```
crates/oxidefox-protocol/   zero-dep JSON / JSON-RPC + typed structs
crates/oxidefox-daemon/     std::net daemon (line TCP, WebSocket, HTTP) + 15 slots
crates/oxidefox-cli/        status / capabilities / profile-build / serve / call / install-addon / exec
browser-ui/                 Gecko WebExtension (HUD: src/hud/, sidebar/, devtools/) + workbench + 15 UI modules
engine/                     hardened Gecko prefs, policies, chrome CSS
docs/specs/                 m01.md … m15.md technical specifications
scripts/                    verify.sh, check-slot-boundaries.mjs, launch-gecko.sh
assets/brand/               hero banner, architecture diagram, logo (SVG)
```

## Adding or modifying a capability slot

1. Edit the slot's Rust module in
   `crates/oxidefox-daemon/src/capabilities/mXX_*.rs`.
2. Edit the slot's UI module in `browser-ui/src/capabilities/mXX-*/index.mjs`.
3. Edit `docs/specs/mXX.md`.
4. Ensure `crates/oxidefox-daemon/src/capabilities/mod.rs` declares the module
   and instantiates it in `all()`, and that
   `browser-ui/src/core/slot-registry.mjs` imports it.
5. Add a `#[cfg(test)]` module to the Rust file and/or a `test()` to the UI
   test suite.
6. Run `bash scripts/verify.sh`.

## Style

- Rust: `cargo fmt`, idiomatic `std`-only code, doc comments on public items.
- JS/ESM: modern ESM, JSDoc on exported functions, no build step.
- Comments and docs in **impeccable English**.

## Verification command

```bash
bash scripts/verify.sh
```

This runs the slot-boundary check, the JS/UI tests, the Rust workspace tests,
a CLI `profile-build` smoke test, Rust ↔ UI parity, the HUD ↔ daemon
WebSocket end-to-end check, a launcher dry run, the workbench build, and
`cargo fmt --check` — the exact same gate CI enforces.

## Running the browser

`scripts/launch-gecko.sh` runs the whole stack (profile, daemon, Gecko, HUD).
In a sandbox without Firefox, use `--dry-run`; `node scripts/hud-e2e.mjs`
exercises the HUD's daemon client against a real `oxidefox serve`.
