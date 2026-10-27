"""Builds Escritorio Pixel (TTF + WOFF2) from pixel/font/escritorio-pixel.json with fontTools FontBuilder.

Each ink pixel is a 100 x 100 unit square; the squares of a glyph are merged into outline contours (boundary
tracing, collinear points removed, outer contours clockwise as TrueType expects). UPM = 1100: at font-size 11px
(or 22px, 33px) every design pixel is exactly 1 (2, 3) CSS px.

Usage (from packages/brand-assets, with the venv in docs/design/.venv):
    ../../docs/design/.venv/Scripts/python scripts/fonts/build_pixel_font.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.timeTools import timestampFromString
from fontTools.pens.ttGlyphPen import TTGlyphPen

PKG = Path(__file__).resolve().parents[2]
SRC = PKG / "pixel" / "font" / "escritorio-pixel.json"
OUT_DIR = PKG / "fonts" / "escritorio-pixel"
PX = 100
UPM = 1100
FAMILY = "Escritorio Pixel"
VERSION = "1.000"


def flatten(data: dict, ch: str) -> list[str] | None:
    comp = data["composites"].get(ch)
    if comp is None:
        g = data["glyphs"].get(ch)
        return list(g["rows"]) if g else None
    base = data["glyphs"][comp["base"]]["rows"]
    mark = data["marks"]["rows"][comp["mark"]]
    bw, mw = len(base[0]), len(mark[0])
    w = max(bw, mw)
    bx, mx = (w - bw) // 2, (w - mw) // 2
    out = [list(("." * bx + r).ljust(w, ".")) for r in base]
    top = data["marks"]["rowsAt"][comp["position"]]
    for dy, row in enumerate(mark):
        for dx, c in enumerate(row):
            if c == "#":
                out[top + dy][mx + dx] = "#"
    return ["".join(r) for r in out]


def contours(rows: list[str], baseline: int) -> list[list[tuple[int, int]]]:
    """Traces the boundary of the ink cells into closed loops (clockwise outer, counter-clockwise holes)."""
    filled = {(x, y) for y, r in enumerate(rows) for x, c in enumerate(r) if c == "#"}
    # Directed unit edges in font coordinates (y up); cell (x, y) spans [x, x+1] x [baseline-y-1, baseline-y].
    edges: dict[tuple[int, int], list[tuple[int, int]]] = {}
    for x, y in filled:
        top = baseline - y
        bot = top - 1
        # Clockwise around the cell: top-left -> top-right -> bottom-right -> bottom-left.
        sides = [
            ((x, top), (x + 1, top), (x, y - 1)),
            ((x + 1, top), (x + 1, bot), (x + 1, y)),
            ((x + 1, bot), (x, bot), (x, y + 1)),
            ((x, bot), (x, top), (x - 1, y)),
        ]
        for a, b, neighbor in sides:
            if neighbor not in filled:
                edges.setdefault(a, []).append(b)
    loops: list[list[tuple[int, int]]] = []
    while edges:
        start = next(iter(edges))
        loop = [start]
        cur = start
        prev_dir = None
        while True:
            nexts = edges[cur]
            # At a corner touching two loops, prefer the right turn (keeps loops simple).
            if len(nexts) > 1 and prev_dir is not None:
                def turn(p: tuple[int, int]) -> int:
                    d = (p[0] - cur[0], p[1] - cur[1])
                    cross = prev_dir[0] * d[1] - prev_dir[1] * d[0]
                    return 0 if cross < 0 else 1
                nexts.sort(key=turn)
            nxt = nexts.pop(0)
            if not nexts:
                del edges[cur]
            prev_dir = (nxt[0] - cur[0], nxt[1] - cur[1])
            cur = nxt
            if cur == start:
                break
            loop.append(cur)
        # Drop collinear points.
        simple = []
        n = len(loop)
        for i in range(n):
            a, b, c = loop[i - 1], loop[i], loop[(i + 1) % n]
            if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) != 0:
                simple.append(b)
        loops.append(simple)
    return loops


def glyph_from_rows(rows: list[str], baseline: int):
    pen = TTGlyphPen(None)
    for loop in contours(rows, baseline):
        pen.moveTo((loop[0][0] * PX, loop[0][1] * PX))
        for p in loop[1:]:
            pen.lineTo((p[0] * PX, p[1] * PX))
        pen.closePath()
    return pen.glyph()


def glyph_name(ch: str) -> str:
    cp = ord(ch)
    if ch == " ":
        return "space"
    return f"uni{cp:04X}" if cp <= 0xFFFF else f"u{cp:05X}"


def main() -> int:
    data = json.loads(SRC.read_text(encoding="utf8"))
    m = data["metrics"]
    baseline = m["baseline"]
    tracking = m["tracking"]
    chars = sorted(set(data["glyphs"]) | set(data["composites"]), key=ord)

    order = [".notdef"]
    glyphs = {".notdef": glyph_from_rows(data["fallback"]["rows"], baseline)}
    metrics = {".notdef": ((len(data["fallback"]["rows"][0]) + tracking) * PX, 0)}
    cmap: dict[int, str] = {}
    for ch in chars:
        rows = flatten(data, ch)
        if rows is None:
            continue
        name = glyph_name(ch)
        order.append(name)
        glyphs[name] = glyph_from_rows(rows, baseline)
        metrics[name] = ((len(rows[0]) + tracking) * PX, 0)
        cmap[ord(ch)] = name
    # U+FFFD shows the fallback box too.
    order.append("uniFFFD")
    glyphs["uniFFFD"] = glyph_from_rows(data["fallback"]["rows"], baseline)
    metrics["uniFFFD"] = metrics[".notdef"]
    cmap[0xFFFD] = "uniFFFD"

    ascent = (baseline) * PX  # 900
    descent = (m["height"] - baseline) * PX  # 200
    fb = FontBuilder(UPM, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap(cmap)
    fb.setupGlyf(glyphs)
    # Left side bearings from the outlines.
    hmtx = {}
    for name in order:
        g = glyphs[name]
        g.recalcBounds(fb.font["glyf"])
        lsb = getattr(g, "xMin", 0) if g.numberOfContours else 0
        hmtx[name] = (metrics[name][0], lsb)
    fb.setupHorizontalMetrics(hmtx)
    fb.setupHorizontalHeader(ascent=ascent, descent=-descent, lineGap=0)
    fb.setupNameTable(
        {
            "copyright": "Copyright 2026 The Escritorio Project Authors",
            "familyName": FAMILY,
            "styleName": "Regular",
            "uniqueFontIdentifier": f"{VERSION};ESCR;EscritorioPixel-Regular",
            "fullName": f"{FAMILY} Regular",
            "version": f"Version {VERSION}",
            "psName": "EscritorioPixel-Regular",
            "manufacturer": "The Escritorio Project Authors",
            "designer": "design-icones-fontes (time Escritorio)",
            "description": "Pixel font of the Escritorio scene: cap height 7 px, x-height 5 px, line 11 px. Use at 11px, 22px or 33px.",
            "licenseDescription": "This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: https://openfontlicense.org",
            "licenseInfoURL": "https://openfontlicense.org",
        }
    )
    fb.setupOS2(
        version=4,
        sTypoAscender=ascent,
        sTypoDescender=-descent,
        sTypoLineGap=0,
        usWinAscent=ascent,
        usWinDescent=descent,
        sxHeight=m["xHeight"] * PX,
        sCapHeight=m["capHeight"] * PX,
        achVendID="ESCR",
        fsType=0,
        fsSelection=0x40 | 0x80,  # REGULAR + USE_TYPO_METRICS
        usWeightClass=400,
        usWidthClass=5,
    )
    fb.setupPost(isFixedPitch=0, underlinePosition=-150, underlineThickness=100)
    # Fixed timestamps: the build is reproducible (same bytes on every run).
    stamp = timestampFromString("Tue Oct 27 00:00:00 2026")
    fb.setupHead(unitsPerEm=UPM, fontRevision=float(VERSION), created=stamp, modified=stamp)
    font = fb.font
    font["head"].flags |= 1 << 3  # integer ppem scaling
    font["OS/2"].ulCodePageRange1 = 1  # Latin 1

    fea = ["languagesystem DFLT dflt;", "languagesystem latn dflt;", "feature kern {"]
    for pair, value in data["kerning"].items():
        a, b = pair[0], pair[1]
        if ord(a) in cmap and ord(b) in cmap:
            fea.append(f"  pos {cmap[ord(a)]} {cmap[ord(b)]} {value * PX};")
    fea.append("} kern;")
    addOpenTypeFeaturesFromString(font, "\n".join(fea))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ttf = OUT_DIR / "EscritorioPixel-Regular.ttf"
    font.save(ttf)
    font.flavor = "woff2"
    font.save(OUT_DIR / "EscritorioPixel-Regular.woff2")
    print(f"EscritorioPixel-Regular.ttf/.woff2: {len(order)} glifos, {len(cmap)} no cmap")
    return 0


if __name__ == "__main__":
    sys.exit(main())
