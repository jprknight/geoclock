import { element } from './dom';
import type { SnapTarget } from './geographic-snap';
import { solarPosition } from './solar';
import { mapPosition, type MapView } from './map-view';
import bermudaDetail from './bermuda-detail.json';
import { initEstimatedNight } from './estimated-night';
import { shadeOcean } from './ocean-relief';
import { initSentinelMosaic, MOSAIC_YEAR, type SentinelState } from './sentinel-mosaic';
import { localEdition, readLocalTile, retainLocalTile } from './local-storage';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/BlueMarble_NextGeneration/default/500m';
const NIGHT_SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/VIIRS_Night_Lights/default/2016-01-01/500m';
const TILE_SIZE = 512;
const MIN_LEVEL = 3, MAX_LEVEL = 7;
const MAX_TILES = 128;
const FETCH_BATCH = 8;
const MAX_CACHE_TILES = 192;
const RAD = Math.PI / 180;
type Tile = { x: number; y: number; image: ImageBitmap };
type Region = { tiles: Tile[]; key: string };
type TileSource = {
  service: string;
  extension: string;
  cacheName: string;
  cache?: Promise<Cache | undefined>;
  region?: Region;
  loadingKey: string;
  failedKey: string;
  request?: AbortController;
  cacheOnly?: boolean;
};

function sentinelStatus(state: SentinelState) {
  switch (state) {
    case 'loading': return 'Loading Sentinel-2 detail…';
    case 'ready': return `Sentinel-2 ${MOSAIC_YEAR} quarterly mosaic; contains modified Copernicus Sentinel data`;
    case 'partial': return `Sentinel-2 ${MOSAIC_YEAR} mosaic; some tiles unavailable`;
    case 'saved-pack': return `Sentinel-2 ${MOSAIC_YEAR} saved regional pack; coverage and detail may be limited`;
    case 'offline': return 'Sentinel-2 detail needs a connection; using NASA imagery.';
    case 'unavailable': return 'Sentinel-2 detail unavailable; using NASA imagery.';
    default: return '';
  }
}

function getContext(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is unavailable for map detail.');
  return context;
}

function tilePlan({ longitude, latitude, zoom }: MapView, width: number, overview = false) {
  const west = longitude - 180 / zoom, east = longitude + 180 / zoom;
  const north = latitude + 90 / zoom, south = latitude - 90 / zoom;
  const requested = Math.ceil(Math.log2(width * zoom / (10 * TILE_SIZE))) + MIN_LEVEL;
  let level = overview ? MIN_LEVEL : Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, requested));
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

async function loadTile(source: TileSource, cache: Cache | undefined, level: number, columns: number, x: number, y: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const column = ((x % columns) + columns) % columns;
  const url = `${source.service}/${level}/${y}/${column}.${source.extension}`;
  const dataset = source.service === SERVICE ? 'terrain' : 'night';
  const key = `${level}-${y}-${column}`;
  const cached = localEdition ? await readLocalTile(dataset, key, signal) : await cache?.match(url);
  let response = cached;
  if (!response) {
    if (source.cacheOnly) throw new Error('This NASA overview tile has not been saved.');
    response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`NASA tile returned HTTP ${response.status}.`);
  }
  const cacheCopy = cache && !cached ? response.clone() : undefined;
  const blob = await response.blob();
  let image = await createImageBitmap(blob);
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
  if (!cached && localEdition) await retainLocalTile(dataset, key, blob, signal);
  if (!signal.aborted && source.service === SERVICE) {
    const span = 360 / columns;
    image = await shadeOcean(image, {
      west: -180 + column * span, east: -180 + (column + 1) * span,
      north: 90 - y * span, south: 90 - (y + 1) * span,
    });
  }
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
  return shadeOcean(image, bermudaDetail);
}

