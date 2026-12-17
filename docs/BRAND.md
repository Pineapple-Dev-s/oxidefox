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

The interface is **"Spaces"**, in the spirit of Arc and Zen: the browser is
a calm frame around the page. The window is a soft gradient generated from
the user's accent; the page floats on it as a rounded card; tabs live in a
vertical rail that expands on hover. Chrome recedes, the page is the
figure.

| Role | Token | Value (dark · light) | Use |
|---|---|---|---|
| Accent (rust oxide) | `--ox-rust` | `#ff4f00` | the default accent: primary buttons, focus, the current choice |
| Base (Nocturne · Paper) | `--ox-obsidian` | `#141318` · `#f6f4f0` | page and window background |
| Surface | `--ox-carbon` | `#1e1d24` · `#ffffff` | cards, text boxes, menus, dialogs |
| Stroke | `--ox-hairline` | `#2f2d38` · `#e6e1d9` | separators, outlines (1 px) |
| Text | `--ox-titanium` | `#f5f4f8` · `#1c1a21` | body text |
| Secondary text | `--ox-muted` | `#bcb9c8` · `#55515c` | descriptions, captions |
| Tertiary text | `--ox-faint` | `#9792a6` · `#686370` | labels, hints, counts |
| Caution · Success | `--ox-amber` · `--ox-green` | `#f5c451` · `#5ad19a` | states only, never decoration |

**Generated colour.** Everything colourful comes from the one accent the
user picks (`accent`), mixed in OKLCH: `--ox-accent-2` and `--ox-accent-3`
are its neighbours on the colour wheel (±40°, an analogous harmony, as in
Zen's gradient generator), `--ox-space-bg` the soft "space" gradient behind
the start page and the window, `--ox-grad` the small gradient of the
primary marks. Any accent therefore gives a coherent space, never a clash.

**Hierarchy by weight and colour, not size** (Refactoring UI): three text
greys (text, muted, faint), weights 400/500/600–650, one primary
accent-filled action per screen; everything else is quiet until hovered.

**Scales.** Spacing 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 px
(`--ox-space-*`); type 12 · 13 · 14 · 16 · 18 · 20 · 24 · 30 · 36 px
(`--ox-text-*`); corners 8 px for controls (`--ox-radius-sm`), 12 px for
surfaces (`--ox-radius`), 16 px for cards (`--ox-radius-lg`), 22 px for the
big command field (`--ox-radius-xl`); short soft motion
(`--ox-fast` 120 ms, `--ox-slow` 240 ms), none with reduced motion.

The token names are historical (`obsidian`, `carbon`…). Text on the
accent is dark or light by its luminance, never white on a light accent.
Contrast is at least 4.5:1 for every text colour on the base and surface,
in both themes (WCAG AA; a test checks it).

## Type

- Interface: **Inter** (variable, latin and latin-ext, 133 KB), 14 px body,
  line height 1.5, with its `cv11`/`ss01`/`ss03` alternates.
- Display: **Instrument Serif** for the few big titles (the start page's
  greeting, the welcome page) — the serif accent of Arc's style.
- Both are bundled in `browser-ui/src/design/fonts/` (SIL Open Font
  License, texts alongside) and never downloaded: the browser makes no
  request for its own look.
- Code, ports, selectors and slot ids: the system monospace (`ui-monospace`,
  Cascadia/Consolas on Windows).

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
README's screenshots are in `assets/screenshots/`: six captures of the
packaged browser by CI's Windows screenshot tour (the window, the start
page, Search, Settings, Customise, the welcome page; the tour's profile uses
the green accent). A manual CI run with *publish_screenshots* commits fresh
ones to the branch it runs on. CI's real-browser jobs upload fresh captures of
the packaged browser as the `OxideFox-screenshots-*` artifacts and publish
1280 px JPEGs in the `screenshot · …` check runs.
