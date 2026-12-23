import { decodeGfsField, GFS_FIELDS, type GfsField } from './gfs-grib';
import { detectWeatherLows, type WeatherAnalysis } from './weather-analysis';
import { encodeWind } from './weather-wind';

const ARCHIVE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';
const FIELDS = ['pressure', 'eastWind', 'northWind', 'terrain'] as const;
export const GFS_CYCLE_MS = 6 * 3_600_000;

function analysisUrl(time: number): { stamp: string; url: string } {
  const [day, hour] = new Date(time).toISOString().slice(0, 13).split('T');
  const date = day.replaceAll('-', '');
  return {
    stamp: date + hour,
    url: `${ARCHIVE}/gfs.${date}/${hour}/atmos/gfs.t${hour}z.pgrb2.1p00.f000`,
  };
}

function fieldRange(lines: string[][], field: GfsField, stamp: string): { start: number; end: number } {
  const label = GFS_FIELDS[field].inventory;
  const index = lines.findIndex((line) => line[2] === `d=${stamp}`
    && `${line[3]}:${line[4]}` === label && line[5] === 'anl');
  const start = Number(lines[index]?.[1]);
  const end = Number(lines[index + 1]?.[1]) - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end - start >= 1_000_000) {
    throw new Error(`NOAA GFS inventory is missing a usable ${label} range.`);
  }
  return { start, end };
}

export async function loadGfsAnalysis(now: number, retained: number | undefined, signal: AbortSignal): Promise<WeatherAnalysis | undefined> {
  const latest = Math.floor(now / GFS_CYCLE_MS) * GFS_CYCLE_MS;
  const options = { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache' } as const;
  for (let time = latest; time >= latest - 2 * GFS_CYCLE_MS; time -= GFS_CYCLE_MS) {
    if (retained !== undefined && time <= retained) return;
    const { url, stamp } = analysisUrl(time);
    const inventory = await fetch(`${url}.idx`, options);
    if (inventory.status === 404) continue;
    if (!inventory.ok) throw new Error(`NOAA GFS inventory returned HTTP ${inventory.status}.`);
    const lines = (await inventory.text()).trim().split(/\r?\n/u).map((line) => line.split(':'));
    const ranges = FIELDS.map((field) => ({ field, ...fieldRange(lines, field, stamp) }));
    const fields = await Promise.all(ranges.map(async ({ field, start, end }) => {
      const response = await fetch(url, { ...options, headers: { Range: `bytes=${start}-${end}` } });
      if (response.status !== 206) throw new Error(`NOAA GFS did not return a partial ${field} field (HTTP ${response.status}).`);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== end - start + 1) throw new Error(`NOAA GFS ${field} range has an unexpected length.`);
      return decodeGfsField(buffer, field, time);
    }));
    signal.throwIfAborted();
    const [pressure, eastWind, northWind, terrain] = fields;
    return { time, lows: detectWeatherLows({ pressure, eastWind, northWind, terrain }), wind: encodeWind(eastWind, northWind) };
  }
  throw new Error('No recent NOAA GFS analysis is available.');
}
