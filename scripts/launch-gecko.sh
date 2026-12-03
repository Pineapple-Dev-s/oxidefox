#!/usr/bin/env bash
#
# launch-gecko.sh — run the whole OxideFox browser:
#
#   1. builds the `oxidefox` CLI (offline, std-only);
#   2. generates a hardened, isolated profile (`oxidefox profile-build`):
#      user.js, userChrome.css + m15 rail, userContent.css, policies, and a
#      proxy file that side-loads the HUD extension from browser-ui/;
#   3. starts the Rust daemon on 127.0.0.1:<daemon-port> (line protocol,
#      WebSocket and HTTP) unless one is already answering there;
#   4. launches Gecko with `--no-remote --profile` (never your default
#      profile) and a Remote Debugging Protocol server on <rdp-port>
#      (loopback-only via the devtools.debugger.force-local pref);
#   5. installs the HUD as a temporary add-on over RDP, which works on every
#      Firefox channel (release builds refuse unsigned side-loaded add-ons);
#   6. waits for the browser, then stops the daemon it started.
#
# Usage:
#   scripts/launch-gecko.sh [options] [-- extra firefox args]
#
# Options:
#   --binary <path>        Gecko binary (default: $OXIDEFOX_GECKO_BINARY, then
#                          firefox-developer-edition, firefox-nightly, firefox)
#   --profile-dir <dir>    profile location (default: .oxidefox-profile/)
#   --daemon-port <n>      daemon port (default 9477)
#   --rdp-port <n>         Remote Debugging Protocol port (default 9478)
#   --install-policies     also copy distribution/policies.json next to the
#                          binary (Firefox reads policies only from its install
#                          directory; needs write access there)
#   --no-daemon            do not start the daemon (the HUD then runs every
#                          slot in-process and retries the daemon in the
#                          background)
#   --no-addon             skip the RDP temporary install
#   --dry-run              print what would run, then exit
#   -h, --help             this help

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# A release archive ships this script next to a prebuilt `oxidefox` and
# browser-ui/; a checkout keeps it in scripts/ and builds the CLI.
if [[ -x "$SCRIPT_DIR/oxidefox" && -f "$SCRIPT_DIR/browser-ui/manifest.json" ]]; then
  RELEASE=1
  ROOT_DIR="$SCRIPT_DIR"
else
  RELEASE=0
  ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
fi
PROFILE_DIR="${OXIDEFOX_PROFILE_DIR:-$ROOT_DIR/.oxidefox-profile}"
[[ "$RELEASE" -eq 0 ]] || PROFILE_DIR="${OXIDEFOX_PROFILE_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/oxidefox/profile}"
BINARY="${OXIDEFOX_GECKO_BINARY:-}"
DAEMON_PORT="${OXIDEFOX_DAEMON_PORT:-9477}"
RDP_PORT="${OXIDEFOX_RDP_PORT:-9478}"
INSTALL_POLICIES=0
START_DAEMON=1
INSTALL_ADDON=1
DRY_RUN=0
EXTRA=()

usage() { sed -n '3,/^$/s/^# \{0,1\}//p' "${BASH_SOURCE[0]}"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --binary) BINARY="$2"; shift 2 ;;
    --profile-dir) PROFILE_DIR="$2"; shift 2 ;;
    --daemon-port) DAEMON_PORT="$2"; shift 2 ;;
    --rdp-port) RDP_PORT="$2"; shift 2 ;;
    --port) echo "note: --port is now --daemon-port" >&2; DAEMON_PORT="$2"; shift 2 ;;
    --install-policies) INSTALL_POLICIES=1; shift ;;
    --no-daemon) START_DAEMON=0; shift ;;
    --no-addon) INSTALL_ADDON=0; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; EXTRA=("$@"); break ;;
    *) echo "unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
done

for port in "$DAEMON_PORT" "$RDP_PORT"; do
  [[ "$port" =~ ^[0-9]+$ && "$port" -ge 1 && "$port" -le 65535 ]] || { echo "error: invalid port '$port'" >&2; exit 2; }
done
[[ "$DAEMON_PORT" != "$RDP_PORT" ]] || { echo "error: the daemon and RDP ports must differ" >&2; exit 2; }

# --- Gecko binary ---------------------------------------------------------------
if [[ -z "$BINARY" ]]; then
  for candidate in firefox-developer-edition firefox-nightly firefox-esr firefox \
    "/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox" \
    "/Applications/Firefox Nightly.app/Contents/MacOS/firefox" \
    "/Applications/Firefox.app/Contents/MacOS/firefox"; do
    if command -v "$candidate" >/dev/null 2>&1 || [[ -x "$candidate" ]]; then BINARY="$candidate"; break; fi
  done
fi
if [[ -z "$BINARY" ]]; then
  echo "error: no Firefox found. Install Firefox (Developer Edition recommended) or pass --binary." >&2
  [[ "$DRY_RUN" -eq 1 ]] || exit 1
  BINARY=firefox
fi

