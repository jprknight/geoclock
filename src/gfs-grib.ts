export const GRID_WIDTH = 360;
export const GRID_HEIGHT = 181;
const POINTS = GRID_WIDTH * GRID_HEIGHT;

export const GFS_FIELDS = {
  pressure: { inventory: 'PRMSL:mean sea level', category: 3, number: 1, surface: 101, min: 80_000, max: 115_000 },
  eastWind: { inventory: 'UGRD:10 m above ground', category: 2, number: 2, surface: 103, min: -150, max: 150 },
  northWind: { inventory: 'VGRD:10 m above ground', category: 2, number: 3, surface: 103, min: -150, max: 150 },
  terrain: { inventory: 'HGT:surface', category: 3, number: 5, surface: 1, min: -1_000, max: 10_000 },
} as const;
export type GfsField = keyof typeof GFS_FIELDS;

function signedMagnitude(value: number, sign: number): number {
  return value >= sign ? sign - value : value;
}

class BitReader {
  private offset = 0;
  constructor(private readonly data: Uint8Array) {}

  read(bits: number): number {
    if (bits > 32 || this.offset + bits > this.data.length * 8) throw new Error('Invalid NOAA GRIB2 bit stream.');
    let value = 0;
    while (bits > 0) {
      const available = 8 - this.offset % 8;
      const take = Math.min(bits, available);
      value = value * 2 ** take + ((this.data[this.offset >> 3] >> (available - take)) & ((1 << take) - 1));
      this.offset += take;
      bits -= take;
    }
    return value;
  }

  align() { this.offset = Math.ceil(this.offset / 8) * 8; }
}

