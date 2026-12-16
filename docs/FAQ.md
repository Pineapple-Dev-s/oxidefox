# Frequently asked questions

[En français](FAQ.fr.md)

## Why Gecko, and not Chromium?

Chromium dropped full Manifest V2: uBlock Origin only runs there in its
reduced "Lite" form. On Gecko it runs in full (dynamic filtering, cosmetic
rules, scriptlets). Gecko is also an engine independent of Chromium, with
site isolation (Fission) and enterprise policies and prefs deep enough to
tune it without rebuilding it. The longer answer, Servo included, is in the
[README](../README.md#why-gecko-and-not-chromium-or-servo).

## Is OxideFox a Firefox fork?

No. The engine is Mozilla's own signed Gecko build, unmodified, checked
against Mozilla's chain of trust before it is bundled
([ENGINE.md](ENGINE.md)). OxideFox changes its behaviour with prefs and
enterprise policies (every pref checked against Gecko's source in CI), and
adds a Rust launcher, a local daemon and the HUD extension. Firefox's
security fixes therefore arrive as soon as a new engine is bundled.

## Why uBlock Origin, and not a built-in blocker?

- **It already does the job best**: dynamic filtering, cosmetic rules and
  scriptlets that answer anti-adblock scripts, maintained every day with
  the filter lists' community. A blocker of our own would start years
  behind and need the same daily upkeep.
- **It stays the real one**: the copy bundled is uBlock Origin's release,
  still signed by Mozilla's add-on store and compared with that release in
  CI; OxideFox only sets it through its managed policy (lists, privacy
  settings, quieter updates in the Saver level).
- **Its cost is measured**: about 45 MB for its background page on Windows
  (memory lab), and turned off it saved only 9 to 57 MB at twenty sites
  (round E02b): the pages and scripts it blocks would take memory too.
  OxideFox still browses at about Brave's level with it
  ([MEMORY-LAB.md](MEMORY-LAB.md)).
- **You can change it**: `adblock = false` turns it off, and an
  administrator's policies can install another blocker.

## Why are the Windows files not signed?

A code-signing certificate costs money every year, and OxideFox is a free
project. An application to the SignPath Foundation, which signs open-source
projects for free, is being prepared; until it is granted, no release
claims a signature. Meanwhile, Windows SmartScreen warns on first start.
Every release has a `SHA256SUMS.txt` and a GitHub build attestation, which
OxideFox's updater checks itself before installing anything;
[SIGNING.md](SIGNING.md) shows how to check a download and get past the
warning.

## Does OxideFox send data about me?

No telemetry, no account, nothing sent to its authors. The connections it
does make (engine and uBlock updates, filter lists, the search engine and
AI provider you choose) are listed in [PRIVACY.md](PRIVACY.md).

## Why Windows only?

Linux and macOS builds are paused, so the Windows build gets all the
testing (installer, updater, memory lab). They will come back when they
can be tested as well; see [PLATFORMS.md](PLATFORMS.md).
