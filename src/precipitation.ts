import { element } from './dom';
import { mapFractionAtLongitude } from './solar';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const LAYER = 'IMERG_Precipitation_Rate_30min/default';
const HOUR = 60 * 60_000;
const MAX_AGE = 24 * HOUR;
const STALE_AGE = 8 * HOUR;
const REFRESH = 15 * 60_000;
const TILE = 512;
// The GIBS 2km matrix at zoom 2 pads its last row and column; each tile spans 81 degrees.
const COLUMNS = 5, ROWS = 3;
const WORLD_WIDTH = 360 / 81 * TILE;
const utc = (time: number) => new Date(time).toISOString().replace('.000Z', 'Z');

async function get(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`NASA GIBS returned HTTP ${response.status}`);
  return response;
}

async function latestObservation(now: number, signal: AbortSignal) {
  const end = Math.floor(now / 60_000) * 60_000;
  const url = `${SERVICE}/1.0.0/${LAYER}/2km/all/${utc(end - MAX_AGE)}--${utc(end)}.xml`;
  const xml = new DOMParser().parseFromString(await (await get(url, signal)).text(), 'application/xml');
  if (xml.documentElement.localName !== 'Domains') throw new Error('Invalid NASA GIBS time domain.');
  const times = Array.from(xml.querySelectorAll('DimensionDomain > Domain')).flatMap((domain) =>
    [...(domain.textContent ?? '').matchAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/g)]
      .map(([value]) => Date.parse(value)));
  const latest = Math.max(...times.filter((time) => time <= now && now - time < MAX_AGE));
  if (!Number.isFinite(latest)) throw new Error('NASA GIBS has no precipitation observation in the past 24 hours.');
  return latest;
}

async function loadFrame(time: number, signal: AbortSignal) {
  const frame = document.createElement('canvas');
  frame.width = Math.ceil(WORLD_WIDTH / 2) * 2;
  frame.height = frame.width / 2;
  const context = frame.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for precipitation imagery.');
  await Promise.all(Array.from({ length: ROWS * COLUMNS }, async (_, index) => {
    const row = Math.floor(index / COLUMNS), col = index % COLUMNS;
    const url = `${SERVICE}/${LAYER}/${utc(time)}/2km/2/${row}/${col}.png`;
    const tile = await createImageBitmap(await (await get(url, signal)).blob());
    try {
      signal.throwIfAborted();
      if (tile.width !== TILE || tile.height !== TILE) throw new Error('NASA GIBS tile dimensions changed.');
      context.drawImage(tile, col * TILE, row * TILE);
    } finally { tile.close(); }
  }));
  return frame;
}

export function initPrecipitation() {
  const canvas = element<HTMLCanvasElement>('precipitation-layer');
  const badge = element('precipitation-observation');
  const legend = element('precipitation-legend');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A canvas is unavailable for precipitation.');
  const ctx = context;
  let enabled = false, failed = false;
  let current: { time: number; image: HTMLCanvasElement } | undefined;
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longitude = 0, renderWidth = 0;

  function render() {
    if (current && Date.now() - current.time >= MAX_AGE) current = undefined;
    const offline = !navigator.onLine;
    const visible = enabled && current;
    const stale = Boolean(visible && (offline || failed || Date.now() - visible.time >= STALE_AGE));
    const text = visible
      ? `NASA IMERG: ${utc(visible.time).slice(0, 16).replace('T', ' ')} UTC${stale ? ' · Stale' : ''}${offline ? ' · Offline' : failed ? ' · Refresh failed' : ''}`
      : offline ? 'Precipitation unavailable offline.' : failed ? 'NASA IMERG unavailable; retrying.' : 'Loading NASA IMERG precipitation...';
    if (enabled && badge.textContent !== text) badge.textContent = text;
    badge.hidden = !enabled;
    badge.dataset.stale = String(stale);
    legend.hidden = canvas.hidden = !visible;
    if (!visible || !renderWidth) return;
    const width = Math.min(2560, renderWidth);
    const height = width / 2;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const x = Math.round(mapFractionAtLongitude(-180, longitude) * width);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(visible.image, 0, 0, WORLD_WIDTH, WORLD_WIDTH / 2, x - width, 0, width, height);
    ctx.drawImage(visible.image, 0, 0, WORLD_WIDTH, WORLD_WIDTH / 2, x, 0, width, height);
  }

  function cancel() {
    clearTimeout(timer);
    request?.abort();
    request = undefined;
  }

  async function refresh() {
    if (!enabled || request || document.hidden || !navigator.onLine) return;
    clearTimeout(timer);
    const controller = new AbortController();
    request = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
    try {
      const time = await latestObservation(Date.now(), signal);
      if (!current || time > current.time) {
        const image = await loadFrame(time, signal);
        signal.throwIfAborted();
        current = { time, image };
      }
      failed = false;
    } catch (cause) {
      if (request !== controller) return;
      console.warn('NASA IMERG precipitation could not be loaded.', cause);
      failed = true;
    } finally {
      if (request === controller) {
        request = undefined;
        controller.abort();
        render();
        if (!document.hidden) timer = setTimeout(() => { void refresh(); }, REFRESH);
      }
    }
  }

  window.addEventListener('online', () => { render(); void refresh(); });
  window.addEventListener('offline', () => { cancel(); render(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
    else { render(); void refresh(); }
  });

  return {
    setEnabled(value: boolean) {
      enabled = value;
      if (!value) cancel();
      render();
      if (value) void refresh();
    },
    draw(centerLongitude: number, earthWidth: number) {
      longitude = centerLongitude;
      renderWidth = earthWidth;
      if (enabled) render();
    },
  };
}
