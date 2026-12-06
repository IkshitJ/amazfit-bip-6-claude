#!/usr/bin/env python3
"""Render the 3D pixel-crab-with-hammer frames for the watch app.

The crab is rebuilt from the logo as a voxel model (same 12x8 pixel grid),
given depth, and drawn with a small software renderer: orthographic camera,
flat-shaded faces, painter's-algorithm ordering, 4x supersampling.

The look is tuned for an OLED watch: pure black background, saturated
colours, and a bloom pass so the hot metal, sparks and impact flash glow.

Usage: render_frames.py <assets_dir>
Writes anim/work_0..N.png (hammer strike loop, the crab's eyes following the
hammer), idle.png (hammer put away, eyes on you), icon.png.
"""
import math
import os
import random
import shutil
import sys

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

ORANGE = (255, 124, 82)   # the logo's orange, pushed brighter for OLED
BLACK = (8, 6, 6)
WOOD = (196, 128, 70)
STEEL = (214, 224, 240)
ANVIL = (92, 104, 132)
HOT = (255, 150, 40)      # the glowing piece on the anvil
COOL = (120, 40, 24)

# The logo, one character per pixel block: # body, e eye.
LOGO = [
    "..########..",
    "..#e####e#..",
    "############",
    "############",
    "..########..",
    "..########..",
    "..#.#..#.#..",
    "..#.#..#.#..",
]
DEPTH = 3
W, H, SS = 300, 250, 4            # frame size and supersampling factor
SCALE = 13.0                      # pixels per voxel
FRAMES = 32                       # one strike per loop; played at 30 fps on the watch
BEATS = 16.0                      # the motion below is timed in 16 "beats" per loop
IMPACT_BEAT = 11.0
GAZE = 0.42                       # how far the eyes slide towards what they watch, in voxels
LIGHT = np.array([-0.35, 0.75, 0.55])
LIGHT = LIGHT / np.linalg.norm(LIGHT)

