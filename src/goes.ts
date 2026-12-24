export const DISK_SIZE = 678;
export const REGION_PIXELS = 160;
export const REGION_DEGREES = 26;
const HALF_SPAN = REGION_DEGREES / 2;
const RADIANS = Math.PI / 180;

const SATELLITES = [
  { id: 'GOES18', name: 'GOES-West', longitude: -137 },
  { id: 'GOES19', name: 'GOES-East', longitude: -75.2 },
] as const;
export type GoesSatellite = (typeof SATELLITES)[number];

export function selectGoesSatellite(latitude: number, longitude: number) {
  let best: GoesSatellite | undefined;
  let bestView = 0.5;
  for (const satellite of SATELLITES) {
    const view = Math.cos(latitude * RADIANS) * Math.cos((longitude - satellite.longitude) * RADIANS);
    if (view < bestView || (best && view === bestView)) continue;
    best = satellite;
    bestView = view;
  }
  return best;
}

function sourcePixel(latitude: number, longitude: number, center: number) {
  const lat = latitude * RADIANS;
  const lon = (longitude - center) * RADIANS;
  const view = Math.cos(lat) * Math.cos(lon);
  if (view <= 0.25) return;

  // NOAA ABI full-disk fixed grid: sweep x, spanning 0.303744 radians.
  const equatorial = 6378137, polar = 6356752.31414, satellite = 42164160;
  const geocentric = Math.atan((polar / equatorial) ** 2 * Math.tan(lat));
  const radius = equatorial / Math.hypot(Math.cos(geocentric), equatorial / polar * Math.sin(geocentric));
  const sx = satellite - radius * Math.cos(geocentric) * Math.cos(lon);
  const sy = radius * Math.cos(geocentric) * Math.sin(lon);
  const sz = radius * Math.sin(geocentric);
  const x = Math.floor((0.5 + Math.asin(sy / Math.hypot(sx, sy, sz)) / 0.303744) * DISK_SIZE);
  const y = Math.floor((0.5 - Math.atan2(sz, sx) / 0.303744) * DISK_SIZE);
  // The downloaded JPEG has a NOAA caption across its bottom 16 pixels.
  const footer = DISK_SIZE - 16;
  if (x >= 0 && x < DISK_SIZE && y >= 0 && y < footer) return {
    offset: (y * DISK_SIZE + x) * 4,
    fade: Math.min((view - 0.25) / 0.15, (footer - y) / 12),
  };
}

export function goesRegion(latitude: number, longitude: number, satellite: GoesSatellite) {
  const west = longitude - HALF_SPAN;
  const north = latitude + HALF_SPAN;
  const offsets = new Int32Array(REGION_PIXELS ** 2).fill(-1);
  const opacity = new Uint8ClampedArray(offsets.length);
  for (let y = 0; y < REGION_PIXELS; y++) {
    for (let x = 0; x < REGION_PIXELS; x++) {
      const i = y * REGION_PIXELS + x;
      const sample = sourcePixel(north - (y + 0.5) * REGION_DEGREES / REGION_PIXELS,
        west + (x + 0.5) * REGION_DEGREES / REGION_PIXELS, satellite.longitude);
      if (!sample) continue;
      offsets[i] = sample.offset;
      const distance = Math.hypot((x + 0.5) / REGION_PIXELS - 0.5, (y + 0.5) / REGION_PIXELS - 0.5);
      opacity[i] = 255 * Math.min(Math.max((0.5 - distance) / 0.13, 0), sample.fade, 1);
    }
  }
  return { west, north, offsets, opacity };
}

export function projectGoesFrame(source: Uint8ClampedArray, { offsets, opacity }: ReturnType<typeof goesRegion>) {
  const frame = new ImageData(REGION_PIXELS, REGION_PIXELS);
  for (let i = 0; i < offsets.length; i++) {
    const offset = offsets[i];
    if (offset < 0 || !opacity[i]) continue;
    const pixel = i * 4;
    frame.data[pixel] = source[offset];
    frame.data[pixel + 1] = source[offset + 1];
    frame.data[pixel + 2] = source[offset + 2];
    const r = source[offset], g = source[offset + 1], b = source[offset + 2];
    const saturation = Math.max(r, g, b) - Math.min(r, g, b);
    const brightness = (r + g + b) / 3;
    // The enhanced infrared JPEG has no cloud mask; suppress warm, low-contrast background.
    const cloud = Math.max((brightness - 120) / 65, (saturation - 15) / 40);
    frame.data[pixel + 3] = opacity[i] * Math.min(Math.max(cloud, 0), 1);
  }
  return createImageBitmap(frame);
}
