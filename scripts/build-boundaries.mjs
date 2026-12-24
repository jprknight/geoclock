import { readFile, mkdir, writeFile } from 'node:fs/promises';

const [countriesPath, subdivisionsPath] = process.argv.slice(2);
if (!countriesPath || !subdivisionsPath) {
  throw new Error('Usage: node scripts/build-boundaries.mjs <countries.geojson> <subdivisions.geojson>');
}

function simplifyRing(ring) {
  const points = ring.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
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
  const result = [...kept].sort((a, b) => a - b).map((i) => points[i]);
  return result.length >= 4 ? result : points;
}

function polygons(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates.map(simplifyRing)];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.map((polygon) => polygon.map(simplifyRing));
  throw new Error(`Unsupported geometry: ${geometry.type}`);
}

const countries = JSON.parse(await readFile(countriesPath, 'utf8')).features.map((feature) => ({
  name: feature.properties.NAME,
  continent: feature.properties.CONTINENT,
  polygons: polygons(feature.geometry),
}));
const subdivisions = JSON.parse(await readFile(subdivisionsPath, 'utf8')).features.map((feature) => ({
  name: feature.properties.name,
  country: feature.properties.admin,
  polygons: polygons(feature.geometry),
}));
await mkdir('public/geography', { recursive: true });
await Promise.all([
  writeFile('public/geography/countries.json', JSON.stringify(countries)),
  writeFile('public/geography/subdivisions.json', JSON.stringify(subdivisions)),
]);
