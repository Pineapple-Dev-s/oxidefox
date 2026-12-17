# OxideFox's engine

## Today: Mozilla's build, configured

The releases ship Mozilla's **unbranded** Firefox build (Gecko), downloaded
from Mozilla's Taskcluster index by `scripts/package-browser.py`, then
renamed to OxideFox in its `omni.ja`, trimmed of the files OxideFox never
runs (updater, crash reporter, telemetry helpers) and configured by an
engine script, policies and preferences. That build is compiled by Mozilla
with **PGO and LTO** (profile-guided and link-time optimisation), which
makes it faster than any build a CI runner can afford.

## Now: OxideFox's own build, from source

`scripts/engine-build.py` and `engine/build/mozconfig` compile Gecko from
**Mozilla's release source** (`firefox-<version>.source.tar.xz`, its SHA-256
checked against Mozilla's `SHA256SUMS`):

- **OxideFox's branding built in** (`browser/branding/oxidefox`, made from
  Mozilla's "unofficial" branding with OxideFox's name and icons) instead
  of rewriting strings after the fact;
- **Mozilla's updater, maintenance service, crash reporter and
  default-browser agent not compiled at all** (`--disable-updater`,
  `--disable-maintenance-service`, `--disable-crashreporter`,
  `--disable-default-browser-agent`), rather than deleted afterwards;
- no telemetry upload switched on (`MOZ_TELEMETRY_REPORTING` and
  `MOZ_DATA_REPORTING` unset);
- Mozilla's pinned toolchains (`--enable-bootstrap`), so the build is
  reproducible from the recipe.

The **Engine build** workflow (`.github/workflows/engine-build.yml`) runs it
on Linux x64, by hand only since December 2026 (OxideFox ships for
Windows only for now, see [PLATFORMS.md](PLATFORMS.md); it used to run when
the recipe changed and every Sunday): download,
verify, brand, `mach build` (which fetches Mozilla's pinned toolchains), `mach package`, then a smoke
test (the engine starts headless and draws a page, and the branding is in
`omni.ja`), in a short job of its own that can also be run alone on an
earlier build (*Run workflow* with `smoke_from_run`). First result
(December 2026): Gecko 162.0 compiled from source on a standard GitHub
runner in 60 to 77 minutes; the smoke test found the OxideFox name in the
branding (`brand.ftl` and the about-dialog files) and the engine started and
drew a page. The archive is kept 30 days as the `oxidefox-gecko-linux-x64`
artifact; `scripts/package-browser.py --gecko-archive <it>` turns it into
an OxideFox release folder.

## What is not done yet (said plainly)

- **The releases do not ship it yet.** A CI build has no PGO/LTO; it will
  replace Mozilla's build only once the memory lab and a speed test show
  it at least as light and as fast. Until then, the claim "recompiled
  engine" would be false.
- **Windows and macOS** builds from source are not set up: Windows needs
  Mozilla's clang-cl cross toolchain and the Windows SDK (or a 6-hour
  native build), macOS an Apple SDK. Linux came first because it was the
  only one a free CI runner finished. With Windows the only system shipped
  for now, the Windows releases keep Mozilla's PGO-optimised Windows
  engine; a Windows build from source is the next step for this work, not
  started.
- **Engine-level memory changes** (the reason to own the build: allocator
  settings, process limits that preferences cannot reach) are only worth
  making once the plain build is proven equal; each will go through the
  memory lab like every preference did.
