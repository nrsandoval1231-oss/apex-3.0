#!/usr/bin/env python3
"""Regenerate local stock derivatives using Pillow with AVIF/WebP support.

Usage: python scripts/optimize-stock.py /path/to/downloaded-masters [image-key ...] [--mobile-only]
Masters are named <Pexels photo ID>.jpg. Download URLs and SHA-256 hashes live
in apps/web/assets/image-manifest.json. This command verifies originals before
encoding; it never grants or changes a license. An optional desktopCrop in the
manifest is applied before desktop variants; mobile crops always use the original.
Pass image keys to regenerate only those assets. For replacement photographs,
review their rights and update source evidence/manifest before regeneration.
Use --mobile-only to regenerate only portrait variants for the selected keys.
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
    args = sys.argv[1:]
    mobile_only = '--mobile-only' in args
    args = [arg for arg in args if arg != '--mobile-only']
    masters = Path(args[0])
    only = set(args[1:])
    manifest = {**json.loads(MANIFEST.read_text()), **json.loads((MANIFEST.parent / 'supplied-image-manifest.json').read_text()), **json.loads((MANIFEST.parent / 'generated-image-manifest.json').read_text())}
    for key, asset in manifest.items():
        if only and key not in only:
            continue
        if 'sourceFile' in asset:
            master = ROOT / 'apps/web' / asset['sourceFile']
        else:
            photo_id = re.search(r'/photos/(\d+)/', asset['downloadUrl']).group(1)
            master = masters / f'{photo_id}.jpg'
        if not master.is_file():
            raise FileNotFoundError(
                f"{key}: source master {master} is missing. Restore the original file at that path; its SHA-256 is "
                "recorded in the manifest and verified before encoding. The seven oversized supplied/generated PNG "
                "masters are no longer tracked in Git, but earlier commits still contain them: "
                "git show <commit-before-untracking>:apps/web/<sourceFile> > <that path>. "
                "Pexels JPG masters come from the downloadUrl in the manifest."
            )
        if hashlib.sha256(master.read_bytes()).hexdigest() != asset.get('sourceSha256', asset.get('downloadSha256')):
            raise ValueError(f'{key}: source does not match recorded SHA-256')
        original = Image.open(master).convert('RGB')
        image = original
        if not mobile_only and 'desktopCrop' in asset:
            numerator, denominator = map(int, asset['desktopCrop']['aspectRatio'].split(':'))
            ratio = numerator / denominator
            current_ratio = original.width / original.height
            if current_ratio > ratio:
                crop_width = round(original.height * ratio)
                focal_x = asset['desktopCrop'].get('focalX', 0.5)
                left = max(0, min(original.width - crop_width, round(original.width * focal_x - crop_width / 2)))
                image = original.crop((left, 0, left + crop_width, original.height))
            else:
                crop_height = round(original.width / ratio)
                focal_y = asset['desktopCrop'].get('focalY', 0.5)
                top = max(0, min(original.height - crop_height, round(original.height * focal_y - crop_height / 2)))
                image = original.crop((0, top, original.width, top + crop_height))
        if not mobile_only:
            for width, variants in asset['variants'].items():
                resized = image.resize((int(width), round(image.height * int(width) / image.width)), Image.Resampling.LANCZOS)
                for fmt, path in variants.items():
                    quality = asset.get('encoding', {}).get('avifQuality', 58) if fmt == 'avif' else 78
                    resized.save(OUTPUT / path.lstrip('/'), format=fmt.upper(), quality=quality)
            image.resize((min(1600, image.width), round(image.height * min(1600, image.width) / image.width)), Image.Resampling.LANCZOS).save(OUTPUT / asset['src'].lstrip('/'), quality=84, optimize=True)
        if asset.get('mobileVariants'):
            crop_width = round(original.height * 9 / 16)
            focal_x = asset['mobileCrop']['focalX']
            left = max(0, min(original.width - crop_width, round(original.width * focal_x - crop_width / 2)))
            crop = original.crop((left, 0, left + crop_width, original.height))
            for width, variants in asset['mobileVariants'].items():
                resized = crop.resize((int(width), round(int(width) * 16 / 9)), Image.Resampling.LANCZOS)
                for fmt, path in variants.items():
                    resized.save(OUTPUT / path.lstrip('/'), format=fmt.upper(), quality=asset.get('encoding', {}).get('mobileAvifQuality', 55) if fmt == 'avif' else 76)
        print(f'{key}: verified and regenerated')

if __name__ == '__main__':
    main()
