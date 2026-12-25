import type { Array as ZarrArray } from 'zarrita';
import type { MapView } from './map-view';
import { localEdition, readLocalTile, requestLocalService, retainLocalTile } from './local-storage';

const ROOT = 'https://data.source.coop/mindearth/supr-ntl/supr-ntl-world.zarr';

async function fetchModeled(request: Request) {
  const url = request.url;
  if (!url.startsWith(`${ROOT}/`)) throw new Error('Unexpected SUPR-NTL source.');
  const response = await requestLocalService(`/modeled-raw/${url.slice(ROOT.length + 1)}`, {
    headers: request.headers, signal: request.signal,
  });
  if (response.status === 404 && response.headers.get('X-GeoClock-Pack-Complete') !== '1') {
    return fetch(request);
  }
  return response;
}
const CACHE = 'geoclock-estimated-night-2025-v1';
const WEST = -179.99;
const NORTH = 83.9313558;
const RESOLUTION = 0.0012342;
const CHUNK = 512;
const MAX_TILES = 24;
const MAX_MEMORY = 64;
const MAX_STORED = 128;
const BATCH = 4;
const SHAPES = [
  [116449, 291679], [58224, 145839], [29112, 72919], [14556, 36459],
  [7278, 18229], [3639, 9114], [1819, 4557], [909, 2278],
] as const;

interface Tile {
  row: number;
  column: number;
  world: number;
}

interface Plan {
  key: string;
  level: number;
  tiles: Tile[];
}

export function estimatedPlan(view: MapView, width: number): Plan {
  const west = view.longitude - 180 / view.zoom, east = view.longitude + 180 / view.zoom;
  const north = view.latitude + 90 / view.zoom, south = view.latitude - 90 / view.zoom;
  let level = Math.max(0, Math.min(7, Math.floor(Math.log2(360 / (width * view.zoom * RESOLUTION)))));
  for (;;) {
    const resolution = RESOLUTION * 2 ** level;
    const [rows, columns] = SHAPES[level];
    const firstRow = Math.max(0, Math.floor((NORTH - north) / (resolution * CHUNK)));
    const lastRow = Math.min(Math.ceil(rows / CHUNK) - 1, Math.ceil((NORTH - south) / (resolution * CHUNK)) - 1);
    const tiles: Tile[] = [];
    for (let world = Math.floor((west - WEST) / 360); world <= Math.floor((east - WEST) / 360); world++) {
      const start = WEST + world * 360;
      const firstColumn = Math.max(0, Math.floor((west - start) / (resolution * CHUNK)));
      const lastColumn = Math.min(Math.ceil(columns / CHUNK) - 1, Math.ceil((east - start) / (resolution * CHUNK)) - 1);
      for (let row = firstRow; row <= lastRow; row++) {
        for (let column = firstColumn; column <= lastColumn; column++) tiles.push({ row, column, world });
      }
    }
    if (tiles.length <= MAX_TILES || level === 7) {
      return { key: `${level}:${tiles.map(({ row, column, world }) => `${row},${column},${world}`).join(';')}`, level, tiles };
    }
    level++;
  }
}

export function estimatedPixels(values: Float32Array): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (!Number.isFinite(value)) continue;
    const light = Math.min(1, Math.log1p(Math.max(0, value)) / Math.log1p(100));
    pixels[i * 4] = Math.round(255 * light);
    pixels[i * 4 + 1] = Math.round(220 * light);
    pixels[i * 4 + 2] = Math.round(170 * light);
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

