#!/usr/bin/env bash
#
# bootstrap-rust.sh — install a real rustc + cargo (and, optionally, rustfmt)
# into /tmp/oxidefox-rust without touching static.rust-lang.org or crates.io.
#
# Usage:
#   bash scripts/bootstrap-rust.sh            # rustc + cargo (PyPI, ~15 s)
#   bash scripts/bootstrap-rust.sh --fmt      # also rustfmt (npm registry)
#
# The toolchain comes from the `rustc-bin` PyPI wheel. rustfmt is not part of
# that wheel, so `--fmt` fetches a prebuilt rustfmt and the matching
# `librustc_driver` from the npm registry and wraps them in a small launcher.
# Nothing is written inside the repository.

set -euo pipefail

PREFIX="${OXIDEFOX_RUST_PREFIX:-/tmp/oxidefox-rust}"
FMT_VERSION="${OXIDEFOX_RUSTFMT_VERSION:-1.99.0}"
WANT_FMT=0
for arg in "$@"; do
  case "$arg" in
    --fmt) WANT_FMT=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [[ ! -x "$PREFIX/bin/cargo" ]]; then
  echo "==> Installing rustc + cargo into $PREFIX (PyPI: rustc-bin)"
  python3 -m venv "$PREFIX"
  "$PREFIX/bin/pip" install -q rustc-bin
fi

if [[ "$WANT_FMT" -eq 1 && ! -x "$PREFIX/bin/rustfmt" ]]; then
  command -v npm >/dev/null 2>&1 || { echo "error: npm is required for --fmt" >&2; exit 1; }
  echo "==> Installing rustfmt $FMT_VERSION into $PREFIX (npm registry)"
  work="$(mktemp -d)"
  triple="x86_64-unknown-linux-gnu"
  (cd "$work" && npm pack --silent "@toolchain-bin/rustfmt-$FMT_VERSION-$triple" >/dev/null \
    && npm pack --silent "@toolchain-bin/rustc-$FMT_VERSION-$triple" >/dev/null)
  mkdir -p "$PREFIX/rustfmt/bin" "$PREFIX/rustfmt/lib" "$work/fmt" "$work/rustc"
  tar xzf "$work"/toolchain-bin-rustfmt-*.tgz -C "$work/fmt"
  tar xzf "$work"/toolchain-bin-rustc-*.tgz -C "$work/rustc"
  cp "$work"/fmt/package/rustfmt-preview/bin/rustfmt "$PREFIX/rustfmt/bin/rustfmt-real"
  cp "$work"/fmt/package/rustfmt-preview/bin/cargo-fmt "$PREFIX/bin/cargo-fmt"
  cp "$work"/rustc/package/rustc/lib/*.so* "$PREFIX/rustfmt/lib/"
  cat > "$PREFIX/bin/rustfmt" <<EOF
#!/bin/sh
LD_LIBRARY_PATH="$PREFIX/rustfmt/lib" exec "$PREFIX/rustfmt/bin/rustfmt-real" "\$@"
EOF
  chmod +x "$PREFIX/bin/rustfmt" "$PREFIX/bin/cargo-fmt" "$PREFIX/rustfmt/bin/rustfmt-real"
  rm -rf "$work"
fi

export PATH="$PREFIX/bin:$PATH"
export RUSTFLAGS="-C link-self-contained=no -C linker-features=-lld"
cargo --version
rustc --version
if [[ -x "$PREFIX/bin/rustfmt" ]]; then rustfmt --version; fi
echo
echo "Add this to your shell:"
echo "  export PATH=\"$PREFIX/bin:\$PATH\""
echo "  export RUSTFLAGS=\"-C link-self-contained=no -C linker-features=-lld\""
