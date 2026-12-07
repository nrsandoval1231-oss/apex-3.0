"""Builds the painted pool-plan illustration embedded in proposals that show a spa and a shelf.

Input:  public/media/generated/pool-design-sketch-1536.jpg (the retained generated design sketch).
Output: assets/proposal/pool-plan-illustration-1200.jpg

Deterministic: crop away the empty bottom strip, Lanczos downscale to 1200 wide, scale each channel
so the sketch's own paper (252,224,192) becomes the proposal page white (#FFFFFF), then fade the
outer edges into that white with a smoothstep so the picture dissolves into the page without
any mask. JPEG quality 80, no optimisation tables. Reproduced with Pillow 13.0.0 (the output
bytes depend on the JPEG encoder). Run from apps/web:
    python scripts/make-plan-image.py
then copy the printed sha256 into lib/proposal-assets.ts (PROPOSAL_ASSET_MANIFEST.planImage).
"""

import hashlib

from PIL import Image

SOURCE = "public/media/generated/pool-design-sketch-1536.jpg"
SOURCE_SHA256 = "582be4a3ae0b8e2710bc240000372df71cad64a60c3b116b978d92e892fdeb5a"
SKETCH_PAPER = (252, 224, 192)
PAPER = (255, 255, 255)
FADE = 110  # px of soft edge at 1200 wide

if hashlib.sha256(open(SOURCE, "rb").read()).hexdigest() != SOURCE_SHA256:
    raise SystemExit("The design sketch does not match its pinned sha256")
image = Image.open(SOURCE).convert("RGB")
image = image.crop((0, 0, 1536, 930)).resize((1200, 727), Image.LANCZOS)
pixels = image.load()
width, height = image.size


def ramp(distance):
    t = max(0.0, min(1.0, distance / FADE))
    return t * t * (3 - 2 * t)


def smoothstep(value):
    t = max(0.0, min(1.0, value))
    return t * t * (3 - 2 * t)


# Pixels that are paper (every channel near the sketch paper's) are scaled to the page white;
# water, planting and pencil work keep their own colour.
for y in range(height):
    for x in range(width):
        pixel = pixels[x, y]
        paper_like = smoothstep(
            (min(c / SKETCH_PAPER[i] for i, c in enumerate(pixel)) - 0.55) / 0.45
        )
        pixels[x, y] = tuple(
            round(c + paper_like * (min(255, c * PAPER[i] / SKETCH_PAPER[i]) - c))
            for i, c in enumerate(pixel)
        )
for y in range(height):
    wy = ramp(min(y, height - 1 - y))
    for x in range(width):
        w = ramp(min(x, width - 1 - x)) * wy
        if w >= 1:
            continue
        r, g, b = pixels[x, y]
        pixels[x, y] = (
            round(r * w + PAPER[0] * (1 - w)),
            round(g * w + PAPER[1] * (1 - w)),
            round(b * w + PAPER[2] * (1 - w)),
        )
image.save(
    "assets/proposal/pool-plan-illustration-1200.jpg",
    quality=80,
    optimize=False,
    progressive=False,
    subsampling=2,
)
data = open("assets/proposal/pool-plan-illustration-1200.jpg", "rb").read()
print("sha256", hashlib.sha256(data).hexdigest())
print("size", image.size, "bytes", len(data))
