import { element } from './dom';

const CLOUD_PRODUCT = 'SatCORPS-GCC-GEO-LEO-v2-cloud-mask-bt10.8';
const FRESHNESS = 'https://satcorps.larc.nasa.gov/api/zarr/api/datastores/gcc_geo_leo/freshness';
const SERVICE = 'https://satcorps.larc.nasa.gov/api/zarr/datasets/gcc_geo_leo_spatial/wms';
const WIDTH = 1024;
const HEIGHT = 512;
const HOUR = 3_600_000;
const REFRESH_MS = 15 * 60_000;
const BASE = new URL(import.meta.env.BASE_URL, location.href);
const CACHE = `geoclock-clouds-v2-${BASE.href}`;
const CACHE_KEY = new URL('cloud-observation', BASE).href;

function observationTime(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:00:00(?:\.0+)?Z$/u.test(value)) {
    throw new Error('NASA cloud composite time is invalid.');
  }
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds) || milliseconds > Date.now()
    || new Date(milliseconds).toISOString().slice(0, 19) !== value.slice(0, 19)) {
    throw new Error('NASA cloud composite time is invalid or in the future.');
  }
  return new Date(milliseconds).toISOString();
}

async function fetched(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) });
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
  let storeQueue = Promise.resolve();

  function updateStatus() {
    const offline = !navigator.onLine;
    const stale = observed && (offline || refreshError || Date.now() >= Date.parse(observed) + 4 * HOUR);
    const message = !enabled ? 'Satellite clouds are off.'
      : observed ? `Satellite clouds: ${observed.slice(0, 16).replace('T', ' ')} UTC composite (observation times vary)${stale ? ' · Stale' : ''}${offline ? ' · Offline' : ''}${refreshError ? ` · ${refreshError}` : ''}${cacheError ? ` · ${cacheError}` : ''}`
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
          Math.round(255 * (Math.max(0.35, nightBrightness) + (1 - Math.max(0.35, nightBrightness)) * daylight));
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
      const date = observationTime(saved.headers.get('X-Cloud-Observation-Time'));
      if (saved.headers.get('X-Cloud-Product') !== CLOUD_PRODUCT) {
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

  async function store(next: HTMLCanvasElement, date: string, active: AbortController) {
    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        next.toBlob((result) => result ? resolve(result) : reject(new Error('Cloud image could not be encoded.')), 'image/png');
      });
      const cache = await caches.open(CACHE);
      if (!enabled || request !== active || active.signal.aborted) return;
      await cache.put(CACHE_KEY, new Response(blob, { headers: {
        'Content-Type': 'image/png', 'X-Cloud-Observation-Time': date, 'X-Cloud-Product': CLOUD_PRODUCT,
      } }));
      if (enabled && request === active) cacheError = '';
    } catch (cause) {
      console.warn('Cloud image could not be saved for offline use.', cause);
      if (enabled && request === active) cacheError = 'Cloud image could not be saved for offline use';
    }
  }

  async function refresh() {
    if (!enabled || request || document.hidden) return;
    clearTimeout(timer);
    if (!navigator.onLine) { updateStatus(); return; }
    const active = new AbortController();
    request = active;
    try {
      const metadata: unknown = await (await fetched(FRESHNESS, active.signal)).json();
      if (!metadata || typeof metadata !== 'object' || !('status' in metadata) || metadata.status !== 'ready'
        || !('latest_spatial_data_time' in metadata)) throw new Error('NASA cloud availability is unknown.');
      const date = observationTime(metadata.latest_spatial_data_time);
      if (observed && date < observed) throw new Error('NASA cloud feed is older than the retained observation.');
      if (date !== observed || !image) {
        const parameters = new URLSearchParams({
          SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', STYLES: 'raster/gray',
          CRS: 'CRS:84', BBOX: '-180,-90,180,90', WIDTH: String(WIDTH), HEIGHT: String(HEIGHT),
          FORMAT: 'image/png', TRANSPARENT: 'TRUE', TIME: date,
        });
        const map = async (layer: string, range: string) => {
          const query = new URLSearchParams(parameters);
          query.set('LAYERS', layer);
          query.set('COLORSCALERANGE', range);
          const response = await fetched(`${SERVICE}?${query}`, active.signal);
          if (!response.headers.get('Content-Type')?.toLowerCase().startsWith('image/png')) {
            throw new Error('NASA returned an invalid cloud image.');
          }
          return imageCanvas(await response.blob());
        };
        const [next, thermal] = await Promise.all([map('cloud_mask', '0,1'), map('BT_10.8um', '200,300')]);
        const nextContext = next.getContext('2d', { willReadFrequently: true })!;
        const thermalContext = thermal.getContext('2d', { willReadFrequently: true })!;
        const pixels = nextContext.getImageData(0, 0, WIDTH, HEIGHT);
        const temperatures = thermalContext.getImageData(0, 0, WIDTH, HEIGHT).data;
        let valid = 0;
        let overlap = 0;
        for (let i = 0; i < pixels.data.length; i += 4) {
          if (!pixels.data[i + 3]) continue;
          const cloud = pixels.data[i] === 255 && pixels.data[i + 1] === 255 && pixels.data[i + 2] === 255;
          const clear = pixels.data[i] === 144 && pixels.data[i + 1] === 238 && pixels.data[i + 2] === 144;
          if (!cloud && !clear) throw new Error('NASA cloud mask colors have changed.');
          valid++;
          const temperatureAvailable = temperatures[i + 3] > 0;
          if (temperatureAvailable) overlap++;
          if (temperatureAvailable && (temperatures[i] !== temperatures[i + 1] || temperatures[i] !== temperatures[i + 2])) {
            throw new Error('NASA infrared image is not grayscale.');
          }
          // Emphasize colder cloud tops; warm clouds and missing retrievals remain transparent.
          const strength = cloud && temperatureAvailable ? Math.max(0, Math.min(1, (190 - temperatures[i]) / 95)) : 0;
          pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = 255;
          pixels.data[i + 3] = Math.round(pixels.data[i + 3] * temperatures[i + 3] / 255 * strength * 0.6);
        }
        if (!valid || !overlap) throw new Error('NASA cloud images have no overlapping observation coverage.');
        nextContext.putImageData(pixels, 0, 0);
        if (!enabled || request !== active || active.signal.aborted) return;
        image = next;
        observed = date;
        render();
        storeQueue = storeQueue.then(() => store(next, date, active));
        await storeQueue;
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
        'NASA SatCORPS GCC v2 cloud mask and 10.8 um infrared: enhanced cold clouds, not a severe-storm classification.',
        'Observation times vary by location. Warm clouds and missing data may not appear.',
      ] : [];
    },
  };
}
