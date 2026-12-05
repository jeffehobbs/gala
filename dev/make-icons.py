#!/usr/bin/env python3
"""Generate GALA PWA icons + og-image with Pillow."""

import math
import random
from PIL import Image, ImageDraw, ImageFont

OUT = "/Users/jhobbs/Scripts/gala"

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
    w, h = 1200, 630
    img = bg(w, h=h)
    d = ImageDraw.Draw(img)
    # decorative fleet
    zpx = 6
    for zx, zy in [(0.14, 0.2), (0.3, 0.14), (0.7, 0.14), (0.86, 0.2)]:
        draw_sprite(
            img,
            ZAKO,
            {"B": "#3d8bff", "Y": "#ffd23e", "W": "#ffffff"},
            w * zx,
            h * zy,
            zpx,
        )
    draw_sprite(img, PLAYER, PAL, w * 0.5, h * 0.78, 9)
    # title
    try:
        font = ImageFont.truetype(
            "/System/Library/Fonts/Supplemental/Arial Black.ttf", 150
        )
    except OSError:
        font = ImageFont.load_default()
    text = "GALA"
    bbox = d.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    tx, ty = (w - tw) / 2 - bbox[0], h * 0.3 - bbox[1]
    # glow layers
    for off, col in [(6, "#3d0b18"), (3, "#ff3b4d")]:
        d.text((tx + off, ty + off), text, font=font, fill=col)
    d.text((tx, ty), text, font=font, fill="#ffd23e")
    # tagline
    try:
        small = ImageFont.truetype(
            "/System/Library/Fonts/Supplemental/Arial Black.ttf", 30
        )
    except OSError:
        small = font
    tag = "ARCADE GALACTIC DEFENSE"
    tb = d.textbbox((0, 0), tag, font=small)
    d.text(
        ((w - (tb[2] - tb[0])) / 2 - tb[0], h * 0.52 - tb[1]),
        tag,
        font=small,
        fill="#3ad8ff",
    )
    return img


def main():
    icon(192).save(f"{OUT}/icon-192.png")
    icon(512).save(f"{OUT}/icon-512.png")
    icon(512, maskable=True).save(f"{OUT}/icon-maskable-512.png")
    icon(180).save(f"{OUT}/apple-touch-icon.png")
    icon(48).save(f"{OUT}/favicon.png")
    og_image().save(f"{OUT}/og-image.jpg", quality=88)
    print("icons written")


if __name__ == "__main__":
    main()
