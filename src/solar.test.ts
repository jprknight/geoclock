import { describe, expect, it } from 'vitest';
import { seasonalBlend, solarElevation, solarPosition } from './solar';

describe('solar illumination', () => {
  it('places the subsolar point near Greenwich at the 2024 March equinox noon', () => {
    const sun = solarPosition(new Date('2024-03-20T12:00:00Z'));
    expect(Math.abs(sun.latitude)).toBeLessThan(0.2);
    expect(sun.longitude).toBeGreaterThan(1.5);
    expect(sun.longitude).toBeLessThan(2.1);
    expect(solarElevation(sun.latitude, sun.longitude, sun)).toBeCloseTo(90, 4);
    expect(solarElevation(-sun.latitude, sun.longitude + 180, sun)).toBeCloseTo(-90, 4);
  });

  it('reverses polar day and night between solstices', () => {
    const june = solarPosition(new Date('2024-06-20T20:51:00Z'));
    const december = solarPosition(new Date('2024-12-21T09:20:00Z'));
    expect(june.latitude).toBeCloseTo(23.44, 1);
    expect(december.latitude).toBeCloseTo(-23.44, 1);
    for (const longitude of [-180, -90, 0, 90, 180]) {
      expect(solarElevation(80, longitude, june)).toBeGreaterThan(0);
      expect(solarElevation(80, longitude, december)).toBeLessThan(0);
    }
  });
});

describe('seasonal atlas', () => {
  it('wraps December to January continuously across New Year', () => {
    const before = seasonalBlend(new Date('2023-12-31T23:59:59Z'));
    const after = seasonalBlend(new Date('2024-01-01T00:00:00Z'));
    expect(before.first).toBe(12);
    expect(after.second).toBe(1);
    expect(Math.abs(before.mix - after.mix)).toBeLessThan(0.00001);
  });

  it('uses the monthly texture exactly on its anchor', () => {
    expect(seasonalBlend(new Date('2024-02-15T00:00:00Z'))).toEqual({ first: 2, second: 3, mix: 0 });
  });
});