# Unit cube faces: (normal, 4 corner offsets)
FACES = [
    ((0, 0, 1), [(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]),
    ((0, 0, -1), [(1, 0, 0), (0, 0, 0), (0, 1, 0), (1, 1, 0)]),
    ((1, 0, 0), [(1, 0, 1), (1, 0, 0), (1, 1, 0), (1, 1, 1)]),
    ((-1, 0, 0), [(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)]),
    ((0, 1, 0), [(0, 1, 1), (1, 1, 1), (1, 1, 0), (0, 1, 0)]),
    ((0, -1, 0), [(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)]),
]


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def box(lo, hi, color, xform=None, glow=False):
    """Faces of an axis-aligned box, optionally transformed by (R, t).
    A glowing box is drawn unshaded and also feeds the bloom pass."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    out = []
    for normal, corners in FACES:
        pts = np.array([lo + (hi - lo) * np.array(c) for c in corners])
        n = np.array(normal, float)
        if xform is not None:
            R, t = xform
            pts = pts @ R.T + t
            n = R @ n
        out.append((pts, n, color, glow))
    return out


def crab_faces(dy=0.0, arm_lift=0.0, squash=1.0, look_at=None):
    """Voxel crab; hidden faces between neighbouring voxels are dropped.
    `squash` scales its height (it flattens a little as the hammer lands).
    The eyes slide across the face towards the point `look_at` (x, y)."""
    cells = {}
    for r, row in enumerate(LOGO):
        for c, ch in enumerate(row):
            if ch != ".":
                for z in range(DEPTH):
                    cells[(c - 6, 7 - r, z)] = ch
    out = []
    for (x, y, z), ch in cells.items():
        lift = arm_lift if x >= 4 and 4 <= y <= 5 else 0.0   # the hammer arm
        for normal, corners in FACES:
            nb = (x + normal[0], y + normal[1], z + normal[2])
            if nb in cells and lift == 0.0:
                continue
            pts = np.array([(x + c[0], (y + c[1]) * squash + dy + lift, z + c[2]) for c in corners], float)
            out.append((pts, np.array(normal, float), ORANGE, False))
    # Eyes: black squares lying just in front of the face, free to move on it.
    gx = gy = 0.0
    if look_at is not None:
        vx, vy = look_at[0] - 0.0, look_at[1] - (6.5 * squash + dy)
        d = math.hypot(vx, vy) or 1.0
        gx, gy = GAZE * vx / d, GAZE * vy / d
    front = DEPTH + 0.05
    for (x, y, z), ch in cells.items():
        if ch == "e" and z == 0:
            pts = np.array([(x + cx + gx, (y + cy) * squash + dy + gy, front) for cx, cy in ((0, 0), (1, 0), (1, 1), (0, 1))], float)
            out.append((pts, np.array((0, 0, 1), float), BLACK, "overlay"))
    return out


def hammer_faces(angle_deg, pivot):
    """Hammer swinging in the screen plane around the crab's hand."""
    xf = (rot_z(math.radians(angle_deg)), np.array(pivot, float))
    faces = box((-0.6, -0.3, -0.3), (4.4, 0.3, 0.3), WOOD, xf)          # handle
    faces += box((3.6, -1.3, -0.8), (5.2, 1.3, 0.8), STEEL, xf)          # head
    return faces


class Camera:
    def __init__(self, size=(W, H), scale=SCALE, center=(4.1, 3.7, 1.5), yaw=-0.5, pitch=0.3):
        self.V = rot_x(pitch) @ rot_y(yaw)
        self.w, self.h = size[0] * SS, size[1] * SS
        self.size, self.k, self.center = size, scale * SS, np.array(center, float)

    def project(self, p):
        q = (np.asarray(p, float) - self.center) @ self.V.T
        return (self.w / 2 + q[..., 0] * self.k, self.h / 2 - q[..., 1] * self.k), q[..., 2]


def render(faces, cam, streaks=(), flash=0.0, flash_at=None):
    """Draw the scene on black, then add bloom from everything that glows."""
    base = Image.new("RGB", (cam.w, cam.h), (0, 0, 0))
    glow = Image.new("RGB", (cam.w, cam.h), (0, 0, 0))
    db, dg = ImageDraw.Draw(base), ImageDraw.Draw(glow)
    items = []
    for pts, n, col, emissive in faces:
        if (cam.V @ n)[2] <= 0.02:               # facing away from the camera
            continue
        (sx, sy), depth = cam.project(pts)
        shade = 1.0 if emissive else 0.58 + 0.58 * max(0.0, float(n @ LIGHT))
        rgb = tuple(int(min(255, ch * shade)) for ch in col)
        # An "overlay" face (the eyes) is painted on the surface under it: always on top, never glowing.
        key = 1e9 if emissive == "overlay" else float(depth.mean())
        items.append((key, list(zip(sx, sy)), rgb, emissive is True))
    items.sort(key=lambda it: it[0])
    for _, poly, rgb, emissive in items:
        db.polygon(poly, fill=rgb)
        dg.polygon(poly, fill=rgb if emissive else (0, 0, 0))   # non-glowing faces hide glow behind them
    for p0, p1, rgb, width in streaks:
        (x0, y0), _ = cam.project(p0)
        (x1, y1), _ = cam.project(p1)
        for d in (db, dg):
            d.line([(x0, y0), (x1, y1)], fill=rgb, width=max(1, int(width * cam.k)))
    if flash > 0 and flash_at is not None:
        (fx, fy), _ = cam.project(flash_at)
        r = 1.6 * flash * cam.k
        dg.ellipse([fx - r, fy - r, fx + r, fy + r], fill=(255, 236, 190))
        r *= 0.45
        db.ellipse([fx - r, fy - r, fx + r, fy + r], fill=(255, 250, 235))
    base = base.resize(cam.size, Image.LANCZOS)
    glow = glow.resize(cam.size, Image.LANCZOS)
    wide = glow.filter(ImageFilter.GaussianBlur(11))
    tight = glow.filter(ImageFilter.GaussianBlur(3))
    out = ImageChops.add(base, wide)
    return ImageChops.add(out, tight.point(lambda v: int(v * 0.7)))


PIVOT = (6.3, 5.0, 1.5)
ANVIL_BOX = [((8.6, 0.0, 0.2), (12.4, 0.9, 2.8)), ((9.3, 0.9, 0.6), (11.7, 1.5, 2.4)), ((8.2, 1.5, 0.2), (12.8, 2.3, 2.8))]
INGOT = ((9.3, 2.3, 0.9), (11.5, 2.75, 2.1))
IMPACT = (10.4, 2.9, 1.5)


def ease(t):
    return t * t * (3 - 2 * t)


def beat(i):
    return i * BEATS / FRAMES


def lerp(table, x):
    """Value of `table` (one entry per beat) at fractional position x."""
    x = max(0.0, min(len(table) - 1.0, x))
    k = min(int(x), len(table) - 2)
    return table[k] + (table[k + 1] - table[k]) * (x - k)


def pose(i):
    """(hammer angle, crab bob, squash) for frame i: slow wind-up, fast strike."""
    down, up = -26.0, 112.0
    b = beat(i)
    if b <= 8:                                  # wind up
        t = ease(b / 8.0)
        return down + (up - down) * t, 0.25 * t, 1.0
    if b < IMPACT_BEAT:                         # swing down, accelerating
        t = ((b - 8) / (IMPACT_BEAT - 8)) ** 2
        return up + (down - up) * t, 0.25 * (1 - t), 1.0
    age = b - IMPACT_BEAT                       # hit, small bounce, settle
    return down + lerp((0, 7, 3, 0, 0, 0), age), lerp((-0.28, -0.12, -0.04, 0, 0, 0), age), lerp((0.93, 0.97, 0.99, 1, 1, 1), age)


def make_sparks():
    rng = random.Random(7)
    parts = []
    for _ in range(18):
        a = math.radians(rng.uniform(12, 168))
        speed = rng.uniform(0.9, 2.1)
        parts.append((math.cos(a) * speed, math.sin(a) * speed * 0.9 + 0.3, rng.uniform(-0.5, 0.9), rng.randint(4, 6)))
    return parts


SPARKS = make_sparks()


def spark_streaks(i):
    """Sparks keep flying after the impact frame and wrap around the loop."""
    age = (beat(i) - IMPACT_BEAT) % BEATS
    out = []
    for vx, vy, vz, life in SPARKS:
        if age >= life:
            continue

        def at(t):
            return (IMPACT[0] + vx * t, IMPACT[1] + vy * t - 0.16 * t * t, IMPACT[2] + vz * t)
        f = age / float(life)
        rgb = (255, int(245 - 150 * f), int(190 - 180 * f))        # white-hot to orange to red
        out.append((at(age + 0.15), at(age + 1.0), rgb, 0.16 * (1 - 0.6 * f)))
    return out


def scene(i, working=True):
    """Working: the crab swings the hammer and watches it all the way down.
    Otherwise the hammer is put away and the crab looks straight at you."""
    angle, bob, squash = pose(i) if working else (-26.0, 0.0, 1.0)
    lift = max(0.0, (angle + 26) / 138.0) * 0.9         # arm follows the hammer up
    if working:
        pivot = (PIVOT[0], PIVOT[1] * squash + bob + lift, PIVOT[2])
        a = math.radians(angle)
        head = (pivot[0] + 4.4 * math.cos(a), pivot[1] + 4.4 * math.sin(a))
        faces = crab_faces(dy=bob, arm_lift=lift, squash=squash, look_at=head)
        faces += hammer_faces(angle, pivot)
    else:
        faces = crab_faces()
    for lo, hi in ANVIL_BOX:
        faces += box(lo, hi, ANVIL)
    if working:
        heat = max(0.0, 1.0 - ((beat(i) - IMPACT_BEAT) % BEATS) / 7.0)   # flares on each hit, then cools a little
        hot = tuple(int(c + (w - c) * heat * 0.75) for c, w in zip(HOT, (255, 244, 200)))
        faces += box(INGOT[0], INGOT[1], hot, glow=True)
    else:
        faces += box(INGOT[0], INGOT[1], COOL)
    return faces


def main():
    out = sys.argv[1]
    anim = os.path.join(out, "anim")
    shutil.rmtree(anim, ignore_errors=True)
    os.makedirs(anim)
    cam = Camera()
    for i in range(FRAMES):
        flash = lerp((1.0, 0.45, 0.0, 0.0), (beat(i) - IMPACT_BEAT) % BEATS)
        render(scene(i), cam, spark_streaks(i), flash, IMPACT).save(os.path.join(anim, "work_%d.png" % i))
    # Not working: hammer put away, the piece on the anvil gone cool.
    render(scene(0, working=False), cam).save(os.path.join(out, "idle.png"))
    # App icon: crab alone on a dark rounded tile.
    tile = Image.new("RGBA", (124 * SS, 124 * SS), (0, 0, 0, 0))
    ImageDraw.Draw(tile).rounded_rectangle([0, 0, 124 * SS - 1, 124 * SS - 1], radius=28 * SS, fill=(255, 255, 255, 255))
    mask = tile.resize((124, 124), Image.LANCZOS).split()[3]
    crab = render(crab_faces(), Camera(size=(124, 124), scale=7.6, center=(0, 4.0, 1.5), yaw=-0.45, pitch=0.28))
    icon = Image.composite(ImageChops.add(crab, Image.new("RGB", (124, 124), (26, 24, 23))), Image.new("RGB", (124, 124)), mask).convert("RGBA")
    icon.putalpha(mask)
    icon.save(os.path.join(out, "icon.png"))
    print("wrote %d frames + idle.png + icon.png to %s" % (FRAMES, out))


if __name__ == "__main__":
    main()
