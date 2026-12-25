import { expect, test } from 'vitest';
import { radarSector } from './precipitation-radar';
import { canadaRadarAvailable } from './precipitation-canada';

test('radar is not selected when the viewport center moves outside its supported area', () => {
  expect(radarSector({ longitude: -95, latitude: 37, zoom: 6 })).toBe('CONUS');
  expect(radarSector({ longitude: -150, latitude: 64, zoom: 8 })).toBe('ALASKA');
  expect(radarSector({ longitude: -157, latitude: 20, zoom: 8 })).toBe('HAWAII');
  expect(radarSector({ longitude: 10, latitude: 45, zoom: 8 })).toBeUndefined();
  expect(canadaRadarAvailable({ longitude: -110, latitude: 55, zoom: 6 })).toBe(true);
  expect(canadaRadarAvailable({ longitude: 10, latitude: 55, zoom: 6 })).toBe(false);
  expect(canadaRadarAvailable({ longitude: -140, latitude: 55, zoom: 3 })).toBe(false);
});
