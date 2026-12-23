import { element } from './dom';

const CLOUD_PRODUCT = 'MODIS_Aqua_Cloud_Fraction_Day';
const SERVICE = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const PALETTE = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/MODIS_Cloud_Fraction.xml';
const WIDTH = 2048;
const HEIGHT = 1024;
const DAY = 86_400_000;
const REFRESH_MS = 30 * 60_000;
const BASE = new URL(import.meta.env.BASE_URL, location.href);
const CACHE = `geoclock-clouds-v1-${BASE.href}`;
const CACHE_KEY = new URL('cloud-observation', BASE).href;

function xmlDocument(text: string): Document {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('NASA cloud metadata is invalid.');
  return document;
}

function dateMilliseconds(value: string): number {
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || !Number.isFinite(time)
    || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error('NASA cloud observation date is invalid.');
  }
  return time;
}

function cloudObservationDate(metadata: Document, now: number): string {
  const layer = Array.from(metadata.getElementsByTagNameNS('*', 'Layer')).find((candidate) =>
    Array.from(candidate.children).some((child) => child.localName === 'Name' && child.textContent === CLOUD_PRODUCT));
  const dimension = layer && Array.from(layer.children).find((child) =>
    child.localName === 'Dimension' && child.getAttribute('name') === 'time');
  if (!dimension?.textContent) throw new Error('NASA cloud observation dates are unavailable.');

  // Avoid the still-in-progress UTC day; do not invent a per-pixel observation time.
  const cutoff = Math.floor(now / DAY) * DAY - DAY;
  let latest = -Infinity;
  for (const period of dimension.textContent.trim().split(',')) {
    const [start, end, step] = period.trim().split('/');
    const first = dateMilliseconds(start);
    if (end === undefined) {
      if (first <= cutoff) latest = Math.max(latest, first);
    } else {
      if (step !== 'P1D') throw new Error('NASA cloud observation interval is unsupported.');
      const last = dateMilliseconds(end);
      if (last < first) throw new Error('NASA cloud observation interval is invalid.');
      if (first <= cutoff) latest = Math.max(latest, Math.min(last, cutoff));
    }
  }
  if (!Number.isFinite(latest)) throw new Error('NASA has no completed daily cloud observations available.');
  return new Date(latest).toISOString().slice(0, 10);
}

function cloudPalette(text: string): Map<number, number> {
  const palette = new Map<number, number>();
  for (const entry of xmlDocument(text).getElementsByTagNameNS('*', 'ColorMapEntry')) {
    if (entry.getAttribute('transparent') === 'true' || entry.getAttribute('nodata') === 'true') continue;
    const channels = entry.getAttribute('rgb')?.split(',').map(Number);
    const value = Number(entry.getAttribute('value'));
    if (!channels || channels.length !== 3 || channels.some((channel) =>
      !Number.isInteger(channel) || channel < 0 || channel > 255)
      || !entry.hasAttribute('value') || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new Error('NASA cloud-fraction palette is invalid.');
    }
    palette.set(channels[0] * 65536 + channels[1] * 256 + channels[2], value / 100);
  }
  if (!palette.size) throw new Error('NASA cloud-fraction palette is unavailable.');
  return palette;
}

async function fetched(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
  if (!response.ok) throw new Error(`NASA cloud service returned HTTP ${response.status}.`);
  return response;
}

async function imageCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(blob);
  try {
    if (image.width !== WIDTH || image.height !== HEIGHT) throw new Error('NASA cloud image has an unexpected size.');
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('A canvas is unavailable for satellite clouds.');
    ctx.drawImage(image, 0, 0);
    return canvas;
  } finally { image.close(); }
}

