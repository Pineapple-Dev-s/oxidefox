"""Build OxideFox's own Gecko from Mozilla's release source.

Usage: python3 scripts/engine-build.py --version 162.0.1 [--work DIR] [--out DIR]
       python3 scripts/engine-build.py --version 162.0.1 --prepare-only

Steps: download firefox-<version>.source.tar.xz from archive.mozilla.org and
check its SHA-256 against Mozilla's SHA256SUMS; add OxideFox's branding
(browser/branding/oxidefox, made from Mozilla's "unofficial" one with
OxideFox's name and icons); copy engine/build/mozconfig; `./mach build` (which
fetches Mozilla's pinned toolchains), `./mach package`. The result is a normal Gecko archive
(firefox/application.ini…) that scripts/package-browser.py takes with
--gecko-archive. ENGINE-BUILD.txt records the source, its hash and the
mozconfig.

The build is long (2–3 hours on a 4-core CI runner) and needs about 40 GB
of disk. It does not replace Mozilla's PGO/LTO-optimised build in the
releases until it has proven as fast and as light (see docs/ENGINE.md).
"""

import argparse
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARCHIVE = "https://archive.mozilla.org/pub/firefox/releases"
BRAND = "OxideFox"
# Branding icons Mozilla's "unofficial" folder holds, and the OxideFox
# picture (engine/branding) each one is made from.
ICONS = {
    "default16.png": "oxidefox-16.png",
    "default22.png": "oxidefox-24.png",
    "default24.png": "oxidefox-24.png",
    "default32.png": "oxidefox-32.png",
    "default48.png": "oxidefox-48.png",
    "default64.png": "oxidefox-64.png",
    "default128.png": "oxidefox-128.png",
    "default256.png": "oxidefox-256.png",
    "firefox.ico": "oxidefox.ico",
    "firefox64.ico": "oxidefox.ico",
    "document.ico": "oxidefox.ico",
    "firefox.icns": "oxidefox.icns",
    "content/about-logo.png": "oxidefox-256.png",
    "content/about-logo@2x.png": "oxidefox-512.png",
    "content/about-logo.svg": "oxidefox.svg",
    "PrivateBrowsing_70.png": "oxidefox-64.png",
    "PrivateBrowsing_150.png": "oxidefox-128.png",
    "VisualElements_70.png": "oxidefox-64.png",
    "VisualElements_150.png": "oxidefox-128.png",
}


def log(message: str) -> None:
    print(f"engine-build: {message}", flush=True)


def fetch(url: str, dest: Path) -> None:
    log(f"downloading {url}")
    with urllib.request.urlopen(url, timeout=900) as response, open(dest, "wb") as out:
        shutil.copyfileobj(response, out, length=1 << 20)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def expected_sha256(version: str, name: str) -> str:
    """The source archive's hash from Mozilla's signed-off SHA256SUMS."""
    with urllib.request.urlopen(f"{ARCHIVE}/{version}/SHA256SUMS", timeout=120) as response:
        for line in response.read().decode().splitlines():
            parts = line.split()
            if len(parts) == 2 and parts[1] == f"source/{name}":
                return parts[0]
    raise SystemExit(f"{name} is not listed in Mozilla's SHA256SUMS for {version}")


def get_source(version: str, work: Path) -> tuple[Path, str]:
    name = f"firefox-{version}.source.tar.xz"
    archive = work / name
    want = expected_sha256(version, name)
    if not archive.exists() or sha256(archive) != want:
        fetch(f"{ARCHIVE}/{version}/source/{name}", archive)
    got = sha256(archive)
    if got != want:
        raise SystemExit(f"{name}: SHA-256 {got}, Mozilla says {want}")
    log(f"source verified: {name} {got}")
    src = work / f"firefox-{version}"
    if not (src / "mach").exists():
        log("extracting the source")
        with tarfile.open(archive) as t:
            t.extractall(work, filter="tar") if sys.version_info >= (3, 12) else t.extractall(work)
    if not (src / "mach").exists():
        raise SystemExit(f"{src} has no mach after extraction")
    return src, got


