import type { MapView } from './map-view';

const SERVICE = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer';
const REFRESH = 5 * 60_000;
const MAX_AGE = 30 * 60_000;
const WIDTH = 1280, HEIGHT = WIDTH / 2;
type Sector = 'CONUS' | 'ALASKA' | 'HAWAII';
type Scan = { id: number; time: number };
type RadarFrame = Scan & { image: HTMLCanvasElement };

export function radarSector({ longitude, latitude }: MapView): Sector | undefined {
  if (latitude >= 50 && latitude <= 73 && (longitude <= -129 || longitude >= 170)) return 'ALASKA';
  if (latitude >= 18 && latitude <= 23 && longitude >= -161 && longitude <= -154) return 'HAWAII';
  if (latitude >= 24 && latitude <= 50 && longitude >= -126 && longitude <= -66) return 'CONUS';
  return undefined;
}

const recent = (time: number) => time <= Date.now() && Date.now() - time < MAX_AGE;

async function get(path: string, params: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(`${SERVICE}/${path}?${new URLSearchParams(params)}`, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: path === 'query' ? 'no-cache' : 'default',
  });
  if (!response.ok) throw new Error(`NOAA radar returned HTTP ${response.status}.`);
  return response;
}

async function latestScan(sector: Sector, signal: AbortSignal): Promise<Scan> {
  const response = await get('query', {
    f: 'json',
    where: `idp_subset = '${sector}' AND category = 1`,
    outFields: 'objectid,idp_validtime',
    returnGeometry: 'false',
    orderByFields: 'idp_validtime DESC',
    resultRecordCount: '1',
  }, signal);
  const data: unknown = await response.json();
  if (typeof data !== 'object' || !data || !('features' in data) || !Array.isArray(data.features)) {
    throw new Error('NOAA radar returned an invalid scan catalog.');
  }
  const attributes: unknown = data.features[0]?.attributes;
  if (typeof attributes !== 'object' || !attributes || !('objectid' in attributes) || !('idp_validtime' in attributes)) {
    throw new Error(`NOAA radar has no scan for ${sector}.`);
  }
  const { objectid: id, idp_validtime: time } = attributes;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1
      || typeof time !== 'number' || !Number.isSafeInteger(time) || !recent(time)) {
    throw new Error(`NOAA radar has no recent valid scan for ${sector}.`);
  }
  return { id, time };
}

async function loadFrame(view: MapView, scan: Scan, signal: AbortSignal): Promise<RadarFrame> {
  const west = view.longitude - 180 / view.zoom, east = view.longitude + 180 / view.zoom;
  const south = Math.max(-90, view.latitude - 90 / view.zoom), north = Math.min(90, view.latitude + 90 / view.zoom);
  // Split a viewport crossing the antimeridian into two EPSG:4326 exports of the same scan.
  const bounds = west < -180 ? [[west + 360, 180], [-180, east]]
    : east > 180 ? [[west, 180], [-180, east - 360]] : [[west, east]];
  const image = document.createElement('canvas');
  image.width = WIDTH;
  image.height = HEIGHT;
  const context = image.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for NOAA radar.');
  let left = 0;
  for (const [min, max] of bounds) {
    const width = left || bounds.length === 1 ? WIDTH - left
      : Math.max(1, Math.min(WIDTH - 1, Math.round(WIDTH * (max - min) / (east - west))));
    const response = await get('exportImage', {
      f: 'image',
      bbox: [min, south, max, north].map((value) => value.toFixed(6)).join(','),
      bboxSR: '4326',
      imageSR: '4326',
      size: `${width},${HEIGHT}`,
      format: 'png32',
      adjustAspectRatio: 'false',
      interpolation: 'RSP_NearestNeighbor',
      mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: [scan.id] }),
    }, signal);
    const blob = await response.blob();
    if (blob.type !== 'image/png') throw new Error('NOAA radar did not return a PNG image.');
    const tile = await createImageBitmap(blob);
    try {
      signal.throwIfAborted();
      if (tile.width !== width || tile.height !== HEIGHT) throw new Error('NOAA radar returned an unexpected image size.');
      context.drawImage(tile, left, 0);
    } finally { tile.close(); }
    left += width;
  }
  return { ...scan, image };
}

export function initPrecipitationRadar(update: () => void) {
  let view: MapView | undefined;
  let frame: RadarFrame | undefined;
  let failed = false;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function refresh() {
    if (!view || request || document.hidden || !navigator.onLine) return;
    clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    const viewport = view;
    try {
      const sector = radarSector(viewport);
      if (!sector) throw new Error('The viewport is outside the NOAA radar sectors.');
      const scan = await latestScan(sector, signal);
      const next = frame?.id === scan.id && frame.time === scan.time ? frame : await loadFrame(viewport, scan, signal);
      signal.throwIfAborted();
      frame = next;
      failed = false;
    } catch (cause) {
      if (request !== controller) return;
      console.warn('NOAA precipitation radar could not be loaded.', cause);
      frame = undefined;
      failed = true;
    } finally {
      if (request === controller) {
        request = undefined;
        timer = setTimeout(() => { void refresh(); }, REFRESH);
        update();
      }
    }
  }

  window.addEventListener('online', () => { void refresh(); });
  window.addEventListener('offline', () => {
    if (!view) return;
    cancel();
    frame = undefined;
    update();
  });
  document.addEventListener('visibilitychange', () => {
    if (!view) return;
    if (document.hidden) cancel();
    else { update(); void refresh(); }
  });

  return {
    setView(next?: MapView) {
      if (view === next) return;
      cancel();
      view = next;
      frame = undefined;
      failed = false;
      void refresh();
    },
    current() {
      return view && frame && navigator.onLine && recent(frame.time) ? frame : undefined;
    },
    fallback() {
      if (!view) return '';
      if (!navigator.onLine) return 'NOAA radar offline';
      return failed || frame ? 'NOAA radar unavailable' : 'Loading NOAA radar...';
    },
  };
}
