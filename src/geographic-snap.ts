import { mapPosition, regionView, type MapView } from './map-view';

type Point = [number, number];
type Ring = Point[];
type Polygon = Ring[];
interface Area { name: string; polygons: Polygon[] }
export interface Country extends Area { code: string; continent: string; subregion: string; label?: string }
interface Subdivision extends Area { country: string; countryCode: string }

export type SnapTarget = { name: string; view: MapView } & (
  | { kind: 'region'; countries: readonly Country[]; country?: never; detailCountryCode?: string }
  | { kind: 'country'; country: Country }
  | { kind: 'subdivision'; country: Country | undefined }
);

type Bounds = [west: number, south: number, east: number, north: number];

const regions: Record<string, Bounds> = {
  'North America': [-190, 5, -10, 85],
  'South America': [-83, -57, -33, 14],
  Europe: [-26, 34, 65, 82],
  Asia: [25, -12, 190, 82],
  Africa: [-26, -36, 55, 38],
  Oceania: [110, -50, 230, 25],
  Antarctica: [-180, -90, 180, -60],
};

const centralAmerica: Bounds = [-94, 6, -75, 19.5];
const caribbean: Bounds = [-86, 9, -58, 28];
const BERMUDA = { code: 'BMU', regionZoom: 256, territoryZoom: 1280, parishZoom: 4096, snapRadiusDegrees: 0.75 };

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

function containsPolygon(polygon: Polygon, longitude: number, latitude: number): boolean {
  return polygon.length > 0 && inRing(polygon[0], longitude, latitude)
    && !polygon.slice(1).some((ring) => inRing(ring, longitude, latitude));
}

function contains(area: Area, longitude: number, latitude: number): boolean {
  return area.polygons.some((polygon) => containsPolygon(polygon, longitude, latitude));
}

function boundsView([west, south, east, north]: Bounds, maxZoom = 128): MapView {
  const longitude = ((west + east) / 2 + 540) % 360 - 180;
  const zoom = Math.max(1.001, Math.min(maxZoom, 0.9 * Math.min(360 / (east - west), 180 / (north - south))));
  return regionView(longitude, (south + north) / 2, zoom);
}

function areaView(area: Area, maxZoom?: number): MapView {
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
  return boundsView([start, south, start + 360 - gap, north], maxZoom);
}

function regionAt(country: Country, longitude: number, latitude: number): { name: string; view: MapView } | undefined {
  const inside = ([west, south, east, north]: Bounds) => {
    const relative = ((longitude - west) % 360 + 360) % 360;
    return relative <= east - west && latitude >= south && latitude <= north;
  };
  if (country.subregion === 'Central America' && country.code !== 'MEX') {
    return { name: 'Central America', view: boundsView(centralAmerica) };
  }
  if (country.subregion === 'Caribbean' || (country.continent === 'Europe' && inside(caribbean))) {
    return { name: 'Caribbean', view: boundsView(caribbean) };
  }
  const preferred = country.name === 'Russia' && longitude >= 60 ? 'Asia' : country.continent;
  const name = regions[preferred] && inside(regions[preferred])
    ? preferred : Object.keys(regions).find((key) => inside(regions[key]));
  if (name) return { name, view: boundsView(regions[name]) };
  const fallback = regions[preferred];
  if (!fallback) return undefined;
  const zoom = boundsView(fallback).zoom;
  return { name: preferred, view: regionView(longitude, latitude, zoom) };
}

