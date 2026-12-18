#!/usr/bin/env python3
"""package-browser.py: assemble the standalone OxideFox browser (stdlib only).

    python3 scripts/package-browser.py --target windows-x64 \
        --cli target/release/oxidefox.exe \
        --browser target/release/oxidefox-browser.exe \
        --version v0.3.0 --out dist [--gecko-archive firefox.zip]

Produces ``dist/OxideFox-<version>-<target>/`` and an archive next to it
(``.zip`` on Windows, ``.tar.gz`` on Linux):

    OxideFox(.exe)        double-click entry point (oxidefox-browser)
    oxidefox-cli(.exe)    CLI and daemon (not "oxidefox.exe": Windows file
                          names ignore case, so it would overwrite OxideFox.exe)
    gecko/                the engine: Mozilla's official *unbranded* release
                          build, renamed OxideFox, with policies in
                          gecko/distribution/ and the oxidefox-engine.json marker;
                          Mozilla's language packs and a signed uBlock Origin
                          in gecko/distribution/extensions/ (new profiles)
    browser-ui/           the HUD extension
    LISEZ-MOI.txt, LICENSE.txt
    Installer OxideFox.cmd   Windows only: optional per-user installation

The engine
----------
Mozilla publishes unbranded builds of every Firefox release for add-on
developers ("add-on-devel" builds on Taskcluster). They are the same Gecko,
built without the Firefox trademarks, and they honour
``xpinstall.signatures.required = false``, so the unsigned HUD loads straight
from the profile. The packager resolves the latest release build through the
Taskcluster index, downloads it, and renames the brand strings inside
``browser/omni.ja`` to OxideFox (window titles, menus, about dialog).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TASKCLUSTER = "https://firefox-ci-tc.services.mozilla.com/api"
# Platform suffix of the add-on-devel (unbranded) builds per release target.
PLATFORM = {"windows-x64": "win64", "linux-x64": "linux64"}
# Branches tried in order: the current release, then the ESR channels.
BRANCHES = ["mozilla-release", "mozilla-esr140", "mozilla-esr128"]
INDEX = {
    target: [f"gecko.v2.{branch}.latest.firefox.{platform}-add-on-devel" for branch in BRANCHES]
    for target, platform in PLATFORM.items()
}
TARGET_ARTIFACT = re.compile(r"^public/build/target\.(zip|tar\.bz2|tar\.xz)$")
# Official Mozilla language packs bundled with the engine (installed into
# new profiles from gecko/distribution/extensions/). English is built in.
LANGPACKS = ["fr", "es-ES", "de", "it", "pt-BR", "nl", "pl"]
ARCHIVE = "https://archive.mozilla.org/pub/firefox/releases"
CANDIDATES = "https://archive.mozilla.org/pub/firefox/candidates"
ARCHIVE_PLATFORM = {"windows-x64": "win64", "linux-x64": "linux-x86_64"}
BRANDING = ROOT / "engine" / "branding"
HUD_RUNTIME = ["manifest.json", "_locales", "background", "sidebar", "devtools", "pages", "icons", "src", "wallpapers"]
BRAND = "OxideFox"

# The CLI's name in the package. It must differ from "OxideFox" by more than
# letter case: Windows file names are case-insensitive, and an
# "oxidefox.exe" once silently replaced the double-click "OxideFox.exe".
CLI_NAME = "oxidefox-cli"


def check_case_collisions(root: Path) -> None:
    """Fail when two entries of a folder differ only by letter case."""
    for folder in [root, *(p for p in root.rglob("*") if p.is_dir())]:
        seen = {}
        for entry in folder.iterdir():
            key = entry.name.casefold()
            if key in seen:
                raise SystemExit(f"package-browser: {seen[key]} and {entry.name} collide on Windows (case-insensitive names) in {folder}")
            seen[key] = entry.name


def pe_subsystem(path: Path) -> int:
    """The PE optional header's Subsystem field (2: GUI, 3: console)."""
    data = path.read_bytes()[:4096]
    if data[:2] != b"MZ":
        raise SystemExit(f"package-browser: {path} is not a Windows executable")
    pe = int.from_bytes(data[0x3C:0x40], "little")
    if data[pe : pe + 4] != b"PE\0\0":
        raise SystemExit(f"package-browser: {path} has no PE header")
    return int.from_bytes(data[pe + 24 + 68 : pe + 24 + 70], "little")


def check_gui_subsystem(path: Path) -> None:
    """The double-click entry point must be a GUI program (no console)."""
    subsystem = pe_subsystem(path)
    if subsystem != 2:
        raise SystemExit(f"package-browser: {path.name} is not a GUI program (PE subsystem {subsystem}); was the CLI copied over it?")
    log(f"entry point: {path.name} is a GUI program (no console window)")


def log(message: str) -> None:
    print(f"package-browser: {message}", flush=True)


def get_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def resolve_engine(target: str) -> tuple[str, str]:
    """Return (download URL, description) of the newest unbranded build."""
    errors = []
    for namespace in INDEX[target]:
        try:
            task_id = get_json(f"{TASKCLUSTER}/index/v1/task/{namespace}")["taskId"]
        except (OSError, ValueError, KeyError) as err:
            errors.append(f"{namespace}: {err}")
            continue
        try:
            url = find_target_artifact(task_id)
        except (OSError, ValueError, KeyError, LookupError) as err:
            errors.append(f"{namespace} (task {task_id}): {err}")
            continue
        return url, f"Mozilla Taskcluster task {task_id} ({namespace})"
    raise SystemExit("no unbranded engine build found:\n  " + "\n  ".join(errors))