export function initMapDetail(canvas: HTMLCanvasElement) {
  const status = element('map-detail-status');
  const mask = document.createElement('canvas');
  const lightsCanvas = document.createElement('canvas');
  const ctx = getContext(canvas);
  const maskContext = getContext(mask);
  const lightsContext = getContext(lightsCanvas);
  const surface: TileSource = { service: SERVICE, extension: 'jpeg', cacheName: 'geoclock-map-detail-v1', loadingKey: '', failedKey: '' };
  const night: TileSource = { service: NIGHT_SERVICE, extension: 'png', cacheName: 'geoclock-night-detail-v1', loadingKey: '', failedKey: '' };
  const surfaceOverview: TileSource = { ...surface, cacheOnly: true };
  const nightOverview: TileSource = { ...night, cacheOnly: true };

  let view: MapView | undefined;
  let date: Date | undefined;
  let target: SnapTarget | undefined;
  let frameWidth = 0;
  let brightness = 0.1;
  let lights = true;
  let estimatedLights = false;
  let allowRequests = true;
  let bermuda: ImageBitmap | undefined;
  let loadingBermuda = false;
  let bermudaFailed = false;
  let globalLights: ImageBitmap | undefined;
  let loadingGlobalLights = false;
  let globalLightsFailed = false;
  const estimated = initEstimatedNight(redraw);
  const sentinel = initSentinelMosaic(redraw);
  const cache = (source: TileSource) => source.cache ??= localEdition || typeof caches === 'undefined' ? Promise.resolve(undefined)
    : caches.open(source.cacheName).catch((cause: unknown) => {
      console.warn('NASA imagery cannot use the browser tile cache.', cause);
      return undefined;
    });

  function resetTiles(source: TileSource) {
    source.request?.abort();
    source.request = undefined;
    source.region?.tiles.forEach(({ image }) => image.close());
    source.region = undefined;
    source.loadingKey = source.failedKey = '';
  }

  function redraw() {
    if (view && date) draw(view, frameWidth, date, target, brightness, lights, estimatedLights, allowRequests);
  }

  function overviewFor(source: TileSource, fallback: TileSource, plan: ReturnType<typeof tilePlan>, viewport: MapView, width: number) {
    if (!localEdition || source.failedKey !== plan.key || plan.level === MIN_LEVEL) return;
    const overview = tilePlan(viewport, width, true);
    if (fallback.region?.key === overview.key) return { overview, tiles: fallback.region.tiles };
    if (allowRequests && overview.key !== fallback.loadingKey && overview.key !== fallback.failedKey) {
      void loadRegion(fallback, overview);
    }
  }

  async function loadRegion(source: TileSource, plan: ReturnType<typeof tilePlan>) {
    resetTiles(source);
    const { key, level, columns, count, across, firstX, firstY } = plan;
    source.loadingKey = key;
    const controller = new AbortController();
    source.request = controller;
    const tiles: Tile[] = [];
    const store = await cache(source);
    try {
      for (let offset = 0; offset < count; offset += FETCH_BATCH) {
        const batch = await Promise.allSettled(Array.from({ length: Math.min(FETCH_BATCH, count - offset) }, (_, i) => {
          const index = offset + i;
          return loadTile(source, store, level, columns, firstX + index % across, firstY + Math.floor(index / across), controller.signal)
            .then((tile) => { tiles.push(tile); });
        }));
        const failure = batch.find((entry) => entry.status === 'rejected');
        if (failure) throw failure.reason;
      }
      controller.signal.throwIfAborted();
      source.region = { tiles, key };
    } catch (cause) {
      tiles.forEach(({ image }) => image.close());
      if (controller.signal.aborted) return;
      console.warn(`NASA ${source === night ? 'night lights' : 'map detail'} could not be loaded.`, cause);
      source.failedKey = key;
    } finally {
      if (source.request === controller) {
        source.loadingKey = '';
        source.request = undefined;
        redraw();
      }
      if (store) {
        try {
          const keys = await store.keys();
          await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHE_TILES)).map((key) => store.delete(key)));
        } catch (cause) {
          console.warn('NASA imagery tile cache could not be trimmed.', cause);
        }
      }
    }
  }

  function draw(viewport: MapView, renderedWidth: number, renderedDate: Date, selected?: SnapTarget, nightBrightness = 0.1, showLights = true, showEstimates = false, requestDetail = true) {
    view = viewport;
    date = renderedDate;
    target = selected;
    frameWidth = renderedWidth;
    brightness = nightBrightness;
    lights = showLights;
    estimatedLights = showEstimates;
    allowRequests = requestDetail;
    if (viewport.zoom <= 1) {
      canvas.hidden = true;
      status.hidden = true;
      resetTiles(surface);
      resetTiles(night);
      resetTiles(surfaceOverview);
      resetTiles(nightOverview);
      estimated.stop();
      sentinel.stop();
      return;
    }

    const width = renderedWidth;
    const height = width / 2;
    const countryCode = selected?.kind === 'region' ? selected.detailCountryCode : selected?.country?.code;
    const bermudaLongitude = (bermudaDetail.west + bermudaDetail.east) / 2;
    const longitudeDistance = Math.abs(((bermudaLongitude - viewport.longitude + 540) % 360 + 360) % 360 - 180);
    const halfWidth = 180 / viewport.zoom, halfHeight = 90 / viewport.zoom;
    const useBermuda = countryCode === bermudaDetail.countryCode
      && longitudeDistance < halfWidth + (bermudaDetail.east - bermudaDetail.west) / 2
      && viewport.latitude + halfHeight > bermudaDetail.south
      && viewport.latitude - halfHeight < bermudaDetail.north;
    const contained = useBermuda && longitudeDistance + halfWidth <= (bermudaDetail.east - bermudaDetail.west) / 2
      && viewport.latitude - halfHeight >= bermudaDetail.south && viewport.latitude + halfHeight <= bermudaDetail.north;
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

    const sentinelState: SentinelState = useBermuda ? 'off' : sentinel.update(viewport, width, renderedDate, allowRequests);
    if (useBermuda) sentinel.stop();
    const plan = !contained || bermudaFailed || feather ? tilePlan(viewport, width) : undefined;
    const tiles = plan && surface.region?.key === plan.key ? surface.region.tiles : undefined;
    const overview = plan && !tiles ? overviewFor(surface, surfaceOverview, plan, viewport, width) : undefined;
    const local = useBermuda ? bermuda : undefined;
    if (!plan) resetTiles(surface);
    else if (allowRequests && !tiles && plan.key !== surface.loadingKey && plan.key !== surface.failedKey) void loadRegion(surface, plan);

    const message = local ? `Bermuda Sentinel-2 basemap: ${bermudaDetail.date}`
      : useBermuda && !bermudaFailed ? 'Loading Bermuda Sentinel-2 detail…'
      : overview ? 'NASA high-resolution detail unavailable; using the saved overview.'
      : plan?.key === surface.failedKey ? 'NASA detail unavailable; using the global texture.'
      : !tiles ? 'Loading NASA high-resolution detail…'
      : useBermuda ? 'Bermuda detail unavailable; using NASA Blue Marble.' : '';
    const combined = [message, sentinelStatus(sentinelState)].filter(Boolean).join(' · ');
    status.textContent = combined;
    status.hidden = !combined;
    canvas.hidden = !local && !tiles && !overview &&
      (!localEdition || sentinelState !== 'ready' && sentinelState !== 'partial' && sentinelState !== 'saved-pack');
    if (canvas.hidden) {
      resetTiles(night);
      estimated.stop();
      return;
    }
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    if (plan && tiles) {
      drawTiles(ctx, plan, tiles, viewport, width);
    } else if (overview) {
      drawTiles(ctx, overview.overview, overview.tiles, viewport, width);
    }
    if (sentinelState !== 'off') sentinel.paint(ctx, viewport, width);
    if (local) {
      const topLeft = mapPosition(viewport, bermudaDetail.west, bermudaDetail.north);
      const bottomRight = mapPosition(viewport, bermudaDetail.east, bermudaDetail.south);
      const x = topLeft.x * width, y = topLeft.y * height;
      const w = (bottomRight.x - topLeft.x) * width, h = (bottomRight.y - topLeft.y) * height;
      if (w > 0 && h > 0 && feather) {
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
      } else if (w > 0 && h > 0) {
        ctx.drawImage(local, x, y, w, h);
      }
    }
    applyNight(viewport, renderedDate, nightBrightness, showLights, showEstimates);
  }

  function drawTiles(destination: CanvasRenderingContext2D, plan: ReturnType<typeof tilePlan>, tiles: Tile[], viewport: MapView, width: number) {
    const pixelsPerDegree = width * viewport.zoom / 360;
    const xAt = (x: number) => Math.round((x * plan.span - 180 - plan.west) * pixelsPerDegree);
    const yAt = (y: number) => Math.round((plan.north - 90 + y * plan.span) * pixelsPerDegree);
    for (const { x, y, image } of tiles) {
      const left = xAt(x), top = yAt(y);
      destination.drawImage(image, left, top, xAt(x + 1) - left, yAt(y + 1) - top);
    }
  }

  function applyNight(viewport: MapView, renderedDate: Date, nightBrightness: number, showLights: boolean, showEstimates: boolean) {
    // The soft terminator does not need the same resolution as the imagery.
    const surfaceBrightness = Math.sqrt(nightBrightness);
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
    let hasNight = false;
    for (let y = 0; y < height; y++) {
      const latitude = (viewport.latitude + (0.5 - (y + 0.5) / height) * 180 / viewport.zoom) * RAD;
      const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude);
      for (let x = 0; x < width; x++) {
        const sine = sinLat * sinDec + cosLat * cosDec * longitudes[x];
        const light = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = light * light * (3 - 2 * light);
        if (daylight < 1) hasNight = true;
        const index = (y * width + x) * 4;
        data.data[index + 3] = Math.round((1 - daylight) * (1 - surfaceBrightness) * 255);
      }
    }
    maskContext.putImageData(data, 0, 0);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.drawImage(mask, 0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'source-over';

    if (!showLights || !hasNight) {
      resetTiles(night);
      estimated.stop();
      return;
    }
    if (!globalLights && !loadingGlobalLights && !globalLightsFailed) {
      loadingGlobalLights = true;
      void fetch(`${import.meta.env.BASE_URL}textures/night.jpg`)
        .then((response) => {
          if (!response.ok) throw new Error(`Global night lights returned HTTP ${response.status}.`);
          return response.blob();
        })
        .then((blob) => createImageBitmap(blob))
        .then((image) => { globalLights = image; })
        .catch((cause: unknown) => {
          console.warn('Global night lights could not be loaded.', cause);
          globalLightsFailed = true;
        })
        .finally(() => { loadingGlobalLights = false; redraw(); });
    }
    const plan = tilePlan(viewport, canvas.width);
    const tiles = night.region?.key === plan.key ? night.region.tiles : undefined;
    const overview = !tiles ? overviewFor(night, nightOverview, plan, viewport, canvas.width) : undefined;
    if (allowRequests && !tiles && plan.key !== night.loadingKey && plan.key !== night.failedKey) void loadRegion(night, plan);
    if (night.failedKey === plan.key) {
      status.textContent = `${status.hidden ? '' : `${status.textContent} · `}Detailed night lights unavailable; ${overview ? 'using the saved overview.' : globalLightsFailed ? 'global lights are also unavailable.' : 'using global lights.'}`;
      status.hidden = false;
    }
    if (!tiles && !overview && !globalLights && !showEstimates) {
      estimated.stop();
      return;
    }
    if (lightsCanvas.width !== canvas.width || lightsCanvas.height !== canvas.height) {
      lightsCanvas.width = canvas.width;
      lightsCanvas.height = canvas.height;
    }
    lightsContext.clearRect(0, 0, lightsCanvas.width, lightsCanvas.height);
    if (tiles) {
      drawTiles(lightsContext, plan, tiles, viewport, canvas.width);
    } else if (overview) {
      drawTiles(lightsContext, overview.overview, overview.tiles, viewport, canvas.width);
    } else if (globalLights) {
      const pixelsPerDegree = canvas.width * viewport.zoom / 360;
      const west = viewport.longitude - 180 / viewport.zoom;
      const north = viewport.latitude + 90 / viewport.zoom;
      const firstWorld = Math.floor((west + 180) / 360);
      for (let world = firstWorld; world <= Math.floor((viewport.longitude + 180 / viewport.zoom + 180) / 360); world++) {
        lightsContext.drawImage(globalLights, (world * 360 - 180 - west) * pixelsPerDegree,
          (north - 90) * pixelsPerDegree, 360 * pixelsPerDegree, 180 * pixelsPerDegree);
      }
    }
    if (showEstimates && allowRequests) {
      const state = estimated.draw(lightsContext, viewport, canvas.width);
      const message = state === 'ready' ? 'Estimated night lights: MindEarth 2025; NASA 2016 where available in gaps.'
        : state === 'loading' ? 'Loading estimated night lights; using available fallback.'
        : state === 'outside' ? 'Estimated night lights unavailable here; using available fallback.'
        : 'Estimated night lights unavailable; using available fallback.';
      status.textContent = `${status.hidden ? '' : `${status.textContent} · `}${message}`;
      status.hidden = false;
    } else {
      estimated.stop();
    }
    if (target?.kind === 'subdivision') {
      const pixels = lightsContext.getImageData(0, 0, lightsCanvas.width, lightsCanvas.height);
      for (let i = 0; i < pixels.data.length; i += 4) {
        pixels.data[i + 1] *= 0.88;
        pixels.data[i + 2] *= 0.55;
      }
      lightsContext.putImageData(pixels, 0, 0);
    }
    for (let i = 3; i < data.data.length; i += 4) {
      data.data[i] = Math.round(data.data[i] / (1 - surfaceBrightness) * 0.9);
    }
    maskContext.putImageData(data, 0, 0);
    lightsContext.globalCompositeOperation = 'destination-in';
    lightsContext.drawImage(mask, 0, 0, canvas.width, canvas.height);
    lightsContext.drawImage(canvas, 0, 0);
    lightsContext.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(lightsCanvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  window.addEventListener('online', () => {
    surface.failedKey = night.failedKey = '';
    surfaceOverview.failedKey = nightOverview.failedKey = '';
    bermudaFailed = false;
    globalLightsFailed = false;
    redraw();
  });
  return { draw };
}
