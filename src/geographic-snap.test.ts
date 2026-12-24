import { afterAll, expect, test, vi } from 'vitest';
import { mapPosition } from './map-view';
import { snapAt } from './geographic-snap';

const square = (west: number, south: number, east: number, north: number) =>
  [[[[west, south], [east, south], [east, north], [west, north], [west, south]]]];
vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(
  url.endsWith('subdivisions.json')
    ? [{ name: 'Florida', country: 'United States of America', polygons: square(-87, 24, -80, 31) }]
    : [
      { name: 'United States of America', continent: 'North America', polygons: square(-125, 24, -67, 49) },
      {
        name: 'France', continent: 'Europe',
        polygons: [...square(-5, 42, 8, 51), ...square(8.5, 41, 10, 43), ...square(-55, 2, -52, 6)],
      },
      {
        name: 'Portugal', continent: 'Europe',
        polygons: [...square(-9.5, 37, -6, 42), ...square(-17.5, 32, -16, 33), ...square(-29, 37, -28, 38)],
      },
      {
        name: 'Concave', continent: 'Europe',
        polygons: [[[[20, 40], [30, 40], [30, 50], [28, 50], [28, 42], [22, 42], [22, 50], [20, 50], [20, 40]]]],
      },
      {
        name: 'Fiji', continent: 'Oceania',
        polygons: [...square(179, -18, 180, -16), ...square(-180, -18, -179, -16)],
      },
    ],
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

test('country framing includes nearby islands without centering on distant territories', async () => {
  const mainland = await snapAt(2, 48, 1);
  expect(mainland?.name).toBe('France');
  expect(mainland!.view.longitude).toBeCloseTo(2.5);
  expect(mainland!.view.latitude).toBeCloseTo(46);
  const corsica = mapPosition(mainland!.view, 9, 42);
  expect(corsica.x).toBeGreaterThan(0);
  expect(corsica.x).toBeLessThan(1);
  const overseas = await snapAt(-53, 4, 1);
  expect(overseas?.name).toBe('France');
  expect(overseas!.view.longitude).toBeCloseTo(-53.5);
  expect(overseas!.view.latitude).toBeCloseTo(4);
  const portugal = await snapAt(-8, 39, 1);
  expect(portugal?.name).toBe('Portugal');
  expect(portugal!.view.longitude).toBeCloseTo(-7.75);
  expect(portugal!.view.latitude).toBeCloseTo(39.5);
});

test('keeps the center on land when a country has a concave shape', async () => {
  const target = await snapAt(21, 48, 1);
  expect(target?.name).toBe('Concave');
  expect(target!.view.longitude).toBeLessThanOrEqual(22);
  const selected = mapPosition(target!.view, 21, 48);
  expect(selected.x).toBeGreaterThan(0);
  expect(selected.x).toBeLessThan(1);
  expect(selected.y).toBeGreaterThan(0);
  expect(selected.y).toBeLessThan(1);
});

test('keeps nearby islands together across the antimeridian', async () => {
  const target = await snapAt(179.5, -17, 1);
  expect(target?.name).toBe('Fiji');
  expect(Math.abs(target!.view.longitude)).toBeCloseTo(180);
  for (const longitude of [179.5, -179.5]) {
    const { x } = mapPosition(target!.view, longitude, -17);
    expect(x).toBeGreaterThan(0);
    expect(x).toBeLessThan(1);
  }
});
