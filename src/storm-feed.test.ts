import { describe, expect, it } from 'vitest';
import { readStormReports } from './storm-feed';

const now = Date.parse('2026-07-10T12:00:00Z');
const point = (date: string, coordinates = [-60, 18]) => ({ type: 'Point', date, coordinates });
const event = (id: number, title: string, geometry: unknown[]) => ({ id: `EONET_${id}`, title, closed: null, geometry });

describe('NASA EONET storm reports', () => {
  it('uses the latest usable reported point and only shows named open tropical cyclones', () => {
    const events = [
      {
        ...event(1, 'Super Typhoon In-fa', [
          point('2026-07-10T06:00:00Z', [140, 20]),
          point('2026-07-10T10:00:00Z', [140, 91]),
          point('2026-07-09T23:00:00Z'),
          point('2026-07-10T01:00:00+02:00', [141, 23]),
          point('2026-07-08T11:59:59Z'),
          point('2026-07-08T12:00:00Z', [139, 19]),
          point('2026-07-10T18:00:00Z'),
        ]),
        sources: [
          { id: 'JTWC', url: 'https://www.metoc.navy.mil/jtwc/' },
          { id: 'Other', url: 'http://example.org/' },
        ],
      },
      event(2, 'Tropical Cyclone 03S', [point('2026-07-10T06:00:00Z')]),
      event(3, 'Tropical Storm Unnamed', [point('2026-07-10T06:00:00Z')]),
      event(4, 'Winter Storm Ada', [point('2026-07-10T06:00:00Z')]),
      { ...event(5, 'Hurricane Ada', [point('2026-07-10T06:00:00Z')]), closed: '2026-07-10T09:00:00Z' },
    ];
    expect(readStormReports({ events }, now)).toEqual({
      storms: [{
        id: 'EONET_1', title: 'Super Typhoon In-fa', longitude: 140, latitude: 20,
        reportedAt: Date.parse('2026-07-10T06:00:00Z'),
        track: [
          { longitude: 139, latitude: 19, reportedAt: Date.parse('2026-07-08T12:00:00Z') },
          { longitude: -60, latitude: 18, reportedAt: Date.parse('2026-07-09T23:00:00Z') },
          { longitude: 140, latitude: 20, reportedAt: Date.parse('2026-07-10T06:00:00Z') },
        ],
        sources: [{ label: 'Joint Typhoon Warning Center', url: 'https://www.metoc.navy.mil/jtwc/' }],
      }],
      older: 0,
      unplottable: 0,
    });
  });

  it('distinguishes older and unplottable reports from a genuinely empty feed', () => {
    const events = [
      event(1, 'Tropical Storm Ada', [point('2026-07-08T11:59:59Z')]),
      event(2, 'Typhoon Bea', [point('2026-07-10T06:00:00'), point('2026-07-10T06:00:00Z', [182, 14])]),
      event(3, 'Cyclone Cora', [point('2026-07-08T12:00:00Z')]),
    ];
    const reports = readStormReports({ events }, now);
    expect(reports.storms.map(({ title }) => title)).toEqual(['Cyclone Cora']);
    expect(reports.older).toBe(1);
    expect(reports.unplottable).toBe(1);
    expect(readStormReports({ events: [] }, now)).toEqual({ storms: [], older: 0, unplottable: 0 });
    expect(() => readStormReports({ error: 'unavailable' }, now)).toThrow('Invalid NASA EONET response');
  });
});
