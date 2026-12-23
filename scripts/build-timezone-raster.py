"""Build detailed hover and generalized on-map time-zone rasters."""

import json
import sys
import zipfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

WIDTH, HEIGHT = 2880, 1440
REGION_WIDTH, REGION_HEIGHT = WIDTH // 2, HEIGHT // 2
root = Path(__file__).resolve().parent.parent


def points(ring, width=WIDTH, height=HEIGHT):
    return [((lon + 180) * width / 360, (90 - lat) * height / 180) for lon, lat in ring]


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

image.save(root / 'public' / 'textures' / 'timezone-zones.png', optimize=True)
(root / 'src' / 'timezone-zones.json').write_text(
    json.dumps([''] + zones, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')

regions = Image.new('RGB', (REGION_WIDTH, REGION_HEIGHT))
region_offsets = [None]
with open(sys.argv[2], encoding='utf-8') as source:
    land_features = json.load(source)['features']
land_mask = Image.new('1', (REGION_WIDTH, REGION_HEIGHT))
land_draw = ImageDraw.Draw(land_mask)
for feature in land_features:
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    for polygon in polygons:
        if polygon:
            land_draw.polygon(points(polygon[0], REGION_WIDTH, REGION_HEIGHT), fill=1)
            for hole in polygon[1:]:
                land_draw.polygon(points(hole, REGION_WIDTH, REGION_HEIGHT), fill=0)

with open(sys.argv[3], encoding='utf-8') as source:
    time_zone_features = json.load(source)['features']
for index, feature in enumerate(time_zone_features, start=1):
    mask = Image.new('1', (REGION_WIDTH, REGION_HEIGHT))
    draw = ImageDraw.Draw(mask)
    geometry = feature['geometry']
    polygons = [geometry['coordinates']] if geometry['type'] == 'Polygon' else geometry['coordinates']
    for polygon in polygons:
        if not polygon:
            continue
        draw.polygon(points(polygon[0], REGION_WIDTH, REGION_HEIGHT), fill=1)
        for hole in polygon[1:]:
            draw.polygon(points(hole, REGION_WIDTH, REGION_HEIGHT), fill=0)
    mask = ImageChops.logical_and(mask, land_mask)
    region_offsets.append(feature['properties']['zone'])
    color = (index >> 8, index & 255, 0)
    regions.paste(color, mask=mask)

regions.save(root / 'public' / 'textures' / 'timezone-regions.png', optimize=True)
(root / 'src' / 'timezone-regions.json').write_text(
    json.dumps(region_offsets, separators=(',', ':')) + '\n', encoding='utf-8')
