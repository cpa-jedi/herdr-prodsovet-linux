"""Pixel size of a picture for the file tab and Markdown preview, read from its header
(PNG, JPEG, GIF, WebP, BMP, ICO, SVG). Used where macOS's sips is missing.
argv: the file. Prints one JSON line: {"w": int, "h": int} or {} when unknown."""
import json
import re
import struct
import sys


def size(data):
    if data[:8] == b'\x89PNG\r\n\x1a\n' and data[12:16] == b'IHDR':
        return struct.unpack('>II', data[16:24])
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return struct.unpack('<HH', data[6:10])
    if data[:2] == b'BM' and len(data) >= 26:
        w, h = struct.unpack('<ii', data[18:26])
        return w, abs(h)
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        kind = data[12:16]
        if kind == b'VP8 ' and len(data) >= 30:
            w, h = struct.unpack('<HH', data[26:30])
            return w & 0x3FFF, h & 0x3FFF
        if kind == b'VP8L' and len(data) >= 25:
            b = int.from_bytes(data[21:25], 'little')
            return (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
        if kind == b'VP8X' and len(data) >= 30:
            return int.from_bytes(data[24:27], 'little') + 1, int.from_bytes(data[27:30], 'little') + 1
    if data[:2] == b'\xff\xd8':
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            marker = data[i + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7 or marker == 0xFF:
                i += 1 if marker == 0xFF else 2
                continue
            length = struct.unpack('>H', data[i + 2:i + 4])[0]
            # SOF0..SOF15 carry the size, except DHT (C4), JPG (C8) and DAC (CC).
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                h, w = struct.unpack('>HH', data[i + 5:i + 9])
                return w, h
            i += 2 + length
    if data[:4] == b'\x00\x00\x01\x00' and len(data) >= 22:
        count = struct.unpack('<H', data[4:6])[0]
        best = None
        for i in range(count):
            off = 6 + i * 16
            if off + 16 > len(data):
                break
            w = data[off] or 256
            h = data[off + 1] or 256
            if best is None or w * h > best[0] * best[1]:
                best = (w, h)
        if best:
            return best
    head = data[:4096].decode('utf-8', 'replace')
    if '<svg' in head:
        tag = re.search(r'<svg\b[^>]*>', head, re.S)
        if tag:
            attrs = tag.group(0)
            w = re.search(r'\swidth\s*=\s*["\']\s*([\d.]+)\s*(px)?\s*["\']', attrs)
            h = re.search(r'\sheight\s*=\s*["\']\s*([\d.]+)\s*(px)?\s*["\']', attrs)
            if w and h:
                return round(float(w.group(1))), round(float(h.group(1)))
            box = re.search(r'viewBox\s*=\s*["\']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)', attrs)
            if box:
                return round(float(box.group(1))), round(float(box.group(2)))
    return None


def main():
    try:
        with open(sys.argv[1], 'rb') as f:
            data = f.read(1 << 20)
        wh = size(data)
    except (OSError, struct.error, IndexError, ValueError):
        wh = None
    print(json.dumps({'w': int(wh[0]), 'h': int(wh[1])} if wh and wh[0] > 0 and wh[1] > 0 else {}))
    return 0


if __name__ == '__main__':
    sys.exit(main())
