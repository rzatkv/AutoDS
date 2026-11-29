#!/usr/bin/env python3
"""Generate the AutoDS PWA icons as PNG from the SVG design.

Replicates frontend/public/icons/icon-192.svg (and icon-maskable.svg)
pixel-for-pixel in spirit, using only Pillow + numpy — no rsvg-convert,
ImageMagick, inkscape, cairosvg or chromium is available in this VM.

Design (512x512 viewBox, all coordinates below are in that space):
  - background: diagonal gradient #1e2a5a -> #111827 -> #0f2449,
    rounded rect rx=112 (full-bleed square for the maskable icon)
  - 3 dark rows #1a1e33 with #3b4a7a stroke, rx=16
  - status dots: #22c55e / #f59e0b / #7b6cff + dim #2e3352
  - accent bars: horizontal gradient #c1165e -> #6d5df6 -> #7b6cff
  - connector lines #3b4a7a

Outputs (written next to the SVGs in frontend/public/icons/):
  - icon-192.png      192x192, rounded corners
  - icon-512.png      512x512, rounded corners
  - icon-maskable.png 512x512, full-bleed, mark inside the central 80%
    safe zone (the SVG's translate(51.2) scale(0.8) transform)

The maskable mark is the same drawing scaled by 0.8 and offset by 10%
on each side, exactly as in icon-maskable.svg.

Usage:  python3 frontend/scripts/make-pwa-icons.py
Run from the repository root or from frontend/; the script finds the
icons directory relative to its own location.
"""

from __future__ import annotations

import os
import sys

import numpy as np
from PIL import Image, ImageDraw

# ---------------------------------------------------------------- colors

BG_STOPS = [(0.00, (0x1E, 0x2A, 0x5A)),   # #1e2a5a
            (0.55, (0x11, 0x18, 0x27)),   # #111827
            (1.00, (0x0F, 0x24, 0x49))]   # #0f2449

ACCENT_STOPS = [(0.00, (0xC1, 0x16, 0x5E)),  # #c1165e
                (0.50, (0x6D, 0x5D, 0xF6)),  # #6d5df6
                (1.00, (0x7B, 0x6C, 0xFF))]  # #7b6cff

ROW_FILL = (0x1A, 0x1E, 0x33)     # #1a1e33
ROW_STROKE = (0x3B, 0x4A, 0x7A)   # #3b4a7a
DOT_DIM = (0x2E, 0x33, 0x52)      # #2e3352
DOT_COLORS = [(0x22, 0xC5, 0x5E),  # #22c55e green
              (0xF5, 0x9E, 0x0B),  # #f59e0b amber
              (0x7B, 0x6C, 0xFF)]  # #7b6cff violet

VIEWBOX = 512
SUPERSAMPLE = 2  # render at 2x, downscale with LANCZOS for smooth edges


def _lerp_stops(stops, t):
    """Interpolate a multi-stop gradient. t is a float array in [0, 1]."""
    positions = np.array([s[0] for s in stops], dtype=np.float64)
    channels = np.array([s[1] for s in stops], dtype=np.float64)  # (n, 3)
    out = np.zeros(t.shape + (3,), dtype=np.float64)
    for c in range(3):
        out[..., c] = np.interp(t, positions, channels[:, c])
    return np.clip(out, 0, 255).astype(np.uint8)


