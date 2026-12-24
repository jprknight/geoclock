import { readFile, mkdir, writeFile } from 'node:fs/promises';

const [countriesPath, subdivisionsPath, bordersPath] = process.argv.slice(2);
if (!countriesPath || !subdivisionsPath || !bordersPath) {
  throw new Error('Usage: node scripts/build-boundaries.mjs <countries.geojson> <subdivisions.geojson> <subdivision-lines.geojson>');
}

function simplifyPath(path) {
  const points = path.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  const kept = new Set([0, points.length - 1]);
  const pending = [[0, points.length - 1]];
  while (pending.length) {
    const [first, last] = pending.pop();
    const [ax, ay] = points[first], [bx, by] = points[last];
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let farthest = -1, distance = 0.01 ** 2;
    for (let i = first + 1; i < last; i++) {
      const [x, y] = points[i];
      const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
      const squared = (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
      if (squared > distance) { distance = squared; farthest = i; }
    }
    if (farthest !== -1) {
      kept.add(farthest);
      pending.push([first, farthest], [farthest, last]);
    }
  }
  return { points, simplified: [...kept].sort((a, b) => a - b).map((i) => points[i]) };
}

function simplifyRing(ring) {
  const { points, simplified } = simplifyPath(ring);
  return simplified.length >= 4 ? simplified : points;
}

function polygons(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates.map(simplifyRing)];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((polygon) => polygon.map(simplifyRing));
  throw new Error(`Unsupported geometry: ${geometry.type}`);
}

const countryFeatures = JSON.parse(await readFile(countriesPath, 'utf8')).features;
const countries = countryFeatures.map((feature) => ({
  code: feature.properties.ADM0_A3,
  name: feature.properties.NAME,
  continent: feature.properties.CONTINENT,
  polygons: polygons(feature.geometry),
}));
const subdivisions = JSON.parse(await readFile(subdivisionsPath, 'utf8')).features.map((feature) => ({
  name: feature.properties.name,
  country: feature.properties.admin,
  countryCode: feature.properties.adm0_a3,
  polygons: polygons(feature.geometry),
}));
const countryCodes = new Set(countries.map(({ code }) => code));
const borders = Object.create(null);
for (const { properties, geometry } of JSON.parse(await readFile(bordersPath, 'utf8')).features) {
  const code = properties.adm0_a3;
  if (!countryCodes.has(code)) throw new Error(`Unmatched internal boundary country code: ${code}`);
  if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') {
    throw new Error(`Unsupported boundary geometry: ${geometry.type}`);
  }
  const paths = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
  for (const path of paths) {
    const { simplified } = simplifyPath(path);
    if (simplified.length === 2 && simplified[0].every((value, i) => value === simplified[1][i])) continue;
    (borders[code] ??= []).push(simplified);
  }
}
await mkdir('public/geography', { recursive: true });
await Promise.all([
  writeFile('public/geography/countries.json', JSON.stringify(countries)),
  writeFile('public/geography/subdivisions.json', JSON.stringify(subdivisions)),
  writeFile('public/geography/country-borders.json', JSON.stringify(borders)),
]);
