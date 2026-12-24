import json
from pathlib import Path

import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT

root = Path(__file__).resolve().parents[1]
detail = json.loads((root / "src" / "bermuda-detail.json").read_text(encoding="utf-8"))
width, height = detail["width"], detail["height"]
transform = from_bounds(detail["west"], detail["south"], detail["east"], detail["north"], width, height)
with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT="60"):
    with rasterio.open(detail["source"]) as scene:
        with WarpedVRT(scene, crs="EPSG:4326", transform=transform, width=width, height=height,
                       resampling=Resampling.bilinear) as crop:
            if crop.dataset_mask().min() != 255:
                raise ValueError("Sentinel-2 scene does not cover the entire Bermuda crop")
            rgb = crop.read((1, 2, 3)).transpose((1, 2, 0))

output = root / "public" / detail["asset"]
Image.fromarray(rgb).save(output, "WEBP", quality=85, method=6)
print(f"{output.name}: {width} x {height}, {output.stat().st_size:,} bytes")
