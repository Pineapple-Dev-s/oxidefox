#!/usr/bin/env bash
# repro-check.sh — build the launcher twice, from two copies of the tree in
# different folders, the way a release is built (OXIDEFOX_RELEASE set, paths
# remapped, SOURCE_DATE_EPOCH from the commit), and fail unless both builds
# are byte-for-byte identical. Anyone can then rebuild a tag and compare
# with the published binaries. On Windows (Git Bash), the MSVC linker gets
# /Brepro, as in the release workflow: no build time in the executables.
#
#   bash scripts/repro-check.sh [tag-name]
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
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
    link="-C link-arg=/Brepro"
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
build a &
first=$!
build b
wait "$first"
sums=()
for copy in a b; do
  sums+=("$(cd "$work/$copy/oxidefox/target/release" && sha256sum "oxidefox$exe" "oxidefox-browser$exe")")
done

echo "${sums[0]}"
if [ "${sums[0]}" != "${sums[1]}" ]; then
  echo "::error::the two builds differ:"
  diff <(echo "${sums[0]}") <(echo "${sums[1]}") || true
  # Where they differ (offset, then the two bytes in octal): a few bytes
  # near the start of a PE file is a time stamp, a long run is a path.
  for bin in "oxidefox$exe" "oxidefox-browser$exe"; do
    echo "$bin: $(cmp -l "$work/a/oxidefox/target/release/$bin" "$work/b/oxidefox/target/release/$bin" | wc -l) bytes differ; first ones:"
    cmp -l "$work/a/oxidefox/target/release/$bin" "$work/b/oxidefox/target/release/$bin" | head -12 || true
  done
  exit 1
fi
echo "reproducible: both builds are identical"
