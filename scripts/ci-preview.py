"""Shrink a CI screenshot into a small JPEG preview (CI only; needs Pillow).

Usage: python scripts/ci-preview.py <in.png> <out.jpg>
"""

import sys

from PIL import Image


def main() -> None:
    """Resize to at most 720 px wide and save as a quality-45 JPEG."""
    image = Image.open(sys.argv[1]).convert("RGB")
    image.thumbnail((720, 2000))
    image.save(sys.argv[2], "JPEG", quality=45, optimize=True)


if __name__ == "__main__":
    main()
