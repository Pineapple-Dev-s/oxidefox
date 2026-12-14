# Platforms

**OxideFox is built for Windows 10 and 11 (x64) only, for now.** The Linux
and macOS packages are paused since December 2026: the work goes into
one system, the one the people building OxideFox use every day.
`v0.13.0-preview.1` is the last release with a Linux archive and a macOS
launcher package. They keep working, but they get no updates, so they also
miss Mozilla's engine security fixes. Do not use them for everyday
browsing.

## What stopped

| Was | Where it lived | Now |
|---|---|---|
| Linux archive (`…-linux-x64.tar.gz`) and its smaller updates | `release.yml` (build, package, test, delta) | not built, not published |
| macOS launcher package (`…-macos-arm64.tar.gz`) | `release.yml` (build) | not built, not published |
| Linux real-browser checks (tour, engine, desktop, system Firefox) | `ci.yml` (`browser`) | removed; the same checks run on Windows |
| Linux memory bench and its budget (`memory-bench`, `bench-gate`) | `ci.yml` (`bench`, `bench-gate`) | removed; the Windows memory lab compares against Brave (`memory-lab.yml`) |
| Reproducible build on Linux | `ci.yml` (`repro`) | removed; the Windows one stays (`repro-windows`) |
| AUR package, Flatpak, desktop/AppStream files | `ci.yml` (`aur`, `flatpak`, `linux-packages`) | not built or checked; the files stay in `packaging/aur`, `packaging/flatpak` and `packaging/linux`, frozen at 0.13 |
| Linux memory-lab row | `memory-lab.yml` | removed |
| Popular-sites check | `sites.yml` | moved to Windows (25 shards of 4 sites) |
| Engine built from source (Linux) | `engine-build.yml` | by hand only (no push or weekly trigger) |

The Linux and macOS code paths in the Rust crates, the scripts and the HUD
stay as they are: nothing was deleted, so they still compile and the unit
tests still cover them. The verification jobs (lint, unit tests, coverage,
fuzzing, mutation testing, supply chain, Gecko prefs) keep running on
Linux runners. They test code and documents, not a Linux product.

## Bringing them back

Every workflow line that was removed is in commit `59deac0` (the last
commit before the pause):

```sh
git show 59deac0:.github/workflows/ci.yml        > /tmp/ci.yml
git show 59deac0:.github/workflows/release.yml   > /tmp/release.yml
git show 59deac0:.github/workflows/memory-lab.yml > /tmp/memory-lab.yml
git show 59deac0:.github/workflows/sites.yml     > /tmp/sites.yml
git show 59deac0:.github/workflows/engine-build.yml > /tmp/engine-build.yml
```

Then bring back the matrix entries and jobs you need, update
`packaging/aur`, `packaging/flatpak` and `packaging/linux` to the current
release, and remove the `skip` on the AUR/Flatpak test in
`browser-ui/tests/packaging.test.mjs`.
