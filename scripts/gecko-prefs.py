#!/usr/bin/env python3
"""Check that every Gecko pref OxideFox sets still exists in the engine.

Gecko silently ignores a pref it does not know: when Mozilla renames or
removes one, the setting OxideFox relies on simply stops working, with no
error anywhere. This script reads the prefs OxideFox writes
(``crates/oxidefox-cli/src/personalize.rs`` and ``personalize/*.rs`` outside their tests, and
``engine/prefs/oxidefox-hardened.js``) and looks each one up in a Gecko
source tree (the ``release`` branch of github.com/mozilla-firefox/firefox,
which is what the packager bundles):

- declared prefs: ``StaticPrefList.yaml``, ``all.js``, ``firefox.js`` and
  every other ``pref(...)`` defaults file;
- prefs read by name in the code (``"name"`` in C++, Rust, JS modules);
- prefs read through a prefix that code completes (listed in ``DYNAMIC``,
  each with the file that does it).

It checks the enterprise policies the same way: every policy name in
``engine/policies/policies.json`` must be one ``Policies.sys.mjs`` handles,
since Firefox ignores an unknown policy just as silently.

Usage: ``scripts/gecko-prefs.py <gecko-source-dir>``. Exits 1 and lists the
unknown prefs; ``OXIDEFOX_PREFS_REPORT=1`` also prints how each was found.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Prefs read through a prefix the code completes at run time:
# (prefix, file that holds the relative names, regex template for the rest).
DYNAMIC = [
    # UrlbarPrefs.sys.mjs lists its prefs relative to "browser.urlbar.".
    ("browser.urlbar.", "browser/components/urlbar/UrlbarPrefs.sys.mjs", r'["\']{rest}["\']'),
    # ActivityStream builds `feeds.${name}` from its feed list.
    (
        "browser.newtabpage.activity-stream.feeds.",
        "browser/extensions/newtab/lib/ActivityStream.sys.mjs",
        r'name:\s*"{rest}"',
    ),
    # ActivityStream's own prefs are relative to the branch.
    ("browser.newtabpage.activity-stream.", "browser/extensions/newtab", r'["\']{rest}["\']'),
    # nsIOService and ContentDispatchChooser read any external scheme.
    ("network.protocol-handler.external.", "netwerk/base/nsIOService.cpp", r"FORCE_EXTERNAL_PREF_PREFIX"),
    ("network.protocol-handler.warn-external.", "netwerk/base/nsIOService.cpp", r"protocol-handler"),
]

# Policies whose keys are add-on IDs or patterns, not settings names.
KEYED_BY_ID = {"ExtensionSettings"}

# OxideFox's own prefs (read by its engine script and HUD).
OWN = ("oxidefox.",)

SOURCE_SUFFIXES = (".js", ".mjs", ".cpp", ".h", ".rs", ".yaml", ".py", ".inc", ".idl", ".jsm")


def oxidefox_prefs() -> set[str]:
    """Every pref name OxideFox writes."""
    names: set[str] = set()
    # personalize.rs and its modules (personalize/*.rs), outside their tests.
    module = ROOT / "crates/oxidefox-cli/src/personalize"
    files = [module.with_suffix(".rs"), *sorted(p for p in module.glob("*.rs") if p.name != "tests.rs")]
    rust = "\n".join(f.read_text(encoding="utf-8").split("#[cfg(test)]")[0] for f in files)
    names |= set(
        re.findall(r'\(\s*"([a-z][a-zA-Z0-9_.\-]*\.[a-zA-Z0-9_.\-]+)",\s*(?:Pref::|s\(|[a-z_]+\()', rust)
    )
    hardened = (ROOT / "engine/prefs/oxidefox-hardened.js").read_text(encoding="utf-8")
    names |= set(re.findall(r'user_pref\("([^"]+)"', hardened))
    return {n for n in names if not n.startswith(OWN)}


def found_by_name(gecko: Path, names: set[str]) -> set[str]:
    """Names that appear quoted in the code or declared in StaticPrefList."""
    patterns = sorted({f'"{n}"' for n in names} | {f"- name: {n}" for n in names})
    pattern_file = Path(os.environ.get("TMPDIR", "/tmp")) / "oxidefox-pref-patterns.txt"
    pattern_file.write_text("\n".join(patterns) + "\n", encoding="utf-8")
    includes = [f"--include=*{s}" for s in SOURCE_SUFFIXES]
    out = subprocess.run(
        ["grep", "-rhoF", "-f", str(pattern_file), *includes, str(gecko)],
        capture_output=True,
        text=True,
        check=False,
    ).stdout
    hits = set()
    for line in out.splitlines():
        hits.add(line.removeprefix("- name: ").strip('"'))
    return hits & names


def found_dynamically(gecko: Path, name: str) -> str | None:
    """The DYNAMIC rule that covers `name`, if any."""
    for prefix, where, template in DYNAMIC:
        if not name.startswith(prefix):
            continue
        rest = re.escape(name[len(prefix):])
        regex = re.compile(template.format(rest=rest))
        target = gecko / where
        files = [target] if target.is_file() else [p for p in target.rglob("*") if p.suffix in (".mjs", ".js", ".cpp")]
        for path in files:
            try:
                if regex.search(path.read_text(encoding="utf-8", errors="replace")):
                    return f"{prefix}* ({path.relative_to(gecko)})"
            except OSError:
                continue
    return None


def unknown_policies(gecko: Path) -> tuple[int, list[str]]:
    """Policy names in policies.json that Policies.sys.mjs does not handle."""
    ours = json.loads((ROOT / "engine/policies/policies.json").read_text(encoding="utf-8"))["policies"]
    source = gecko / "browser/components/enterprisepolicies/Policies.sys.mjs"
    if not source.is_file():
        return len(ours), list(ours)
    text = source.read_text(encoding="utf-8")
    starts = [(m.group(1), m.start()) for m in re.finditer(r"^  ([A-Z][A-Za-z0-9]+): \{", text, re.M)]
    blocks = {name: text[start : (starts[i + 1][1] if i + 1 < len(starts) else len(text))] for i, (name, start) in enumerate(starts)}
    bad = []
    for name, value in ours.items():
        if name not in blocks:
            bad.append(name)
        elif isinstance(value, dict) and name not in KEYED_BY_ID:
            # A sub-setting the handler never reads is ignored just as quietly.
            # Read as `param.Key`, `"Key" in param`, or from a feature table
            # (`["Translations", [prefs], …]`, AIControls and GenerativeAI).
            bad += [f"{name}.{key}" for key in value if not re.search(rf"param\.{key}\b|\"{key}\" in param|\"{key}\",", blocks[name])]
    return len(ours), sorted(bad)


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.strip().splitlines()[-3])
        return 2
    gecko = Path(sys.argv[1])
    if not (gecko / "modules/libpref/init/StaticPrefList.yaml").is_file():
        print(f"gecko-prefs: {gecko} is not a Gecko source tree (no StaticPrefList.yaml)")
        return 2
    version_file = gecko / "browser/config/version.txt"
    version = version_file.read_text(encoding="utf-8").strip() if version_file.is_file() else "unknown"
    names = oxidefox_prefs()
    direct = found_by_name(gecko, names)
    unknown = []
    report = os.environ.get("OXIDEFOX_PREFS_REPORT") == "1"
    for name in sorted(names):
        if name in direct:
            if report:
                print(f"  ok  {name}")
            continue
        how = found_dynamically(gecko, name)
        if how:
            if report:
                print(f"  ok  {name}  via {how}")
            continue
        unknown.append(name)
    print(f"gecko-prefs: Gecko {version}: {len(names)} prefs checked, {len(unknown)} unknown")
    for name in unknown:
        print(f"  unknown: {name}")
    count, bad_policies = unknown_policies(gecko)
    print(f"gecko-prefs: {count} policies checked, {len(bad_policies)} unknown")
    for name in bad_policies:
        print(f"  unknown policy: {name}")
    if os.environ.get("GITHUB_ACTIONS") == "true":
        # One line on the run's page, without opening the log.
        level = "error" if unknown or bad_policies else "notice"
        missing = ", ".join(unknown + bad_policies)[:900]
        print(f"::{level} title=Gecko prefs::Gecko {version}: {len(names)} prefs and {count} policies checked, "
              f"{len(unknown) + len(bad_policies)} unknown{': ' + missing if missing else ''}")
    return 1 if unknown or bad_policies else 0


if __name__ == "__main__":
    sys.exit(main())