// This reader intentionally accepts only the 1-degree GFS analysis fields used by the layer.
export function decodeGfsField(buffer: ArrayBuffer, field: GfsField, cycle: number): Float32Array {
  const view = new DataView(buffer);
  if (buffer.byteLength < 20 || view.getUint32(0) !== 0x47524942 || view.getUint8(6) !== 0
    || view.getUint8(7) !== 2 || view.getBigUint64(8) !== BigInt(buffer.byteLength)
    || view.getUint32(buffer.byteLength - 4) !== 0x37373737) {
    throw new Error('Invalid NOAA GRIB2 message.');
  }

  let offset = 16;
  function section(id: number, minLength: number): DataView {
    if (offset + 5 > buffer.byteLength - 4) throw new Error('Missing NOAA GRIB2 section.');
    const length = view.getUint32(offset);
    if (length < minLength || offset + length > buffer.byteLength - 4 || view.getUint8(offset + 4) !== id) {
      throw new Error(`Invalid NOAA GRIB2 section ${id}.`);
    }
    const data = new DataView(buffer, offset, length);
    offset += length;
    return data;
  }

  const identification = section(1, 21);
  const date = new Date(cycle);
  if (identification.getUint16(5) !== 7 || identification.getUint16(12) !== date.getUTCFullYear()
    || identification.getUint8(14) !== date.getUTCMonth() + 1 || identification.getUint8(15) !== date.getUTCDate()
    || identification.getUint8(16) !== date.getUTCHours() || identification.getUint16(17) !== 0) {
    throw new Error('NOAA GRIB2 analysis time or source differs from the requested cycle.');
  }

  const grid = section(3, 72);
  if (grid.getUint8(5) !== 0 || grid.getUint32(6) !== POINTS || grid.getUint8(10) !== 0
    || grid.getUint16(12) !== 0 || grid.byteLength !== 72 || grid.getUint32(30) !== GRID_WIDTH
    || grid.getUint32(34) !== GRID_HEIGHT || grid.getUint32(38) !== 0 || grid.getUint32(46) !== 90_000_000
    || grid.getUint32(50) !== 0 || (grid.getUint8(54) & 8) !== 0
    || signedMagnitude(grid.getUint32(55), 2 ** 31) !== -90_000_000 || grid.getUint32(59) !== 359_000_000
    || grid.getUint32(63) !== 1_000_000 || grid.getUint32(67) !== 1_000_000 || grid.getUint8(71) !== 0) {
    throw new Error('NOAA GRIB2 grid is not the expected north-to-south global one-degree grid.');
  }

  const spec = GFS_FIELDS[field];
  const product = section(4, 34);
  if (product.getUint16(7) !== 0 || product.getUint8(9) !== spec.category || product.getUint8(10) !== spec.number
    || product.getUint32(18) !== 0 || product.getUint8(22) !== spec.surface || product.getUint8(28) !== 255
    || (spec.surface === 103 && (product.getUint8(23) !== 0 || product.getUint32(24) !== 10))) {
    throw new Error(`NOAA GRIB2 product does not match ${spec.inventory} analysis.`);
  }

  const packing = section(5, 21);
  const template = packing.getUint16(9);
  if (packing.getUint32(5) !== POINTS || (template !== 0 && (template !== 3 || packing.byteLength !== 49))) {
    throw new Error('Unsupported NOAA GRIB2 packing.');
  }
  const bitmap = section(6, 6);
  if (bitmap.byteLength !== 6 || bitmap.getUint8(5) !== 255) throw new Error('NOAA GRIB2 field has missing grid points.');
  const data = section(7, 5);
  if (offset !== buffer.byteLength - 4) throw new Error('Unexpected trailing NOAA GRIB2 data.');
  const bits = new BitReader(new Uint8Array(buffer, data.byteOffset + 5, data.byteLength - 5));
  const values = new Float32Array(POINTS);
  const reference = packing.getFloat32(11);
  const binaryScale = 2 ** signedMagnitude(packing.getUint16(15), 2 ** 15);
  const decimalScale = 10 ** -signedMagnitude(packing.getUint16(17), 2 ** 15);
  const referenceBits = packing.getUint8(19);
  let position = 0;

  function append(unscaled: number) {
    const value = (reference + unscaled * binaryScale) * decimalScale;
    if (!Number.isSafeInteger(unscaled) || !Number.isFinite(value) || value < spec.min || value > spec.max
      || position >= POINTS) throw new Error(`NOAA GRIB2 ${field} has invalid values or length.`);
    values[position++] = value;
  }

  if (template === 0) {
    for (let i = 0; i < POINTS; i++) append(bits.read(referenceBits));
    return values;
  }

  const groupCount = packing.getUint32(31);
  const order = packing.getUint8(47);
  const descriptorBits = packing.getUint8(48) * 8;
  if (packing.getUint8(21) !== 1 || packing.getUint8(22) !== 0 || groupCount < 1 || groupCount > POINTS
    || (order !== 1 && order !== 2) || descriptorBits < 8 || descriptorBits > 32) {
    throw new Error('Unsupported NOAA GRIB2 spatial differencing.');
  }
  const first = bits.read(descriptorBits);
  const second = order === 2 ? bits.read(descriptorBits) : 0;
  const minimum = signedMagnitude(bits.read(descriptorBits), 2 ** (descriptorBits - 1));
  const references = Uint32Array.from({ length: groupCount }, () => bits.read(referenceBits));
  bits.align();
  const widths = Array.from({ length: groupCount }, () => packing.getUint8(35) + bits.read(packing.getUint8(36)));
  bits.align();
  const lengths = Array.from({ length: groupCount }, () =>
    packing.getUint32(37) + packing.getUint8(41) * bits.read(packing.getUint8(46)));
  lengths[groupCount - 1] = packing.getUint32(42);
  bits.align();

  let previous = 0;
  let prior = 0;
  for (let g = 0; g < groupCount; g++) {
    if (widths[g] > 32 || lengths[g] > POINTS - position) throw new Error('Invalid NOAA GRIB2 packing group.');
    for (let i = 0; i < lengths[g]; i++) {
      const packed = references[g] + bits.read(widths[g]);
      const value = position === 0 ? first : position === 1 && order === 2 ? second
        : packed + minimum + (order === 1 ? previous : 2 * previous - prior);
      append(value);
      prior = previous;
      previous = value;
    }
  }
  if (position !== POINTS) throw new Error('Incomplete NOAA GRIB2 field.');
  return values;
}
