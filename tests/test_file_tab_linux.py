"""Linux helpers of the file tab: the app icon lookup and the picture size reader."""
import json
import os
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP_ICON = ROOT / 'mods/file-tab/app-icon.py'
IMAGE_SIZE = ROOT / 'mods/file-tab/image-size.py'


def run(script, *args, env=None):
    r = subprocess.run([sys.executable, '-I', '-B', str(script), *map(str, args)], capture_output=True, text=True, env=env)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def png(w, h):
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IEND', b'')


class AppIcon(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.share = self.tmp / 'share'
        (self.share / 'applications').mkdir(parents=True)
        self.env = {**os.environ, 'XDG_DATA_HOME': str(self.tmp / 'home'), 'XDG_DATA_DIRS': str(self.share), 'HOME': str(self.tmp)}
        self.out = self.tmp / 'mod/app-icons/code.png'

    def desktop(self, name, icon):
        (self.share / 'applications' / name).write_text(
            f'[Desktop Entry]\nName=App\nIcon={icon}\n\n[Desktop Action new]\nIcon=other\n')

    def test_icon_from_hicolor_png_is_copied(self):
        self.desktop('code.desktop', 'vscode')
        icon = self.share / 'icons/hicolor/128x128/apps/vscode.png'
        icon.parent.mkdir(parents=True)
        icon.write_bytes(png(128, 128))
        self.assertEqual(run(APP_ICON, self.out, 'missing.desktop', 'code.desktop', env=self.env), {'icon': True})
        self.assertEqual(self.out.read_bytes(), icon.read_bytes())

    def test_pixmaps_and_absolute_icons(self):
        pix = self.share / 'pixmaps/vscode.png'
        pix.parent.mkdir(parents=True)
        pix.write_bytes(png(8, 8))
        self.desktop('code.desktop', 'vscode')
        self.assertEqual(run(APP_ICON, self.out, 'code.desktop', env=self.env), {'icon': True})
        absolute = self.tmp / 'abs.png'
        absolute.write_bytes(png(4, 4))
        self.desktop('obsidian.desktop', str(absolute))
        out = self.tmp / 'mod/app-icons/obsidian.png'
        self.assertEqual(run(APP_ICON, out, 'obsidian.desktop', env=self.env), {'icon': True})
        self.assertEqual(out.read_bytes(), absolute.read_bytes())

    def test_no_app_or_only_svg_keeps_the_badge(self):
        self.assertEqual(run(APP_ICON, self.out, 'code.desktop', env=self.env), {'icon': False})
        self.desktop('code.desktop', 'vscode')
        svg = self.share / 'icons/hicolor/scalable/apps/vscode.svg'
        svg.parent.mkdir(parents=True)
        svg.write_text('<svg/>')
        self.assertEqual(run(APP_ICON, self.out, 'code.desktop', env=self.env), {'icon': False})
        self.assertFalse(self.out.exists())


class ImageSize(unittest.TestCase):
    def size_of(self, data, suffix):
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
            f.write(data)
        try:
            return run(IMAGE_SIZE, f.name)
        finally:
            os.unlink(f.name)

    def test_formats(self):
        self.assertEqual(self.size_of(png(640, 480), '.png'), {'w': 640, 'h': 480})
        self.assertEqual(self.size_of(b'GIF89a' + struct.pack('<HH', 30, 20) + b'\0' * 8, '.gif'), {'w': 30, 'h': 20})
        jpeg = (b'\xff\xd8' + b'\xff\xe0' + struct.pack('>H', 16) + b'JFIF\0' + b'\0' * 9
                + b'\xff\xc4' + struct.pack('>H', 4) + b'\0\0'
                + b'\xff\xc2' + struct.pack('>HBHHB', 11, 8, 300, 400, 3) + b'\0' * 3 + b'\xff\xd9')
        self.assertEqual(self.size_of(jpeg, '.jpg'), {'w': 400, 'h': 300})
        vp8x = b'RIFF' + b'\0' * 4 + b'WEBP' + b'VP8X' + b'\0' * 8 + (99).to_bytes(3, 'little') + (49).to_bytes(3, 'little')
        self.assertEqual(self.size_of(vp8x, '.webp'), {'w': 100, 'h': 50})
        bmp = b'BM' + b'\0' * 16 + struct.pack('<ii', 12, -7)
        self.assertEqual(self.size_of(bmp, '.bmp'), {'w': 12, 'h': 7})
        ico = b'\x00\x00\x01\x00\x02\x00' + bytes([16, 16]) + b'\0' * 14 + bytes([0, 0]) + b'\0' * 14
        self.assertEqual(self.size_of(ico, '.ico'), {'w': 256, 'h': 256})
        self.assertEqual(self.size_of(b'<svg xmlns="x" width="120px" height="60">', '.svg'), {'w': 120, 'h': 60})
        self.assertEqual(self.size_of(b'<svg viewBox="0 0 24 12">', '.svg'), {'w': 24, 'h': 12})

    def test_unknown_or_missing_is_empty(self):
        self.assertEqual(self.size_of(b'not an image', '.png'), {})
        self.assertEqual(run(IMAGE_SIZE, '/nonexistent/x.png'), {})


if __name__ == '__main__':
    unittest.main()
