# Changelog

All notable changes to OxideFox. Versions are preview releases; the download
for each one is on the [Releases page](https://github.com/Pineapple-Dev-s/oxidefox/releases).

## 0.6.2-preview.1

- Windows: a clear message (in French on French systems) when OxideFox is run from inside the `.zip` instead of an extracted folder; the most common start errors are explained in French in the error dialog.
- CLI: `oxidefox-cli open <url>…` opens pages in the running window; `oxidefox-cli logs [--lines n] [--path]` prints the end of the launch log.
- Daemon: request and header lines are bounded (no unbounded buffering of a newline-free stream), a new connection must finish its handshake within 10 seconds, at most 256 connections are served at once, and a failed accept no longer stops it.
- Settings: "Dangerous site protection" (Safe Browsing with local lists, on), "Website notifications" (ask or block the requests) and "Show the full address"; every changed setting shows its default with a Reset button; Ctrl+, opens the settings.
- Tab context menu: close duplicate tabs.
- CLI: `oxidefox-cli version` and documented exit codes.
- Privacy: tracking parameters (`fbclid`, `gclid`, …) are stripped from links, with "Copy Clean Link" in the context menu.
- Memory saver: a fixed 256 MB disk cache and session saves every 30 seconds.
- Middle-click autoscroll on every system.
- Browser chrome: sleeping tabs are dimmed; visible keyboard focus rings; reduced motion and Windows high-contrast themes are honoured.
- The launch log starts with the OxideFox version, the system and the program path.
- README: a Windows troubleshooting table; live CI badge.
- `docs/AUTOCRITIQUE.md`: a 510-point self-review of the browser, with what is done and what is open.

## 0.6.1-preview.1

- **Fix:** double-clicking `OxideFox.exe` flashed a console window and closed. Windows file names ignore case, so the command-line tool `oxidefox.exe` overwrote `OxideFox.exe` during extraction. The tool is now `oxidefox-cli.exe`; packaging refuses names that differ only by case and checks that `OxideFox.exe` is a GUI program; CI and the release workflow launch `OxideFox.exe` exactly as a double-click does.
- Double-clicking `oxidefox-cli.exe` starts the browser instead of printing the help and closing.

## 0.6.0-preview.1

- Memory levels (standard, saver, extreme) and sleeping tabs, measured in CI on six real sites.
- The HUD content script loads on demand.
- A byte-based JSON parser (−37 % peak memory, 1.7× faster).
- The daemon shares a trap log and a skills vault between the HUD and agents.
- Updates are staged once for all profiles and installed only when every profile is closed.

## 0.5.0-preview.1

- Separate OxideFox profiles (`--user`, `oxidefox users`, Settings > System > Profiles), each with its own accent.
- Container tabs and on-device page translation.
- Autoplay, downloads and Picture-in-Picture settings; a sticky section bar in Settings.
- Reorderable pinned sites; a What's new page after a feature update.

## 0.4.0-preview.1

- Welcome page on first start (theme, accent, search engine, background, default browser, language, protection level).
- Self-update with SHA-256 verification; automatic profile backups.
- Default-browser registration, crash guard with safe mode, log rotation.
- Many settings: HTTPS-Only, clear on exit, custom search engines, density, bookmarks bar, text size, smooth scrolling, website dark mode, search suggestions.
- Start page: pinned sites, recently closed tabs, notepad, quick-search bangs, keyboard-shortcuts sheet, custom backgrounds.
- Start-failure dialog in French with an Open-the-log button.

## 0.3.0-preview.1

- The standalone browser: `oxidefox launch`, the `OxideFox` desktop entry point, a bundled unbranded Gecko engine and real-browser CI.

## 0.2.0-preview.1

- The 15 capability slots implemented for real, the WebSocket daemon, the hardened profile, the HUD extension and the first Windows release.