def find_target_artifact(task_id: str) -> str:
    """Return the URL of the build archive among a task's artifacts."""
    token = None
    while True:
        url = f"{TASKCLUSTER}/queue/v1/task/{task_id}/artifacts"
        if token:
            url += f"?continuationToken={token}"
        page = get_json(url)
        for artifact in page.get("artifacts", []):
            if TARGET_ARTIFACT.match(artifact["name"]):
                return f"{TASKCLUSTER}/queue/v1/task/{task_id}/artifacts/{artifact['name']}"
        token = page.get("continuationToken")
        if not token:
            raise LookupError("no public/build/target.* archive")


# Ed25519 keys of Mozilla's Taskcluster workers that sign each task's
# chain-of-trust.json (mozilla-releng/scriptworker, constants.py; Dec 2023
# rotation, bug 1868558). The engine archive's SHA-256 is listed in that file.
COT_KEYS = {
    "docker-worker": "kni6ts7z/MRkvs7i6+SF/T6UWj0hAJoHEcrgHB8BBR0=",
    "generic-worker": "Kz/aZIVeR6NP8gQU1U+2CCIZqvbd+4QCP6J63lflwik=",
}

# Ed25519 verification (RFC 8032, section 6), standard library only: the
# packager runs on a bare Python and checks one signature per engine.
_P = 2**255 - 19
_Q = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _ed_add(a: tuple, b: tuple) -> tuple:
    x = (a[1] - a[0]) * (b[1] - b[0]) % _P
    y = (a[1] + a[0]) * (b[1] + b[0]) % _P
    c = 2 * a[3] * b[3] * _D % _P
    d = 2 * a[2] * b[2] % _P
    e, f, g, h = y - x, d - c, d + c, y + x
    return (e * f, g * h, f * g, e * h)


def _ed_mul(scalar: int, point: tuple) -> tuple:
    out = (0, 1, 1, 0)
    while scalar > 0:
        if scalar & 1:
            out = _ed_add(out, point)
        point = _ed_add(point, point)
        scalar >>= 1
    return out


def _ed_x(y: int, sign: int) -> int | None:
    if y >= _P:
        return None
    x2 = (y * y - 1) * pow(_D * y * y + 1, _P - 2, _P)
    if x2 % _P == 0:
        return None if sign else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P:
        x = x * _SQRT_M1 % _P
    if (x * x - x2) % _P:
        return None
    return _P - x if (x & 1) != sign else x


def _ed_point(raw: bytes) -> tuple | None:
    y = int.from_bytes(raw, "little")
    sign, y = y >> 255, y & ((1 << 255) - 1)
    x = _ed_x(y, sign)
    return None if x is None else (x, y, 1, x * y % _P)


_ED_GY = 4 * pow(5, _P - 2, _P) % _P
_ED_G = (_ed_x(_ED_GY, 0), _ED_GY, 1, _ed_x(_ED_GY, 0) * _ED_GY % _P)


def ed25519_verify(public: bytes, message: bytes, signature: bytes) -> bool:
    if len(public) != 32 or len(signature) != 64:
        return False
    a, r = _ed_point(public), _ed_point(signature[:32])
    s = int.from_bytes(signature[32:], "little")
    if a is None or r is None or s >= _Q:
        return False
    h = int.from_bytes(hashlib.sha512(signature[:32] + public + message).digest(), "little") % _Q
    left, right = _ed_mul(s, _ED_G), _ed_add(r, _ed_mul(h, a))
    return (left[0] * right[2] - right[0] * left[2]) % _P == 0 and (left[1] * right[2] - right[1] * left[2]) % _P == 0


def verify_engine(url: str, archive: Path) -> str:
    """Check the downloaded engine against the chain of trust of the Mozilla
    task that built it: chain-of-trust.json, signed by the worker's Ed25519
    key, lists the SHA-256 of each artifact. A mismatch or a bad signature
    stops the packager; returns what was checked."""
    match = re.match(r"^(.*/queue/v1/task/[^/]+/artifacts/)(.+)$", url)
    if not match:
        raise SystemExit(f"error: cannot verify an engine from {url} (not a Taskcluster artifact)")
    base, name = match.groups()
    with urllib.request.urlopen(base + "public/chain-of-trust.json", timeout=60) as response:
        cot = response.read()
    with urllib.request.urlopen(base + "public/chain-of-trust.json.sig", timeout=60) as response:
        signature = response.read()
    signer = next((worker for worker, key in COT_KEYS.items() if ed25519_verify(base64.b64decode(key), cot, signature)), None)
    if signer is None:
        raise SystemExit(
            "error: the engine's chain-of-trust.json is not signed by a known Mozilla worker key "
            "(a key rotation? see COT_KEYS and mozilla-releng/scriptworker constants.py)"
        )
    expected = json.loads(cot).get("artifacts", {}).get(name, {}).get("sha256")
    actual = hashlib.sha256(archive.read_bytes()).hexdigest()
    if expected != actual:
        raise SystemExit(f"error: engine archive SHA-256 {actual} does not match Mozilla's chain of trust ({expected})")
    return f"sha256 {actual[:16]}… in chain-of-trust.json signed by the {signer} key"


