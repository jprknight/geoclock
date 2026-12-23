import zones from './timezone-zones.json';
import regions from './timezone-regions.json';
import dateLine from './international-date-line.json';
import { mapFractionAtLongitude } from './solar';

const WIDTH = 2880;
const HEIGHT = 1440;
const REGION_WIDTH = WIDTH / 2;
const REGION_HEIGHT = HEIGHT / 2;

export async function loadTimezones(canvas: HTMLCanvasElement) {
  const loadImage = async (path: string, width: number, height: number) => {
    const response = await fetch(`${import.meta.env.BASE_URL}textures/${path}`).catch((cause: unknown) => {
      throw new Error('Time-zone boundaries could not be loaded. Reconnect and reload.', { cause });
    });
    if (!response.ok) throw new Error(`Time-zone boundaries could not be loaded (${response.status}). Reconnect and reload.`);
    const image = await createImageBitmap(await response.blob());
    if (image.width !== width || image.height !== height) {
      image.close();
      throw new Error('The time-zone boundary data has an unexpected size.');
    }
    return image;
  };
  const [detailImage, regionImage] = await Promise.all([
    loadImage('timezone-zones.png', WIDTH, HEIGHT),
    loadImage('timezone-regions.png', REGION_WIDTH, REGION_HEIGHT),
  ]);
  const detail = document.createElement('canvas');
  detail.width = WIDTH;
  detail.height = HEIGHT;
  const detailContext = detail.getContext('2d', { willReadFrequently: true });
  const raster = document.createElement('canvas');
  raster.width = REGION_WIDTH;
  raster.height = REGION_HEIGHT;
  const rasterContext = raster.getContext('2d', { willReadFrequently: true });
  const overlay = canvas.getContext('2d');
  if (!detailContext || !rasterContext || !overlay) throw new Error('A canvas is unavailable for time-zone boundaries.');
  detailContext.drawImage(detailImage, 0, 0);
  rasterContext.drawImage(regionImage, 0, 0);
  detailImage.close();
  regionImage.close();
  const data = detailContext.getImageData(0, 0, WIDTH, HEIGHT).data;
  const regionData = rasterContext.getImageData(0, 0, REGION_WIDTH, REGION_HEIGHT).data;
  const firstZones: number[] = [];
  const secondZones: number[] = [];
  const outputPixels: number[] = [];
  const addEdge = (first: number, second: number, output: number) => {
    const firstId = regionData[first] * 256 + regionData[first + 1];
    const secondId = regionData[second] * 256 + regionData[second + 1];
    if (!firstId || !secondId || firstId === secondId) return;
    if (regions[firstId] === null || regions[firstId] === undefined
      || regions[secondId] === null || regions[secondId] === undefined) return;
    firstZones.push(firstId);
    secondZones.push(secondId);
    outputPixels.push(output);
  };
  for (let y = 0; y < REGION_HEIGHT; y++) {
    for (let x = 0; x < REGION_WIDTH; x++) {
      const i = (y * REGION_WIDTH + x) * 4;
      const right = (y * REGION_WIDTH + (x + 1) % REGION_WIDTH) * 4;
      const below = (Math.min(y + 1, REGION_HEIGHT - 1) * REGION_WIDTH + x) * 4;
      const output = i;
      addEdge(i, right, output);
      addEdge(i, below, output);
    }
  }
  canvas.width = 1440;
  canvas.height = 720;
  const lines = rasterContext.createImageData(REGION_WIDTH, REGION_HEIGHT);
  for (let i = 0; i < firstZones.length; i++) {
    if (regions[firstZones[i]] === regions[secondZones[i]]) continue;
    const output = outputPixels[i];
    lines.data[output] = 220;
    lines.data[output + 1] = 225;
    lines.data[output + 2] = 230;
    lines.data[output + 3] = 135;
  }
  rasterContext.putImageData(lines, 0, 0);

  return {
    lookup(latitude: number, longitude: number): string | undefined {
      const x = Math.max(0, Math.min(WIDTH - 1, Math.floor((longitude + 180) * WIDTH / 360)));
      const y = Math.max(0, Math.min(HEIGHT - 1, Math.floor((90 - latitude) * HEIGHT / 180)));
      const index = (y * WIDTH + x) * 4;
      return zones[data[index] * 256 + data[index + 1]] || undefined;
    },
    draw(centerLongitude: number) {
      const width = canvas.width;
      const height = canvas.height;
      overlay.clearRect(0, 0, width, height);
      overlay.imageSmoothingEnabled = false;
      const shift = mapFractionAtLongitude(-180, centerLongitude) * width;
      overlay.drawImage(raster, shift, 0, width, height);
      overlay.drawImage(raster, shift - width, 0, width, height);
      overlay.strokeStyle = '#ffac50';
      overlay.lineWidth = 2;
      overlay.setLineDash([]);
      for (const segment of dateLine) {
        overlay.beginPath();
        let previousX: number | undefined;
        for (const [longitude, latitude] of segment) {
          const x = mapFractionAtLongitude(longitude, centerLongitude) * width;
          const y = (90 - latitude) / 180 * height;
          if (previousX === undefined || Math.abs(x - previousX) > width / 2) overlay.moveTo(x, y);
          else overlay.lineTo(x, y);
          previousX = x;
        }
        overlay.stroke();
      }
    },
  };
}
