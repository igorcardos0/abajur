"""Verifies every font in packages/brand-assets/fonts with fontTools and prints a Markdown report.

- cmap coverage of the PT-BR set (á à â ã é ê í ó ô õ ú ü ç + capitals, … “ ” ‘ ’ — – º ª);
- glyph count, units per em and the vertical metrics (head / hhea / OS/2);
- a full TTX dump of each file must succeed (no table error);
- Escritorio Pixel: every character of the pixel font data (brand guide §6.1 set) must be in the cmap.
Optionally writes decompressed TTF copies of the WOFF2 files to a directory (used by the specimen renderer).

Usage: python scripts/fonts/check_fonts.py [--ttf-out DIR]
Exit code 1 on any missing character or error.
"""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

from fontTools.ttLib import TTFont

PKG = Path(__file__).resolve().parents[2]
FONTS = PKG / "fonts"
PTBR = "áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ"
PUNCT = "…“”‘’—–ºª"
ASCII = "".join(chr(c) for c in range(0x20, 0x7F))


def main() -> int:
    out_dir = None
    if "--ttf-out" in sys.argv:
        out_dir = Path(sys.argv[sys.argv.index("--ttf-out") + 1])
        out_dir.mkdir(parents=True, exist_ok=True)
    pixel_data = json.loads((PKG / "pixel" / "font" / "escritorio-pixel.json").read_text(encoding="utf8"))
    pixel_chars = set(pixel_data["glyphs"]) | set(pixel_data["composites"])
    files = sorted(p for p in FONTS.rglob("*") if p.suffix in (".woff2", ".ttf"))
    ok = True
    print("| Arquivo | Bytes | Glifos | UPM | hhea asc/desc/gap | OS/2 typo asc/desc/gap | win asc/desc | Faltando (PT-BR + pontuação + ASCII) | TTX |")
    print("|---|---:|---:|---:|---|---|---|---|---|")
    for path in files:
        rel = path.relative_to(FONTS).as_posix()
        font = TTFont(path)
        cmap = font.getBestCmap()
        need = PTBR + PUNCT + ASCII
        if "EscritorioPixel" in path.name:
            need += "".join(sorted(pixel_chars))
        missing = sorted({c for c in need if ord(c) not in cmap})
        try:
            buf = io.StringIO()
            font.saveXML(buf)
            ttx = "ok"
        except Exception as exc:  # noqa: BLE001 - report any table error
            ttx = f"erro: {exc}"
            ok = False
        hhea = font["hhea"]
        os2 = font["OS/2"]
        miss = "".join(missing) if missing else "nenhum"
        if missing:
            ok = False
        print(
            f"| {rel} | {path.stat().st_size} | {len(font.getGlyphOrder())} | {font['head'].unitsPerEm} | "
            f"{hhea.ascent}/{hhea.descent}/{hhea.lineGap} | {os2.sTypoAscender}/{os2.sTypoDescender}/{os2.sTypoLineGap} | "
            f"{os2.usWinAscent}/{os2.usWinDescent} | {miss} | {ttx} |"
        )
        if out_dir is not None and path.suffix == ".woff2":
            font.flavor = None
            font.save(out_dir / (path.stem + ".ttf"))
    print()
    print(f"Conjunto conferido: PT-BR `{PTBR}`, pontuação `{PUNCT}`, ASCII imprimível (95); Escritorio Pixel também os {len(pixel_chars)} caracteres dos dados.")
    print("OK" if ok else "FALHA")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