def download(url: str, dest: Path) -> None:
    log(f"downloading {url}")
    with urllib.request.urlopen(url, timeout=600) as response, open(dest, "wb") as out:
        shutil.copyfileobj(response, out, length=1 << 20)
    log(f"downloaded {dest.stat().st_size / 1e6:.1f} MB")


def extract_engine(archive: Path, dest: Path) -> None:
    """Extract an engine archive whose top folder is `firefox/` into dest."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        name = archive.name
        if name.endswith(".zip"):
            with zipfile.ZipFile(archive) as z:
                z.extractall(tmp_path)
        else:
            with tarfile.open(archive) as t:
                t.extractall(tmp_path)
        tops = [p for p in tmp_path.iterdir() if p.is_dir()]
        top = next((p for p in tops if (p / "application.ini").exists()), None)
        if top is None:
            raise SystemExit(f"{archive} does not look like a Gecko build (no application.ini)")
        if dest.exists():
            shutil.rmtree(dest)
        shutil.move(str(top), str(dest))


# Engine files OxideFox never runs: Mozilla's own updater and its service
# (OxideFox updates itself; the policies turn Mozilla's off), the telemetry
# helpers (the policies turn telemetry off), the crash reporter window and
# the crash-dump analyzer (the launcher starts Gecko with
# MOZ_CRASHREPORTER_DISABLE=1, so no crash dialog or helper process runs),
# the Start-menu private-browsing stub (OxideFox opens private windows
# itself), the update manifests, and the animated fox Gecko draws over the
# Windows settings when Firefox asks to be the default browser (0.8 MB;
# OxideFox opens those settings itself, default_browser.rs, and Gecko skips
# the drawing when the picture is missing). Removing them makes the archive
# smaller.
UNUSED_ENGINE_FILES = (
    "updater",
    "updater.exe",
    "updater.ini",
    "update-settings.ini",
    "maintenanceservice.exe",
    "maintenanceservice_installer.exe",
    "default-browser-agent.exe",
    "pingsender",
    "pingsender.exe",
    "minidump-analyzer",
    "minidump-analyzer.exe",
    "crashreporter",
    "crashreporter.exe",
    "crashreporter.ini",
    "crashreporter-override.ini",
    "private_browsing.exe",
    "precomplete",
    "removed-files",
    "browser/components/shell/assets/kit.gif",
)

# Built-in system add-ons (browser/features/*.xpi) that only serve Mozilla:
# the search-hijack detector reports to telemetry. Site interventions
# (webcompat@mozilla.org), picture-in-picture and the rest stay: they keep
# sites working.
UNUSED_FEATURES = ("addons-search-detection@mozilla.com.xpi",)


def trim_engine(gecko: Path) -> int:
    """Delete UNUSED_ENGINE_FILES (and UNUSED_FEATURES) from the engine
    folder; return the bytes saved."""
    saved = 0
    paths = [gecko / name for name in UNUSED_ENGINE_FILES]
    paths += [gecko / "browser" / "features" / name for name in UNUSED_FEATURES]
    for path in paths:
        if path.is_file():
            saved += path.stat().st_size
            path.unlink()
    features = gecko / "browser" / "features"
    if features.is_dir():
        kept = sorted(p.name for p in features.glob("*.xpi"))
        log(f"trim: system add-ons kept: {', '.join(kept) or 'none'}")
    return saved


def rebrand_text(name: str, text: str) -> str:
    """Replace the product names in brand.ftl / brand.properties."""
    if name.endswith(".ftl"):
        for key in ("-brand-shorter-name", "-brand-short-name", "-brand-full-name", "-brand-product-name"):
            text = re.sub(rf"(?m)^({re.escape(key)}\s*=\s*).*$", rf"\g<1>{BRAND}", text)
    else:
        for key in ("brandShorterName", "brandShortName", "brandFullName", "brandProductName"):
            text = re.sub(rf"(?m)^({key}\s*=\s*).*$", rf"\g<1>{BRAND}", text)
    return text


def rebrand_omni(omni: Path, drop_signature: bool = False) -> int:
    """Rewrite the brand files inside an omni.ja (or a language pack, whose
    Mozilla signature is then dropped: it would no longer match); returns how
    many changed."""
    with zipfile.ZipFile(omni) as source:
        entries = [(info, source.read(info.filename)) for info in source.infolist()]
    changed = 0
    rebuilt = io.BytesIO()
    with zipfile.ZipFile(rebuilt, "w", zipfile.ZIP_DEFLATED) as target:
        for info, data in entries:
            if drop_signature and info.filename.startswith("META-INF/"):
                continue
            if re.search(r"branding/brand\.(ftl|properties)$", info.filename):
                new = rebrand_text(info.filename, data.decode("utf-8")).encode("utf-8")
                if new != data:
                    changed += 1
                    data = new
            clone = zipfile.ZipInfo(info.filename, date_time=info.date_time)
            clone.external_attr = info.external_attr
            clone.compress_type = zipfile.ZIP_STORED if info.compress_type == zipfile.ZIP_STORED else zipfile.ZIP_DEFLATED
            target.writestr(clone, data)
    if changed:
        omni.write_bytes(rebuilt.getvalue())
    return changed


def install_icons(gecko: Path) -> int:
    """Window and taskbar icons: Gecko looks them up in
    browser/chrome/icons/default/ (main-window.ico on Windows, defaultNN.png
    on Linux)."""
    icons = gecko / "browser" / "chrome" / "icons" / "default"
    icons.mkdir(parents=True, exist_ok=True)
    count = 0
    for name in ("main-window.ico", "default.ico"):
        shutil.copy(BRANDING / "oxidefox.ico", icons / name)
        count += 1
    for size in (16, 32, 48, 128):
        shutil.copy(BRANDING / f"oxidefox-{size}.png", icons / f"default{size}.png")
        count += 1
    shutil.copy(BRANDING / "oxidefox-256.png", icons / "default256.png")
    return count + 1


def install_langpacks(gecko: Path, target: str, version: str, local_dir: Path | None) -> list[str]:
    """Bundle Mozilla's signed language packs matching the engine version."""
    dest = gecko / "distribution" / "extensions"
    dest.mkdir(parents=True, exist_ok=True)
    installed = []
    for locale in LANGPACKS:
        name = f"langpack-{locale}@firefox.mozilla.org.xpi"
        try:
            if local_dir is not None:
                source = local_dir / f"{locale}.xpi"
                if not source.exists():
                    continue
                shutil.copy(source, dest / name)
            else:
                (dest / name).write_bytes(fetch_langpack(version, target, locale))
            renamed = rebrand_omni(dest / name, drop_signature=True)
            log(f"language pack {locale}: {renamed} brand file(s) renamed to {BRAND}")
            installed.append(locale)
        except OSError as err:
            log(f"warning: language pack {locale} unavailable ({err})")
    return installed


