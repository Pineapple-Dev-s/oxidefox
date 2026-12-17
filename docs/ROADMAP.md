# Roadmap

Where OxideFox is going, in rough order. Dates are not promised; the
[self-critique](AUTOCRITIQUE.md) lists every known gap item by item, and the
[CHANGELOG](../CHANGELOG.md) what already shipped.

## Now (0.7 previews)

- Settings for everyday use: downloads folder, sleep exceptions, interface
  text size, backup frequency and retention, stable update channel.
- Verified backups (SHA-256 per file), Firefox profile import, cache
  cleanup, shell completion and per-command help in the CLI.
- Daemon API versioning and per-method statistics; Python, Node and MCP
  examples; API, enterprise and French getting-started documentation.

## Next

- **Trust on Windows:** Authenticode-signed executables (needs a code-signing
  certificate), version information and icon on `oxidefox-cli.exe`, an
  optional per-user installer registered in "Installed apps".
- **Updates:** download progress and size, resumable downloads, signed
  release manifests (not only SHA-256), rollback to the previous version.
- **Measured performance in CI:** cold and warm start time, new-tab time,
  idle CPU, memory after a second start, compared on the same sites with
  Chrome and Brave, published with each release.
- **Accessibility:** automated checks of the internal pages, keyboard and
  screen-reader passes (NVDA).

## Later

- Self-hostable, end-to-end encrypted sync of bookmarks and settings.
- When Linux and macOS come back ([PLATFORMS.md](PLATFORMS.md), paused
  since December 2026): native packages (`.deb`, `.rpm`, Flatpak,
  AppImage) and a standalone macOS app with the engine included, signed and
  notarised.
- Agent features with explicit permission: a per-site prompt before an
  agent reads a page, and a log of what agents read.

## Not planned

- Telemetry, accounts, or any OxideFox server: the browser must keep
  working with nothing but the release archive.
- Forking Gecko: OxideFox configures and packages Mozilla's engine; engine
  changes go upstream.