def diagonal_background(size):
    """Diagonal gradient (top-left -> bottom-right) as an RGB image."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float64)
    t = (x / (size - 1) + y / (size - 1)) / 2.0
    return Image.fromarray(_lerp_stops(BG_STOPS, t), mode="RGB")


def horizontal_accent(size):
    """Horizontal accent gradient as an RGB image."""
    x = np.tile(np.linspace(0.0, 1.0, size), (size, 1))
    return Image.fromarray(_lerp_stops(ACCENT_STOPS, x), mode="RGB")


# ---------------------------------------------------------------- drawing
# All geometry is expressed in the 512 viewBox, then scaled by `s`
# (supersample * output/512) and translated by `ox, oy` (maskable offset).

ROWS_Y = (118, 217, 316)
ROW_H = 78
ROW_X, ROW_W, ROW_RX = 116, 280, 16
DOT_CX = (148, 176)
DOT_CY = (157, 256, 355)
DOT_R = 9
# (x, y, height) of the three accent bars in each row; width 14, rx 7.
BAR_ROWS = ((142, 30), (132, 40), (150, 22),
            (241, 30), (231, 40), (249, 22),
            (340, 30), (330, 40), (348, 22))
BAR_X = (316, 338, 360)
BAR_W, BAR_RX = 14, 7
LINE_X0, LINE_X1 = 212, 292


def _s(v, s, o):
    return v * s + o


def draw_mark(base, accent, scale, ox, oy):
    """Draw the three rows, dots, accent bars and connector lines."""
    size = base.width
    draw = ImageDraw.Draw(base)
    s = scale  # viewBox units -> pixels

    # Connector lines first (under the bars, as in the SVG paint order
    # the path comes after the bars — draw lines first, bars over them;
    # visually identical since they do not overlap).
    for cy in DOT_CY:
        draw.line([(_s(LINE_X0, s, ox), _s(cy, s, oy)),
                   (_s(LINE_X1, s, ox), _s(cy, s, oy))],
                  fill=ROW_STROKE, width=max(1, round(4 * s)))

    # Dark rows with stroke.
    for y in ROWS_Y:
        draw.rounded_rectangle(
            [(_s(ROW_X, s, ox), _s(y, s, oy)),
             (_s(ROW_X + ROW_W, s, ox), _s(y + ROW_H, s, oy))],
            radius=ROW_RX * s, fill=ROW_FILL,
            outline=ROW_STROKE, width=max(1, round(2 * s)))

    # Status dots.
    for row, cy in enumerate(DOT_CY):
        for col, cx in enumerate(DOT_CX):
            color = DOT_COLORS[row] if col == 0 else DOT_DIM
            r = DOT_R * s
            draw.ellipse([(_s(cx, s, ox) - r, _s(cy, s, oy) - r),
                          (_s(cx, s, ox) + r, _s(cy, s, oy) + r)],
                         fill=color)

    # Accent bars: mask the horizontal gradient through rounded rects.
    mask = Image.new("L", (size, size), 0)
    mdraw = ImageDraw.Draw(mask)
    for i, (y, h) in enumerate(BAR_ROWS):
        x = BAR_X[i % 3]
        mdraw.rounded_rectangle(
            [(_s(x, s, ox), _s(y, s, oy)),
             (_s(x + BAR_W, s, ox), _s(y + h, s, oy))],
            radius=BAR_RX * s, fill=255)
    base.paste(accent, (0, 0), mask)


def make_icon(px, maskable):
    """Render one icon at `px` pixels square. Returns an RGBA image."""
    render = px * SUPERSAMPLE
    bg = diagonal_background(render)
    accent = horizontal_accent(render)
    scale = render / VIEWBOX
    if maskable:
        # Full-bleed background; mark inside the central 80% safe zone:
        # translate(51.2) scale(0.8) in viewBox units.
        ox = oy = 0.10 * render
        mark_scale = scale * 0.8
    else:
        ox = oy = 0.0
        mark_scale = scale
    draw_mark(bg, accent, mark_scale, ox, oy)
    icon = bg.convert("RGBA")
    if not maskable:
        # Rounded corners rx=112 (viewBox units).
        corner = Image.new("L", (render, render), 0)
        ImageDraw.Draw(corner).rounded_rectangle(
            [0, 0, render - 1, render - 1],
            radius=112 * scale, fill=255)
        icon.putalpha(corner)
    if render != px:
        icon = icon.resize((px, px), Image.LANCZOS)
    return icon


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    out_dir = os.path.normpath(os.path.join(here, "..", "public", "icons"))
    os.makedirs(out_dir, exist_ok=True)
    jobs = [("icon-192.png", 192, False),
            ("icon-512.png", 512, False),
            ("icon-maskable.png", 512, True)]
    for name, px, maskable in jobs:
        path = os.path.join(out_dir, name)
        make_icon(px, maskable).save(path, format="PNG", optimize=True)
        print(f"wrote {path} ({px}x{px}"
              f"{', maskable' if maskable else ''})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
