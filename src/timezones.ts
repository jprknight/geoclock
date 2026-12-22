import zones from './timezone-zones.json';
import dateLine from './international-date-line.json';
import { mapFractionAtLongitude } from './solar';

const WIDTH = 2880;
const HEIGHT = 1440;

export async function loadTimezones(canvas: HTMLCanvasElement) {
  const response = await fetch(`${import.meta.env.BASE_URL}textures/timezone-zones.png`).catch((cause: unknown) => {
    throw new Error('Time-zone boundaries could not be loaded. Reconnect and reload.', { cause });
  });
  if (!response.ok) throw new Error(`Time-zone boundaries could not be loaded (${response.status}). Reconnect and reload.`);
  const image = await createImageBitmap(await response.blob());
  if (image.width !== WIDTH || image.height !== HEIGHT) {
    image.close();
    throw new Error('The time-zone boundary data has an unexpected size.');
  }
  const raster = document.createElement('canvas');
  raster.width = WIDTH;
  raster.height = HEIGHT;
  const source = raster.getContext('2d', { willReadFrequently: true });
  const overlay = canvas.getContext('2d');
  if (!source || !overlay) throw new Error('A canvas is unavailable for time-zone boundaries.');
  source.drawImage(image, 0, 0);
  image.close();
  const data = source.getImageData(0, 0, WIDTH, HEIGHT).data;
  const lines = source.createImageData(WIDTH / 2, HEIGHT / 2);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = (y * WIDTH + x) * 4;
      const right = (y * WIDTH + (x + 1) % WIDTH) * 4;
      const below = (Math.min(y + 1, HEIGHT - 1) * WIDTH + x) * 4;
      if (data[i] !== data[right] || data[i + 1] !== data[right + 1]
        || data[i] !== data[below] || data[i + 1] !== data[below + 1]) {
        const output = (Math.floor(y / 2) * (WIDTH / 2) + Math.floor(x / 2)) * 4;
        lines.data[output] = 220;
        lines.data[output + 1] = 225;
        lines.data[output + 2] = 230;
        lines.data[output + 3] = 135;
      }
    }
  }
  raster.width = WIDTH / 2;
  raster.height = HEIGHT / 2;
  source.putImageData(lines, 0, 0);
  canvas.width = 1440;
  canvas.height = 720;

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
