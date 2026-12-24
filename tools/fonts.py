#!/usr/bin/env python3
"""Make the small fonts of the answer page, and the table of their letter widths
(the watch cannot measure text in a custom font).

Usage: fonts.py <folder with Roboto.ttf and RobotoMono.ttf from github.com/google/fonts>
Needs fonttools (pip install fonttools).
"""
import json
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

WATCH = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "watch")
WANTED = list(range(0x20, 0x7F)) + list(range(0xA0, 0x180)) + [ord(c) for c in "–—‘’“”„…•‹›€™−×≤≥≈≠"]


def main(src):
    fonts = {
        "text": instantiateVariableFont(TTFont(os.path.join(src, "Roboto.ttf")), {"wght": 400, "wdth": 100}),
        "bold": instantiateVariableFont(TTFont(os.path.join(src, "Roboto.ttf")), {"wght": 700, "wdth": 100}),
        "code": instantiateVariableFont(TTFont(os.path.join(src, "RobotoMono.ttf")), {"wght": 400}),
    }
    chars = [c for c in WANTED if all(c in f.getBestCmap() for f in fonts.values())]
    data = {"chars": "".join(map(chr, chars))}
    for name, font in fonts.items():
        em, cmap = font["head"].unitsPerEm, font.getBestCmap()
        widths = [round(font["hmtx"][cmap[c]][0] * 1000 / em) for c in chars]
        data[name] = {"ascent": round(font["hhea"].ascent / em, 3), "widths": widths if name != "code" else widths[:1]}
        options = subset.Options(hinting=False, layout_features=[])
        cut = subset.Subsetter(options)
        cut.populate(unicodes=chars)
        cut.subset(font)
        for shape in "rs":
            folder = os.path.join(WATCH, "assets", "common." + shape, "fonts")
            os.makedirs(folder, exist_ok=True)
            font.save(os.path.join(folder, name + ".ttf"))
    with open(os.path.join(WATCH, "utils", "fontdata.js"), "w", encoding="utf-8") as f:
        f.write("// Written by tools/fonts.py: letter widths in 1/1000 of the text size.\nexport const FONTS = "
                + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main(sys.argv[1])
