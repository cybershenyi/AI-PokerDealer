"""Reduce large icon rasters only. Keep the original artwork and small sizes."""
from pathlib import Path
from PIL import Image

for path in Path("build/release.iconset").glob("*.png"):
    with Image.open(path) as image:
        if image.width >= 512:
            image.convert("RGBA").quantize(colors=256, method=Image.Quantize.FASTOCTREE).save(path, optimize=True)
