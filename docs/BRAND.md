# OxideFox brand guide

How OxideFox looks and sounds, so the browser, the site, the release notes
and contributions stay consistent. The values below are the ones in
`browser-ui/src/design/tokens.css`; a test checks that they match.

## Name

- **OxideFox**, one word, capital O and F. Never "Oxide Fox", "Oxidefox" or
  "OF".
- The command-line tools are `oxidefox` and `oxidefox-cli`, in lower case
  and code style.
- OxideFox runs on Mozilla's Gecko engine. Say so plainly ("built on
  Gecko, the engine of Firefox") and never suggest that Mozilla endorses
  OxideFox; "Firefox" is a Mozilla trademark.

## Colours

| Role | Token | Value | Use |
|---|---|---|---|
| Accent (rust oxide) | `--ox-rust` | `#ff4f00` | the one accent: primary buttons, focus, the active tab, links in the HUD |
| Background (obsidian) | `--ox-obsidian` | `#09090b` | dark pages and panels |
| Surface (carbon) | `--ox-carbon` | `#121216` | cards, toasts, headers |
| Border (hairline) | `--ox-hairline` | `#27272a` | separators, outlines (1 px) |
| Text (titanium) | `--ox-titanium` | `#f4f4f6` | body text on dark |
| Secondary text | `--ox-muted` | `#a1a1aa` | hints, counts, captions |
| Warning · Success | `--ox-amber` · `--ox-green` | `#ffb000` · `#10b981` | states only, never decoration |

Numbers use `tabular-nums`; corners are 8 px (6 px for small controls);
spacing follows the 4 px scale (`--ox-space-*`).

The accent can be changed by the user (`accent`); everything OxideFox draws
must read well with any accent, so text on the accent is always the
background colour, never white on a light accent. Contrast is at least
4.5:1 for text (WCAG AA).

## Type

- Interface: the system font (`system-ui`, Segoe UI on Windows), 13–16 px.
- Code, ports, selectors and slot ids: the system monospace (`ui-monospace`,
  Cascadia/Consolas on Windows).
- No web fonts are downloaded: the browser makes no request for its own
  look.

## Logo

- `assets/brand/wallpaper.svg` is the desktop wallpaper (vector, so it
  scales to any screen). The site publishes it as PNG for Windows
  (Settings > Personalisation > Background):
  `assets/brand/wallpaper-3840x2160.png` and `wallpaper-1920x1080.png`.
- `assets/brand/logo.svg` is the vector logo, `browser-ui/icons/icon.svg`
  the square icon the HUD uses; the window and taskbar icons (`oxidefox.ico`
  and the PNG sizes) live in the engine branding folder that
  `scripts/package-browser.py` copies into the release. Use the SVG
  wherever possible.
- Keep clear space of a quarter of the logo's width around it; do not
  recolour, stretch, outline or add effects.
- On light backgrounds use the logo as it is; never put it on the accent
  colour.

## Voice

- Short sentences, plain words, the user's language (French and English are
  first-class).
- Say what happens and what it costs: "Sync sends your data to Mozilla's
  servers, encrypted end to end" rather than "Enable sync".
- **Never promise what cannot be proven:** no "zero tracking", "unhackable",
  "100 % private" or "no virus". Say what is blocked and what is not, with a
  link to [PRIVACY.md](PRIVACY.md).
- A lowered protection is always named as such, and OxideFox asks before it
  happens.
- Errors say what went wrong and what to do next, without blaming the user.

## Screenshots

Take them in the dark theme with the default accent, at 100 % scaling, with
no personal data (use example.org, the sample pages or the workbench).
