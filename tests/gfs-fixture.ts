import { GFS_FIELDS, GRID_HEIGHT, GRID_WIDTH, type GfsField } from '../src/gfs-grib';

const COUNT = GRID_WIDTH * GRID_HEIGHT;

export function fixtureGrib(field: GfsField, cycle: Date, source?: Float32Array): ArrayBuffer {
  const spec = GFS_FIELDS[field];
  const sections = [21, 72, 34, source ? 21 : 49, 6, 5 + (source ? COUNT * 2 : 3 + Math.ceil(COUNT / 4))];
  const buffer = new ArrayBuffer(20 + sections.reduce((sum, size) => sum + size, 0));
  const data = new DataView(buffer);
  data.setUint32(0, 0x47524942);
  data.setUint8(7, 2);
  data.setBigUint64(8, BigInt(buffer.byteLength));
  let offset = 16;
  const [id, grid, product, packing, bitmap, packed] = sections.map((length, i) => {
    const section = new DataView(buffer, offset, length);
    section.setUint32(0, length);
    section.setUint8(4, i === 0 ? 1 : i + 2);
    offset += length;
    return section;
  });
  id.setUint16(5, 7);
  id.setUint16(12, cycle.getUTCFullYear());
  id.setUint8(14, cycle.getUTCMonth() + 1);
  id.setUint8(15, cycle.getUTCDate());
  id.setUint8(16, cycle.getUTCHours());
  grid.setUint32(6, COUNT);
  grid.setUint32(30, GRID_WIDTH);
  grid.setUint32(34, GRID_HEIGHT);
  grid.setUint32(46, 90_000_000);
  grid.setUint32(55, 2 ** 31 + 90_000_000);
  grid.setUint32(59, 359_000_000);
  grid.setUint32(63, 1_000_000);
  grid.setUint32(67, 1_000_000);
  product.setUint8(9, spec.category);
  product.setUint8(10, spec.number);
  product.setUint8(22, spec.surface);
  product.setUint32(24, spec.surface === 103 ? 10 : 0);
  product.setUint8(28, 255);
  packing.setUint32(5, COUNT);
  bitmap.setUint8(5, 255);
  if (source) {
    const wind = field === 'eastWind' || field === 'northWind';
    const reference = field === 'pressure' ? 85_000 : wind ? -5000 : 0;
    packing.setFloat32(11, reference);
    packing.setUint16(17, wind ? 2 : 0);
    packing.setUint8(19, 16);
    source.forEach((value, i) => packed.setUint16(5 + i * 2, Math.round(value * (wind ? 100 : 1)) - reference));
  } else {
    packing.setUint16(9, 3);
    packing.setFloat32(11, 100_000);
    packing.setUint8(21, 1);
    packing.setUint32(31, 1);
    packing.setUint8(35, 2);
    packing.setUint32(42, COUNT);
    packing.setUint8(47, 2);
    packing.setUint8(48, 1);
    // Two seeds (3 and 5), then a signed minimum of -2. Subsequent second differences are -2, 0, 0, ...
    packed.setUint8(5, 3);
    packed.setUint8(6, 5);
    packed.setUint8(7, 0x82);
    new Uint8Array(buffer, packed.byteOffset + 8, packed.byteLength - 8).fill(0xaa);
    packed.setUint8(8, 0xa2);
  }
  data.setUint32(offset, 0x37373737);
  return buffer;
}

interface Vortex { lat: number; lon: number; rotation?: number; height?: number }

export function fixtureFields(vortices: Vortex[]): Record<GfsField, Float32Array> {
  const pressure = new Float32Array(COUNT).fill(102_000);
  const eastWind = new Float32Array(COUNT);
  const northWind = new Float32Array(COUNT);
  const terrain = new Float32Array(COUNT);
  for (const { lat, lon, rotation = 1, height = 0 } of vortices) {
    for (let y = 0; y < GRID_HEIGHT; y++) {
      for (let x = 0; x < GRID_WIDTH; x++) {
        const index = y * GRID_WIDTH + x;
        const north = 90 - y - lat;
        const east = ((x - lon + 540) % 360 - 180) * Math.cos(lat * Math.PI / 180);
        const distance = Math.hypot(north, east);
        if (distance > 16) continue;
        pressure[index] -= 3900 * Math.exp(-(distance ** 2) / 30);
        terrain[index] = height;
        const speed = rotation * Math.sign(lat) * 5 * Math.exp(-(distance ** 2) / 55);
        eastWind[index] -= north * speed;
        northWind[index] += east * speed;
      }
    }
  }
  return { pressure, eastWind, northWind, terrain };
}