def langpack_urls(version: str, target: str, locale: str) -> list[str]:
    """Where Mozilla publishes the language pack of `version`: the release
    folder once the version has shipped, the release candidates before (the
    engine build often comes out a few days before the release)."""
    tail = f"{ARCHIVE_PLATFORM[target]}/xpi/{locale}.xpi"
    urls = [f"{ARCHIVE}/{version}/{tail}"]
    for build in range(6, 0, -1):
        urls.append(f"{CANDIDATES}/{version}-candidates/build{build}/{tail}")
    # A dot release (162.0.1) built before its folder is published: the
    # language pack of the version it fixes (162.0) fits it, as Mozilla's
    # language packs cover every 162.x.
    parts = version.split(".")
    if len(parts) > 2 and parts[2] not in ("", "0"):
        urls.append(f"{ARCHIVE}/{parts[0]}.{parts[1]}/{tail}")
    return urls


AMO_LANGUAGE_TOOLS = "https://addons.mozilla.org/api/v5/addons/language-tools/?app=firefox&type=language&appversion={version}"


def amo_langpack_url(listing: dict, locale: str) -> str | None:
    """The download URL of `locale`'s language pack in an addons.mozilla.org
    language-tools listing (API v5 gives one `file`, older ones `files`)."""
    for item in listing.get("results") or []:
        if item.get("target_locale") != locale:
            continue
        version = item.get("current_compatible_version") or {}
        files = [version.get("file")] if version.get("file") else list(version.get("files") or [])
        for f in files:
            url = (f or {}).get("url")
            if isinstance(url, str) and url.startswith("https://"):
                return url
    return None


def fetch_langpack(version: str, target: str, locale: str) -> bytes:
    """The first language pack found at [`langpack_urls`]."""
    last: OSError | None = None
    for url in langpack_urls(version, target, locale):
        try:
            with urllib.request.urlopen(url, timeout=120) as response:
                data = response.read()
            log(f"language pack {locale}: {url}")
            return data
        except OSError as err:
            last = err
    # Last resort: the language pack addons.mozilla.org lists for this
    # version (the same Mozilla-signed file).
    try:
        with urllib.request.urlopen(AMO_LANGUAGE_TOOLS.format(version=version), timeout=60) as response:
            url = amo_langpack_url(json.loads(response.read().decode("utf-8")), locale)
        if url:
            with urllib.request.urlopen(url, timeout=120) as response:
                data = response.read()
            log(f"language pack {locale}: {url} (addons.mozilla.org)")
            return data
    except (OSError, ValueError) as err:
        last = OSError(f"{last}; addons.mozilla.org: {err}")
    raise last or OSError("no URL")


UBLOCK_ID = "uBlock0@raymondhill.net"
UBLOCK_URL = "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi"


def install_ublock(gecko: Path, local: Path | None) -> str | None:
    """Bundle uBlock Origin (Mozilla-signed, from addons.mozilla.org) so that
    a new profile blocks ads from the very first page, even offline; the
    policy's AMO address then only serves its updates. Returns its version."""
    dest = gecko / "distribution" / "extensions"
    dest.mkdir(parents=True, exist_ok=True)
    target = dest / f"{UBLOCK_ID}.xpi"
    try:
        if local is not None:
            shutil.copy(local, target)
        else:
            with urllib.request.urlopen(UBLOCK_URL, timeout=120) as response:
                target.write_bytes(response.read())
        with zipfile.ZipFile(target) as xpi:
            manifest = json.loads(xpi.read("manifest.json"))
            names = set(xpi.namelist())
        gecko_id = manifest.get("browser_specific_settings", manifest.get("applications", {})).get("gecko", {}).get("id")
        if gecko_id != UBLOCK_ID or not any(n.startswith("META-INF/") for n in names):
            raise ValueError(f"unexpected add-on (id {gecko_id!r}, signed: {any(n.startswith('META-INF/') for n in names)})")
        return str(manifest.get("version", "unknown"))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as err:
        target.unlink(missing_ok=True)
        log(f"warning: uBlock Origin not bundled, it installs from addons.mozilla.org at first launch ({err})")
        return None