export function initEstimatedNight(redraw: () => void) {
  const images = new Map<string, ImageBitmap>();
  const arrays = new Map<number, Promise<ZarrArray<'float32'>>>();
  let storage: Promise<Cache | undefined> | undefined;
  let activeKey = '';
  let loadingKey = '';
  let failedKey = '';
  let request: AbortController | undefined;
  const cache = () => storage ??= localEdition || typeof caches === 'undefined' ? Promise.resolve(undefined)
    : caches.open(CACHE).catch((cause: unknown) => {
      console.warn('Estimated night lights cannot use the browser cache.', cause);
      return undefined;
    });

  function stop() {
    request?.abort();
    request = undefined;
    activeKey = loadingKey = failedKey = '';
  }

  async function array(level: number) {
    let result = arrays.get(level);
    if (!result) {
      result = import('zarrita').then(async (zarr) => {
        const options = localEdition ? { fetch: fetchModeled } : undefined;
        const source = new zarr.FetchStore(`${ROOT}/${level}/me-DNB`, options);
        const timeSource = new zarr.FetchStore(`${ROOT}/${level}/time`, options);
        const [data, time] = await Promise.all([
          zarr.open.v3(source, { kind: 'array' }),
          zarr.open.v3(timeSource, { kind: 'array' }),
        ]);
        const [rows, columns] = SHAPES[level];
        if (!data.is('float32') || data.shape.length !== 3 || data.shape[0] < 1
          || data.shape[1] !== rows || data.shape[2] !== columns
          || data.chunks.join(',') !== `1,${CHUNK},${CHUNK}`) {
          throw new Error('Estimated night-light data layout changed.');
        }
        if (!time.is('int64') || time.shape.length !== 1 || time.shape[0] !== data.shape[0]
          || time.attrs.units !== 'days since 1970-01-01' || time.attrs.calendar !== 'proleptic_gregorian'
          || (await time.getChunk([0])).data[0] !== 20089n) {
          throw new Error('The estimated night-light data no longer starts with 2025.');
        }
        return data;
      });
      arrays.set(level, result);
      void result.catch(() => { if (arrays.get(level) === result) arrays.delete(level); });
    }
    return result;
  }

  async function loadTile(level: number, row: number, column: number, signal: AbortSignal) {
    const key = `${level}/${row}/${column}`;
    const existing = images.get(key);
    if (existing) {
      images.delete(key);
      images.set(key, existing);
      return;
    }
    const store = await cache();
    signal.throwIfAborted();
    const url = new URL(`${import.meta.env.BASE_URL}estimated-night-2025/${key}.png`, location.origin).href;
    const diskKey = `${level}-${row}-${column}`;
    const cached = localEdition ? await readLocalTile('modeled', diskKey, signal) : await store?.match(url);
    let blob = await cached?.blob();
    if (!blob) {
      const source = await array(level);
      signal.throwIfAborted();
      const chunk = await source.getChunk([0, row, column], { signal });
      if (chunk.shape.join(',') !== `1,${CHUNK},${CHUNK}` || chunk.stride.join(',') !== `${CHUNK * CHUNK},${CHUNK},1`) {
        throw new Error('Estimated night-light chunk layout changed.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = CHUNK;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('A 2D canvas is unavailable for estimated night lights.');
      const pixels = context.createImageData(CHUNK, CHUNK);
      pixels.data.set(estimatedPixels(chunk.data));
      context.putImageData(pixels, 0, 0);
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) =>
        result ? resolve(result) : reject(new Error('Estimated night-light tile could not be encoded.')), 'image/png'));
      signal.throwIfAborted();
      if (store) await store.put(url, new Response(blob, { headers: { 'Content-Type': 'image/png' } }))
        .catch((cause: unknown) => console.warn('Estimated night-light tile could not be cached.', cause));
      if (localEdition) await retainLocalTile('modeled', diskKey, blob, signal);
    }
    signal.throwIfAborted();
    const image = await createImageBitmap(blob);
    if (signal.aborted) {
      image.close();
      signal.throwIfAborted();
    }
    images.set(key, image);
    while (images.size > MAX_MEMORY) {
      const oldest = images.keys().next().value;
      if (oldest === undefined) break;
      images.get(oldest)?.close();
      images.delete(oldest);
    }
  }

  async function load(plan: Plan) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    loadingKey = plan.key;
    failedKey = '';
    try {
      const unique = [...new Map(plan.tiles.map((tile) => [`${tile.row}/${tile.column}`, tile])).values()];
      for (let offset = 0; offset < unique.length; offset += BATCH) {
        const batch = await Promise.allSettled(unique.slice(offset, offset + BATCH).map(({ row, column }) =>
          loadTile(plan.level, row, column, controller.signal)));
        const failure = batch.find((entry) => entry.status === 'rejected');
        if (failure) throw failure.reason;
      }
      controller.signal.throwIfAborted();
      activeKey = plan.key;
    } catch (cause) {
      if (controller.signal.aborted) return;
      console.warn('Estimated night lights could not be loaded.', cause);
      failedKey = plan.key;
    } finally {
      if (request === controller) {
        loadingKey = '';
        request = undefined;
        redraw();
      }
      const store = await cache();
      if (store) {
        try {
          const keys = await store.keys();
          await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_STORED)).map((key) => store.delete(key)));
        } catch (cause) {
          console.warn('Estimated night-light cache could not be trimmed.', cause);
        }
      }
    }
  }

  function draw(context: CanvasRenderingContext2D, view: MapView, width: number) {
    const plan = estimatedPlan(view, width);
    if (!plan.tiles.length) {
      stop();
      return 'outside' as const;
    }
    if (activeKey !== plan.key && loadingKey !== plan.key && failedKey !== plan.key) {
      activeKey = '';
      void load(plan);
    }
    if (failedKey === plan.key) return 'unavailable' as const;
    if (activeKey !== plan.key) return 'loading' as const;
    const resolution = RESOLUTION * 2 ** plan.level;
    const [rows, columns] = SHAPES[plan.level];
    const pixelsPerDegree = width * view.zoom / 360;
    const west = view.longitude - 180 / view.zoom;
    const north = view.latitude + 90 / view.zoom;
    for (const { row, column, world } of plan.tiles) {
      const image = images.get(`${plan.level}/${row}/${column}`);
      if (!image) throw new Error('Estimated night-light tile was removed while visible.');
      const tileWidth = Math.min(CHUNK, columns - column * CHUNK);
      const tileHeight = Math.min(CHUNK, rows - row * CHUNK);
      const left = Math.round((WEST + world * 360 + column * CHUNK * resolution - west) * pixelsPerDegree);
      const top = Math.round((north - NORTH + row * CHUNK * resolution) * pixelsPerDegree);
      const right = Math.round((WEST + world * 360 + (column * CHUNK + tileWidth) * resolution - west) * pixelsPerDegree);
      const bottom = Math.round((north - NORTH + (row * CHUNK + tileHeight) * resolution) * pixelsPerDegree);
      context.drawImage(image, 0, 0, tileWidth, tileHeight, left, top, right - left, bottom - top);
    }
    return 'ready' as const;
  }

  window.addEventListener('online', () => { failedKey = ''; redraw(); });
  return { draw, stop };
}
