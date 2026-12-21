import { describe, expect, it } from 'vitest';
import { dayOfYear, daysInYear, parseUTC, seasonalBlend, seasonalEvent, solarElevation, solarPosition } from './solar';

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

  it.each([
    ['march', '2024-03-20T03:06:00Z'],
    ['june', '2024-06-20T20:51:00Z'],
    ['september', '2024-09-22T12:44:00Z'],
    ['december', '2024-12-21T09:20:00Z'],
  ] as const)('finds the %s event within fifteen minutes of the published 2024 instant', (season, expected) => {
    expect(Math.abs(seasonalEvent(2024, season).getTime() - Date.parse(expected))).toBeLessThan(15 * 60000);
  });
});

describe('seasonal atlas and UTC timeline', () => {
  it('wraps December to January continuously across New Year', () => {
    const before = seasonalBlend(new Date('2023-12-31T23:59:59Z'));
    const after = seasonalBlend(new Date('2024-01-01T00:00:00Z'));
    expect(before.first).toBe(12);
    expect(after.second).toBe(1);
    expect(Math.abs(before.mix - after.mix)).toBeLessThan(0.00001);
  });

  it('uses the monthly texture exactly on its anchor and handles leap days', () => {
    expect(seasonalBlend(new Date('2024-02-15T00:00:00Z'))).toEqual({ first: 2, second: 3, mix: 0 });
    expect(daysInYear(2024)).toBe(366);
    expect(daysInYear(2100)).toBe(365);
    expect(dayOfYear(new Date('2024-12-31T23:59:59Z'))).toBe(365);
  });

  it('treats entered times as UTC independently of browser timezone', () => {
    expect(parseUTC('2024-06-20T12:30')?.toISOString()).toBe('2024-06-20T12:30:00.000Z');
    expect(parseUTC('2024-02-29T00:00')?.getUTCDate()).toBe(29);
  });

  it.each(['', '2023-02-29T12:00', '2101-01-01T00:00', '1899-12-31T23:59', '2024-06-20', '2024-06-20T25:00'])('rejects invalid or unsupported time %s', (value) => {
    expect(parseUTC(value)).toBeNull();
  });
});
