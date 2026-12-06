#!/usr/bin/env python3
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Draw the OxideFox logo and write every file that carries it.

The fox is described once, as the left half of a symmetrical set of facets
(`LEFT`, in a 1536-unit design grid whose axis is x = 793). This script
mirrors it, writes the SVGs, and — when `resvg_py` is installed
(`pip install resvg_py`) — the PNG sizes, the Windows `.ico` and the macOS
`.icns` (both built from PNGs with the standard library alone):

    python3 scripts/brand.py            # write everything
    python3 scripts/brand.py --check    # fail if a committed SVG is stale
    python3 scripts/brand.py --hero     # assets/brand/hero.jpg (resvg_py, Pillow)

Outputs:
    engine/branding/oxidefox.svg          the app icon (dark rounded tile)
    engine/branding/oxidefox-<N>.png      16 … 1024 px
    engine/branding/oxidefox.ico          16, 24, 32, 48, 64, 128, 256
    engine/branding/oxidefox.icns         16 … 1024 (PNG entries)
    assets/brand/logo.svg                 same tile, for docs and the site
    assets/brand/logo-mark.svg            the fox alone, transparent
    browser-ui/icons/icon.svg             the HUD's icon (the tile)
    assets/brand/wallpaper.svg            the 4K desktop wallpaper
    assets/brand/hero.jpg                 README banner and social preview (--hero)
"""

import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AXIS = 793.0  # the design's vertical axis in the 1536 grid
GRID = 1536.0

# Palette (docs/BRAND.md): rust accent, amber, titanium, green, obsidian.
RUST = ("#ff4f00", "#ff6d1a")
AMBER = ("#ffb000", "#ff9a1f")
BROW = ("#ff4f00", "#ff9a2e")
MUZZLE = "#f4f4f6"
EYE = "#10b981"
TILE = ("#18181b", "#09090b")
HAIRLINE = "#27272a"

# Left-half facets: (fill, points). Points are (x, y) in the 1536 grid; a
# point written ("q", cx, cy, x, y) is a quadratic curve to (x, y).
LEFT = [
    ("rust", [(340, 215), (615, 488), (393, 687), (340, 505)]),  # ear
    ("amber", [(397, 388), (538, 612), (440, 662), (405, 592)]),  # inner ear
    ("rust", [(393, 687), (640, 915), (497, 970), (285, 853)]),  # cheek
    ("amber", [(285, 853), (497, 970), (663, 1255), ("q", 430, 1090, 285, 853)]),  # jaw
]
# Facets that cross the axis, drawn whole (left half given, mirrored here).
CENTER = [
    # brow: a triangle from the top of the head down between the eyes
    ("brow", [(620, 488), ("q", 793, 474, 966, 488), (793, 830)]),
    # muzzle: white, cut by the dark nose bridge
    (
        "muzzle",
        [(497, 970), (640, 915), (712, 965), (737, 1102), (703, 1145), (793, 1212)],
    ),
]
EYES = [(580, 747), (693, 813), (615, 813)]


def mirror(point):
    if point[0] == "q":
        _, cx, cy, x, y = point
        return ("q", 2 * AXIS - cx, cy, 2 * AXIS - x, y)
    return (2 * AXIS - point[0], point[1])


class Frame:
    """Maps the 1536 grid onto a square viewBox of `size`, the fox scaled to
    `scale` of the design and centred."""

    def __init__(self, size, scale):
        self.size = size
        self.k = size / GRID * scale
        # the fox spans x 285…1301 and y 215…1350: centre it
        self.cx = AXIS
        self.cy = (215 + 1350) / 2

    def xy(self, x, y):
        return (
            round(self.size / 2 + (x - self.cx) * self.k, 2),
            round(self.size / 2 + (y - self.cy) * self.k, 2),
        )


def path(frame, points, close=True):
    out = []
    for i, p in enumerate(points):
        if p[0] == "q":
            cx, cy = frame.xy(p[1], p[2])
            x, y = frame.xy(p[3], p[4])
            out.append(f"Q{cx:g} {cy:g} {x:g} {y:g}")
        else:
            x, y = frame.xy(*p)
            out.append(f"{'M' if i == 0 else 'L'}{x:g} {y:g}")
    return "".join(out) + ("Z" if close else "")


def fox(frame, prefix):
    """The fox's SVG elements."""
    parts = []
    for kind, pts in LEFT:
        right = [mirror(p) for p in pts]
        for half in (pts, right):
            parts.append(f'<path d="{path(frame, half)}" fill="url(#{prefix}-{kind})"/>')
    brow = CENTER[0][1]
    parts.append(f'<path d="{path(frame, brow)}" fill="url(#{prefix}-brow)"/>')
    m = CENTER[1][1]
    # muzzle: down the left side to the nose, back up the right side, then
    # the chin from the right jaw corner round to the left one
    outline = list(m) + [mirror(p) for p in reversed(m[:-1])] + [mirror((663, 1255)), (793, 1350), (663, 1255)]
    parts.append(f'<path d="{path(frame, outline)}" fill="{MUZZLE}"/>')
    for eye in (EYES, [mirror(p) for p in EYES]):
        parts.append(f'<path d="{path(frame, eye)}" fill="{EYE}"/>')
    return parts


