import { BaseClient, BaseResponse, fromCustomClient, fromUrl, Pool, type GeoTIFF, type RemoteSourceOptions } from 'geotiff';
import proj4 from 'proj4';
import { MOSAIC_YEAR, NODE, type NodeGrid, type Plan, type SelectedTile, type TileGrid } from './sentinel-mosaic';
import { localEdition, readSentinelRange } from './local-storage';

const ROOT = 'https://data.source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics';
const BLOCK_SIZE = 262144;
const localOptions = { allowFullFile: false, blockSize: BLOCK_SIZE, cacheSize: 64 } as RemoteSourceOptions;
const converters = new Map<string, proj4.Converter>();

function converter(id: string) {
  const zone = Number(id.slice(0, 2));
  const south = id[2] < 'N';
  const key = `${zone}${south ? 'S' : 'N'}`;
  let result = converters.get(key);
  if (!result) {
    result = proj4('EPSG:4326', `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`);
    converters.set(key, result);
  }
  return result;
}

export function nodeGrid(plan: Plan, id: string): NodeGrid {
  const columns = Math.ceil(plan.width / NODE) + 1, rows = Math.ceil(plan.height / NODE) + 1;
  const east = new Float64Array(columns * rows), north = new Float64Array(columns * rows);
  const project = converter(id);
  for (let j = 0; j < rows; j++) {
    const latitude = plan.bounds.north - j * NODE / plan.ppd;
    for (let i = 0; i < columns; i++) {
      const [x, y] = project.forward([plan.bounds.west + i * NODE / plan.ppd, latitude]);
      east[j * columns + i] = x;
      north[j * columns + i] = y;
    }
  }
  return { columns, rows, east, north };
}

let pool: Pool | undefined;
function decoderPool() {
  if (pool === undefined) {
    try { pool = new Pool(Math.min(4, navigator.hardwareConcurrency || 2)); }
    catch (cause) { console.warn('Sentinel-2 decoding will use the main thread.', cause); return undefined; }
  }
  return pool;
}

export const bandUrl = (tile: SelectedTile, band: string) => `${ROOT}/${MOSAIC_YEAR}/Q${tile.quarter}/${tile.id}/${band}.tif`;

class LocalRangeResponse extends BaseResponse {
  constructor(private readonly response: Response) { super(); }
  get ok() { return this.response.ok; }
  get status() { return this.response.status; }
  getHeader(name: string) { return this.response.headers.get(name) ?? undefined; }
  getData() { return this.response.arrayBuffer(); }
}

export type RegionalBlock = { source: string; start: number; total: number; etag: string; first: boolean };

class LocalRangeClient extends BaseClient {
  private etag: string | undefined;
  total: number | undefined;
  readonly measured = new Map<string, RegionalBlock>();

  constructor(url: string, private readonly mode: 'normal' | 'measure' | 'saved' = 'normal') { super(url); }

  private async fetchBlock(options: RequestInit, first: number, last: number) {
    const headers = new Headers(options.headers);
    headers.set('Range', `bytes=${first}-${first % BLOCK_SIZE === 0 ? first + BLOCK_SIZE - 1 : last}`);
    const unpinned = !this.etag;
    if (this.etag) headers.set('If-Match', this.etag);
    if (this.mode === 'saved') headers.set('X-GeoClock-Cache-Only', '1');
    const response = await readSentinelRange(this.url, { ...options, headers }, this.mode === 'measure');
    if (response.ok) {
      const validator = response.headers.get('ETag');
      if (!validator || this.etag && this.etag !== validator) throw new Error('Sentinel-2 source changed while reading a tile.');
      this.etag = validator;
      const bounds = /^bytes \d+-\d+\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '');
      if (!bounds) throw new Error('Sentinel-2 did not return its object size.');
      const total = Number(bounds[1]);
      if (this.total !== undefined && this.total !== total) throw new Error('Sentinel-2 object size changed while reading a tile.');
      this.total = total;
      if (this.mode === 'measure') this.measured.set(`${first}/${unpinned}`, {
        source: this.url, start: first, total, etag: validator, first: unpinned,
      });
    }
    return response;
  }

  async request(options: RequestInit = {}) {
    const wanted = /^bytes=(\d+)-(\d+)$/.exec(new Headers(options.headers).get('Range') ?? '');
    if (!wanted) throw new Error('Expected a single Sentinel-2 byte range.');
    const start = Number(wanted[1]), end = Number(wanted[2]);
    const first = await this.fetchBlock(options, start, Math.min(end, start + BLOCK_SIZE - 1));
    if (!first.ok || end - start < BLOCK_SIZE) return new LocalRangeResponse(first);
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(first.headers.get('Content-Range') ?? '');
    if (!match) throw new Error('Sentinel-2 returned invalid range bounds.');
    const total = Number(match[3]), last = Math.min(end, total - 1);
    const parts = [await first.blob()];
    for (let offset = Number(match[2]) + 1; offset <= last; offset += 6 * BLOCK_SIZE) {
      const chunks = await Promise.all(Array.from({ length: Math.min(6, Math.ceil((last - offset + 1) / BLOCK_SIZE)) }, async (_, i) => {
        const block = offset + i * BLOCK_SIZE;
        const response = await this.fetchBlock(options, block, Math.min(last, block + BLOCK_SIZE - 1));
        if (!response.ok) throw new Error(`Sentinel-2 block returned HTTP ${response.status}.`);
        return response.blob();
      }));
      parts.push(...chunks);
    }
    const headers = new Headers(first.headers);
    headers.set('Content-Range', `bytes ${start}-${last}/${total}`);
    return new LocalRangeResponse(new Response(new Blob(parts), { status: 206, headers }));
  }
}

