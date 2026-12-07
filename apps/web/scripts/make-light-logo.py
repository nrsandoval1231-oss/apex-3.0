"""Builds the one-colour charcoal Designer Pools lockup used in proposal headers.

Input:  public/brand/apex-designer-pools.png (the official lockup; unchanged).
Output: assets/proposal/apex-designer-pools-charcoal.png

Pure pixel transform, nothing is redrawn:
- the lion's black outline becomes Charcoal #2B2B2B;
- the lion's white face and the blue tile behind it become transparent;
- the blue APEX frame and letters become Charcoal;
- the white "DESIGNER POOLS" lettering becomes Charcoal.
Anti-aliasing is preserved as alpha. The empty transparent strip left of the lion is cropped
so the artwork's edge lines up with the page margin; height and every other pixel are kept.

Reproduced with Pillow 13.0.0 (the output bytes depend on the PNG encoder). Run from apps/web:
    python scripts/make-light-logo.py
then copy the printed sha256, width and height into lib/proposal-assets.ts.
"""

import hashlib

from PIL import Image

SOURCE = "public/brand/apex-designer-pools.png"
SOURCE_SHA256 = "2da2dcea33383e81e00ba10b413615fe9022cf7d4a73a08c4a9b9c47864c6646"
TILE_RIGHT = 224  # x where the lion tile ends
CHARCOAL = (43, 43, 43)
BLUE_B = 208  # the brand blue is (0, 137, 208)

if hashlib.sha256(open(SOURCE, "rb").read()).hexdigest() != SOURCE_SHA256:
    raise SystemExit("The official lockup does not match its pinned sha256")

image = Image.open(SOURCE).convert("RGBA")
pixels = image.load()
width, height = image.size
for y in range(height):
    for x in range(width):
        r, g, b, a = pixels[x, y]
        if not a:
            continue
        if x >= TILE_RIGHT:
            # APEX frame/letters (blue) and the wordmark (white): one colour, alpha kept.
            pixels[x, y] = (*CHARCOAL, a)
            continue
        # Lion tile: only the black outline survives. Its ink share is how far the pixel
        # sits from the blue tile (blue/black mixes) or from white (grey mixes).
        ink = 1 - b / BLUE_B if b - r > 40 else 1 - r / 255
        ink = max(0.0, min(1.0, ink))
        pixels[x, y] = (*CHARCOAL, round(a * ink))
left = image.getchannel("A").getbbox()[0]
image = image.crop((left, 0, width, height))
image.save("assets/proposal/apex-designer-pools-charcoal.png", optimize=False)
data = open("assets/proposal/apex-designer-pools-charcoal.png", "rb").read()
print("sha256", hashlib.sha256(data).hexdigest())
print("size", image.size, "bytes", len(data))
