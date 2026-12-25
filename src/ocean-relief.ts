export const OCEAN_RELIEF_FILE = 'ocean-relief.png';
export const OCEAN_COAST = [38, 112, 132];
export const OCEAN_SHELF = [18, 75, 103];
export const OCEAN_DEPTH = [6, 39, 67];

const WIDTH = 1440;
const HEIGHT = 720;
let relief: Promise<ImageData> | undefined;
let palette: Promise<HTMLCanvasElement> | undefined;

function readCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('A 2D canvas is unavailable for ocean relief.');
  return { canvas, context };
}

export function loadOceanRelief(): Promise<ImageData> {
  if (!relief) {
    const task = (async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}textures/${OCEAN_RELIEF_FILE}`);
      if (!response.ok) throw new Error(`NOAA ocean relief could not be loaded (${response.status}). Reconnect and reload.`);
      const { context } = readCanvas(WIDTH, HEIGHT);
      const image = await createImageBitmap(await response.blob());
      context.drawImage(image, 0, 0, WIDTH, HEIGHT);
      image.close();
      return context.getImageData(0, 0, WIDTH, HEIGHT);
    })();
    relief = task;
    void task.catch(() => { if (relief === task) relief = undefined; });
  }
  return relief;
}

export function oceanShade(west: number, east: number, north: number, south: number) {
  return Math.max(0.86, Math.min(1.08, 0.96 + (west - east + south - north) * 0.18));
}

export function oceanChannel(channel: number, shallowMix: number, deepMix: number) {
  return (OCEAN_COAST[channel] * (1 - shallowMix) + OCEAN_SHELF[channel] * shallowMix) * (1 - deepMix)
    + OCEAN_DEPTH[channel] * deepMix;
}

function oceanPalette() {
  if (!palette) {
    const task = loadOceanRelief().then(({ data }) => {
      const { canvas, context } = readCanvas(WIDTH, HEIGHT);
      const colors = context.createImageData(WIDTH, HEIGHT);
      for (let y = 0; y < HEIGHT; y++) {
        const row = y * WIDTH;
        const north = Math.max(0, y - 1) * WIDTH, south = Math.min(HEIGHT - 1, y + 1) * WIDTH;
        for (let x = 0; x < WIDTH; x++) {
          const i = (row + x) * 4;
          if (!data[i + 3]) continue;
          const depth = data[i] / 255;
          const shallowMix = Math.min(1, depth * 4);
          const deepMix = Math.max(0, (depth - 0.25) / 0.75);
          const shade = oceanShade(data[(row + (x + WIDTH - 1) % WIDTH) * 4] / 255,
            data[(row + (x + 1) % WIDTH) * 4] / 255, data[(north + x) * 4] / 255, data[(south + x) * 4] / 255);
          for (let channel = 0; channel < 3; channel++) colors.data[i + channel] = oceanChannel(channel, shallowMix, deepMix) * shade;
          colors.data[i + 3] = data[i + 3];
        }
      }
      context.putImageData(colors, 0, 0);
      return canvas;
    });
    palette = task;
    void task.catch(() => { if (palette === task) palette = undefined; });
  }
  return palette;
}

interface Bounds { west: number; north: number; east: number; south: number }

export async function shadeOcean(image: ImageBitmap, { west, north, east, south }: Bounds) {
  try {
    const colors = await oceanPalette();
    const { width, height } = image;
    const { canvas, context } = readCanvas(width, height);
    context.drawImage(colors, (west + 180) * WIDTH / 360, (90 - north) * HEIGHT / 180,
      (east - west) * WIDTH / 360, (north - south) * HEIGHT / 180, 0, 0, width, height);
    const tint = context.getImageData(0, 0, width, height).data;
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0);
    const surface = context.getImageData(0, 0, width, height);
    const pixels = surface.data;
    let changed = false;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!tint[i + 3]) continue;
      const red = pixels[i], green = pixels[i + 1], blue = pixels[i + 2];
      // Coarse depth samples can spill onto land. Tint only dark water colors in the detailed imagery.
      const blueWater = blue >= green && blue < 170 && blue - red >= 8;
      const greenShoal = green > blue && green >= 14 && green < 110 && red <= 6;
      if ((!blueWater && !greenShoal) || red >= 48) continue;
      const weight = 0.85 * tint[i + 3] / 255 * Math.min(1, (48 - red) / 32);
      for (let channel = 0; channel < 3; channel++) {
        pixels[i + channel] += Math.max(0, tint[i + channel] - pixels[i + channel]) * weight;
      }
      changed = true;
    }
    if (!changed) return image;
    context.putImageData(surface, 0, 0);
    const shaded = await createImageBitmap(canvas);
    image.close();
    return shaded;
  } catch (cause) {
    image.close();
    throw cause;
  }
}
