import type { MapView } from './map-view';
import { shadeOcean } from './ocean-relief';
import { localEdition, localRegionalCells } from './local-storage';

export const MOSAIC_YEAR = 2025;
const indexUrl = () => `${import.meta.env.BASE_URL}geography/sentinel-2025-tiles.bin`;
const RECORD = 18;
// Resolution of the COG pyramid levels in meters per pixel (full resolution first).
export const LEVELS = [10, 20, 40, 80, 160, 320];
const MAX_METERS_PER_PIXEL = 480;
const MAX_TILES = 40;
const MAX_SOURCE_PIXELS = 14e6;
const MAX_REGION = { width: 4800, height: 2700 };
export const NODE = 48;
const MARGIN = 0.12;
const NODATA = -32768;
const METERS_PER_DEGREE = 111_320;
const RAD = Math.PI / 180;

export interface Bounds { west: number; south: number; east: number; north: number }
export interface TileRecord { id: string; bounds: Bounds; mask: number }
export interface SelectedTile { id: string; quarter: number; longitude: number; latitude: number }
export interface Plan {
  key: string;
  bounds: Bounds;
  ppd: number;
  width: number;
  height: number;
  level: number;
  quarter: number;
  tiles: SelectedTile[];
  packQuarter?: number;
}
export type SentinelState = 'off' | 'loading' | 'ready' | 'partial' | 'saved-pack' | 'none' | 'unavailable' | 'offline';

export function parseIndex(buffer: ArrayBuffer): TileRecord[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (buffer.byteLength % RECORD !== 0) throw new Error('The Sentinel-2 coverage index is invalid.');
  const records: TileRecord[] = [];
  for (let offset = 0; offset < buffer.byteLength; offset += RECORD) {
    records.push({
      id: String.fromCharCode(...bytes.subarray(offset, offset + 9)),
      bounds: {
        west: view.getInt16(offset + 9, true) / 100, south: view.getInt16(offset + 11, true) / 100,
        east: view.getInt16(offset + 13, true) / 100, north: view.getInt16(offset + 15, true) / 100,
      },
      mask: bytes[offset + 17],
    });
  }
  return records;
}

export function mosaicQuarter(date: Date) {
  return Math.floor(date.getUTCMonth() / 3) + 1;
}

// Prefer the quarter matching the displayed season, then the nearest available quarter of the same year.
export function availableQuarter(mask: number, preferred: number) {
  for (const offset of [0, -1, 1, -2, 2]) {
    const quarter = ((preferred - 1 + offset + 8) % 4) + 1;
    if (mask & (1 << (quarter - 1))) return quarter;
  }
  return undefined;
}

export function viewBounds(view: MapView): Bounds {
  return {
    west: view.longitude - 180 / view.zoom, east: view.longitude + 180 / view.zoom,
    south: Math.max(-90, view.latitude - 90 / view.zoom), north: Math.min(90, view.latitude + 90 / view.zoom),
  };
}

const intersects = (a: Bounds, b: Bounds) => a.west < b.east && a.east > b.west && a.south < b.north && a.north > b.south;
const contains = (outer: Bounds, inner: Bounds) =>
  outer.west <= inner.west + 1e-9 && outer.east >= inner.east - 1e-9
  && outer.south <= inner.south + 1e-9 && outer.north >= inner.north - 1e-9;

export function metersPerPixel(view: MapView, width: number) {
  return METERS_PER_DEGREE * Math.cos(view.latitude * RAD) * 360 / (width * view.zoom);
}