export async function measureRegionalBlocks(tile: string, quarter: number, level: number, signal: AbortSignal): Promise<RegionalBlock[]> {
  const result: RegionalBlock[] = [];
  for (const band of ['B04', 'B03', 'B02']) {
    const path = `Q${quarter}/${tile}/${band}.tif`;
    const client = new LocalRangeClient(path, 'measure');
    const raster = await fromCustomClient(client, localOptions, signal);
    const count = await raster.getImageCount();
    if (level >= count) throw new Error(`${band} does not have the selected overview.`);
    const base = await raster.getImage(0);
    base.getOrigin();
    base.getResolution();
    const image = await raster.getImage(level);
    const directory = image.getFileDirectory();
    const offsets = await directory.loadValue('TileOffsets');
    const lengths = await directory.loadValue('TileByteCounts');
    const pinned = [...client.measured.values()].find((block) => block.first);
    if (!offsets || !lengths || !pinned || offsets.length !== lengths.length || !offsets.length) {
      throw new Error(`${band} does not provide a supported tiled GeoTIFF overview.`);
    }
    for (let i = 0; i < offsets.length; i++) {
      const offset = Number(offsets[i]), count = Number(lengths[i]);
      if (!count) continue;
      if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(count) || offset < 0 || count < 0 || offset + count > pinned.total) {
        throw new Error(`${band} declares an invalid compressed tile.`);
      }
      for (let start = Math.floor(offset / BLOCK_SIZE) * BLOCK_SIZE; start < offset + count; start += BLOCK_SIZE) {
        client.measured.set(`${start}/false`, { ...pinned, start, first: false });
      }
    }
    result.push(...client.measured.values());
  }
  return result;
}

export async function openBand(tile: SelectedTile, band: string, signal: AbortSignal, saved: boolean) {
  // Larger blocks merge the many small tile reads into a few requests; the types omit the blocked-source options.
  if (localEdition) return fromCustomClient(new LocalRangeClient(`Q${tile.quarter}/${tile.id}/${band}.tif`, saved ? 'saved' : 'normal'), localOptions, signal);
  return fromUrl(bandUrl(tile, band), localOptions, signal);
}

export async function readBand(tiff: GeoTIFF, level: number, window: number[], signal: AbortSignal) {
  const image = await tiff.getImage(level);
  const [band] = await image.readRasters({ window, pool: decoderPool(), signal, interleave: false, samples: [0] }) as unknown as [Int16Array];
  if (!(band instanceof Int16Array)) throw new Error('Sentinel-2 imagery has an unexpected data type.');
  return band;
}

export async function openTile(tile: SelectedTile, level: number, signal: AbortSignal, saved = false) {
  const [B04, B03, B02] = await Promise.all(['B04', 'B03', 'B02'].map((band) => openBand(tile, band, signal, saved)));
  const count = await B04.getImageCount();
  const baseImage = await B04.getImage(0);
  const used = Math.min(level, count - 1);
  const image = await B04.getImage(used);
  const [originX, originY] = baseImage.getOrigin();
  const [resolutionX] = baseImage.getResolution();
  const scale = baseImage.getWidth() / image.getWidth();
  const grid: TileGrid = {
    originX, originY, resolution: Math.abs(resolutionX) * scale, width: image.getWidth(), height: image.getHeight(),
  };
  if (!Number.isFinite(originX + originY + grid.resolution) || grid.resolution <= 0) throw new Error('Sentinel-2 tile georeferencing is invalid.');
  return { tile, tiffs: { B04, B03, B02 }, grid, used };
}