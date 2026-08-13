#!/usr/bin/env python3
"""Generates the PWA icons: a stylised 5x5 bingo card with a daubed diagonal.

Pure standard library, so there's no image dependency to install.
Run from the repo root:  python3 tools/make-icons.py
"""

import os
import struct
import zlib

BG = (0x0F, 0x12, 0x20)
EMPTY = (0x33, 0x3A, 0x63)
DAUB = (0xFF, 0x4D, 0x7D)

# Which squares are daubed: the main diagonal plus the free centre.
DAUBED = {(i, i) for i in range(5)}


def render(size):
    """Returns a size x size RGB pixel buffer as a list of bytearrays."""
    pad = round(size * 0.11)
    inner = size - pad * 2
    gap = max(1, round(inner * 0.045))
    cell = (inner - gap * 4) / 5

    rows = [bytearray(BG * size) for _ in range(size)]

    for gy in range(5):
        for gx in range(5):
            color = DAUB if (gy, gx) in DAUBED else EMPTY
            x0 = round(pad + gx * (cell + gap))
            y0 = round(pad + gy * (cell + gap))
            x1 = round(x0 + cell)
            y1 = round(y0 + cell)
            radius = max(1, round(cell * 0.22))

            for y in range(y0, min(y1, size)):
                for x in range(x0, min(x1, size)):
                    # Knock the corners off so the squares read as rounded.
                    dx = min(x - x0, x1 - 1 - x)
                    dy = min(y - y0, y1 - 1 - y)
                    if dx < radius and dy < radius:
                        if (radius - dx) ** 2 + (radius - dy) ** 2 > radius ** 2:
                            continue
                    rows[y][x * 3:x * 3 + 3] = bytes(color)

    return rows


def write_png(path, rows, size):
    raw = b''.join(b'\x00' + bytes(row) for row in rows)

    def chunk(tag, data):
        body = tag + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body))

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')

    with open(path, 'wb') as handle:
        handle.write(png)


def write_svg(path):
    parts = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">',
        '<rect width="512" height="512" fill="#0f1220"/>',
    ]
    pad, gap = 56, 18
    cell = (512 - pad * 2 - gap * 4) / 5
    for gy in range(5):
        for gx in range(5):
            fill = '#ff4d7d' if (gy, gx) in DAUBED else '#333a63'
            x = pad + gx * (cell + gap)
            y = pad + gy * (cell + gap)
            parts.append(
                f'<rect x="{x:.1f}" y="{y:.1f}" width="{cell:.1f}" height="{cell:.1f}" '
                f'rx="{cell * 0.22:.1f}" fill="{fill}"/>'
            )
    parts.append('</svg>')

    with open(path, 'w', encoding='utf-8') as handle:
        handle.write('\n'.join(parts) + '\n')


def main():
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'icons')
    os.makedirs(out, exist_ok=True)

    for size in (192, 512):
        write_png(os.path.join(out, f'icon-{size}.png'), render(size), size)
        print(f'icons/icon-{size}.png')

    write_svg(os.path.join(out, 'icon.svg'))
    print('icons/icon.svg')


if __name__ == '__main__':
    main()
