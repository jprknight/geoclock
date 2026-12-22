import { deflateSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const WIDTH = 1440;
const HEIGHT = 720;
const DATA_URL = 'https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.csv0?z%5B0:15:10799%5D%5B0:15:21599%5D';

const response = await fetch(DATA_URL, { signal: AbortSignal.timeout(180000) });
if (!response.ok) throw new Error(`NOAA ETOPO data request failed: HTTP ${response.status}`);
const lines = (await response.text()).trim().split(/\r?\n/u);
if (lines.length !== WIDTH * HEIGHT) {
  throw new Error(`NOAA ETOPO returned ${lines.length} samples; expected ${WIDTH * HEIGHT}`);
}

const values = new Float32Array(lines.length);
for (let index = 0; index < lines.length; index++) {
  const value = Number(lines[index].split(',')[2]);
  if (!Number.isFinite(value)) throw new Error(`Invalid NOAA ETOPO sample at row ${index}`);
  values[index] = value;
}

const pixels = Buffer.alloc(HEIGHT * (WIDTH * 4 + 1));
for (let y = 0; y < HEIGHT; y++) {
  const row = y * (WIDTH * 4 + 1);
  pixels[row] = 0;
  const sourceY = (HEIGHT - 1 - y) * WIDTH;
  for (let x = 0; x < WIDTH; x++) {
    const height = values[sourceY + (x + WIDTH / 2) % WIDTH];
    const pixel = row + 1 + x * 4;
    const depth = Math.max(0, Math.min(8000, -height));
    pixels[pixel] = Math.round(depth / 8000 * 255);
    pixels[pixel + 1] = pixels[pixel];
    pixels[pixel + 2] = pixels[pixel];
    pixels[pixel + 3] = height < 0 ? 255 : 0;
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  return crc >>> 0;
});
function chunk(type, data) {
  const name = Buffer.from(type);
  const output = Buffer.alloc(data.length + 12);
  output.writeUInt32BE(data.length, 0);
  name.copy(output, 4);
  data.copy(output, 8);
  let crc = 0xffffffff;
  for (const byte of output.subarray(4, data.length + 8)) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  output.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8);
  return output;
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8;
header[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(pixels, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
const output = fileURLToPath(new URL('../public/textures/ocean-relief.png', import.meta.url));
await writeFile(output, png);
console.log(`Wrote ${output} (${Math.round(png.length / 1024)} KB, 0.25-degree NOAA ETOPO samples)`);