export function initCloudLayer(notify: (message: string) => void) {
  const canvas = element<HTMLCanvasElement>('cloud-layer');
  const badge = element('cloud-observation');
  const status = element('cloud-status');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A canvas is unavailable for satellite clouds.');
  const context = ctx;
  const illumination = document.createElement('canvas');
  illumination.width = 360;
  illumination.height = 180;
  const illuminationContext = illumination.getContext('2d');
  if (!illuminationContext) throw new Error('A canvas is unavailable for cloud illumination.');
  const lighting = illuminationContext;
  const mask = lighting.createImageData(illumination.width, illumination.height);
  let enabled = false;
  let image: HTMLCanvasElement | undefined;
  let observed = '';
  let refreshError = '';
  let cacheError = '';
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let centerLongitude = 0;
  let declination = 0;
  let nightBrightness = 0.1;
  let generation = 0;

  function updateStatus() {
    const offline = !navigator.onLine;
    const stale = observed && (offline || refreshError || Date.now() >= dateMilliseconds(observed) + 2 * DAY);
    const message = !enabled ? 'Satellite clouds are off.'
      : observed ? `Satellite clouds: observed ${observed} UTC (daily composite; times vary)${stale ? ' · Stale' : ''}${offline ? ' · Offline' : ''}${refreshError ? ` · ${refreshError}` : ''}${cacheError ? ` · ${cacheError}` : ''}`
        : refreshError || (offline ? 'Satellite clouds unavailable offline; no cached image.' : 'Loading NASA satellite clouds...');
    if (status.textContent !== message) status.textContent = message;
    if (badge.textContent !== message) badge.textContent = message;
    badge.hidden = !enabled;
    badge.dataset.stale = String(Boolean(stale));
    canvas.setAttribute('aria-label', message);
    canvas.hidden = !enabled || !image;
  }

  function render() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (!enabled || !image) return;
    const shift = ((centerLongitude / 360) % 1 + 1) % 1 * canvas.width;
    context.drawImage(image, -shift, 0, canvas.width, canvas.height);
    context.drawImage(image, canvas.width - shift, 0, canvas.width, canvas.height);
    // A small smooth mask preserves calculated day/night shading without a 4K CPU pixel loop.
    const radians = Math.PI / 180;
    for (let y = 0; y < illumination.height; y++) {
      const latitude = (90 - (y + 0.5) * 180 / illumination.height) * radians;
      const a = Math.sin(latitude) * Math.sin(declination * radians);
      const b = Math.cos(latitude) * Math.cos(declination * radians);
      for (let x = 0; x < illumination.width; x++) {
        const sine = a + b * Math.cos(((x + 0.5) / illumination.width - 0.5) * 2 * Math.PI);
        const t = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = t * t * (3 - 2 * t);
        mask.data[(y * illumination.width + x) * 4 + 3] =
          Math.round(255 * (nightBrightness + (1 - nightBrightness) * daylight));
      }
    }
    lighting.putImageData(mask, 0, 0);
    context.save();
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(illumination, 0, 0, canvas.width, canvas.height);
    context.restore();
  }

  async function restore(token: number) {
    try {
      const cache = await caches.open(CACHE);
      const saved = await cache.match(CACHE_KEY);
      if (!saved) return;
      const date = saved.headers.get('X-Cloud-Observation-Date') ?? '';
      if (saved.headers.get('X-Cloud-Product') !== CLOUD_PRODUCT || dateMilliseconds(date) > Date.now()) {
        throw new Error('Cached cloud observation metadata is invalid.');
      }
      const restored = await imageCanvas(await saved.blob());
      if (!enabled || generation !== token) return;
      image = restored;
      observed = date;
      render();
      updateStatus();
    } catch (cause) {
      if (!enabled || generation !== token) return;
      cacheError = 'Cloud cache unavailable';
      console.warn('Cloud cache could not be restored.', cause);
      updateStatus();
    }
  }

  async function store(next: HTMLCanvasElement, date: string) {
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        next.toBlob((result) => result ? resolve(result) : reject(new Error('Cloud image could not be encoded.')), 'image/png');
      });
      const cache = await caches.open(CACHE);
      await cache.put(CACHE_KEY, new Response(blob, { headers: {
        'Content-Type': 'image/png', 'X-Cloud-Observation-Date': date, 'X-Cloud-Product': CLOUD_PRODUCT,
      } }));
      cacheError = '';
    } catch (cause) {
      cacheError = 'Cloud image could not be saved for offline use';
      console.warn(cacheError, cause);
    }
  }

  async function refresh() {
    if (!enabled || request || document.hidden) return;
    clearTimeout(timer);
    if (!navigator.onLine) { updateStatus(); return; }
    const active = new AbortController();
    request = active;
    try {
      const metadataUrl = `${SERVICE}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities`;
      const metadata = xmlDocument(await (await fetched(metadataUrl, active.signal)).text());
      const date = cloudObservationDate(metadata, Date.now());
      if (observed && date < observed) throw new Error('NASA cloud feed is older than the retained observation.');
      if (date !== observed || !image) {
        const parameters = new URLSearchParams({
          SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: CLOUD_PRODUCT, STYLES: '',
          CRS: 'EPSG:4326', BBOX: '-90,-180,90,180', WIDTH: String(WIDTH), HEIGHT: String(HEIGHT),
          FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: date,
        });
        const [response, paletteResponse] = await Promise.all([
          fetched(`${SERVICE}?${parameters}`, active.signal), fetched(PALETTE, active.signal),
        ]);
        const palette = cloudPalette(await paletteResponse.text());
        const next = await imageCanvas(await response.blob());
        const nextContext = next.getContext('2d')!;
        const pixels = nextContext.getImageData(0, 0, WIDTH, HEIGHT);
        let valid = 0;
        for (let i = 0; i < pixels.data.length; i += 4) {
          if (!pixels.data[i + 3]) continue;
          const value = palette.get(pixels.data[i] * 65536 + pixels.data[i + 1] * 256 + pixels.data[i + 2]);
          if (value === undefined) throw new Error('NASA cloud image does not match its published palette.');
          valid++;
          pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255;
          pixels.data[i + 3] = Math.round(pixels.data[i + 3] * value * 0.55);
        }
        if (!valid) throw new Error('NASA cloud image has no observation coverage.');
        nextContext.putImageData(pixels, 0, 0);
        if (!enabled || request !== active || active.signal.aborted) return;
        image = next;
        observed = date;
        render();
        await store(next, date);
      }
      if (!enabled || request !== active || active.signal.aborted) return;
      refreshError = '';
      updateStatus();
    } catch (cause) {
      if (!enabled || request !== active || active.signal.aborted) return;
      refreshError = image ? 'Refresh failed; showing last image' : 'Satellite clouds unavailable; retrying';
      console.warn(refreshError, cause);
      updateStatus();
      notify(refreshError);
    } finally {
      active.abort();
      if (request === active) {
        request = undefined;
        if (enabled) timer = setTimeout(() => { void refresh(); }, REFRESH_MS);
      }
    }
  }

  function setEnabled(value: boolean) {
    enabled = value;
    generation++;
    const token = generation;
    request?.abort();
    request = undefined;
    clearTimeout(timer);
    refreshError = '';
    updateStatus();
    render();
    if (value) void (async () => {
      if (!image) await restore(token);
      if (enabled && generation === token) await refresh();
    })();
  }

  window.addEventListener('offline', () => {
    request?.abort();
    request = undefined;
    clearTimeout(timer);
    updateStatus();
  });
  window.addEventListener('online', () => { void refresh(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { updateStatus(); void refresh(); }
  });

  return {
    setEnabled,
    draw(longitude: number, width: number, height: number, solarDeclination: number, brightness: number) {
      centerLongitude = longitude;
      declination = solarDeclination;
      nightBrightness = brightness;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      render();
      updateStatus();
    },
    get caption(): string[] {
      return enabled && image ? [
        status.textContent ?? '',
        'NASA GIBS / Aqua MODIS cloud fraction (white opacity), not a photograph. Gaps are unobserved, not clear sky.',
      ] : [];
    },
  };
}
