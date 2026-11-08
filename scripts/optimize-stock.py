#!/usr/bin/env python3
"""Regenerate local stock derivatives using Pillow with AVIF/WebP support.

Usage: python scripts/optimize-stock.py /path/to/downloaded-masters
Masters are named <Pexels photo ID>.jpg. Download URLs and SHA-256 hashes live
in apps/web/assets/image-manifest.json. This command verifies originals before
encoding; it never grants or changes a license. For replacement photographs,
review their rights and update source evidence/manifest before regeneration.
"""
import hashlib
import json
import re
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'apps/web/assets/image-manifest.json'
OUTPUT = ROOT / 'apps/web/public'

def main():
    masters = Path(sys.argv[1])
    manifest = json.loads(MANIFEST.read_text())
    for key, asset in manifest.items():
        photo_id = re.search(r'/photos/(\d+)/', asset['downloadUrl']).group(1)
        master = masters / f'{photo_id}.jpg'
        if hashlib.sha256(master.read_bytes()).hexdigest() != asset['downloadSha256']:
            raise ValueError(f'{key}: source does not match recorded SHA-256')
        image = Image.open(master).convert('RGB')
        for width, variants in asset['variants'].items():
            resized = image.resize((int(width), round(image.height * int(width) / image.width)), Image.Resampling.LANCZOS)
            for fmt, path in variants.items():
                resized.save(OUTPUT / path.lstrip('/'), format=fmt.upper(), quality=58 if fmt == 'avif' else 78)
        image.resize((1600, round(image.height * 1600 / image.width)), Image.Resampling.LANCZOS).save(OUTPUT / asset['src'].lstrip('/'), quality=84, optimize=True)
        if 'mobileVariants' in asset:
            crop_width = round(image.height * 9 / 16)
            focal_x = asset['mobileCrop']['focalX']
            left = max(0, min(image.width - crop_width, round(image.width * focal_x - crop_width / 2)))
            crop = image.crop((left, 0, left + crop_width, image.height))
            for width, variants in asset['mobileVariants'].items():
                resized = crop.resize((int(width), round(int(width) * 16 / 9)), Image.Resampling.LANCZOS)
                for fmt, path in variants.items():
                    resized.save(OUTPUT / path.lstrip('/'), format=fmt.upper(), quality=55 if fmt == 'avif' else 76)
        print(f'{key}: verified and regenerated')

if __name__ == '__main__':
    main()