export function planRegion(view: MapView, width: number, date: Date, records: TileRecord[]): Plan | undefined {
  const visible = viewBounds(view);
  if (visible.west < -180 || visible.east > 180 || visible.north > 80 || visible.south < -80) return undefined;
  const screenMeters = metersPerPixel(view, width);
  if (screenMeters > MAX_METERS_PER_PIXEL) return undefined;
  const lonMargin = (visible.east - visible.west) * MARGIN, latMargin = (visible.north - visible.south) * MARGIN;
  const bounds: Bounds = {
    west: Math.max(-180, visible.west - lonMargin), east: Math.min(180, visible.east + lonMargin),
    south: Math.max(-80, visible.south - latMargin), north: Math.min(80, visible.north + latMargin),
  };
  const lonSpan = bounds.east - bounds.west, latSpan = bounds.north - bounds.south;
  const ppd = Math.min(width * view.zoom / 360, MAX_REGION.width / lonSpan, MAX_REGION.height / latSpan);
  const centerLatitude = (bounds.north + bounds.south) / 2;
  const outputMeters = METERS_PER_DEGREE * Math.cos(centerLatitude * RAD) / ppd;
  const area = lonSpan * latSpan * METERS_PER_DEGREE ** 2 * Math.cos(centerLatitude * RAD);
  let level = 0;
  while (level < LEVELS.length - 1 && LEVELS[level + 1] <= 1.5 * outputMeters) level++;
  while (level < LEVELS.length && area / LEVELS[level] ** 2 > MAX_SOURCE_PIXELS) level++;
  if (level >= LEVELS.length) return undefined;
  const quarter = mosaicQuarter(date);
  const tiles: SelectedTile[] = [];
  for (const record of records) {
    if (!intersects(record.bounds, bounds)) continue;
    const chosen = availableQuarter(record.mask, quarter);
    if (chosen !== undefined) tiles.push({ id: record.id, quarter: chosen, longitude: (record.bounds.west + record.bounds.east) / 2, latitude: (record.bounds.south + record.bounds.north) / 2 });
  }
  if (tiles.length > MAX_TILES) return undefined;
  const key = [quarter, level, bounds.west.toFixed(4), bounds.south.toFixed(4), bounds.east.toFixed(4), bounds.north.toFixed(4)].join(':');
  return { key, bounds, ppd, width: Math.ceil(lonSpan * ppd), height: Math.ceil(latSpan * ppd), level, quarter, tiles };
}

export function covers(loaded: { bounds: Bounds; ppd: number; quarter: number }, view: MapView, width: number, quarter: number) {
  return loaded.quarter === quarter && contains(loaded.bounds, viewBounds(view)) && loaded.ppd >= 0.7 * width * view.zoom / 360;
}

export function reflectanceTable() {
  const table = new Uint8ClampedArray(12_001);
  for (let value = 0; value < table.length; value++) table[value] = 255 * Math.min(1, value / 3200) ** 0.55;
  return table;
}

export interface NodeGrid { columns: number; rows: number; east: Float64Array; north: Float64Array }
export interface TileGrid { originX: number; originY: number; resolution: number; width: number; height: number }
export interface RasterWindow { x: number; y: number; width: number; height: number; red: Int16Array; green: Int16Array; blue: Int16Array }

// Converts a row range of an equirectangular region by interpolating UTM coordinates between sparse nodes.
export function paintRows(pixels: Uint8ClampedArray, width: number, nodes: NodeGrid, grid: TileGrid, window: RasterWindow,
  table: Uint8ClampedArray, firstRow: number, lastRow: number) {
  let painted = 0;
  const { columns, rows, east, north } = nodes;
  const lastColumn = window.width - 1, lastSourceRow = window.height - 1;
  const top = (value: number) => Math.min(table.length - 1, Math.max(0, value | 0));
  for (let y = firstRow; y < lastRow; y++) {
    const v = (y + 0.5) / NODE;
    const j = Math.min(rows - 2, Math.floor(v)), fy = v - j;
    const upper = j * columns, lower = upper + columns;
    for (let x = 0; x < width; x++) {
      const output = (y * width + x) * 4;
      if (pixels[output + 3]) continue;
      const u = (x + 0.5) / NODE;
      const i = Math.min(columns - 2, Math.floor(u)), fx = u - i;
      const e = (east[upper + i] * (1 - fx) + east[upper + i + 1] * fx) * (1 - fy) + (east[lower + i] * (1 - fx) + east[lower + i + 1] * fx) * fy;
      const n = (north[upper + i] * (1 - fx) + north[upper + i + 1] * fx) * (1 - fy) + (north[lower + i] * (1 - fx) + north[lower + i + 1] * fx) * fy;
      let column = (e - grid.originX) / grid.resolution - 0.5 - window.x;
      let row = (grid.originY - n) / grid.resolution - 0.5 - window.y;
      // Accept pixel centers within half a source pixel of the edge so abutting tiles leave no sliver.
      if (column < -0.5 || row < -0.5 || column > lastColumn + 0.5 || row > lastSourceRow + 0.5) continue;
      column = Math.max(0, Math.min(lastColumn, column));
      row = Math.max(0, Math.min(lastSourceRow, row));
      const c0 = Math.max(0, Math.min(Math.floor(column), lastColumn - 1));
      const r0 = Math.max(0, Math.min(Math.floor(row), lastSourceRow - 1));
      const c1 = Math.min(lastColumn, c0 + 1), r1 = Math.min(lastSourceRow, r0 + 1);
      const a = r0 * window.width + c0, b = r0 * window.width + c1, c = r1 * window.width + c0, d = r1 * window.width + c1;
      const valid = window.red[a] !== NODATA && window.red[b] !== NODATA && window.red[c] !== NODATA && window.red[d] !== NODATA
        && window.green[a] !== NODATA && window.green[d] !== NODATA && window.blue[a] !== NODATA && window.blue[d] !== NODATA;
      if (valid) {
        const wx = column - c0, wy = row - r0;
        const mix = (band: Int16Array) => (band[a] * (1 - wx) + band[b] * wx) * (1 - wy) + (band[c] * (1 - wx) + band[d] * wx) * wy;
        pixels[output] = table[top(mix(window.red))];
        pixels[output + 1] = table[top(mix(window.green))];
        pixels[output + 2] = table[top(mix(window.blue))];
      } else {
        const nearest = Math.round(row) * window.width + Math.round(column);
        if (window.red[nearest] === NODATA || window.green[nearest] === NODATA || window.blue[nearest] === NODATA) continue;
        pixels[output] = table[top(window.red[nearest])];
        pixels[output + 1] = table[top(window.green[nearest])];
        pixels[output + 2] = table[top(window.blue[nearest])];
      }
      pixels[output + 3] = 255;
      painted++;
    }
  }
  return painted;
}

