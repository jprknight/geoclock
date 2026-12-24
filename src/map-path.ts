import { mapPosition, type MapView } from './map-view';

export function strokeWrappedMapPath(
  ctx: CanvasRenderingContext2D,
  points: Iterable<readonly [longitude: number, latitude: number]>,
  view: MapView,
) {
  const { width, height } = ctx.canvas;
  const worldWidth = width * view.zoom;
  const path = new Path2D();
  let previousX: number | undefined;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const [longitude, latitude] of points) {
    const position = mapPosition(view, longitude, latitude);
    let x = position.x * width;
    const y = position.y * height;
    if (previousX === undefined) path.moveTo(x, y);
    else {
      x += Math.round((previousX - x) / worldWidth) * worldWidth;
      path.lineTo(x, y);
    }
    previousX = x;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  }
  if (previousX === undefined) return;

  // Stroke translated copies of the same path so the dash phase survives the map seam.
  const padding = ctx.lineWidth;
  for (let copy = Math.ceil((-maxX - padding) / worldWidth); copy <= Math.floor((width - minX + padding) / worldWidth); copy++) {
    ctx.save();
    ctx.translate(copy * worldWidth, 0);
    ctx.stroke(path);
    ctx.restore();
  }
}
