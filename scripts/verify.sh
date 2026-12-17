#!/usr/bin/env bash
#
# verify.sh — the single source of truth for OxideFox health.
#
# Runs, in order:
#   1. Slot-boundary integrity check (node scripts/check-slot-boundaries.mjs)
#      and the JS lint (node scripts/lint-js.mjs)
#   2. JS / UI unit tests (node --test browser-ui/tests/*.test.mjs)
#   3. Rust workspace tests (cargo test --workspace --offline)
#   4. CLI smoke test (oxidefox profile-build, then cleanup)
#   5. Rust <-> UI parity (node scripts/parity.mjs against `oxidefox exec`)
#   6. HUD <-> daemon end to end over a real WebSocket (scripts/hud-e2e.mjs)
#   7. Launcher dry run (scripts/launch-gecko.sh --dry-run)
#   8. Workbench static site build and link check (node scripts/build-site.mjs)
#
# On machines without a system Rust toolchain, this script transparently uses
# the zero-network /tmp/oxidefox-rust shim documented in AGENTS.md.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FAILED=0

step() { echo; echo "==> $*"; }
pass() { echo "    ✓ $*"; }
fail() { echo "    ✗ $*"; FAILED=1; }

# --- Resolve a Rust toolchain (system cargo, else the /tmp shim). -----------
RUST_ENV=()
if command -v cargo >/dev/null 2>&1; then
  pass "system cargo detected: $(cargo --version)"
  RUST_ENV=(env)
else
  if [[ -x /tmp/oxidefox-rust/bin/cargo ]]; then
    pass "using zero-network Rust shim at /tmp/oxidefox-rust/bin"
    # The doc-tests link too: rustdoc needs the same flags.
    RUST_ENV=(env PATH="/tmp/oxidefox-rust/bin:$PATH" RUSTFLAGS="-C link-self-contained=no -C linker-features=-lld" RUSTDOCFLAGS="-C link-self-contained=no -C linker-features=-lld")
  else
    fail "no cargo found and /tmp/oxidefox-rust shim is missing. See AGENTS.md."
    exit 1
  fi
fi

# --- 1. Slot boundaries -----------------------------------------------------
step "1/8  Slot-boundary integrity"
if command -v node >/dev/null 2>&1; then
  if node scripts/check-slot-boundaries.mjs; then pass "slot boundaries intact"; else fail "slot-boundary check failed"; fi
  if node scripts/lint-js.mjs; then pass "JS lint clean (JSDoc on exports, no eval, no HTML injection)"; else fail "JS lint failed (node scripts/lint-js.mjs)"; fi
  # The real-browser script runs only in CI: at least make sure it loads
  # (a module-level error would otherwise surface there first).
  e2e_status=0; e2e_usage=$(node scripts/browser-e2e.mjs 2>&1) || e2e_status=$?
  if [ "$e2e_status" = 2 ] && grep -q "^usage: browser-e2e.mjs" <<<"$e2e_usage"; then pass "browser-e2e.mjs loads (usage on no arguments)"; else fail "browser-e2e.mjs does not load: $e2e_usage"; fi
else
  fail "node not found (required for slot-boundary check)"
fi
# L04: no third-party crate (cargo audit has nothing to scan); a new one
# must be a decision, so any registry or git source in Cargo.lock fails here.
if grep -q '^source = ' Cargo.lock; then fail "Cargo.lock has a third-party crate: $(grep -B2 '^source = ' Cargo.lock | grep '^name' | tr '\n' ' ')"; else pass "Cargo.lock: workspace crates only"; fi
# The logo SVGs are written by scripts/brand.py: a hand edit drifts.
if command -v python3 >/dev/null 2>&1; then
  if python3 scripts/brand.py --check; then pass "logo files match scripts/brand.py"; else fail "logo files stale (python3 scripts/brand.py)"; fi
fi