def gradients(prefix, size):
    def lin(name, stops, x2="0", y2="1"):
        a, b = stops
        return (
            f'<linearGradient id="{prefix}-{name}" x1="0" y1="0" x2="{x2}" y2="{y2}">'
            f'<stop offset="0" stop-color="{a}"/><stop offset="1" stop-color="{b}"/></linearGradient>'
        )

    return "".join(
        [
            lin("rust", RUST),
            lin("amber", AMBER),
            lin("brow", BROW),
            lin("tile", TILE, "1", "1"),
        ]
    )


def svg(size=256, tile=True, label="OxideFox", small=False):
    """The logo; `small` enlarges the fox inside the tile for 16–32 px,
    where every pixel of the face counts."""
    prefix = "oxf"
    frame = Frame(size, (1.1 if small else 0.94) if tile else 1.3)
    body = []
    if tile:
        r = size * 0.22
        body.append(f'<rect width="{size}" height="{size}" rx="{r:g}" fill="url(#{prefix}-tile)"/>')
        w = size / 128
        body.append(
            f'<rect x="{w / 2:g}" y="{w / 2:g}" width="{size - w:g}" height="{size - w:g}" '
            f'rx="{r - w / 2:g}" fill="none" stroke="{HAIRLINE}" stroke-width="{w:g}"/>'
        )
    else:
        # without a tile the dark mask between the facets would vanish on a
        # light page: draw the head's silhouette in obsidian underneath
        left = [(340, 215), (615, 488)]
        right = [mirror(p) for p in reversed(left)]
        jaw = [(1301, 853), ("q", 1156, 1090, 923, 1255), (793, 1350), (663, 1255), ("q", 430, 1090, 285, 853)]
        outline = left + right + [mirror((340, 505)), mirror((393, 687))] + jaw + [(393, 687), (340, 505)]
        body.append(f'<path d="{path(frame, outline)}" fill="{TILE[1]}" stroke="{TILE[1]}" stroke-width="{size / 64:g}" stroke-linejoin="round"/>')
    body += fox(frame, prefix)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" '
        f'viewBox="0 0 {size} {size}" role="img" aria-label="{label}">\n'
        f"<defs>{gradients(prefix, size)}</defs>\n" + "\n".join(body) + "\n</svg>\n"
    )


def wallpaper():
    """The 4K desktop wallpaper: the fox large and slightly faded on the
    brand's near-black with a rust glow (the site publishes PNG copies)."""
    prefix = "oxw"
    size = 1500
    frame = Frame(size, 1.3)
    fox_parts = "\n    ".join(fox(frame, prefix))
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="2160" viewBox="0 0 3840 2160" role="img" aria-label="OxideFox wallpaper">
  <!-- Written by scripts/brand.py: the logo's fox, large and faded, on the
       brand's near-black, with a rust glow. -->
  <defs>
    <radialGradient id="oxw-glow" cx="0.72" cy="0.42" r="0.7">
      <stop offset="0" stop-color="#ff4f00" stop-opacity="0.2"/>
      <stop offset="0.45" stop-color="#ff4f00" stop-opacity="0.05"/>
      <stop offset="1" stop-color="#09090b" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="oxw-bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#09090b"/>
      <stop offset="1" stop-color="#121216"/>
    </linearGradient>
    {gradients(prefix, size)}
  </defs>
  <rect width="3840" height="2160" fill="url(#oxw-bg)"/>
  <rect width="3840" height="2160" fill="url(#oxw-glow)"/>
  <g transform="translate(2010 160)" opacity="0.88">
    {fox_parts}
  </g>
  <text x="320" y="1880" fill="#fafafa" fill-opacity="0.85" font-family="Segoe UI, Inter, system-ui, sans-serif" font-size="120" font-weight="700" letter-spacing="4">OxideFox</text>
  <text x="324" y="1960" fill="#a1a1aa" font-family="Segoe UI, Inter, system-ui, sans-serif" font-size="48">Gecko · Rust · no tab ever unloaded</text>
