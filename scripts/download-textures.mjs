import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const destination = fileURLToPath(new URL('../public/textures/', import.meta.url));
await mkdir(destination, { recursive: true });
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const root = 'https://assets.science.nasa.gov/dynamicimage/assets/science/esd/eo/images/';
const sources = months.map((month, i) => ({
  file: `${String(i + 1).padStart(2, '0')}.jpg`,
  url: `${root}bmng/bmng-topography/${month}/world.topo.2004${String(i + 1).padStart(2, '0')}.3x5400x2700.jpg?w=2048&h=1024&fit=clip`,
}));
sources.push({
  file: 'night.jpg',
  url: `${root}imagerecords/144000/144898/BlackMarble_2016_01deg.jpg?w=2048&h=1024&fit=clip`,
});

for (const { file, url } of sources) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
    throw new Error(`NASA texture download failed: ${file}, HTTP ${response.status}`);
  }
  const data = Buffer.from(await response.arrayBuffer());
  if (data[0] !== 0xff || data[1] !== 0xd8) throw new Error(`Expected JPEG data for ${file}`);
  await writeFile(new URL(`../public/textures/${file}`, import.meta.url), data);
  console.log(`${file}: ${Math.round(data.length / 1024)} KB`);
}
