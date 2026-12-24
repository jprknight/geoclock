import { element } from './dom';
import { solarPosition } from './solar';
import { mapPosition, type MapView } from './map-view';
import bermudaDetail from './bermuda-detail.json';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8';
const TILE_SIZE = 256;
const MAX_ZOOM = 8;
const MAX_TILES = 128;
const MAX_CACHE_TILES = 192;
const MAX_RENDER_WIDTH = 2048;
const CACHE = 'geoclock-map-detail-v1';
const MERCATOR_LIMIT = 85.0511287798066;
const RAD = Math.PI / 180;
type Tile = { x: number; y: number; image: ImageBitmap };
type Region = { tiles: Tile[]; key: string };

function getContext(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas is unavailable for map detail.');
  return context;
}

function mercatorY(latitude: number, worldSize: number) {
  const radians = Math.asinh(Math.tan(Math.max(-MERCATOR_LIMIT, Math.min(MERCATOR_LIMIT, latitude)) * RAD));
  return (0.5 - radians / (2 * Math.PI)) * worldSize;
}

async function loadTile(cache: Cache | undefined, level: number, x: number, y: number, signal: AbortSignal) {
  const count = 2 ** level;
  const url = `${SERVICE}/${level}/${y}/${((x % count) + count) % count}.jpeg`;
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
  if (cache && cacheCopy) {
    void cache.put(url, cacheCopy).then(async () => {
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHE_TILES)).map((key) => cache.delete(key)));
    }).catch((cause: unknown) => console.warn('NASA detail tile could not be cached.', cause));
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
  let countryCode: string | undefined;
  let frameWidth = 0;
  let region: Region | undefined;
  let loadingKey = '';
  let failedKey = '';
  let request: AbortController | undefined;
  let generation = 0;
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
    generation++;
    region?.tiles.forEach(({ image }) => image.close());
    region = undefined;
    loadingKey = failedKey = '';
  }

  function resize(width: number, height: number) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = mask.width = width;
      canvas.height = mask.height = height;
    }
  }

  function draw(viewport: MapView, renderedWidth: number, renderedDate: Date, selectedCountry?: string) {
    view = viewport;
    date = renderedDate;
    countryCode = selectedCountry;
    frameWidth = renderedWidth;
    const active = viewport.zoom >= 4;
    canvas.hidden = !active;
    if (!active) {
      status.hidden = true;
      resetTiles();
      return;
    }

    const width = Math.min(MAX_RENDER_WIDTH, Math.max(2, Math.floor(renderedWidth / 2) * 2));
    const height = width / 2;
    const useBermuda = selectedCountry === bermudaDetail.countryCode;
    if (useBermuda && !bermudaFailed) {
      resetTiles();
      status.hidden = false;
      if (!bermuda) {
        canvas.hidden = true;
        status.textContent = 'Loading Bermuda Sentinel-2 detail\u2026';
        if (!loadingBermuda) {
          loadingBermuda = true;
          void loadBermudaDetail().then((image) => { bermuda = image; }).catch((cause: unknown) => {
            console.warn('Bermuda Sentinel-2 detail could not be loaded.', cause);
            bermudaFailed = true;
          }).finally(() => {
            loadingBermuda = false;
            if (view && date && countryCode === bermudaDetail.countryCode) draw(view, frameWidth, date, countryCode);
          });
        }
        return;
      }
      resize(width, height);
      const topLeft = mapPosition(viewport, bermudaDetail.west, bermudaDetail.north);
      const bottomRight = mapPosition(viewport, bermudaDetail.east, bermudaDetail.south);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bermuda, topLeft.x * width, topLeft.y * height,
        (bottomRight.x - topLeft.x) * width, (bottomRight.y - topLeft.y) * height);
      applyDaylight(viewport, renderedDate, width, height);
      status.textContent = `Bermuda Sentinel-2 basemap: ${bermudaDetail.date}`;
      return;
    }

    const level = Math.min(MAX_ZOOM, Math.max(0, Math.ceil(Math.log2(width * viewport.zoom / TILE_SIZE))));
    const count = 2 ** level;
    const leftLongitude = viewport.longitude - 180 / viewport.zoom;
    const rightLongitude = viewport.longitude + 180 / viewport.zoom;
    const firstX = Math.floor((leftLongitude + 180) / 360 * count);
    const lastX = Math.ceil((rightLongitude + 180) / 360 * count) - 1;
    const topLatitude = viewport.latitude + 90 / viewport.zoom;
    const bottomLatitude = viewport.latitude - 90 / viewport.zoom;
    const worldSize = count * TILE_SIZE;
    const firstY = Math.max(0, Math.floor(mercatorY(topLatitude, worldSize) / TILE_SIZE));
    const lastY = Math.min(count - 1, Math.floor(mercatorY(bottomLatitude, worldSize) / TILE_SIZE));
    const key = `${level}:${firstX}:${lastX}:${firstY}:${lastY}`;
    if ((lastX - firstX + 1) * (lastY - firstY + 1) > MAX_TILES) {
      resetTiles();
      canvas.hidden = true;
      status.textContent = 'This area exceeds the NASA detail tile limit; using the global texture.';
      status.hidden = false;
      return;
    }

    if (!region || region.key !== key) {
      if (loadingKey !== key && failedKey !== key) {
        request?.abort();
        region?.tiles.forEach(({ image }) => image.close());
        region = undefined;
        loadingKey = key;
        failedKey = '';
        status.textContent = 'Loading NASA high-resolution detail…';
        status.hidden = false;
        const controller = new AbortController();
        request = controller;
        const thisGeneration = ++generation;
        const loaded: Tile[] = [];
        void cache().then((store) => Promise.all(Array.from(
          { length: (lastX - firstX + 1) * (lastY - firstY + 1) },
          (_, index) => {
            const x = firstX + index % (lastX - firstX + 1);
            const y = firstY + Math.floor(index / (lastX - firstX + 1));
            return loadTile(store, level, x, y, controller.signal).then((tile) => {
              loaded.push(tile);
              return tile;
            });
          },
        ))).then((tiles) => {
          if (controller.signal.aborted || generation !== thisGeneration) {
            tiles.forEach(({ image }) => image.close());
            return;
          }
          region = { key, tiles };
          loadingKey = '';
          request = undefined;
          status.hidden = true;
          if (view && date) draw(view, frameWidth, date, countryCode);
        }).catch((cause: unknown) => {
          loaded.forEach(({ image }) => image.close());
          if (controller.signal.aborted || generation !== thisGeneration) return;
          console.warn('NASA high-resolution map detail could not be loaded.', cause);
          loadingKey = '';
          failedKey = key;
          request = undefined;
          status.textContent = useBermuda
            ? 'Bermuda and NASA detail unavailable; using the global texture.'
            : 'NASA detail unavailable; using the global texture.';
          status.hidden = false;
        });
      }
      canvas.hidden = true;
      return;
    }

    resize(width, height);
    const tileMap = new Map(region.tiles.map((tile) => [`${tile.x}:${tile.y}`, tile.image]));
    const left = viewport.longitude - 180 / viewport.zoom;
    const tileScreenWidth = TILE_SIZE * width * viewport.zoom / worldSize;
    ctx.clearRect(0, 0, width, height);
    for (let y = 0; y < height; y++) {
      const latitude = viewport.latitude + (0.5 - (y + 0.5) / height) * 180 / viewport.zoom;
      if (Math.abs(latitude) >= MERCATOR_LIMIT) continue;
      const pixelY = mercatorY(latitude, worldSize);
      const tileY = Math.floor(pixelY / TILE_SIZE);
      const sourceY = pixelY - tileY * TILE_SIZE;
      for (let tileX = firstX; tileX <= lastX; tileX++) {
        const image = tileMap.get(`${tileX}:${tileY}`);
        if (!image) continue;
        const tileLongitude = tileX / count * 360 - 180;
        const x = (tileLongitude - left) * width * viewport.zoom / 360;
        ctx.drawImage(image, 0, sourceY, TILE_SIZE, 1, x, y, tileScreenWidth, 1);
      }
    }

    applyDaylight(viewport, renderedDate, width, height);
    status.hidden = !useBermuda;
    if (useBermuda) status.textContent = 'Bermuda detail unavailable; using NASA Blue Marble.';
  }

  function applyDaylight(viewport: MapView, renderedDate: Date, width: number, height: number) {
    const sun = solarPosition(renderedDate);
    const declination = sun.latitude * RAD;
    const center = viewport.longitude * RAD;
    const longitudes = Float64Array.from({ length: width }, (_, x) =>
      Math.cos((center + (x + 0.5 - width / 2) / width * (2 * Math.PI / viewport.zoom) - sun.longitude * RAD)));
    const data = maskContext.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      const latitude = (viewport.latitude + (0.5 - (y + 0.5) / height) * 180 / viewport.zoom) * RAD;
      const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude);
      for (let x = 0; x < width; x++) {
        const sine = sinLat * Math.sin(declination) + cosLat * Math.cos(declination) * longitudes[x];
        const light = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = light * light * (3 - 2 * light);
        const index = (y * width + x) * 4;
        data.data[index] = data.data[index + 1] = data.data[index + 2] = 255;
        data.data[index + 3] = Math.round(daylight * 255);
      }
    }
    maskContext.putImageData(data, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  window.addEventListener('online', () => {
    failedKey = '';
    bermudaFailed = false;
    if (view && date && frameWidth) draw(view, frameWidth, date, countryCode);
  });
  return { draw };
}