# --- 2. JS / UI tests -------------------------------------------------------
step "2/8  JS / UI unit tests"
if command -v node >/dev/null 2>&1; then
  if node --test browser-ui/tests/*.test.mjs; then pass "JS / UI tests passed"; else fail "JS / UI tests failed"; fi
else
  fail "node not found (required for JS tests)"
fi

# --- 3. Rust workspace tests ------------------------------------------------
step "3/8  Rust workspace tests"
if "${RUST_ENV[@]}" cargo test --workspace --offline; then
  pass "Rust workspace tests passed"
else
  fail "Rust workspace tests failed"
fi

# --- 4. CLI smoke test ------------------------------------------------------
step "4/8  CLI profile-build smoke test"
PROFILE_DIR="/tmp/oxidefox-prof-test-$$"
if "${RUST_ENV[@]}" cargo run -q -p oxidefox-cli --offline -- profile-build "$PROFILE_DIR" >/dev/null; then
  if [[ -f "$PROFILE_DIR/user.js" && -f "$PROFILE_DIR/chrome/userChrome.css" && -f "$PROFILE_DIR/chrome/userContent.css" \
     && -f "$PROFILE_DIR/distribution/policies.json" && -f "$PROFILE_DIR/oxidefox-profile.json" \
     && -f "$PROFILE_DIR/extensions/oxidefox@oxidefox.dev" ]]; then
    pass "profile-build produced user.js, userChrome.css, userContent.css, distribution/policies.json, the HUD proxy"
  else
    fail "profile-build did not produce all expected files"
  fi
  rm -rf "$PROFILE_DIR"
else
  fail "CLI profile-build smoke test failed"
fi

# --- 5. Rust <-> UI parity --------------------------------------------------
step "5/8  parity: Rust daemon vs UI executeSample (scripts/parity.mjs)"
if "${RUST_ENV[@]}" cargo build -q -p oxidefox-cli --offline && node scripts/parity.mjs; then
  pass "Rust and UI slots return identical JSON"
else
  fail "Rust/UI parity check failed"
fi

# --- HUD <-> daemon end to end ----------------------------------------------
step "6/8  e2e: HUD daemon client <-> oxidefox serve over WebSocket (scripts/hud-e2e.mjs)"
if node scripts/hud-e2e.mjs; then
  pass "the HUD reaches the Rust daemon; origin and host guards hold"
else
  fail "HUD <-> daemon end-to-end check failed"
fi

# --- Launcher ---------------------------------------------------------------
step "7/8  launch: scripts/launch-gecko.sh --dry-run"
if bash -n scripts/launch-gecko.sh && bash scripts/launch-gecko.sh --dry-run --binary firefox >/dev/null 2>&1; then
  pass "launcher parses and plans profile-build, serve, Gecko, install-addon"
else
  fail "launcher dry run failed"
fi

# --- Static site build ------------------------------------------------------
step "8/8  site: Workbench static build + link check (scripts/build-site.mjs)"
if node scripts/build-site.mjs --out target/site-verify; then
  pass "workbench site builds and every relative link resolves"
  rm -rf target/site-verify
else
  fail "workbench site build failed"
fi

# --- Formatting check ------------------------------------------------------
# Optional locally (the PyPI shim ships no rustfmt; see scripts/bootstrap-rust.sh
# --fmt), mandatory when OXIDEFOX_REQUIRE_FMT=1 (CI sets it).
if "${RUST_ENV[@]}" cargo fmt --version >/dev/null 2>&1; then
  step "fmt  cargo fmt --check"
  if "${RUST_ENV[@]}" cargo fmt --check; then pass "rustfmt clean"; else fail "rustfmt reported formatting differences (run: cargo fmt)"; fi
elif [[ "${OXIDEFOX_REQUIRE_FMT:-0}" == "1" ]]; then
  step "fmt  cargo fmt --check"
  fail "rustfmt is required (OXIDEFOX_REQUIRE_FMT=1) but not installed"
else
  echo; echo "    - rustfmt not installed; skipping format check (bash scripts/bootstrap-rust.sh --fmt)"
fi

# --- Spelling (optional locally) ---------------------------------------------
# The same files as CI's codespell step, so a typo fails here first. Uses
# `codespell` from PATH or $CODESPELL (e.g. a virtualenv's).
CODESPELL="${CODESPELL:-$(command -v codespell || true)}"
if [[ -n "$CODESPELL" && -x "$CODESPELL" ]]; then
  step "spell  codespell (English documentation)"
  if "$CODESPELL" README.md ARCHITECTURE.md AGENTS.md CONTRIBUTING.md SECURITY.md CHANGELOG.md docs engine; then pass "codespell clean"; else fail "codespell found misspellings (see above)"; fi
else
  echo; echo "    - codespell not installed; skipping the spelling check (pipx install codespell)"
fi

echo
if [[ "$FAILED" -eq 0 ]]; then
  echo "VERIFY: PASS — all checks green."
  exit 0
else
  echo "VERIFY: FAIL — see the ✗ lines above."
  exit 1
fi
