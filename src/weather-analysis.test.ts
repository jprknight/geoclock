import { expect, test } from 'vitest';
import { fixtureFields, fixtureGrib } from '../tests/gfs-fixture';
import { decodeGfsField } from './gfs-grib';
import { detectWeatherLows } from './weather-analysis';
import { decodeWind, encodeWind, windColor } from './weather-wind';

test('decodes spatially differenced NOAA pressure without losing its original seed values', () => {
  const cycle = new Date('2026-12-22T18:00:00Z');
  const message = fixtureGrib('pressure', cycle);
  const pressure = decodeGfsField(message, 'pressure', cycle.getTime());
  expect(Array.from(pressure.slice(0, 5))).toEqual([100003, 100005, 100005, 100005, 100005]);
  expect(pressure.at(-1)).toBe(100005);
  expect(() => decodeGfsField(message, 'pressure', cycle.getTime() + 21_600_000)).toThrow('time');
  expect(() => decodeGfsField(message.slice(0, -1), 'pressure', cycle.getTime())).toThrow('message');
});

test('selects circulating lows in both hemispheres, including across the grid seam', () => {
  const fields = fixtureFields([{ lat: 48, lon: -1 }, { lat: -51, lon: 170 }]);
  const lows = detectWeatherLows(fields);
  expect(lows.map(({ latitude, longitude, pressure }) => [latitude, longitude, pressure]).sort())
    .toEqual([[-51, 170, 981], [48, -1, 981]]);
  const [ring] = lows.find(({ longitude }) => longitude === -1)!.contours;
  expect(ring[0]).toEqual(ring.at(-1));
  expect(ring.some(([lon]) => lon < -1)).toBe(true);
  expect(ring.some(([lon]) => lon > 1)).toBe(true);
});

test('does not present a pressure minimum without cyclonic winds, a high-terrain low, or an open trough', () => {
  const noRotation = fixtureFields([{ lat: 40, lon: 30, rotation: -1 }, { lat: -49, lon: 90, height: 2500 }]);
  expect(detectWeatherLows(noRotation)).toEqual([]);
  const openTrough = fixtureFields([{ lat: 40, lon: 0 }]);
  for (let x = 1; x <= 20; x++) openTrough.pressure[50 * 360 + x] = 98100 + x;
  expect(detectWeatherLows(openTrough)).toEqual([]);
});

test('wind colors reflect modeled speed and retain the same values through caching', () => {
  const fields = fixtureFields([]);
  fields.eastWind.set([0, 20, 34, 48, 64].map((knots) => knots / 1.943844492));
  const restored = decodeWind(encodeWind(fields.eastWind, fields.northWind));
  const speeds = Array.from(restored.slice(0, 5));
  expect(speeds).toEqual([0, 40, 68, 96, 128]);
  expect(speeds.map(windColor)).toEqual([
    [0, 0, 0, 0], [54, 194, 116, 135], [255, 215, 54, 160],
    [255, 133, 40, 185], [242, 54, 52, 205],
  ]);
  expect(() => decodeWind('AA==')).toThrow('wind grid');
});
