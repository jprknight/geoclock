import { mapFractionAtLongitude } from './solar';

export function strokeWrappedMapPath(
  ctx: CanvasRenderingContext2D,
  points: Iterable<readonly [longitude: number, latitude: number]>,
  centerLongitude: number,
) {
  const { width, height } = ctx.canvas;
  const path = new Path2D();
  let previousX: number | undefined;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const [longitude, latitude] of points) {
    let x = mapFractionAtLongitude(longitude, centerLongitude) * width;
    const y = (90 - latitude) / 180 * height;
    if (previousX === undefined) path.moveTo(x, y);
    else {
      x += Math.round((previousX - x) / width) * width;
      path.lineTo(x, y);
    }
    previousX = x;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  }
  if (previousX === undefined) return;

  // Stroke translated copies of the same path so the dash phase survives the map seam.
  const padding = ctx.lineWidth;
  for (let copy = Math.ceil((-maxX - padding) / width); copy <= Math.floor((width - minX + padding) / width); copy++) {
    ctx.save();
    ctx.translate(copy * width, 0);
    ctx.stroke(path);
    ctx.restore();
  }
}