// Finds the source window needed by the region nodes this tile still has to supply.
export function tileWindow(nodes: NodeGrid, grid: TileGrid, claimed: Uint8Array, scale: number) {
  // A pixel can lie up to two node cells from the nearest node this tile supplies, including diagonally.
  const margin = Math.ceil(2.2 * NODE * scale) + 2;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const wanted: number[] = [];
  for (let index = 0; index < claimed.length; index++) {
    if (claimed[index]) continue;
    const column = (nodes.east[index] - grid.originX) / grid.resolution;
    const row = (grid.originY - nodes.north[index]) / grid.resolution;
    if (column < 0 || row < 0 || column >= grid.width || row >= grid.height) continue;
    wanted.push(index);
    if (column < minX) minX = column;
    if (column > maxX) maxX = column;
    if (row < minY) minY = row;
    if (row > maxY) maxY = row;
  }
  if (!wanted.length) return undefined;
  for (const index of wanted) claimed[index] = 1;
  return {
    x0: Math.max(0, Math.floor(minX - margin)), y0: Math.max(0, Math.floor(minY - margin)),
    x1: Math.min(grid.width, Math.ceil(maxX + margin)), y1: Math.min(grid.height, Math.ceil(maxY + margin)),
  };
}

const COLUMNS = ['ABCDEFGH', 'JKLMNPQR', 'STUVWXYZ'];
const ROWS = 'ABCDEFGHJKLMNPQRSTUV';
const TILE_SIZE = 100_000;

// Approximate UTM rectangle of a mosaic tile, derived from its name and rough latitude.
export function approximateRect({ id, latitude }: SelectedTile) {
  const zone = Number(id.slice(0, 2));
  const column = COLUMNS[(zone - 1) % 3].indexOf(id[3]);
  const row = ROWS.indexOf(id[4]);
  if (column < 0 || row < 0) return undefined;
  const base = ((row - (zone % 2 === 0 ? 5 : 0) + 20) % 20) * TILE_SIZE;
  const rough = latitude * 110_574 + (latitude < 0 ? 10_000_000 : 0);
  const south = base + 2_000_000 * Math.round((rough - base - TILE_SIZE / 2) / 2_000_000);
  return { west: (column + 1) * TILE_SIZE, east: (column + 2) * TILE_SIZE, south, north: south + TILE_SIZE };
}

// Drops overlapping tiles that cannot supply any region node, so their files are never opened.
export function neededTiles(plan: Plan, sorted: SelectedTile[], gridFor: (id: string) => NodeGrid) {
  const covered = new Uint8Array(Math.ceil(plan.width / NODE + 1) * Math.ceil(plan.height / NODE + 1));
  const needed: SelectedTile[] = [];
  for (const tile of sorted) {
    const rect = approximateRect(tile);
    if (!rect) { needed.push(tile); continue; }
    const { east, north } = gridFor(tile.id);
    let wanted = false;
    for (let index = 0; index < covered.length; index++) {
      const inside = (slack: number) => east[index] >= rect.west - slack && east[index] <= rect.east + slack
        && north[index] >= rect.south - slack && north[index] <= rect.north + slack;
      if (!covered[index] && inside(300)) wanted = true;
      if (inside(-300)) covered[index] = 1;
    }
    if (wanted) needed.push(tile);
  }
  return needed;
}
interface Loaded { key: string; bounds: Bounds; ppd: number; quarter: number; packQuarter?: number; bitmap?: ImageBitmap; state: SentinelState }

