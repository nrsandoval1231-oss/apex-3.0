"""Builds the one-colour charcoal Designer Pools lockup used in proposal headers.

Input:  public/brand/apex-designer-pools.png (the official lockup; unchanged).
Output: assets/proposal/apex-designer-pools-charcoal.png

Pure pixel transform, nothing is redrawn and the 800x228 proportions are kept:
- the lion's black outline becomes Charcoal #2B2B2B;
- the lion's white face and the blue tile behind it become transparent;
- the blue APEX frame and letters become Charcoal;
- the white "DESIGNER POOLS" lettering becomes Charcoal.
Anti-aliasing is preserved as alpha. Run from apps/web:
    python scripts/make-light-logo.py
then copy the printed sha256 into lib/proposal-assets.ts (PROPOSAL_ASSET_MANIFEST).
"""

import hashlib

from PIL import Image

TILE_RIGHT = 224  # x where the lion tile ends
TILE_BOTTOM = 185  # y where the wordmark starts
CHARCOAL = (43, 43, 43)
BLUE_B = 208  # the brand blue is (0, 137, 208)

image = Image.open("public/brand/apex-designer-pools.png").convert("RGBA")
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
        if b - r > 40:
            ink = 1 - b / BLUE_B
        else:
            ink = 1 - r / 255
        ink = max(0.0, min(1.0, ink * 1.0))
        pixels[x, y] = (*CHARCOAL, round(a * ink))
image.save("assets/proposal/apex-designer-pools-charcoal.png", optimize=False)
data = open("assets/proposal/apex-designer-pools-charcoal.png", "rb").read()
print("sha256", hashlib.sha256(data).hexdigest())
print("size", image.size, "bytes", len(data))
