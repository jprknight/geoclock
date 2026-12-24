import { expect, test } from 'vitest';
import { mapCoordinates, mapPosition, regionView } from './map-view';

test('a zoomed region crosses the antimeridian without splitting nearby locations', () => {
  const view = regionView(179, -18, 8);
  const { x, y } = mapPosition(view, -179, -19);
  expect(x).toBeCloseTo(0.5 + 2 / 45);
  expect(y).toBeCloseTo(0.5 + 1 / 22.5);
  expect(mapCoordinates(view, x, y)).toEqual({ longitude: -179, latitude: -19 });
});

test('zooming at either pole keeps the viewport on Earth', () => {
  const north = regionView(25, 89.9, 4);
  const south = regionView(25, -89.9, 8);
  expect(mapCoordinates(north, 0.5, 0).latitude).toBe(90);
  expect(mapCoordinates(north, 0.5, 1).latitude).toBe(45);
  expect(mapCoordinates(south, 0.5, 1).latitude).toBe(-90);
  expect(mapCoordinates(south, 0.5, 0).latitude).toBe(-67.5);
});
