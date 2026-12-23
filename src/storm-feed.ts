export const STORM_FEED = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms';
const MAX_POSITION_AGE = 48 * 60 * 60 * 1000;
const CYCLONE_TITLE = /^(?:tropical (?:cyclone|storm)|(?:super )?typhoon|hurricane|cyclone)\s+(\d{2}[a-z]|\p{L}[\p{L}\p{M}]*(?:[-' ][\p{L}\p{M}]+)*)$/iu;

interface Position {
  latitude: number;
  longitude: number;
  reportedAt: number;
}

interface Source { label: string; url: string }

export interface Storm extends Position {
  id: string;
  title: string;
  track: Position[];
  sources: Source[];
}

export interface StormReports {
  storms: Storm[];
  older: number;
  unplottable: number;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function position(value: unknown, now: number): Position | undefined {
  if (!record(value) || value.type !== 'Point' || !Array.isArray(value.coordinates)
    || typeof value.date !== 'string' || !/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value.date)) return;
  const [longitude, latitude]: unknown[] = value.coordinates;
  const reportedAt = Date.parse(value.date);
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180
    || typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 90
    || !Number.isFinite(reportedAt) || reportedAt > now) return;
  return { longitude, latitude, reportedAt };
}

function sources(values: unknown): Source[] {
  if (!Array.isArray(values)) return [];
  const labels = new Map([
    ['JTWC', 'Joint Typhoon Warning Center'],
    ['NOAA_NHC', 'NOAA National Hurricane Center'],
  ]);
  const links: Source[] = [];
  for (const value of values) {
    if (!record(value) || typeof value.id !== 'string' || typeof value.url !== 'string'
      || !URL.canParse(value.url)) continue;
    const url = new URL(value.url);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      links.push({ label: labels.get(value.id) ?? value.id, url: url.href });
    }
  }
  return links;
}

export function readStormReports(payload: unknown, now: number): StormReports {
  if (!record(payload) || !Array.isArray(payload.events)) throw new Error('Invalid NASA EONET response');
  const result: StormReports = { storms: [], older: 0, unplottable: 0 };
  for (const event of payload.events) {
    if (!record(event) || typeof event.title !== 'string'
      || (event.closed !== null && typeof event.closed !== 'string')) throw new Error('Invalid NASA EONET event');
    const title = event.title.trim();
    const designation = CYCLONE_TITLE.exec(title)?.[1];
    if (event.closed !== null || !designation || /^(?:unnamed|unidentified|unknown)(?: |$)/i.test(designation)) continue;
    const positions = new Map<number, Position>();
    if (Array.isArray(event.geometry)) {
      for (const item of event.geometry) {
        const point = position(item, now);
        if (point && !positions.has(point.reportedAt)) positions.set(point.reportedAt, point);
      }
    }
    const ordered = [...positions.values()].sort((a, b) => a.reportedAt - b.reportedAt);
    const latest = ordered.at(-1);
    if (!latest || typeof event.id !== 'string' || !/^EONET_\d+$/.test(event.id)) result.unplottable++;
    else if (now - latest.reportedAt > MAX_POSITION_AGE) result.older++;
    else result.storms.push({
      ...latest, id: event.id, title,
      track: ordered.filter((point) => now - point.reportedAt <= MAX_POSITION_AGE),
      sources: sources(event.sources),
    });
  }
  result.storms.sort((a, b) => b.reportedAt - a.reportedAt || a.title.localeCompare(b.title));
  return result;
}
