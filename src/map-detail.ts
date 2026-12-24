import { element } from './dom';
import type { SnapTarget } from './geographic-snap';
import { solarPosition } from './solar';
import { mapPosition, type MapView } from './map-view';
import bermudaDetail from './bermuda-detail.json';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_NextGeneration/default/500m';
const TILE_SIZE = 512;
const MIN_LEVEL = 3, MAX_LEVEL = 7;
const MAX_TILES = 128;
const FETCH_BATCH = 8;
const MAX_CACHE_TILES = 192;
const CACHE = 'geoclock-map-detail-v1';
const RAD = Math.PI / 180;
type Tile = { x: number; y: number; image: ImageBitmap };
type Region = { tiles: Tile[]; key: string };

function getContext(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is unavailable for map detail.');
  return context;
}

function tilePlan({ longitude, latitude, zoom }: MapView, width: number) {
  const west = longitude - 180 / zoom, east = longitude + 180 / zoom;
  const north = latitude + 90 / zoom, south = latitude - 90 / zoom;
  const requested = Math.ceil(Math.log2(width * zoom / (10 * TILE_SIZE))) + MIN_LEVEL;
  let level = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, requested));
  for (;;) {
    // The 500m matrix first fills the globe exactly at level 3 (10 by 5 tiles).
    const columns = 10 * 2 ** (level - MIN_LEVEL);
    const span = 360 / columns;
    const firstX = Math.floor((west + 180) / span), lastX = Math.ceil((east + 180) / span) - 1;
    const firstY = Math.max(0, Math.floor((90 - north) / span));
    const lastY = Math.min(columns / 2 - 1, Math.ceil((90 - south) / span) - 1);
    const across = lastX - firstX + 1;
    const count = across * (lastY - firstY + 1);
    if (count <= MAX_TILES) return {
      west, north, columns, span, level, firstX, firstY, across, count,
      key: `${level}:${firstX}:${lastX}:${firstY}:${lastY}`,
    };
    level--;
  }
}

async function loadTile(cache: Cache | undefined, level: number, columns: number, x: number, y: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = `${SERVICE}/${level}/${y}/${((x % columns) + columns) % columns}.jpeg`;
  const cached = await cache?.match(url);
  let response = cached;
  if (!response) {
    response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`NASA detail tile returned HTTP ${response.status}.`);
  }
  const cacheCopy = cached ? undefined : response.clone();
  const image = await createImageBitmap(await response.blob());
  if (image.width !== TILE_SIZE || image.height !== TILE_SIZE) {
    image.close();
    throw new Error('NASA detail tile dimensions changed.');
  }
  if (signal.aborted) {
    image.close();
    signal.throwIfAborted();
  }
  if (cache && cacheCopy) await cache.put(url, cacheCopy)
    .catch((cause: unknown) => console.warn('NASA detail tile could not be cached.', cause));
  if (signal.aborted) {
    image.close();
    signal.throwIfAborted();
  }
  return { x, y, image };
}

async function loadBermudaDetail() {
  const response = await fetch(`${import.meta.env.BASE_URL}${bermudaDetail.asset}`);
  if (!response.ok) throw new Error(`Bermuda detail returned HTTP ${response.status}.`);
  const image = await createImageBitmap(await response.blob());
  if (image.width !== bermudaDetail.width || image.height !== bermudaDetail.height) {
    image.close();
    throw new Error('Bermuda detail dimensions do not match its bounds.');
  }
  return image;
}