</svg>
"""


def dib(png):
    """A 32-bit BMP icon entry (BITMAPINFOHEADER, bottom-up BGRA, then the
    1-bit AND mask) from PNG bytes, as classic .ico readers expect for the
    small sizes; None without Pillow."""
    try:
        import io

        from PIL import Image
    except ImportError:
        return None
    im = Image.open(io.BytesIO(png)).convert("RGBA")
    w, h = im.size
    px = im.load()
    head = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    color = bytearray()
    mask = bytearray()
    stride = ((w + 31) // 32) * 4
    for y in range(h - 1, -1, -1):
        row = bytearray(stride)
        for x in range(w):
            r, g, b, a = px[x, y]
            color += bytes((b, g, r, a))
            if a == 0:
                row[x // 8] |= 0x80 >> (x % 8)
        mask += row
    return head + bytes(color) + bytes(mask)


def ico(pngs):
    """A Windows .ico: BMP entries below 256 px (PNG when Pillow is
    missing), a PNG entry for 256 px."""
    head = struct.pack("<HHH", 0, 1, len(pngs))
    offset = 6 + 16 * len(pngs)
    entries, data = b"", b""
    for size, png in pngs:
        dim = 0 if size >= 256 else size
        body = (dib(png) if size < 256 else None) or png
        entries += struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(body), offset + len(data))
        data += body
    return head + entries + data


ICNS_TYPES = {16: b"icp4", 32: b"icp5", 64: b"icp6", 128: b"ic07", 256: b"ic08", 512: b"ic09", 1024: b"ic10"}


def icns(pngs):
    """A macOS .icns of PNG entries."""
    body = b""
    for size, png in pngs:
        kind = ICNS_TYPES.get(size)
        if kind:
            body += kind + struct.pack(">I", len(png) + 8) + png
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def outputs():
    return {
        ROOT / "engine/branding/oxidefox.svg": svg(256),
        ROOT / "assets/brand/logo.svg": svg(256, label="OxideFox logo"),
        ROOT / "assets/brand/logo-mark.svg": svg(256, tile=False, label="OxideFox"),
        ROOT / "browser-ui/icons/icon.svg": svg(256, label="OxideFox"),
        ROOT / "assets/brand/wallpaper.svg": wallpaper(),
    }


HERO_FONTS = [
    "/usr/share/fonts/truetype/open-sans/OpenSans-Bold.ttf",
    "/tmp/fonts/fonts/Open_Sans/OpenSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
HERO_TEXT_FONTS = [
    "/usr/share/fonts/truetype/open-sans/OpenSans-Regular.ttf",
    "/tmp/fonts/fonts/Open_Sans/OpenSans-Regular.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
]


def hero():
    """assets/brand/hero.png (1280 x 640, also the repository's social
    preview): the background illustration, the logo and the tagline. Needs
    resvg_py and Pillow; the text is drawn with Open Sans (or DejaVu Sans)."""
    import base64
    import io

    import resvg_py
    from PIL import Image

    fonts = [f for f in HERO_FONTS + HERO_TEXT_FONTS if Path(f).exists()]
    bold = next((Path(f).stem for f in HERO_FONTS if Path(f).exists()), "sans")
    family = "Open Sans" if "OpenSans" in bold else "DejaVu Sans"
    background = Image.open(ROOT / "assets/brand/hero-background.jpg").convert("RGB")
    w, h = 1280, 640
    k = max(w / background.width, h / background.height)
    background = background.resize((round(background.width * k), round(background.height * k)), Image.LANCZOS)
    left = (background.width - w) // 2
    background = background.crop((left, 0, left + w, h))
    buf = io.BytesIO()
    background.save(buf, "JPEG", quality=90)
    bg = base64.b64encode(buf.getvalue()).decode()
    logo = base64.b64encode(svg(256).encode()).decode()
    pills = ["uBlock Origin built in", "No telemetry", "Rust daemon", "AI agents ask first"]
    from PIL import ImageFont

    regular = next((f for f in HERO_TEXT_FONTS if Path(f).exists()), None)
    measure = ImageFont.truetype(regular, 17) if regular else None
    x, row = 96, []
    for label in pills:
        width = 48 + (measure.getlength(label) if measure else len(label) * 9.6)
        row.append(
            f'<rect x="{x}" y="470" width="{width:g}" height="40" rx="20" fill="#121216" fill-opacity="0.85" stroke="#3f3f46"/>'
            f'<circle cx="{x + 18}" cy="490" r="4" fill="#ff4f00"/>'
            f'<text x="{x + 30}" y="496" font-size="17" fill="#e4e4e7">{label}</text>'
        )
        x += width + 12
    page = f"""<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{w}" height="{h}" viewBox="0 0 {w} {h}" font-family="{family}">
