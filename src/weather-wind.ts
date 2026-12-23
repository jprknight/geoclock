import { GRID_HEIGHT, GRID_WIDTH } from './gfs-grib';

const KNOTS_PER_METRE_SECOND = 1.943844492;
export const WIND_LEGEND = '10 m wind (kt): green 20–33 · yellow 34–47 · orange 48–63 · red 64+';

export function encodeWind(east: Float32Array, north: Float32Array): string {
  if (east.length !== GRID_WIDTH * GRID_HEIGHT || north.length !== east.length) throw new Error('Invalid NOAA wind grid.');
  const bytes = new Uint8Array(east.length);
  for (let i = 0; i < east.length; i++) {
    const speed = Math.hypot(east[i], north[i]) * KNOTS_PER_METRE_SECOND;
    if (!Number.isFinite(speed)) throw new Error('Invalid NOAA wind speed.');
    bytes[i] = Math.min(255, Math.round(speed * 2));
  }
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeWind(encoded: string): Uint8Array {
  const binary = atob(encoded);
  if (binary.length !== GRID_WIDTH * GRID_HEIGHT) throw new Error('Invalid saved NOAA wind grid.');
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export function windColor(halfKnots: number): [number, number, number, number] {
  if (halfKnots < 40) return [0, 0, 0, 0];
  if (halfKnots < 68) return [54, 194, 116, 135];
  if (halfKnots < 96) return [255, 215, 54, 160];
  if (halfKnots < 128) return [255, 133, 40, 185];
  return [242, 54, 52, 205];
}
