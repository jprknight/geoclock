export interface TiffSpec {
  width: number;
  height: number;
  originX: number;
  originY: number;
  resolution: number;
  value: (x: number, y: number) => number;
}

// A minimal uncompressed single-strip Int16 GeoTIFF with an affine origin and pixel size.
export function int16GeoTiff({ width, height, originX, originY, resolution, value }: TiffSpec) {
  const pixels = width * height * 2;
  const entries = 12;
  const ifd = 8, dataStart = ifd + 2 + entries * 12 + 4;
  const scaleAt = dataStart + pixels, tiepointAt = scaleAt + 24;
  const buffer = new ArrayBuffer(tiepointAt + 48);
  const view = new DataView(buffer);
  view.setUint16(0, 0x4949, true);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd, true);
  view.setUint16(ifd, entries, true);
  const entry = (index: number, tag: number, type: number, count: number, payload: number) => {
    const at = ifd + 2 + index * 12;
    view.setUint16(at, tag, true);
    view.setUint16(at + 2, type, true);
    view.setUint32(at + 4, count, true);
    if (type === 3 && count === 1) view.setUint16(at + 8, payload, true);
    else view.setUint32(at + 8, payload, true);
  };
  entry(0, 256, 4, 1, width);
  entry(1, 257, 4, 1, height);
  entry(2, 258, 3, 1, 16);
  entry(3, 259, 3, 1, 1);
  entry(4, 262, 3, 1, 1);
  entry(5, 273, 4, 1, dataStart);
  entry(6, 277, 3, 1, 1);
  entry(7, 278, 4, 1, height);
  entry(8, 279, 4, 1, pixels);
  entry(9, 339, 3, 1, 2);
  entry(10, 33550, 12, 3, scaleAt);
  entry(11, 33922, 12, 6, tiepointAt);
  view.setUint32(ifd + 2 + entries * 12, 0, true);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) view.setInt16(dataStart + (y * width + x) * 2, value(x, y), true);
  }
  [resolution, resolution, 0].forEach((number, i) => view.setFloat64(scaleAt + i * 8, number, true));
  [0, 0, 0, originX, originY, 0].forEach((number, i) => view.setFloat64(tiepointAt + i * 8, number, true));
  return Buffer.from(buffer);
}