<defs><linearGradient id="fade" x1="0" y1="0" x2="1" y2="0">
<stop offset="0" stop-color="#09090b" stop-opacity="0.96"/><stop offset="0.5" stop-color="#09090b" stop-opacity="0.75"/><stop offset="0.75" stop-color="#09090b" stop-opacity="0"/></linearGradient></defs>
<image width="{w}" height="{h}" xlink:href="data:image/jpeg;base64,{bg}"/>
<rect width="{w}" height="{h}" fill="url(#fade)"/>
<image x="96" y="118" width="112" height="112" xlink:href="data:image/svg+xml;base64,{logo}"/>
<text x="90" y="340" font-size="96" font-weight="700" fill="#f4f4f6" letter-spacing="-2">Oxide<tspan fill="#ff4f00">Fox</tspan></text>
<text x="96" y="398" font-size="28" fill="#d4d4d8">A Gecko browser that blocks trackers, stays light,</text>
<text x="96" y="436" font-size="28" fill="#d4d4d8">and lets AI agents help — only with your permission.</text>
{''.join(row)}
<text x="96" y="572" font-size="18" fill="#a1a1aa">Windows · Linux · macOS (launcher) — open source, MPL-2.0 — français · English</text>
</svg>"""
    png = bytes(resvg_py.svg_to_bytes(svg_string=page, font_files=fonts, skip_system_fonts=True))
    (ROOT / "assets/brand/hero.png").write_bytes(png)
    out = Image.open(io.BytesIO(png)).convert("RGB")
    out.save(ROOT / "assets/brand/hero.jpg", "JPEG", quality=88, optimize=True, progressive=True)
    (ROOT / "assets/brand/hero.png").unlink()
    print("brand: assets/brand/hero.jpg written")


def main(argv):
    if "--hero" in argv:
        hero()
        return 0
    files = outputs()
    if "--check" in argv:
        stale = [str(p.relative_to(ROOT)) for p, text in files.items() if not p.exists() or p.read_text() != text]
        if stale:
            print("brand: stale, run python3 scripts/brand.py: " + ", ".join(stale))
            return 1
        print("brand: logo files up to date")
        return 0
    for p, text in files.items():
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
    try:
        import resvg_py
    except ImportError:
        print("brand: SVGs written; install resvg_py for the PNG, .ico and .icns files")
        return 0
    master = files[ROOT / "engine/branding/oxidefox.svg"]
    small = svg(256, small=True)
    pngs = {}
    for size in (16, 24, 32, 48, 64, 96, 128, 256, 512, 1024):
        source = small if size <= 32 else master
        pngs[size] = bytes(resvg_py.svg_to_bytes(svg_string=source, width=size, height=size))
        (ROOT / f"engine/branding/oxidefox-{size}.png").write_bytes(pngs[size])
    (ROOT / "engine/branding/oxidefox.ico").write_bytes(ico([(s, pngs[s]) for s in (16, 24, 32, 48, 64, 128, 256)]))
    (ROOT / "engine/branding/oxidefox.icns").write_bytes(icns([(s, pngs[s]) for s in sorted(ICNS_TYPES)]))
    print("brand: SVGs, 10 PNG sizes, oxidefox.ico and oxidefox.icns written")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
