#!/usr/bin/env python3
"""Offline, reproducible WOFF2 packaging of the full Google Sans v14.000 variable fonts.

Inputs: GoogleSans.ttf and GoogleSans-Italic.ttf from the pinned Google Fonts
commit documented in ui-r13/fonts/README.md. No network, subsetting, name editing,
font installation or output over the repository's existing 2 MiB limit.
Run with FontTools 4.69.1 and Brotli 1.2.1.
"""
import argparse
import hashlib
from pathlib import Path
import tempfile

import brotli
import fontTools
from fontTools.ttLib import TTFont, woff2

PINS = {
    "GoogleSans": (
        "d0a87d835a944b8b40d0e82a5651bb59ab97b936a2aeed5946eb57e7b2a3a90a",
        "c16442410e76972a65c2e0b783bd9c87a78b3ca35e44fff5ea9d3f9d50d03653",
    ),
    "GoogleSans-Italic": (
        "b6662abd2131cad1b248750149a7f2b644f871ebcc9af7fe4cd1135cd290b6d1",
        "c713409ea0e74ee2377761dc4105181d725cc541a7deb07e3442139d1aaa9f87",
    ),
}
AXES = {"opsz": (17., 18., 18.), "wght": (400., 400., 700.), "GRAD": (-50., 0., 200.)}
REQUIRED_TEXT = (
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
    "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя"
    "\u0301\u0308"  # stress and diaeresis combining marks
    "!?.,:;()[]{}<>/+-=—–«»“”’"
)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def inspect(path):
    with TTFont(path, recalcTimestamp=False) as font:
        cmap = font.getBestCmap()
        axes = {a.axisTag: (a.minValue, a.defaultValue, a.maxValue) for a in font["fvar"].axes}
        names = {i: font["name"].getDebugName(i) for i in (0, 1, 2, 4, 5, 6, 13, 14)}
        if axes != AXES or any(ord(char) not in cmap for char in REQUIRED_TEXT):
            raise ValueError(f"{path.name}: axes or Russian/English coverage mismatch")
        return cmap, font.getGlyphOrder(), axes, names

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_dir", type=Path)
    parser.add_argument("output_dir", type=Path)
    args = parser.parse_args()
    if fontTools.__version__ != "4.69.1" or brotli.__version__ != "1.2.1":
        raise RuntimeError("Pinned FontTools 4.69.1 and Brotli 1.2.1 required")
    if not args.output_dir.is_dir() or any((args.output_dir / (stem + ".woff2")).exists() for stem in PINS):
        raise ValueError("Output directory must already exist and contain no target WOFF2 files")
    with tempfile.TemporaryDirectory(prefix="google-sans-", dir=args.output_dir) as temp:
        stage = Path(temp)
        for stem, (src_hash, dst_hash) in PINS.items():
            src = args.input_dir / (stem + ".ttf")
            dst = stage / (stem + ".woff2")
            if digest(src) != src_hash:
                raise ValueError(f"{src.name}: source SHA256 mismatch")
            expected = inspect(src)
            woff2.compress(str(src), str(dst))
            if digest(dst) != dst_hash or dst.stat().st_size > 2 * 1024 * 1024:
                raise ValueError(f"{dst.name}: pinned output SHA256 or source size limit mismatch")
            if inspect(dst) != expected:
                raise ValueError(f"{dst.name}: WOFF2 coverage, glyph order, axes or font names changed")
        for stem in PINS:
            name = stem + ".woff2"
            destination = args.output_dir / name
            # Exclusive create: never overwrite a font in an existing output directory.
            with destination.open("xb") as target:
                target.write((stage / name).read_bytes())
            print(f"{name}: {destination.stat().st_size} bytes, SHA256 {digest(destination)}")

if __name__ == "__main__":
    main()
