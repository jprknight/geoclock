import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const source = 'https://data.iana.org/time-zones/tzdb/zone1970.tab';
const response = await fetch(source, { signal: AbortSignal.timeout(30000) });
if (!response.ok) throw new Error(`IANA timezone data download failed: HTTP ${response.status}`);
const body = await response.text();
const coordinatePattern = /^([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?$/u;
const cities = [];

for (const line of body.split(/\r?\n/u)) {
  if (!line || line.startsWith('#')) continue;
  const [country, coordinate, timeZone] = line.split('\t');
  const match = coordinatePattern.exec(coordinate);
  if (!country || !match || !timeZone) throw new Error(`Unexpected IANA zone1970.tab row: ${line}`);
  const [, latitudeSign, latitudeDegrees, latitudeMinutes, latitudeSeconds, longitudeSign, longitudeDegrees, longitudeMinutes, longitudeSeconds] = match;
  const latitude = Number(latitudeDegrees) + Number(latitudeMinutes) / 60 + Number(latitudeSeconds ?? 0) / 3600;
  const longitude = Number(longitudeDegrees) + Number(longitudeMinutes) / 60 + Number(longitudeSeconds ?? 0) / 3600;
  const city = timeZone.split('/').at(-1).replaceAll('_', ' ').replaceAll('-', ' ');
  try { new Intl.DateTimeFormat('en-US', { timeZone }); }
  catch { continue; }
  cities.push({
    latitude: Number((latitudeSign === '-' ? -latitude : latitude).toFixed(6)),
    longitude: Number((longitudeSign === '-' ? -longitude : longitude).toFixed(6)),
    timeZone,
    city,
  });
}

if (cities.length < 300) throw new Error(`Expected global IANA coverage; found only ${cities.length} timezone locations`);
cities.sort((a, b) => a.timeZone.localeCompare(b.timeZone));
await writeFile(
  fileURLToPath(new URL('../src/timezone-cities.json', import.meta.url)),
  `${JSON.stringify(cities)}\n`,
);
console.log(`Updated ${cities.length} time-zone reference locations from ${source}`);