UBLOCK_RELEASE = "https://api.github.com/repos/gorhill/uBlock/releases/tags/{version}"


def check_ublock_release(gecko: Path, version: str) -> str:
    """Compare the add-on from addons.mozilla.org with the Firefox build on
    uBlock Origin's own GitHub release: every file but the signature
    (META-INF/) must be byte for byte the same. A difference stops the
    packager; an unreachable release only leaves a note."""
    target = gecko / "distribution" / "extensions" / f"{UBLOCK_ID}.xpi"
    try:
        release = get_json(UBLOCK_RELEASE.format(version=version))
        asset = next(a for a in release.get("assets", []) if re.search(r"\.firefox(\.signed)?\.xpi$", a.get("name", "")))
        with urllib.request.urlopen(asset["browser_download_url"], timeout=120) as response:
            theirs = response.read()
    except (OSError, ValueError, KeyError, StopIteration) as err:
        return f"not compared with its GitHub release ({err})"

    def digest(xpi: zipfile.ZipFile, name: str) -> str:
        data = xpi.read(name)
        if name == "manifest.json":
            # A self-hosted build may carry an update address; nothing else may differ.
            manifest = json.loads(data)
            manifest.get("browser_specific_settings", {}).get("gecko", {}).pop("update_url", None)
            data = json.dumps(manifest, sort_keys=True).encode()
        return hashlib.sha256(data).hexdigest()

    def contents(xpi: zipfile.ZipFile) -> dict:
        return {n: digest(xpi, n) for n in xpi.namelist() if not n.startswith("META-INF/") and not n.endswith("/")}

    with zipfile.ZipFile(target) as mine, zipfile.ZipFile(io.BytesIO(theirs)) as other:
        a, b = contents(mine), contents(other)
    differ = sorted(n for n in a.keys() | b.keys() if a.get(n) != b.get(n))
    if differ:
        raise SystemExit(f"error: uBlock Origin {version} from addons.mozilla.org differs from its GitHub release in {len(differ)} file(s): {', '.join(differ[:5])}")
    return f"same {len(a)} files as {asset['name']} on its GitHub release"


ENGINE_SUMS = "oxidefox-engine.sha256"
ENGINE_BINARY_SUFFIXES = {".exe", ".dll", ".so", ".dylib", ".ja"}
ENGINE_BINARY_NAMES = {"firefox", "firefox-bin", "plugin-container", "XUL"}


def write_engine_sums(gecko: Path) -> None:
    """List the engine's executables and libraries (size and SHA-256) for the
    launcher's start-up check and `oxidefox doctor` (engine_check.rs)."""
    lines = []
    for path in sorted(p for p in gecko.rglob("*") if p.is_file() and not p.is_symlink()):
        rel = path.relative_to(gecko).as_posix()
        if rel.startswith("distribution/"):
            continue
        if path.suffix.lower() in ENGINE_BINARY_SUFFIXES or path.name in ENGINE_BINARY_NAMES:
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            lines.append(f"{digest}  {path.stat().st_size}  {rel}")
    (gecko / ENGINE_SUMS).write_text("\n".join(lines) + "\n", encoding="utf-8")
    log(f"integrity: {len(lines)} engine files listed in {ENGINE_SUMS}")


ENGINE_FLOOR = ROOT / "packaging" / "engine-floor.txt"


def version_tuple(version: str) -> tuple:
    """(163, 0, 1) for "163.0.1"; an "esr" suffix is ignored."""
    parts = []
    for piece in version.strip().lower().removesuffix("esr").split("."):
        digits = "".join(c for c in piece if c.isdigit())
        parts.append(int(digits) if digits else 0)
    return tuple(parts + [0] * (3 - len(parts)))


def engine_floor() -> str | None:
    """The oldest Gecko a release may ship (packaging/engine-floor.txt)."""
    try:
        first = ENGINE_FLOOR.read_text(encoding="utf-8").splitlines()[0].strip()
    except (OSError, IndexError):
        return None
    return first or None


