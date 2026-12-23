import { contours } from 'd3-contour';
import { GRID_HEIGHT, GRID_WIDTH, type GfsField } from './gfs-grib';

const RAD = Math.PI / 180;
const MAX_RADIUS = 9;
const LATITUDE_RANGE = [20, 78] as const;
export const MAX_SYSTEMS_PER_HEMISPHERE = 6;

export type Offset = [longitude: number, latitude: number];
export interface WeatherLow {
  latitude: number;
  longitude: number;
  pressure: number;
  contours: Offset[][];
}
export interface WeatherAnalysis {
  time: number;
  lows: WeatherLow[];
  wind: string;
}

function gridIndex(x: number, y: number): number {
  return y * GRID_WIDTH + ((x % GRID_WIDTH) + GRID_WIDTH) % GRID_WIDTH;
}

function sample(field: Float32Array, latitude: number, longitude: number): number {
  const y = 90 - latitude;
  const row = Math.floor(y);
  const col = Math.floor(longitude);
  const t = longitude - col;
  const s = y - row;
  const north = field[gridIndex(col, row)] * (1 - t) + field[gridIndex(col + 1, row)] * t;
  const south = field[gridIndex(col, row + 1)] * (1 - t) + field[gridIndex(col + 1, row + 1)] * t;
  return north * (1 - s) + south * s;
}

function separationCos(latitude: number, otherLatitude: number, deltaLongitude: number): number {
  return Math.sin(latitude * RAD) * Math.sin(otherLatitude * RAD)
    + Math.cos(latitude * RAD) * Math.cos(otherLatitude * RAD) * Math.cos(deltaLongitude * RAD);
}

function circulation(east: Float32Array, north: Float32Array, lat: number, lon: number): number {
  const latitude = lat * RAD;
  const radius = 4 * RAD;
  const points = 12;
  let sectors = 0;
  let sum = 0;
  for (let i = 0; i < points; i++) {
    const bearing = i / points * 2 * Math.PI;
    const phi = Math.asin(Math.sin(latitude) * Math.cos(radius) + Math.cos(latitude) * Math.sin(radius) * Math.cos(bearing));
    const lambda = Math.atan2(Math.sin(bearing) * Math.sin(radius) * Math.cos(latitude),
      Math.cos(radius) - Math.sin(latitude) * Math.sin(phi));
    const towardCenter = Math.atan2(-Math.sin(lambda) * Math.cos(latitude),
      Math.cos(phi) * Math.sin(latitude) - Math.sin(phi) * Math.cos(latitude) * Math.cos(lambda));
    // The local tangent is perpendicular to the bearing back to the low.
    const tangent = towardCenter + Math.sign(lat) * Math.PI / 2;
    const u = sample(east, phi / RAD, lon + lambda / RAD);
    const v = sample(north, phi / RAD, lon + lambda / RAD);
    const cyclonic = u * Math.sin(tangent) + v * Math.cos(tangent);
    if (cyclonic > 2) sectors++;
    sum += cyclonic;
  }
  return sectors >= 8 ? sum / points : 0;
}

function contains(ring: number[][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1];
    const [bx, by] = ring[i];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function closedContours(pressure: Float32Array, x: number, y: number): Offset[][] {
  const latitude = 90 - y;
  const dx = Math.ceil(Math.asin(Math.sin(MAX_RADIUS * RAD) / Math.cos(latitude * RAD)) / RAD) + 1;
  const dy = MAX_RADIUS + 1;
  const width = 2 * dx + 1;
  const height = 2 * dy + 1;
  const samplePressure = Array.from({ length: width * height }, (_, i) =>
    -pressure[gridIndex(x - dx + i % width, y - dy + Math.floor(i / width))] / 100);
  const contour = contours().size([width, height]);
  const level = Math.ceil((pressure[gridIndex(x, y)] / 100 + 4) / 4) * 4;
  const boundary = Math.cos(MAX_RADIUS * RAD);
  const rings: Offset[][] = [];
  for (const threshold of [level, level + 4]) {
    const polygon = contour.contour(samplePressure, -threshold).coordinates.find(([ring]) => contains(ring, dx + 0.5, dy + 0.5));
    if (!polygon) break;
    const ring: Offset[] = polygon[0].map(([cx, cy]) => [cx - dx - 0.5, dy + 0.5 - cy]);
    // d3 closes shapes at the sample window boundary too; reject any contour that escapes the local radius.
    if (!ring.every(([lon, lat]) => separationCos(latitude, latitude + lat, lon) >= boundary)) break;
    rings.push(ring);
  }
  return rings;
}

export function detectWeatherLows({ pressure, eastWind, northWind, terrain }: Record<GfsField, Float32Array>): WeatherLow[] {
  const candidates: { low: WeatherLow; strength: number }[] = [];
  for (let y = 0; y < GRID_HEIGHT; y++) {
    const latitude = 90 - y;
    if (Math.abs(latitude) < LATITUDE_RANGE[0] || Math.abs(latitude) > LATITUDE_RANGE[1]) continue;
    for (let x = 0; x < GRID_WIDTH; x++) {
      const index = gridIndex(x, y);
      if (terrain[index] > 1_500) continue;
      const p = pressure[index];
      let minimum = true;
      for (let row = y - 1; row <= y + 1 && minimum; row++) {
        for (let col = x - 1; col <= x + 1; col++) {
          const neighbor = gridIndex(col, row);
          if (pressure[neighbor] < p || (pressure[neighbor] === p && neighbor < index)) { minimum = false; break; }
        }
      }
      if (!minimum) continue;
      const strength = circulation(eastWind, northWind, latitude, x);
      if (strength < 5) continue;
      const rings = closedContours(pressure, x, y);
      if (rings.length === 0) continue;
      candidates.push({
        low: { latitude, longitude: x >= 180 ? x - 360 : x, pressure: Math.round(p / 100), contours: rings },
        strength,
      });
    }
  }
  const lows: WeatherLow[] = [];
  const within = Math.cos(8 * RAD);
  for (const { low } of candidates.sort((a, b) => b.strength - a.strength || a.low.pressure - b.low.pressure)) {
    if (lows.filter((other) => Math.sign(other.latitude) === Math.sign(low.latitude)).length >= MAX_SYSTEMS_PER_HEMISPHERE
      || lows.some((other) => separationCos(low.latitude, other.latitude, other.longitude - low.longitude) > within)) continue;
    lows.push(low);
  }
  return lows;
}
