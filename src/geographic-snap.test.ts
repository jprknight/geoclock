import { afterAll, expect, test, vi } from 'vitest';
import { mapPosition } from './map-view';
import { snapAt } from './geographic-snap';

const square = (west: number, south: number, east: number, north: number) =>
  [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]];
vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(
  url.endsWith('subdivisions.json')
    ? [{ name: 'Florida', country: 'United States of America', polygons: square(-87, 24, -80, 31) }]
    : [{ name: 'United States of America', continent: 'North America', polygons: square(-125, 24, -67, 49) }],
)));
afterAll(() => vi.unstubAllGlobals());

test('frames the selected region, country, and subdivision progressively', async () => {
  const region = await snapAt(-82, 28, 0);
  const country = await snapAt(-82, 28, 1);
  const state = await snapAt(-82, 28, 2);
  expect(region?.name).toBe('North America');
  expect(country?.name).toBe('United States of America');
  expect(state?.name).toBe('Florida, United States of America');
  expect(region!.view.zoom).toBeLessThan(country!.view.zoom);
  expect(country!.view.zoom).toBeLessThan(state!.view.zoom);
  for (const target of [region!, country!, state!]) {
    const position = mapPosition(target.view, -82, 28);
    expect(position.x).toBeGreaterThan(0);
    expect(position.x).toBeLessThan(1);
    expect(position.y).toBeGreaterThan(0);
    expect(position.y).toBeLessThan(1);
  }
});

test('does not invent a boundary for the ocean', async () => {
  expect(await snapAt(-140, 0, 0)).toBeUndefined();
});