function countryView(country: Country, longitude: number, latitude: number): MapView {
  const selected = country.polygons.find((polygon) => containsPolygon(polygon, longitude, latitude));
  if (!selected) return areaView(country);
  const region = regionAt(country, longitude, latitude);
  const relativeLongitude = (lon: number) => ((lon - longitude + 540) % 360 + 360) % 360 - 180;
  const bounds = (polygon: Polygon) => {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [lon, lat] of polygon[0]) {
      const x = relativeLongitude(lon);
      west = Math.min(west, x); east = Math.max(east, x);
      south = Math.min(south, lat); north = Math.max(north, lat);
    }
    return { west, east, south, north };
  };
  const selectedBounds = bounds(selected);
  const polygons = country.polygons.filter((polygon) => {
    if (polygon === selected) return true;
    if (region && !polygon[0].some(([lon, lat]) => {
      const { x, y } = mapPosition(region.view, lon, lat);
      return x >= 0 && x <= 1 && y >= 0 && y <= 1;
    })) return false;
    const other = bounds(polygon);
    return other.west <= selectedBounds.east + 2 && other.east >= selectedBounds.west - 2
      && other.south <= selectedBounds.north + 2 && other.north >= selectedBounds.south - 2;
  });
  const area = { ...country, polygons };
  const view = areaView(area);
  if (contains(area, view.longitude, view.latitude)) return view;

  // Keep the frame centered on the selected landmass, even for concave coastlines.
  let inside = 1, outside = 0;
  const offset = relativeLongitude(view.longitude);
  for (let i = 0; i < 32; i++) {
    const fraction = (inside + outside) / 2;
    const lon = longitude + offset * (1 - fraction);
    const lat = view.latitude + (latitude - view.latitude) * fraction;
    if (contains(area, ((lon + 540) % 360) - 180, lat)) inside = fraction;
    else outside = fraction;
  }
  const centerLongitude = ((longitude + offset * (1 - inside) + 540) % 360) - 180;
  const centerLatitude = view.latitude + (latitude - view.latitude) * inside;
  let spanLongitude = 0, spanLatitude = 0;
  for (const polygon of polygons) for (const [lon, lat] of polygon[0]) {
    spanLongitude = Math.max(spanLongitude, Math.abs(((lon - centerLongitude + 540) % 360 + 360) % 360 - 180));
    spanLatitude = Math.max(spanLatitude, Math.abs(lat - centerLatitude));
  }
  const zoom = Math.max(1.001, Math.min(128, 0.9 * Math.min(180 / spanLongitude, 90 / spanLatitude)));
  return regionView(centerLongitude, centerLatitude, zoom);
}

async function load<T>(file: string): Promise<T[]> {
  const response = await fetch(`${import.meta.env.BASE_URL}geography/${file}.json`);
  if (!response.ok) throw new Error(`Boundary data could not be loaded (HTTP ${response.status}).`);
  return response.json() as Promise<T[]>;
}

let countriesPromise: Promise<Country[]> | undefined;
let subdivisionsPromise: Promise<Subdivision[]> | undefined;

export async function snapAt(longitude: number, latitude: number, level: number): Promise<SnapTarget | undefined> {
  countriesPromise ??= load<Country>('countries').catch((error: unknown) => { countriesPromise = undefined; throw error; });
  const countries = await countriesPromise;
  if (level === 2) {
    subdivisionsPromise ??= load<Subdivision>('subdivisions').catch((error: unknown) => { subdivisionsPromise = undefined; throw error; });
    const subdivision = (await subdivisionsPromise).find((area) => contains(area, longitude, latitude));
    return subdivision
      ? {
        kind: 'subdivision', name: `${subdivision.name}, ${subdivision.country}`,
        view: areaView(subdivision, subdivision.countryCode === BERMUDA.code ? BERMUDA.parishZoom : undefined),
        country: countries.find(({ code }) => code === subdivision.countryCode),
      }
      : undefined;
  }
  const country = countries.find((area) => contains(area, longitude, latitude));
  const bermuda = countries.find(({ code }) => code === BERMUDA.code);
  if (bermuda && (!country || country === bermuda)) {
    const view = areaView(bermuda, BERMUDA.regionZoom);
    if (country || Math.hypot(longitude - view.longitude, latitude - view.latitude) <= BERMUDA.snapRadiusDegrees) {
      return level === 1
        ? { kind: 'country', name: bermuda.name, view: areaView(bermuda, BERMUDA.territoryZoom), country: bermuda }
        : { kind: 'region', name: 'Bermuda region', view, countries, detailCountryCode: bermuda.code };
    }
  }
  if (!country) return undefined;
  if (level === 1) return { kind: 'country', name: country.name, view: countryView(country, longitude, latitude), country };
  const region = regionAt(country, longitude, latitude);
  return region ? { kind: 'region', ...region, countries } : undefined;
}
