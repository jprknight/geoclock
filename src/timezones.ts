import zones from './timezone-zones.json';
import dateLine from './international-date-line.json';
import { mapFractionAtLongitude } from './solar';

const WIDTH = 2880;
const HEIGHT = 1440;
export async function loadTimezones(canvas: HTMLCanvasElement) {
  const loadImage = async (path: string, width: number, height: number) => {
    const response = await fetch(`${import.meta.env.BASE_URL}textures/${path}`).catch((cause: unknown) => {
      throw new Error('Time-zone lookup could not be loaded. Reconnect and reload.', { cause });
    });
    if (!response.ok) throw new Error(`Time-zone lookup could not be loaded (${response.status}). Reconnect and reload.`);
    const image = await createImageBitmap(await response.blob());
    if (image.width !== width || image.height !== height) {
      image.close();
      throw new Error('The time-zone lookup data has an unexpected size.');
    }
    return image;
  };
  const detailImage = await loadImage('timezone-zones.png', WIDTH, HEIGHT);
  const detail = document.createElement('canvas');
  detail.width = WIDTH;
  detail.height = HEIGHT;
  const detailContext = detail.getContext('2d', { willReadFrequently: true });
  const overlay = canvas.getContext('2d');
  if (!detailContext || !overlay) throw new Error('A canvas is unavailable for time-zone lookup and the date line.');
  detailContext.drawImage(detailImage, 0, 0);
  detailImage.close();
  const data = detailContext.getImageData(0, 0, WIDTH, HEIGHT).data;
  canvas.width = 1440;
  canvas.height = 720;

  return {
    lookup(latitude: number, longitude: number): string | undefined {
      const x = Math.max(0, Math.min(WIDTH - 1, Math.floor((longitude + 180) * WIDTH / 360)));
      const y = Math.max(0, Math.min(HEIGHT - 1, Math.floor((90 - latitude) * HEIGHT / 180)));
      const index = (y * WIDTH + x) * 4;
      return zones[data[index] * 256 + data[index + 1]] || undefined;
    },
    draw(centerLongitude: number, width: number, height: number) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      overlay.clearRect(0, 0, width, height);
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
