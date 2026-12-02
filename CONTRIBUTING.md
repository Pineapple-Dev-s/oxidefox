# Contributing to OxideFox

OxideFox is built for **humans and an agent swarm, in parallel**. The design
goal is that anyone — person or agent — can ship real work on a capability
slot without ever colliding with another contributor. This document explains
how.

## The Zero-Conflict Slot Model

OxideFox ships **15 capability slots** (`m01`–`m15`). Each slot owns a strict,
non-overlapping set of files on the Rust side, the UI side, and in `docs/specs/`.

```
crates/oxidefox-daemon/src/capabilities/m01_element_stealer.rs   ← Rust
browser-ui/src/capabilities/m01-element-stealer/index.mjs          ← UI
docs/specs/m01.md                                                  ← spec
```

The rule is simple:

> **Touch only the files your slot declares.** Do not edit another slot's
> Rust module, UI module, or spec. Do not edit shared core files
> (`slot-registry.mjs`, `CapabilityRegistry`, `lib.rs`) without a proposal.

CI enforces this with `scripts/check-slot-boundaries.mjs`. A PR that breaks a
boundary fails verification.

## New contributor flow (5 minutes)

1. Pick an unclaimed slot from the table in the [README](README.md), or open a
   [capability proposal](.github/ISSUE_TEMPLATE/capability_proposal.yml).
2. Claim it in the matching issue (`[m01]` … `[m15]`).
3. Work only inside your slot's **Allowed Files**.
4. Run `bash scripts/verify.sh`. It must be green.
5. Open a PR referencing your issue with `Closes #<number>`.

## Coexisting with AI agents

Agents work on the same slots using the same contracts. To avoid churn:

- Claim the slot in the issue before starting.
- Keep `execute_sample` deterministic and offline.
- Do not introduce external dependencies. Rust crates use `std` only; UI code
  uses `node --test` with no `npm install`.

## Development environment

```bash
# Rust (zero network, < 1s):
cargo test --workspace --offline

# JS / UI (zero network, < 1s):
node --test browser-ui/tests/*.test.mjs

# Everything, the same command CI runs:
bash scripts/verify.sh
```

No `npm install` is required. No `crates.io` access is required.

## Commit & PR guidelines

- Commits are concise and describe *what changed and why*.
- One logical change per PR. A slot-boundary PR that touches one slot is ideal.
- Link the issue you are closing.
- Never merge a PR whose `scripts/verify.sh` is not green.

## Code of Conduct

By participating you agree to uphold the [Code of Conduct](CODE_OF_CONDUCT.md).