# --- Rust toolchain (system cargo, else the zero-network shim) -------------------
if [[ "$RELEASE" -eq 0 ]] && ! command -v cargo >/dev/null 2>&1; then
  if [[ -x /tmp/oxidefox-rust/bin/cargo ]]; then
    export PATH="/tmp/oxidefox-rust/bin:$PATH"
    export RUSTFLAGS="-C link-self-contained=no -C linker-features=-lld"
  else
    echo "error: cargo not found. Run: bash scripts/bootstrap-rust.sh (see AGENTS.md)." >&2
    exit 1
  fi
fi

if [[ "$RELEASE" -eq 1 ]]; then OXIDEFOX="$ROOT_DIR/oxidefox"; else OXIDEFOX="$ROOT_DIR/target/debug/oxidefox"; fi
FIREFOX_CMD=("$BINARY" --no-remote --profile "$PROFILE_DIR" --start-debugger-server "$RDP_PORT" ${EXTRA[@]+"${EXTRA[@]}"})

if [[ "$DRY_RUN" -eq 1 ]]; then
  [[ "$RELEASE" -eq 1 ]] || echo "cargo build -q -p oxidefox-cli --offline"
  echo "$OXIDEFOX profile-build $PROFILE_DIR --extension $ROOT_DIR/browser-ui --daemon-port $DAEMON_PORT --rdp-port $RDP_PORT"
  [[ "$START_DAEMON" -eq 0 ]] || echo "$OXIDEFOX serve --port $DAEMON_PORT &"
  echo "${FIREFOX_CMD[*]} &"
  [[ "$INSTALL_ADDON" -eq 0 ]] || echo "$OXIDEFOX install-addon $ROOT_DIR/browser-ui --rdp-port $RDP_PORT --wait 30"
  exit 0
fi

if [[ "$RELEASE" -eq 0 ]]; then
  echo "==> Building the oxidefox CLI (offline)"
  (cd "$ROOT_DIR" && cargo build -q -p oxidefox-cli --offline)
fi

echo "==> Generating the hardened profile at $PROFILE_DIR"
"$OXIDEFOX" profile-build "$PROFILE_DIR" --extension "$ROOT_DIR/browser-ui" \
  --daemon-port "$DAEMON_PORT" --rdp-port "$RDP_PORT"

if [[ "$INSTALL_POLICIES" -eq 1 ]]; then
  BIN_PATH="$(command -v "$BINARY" || echo "$BINARY")"
  INSTALL_DIR="$(dirname "$(readlink -f "$BIN_PATH" 2>/dev/null || echo "$BIN_PATH")")"
  echo "==> Installing enterprise policies into $INSTALL_DIR/distribution/"
  mkdir -p "$INSTALL_DIR/distribution"
  cp "$PROFILE_DIR/distribution/policies.json" "$INSTALL_DIR/distribution/policies.json"
fi

DAEMON_PID=""
FIREFOX_PID=""
cleanup() {
  [[ -z "$FIREFOX_PID" ]] || kill "$FIREFOX_PID" 2>/dev/null || true
  if [[ -n "$DAEMON_PID" ]]; then
    kill "$DAEMON_PID" 2>/dev/null || true
    wait "$DAEMON_PID" 2>/dev/null || true
    echo "==> Daemon stopped"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [[ "$START_DAEMON" -eq 1 ]]; then
  if "$OXIDEFOX" call ping --port "$DAEMON_PORT" >/dev/null 2>&1; then
    echo "==> Reusing the daemon already answering on 127.0.0.1:$DAEMON_PORT"
  else
    echo "==> Starting the daemon on 127.0.0.1:$DAEMON_PORT"
    "$OXIDEFOX" serve --port "$DAEMON_PORT" &
    DAEMON_PID=$!
    "$OXIDEFOX" call ping --port "$DAEMON_PORT" --wait 5 >/dev/null \
      || { echo "error: the daemon did not come up on port $DAEMON_PORT" >&2; exit 1; }
  fi
fi

echo "==> Launching $BINARY (RDP on 127.0.0.1:$RDP_PORT)"
"${FIREFOX_CMD[@]}" &
FIREFOX_PID=$!

if [[ "$INSTALL_ADDON" -eq 1 ]]; then
  echo "==> Installing the HUD over RDP"
  if ! "$OXIDEFOX" install-addon "$ROOT_DIR/browser-ui" --rdp-port "$RDP_PORT" --wait 30; then
    echo "warning: temporary install failed. On Developer Edition, Nightly or ESR the" >&2
    echo "         side-loaded proxy file still loads the HUD; on release Firefox open" >&2
    echo "         about:debugging#/runtime/this-firefox and load browser-ui/manifest.json." >&2
  fi
fi

echo "==> OxideFox is running. Alt+K: command bar · Alt+Shift+H: HUD sidebar · Ctrl/Cmd+K on localhost."
set +e
wait "$FIREFOX_PID"
STATUS=$?
FIREFOX_PID=""
exit "$STATUS"
