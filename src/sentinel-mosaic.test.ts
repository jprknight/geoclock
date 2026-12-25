import { expect, test } from 'vitest';
import {
  approximateRect, availableQuarter, neededTiles, NODE, paintRows, parseIndex, planRegion, reflectanceTable, tileWindow,
  type NodeGrid, type Plan, type RasterWindow, type SelectedTile, type TileRecord,
} from './sentinel-mosaic';

const luxembourg: TileRecord = { id: '31UGQ_0_0', bounds: { west: 5.7, south: 48.6, east: 7.2, north: 49.7 }, mask: 0b0100 };
const close = { longitude: 6.13, latitude: 49.5, zoom: 200 };

function encode(records: TileRecord[]) {
  const buffer = new ArrayBuffer(records.length * 18);
  const view = new DataView(buffer);
  records.forEach(({ id, bounds, mask }, index) => {
    const offset = index * 18;
    [...id].forEach((character, i) => view.setUint8(offset + i, character.charCodeAt(0)));
    [bounds.west, bounds.south, bounds.east, bounds.north].forEach((value, i) => view.setInt16(offset + 9 + i * 2, Math.round(value * 100), true));
    view.setUint8(offset + 17, mask);
  });
  return buffer;
}

test('the coverage index round-trips tile names, bounds and quarters', () => {
  expect(parseIndex(encode([luxembourg]))).toEqual([luxembourg]);
  expect(() => parseIndex(new ArrayBuffer(17))).toThrow('invalid');
});

test('a tile uses the nearest available quarter of the displayed season', () => {
  expect(availableQuarter(0b1000, 4)).toBe(4);
  expect(availableQuarter(0b0100, 4)).toBe(3);
  expect(availableQuarter(0b1000, 1)).toBe(4);
  expect(availableQuarter(0b0010, 4)).toBe(2);
  expect(availableQuarter(0, 2)).toBeUndefined();
});

test('Sentinel-2 detail is planned only for small, in-range, tile-bounded views', () => {
  const date = new Date('2026-12-25T12:00:00Z');
  const plan = planRegion(close, 1440, date, [luxembourg])!;
  expect(plan.tiles.map(({ id, quarter }) => ({ id, quarter }))).toEqual([{ id: '31UGQ_0_0', quarter: 3 }]);
  expect(plan.quarter).toBe(4);
  expect(plan.bounds.west).toBeLessThan(close.longitude - 180 / close.zoom);
  expect(plan.width).toBeGreaterThan(1440);
  expect(planRegion({ longitude: 0, latitude: 0, zoom: 1 }, 1440, date, [luxembourg])).toBeUndefined();
  expect(planRegion({ longitude: 10, latitude: 20, zoom: 3 }, 1440, date, [luxembourg])).toBeUndefined();
  expect(planRegion({ longitude: 6, latitude: 85, zoom: 200 }, 1440, date, [luxembourg])).toBeUndefined();
  expect(planRegion({ longitude: 179.99, latitude: 10, zoom: 200 }, 1440, date, [luxembourg])).toBeUndefined();
  expect(planRegion({ longitude: 6.13, latitude: 49.5, zoom: 2 }, 3840, date, [luxembourg])).toBeUndefined();
});

test('tile rectangles are derived from the Sentinel-2 grid names in both hemispheres', () => {
  expect(approximateRect({ id: '31UFQ_0_0', quarter: 3, longitude: 4, latitude: 49.5 }))
    .toEqual({ west: 600000, east: 700000, south: 5400000, north: 5500000 });
  expect(approximateRect({ id: '56HLH_0_0', quarter: 3, longitude: 151, latitude: -33.9 }))
    .toEqual({ west: 300000, east: 400000, south: 6200000, north: 6300000 });
});

function syntheticNodes(east: number, north: number): NodeGrid {
  return { columns: 3, rows: 3, east: new Float64Array(9).fill(east), north: new Float64Array(9).fill(north) };
}

test('overlapping tiles are skipped when an earlier tile already supplies every region node', () => {
  const plan = { width: 96, height: 96 } as Plan;
  const tile = (id: string): SelectedTile => ({ id, quarter: 3, longitude: 4, latitude: 49.5 });
  const grids: Record<string, NodeGrid> = { '31UFQ_0_0': syntheticNodes(650000, 5450000), '31UFR_0_0': syntheticNodes(650000, 5450000) };
  expect(neededTiles(plan, [tile('31UFQ_0_0'), tile('31UFR_0_0')], (id) => grids[id]).map(({ id }) => id)).toEqual(['31UFQ_0_0']);
  const spans = (): NodeGrid => ({
    columns: 3, rows: 3,
    east: new Float64Array(9).fill(650000),
    north: Float64Array.from({ length: 9 }, (_, index) => index < 5 ? 5450000 : 5550000),
  });
  const both = { '31UFQ_0_0': spans(), '31UFR_0_0': spans() };
  expect(neededTiles(plan, [tile('31UFQ_0_0'), tile('31UFR_0_0')], (id) => both[id as keyof typeof both]).map(({ id }) => id)).toEqual(['31UFQ_0_0', '31UFR_0_0']);
});

test('a tile supplies each region node once and reports the source window it needs', () => {
  const nodes: NodeGrid = { columns: 2, rows: 2, east: Float64Array.of(0, 4800, 0, 4800), north: Float64Array.of(0, 0, -4800, -4800) };
  const grid = { originX: 0, originY: 0, resolution: 100, width: 40, height: 40 };
  const claimed = new Uint8Array(4);
  expect(tileWindow(nodes, grid, claimed, 1)).toEqual({ x0: 0, y0: 0, x1: 40, y1: 40 });
  expect([...claimed]).toEqual([1, 0, 0, 0]);
  expect(tileWindow(nodes, grid, claimed, 1)).toBeUndefined();
});

function raster(values: (x: number, y: number) => number, width: number, height: number) {
  const band = new Int16Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) band[y * width + x] = values(x, y);
  return band;
}

test('reprojection paints colors, leaves nodata for other imagery, and tolerates half-pixel edges', () => {
  const width = 8, height = 4, table = reflectanceTable();
  const nodes: NodeGrid = { columns: 2, rows: 2, east: Float64Array.of(0, NODE, 0, NODE), north: Float64Array.of(0, 0, -NODE, -NODE) };
  const band = raster((x) => x === 0 ? -32768 : 1600, width, height);
  const window: RasterWindow = { x: 0, y: 0, width, height, red: band, green: band, blue: band };
  const pixels = new Uint8ClampedArray(width * height * 4);
  const painted = paintRows(pixels, width, nodes, { originX: 0, originY: 0, resolution: 1, width, height }, window, table, 0, height);
  expect(painted).toBe(width * height - height);
  expect(pixels[3]).toBe(0);
  expect([...pixels.slice(4, 8)]).toEqual([table[1600], table[1600], table[1600], 255]);

  const shifted = new Uint8ClampedArray(width * height * 4);
  const edge = raster(() => 1600, width, height);
  paintRows(shifted, width, nodes, { originX: 0.3, originY: 0, resolution: 1, width, height },
    { x: 0, y: 0, width, height, red: edge, green: edge, blue: edge }, table, 0, height);
  expect(shifted[3]).toBe(255);
  const outside = new Uint8ClampedArray(width * height * 4);
  paintRows(outside, width, nodes, { originX: 0.6, originY: 0, resolution: 1, width, height },
    { x: 0, y: 0, width, height, red: edge, green: edge, blue: edge }, table, 0, height);
  expect(outside[3]).toBe(0);
});
