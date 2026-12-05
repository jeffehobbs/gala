#!/usr/bin/env python3
"""Generate GALA PWA icons + og-image with Pillow."""

import math
import random
from PIL import Image, ImageDraw

OUT = "/Users/jhobbs/Scripts/gala"
SPLASH = f"{OUT}/dev/splash.jpeg"

PLAYER = [
    ".......WW.......",
    ".......WW.......",
    "......WRRW......",
    "......WRRW......",
    "......WRRW......",
    ".W....WRRW....W.",
    ".WW...WRRW...WW.",
    ".WWW.WWRRWW.WWW.",
    ".WWWWWWRRWWWWWW.",
    "WWWWWW.WW.WWWWWW",
    "WWWWW..WW..WWWWW",
    "WWW....WW....WWW",
    "WW.....WW.....WW",
    "..WW........WW..",
    "..Y..........Y..",
    "................",
]
PAL = {"W": "#f4f6ff", "R": "#ff3b4d", "Y": "#ffd23e"}

ZAKO = [
    "..Y..........Y..",
    "..YY........YY..",
    "..YBB......BBY..",
    "..YBBB....BBBY..",
    "..BBBBBBBBBBBB..",
    "...BBBBBBBBBB...",
    "...BBWWBBWWBB...",
    "...BBWWBBWWBB...",
    "...BBBBBBBBBB...",
    "....BB.YY.BB....",
    "....BB.YY.BB....",
    ".....B....B.....",
]

random.seed(20261205)


def bg(size, pad_frac=0.0, h=None):
    """Deep-space background with vignette + stars."""
    w = size
    if h is None:
        h = size
    img = Image.new("RGB", (w, h), "#04040c")
    d = ImageDraw.Draw(img)
    # radial-ish glow via concentric rounded rects
    cx, cy = w / 2, h * 0.42
    for i in range(24, 0, -1):
        r = (w * 0.7) * i / 24
        t = i / 24
        col = (
            int(4 + 18 * (1 - t)),
            int(4 + 22 * (1 - t)),
            int(12 + 62 * (1 - t)),
        )
        d.ellipse([cx - r, cy - r * 1.05, cx + r, cy + r * 1.05], fill=col)
    # stars
    for _ in range(int(w * 0.55)):
        x, y = random.uniform(0, w), random.uniform(0, h)
        c = random.choice(["#3a4bd8", "#8fa2ff", "#ffffff", "#ffd23e", "#3ad8ff"])
        s = 2 if random.random() < 0.18 else 1
        d.point((x, y), fill=c)
        if s > 1:
            d.rectangle([x - 1, y, x + 1, y], fill=c)
            d.rectangle([x, y - 1, x, y + 1], fill=c)
    return img


def draw_sprite(img, grid, pal, cx, cy, px):
    d = ImageDraw.Draw(img)
    h = len(grid)
    w = len(grid[0])
    x0, y0 = cx - w * px / 2, cy - h * px / 2
    for r, line in enumerate(grid):
        for c, ch in enumerate(line):
            if ch in pal:
                x, y = x0 + c * px, y0 + r * px
                d.rectangle([x, y, x + px - 1, y + px - 1], fill=pal[ch])


def icon(size, maskable=False):
    img = bg(size)
    d = ImageDraw.Draw(img)
    # small zako squadron in the background
    zpx = max(1, size // 48)
    for zx, zy in [(0.22, 0.16), (0.5, 0.12), (0.78, 0.16)]:
        draw_sprite(
            img,
            ZAKO,
            {"B": "#3d8bff", "Y": "#ffd23e", "W": "#ffffff"},
            size * zx,
            size * zy,
            zpx,
        )
    # player ship, centered
    frac = 0.52 if maskable else 0.62
    ppx = max(1, int(size * frac / 16))
    draw_sprite(img, PLAYER, PAL, size / 2, size * 0.58, ppx)
    d2 = ImageDraw.Draw(img)
    # subtle frame for non-maskable
    if not maskable:
        m = max(2, size // 32)
        d2.rectangle(
            [m, m, size - m - 1, size - m - 1],
            outline="#23234d",
            width=max(2, size // 64),
        )
    return img


def og_image():
    """OG image = the splash art (dev/splash.jpeg), center-cropped to 1200x630."""
    img = Image.open(SPLASH).convert("RGB")
    w, h = 1200, 630
    scale = max(w / img.width, h / img.height)
    img = img.resize(
        (round(img.width * scale), round(img.height * scale)), Image.LANCZOS
    )
    left = (img.width - w) // 2
    top = (img.height - h) // 2
    return img.crop((left, top, left + w, top + h))


def main():
    icon(192).save(f"{OUT}/icon-192.png")
    icon(512).save(f"{OUT}/icon-512.png")
    icon(512, maskable=True).save(f"{OUT}/icon-maskable-512.png")
    icon(180).save(f"{OUT}/apple-touch-icon.png")
    icon(48).save(f"{OUT}/favicon.png")
    og_image().save(f"{OUT}/og-image.jpg", quality=90, optimize=True)
    print("icons written")


if __name__ == "__main__":
    main()
