#!/usr/bin/env bash
# mutate-all.sh — every mutation-testing pair of CI side by side, each in
# its own copy of the tree (scripts/mutate.mjs edits the module in place,
# and a test file may import several modules).
#
#   bash scripts/mutate-all.sh [jobs]
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
jobs=${1:-$(nproc 2>/dev/null || echo 4)}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# module test-file
pairs=(
  "guard-model guard"
  "container-model containers"
  "notes-model notes"
  "api-model api-sandbox"
  "macro-model macro"
  "ai-model ai"
  "form-model form"
  "snap-model snap"
  "snippet-model snippets"
  "json-diff-model json-diff"
  "data-export-model data-export"
  "usage-model usage"
  "confirm-model confirm"
  "annotate-model annotate"
  "offline-model offline"
  "agent-shots-model agent-shots"
  "device-model device"
  "reading-model reading"
  "power-model power"
  "download-model hud"
  "connections-model connections"
  "agent-act agent-act"
  "agent-sites-model agent-sites"
)

run_pair() {
  local module=$1 test=$2 copy
  copy="$work/$module"
  mkdir -p "$copy"
  # The files the browser-ui tests read (no build output, no history).
  (cd "$root" && git ls-files -z | tar --null -T - -cf -) | tar -xf - -C "$copy"
  if (cd "$copy" && node scripts/mutate.mjs "browser-ui/src/hud/$module.mjs" "browser-ui/tests/$test.test.mjs" --min-score 1) > "$work/$module.log" 2>&1; then
    echo "ok   $module ($(tail -1 "$work/$module.log"))"
  else
    echo "FAIL $module"
    cat "$work/$module.log"
    return 1
  fi
}
export -f run_pair
export root work

printf '%s\n' "${pairs[@]}" | xargs -P "$jobs" -L 1 bash -c 'run_pair "$0" "$1"'
