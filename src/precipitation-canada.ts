import type { MapView } from './map-view';

const SERVICE = 'https://geo.weather.gc.ca/geomet';
const LAYER = 'Radar_1km_SfcPrecipType';
const REFRESH = 5 * 60_000;
const MAX_AGE = 30 * 60_000;
const WIDTH = 1280, HEIGHT = WIDTH / 2;
type Frame = { time: number; image: ImageBitmap };
const recent = (time: number) => Number.isFinite(time) && time <= Date.now() && Date.now() - time < MAX_AGE;

export function canadaRadarAvailable(view: MapView) {
  const { latitude, longitude, zoom } = view;
  return latitude >= 42 && latitude <= 67 && longitude >= -141 && longitude <= -52
    && longitude - 180 / zoom >= -180 && longitude + 180 / zoom <= 180;
}

async function get(params: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(`${SERVICE}?${new URLSearchParams(params)}`, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-cache',
  });
  if (!response.ok) throw new Error(`ECCC radar returned HTTP ${response.status}.`);
  return response;
}

async function latestTime(signal: AbortSignal) {
  const response = await get({ service: 'WMS', version: '1.3.0', request: 'GetCapabilities', layer: LAYER }, signal);
  const xml = new DOMParser().parseFromString(await response.text(), 'application/xml');
  if (xml.documentElement.localName !== 'WMS_Capabilities') throw new Error('Invalid ECCC radar catalog.');
  const layer = Array.from(xml.getElementsByTagNameNS('*', 'Layer')).find((candidate) =>
    Array.from(candidate.children).some((child) => child.localName === 'Name' && child.textContent === LAYER));
  const dimension = layer && Array.from(layer.children).find((child) =>
    child.localName === 'Dimension' && child.getAttribute('name') === 'time');
  const time = Date.parse(dimension?.getAttribute('default') ?? '');
  if (!recent(time)) throw new Error('ECCC radar has no recent valid scan.');
  return time;
}

async function loadFrame(view: MapView, time: number, signal: AbortSignal): Promise<Frame> {
  const bounds = [view.longitude - 180 / view.zoom, view.latitude - 90 / view.zoom,
    view.longitude + 180 / view.zoom, view.latitude + 90 / view.zoom];
  const response = await get({
    service: 'WMS', version: '1.1.1', request: 'GetMap', layers: LAYER,
    styles: 'SfcPrecipType_Dis', srs: 'EPSG:4326', bbox: bounds.map((value) => value.toFixed(6)).join(','),
    width: String(WIDTH), height: String(HEIGHT), format: 'image/png', transparent: 'TRUE',
    time: new Date(time).toISOString().replace('.000Z', 'Z'),
  }, signal);
  const blob = await response.blob();
  if (blob.type !== 'image/png') throw new Error('ECCC radar did not return a PNG image.');
  const image = await createImageBitmap(blob);
  if (signal.aborted || image.width !== WIDTH || image.height !== HEIGHT) {
    image.close();
    signal.throwIfAborted();
    throw new Error('ECCC radar returned an unexpected image size.');
  }
  return { time, image };
}

export function initCanadaRadar(update: () => void) {
  let view: MapView | undefined;
  let frame: Frame | undefined;
  let failed = false;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearFrame() {
    frame?.image.close();
    frame = undefined;
  }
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
    try {
      const time = await latestTime(signal);
      if (frame?.time !== time) {
        const next = await loadFrame(view, time, signal);
        if (signal.aborted) {
          next.image.close();
          signal.throwIfAborted();
        }
        clearFrame();
        frame = next;
      }
      failed = false;
    } catch (cause) {
      if (request !== controller) return;
      console.warn('ECCC precipitation radar could not be loaded.', cause);
      clearFrame();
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
  window.addEventListener('offline', () => { if (view) { cancel(); clearFrame(); update(); } });
  document.addEventListener('visibilitychange', () => {
    if (!view) return;
    if (document.hidden) cancel();
    else { update(); void refresh(); }
  });
  return {
    setView(next?: MapView) {
      if (view === next) return;
      cancel();
      clearFrame();
      view = next;
      failed = false;
      void refresh();
    },
    current() { return view && frame && navigator.onLine && recent(frame.time) ? frame : undefined; },
    fallback() {
      if (!view) return '';
      if (!navigator.onLine) return 'ECCC radar offline';
      return failed || frame ? 'ECCC radar unavailable' : 'Loading ECCC radar...';
    },
  };
}
