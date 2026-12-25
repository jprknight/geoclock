"""Builds public/geography/sentinel-2025-tiles.bin from the Taylor Geospatial mirror's coverage catalog.

Requires: pip install duckdb
Record (18 bytes, little endian): subtile ASCII (9) | west, south, east, north as int16 hundredths of a degree
(rounded outward) | bit mask of 2025 quarters present (bit 0 = Q1).
"""
import struct
import sys
from pathlib import Path

import duckdb

URL = 'https://data.source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics/coverage/tiles.parquet'
YEAR = 2025
OUT = Path(__file__).resolve().parent.parent / 'public' / 'geography' / 'sentinel-2025-tiles.bin'

con = duckdb.connect()
con.execute('INSTALL httpfs; LOAD httpfs; INSTALL spatial; LOAD spatial; SET http_timeout = 600000; SET http_retries = 5;')
rows = con.execute(f"""
  SELECT subtile,
         min(ST_XMin(geometry)), min(ST_YMin(geometry)), max(ST_XMax(geometry)), max(ST_YMax(geometry)),
         bit_or(1 << (quarter_num - 1))
  FROM read_parquet('{URL}')
  WHERE year = {YEAR} AND geometry IS NOT NULL
  GROUP BY subtile ORDER BY subtile
""").fetchall()

import math
data = bytearray()
for subtile, west, south, east, north, mask in rows:
    if len(subtile) != 9:
        sys.exit(f'Unexpected subtile name: {subtile}')
    data += subtile.encode('ascii')
    data += struct.pack('<4hB', math.floor(west * 100), math.floor(south * 100), math.ceil(east * 100), math.ceil(north * 100), mask)
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_bytes(data)
print(f'{len(rows)} tiles, {len(data)} bytes -> {OUT}')
