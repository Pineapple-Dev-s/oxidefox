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

The interface is **native Windows 11**: the pages and the browser frame use
Fluent's Mica base colour, layers one step lighter and 1 px strokes, so
they fade behind the sites you open. No gradients, no glows, no cards
around everything; the accent marks only focus, the primary action and the
current choice.

| Role | Token | Value (dark · light) | Use |
|---|---|---|---|
| Accent (rust oxide) | `--ox-rust` | `#ff4f00` | the default accent: primary buttons, focus, the current tab's marker |
| Base (Mica) | `--ox-obsidian` | `#202020` · `#f3f3f3` | page and window background |
| Layer | `--ox-carbon` | `#2b2b2b` · `#fbfbfb` | text boxes, menus, dialogs |
| Stroke | `--ox-hairline` | `#3a3a3a` · `#e0e0e0` | separators, outlines (1 px) |
| Text | `--ox-titanium` | `#ffffff` · `#1b1b1b` | body text |
| Secondary text | `--ox-muted` | `#c5c5c5` · `#5d5d5d` | hints, counts, captions |
| Caution · Success | `--ox-amber` · `--ox-green` | `#fce100` · `#6ccb5f` | states only, never decoration |

The token names are historical (`obsidian`, `carbon`…); the values are
Windows 11's. Numbers use `tabular-nums`; corners follow Windows 11: 4 px
for controls (`--ox-radius-sm`), 8 px for surfaces and menus
(`--ox-radius`); spacing follows the 4 px scale (`--ox-space-*`).

The accent can be changed by the user (`accent`); everything OxideFox draws
must read well with any accent, so text on the accent is always the
background colour, never white on a light accent. Contrast is at least
4.5:1 for text (WCAG AA).

## Type

- Interface: the system font (Segoe UI Variable on Windows 11, `system-ui` elsewhere), 14 px body, 28 px titles in its Display cut; never a downloaded web font.
- Code, ports, selectors and slot ids: the system monospace (`ui-monospace`,
  Cascadia/Consolas on Windows).
- No web fonts are downloaded: the browser makes no request for its own
  look.

## Logo

The logo is a geometric fox head: rust and amber facets, a titanium muzzle
cut by the dark nose bridge, two green eyes, on an obsidian rounded tile. It
was chosen in December 2026 from generated concepts, then redrawn as
vectors so it stays sharp from 16 to 1024 px.

- **One source:** `scripts/brand.py` describes the fox once (the left half of
  its facets, mirrored) and writes every file that carries it. Change the
  drawing there, never by hand, then run `python3 scripts/brand.py`;
  `scripts/verify.sh` fails while a committed SVG differs from it
  (`--check`).
- `assets/brand/logo.svg` is the logo on its tile (docs, the site);
  `assets/brand/logo-mark.svg` the fox alone, for light or busy
  backgrounds; `browser-ui/icons/icon.svg` the HUD's icon.
- `engine/branding/` holds the app icon: `oxidefox.svg`, the PNG sizes
  (16 … 1024 px; 16–32 px draw the fox larger in its tile, where every
  pixel of the face counts), `oxidefox.ico` (Windows window, taskbar and
  `OxideFox.exe`) and `oxidefox.icns` (`OxideFox.app`).
  `scripts/package-browser.py` copies them into the release.
- `assets/brand/wallpaper.svg` is the 4K desktop wallpaper. The site
  publishes it as PNG for Windows (Settings > Personalisation > Background):
  `assets/brand/wallpaper-3840x2160.png` and `wallpaper-1920x1080.png`.
- `assets/brand/hero.jpg` (1280 × 640) is the README banner and the
  repository's social preview (Settings > General > Social preview):
  `python3 scripts/brand.py --hero` draws the logo and the tagline over
  `hero-background.jpg`, a generated illustration with no text.
- Keep clear space of a quarter of the logo's width around it; do not
  recolour, stretch, outline or add effects. Never put it on the accent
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
no personal data (use example.org, the sample pages or the workbench). The
README's screenshots are in `assets/screenshots/`: the pages at 1280 px
with rounded corners and a 1 px hairline border, and `browser-agent.jpg`,
the real window from CI. CI's real-browser jobs upload fresh captures of
the packaged browser as the `OxideFox-screenshots-*` artifacts and publish
1280 px JPEGs in the `screenshot · …` check runs.
