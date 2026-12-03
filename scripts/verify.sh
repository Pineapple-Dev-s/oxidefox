#!/usr/bin/env bash
#
# verify.sh — the single source of truth for OxideFox health.
#
# Runs, in order:
#   1. Slot-boundary integrity check (node scripts/check-slot-boundaries.mjs)
#   2. JS / UI unit tests (node --test browser-ui/tests/*.test.mjs)
#   3. Rust workspace tests (cargo test --workspace --offline)
#   4. CLI smoke test (oxidefox profile-build, then cleanup)
#   5. Rust <-> UI parity (node scripts/parity.mjs against `oxidefox exec`)
#   6. Workbench static site build and link check (node scripts/build-site.mjs)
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
    RUST_ENV=(env PATH="/tmp/oxidefox-rust/bin:$PATH" RUSTFLAGS="-C link-self-contained=no -C linker-features=-lld")
  else
    fail "no cargo found and /tmp/oxidefox-rust shim is missing. See AGENTS.md."
    exit 1
  fi
fi

# --- 1. Slot boundaries -----------------------------------------------------
step "1/4  Slot-boundary integrity"
if command -v node >/dev/null 2>&1; then
  if node scripts/check-slot-boundaries.mjs; then pass "slot boundaries intact"; else fail "slot-boundary check failed"; fi
else
  fail "node not found (required for slot-boundary check)"
fi

# --- 2. JS / UI tests -------------------------------------------------------
step "2/4  JS / UI unit tests"
if command -v node >/dev/null 2>&1; then
  if node --test browser-ui/tests/*.test.mjs; then pass "JS / UI tests passed"; else fail "JS / UI tests failed"; fi
else
  fail "node not found (required for JS tests)"
fi

# --- 3. Rust workspace tests ------------------------------------------------
step "3/4  Rust workspace tests"
if "${RUST_ENV[@]}" cargo test --workspace --offline; then
  pass "Rust workspace tests passed"
else
  fail "Rust workspace tests failed"
fi

# --- 4. CLI smoke test ------------------------------------------------------
step "4/4  CLI profile-build smoke test"
PROFILE_DIR="/tmp/oxidefox-prof-test-$$"
if "${RUST_ENV[@]}" cargo run -q -p oxidefox-cli --offline -- profile-build "$PROFILE_DIR"; then
  if [[ -f "$PROFILE_DIR/user.js" && -f "$PROFILE_DIR/chrome/userChrome.css" && -f "$PROFILE_DIR/chrome/userContent.css" && -f "$PROFILE_DIR/policies.json" ]]; then
    pass "profile-build produced user.js, userChrome.css, userContent.css, policies.json"
  else
    fail "profile-build did not produce all expected files"
  fi
  rm -rf "$PROFILE_DIR"
else
  fail "CLI profile-build smoke test failed"
fi

# --- 5. Rust <-> UI parity --------------------------------------------------
step "parity  Rust daemon vs UI executeSample (scripts/parity.mjs)"
if "${RUST_ENV[@]}" cargo build -q -p oxidefox-cli --offline && node scripts/parity.mjs; then
  pass "Rust and UI slots return identical JSON"
else
  fail "Rust/UI parity check failed"
fi

# --- Static site build ------------------------------------------------------
step "site  Workbench static build + link check (scripts/build-site.mjs)"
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

echo
if [[ "$FAILED" -eq 0 ]]; then
  echo "VERIFY: PASS — all checks green."
  exit 0
else
  echo "VERIFY: FAIL — see the ✗ lines above."
  exit 1
fi