async function limited<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }));
  return results;
}

export function initSentinelMosaic(redraw: () => void) {
  let records: TileRecord[] | undefined;
  let indexRequest: Promise<void> | undefined;
  let indexFailed = false;
  let current: Loaded | undefined;
  let loadingKey = '';
  let failedKey = '';
  let failedPackKey = '';
  let request: AbortController | undefined;
  const table = reflectanceTable();

  function stop() {
    request?.abort();
    request = undefined;
    loadingKey = failedKey = failedPackKey = '';
  }

  function dispose() {
    stop();
    current?.bitmap?.close();
    current = undefined;
  }

  function loadIndex() {
    indexRequest ??= fetch(indexUrl()).then(async (response) => {
      if (!response.ok) throw new Error(`Sentinel-2 coverage index returned HTTP ${response.status}.`);
      records = parseIndex(await response.arrayBuffer());
    }).catch((cause: unknown) => {
      console.warn('Sentinel-2 coverage could not be loaded.', cause);
      indexFailed = true;
    }).finally(redraw);
  }

  async function load(plan: Plan) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    loadingKey = plan.key;
    const fromPack = plan.packQuarter !== undefined;
    const cacheOnly = fromPack || !navigator.onLine;
    if (!fromPack) failedKey = '';
    const { signal } = controller;
    try {
      let bitmap: ImageBitmap | undefined;
      let painted = 0, failures = 0;
      if (plan.tiles.length) {
        const canvas = document.createElement('canvas');
        canvas.width = plan.width;
        canvas.height = plan.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('A 2D canvas is unavailable for Sentinel-2 imagery.');
        const image = context.createImageData(plan.width, plan.height);
        const io = await import('./sentinel-io');
        const grids = new Map<string, NodeGrid>();
        const gridFor = (id: string) => {
          let grid = grids.get(id);
          if (!grid) grids.set(id, grid = io.nodeGrid(plan, id));
          return grid;
        };
        const needed = neededTiles(plan, [...plan.tiles].sort((a, b) => centralOffset(a) - centralOffset(b)), gridFor);
        const opened = (await limited(needed, 6, async (tile) => {
          try { return await io.openTile(tile, plan.level, signal, cacheOnly); }
          catch (cause) {
            signal.throwIfAborted();
            console.warn(`Sentinel-2 tile ${tile.id} could not be opened.`, cause);
            failures++;
            return undefined;
          }
        })).filter((entry) => entry !== undefined);
        const claimed = new Uint8Array(Math.ceil(plan.width / NODE + 1) * Math.ceil(plan.height / NODE + 1));
        const outputMeters = METERS_PER_DEGREE * Math.cos(((plan.bounds.north + plan.bounds.south) / 2) * RAD) / plan.ppd;
        const jobs = opened.flatMap((entry) => {
          const nodes = gridFor(entry.tile.id);
          const window = tileWindow(nodes, entry.grid, claimed, outputMeters / entry.grid.resolution);
          return window ? [{ ...entry, nodes, window }] : [];
        });
        await limited(jobs, 6, async (job) => {
          const box = [job.window.x0, job.window.y0, job.window.x1, job.window.y1];
          try {
            const [red, green, blue] = await Promise.all([job.tiffs.B04, job.tiffs.B03, job.tiffs.B02].map((tiff) =>
              io.readBand(tiff, job.used, box, signal)));
            const window: RasterWindow = {
              x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1], red, green, blue,
            };
            for (let row = 0; row < plan.height; row += 96) {
              signal.throwIfAborted();
              painted += paintRows(image.data, plan.width, job.nodes, job.grid, window, table, row, Math.min(plan.height, row + 96));
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          } catch (cause) {
            signal.throwIfAborted();
            console.warn(`Sentinel-2 tile ${job.tile.id} could not be read.`, cause);
            failures++;
          }
        });
        signal.throwIfAborted();
        if (painted === 0 && failures) throw new Error('No Sentinel-2 tile could be loaded.');
        if (painted) {
          context.putImageData(image, 0, 0);
          bitmap = await shadeOcean(await createImageBitmap(canvas), plan.bounds);
        }
      }
      signal.throwIfAborted();
      current?.bitmap?.close();
      current = {
        key: plan.key, bounds: plan.bounds, ppd: plan.ppd, quarter: plan.quarter, packQuarter: plan.packQuarter, bitmap,
        state: !painted ? 'none' : fromPack ? 'saved-pack' : failures ? 'partial' : 'ready',
      };
    } catch (cause) {
      if (signal.aborted) return;
      console.warn('Sentinel-2 detail could not be loaded.', cause);
      if (fromPack) failedPackKey = plan.key;
      else failedKey = plan.key;
    } finally {
      if (request === controller) {
        loadingKey = '';
        request = undefined;
        redraw();
      }
    }
  }

  function update(view: MapView, width: number, date: Date, allowRequests: boolean): SentinelState {
    if (view.zoom <= 1 || metersPerPixel(view, width) > MAX_METERS_PER_PIXEL) {
      if (current || request) dispose();
      return 'off';
    }
    if (!records) {
      if (indexFailed) return 'unavailable';
      if (allowRequests && (localEdition || navigator.onLine)) loadIndex();
      return localEdition || navigator.onLine ? 'loading' : 'offline';
    }
    const quarter = mosaicQuarter(date);
    if (current && covers({ ...current, quarter: current.packQuarter ?? current.quarter }, view, width, quarter)) return current.state;
    const plan = planRegion(view, width, date, records);
    if (!plan) {
      stop();
      return 'off';
    }
    let wanted = plan;
    if (localEdition && (!navigator.onLine || plan.key === failedKey)) {
      const packs = localRegionalCells().filter((cell) => plan.tiles.some((tile) => tile.id === cell.id))
        .sort((a, b) => Number(b.quarter === quarter) - Number(a.quarter === quarter) ||
          Math.abs(a.level - plan.level) - Math.abs(b.level - plan.level));
      const best = packs[0];
      if (best) {
        const tiles = plan.tiles.filter((tile) =>
          packs.some((cell) => cell.id === tile.id && cell.level === best.level && cell.quarter === best.quarter))
          .map((tile) => ({ ...tile, quarter: best.quarter }));
        wanted = { ...plan, tiles, level: best.level, quarter: best.quarter, packQuarter: quarter,
          key: `${plan.key}:cached:${best.level}:${best.quarter}:${tiles.map((tile) => tile.id).join(',')}` };
      }
    }
    if (wanted.key === current?.key) return current.state;
    if (wanted.key === failedKey || wanted.key === failedPackKey) return navigator.onLine ? 'unavailable' : 'offline';
    if (wanted.key === loadingKey) return 'loading';
    if (!allowRequests) return current?.state ?? 'loading';
    if (!localEdition && !navigator.onLine) return 'offline';
    void load(wanted);
    return 'loading';
  }

  function paint(context: CanvasRenderingContext2D, view: MapView, width: number) {
    const bitmap = current?.bitmap;
    if (!current || !bitmap || !intersects(current.bounds, viewBounds(view))) return;
    const pixelsPerDegree = width * view.zoom / 360;
    const west = view.longitude - 180 / view.zoom, north = view.latitude + 90 / view.zoom;
    context.drawImage(bitmap, (current.bounds.west - west) * pixelsPerDegree, (north - current.bounds.north) * pixelsPerDegree,
      (current.bounds.east - current.bounds.west) * pixelsPerDegree, (current.bounds.north - current.bounds.south) * pixelsPerDegree);
  }

  window.addEventListener('online', () => {
    dispose();
    if (indexFailed) { indexFailed = false; indexRequest = undefined; }
    redraw();
  });
  if (localEdition) window.addEventListener('geoclock-regional-coverage', () => {
    failedPackKey = '';
    if (current?.packQuarter !== undefined || loadingKey.includes(':cached:')) {
      const unavailable = failedKey;
      dispose();
      failedKey = unavailable;
    }
    redraw();
  });
  return { update, paint, stop: dispose, quarter: () => current?.quarter };
}

// Prefer the tile whose zone's central meridian is nearest, which is the least distorted where tiles overlap.
function centralOffset({ id, longitude }: SelectedTile) {
  return Math.abs(longitude - (Number(id.slice(0, 2)) * 6 - 183));
}
