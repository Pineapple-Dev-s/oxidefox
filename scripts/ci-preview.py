"""Turn a CI screenshot into a JPEG readable through the API (CI only; needs
Pillow). Good enough for the README: up to 1280 px wide, quality 82.

Usage: python scripts/ci-preview.py <in.png> <out.jpg>
"""

import sys

from PIL import Image


def main() -> None:
    """Resize to at most 1280 px wide and save as a quality-82 JPEG."""
    image = Image.open(sys.argv[1]).convert("RGB")
    image.thumbnail((1280, 2400))
    image.save(sys.argv[2], "JPEG", quality=82, optimize=True, progressive=True)


if __name__ == "__main__":
    main()