def brand(src: Path) -> int:
    """Create browser/branding/oxidefox from the unofficial branding."""
    base = src / "browser/branding/unofficial"
    dest = src / "browser/branding/oxidefox"
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(base, dest)
    art = ROOT / "engine/branding"
    replaced = 0
    for target, source in ICONS.items():
        path = dest / target
        if path.exists() and (art / source).exists():
            shutil.copyfile(art / source, path)
            replaced += 1
    for ftl in dest.glob("locales/en-US/brand.ftl"):
        lines = []
        for line in ftl.read_text(encoding="utf-8").splitlines():
            for key in ("-brand-shorter-name", "-brand-short-name", "-brand-shortcut-name", "-brand-full-name", "-brand-product-name"):
                if line.startswith(f"{key} ="):
                    line = f"{key} = {BRAND}"
            if line.startswith("-vendor-short-name ="):
                line = "-vendor-short-name = OxideFox"
            lines.append(line)
        ftl.write_text("\n".join(lines) + "\n", encoding="utf-8")
    for props in dest.glob("locales/en-US/brand.properties"):
        out = []
        for line in props.read_text(encoding="utf-8").splitlines():
            key = line.split("=", 1)[0].strip()
            if key in ("brandShorterName", "brandShortName", "brandFullName"):
                line = f"{key}={BRAND}"
            out.append(line)
        props.write_text("\n".join(out) + "\n", encoding="utf-8")
    conf = dest / "configure.sh"
    text = conf.read_text(encoding="utf-8") if conf.exists() else ""
    text = "\n".join(l for l in text.splitlines() if not l.startswith("MOZ_APP_DISPLAYNAME")) + f"\nMOZ_APP_DISPLAYNAME={BRAND}\n"
    conf.write_text(text, encoding="utf-8")
    log(f"branding: {replaced} icons replaced, name {BRAND}")
    return replaced


def mach(src: Path, *args: str) -> None:
    """Run mach, streaming its output; on failure, surface the last lines
    and every error line as CI annotations (job logs are not always
    readable)."""
    log("./mach " + " ".join(args))
    env = dict(os.environ, MOZBUILD_STATE_PATH=str(src.parent / "mozbuild"), MACH_NO_TERMINAL_FOOTER="1", MOZ_NOSPAM="1")
    tail: list[str] = []
    errors: list[str] = []
    proc = subprocess.Popen([sys.executable, "mach", "--no-interactive", *args], cwd=src, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
    assert proc.stdout is not None
    for line in proc.stdout:
        sys.stdout.write(line)
        tail = (tail + [line.rstrip()])[-40:]
        if re.search(r"\berror\b|Error:|ERROR", line) and len(errors) < 30:
            errors.append(line.rstrip()[:300])
    if proc.wait() != 0:
        if os.environ.get("GITHUB_ACTIONS"):
            def esc(text: str) -> str:
                return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
            print(f"::error title=mach {args[0]} errors::{esc(chr(10).join(errors) or '(none matched)')}")
            print(f"::error title=mach {args[0]} last lines::{esc(chr(10).join(tail))}")
        raise SystemExit(f"./mach {' '.join(args)} failed ({proc.returncode})")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", required=True, help="Firefox release, e.g. 162.0.1")
    parser.add_argument("--work", type=Path, default=ROOT / "engine-src")
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--prepare-only", action="store_true", help="download, verify and brand; do not build")
    args = parser.parse_args()
    args.work.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)
    src, digest = get_source(args.version, args.work)
    brand(src)
    shutil.copyfile(ROOT / "engine/build/mozconfig", src / "mozconfig")
    if args.prepare_only:
        return 0
    mach(src, "build")
    mach(src, "package")
    dist = src / "obj-oxidefox/dist"
    packages = sorted(p for p in dist.glob("firefox-*") if p.name.endswith((".tar.xz", ".tar.bz2", ".zip")))
    if not packages:
        raise SystemExit(f"no package in {dist}")
    for p in packages:
        shutil.copyfile(p, args.out / p.name)
        log(f"package: {p.name} ({p.stat().st_size / 1e6:.0f} MB)")
    (args.out / "ENGINE-BUILD.txt").write_text(
        f"OxideFox Gecko, built from Mozilla's release source\n"
        f"source: {ARCHIVE}/{args.version}/source/firefox-{args.version}.source.tar.xz\n"
        f"source sha256: {digest}\n\nmozconfig:\n{(ROOT / 'engine/build/mozconfig').read_text()}",
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
