#!/usr/bin/env python3
"""Derive the round-screen images from the square-screen ones, and draw the
settings (gear) button for both. Run after render_frames.py.

    watch/assets/common.s/   square watches (designed at 390 px wide)
    watch/assets/common.r/   round watches  (designed at 480 px wide)

Zepp's build scales each folder to the exact screen of the watch, so one
size per shape is enough. Needs Pillow (pip install pillow).
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SQUARE = os.path.join(ROOT, "watch", "assets", "common.s")
ROUND = os.path.join(ROOT, "watch", "assets", "common.r")
CRAB_ROUND = (108, 90)       # small on round screens: Claude's answer gets the room


def gear(size, bg, fg, ss=8):
    big = size * ss
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse((0, 0, big - 1, big - 1), fill=bg)
    c = big / 2
    r_out, r_in, r_hole = big * 0.30, big * 0.22, big * 0.09
    teeth = 8
    pts = []
    for i in range(teeth * 4):
        a = 2 * math.pi * i / (teeth * 4) - math.pi / 2
        r = r_out if i % 4 in (0, 1) else r_in
        pts.append((c + r * math.cos(a), c + r * math.sin(a)))
    d.polygon(pts, fill=fg)
    d.ellipse((c - r_in * 0.95, c - r_in * 0.95, c + r_in * 0.95, c + r_in * 0.95), fill=fg)
    d.ellipse((c - r_hole, c - r_hole, c + r_hole, c + r_hole), fill=bg)
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(os.path.join(ROUND, "anim"), exist_ok=True)
    names = ["idle.png"] + ["anim/" + n for n in sorted(os.listdir(os.path.join(SQUARE, "anim")))]
    for name in names:
        Image.open(os.path.join(SQUARE, name)).convert("RGBA").resize(CRAB_ROUND, Image.LANCZOS) \
            .save(os.path.join(ROUND, name))
    # Some round watches show app icons at 248 px.
    Image.open(os.path.join(SQUARE, "icon.png")).convert("RGBA").resize((248, 248), Image.LANCZOS) \
        .save(os.path.join(ROUND, "icon.png"))
    for folder, size in ((SQUARE, 44), (ROUND, 60)):
        gear(size, (34, 34, 34, 255), (190, 190, 190, 255)).save(os.path.join(folder, "gear.png"))
        gear(size, (85, 85, 85, 255), (255, 255, 255, 255)).save(os.path.join(folder, "gear_p.png"))
    print("round assets and gear buttons written")


if __name__ == "__main__":
    main()