export function initMapDetail(canvas: HTMLCanvasElement) {
  const status = element('map-detail-status');
  const mask = document.createElement('canvas');
  const ctx = getContext(canvas);
  const maskContext = getContext(mask);

  let view: MapView | undefined;
  let date: Date | undefined;
  let target: SnapTarget | undefined;
  let frameWidth = 0;
  let region: Region | undefined;
  let loadingKey = '';
  let failedKey = '';
  let request: AbortController | undefined;
  let bermuda: ImageBitmap | undefined;
  let loadingBermuda = false;
  let bermudaFailed = false;
  let tileCache: Promise<Cache | undefined> | undefined;
  const cache = () => tileCache ??= typeof caches === 'undefined' ? Promise.resolve(undefined)
    : caches.open(CACHE).catch((cause: unknown) => {
      console.warn('NASA map detail cannot use the browser tile cache.', cause);
      return undefined;
    });

  function resetTiles() {
    request?.abort();
    request = undefined;
    region?.tiles.forEach(({ image }) => image.close());
    region = undefined;
    loadingKey = failedKey = '';
  }

  function redraw() {
    if (view && date) draw(view, frameWidth, date, target);
  }

  async function loadRegion(plan: ReturnType<typeof tilePlan>) {
    resetTiles();
    const { key, level, columns, count, across, firstX, firstY } = plan;
    loadingKey = key;
    const controller = new AbortController();
    request = controller;
    const tiles: Tile[] = [];
    const store = await cache();
    try {
      for (let offset = 0; offset < count; offset += FETCH_BATCH) {
        const batch = await Promise.allSettled(Array.from({ length: Math.min(FETCH_BATCH, count - offset) }, (_, i) => {
          const index = offset + i;
          return loadTile(store, level, columns, firstX + index % across, firstY + Math.floor(index / across), controller.signal)
            .then((tile) => { tiles.push(tile); });
        }));
        const failure = batch.find((entry) => entry.status === 'rejected');
        if (failure) throw failure.reason;
      }
      controller.signal.throwIfAborted();
      region = { tiles, key };
    } catch (cause) {
      tiles.forEach(({ image }) => image.close());
      if (controller.signal.aborted) return;
      console.warn('NASA high-resolution map detail could not be loaded.', cause);
      failedKey = key;
    } finally {
      if (request === controller) {
        loadingKey = '';
        request = undefined;
        redraw();
      }
      if (store) {
        try {
          const keys = await store.keys();
          await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHE_TILES)).map((key) => store.delete(key)));
        } catch (cause) {
          console.warn('NASA detail tile cache could not be trimmed.', cause);
        }
      }
    }
  }

  function draw(viewport: MapView, renderedWidth: number, renderedDate: Date, selected?: SnapTarget) {
    view = viewport;
    date = renderedDate;
    target = selected;
    frameWidth = renderedWidth;
    if (viewport.zoom <= 1) {
      canvas.hidden = true;
      status.hidden = true;
      resetTiles();
      return;
    }

    const width = renderedWidth;
    const height = width / 2;
    const countryCode = selected?.kind === 'region' ? selected.detailCountryCode : selected?.country?.code;
    const useBermuda = countryCode === bermudaDetail.countryCode;
    const feather = useBermuda && selected?.kind === 'region';
    if (useBermuda && !bermuda && !bermudaFailed && !loadingBermuda) {
      loadingBermuda = true;
      void loadBermudaDetail().then((image) => { bermuda = image; }).catch((cause: unknown) => {
        console.warn('Bermuda Sentinel-2 detail could not be loaded.', cause);
        bermudaFailed = true;
      }).finally(() => {
        loadingBermuda = false;
        redraw();
      });
    }

    const plan = !useBermuda || bermudaFailed || feather ? tilePlan(viewport, width) : undefined;
    const tiles = plan && region?.key === plan.key ? region.tiles : undefined;
    const local = useBermuda ? bermuda : undefined;
    if (!plan) resetTiles();
    else if (!tiles && plan.key !== loadingKey && plan.key !== failedKey) void loadRegion(plan);

    const message = local ? `Bermuda Sentinel-2 basemap: ${bermudaDetail.date}`
      : useBermuda && !bermudaFailed ? 'Loading Bermuda Sentinel-2 detail…'
      : plan?.key === failedKey ? 'NASA detail unavailable; using the global texture.'
      : !tiles ? 'Loading NASA high-resolution detail…'
      : useBermuda ? 'Bermuda detail unavailable; using NASA Blue Marble.' : '';
    status.textContent = message;
    status.hidden = !message;
    canvas.hidden = !local && !tiles;
    if (canvas.hidden) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    if (plan && tiles) {
      const pixelsPerDegree = width * viewport.zoom / 360;
      const xAt = (x: number) => Math.round((x * plan.span - 180 - plan.west) * pixelsPerDegree);
      const yAt = (y: number) => Math.round((plan.north - 90 + y * plan.span) * pixelsPerDegree);
      for (const { x, y, image } of tiles) {
        const left = xAt(x), top = yAt(y);
        ctx.drawImage(image, left, top, xAt(x + 1) - left, yAt(y + 1) - top);
      }
    }
    if (local) {
      const topLeft = mapPosition(viewport, bermudaDetail.west, bermudaDetail.north);
      const bottomRight = mapPosition(viewport, bermudaDetail.east, bermudaDetail.south);
      const x = topLeft.x * width, y = topLeft.y * height;
      const w = (bottomRight.x - topLeft.x) * width, h = (bottomRight.y - topLeft.y) * height;
      if (feather) {
        const cropWidth = Math.ceil(w), cropHeight = Math.ceil(h);
        mask.width = cropWidth;
        mask.height = cropHeight;
        maskContext.drawImage(local, 0, 0, cropWidth, cropHeight);
        maskContext.globalCompositeOperation = 'destination-in';
        // Fade through the ocean margins without softening the islands.
        for (const gradient of [maskContext.createLinearGradient(0, 0, cropWidth, 0),
          maskContext.createLinearGradient(0, 0, 0, cropHeight)]) {
          gradient.addColorStop(0, '#0000');
          gradient.addColorStop(0.1, '#000');
          gradient.addColorStop(0.9, '#000');
          gradient.addColorStop(1, '#0000');
          maskContext.fillStyle = gradient;
          maskContext.fillRect(0, 0, cropWidth, cropHeight);
        }
        maskContext.globalCompositeOperation = 'source-over';
        ctx.drawImage(mask, x, y, w, h);
      } else {
        ctx.drawImage(local, x, y, w, h);
      }
    }
    applyDaylight(viewport, renderedDate);
  }

  function applyDaylight(viewport: MapView, renderedDate: Date) {
    // The soft terminator does not need the same resolution as the imagery.
    const width = Math.min(1024, canvas.width), height = width / 2;
    if (mask.width !== width || mask.height !== height) {
      mask.width = width;
      mask.height = height;
    }
    const sun = solarPosition(renderedDate);
    const declination = sun.latitude * RAD;
    const sinDec = Math.sin(declination), cosDec = Math.cos(declination);
    const center = viewport.longitude * RAD;
    const longitudes = Float64Array.from({ length: width }, (_, x) =>
      Math.cos((center + (x + 0.5 - width / 2) / width * (2 * Math.PI / viewport.zoom) - sun.longitude * RAD)));
    const data = maskContext.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      const latitude = (viewport.latitude + (0.5 - (y + 0.5) / height) * 180 / viewport.zoom) * RAD;
      const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude);
      for (let x = 0; x < width; x++) {
        const sine = sinLat * sinDec + cosLat * cosDec * longitudes[x];
        const light = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = light * light * (3 - 2 * light);
        const index = (y * width + x) * 4;
        data.data[index] = data.data[index + 1] = data.data[index + 2] = 255;
        data.data[index + 3] = Math.round(daylight * 255);
      }
    }
    maskContext.putImageData(data, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';
  }

  window.addEventListener('online', () => {
    failedKey = '';
    bermudaFailed = false;
    redraw();
  });
  return { draw };
}
