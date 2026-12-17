#!/usr/bin/env bash
# repro-check.sh — build the launcher twice, from two copies of the tree in
# different folders, the way a release is built (OXIDEFOX_RELEASE set, paths
# remapped, SOURCE_DATE_EPOCH from the commit), and fail unless both builds
# are byte-for-byte identical. Anyone can then rebuild a tag and compare
# with the published binaries. On Windows (Git Bash), the MSVC linker gets
# /Brepro, as in the release workflow: no build time in the executables.
#
#   bash scripts/repro-check.sh [tag-name]
#
# Or on two machines (CI on Windows: one build per job, under two minutes):
#
#   bash scripts/repro-check.sh --copy a out-a    # one build, kept in out-a
#   bash scripts/repro-check.sh --copy b out-b    # on another runner
#   bash scripts/repro-check.sh --compare out-a out-b
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
mode=both
case "${1:-}" in
  --copy) mode=copy; only=$2; keep=$3; shift 3 ;;
  --compare) mode=compare; left=$2; right=$3; shift 3 ;;
esac
tag=${1:-v0.0.0-repro}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
epoch=$(git -C "$root" log -1 --format=%ct)
# The working tree (tracked files, edits included), else HEAD.
rev=$(git -C "$root" stash create)
rev=${rev:-HEAD}

# Windows: .exe names, /Brepro, and the folders as rustc sees them (C:\...).
exe=""
link=""
native() { printf '%s' "$1"; }
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*)
    exe=".exe"
    # No Rich header either: it lists the tool versions of every object,
    # Windows SDK import libraries included, so two runner images with
    # two SDKs gave two header sizes (and shifted headers).
    link="-C link-arg=/Brepro -C link-arg=/EMITTOOLVERSIONINFO:NO"
    native() { cygpath -w "$1"; }
    ;;
esac

# Both builds side by side (each in its own folder and target): with LTO
# and one codegen unit, the end of a build uses one core.
build() {
  local dir="$work/$1/oxidefox"
  mkdir -p "$dir"
  git -C "$root" archive "$rev" | tar -x -C "$dir"
  (
    cd "$dir"
    OXIDEFOX_RELEASE="$tag" SOURCE_DATE_EPOCH="$epoch" CARGO_INCREMENTAL=0 \
      RUSTFLAGS="${RUSTFLAGS:-} $link --remap-path-prefix=$(native "$dir")=/build --remap-path-prefix=$(native "${CARGO_HOME:-$HOME/.cargo}")=/cargo" \
      cargo build --release --offline --quiet -p oxidefox-cli
  )
}
# Compare the executables of two folders and explain a difference.
compare() {
  local sums_a sums_b
  sums_a=$(cd "$1" && sha256sum "oxidefox$exe" "oxidefox-browser$exe")
  sums_b=$(cd "$2" && sha256sum "oxidefox$exe" "oxidefox-browser$exe")
  echo "$sums_a"
  if [ "$sums_a" != "$sums_b" ]; then
    echo "::error::the two builds differ:"
    diff <(echo "$sums_a") <(echo "$sums_b") || true
    # Where they differ (offset, then the two bytes in octal): a few bytes
    # near the start of a PE file is a time stamp, a long run is a path.
    local detail=""
    for bin in "oxidefox$exe" "oxidefox-browser$exe"; do
      echo "$bin: $(cmp -l "$1/$bin" "$2/$bin" | wc -l) bytes differ; first ones:"
      cmp -l "$1/$bin" "$2/$bin" | head -12 || true
      # The same, readable from the checks API (job logs may not be).
      # e_lfanew (offset 60): where the PE header starts, after the Rich header.
      detail="$detail $bin: $(cmp -l "$1/$bin" "$2/$bin" | wc -l | tr -d ' ') bytes differ, first at $(cmp -l "$1/$bin" "$2/$bin" | head -3 | awk '{printf "%s ", $1}')(sizes $(wc -c < "$1/$bin" | tr -d ' ')/$(wc -c < "$2/$bin" | tr -d ' '), PE header at $(od -An -tu4 -j60 -N4 "$1/$bin" | tr -d ' ')/$(od -An -tu4 -j60 -N4 "$2/$bin" | tr -d ' '));"
    done
    echo "::error title=Reproducible build details::$detail"
    exit 1
  fi
  echo "reproducible: both builds are identical"
}

case "$mode" in
  copy)
    build "$only"
    mkdir -p "$keep"
    cp "$work/$only/oxidefox/target/release/oxidefox$exe" "$work/$only/oxidefox/target/release/oxidefox-browser$exe" "$keep/"
    (cd "$keep" && sha256sum "oxidefox$exe" "oxidefox-browser$exe")
    ;;
  compare)
    compare "$left" "$right"
    ;;
  both)
    build a &
    first=$!
    build b
    wait "$first"
    compare "$work/a/oxidefox/target/release" "$work/b/oxidefox/target/release"
    ;;
esac
