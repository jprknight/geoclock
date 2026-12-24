import { regionView, type MapView } from './map-view';

type Point = [number, number];
type Ring = Point[];
type Polygon = Ring[];
interface Area { name: string; polygons: Polygon[] }
interface Country extends Area { continent: string }
interface Subdivision extends Area { country: string }

const regions: Record<string, [number, number, number, number]> = {
  'North America': [-190, 5, -10, 85],
  'South America': [-83, -57, -33, 14],
  Europe: [-26, 34, 65, 82],
  Asia: [25, -12, 190, 82],
  Africa: [-26, -36, 55, 38],
  Oceania: [110, -50, 230, 25],
  Antarctica: [-180, -90, 180, -60],
};

function inRing(ring: Ring, longitude: number, latitude: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > latitude) !== (yj > latitude) && longitude < (xj - xi) * (latitude - yi) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function contains(area: Area, longitude: number, latitude: number): boolean {
  return area.polygons.some((polygon) =>
    polygon.length > 0 && inRing(polygon[0], longitude, latitude)
      && !polygon.slice(1).some((ring) => inRing(ring, longitude, latitude)));
}

function boundsView([west, south, east, north]: [number, number, number, number]): MapView {
  const longitude = ((west + east) / 2 + 540) % 360 - 180;
  const zoom = Math.max(1.001, Math.min(128, 0.9 * Math.min(360 / (east - west), 180 / (north - south))));
  return regionView(longitude, (south + north) / 2, zoom);
}

function areaView(area: Area): MapView {
  const longitudes: number[] = [];
  let south = 90, north = -90;
  for (const polygon of area.polygons) {
    for (const [longitude, latitude] of polygon[0]) {
      longitudes.push((longitude + 360) % 360);
      south = Math.min(south, latitude);
      north = Math.max(north, latitude);
    }
  }
  longitudes.sort((a, b) => a - b);
  let gap = -1, start = 0;
  for (let i = 0; i < longitudes.length; i++) {
    const next = i + 1 < longitudes.length ? longitudes[i + 1] : longitudes[0] + 360;
    if (next - longitudes[i] > gap) { gap = next - longitudes[i]; start = next % 360; }
  }
  return boundsView([start, south, start + 360 - gap, north]);
}

function regionAt(country: Country, longitude: number, latitude: number): { name: string; view: MapView } | undefined {
  const preferred = country.name === 'Russia' && longitude >= 60 ? 'Asia' : country.continent;
  const inside = ([west, south, east, north]: [number, number, number, number]) => {
    const relative = ((longitude - west) % 360 + 360) % 360;
    return relative <= east - west && latitude >= south && latitude <= north;
  };
  const name = regions[preferred] && inside(regions[preferred])
    ? preferred : Object.keys(regions).find((key) => inside(regions[key]));
  if (name) return { name, view: boundsView(regions[name]) };
  const fallback = regions[preferred];
  if (!fallback) return undefined;
  const zoom = boundsView(fallback).zoom;
  return { name: preferred, view: regionView(longitude, latitude, zoom) };
}

async function load<T>(file: string): Promise<T[]> {
  const response = await fetch(`${import.meta.env.BASE_URL}geography/${file}.json`);
  if (!response.ok) throw new Error(`Boundary data could not be loaded (HTTP ${response.status}).`);
  return response.json() as Promise<T[]>;
}

let countriesPromise: Promise<Country[]> | undefined;
let subdivisionsPromise: Promise<Subdivision[]> | undefined;

export async function snapAt(longitude: number, latitude: number, level: number): Promise<{ name: string; view: MapView } | undefined> {
  if (level === 2) {
    subdivisionsPromise ??= load<Subdivision>('subdivisions').catch((error: unknown) => { subdivisionsPromise = undefined; throw error; });
    const subdivision = (await subdivisionsPromise).find((area) => contains(area, longitude, latitude));
    return subdivision ? { name: `${subdivision.name}, ${subdivision.country}`, view: areaView(subdivision) } : undefined;
  }
  countriesPromise ??= load<Country>('countries').catch((error: unknown) => { countriesPromise = undefined; throw error; });
  const country = (await countriesPromise).find((area) => contains(area, longitude, latitude));
  if (!country) return undefined;
  if (level === 1) return { name: country.name, view: areaView(country) };
  return regionAt(country, longitude, latitude);
}
