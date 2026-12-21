const RAD = Math.PI / 180;
const DAY = 86_400_000;
const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;

export interface SunPosition {
  latitude: number;
  longitude: number;
}

// Low-order solar ephemeris: apparent geocentric Sun, with UTC used for UT1.
// Based on NOAA's solar calculation equations; intended for visualization, 1900-2100.
export function solarPosition(date: Date): SunPosition {
  const jd = date.getTime() / DAY + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const meanLongitude = wrap(280.46646 + t * (36000.76983 + t * 0.0003032));
  const anomaly = wrap(357.52911 + t * (35999.05029 - 0.0001537 * t)) * RAD;
  const center = Math.sin(anomaly) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + Math.sin(2 * anomaly) * (0.019993 - 0.000101 * t)
    + Math.sin(3 * anomaly) * 0.000289;
  const omega = (125.04 - 1934.136 * t) * RAD;
  const longitude = wrap(meanLongitude + center - 0.00569 - 0.00478 * Math.sin(omega));
  const obliquity = (23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    + 0.00256 * Math.cos(omega)) * RAD;
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(longitude * RAD), Math.cos(longitude * RAD)) / RAD;
  const latitude = Math.asin(Math.sin(obliquity) * Math.sin(longitude * RAD)) / RAD;
  const sidereal = wrap(280.46061837 + 360.98564736629 * (jd - 2451545)
    + 0.000387933 * t * t - t * t * t / 38710000);
  return { latitude, longitude: wrap(rightAscension - sidereal + 180) - 180 };
}

export function solarElevation(latitude: number, longitude: number, sun: SunPosition): number {
  const lat = latitude * RAD;
  const dec = sun.latitude * RAD;
  const sine = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos((longitude - sun.longitude) * RAD);
  return Math.asin(Math.max(-1, Math.min(1, sine))) / RAD;
}

export function longitudeAtMapFraction(fraction: number, centerLongitude: number): number {
  const longitude = centerLongitude + (fraction - 0.5) * 360;
  return ((longitude + 180) % 360 + 360) % 360 - 180;
}

export function mapFractionAtLongitude(longitude: number, centerLongitude: number): number {
  const offset = ((longitude - centerLongitude + 540) % 360 + 360) % 360 - 180;
  return (offset + 180) / 360;
}

export function seasonalBlend(date: Date): { first: number; second: number; mix: number } {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const beforeAnchor = date.getTime() < Date.UTC(year, month, 15);
  const firstDate = new Date(Date.UTC(year, month - (beforeAnchor ? 1 : 0), 15));
  const secondDate = new Date(Date.UTC(firstDate.getUTCFullYear(), firstDate.getUTCMonth() + 1, 15));
  return {
    first: firstDate.getUTCMonth() + 1,
    second: secondDate.getUTCMonth() + 1,
    mix: (date.getTime() - firstDate.getTime()) / (secondDate.getTime() - firstDate.getTime()),
  };
}
