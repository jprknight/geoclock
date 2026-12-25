import { fromUrl, Pool, type GeoTIFF, type RemoteSourceOptions } from 'geotiff';
import proj4 from 'proj4';
import { MOSAIC_YEAR, NODE, type NodeGrid, type Plan, type SelectedTile, type TileGrid } from './sentinel-mosaic';

const ROOT = 'https://data.source.coop/tge-labs/sentinel-2-quarterly-cloudless-mosaics';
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

export async function openBand(tile: SelectedTile, band: string, signal: AbortSignal) {
  // Larger blocks merge the many small tile reads into a few requests; the types omit the blocked-source options.
  const options = { allowFullFile: false, blockSize: 262144, cacheSize: 64 } as RemoteSourceOptions;
  return fromUrl(bandUrl(tile, band), options, signal);
}

export async function readBand(tiff: GeoTIFF, level: number, window: number[], signal: AbortSignal) {
  const image = await tiff.getImage(level);
  const [band] = await image.readRasters({ window, pool: decoderPool(), signal, interleave: false, samples: [0] }) as unknown as [Int16Array];
  if (!(band instanceof Int16Array)) throw new Error('Sentinel-2 imagery has an unexpected data type.');
  return band;
}

export async function openTile(tile: SelectedTile, level: number, signal: AbortSignal) {
  const [B04, B03, B02] = await Promise.all(['B04', 'B03', 'B02'].map((band) => openBand(tile, band, signal)));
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