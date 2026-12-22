"""Rasterize the published Timezone Boundary Builder GeoJSON for GeoClock."""

import json
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw

WIDTH, HEIGHT = 2880, 1440
root = Path(__file__).resolve().parent.parent


def points(ring):
    return [((lon + 180) * WIDTH / 360, (90 - lat) * HEIGHT / 180) for lon, lat in ring]


with zipfile.ZipFile(sys.argv[1]) as archive:
    with archive.open('combined-with-oceans-1970.json') as source:
        features = json.load(source)['features']

zones = sorted(feature['properties']['tzid'] for feature in features)
zone_ids = {name: index + 1 for index, name in enumerate(zones)}
image = Image.new('RGB', (WIDTH, HEIGHT))
for feature in features:
    zone_id = zone_ids[feature['properties']['tzid']]
    color = (zone_id >> 8, zone_id & 255, 0)
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    for polygon in polygons:
        if not polygon:
            continue
        outer = points(polygon[0])
        if len(polygon) == 1:
            ImageDraw.Draw(image).polygon(outer, fill=color)
        else:
            mask = Image.new('1', (WIDTH, HEIGHT))
            draw = ImageDraw.Draw(mask)
            draw.polygon(outer, fill=1)
            for hole in polygon[1:]:
                draw.polygon(points(hole), fill=0)
            image.paste(color, mask=mask)

with open(sys.argv[2], encoding='utf-8') as source:
    land = json.load(source)['features']
land_mask = Image.new('L', (WIDTH, HEIGHT))
for feature in land:
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    for polygon in polygons:
        if not polygon:
            continue
        if len(polygon) == 1:
            ImageDraw.Draw(land_mask).polygon(points(polygon[0]), fill=255)
        else:
            mask = Image.new('1', (WIDTH, HEIGHT))
            draw = ImageDraw.Draw(mask)
            draw.polygon(points(polygon[0]), fill=1)
            for hole in polygon[1:]:
                draw.polygon(points(hole), fill=0)
            land_mask.paste(255, mask=mask)

red, green, _ = image.split()
image = Image.merge('RGB', (red, green, land_mask))
image.save(root / 'public' / 'textures' / 'timezone-zones.png', optimize=True)
(root / 'src' / 'timezone-zones.json').write_text(
    json.dumps([''] + zones, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
