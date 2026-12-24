import { describe, expect, it } from 'vitest';
import { estimatedPixels, estimatedPlan } from './estimated-night';
import { regionView } from './map-view';

describe('estimated night-light tiles', () => {
  it('bounds tile requests and wraps the antimeridian without wrapping the poles', () => {
    const pacific = estimatedPlan(regionView(170, -12.5, 2.16), 1440);
    expect(pacific.tiles.length).toBeGreaterThan(0);
    expect(pacific.tiles.length).toBeLessThanOrEqual(24);
    expect(new Set(pacific.tiles.map((tile) => tile.world))).toEqual(new Set([0, 1]));
    expect(estimatedPlan(regionView(0, -89, 128), 1440).tiles).toEqual([]);
    expect(estimatedPlan(regionView(0, 89, 128), 1440).tiles).toEqual([]);
  });

  it('distinguishes no data from modeled darkness and limits invalid radiance', () => {
    const pixels = estimatedPixels(new Float32Array([NaN, 0, -1, 100, 200]));
    expect(Array.from(pixels.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(pixels.slice(4, 8))).toEqual([0, 0, 0, 255]);
    expect(Array.from(pixels.slice(8, 12))).toEqual([0, 0, 0, 255]);
    expect(Array.from(pixels.slice(12, 16))).toEqual([255, 220, 170, 255]);
    expect(Array.from(pixels.slice(16, 20))).toEqual([255, 220, 170, 255]);
  });
});
