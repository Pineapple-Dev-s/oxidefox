#!/usr/bin/env bash
# repro-check.sh — build the launcher twice, from two copies of the tree in
# different folders, the way a release is built (OXIDEFOX_RELEASE set, paths
# remapped, SOURCE_DATE_EPOCH from the commit), and fail unless both builds
# are byte-for-byte identical. Anyone can then rebuild a tag and compare
# with the published binaries.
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

sums=()
for copy in a b; do
  dir="$work/$copy/oxidefox"
  mkdir -p "$dir"
  git -C "$root" archive "$rev" | tar -x -C "$dir"
  (
    cd "$dir"
    OXIDEFOX_RELEASE="$tag" SOURCE_DATE_EPOCH="$epoch" CARGO_INCREMENTAL=0 \
      RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$dir=/build --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" \
      cargo build --release --offline --quiet -p oxidefox-cli
  )
  sums+=("$(cd "$dir/target/release" && sha256sum oxidefox oxidefox-browser)")
done

echo "${sums[0]}"
if [ "${sums[0]}" != "${sums[1]}" ]; then
  echo "::error::the two builds differ:"
  diff <(echo "${sums[0]}") <(echo "${sums[1]}") || true
  exit 1
fi
echo "reproducible: both builds are identical"
