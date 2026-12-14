"""Render the AzizPOS icon from build/icon-src/*.svg into build/icon.png, icon.ico and icon.icns.

Needs Inkscape (SVG -> PNG), Pillow (ICO) and macOS iconutil (ICNS). Run from apps/desktop:
    python3 scripts/make-icons.py
The outputs are committed, so CI and packaging do not need these tools.
"""
import os
import shutil
import subprocess
import sys
import tempfile

from PIL import Image

INKSCAPE = os.environ.get('INKSCAPE', '/Applications/Inkscape.app/Contents/MacOS/inkscape')
HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, '..', 'build')
SRC = os.path.join(BUILD, 'icon-src')


def render(svg: str, size: int, out: str) -> None:
    subprocess.run([INKSCAPE, svg, '--export-type=png', f'--export-filename={out}', '-w', str(size), '-h', str(size)], check=True, capture_output=True)


def main() -> None:
    tmp = tempfile.mkdtemp()
    try:
        big = os.path.join(SRC, 'icon.svg')
        small = os.path.join(SRC, 'icon-small.svg')
        pngs = {}
        for size in (16, 24, 32, 48, 64, 128, 256, 512, 1024):
            out = os.path.join(tmp, f'{size}.png')
            render(small if size <= 48 else big, size, out)
            pngs[size] = out
        shutil.copy(pngs[1024], os.path.join(BUILD, 'icon.png'))
        # Windows: one ICO with every size (PNG-compressed entries).
        images = [Image.open(pngs[s]).convert('RGBA') for s in (16, 24, 32, 48, 64, 128, 256)]
        images[-1].save(os.path.join(BUILD, 'icon.ico'), format='ICO', sizes=[im.size for im in images], append_images=images[:-1])
        # macOS: an iconset folder turned into ICNS.
        iconset = os.path.join(tmp, 'icon.iconset')
        os.mkdir(iconset)
        for size in (16, 32, 128, 256, 512):
            shutil.copy(pngs[size], os.path.join(iconset, f'icon_{size}x{size}.png'))
            shutil.copy(pngs[size * 2] if size * 2 in pngs else pngs[1024], os.path.join(iconset, f'icon_{size}x{size}@2x.png'))
        if sys.platform == 'darwin':
            subprocess.run(['iconutil', '-c', 'icns', iconset, '-o', os.path.join(BUILD, 'icon.icns')], check=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
