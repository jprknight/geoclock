import { seasonalBlend, solarPosition } from './solar';

const WIDTH = 1440;
const HEIGHT = WIDTH / 2;
const RAD = Math.PI / 180;
const latSin = Float64Array.from({ length: HEIGHT }, (_, y) => Math.sin((90 - (y + 0.5) * 180 / HEIGHT) * RAD));
const latCos = Float64Array.from(latSin, (sine) => Math.sqrt(Math.max(0, 1 - sine * sine)));
const longitudes = Float64Array.from({ length: WIDTH }, (_, x) => (-180 + (x + 0.5) * 360 / WIDTH) * RAD);

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A 2D canvas is unavailable. Try enabling browser graphics support.');
  return ctx;
}

export class EarthRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly frame = new ImageData(WIDTH, HEIGHT);
  private readonly textures = new Map<number, Promise<Uint8ClampedArray>>();
  private generation = 0;
  ready = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    this.ctx = context(canvas);
  }

  private texture(month: number): Promise<Uint8ClampedArray> {
    const existing = this.textures.get(month);
    if (existing) return existing;
    const task = (async () => {
      const path = `${import.meta.env.BASE_URL}textures/${month === 0 ? 'night' : String(month).padStart(2, '0')}.jpg`;
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Earth texture could not be loaded (${response.status}). Reconnect and reload.`);
      const image = await createImageBitmap(await response.blob());
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const ctx = context(canvas);
      ctx.drawImage(image, 0, 0, WIDTH, HEIGHT);
      image.close();
      return ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    })();
    this.textures.set(month, task);
    task.catch(() => this.textures.delete(month));
    return task;
  }

  async draw(date: Date, lights: boolean, brightness: number): Promise<boolean> {
    const generation = ++this.generation;
    const blend = seasonalBlend(date);
    const loaded = await Promise.all([
      this.texture(blend.first), this.texture(blend.second), lights ? this.texture(0) : null,
    ]).catch((cause: unknown) => {
      if (generation !== this.generation) return null;
      throw cause;
    });
    if (!loaded) return false;
    const [first, second, night] = loaded;
    if (generation !== this.generation) return false;
    for (const month of this.textures.keys()) {
      if (month !== 0 && month !== blend.first && month !== blend.second) this.textures.delete(month);
    }
    const sun = solarPosition(date);
    const sinDec = Math.sin(sun.latitude * RAD);
    const cosDec = Math.cos(sun.latitude * RAD);
    const lonCos = Float64Array.from(longitudes, Math.cos);
    const textureX0 = new Int32Array(WIDTH);
    const textureX1 = new Int32Array(WIDTH);
    const textureMix = new Float32Array(WIDTH);
    const textureShift = sun.longitude * WIDTH / 360;
    for (let x = 0; x < WIDTH; x++) {
      const sourceX = ((x + textureShift) % WIDTH + WIDTH) % WIDTH;
      textureX0[x] = Math.floor(sourceX);
      textureX1[x] = (textureX0[x] + 1) % WIDTH;
      textureMix[x] = sourceX - textureX0[x];
    }
    const output = this.frame.data;
    for (let y = 0; y < HEIGHT; y++) {
      const a = latSin[y] * sinDec;
      const b = latCos[y] * cosDec;
      for (let x = 0; x < WIDTH; x++) {
        const index = (y * WIDTH + x) * 4;
        const source = (y * WIDTH + textureX0[x]) * 4;
        const nextSource = (y * WIDTH + textureX1[x]) * 4;
        const sine = a + b * lonCos[x];
        const t = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = t * t * (3 - 2 * t);
        const surfaceLight = brightness + (1 - brightness) * daylight;
        for (let channel = 0; channel < 3; channel++) {
          const firstColor = first[source + channel] * (1 - textureMix[x]) + first[nextSource + channel] * textureMix[x];
          const secondColor = second[source + channel] * (1 - textureMix[x]) + second[nextSource + channel] * textureMix[x];
          const color = firstColor * (1 - blend.mix) + secondColor * blend.mix;
          const nightColor = night
            ? night[source + channel] * (1 - textureMix[x]) + night[nextSource + channel] * textureMix[x]
            : 0;
          output[index + channel] = Math.min(255, color * surfaceLight + nightColor * (1 - daylight) * 0.9);
        }
        output[index + 3] = 255;
      }
    }
    this.ctx.putImageData(this.frame, 0, 0);
    this.ready = true;
    return true;
  }
}