def engine_version(gecko: Path) -> str:
    ini = (gecko / "application.ini").read_text(encoding="utf-8", errors="replace")
    match = re.search(r"(?m)^Version=(.+)$", ini)
    return match.group(1).strip() if match else "unknown"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", required=True, choices=sorted(PLATFORM))
    parser.add_argument("--cli", required=True, type=Path)
    parser.add_argument("--browser", required=True, type=Path)
    parser.add_argument("--version", required=True)
    parser.add_argument("--out", type=Path, default=ROOT / "dist")
    parser.add_argument("--gecko-archive", type=Path, help="use a local engine archive instead of downloading")
    parser.add_argument("--langpacks-dir", type=Path, help="use local <locale>.xpi files instead of downloading")
    parser.add_argument("--no-langpacks", action="store_true", help="ship English only")
    parser.add_argument("--ublock-xpi", type=Path, help="bundle this uBlock Origin .xpi instead of downloading it")
    parser.add_argument("--no-ublock", action="store_true", help="do not bundle uBlock Origin (it installs at first launch)")
    parser.add_argument("--no-archive", action="store_true", help="leave the folder only, no .zip / .tar.gz (CI's tests)")
    parser.add_argument(
        "--engine-cache",
        type=Path,
        help="keep the prepared engine (extracted, renamed, trimmed, language packs and uBlock Origin) in this folder "
        "and reuse it while Mozilla's build, this script and the week are the same (CI)",
    )
    args = parser.parse_args()

    windows = args.target.startswith("windows")
    exe = ".exe" if windows else ""
    name = f"OxideFox-{args.version}-{args.target}"
    stage = args.out / name
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)

    # Engine: from the cache when the same build was prepared this week by
    # this same script (CI), else downloaded and prepared.
    gecko = stage / "gecko"
    cached = None
    cache_key = None
    if args.engine_cache is not None and args.gecko_archive is None:
        url, engine_source = resolve_engine(args.target)
        recipe = "|".join(
            [url, args.target, str(args.no_langpacks), str(args.no_ublock), time.strftime("%G-%V"), hashlib.sha256(Path(__file__).read_bytes()).hexdigest()]
        )
        cache_key = hashlib.sha256(recipe.encode()).hexdigest()[:16]
        entry = args.engine_cache / cache_key
        if (entry / "meta.json").is_file() and (entry / "gecko").is_dir():
            cached = json.loads((entry / "meta.json").read_text(encoding="utf-8"))
            shutil.copytree(entry / "gecko", gecko)
            log(f"engine: prepared engine reused from the cache ({cache_key})")
    if cached is not None:
        engine_source = cached["source"]
        version = cached["version"]
        languages = cached["languages"]
        ublock = cached["ublock"]
        verified = cached.get("verified", "not recorded")
        ublock_check = cached.get("ublock_check")
        log(f"engine: Gecko {version} from {engine_source}")
    else:
        if cache_key is None:
            engine_source = "local archive"
        verified = "local archive, not checked"
        with tempfile.TemporaryDirectory() as tmp:
            archive = args.gecko_archive
            if archive is None:
                if cache_key is None:
                    url, engine_source = resolve_engine(args.target)
                archive = Path(tmp) / url.rsplit("/", 1)[-1]
                download(url, archive)
                verified = verify_engine(url, archive)
                log(f"integrity: engine verified ({verified})")
            extract_engine(archive, stage / "gecko")
        gecko = stage / "gecko"
        version = engine_version(gecko)
        log(f"engine: Gecko {version} from {engine_source}")
        floor = engine_floor()
        if floor and version_tuple(version) < version_tuple(floor):
            message = f"engine Gecko {version} is older than the floor in packaging/engine-floor.txt ({floor})"
            if args.gecko_archive is None:
                # A stale mirror or cache must not put an old engine in a release.
                raise SystemExit(f"error: {message}")
            log(f"warning: {message} (local archive, allowed)")

        omni = gecko / "browser" / "omni.ja"
        try:
            changed = rebrand_omni(omni) if omni.exists() else 0
            log(f"brand: {changed} brand file(s) in browser/omni.ja renamed to {BRAND}")
        except (zipfile.BadZipFile, UnicodeDecodeError, OSError) as err:
            log(f"warning: brand strings left unchanged ({err})")

        log(f"trim: {trim_engine(gecko) / 1e6:.1f} MB of unused engine files removed")
        log(f"icons: {install_icons(gecko)} OxideFox window icons installed")
        languages = [] if args.no_langpacks else install_langpacks(gecko, args.target, version, args.langpacks_dir)
        log(f"languages: en-US (built in){''.join(', ' + l for l in languages)}")
        ublock = None if args.no_ublock else install_ublock(gecko, args.ublock_xpi)
        if ublock:
            log(f"uBlock Origin {ublock} bundled (blocks from the first page, offline too)")
        ublock_check = check_ublock_release(gecko, ublock) if ublock and args.ublock_xpi is None else None
        if ublock_check:
            log(f"integrity: uBlock Origin {ublock_check}")

        if cache_key is not None:
            entry = args.engine_cache / cache_key
            if args.engine_cache.exists():
                shutil.rmtree(args.engine_cache)
            shutil.copytree(gecko, entry / "gecko")
            (entry / "meta.json").write_text(
                json.dumps({"source": engine_source, "version": version, "languages": languages, "ublock": ublock, "verified": verified, "ublock_check": ublock_check}),
                encoding="utf-8",
            )
            log(f"engine: prepared engine kept in the cache ({cache_key})")

    # Policies (written again at each launch, with the chosen daemon port) and
    # the about-dialog customization line.
    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run([str(args.cli), "profile-build", tmp, "--no-extension"], check=True, stdout=subprocess.DEVNULL)
        (gecko / "distribution").mkdir(exist_ok=True)
        shutil.copy(Path(tmp) / "distribution" / "policies.json", gecko / "distribution" / "policies.json")
    # The Group Policy template, for administrators (copied to PolicyDefinitions).
    if windows:
        subprocess.run([str(args.cli), "policies", "admx", str(stage / "policies")], check=True, stdout=subprocess.DEVNULL)
    (gecko / "distribution" / "distribution.ini").write_text(
        "[Global]\nid=oxidefox\nversion={}\nabout=OxideFox {} — Gecko {} by Mozilla\n".format(
            args.version.lstrip("v"), args.version, version
        ),
        encoding="utf-8",
    )
    (gecko / "oxidefox-engine.json").write_text(
        json.dumps(
            {
                "product": BRAND,
                "gecko": version,
                "source": engine_source,
                "unbranded": True,
                "accepts_unsigned": True,
                "languages": ["en-US", *languages],
                "ublock": ublock,
                "verified": verified,
                "ublock_check": ublock_check,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    write_engine_sums(gecko)

    # Executables, HUD, docs.
    shutil.copy(args.browser, stage / f"OxideFox{exe}")
    shutil.copy(args.cli, stage / f"{CLI_NAME}{exe}")
    if windows:
        check_gui_subsystem(stage / f"OxideFox{exe}")
    if not windows:
        for f in (stage / "OxideFox", stage / CLI_NAME):
            f.chmod(f.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    for entry in HUD_RUNTIME:
        src = ROOT / "browser-ui" / entry
        dst = stage / "browser-ui" / entry
        if src.is_dir():
            shutil.copytree(src, dst)
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(src, dst)
    shutil.copy(ROOT / "LICENSE", stage / "LICENSE.txt")
    shutil.copy(ROOT / "THIRD-PARTY.md", stage / "THIRD-PARTY.md")
    # Agent integrations and their documentation travel with the browser.
    shutil.copytree(ROOT / "examples", stage / "examples", ignore=shutil.ignore_patterns("__pycache__"))
    (stage / "docs").mkdir(exist_ok=True)
    for doc in ("API.md", "GUIDE.fr.md", "ENTERPRISE.md"):
        shutil.copy(ROOT / "docs" / doc, stage / "docs" / doc)
    shutil.copytree(BRANDING, stage / "branding", ignore=shutil.ignore_patterns("*.md"))
    langs = ", ".join(["en-US", *languages])
    start = "Double-cliquez sur OxideFox.exe" if windows else "Lancez ./OxideFox"
    start_en = "Double-click OxideFox.exe" if windows else "Run ./OxideFox"
    smartscreen = (
        "Au premier lancement, Windows SmartScreen peut afficher « Windows a\n"
        "protégé votre ordinateur » (OxideFox n'est pas encore signé) : cliquez\n"
        "sur « Informations complémentaires » puis « Exécuter quand même ».\n\n"
        if windows
        else ""
    )
    install_fr = (
        "3. Facultatif : « Installer OxideFox.cmd » le copie dans\n"
        "   %LOCALAPPDATA%\\Programs\\OxideFox (sans droits admin), avec raccourcis\n"
        "   et désinstallation depuis Paramètres > Applications.\n"
        if windows
        else ""
    )
    install_en = (
        "3. Optional: \"Installer OxideFox.cmd\" copies it to\n"
        "   %LOCALAPPDATA%\\Programs\\OxideFox (no admin rights), with shortcuts\n"
        "   and an uninstaller in Settings > Apps.\n"
        if windows
        else ""
    )
    smartscreen_en = (
        "Windows SmartScreen may warn on the first start (OxideFox is not signed\n"
        "yet): click \"More info\", then \"Run anyway\".\n"
        if windows
        else ""
    )
    readme = f"""OxideFox {args.version} ({args.target}): Gecko {version}

FRANÇAIS
--------
Navigateur complet : le moteur (Gecko, édition non marquée officielle de
Mozilla), le panneau OxideFox (HUD) et le daemon Rust sont inclus. Rien à
installer.

1. Extrayez TOUTE l'archive dans un dossier (par ex. Documents\\OxideFox).
2. {start}.
{install_fr}
{smartscreen}Votre profil OxideFox est séparé de tout autre navigateur.
Langues incluses : {langs} (la langue du système est choisie
automatiquement).

Personnaliser : bouton « Réglages » de la page de démarrage (thème,
couleur, moteur de recherche, bloqueur de pubs, DNS chiffré, vie privée…),
ou en ligne de commande :
  oxidefox config show            oxidefox config set theme light
  oxidefox doctor --fix           diagnostic complet et réparations
  oxidefox shortcuts --desktop    raccourci sur le bureau
  oxidefox install                installer pour vous (sans droits admin)
  oxidefox uninstall              désinstaller (profils gardés au choix)
  oxidefox repair                 retélécharger et réinstaller cette version
  oxidefox profile-reset          repartir d'un profil neuf (sauvegardé)
  oxidefox default-browser        devenir le navigateur par défaut
  oxidefox backup [list|now|restore <nom>]   sauvegardes du profil
  oxidefox update                 installer la dernière version
Les préférences Gecko personnelles vont dans user-overrides.js, à côté de
config.json (%LOCALAPPDATA%\\OxideFox sous Windows).
Raccourcis : Alt+K barre de commandes · Alt+Shift+H panneau HUD ·
Alt+Clic voler un élément · Alt+X audit anti-slop · Alt+T remplir le
formulaire · Alt+Shift+Z mode Zen · DevTools > onglet « OxideFox ».
En cas de problème : le journal est dans %LOCALAPPDATA%\\OxideFox\\launch.log
(Windows) ou affiché dans le terminal (Linux).

Toujours inclus :
- Mises à jour en un clic (page de démarrage ou Réglages > Système) : la
  nouvelle version est téléchargée, vérifiée (SHA-256) puis installée au
  redémarrage ; en cas d'échec, l'ancienne version est conservée.
- Sauvegarde automatique du profil chaque semaine et avant chaque changement
  de moteur (favoris, historique, mots de passe, cookies, session) ; les 5
  dernières sont gardées.
- Mode sans échec : après deux plantages au démarrage, les préférences
  avancées sont mises de côté et un bandeau l'indique.
- Page de démarrage : épinglez vos sites (★), masquez-en (×), ajoutez-en (+).
- Bouton ⚙ de la page de démarrage : fonds (aurore, océan…) ou votre photo,
  et choix des sections affichées.
- Au premier lancement, une page d'accueil propose thème, couleur, langue,
  protection, moteur de recherche, fond et navigateur par défaut.
- « Récemment fermés » sur la page de démarrage : rouvrez un onglet ou une
  fenêtre fermés en un clic. Touche ? : tous les raccourcis clavier.
- Bloc-notes sur la page de démarrage : à activer dans ⚙. Glissez les sites
  épinglés pour les réordonner.
- Recherche rapide : « !w Guadeloupe » cherche sur Wikipédia, !yt sur
  YouTube, !gh sur GitHub, !m sur la carte OpenStreetMap.
- Réglages > Système > « Ouvrir le dossier » / « Voir le journal » : profil,
  sauvegardes et journaux en un clic ; « Copier le diagnostic » pour
  signaler un problème.
- Plusieurs profils (Perso, Travail…) : Réglages > Système > Profils
  OxideFox. Chacun a ses favoris, mots de passe et réglages, et son
  raccourci « OxideFox (Travail) ». En ligne de commande :
  « oxidefox users new Travail ».
- Onglets conteneurs (clic droit sur +) et traduction des pages sur
  l'ordinateur, sans rien envoyer en ligne.
- Venir de Firefox : fermez les deux navigateurs puis lancez
  « oxidefox import-firefox » (favoris, mots de passe, cookies…).
- Aide : touche F1 dans le navigateur, et docs/GUIDE.fr.md dans ce dossier.
  Agents IA : docs/API.md et examples/mcp. Entreprise : docs/ENTERPRISE.md.

ENGLISH
-------
A complete browser: the engine (Gecko, Mozilla's official unbranded build),
the OxideFox HUD and the Rust daemon are included. Nothing to install.

1. Extract the WHOLE archive into a folder.
2. {start_en}.
{install_en}
{smartscreen_en}
Languages: {langs}. Settings: the start page's "Settings" button, or
`oxidefox config`, `oxidefox doctor`, `oxidefox shortcuts --desktop`,
`oxidefox profile-reset`, `oxidefox default-browser`, `oxidefox backup`,
`oxidefox update`, `oxidefox repair`, `oxidefox users new Work` (separate profiles, each with
its own shortcut; also in Settings > System), `oxidefox import-firefox`
(bookmarks, passwords, cookies from Firefox). Personal Gecko prefs:
user-overrides.js next to config.json. Built in: one-click verified updates
(installed at restart, rolled back on failure), verified profile backups
(weekly by default), a safe mode after two start-up crashes, and pinned
sites on the start page. Help: F1 in the browser, docs/GUIDE.fr.md,
docs/API.md (daemon API), examples/mcp (MCP server for AI agents),
docs/ENTERPRISE.md (admin-policies.json).

Engine: Gecko {version} from {engine_source}. Gecko is licensed under the
Mozilla Public License 2.0, like OxideFox.
"""
    readme = re.sub(r"\boxidefox (?=(config|doctor|shortcuts|profile-reset|default-browser|backup|update|users|import-firefox|install|uninstall)\b)", f"{CLI_NAME} ", readme)
    (stage / "LISEZ-MOI.txt").write_text(readme.replace("\n", "\r\n") if windows else readme, encoding="utf-8", newline="")
    if windows:
        # Double-click installer: per-user copy, no admin rights (see
        # `oxidefox install`). `pause` keeps the result readable.
        (stage / "Installer OxideFox.cmd").write_text(
            "@echo off\r\nchcp 65001 >nul\r\n"
            f'"%~dp0{CLI_NAME}.exe" install --desktop\r\n'
            "pause\r\n",
            encoding="utf-8",
            newline="",
        )

    check_case_collisions(stage)

    # Archive.
    if args.no_archive:
        print(stage)
        return 0
    if windows:
        archive_path = args.out / f"{name}.zip"
        with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
            for path in sorted(stage.rglob("*")):
                if path.is_file():
                    z.write(path, Path(name) / path.relative_to(stage))
    else:
        archive_path = args.out / f"{name}.tar.gz"
        with tarfile.open(archive_path, "w:gz", compresslevel=9) as t:
            t.add(stage, arcname=name)
    log(f"archive: {archive_path} ({archive_path.stat().st_size / 1e6:.1f} MB)")
    print(stage)
    return 0


if __name__ == "__main__":
    sys.exit(main())
