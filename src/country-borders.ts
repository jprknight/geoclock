import type { Country } from './geographic-snap';
import { strokeWrappedMapPath } from './map-path';
import type { MapView } from './map-view';

type BorderPath = [number, number][];
type BorderData = Partial<Record<string, BorderPath[]>>;
interface BorderFrame { country: Country; view: MapView; width: number; height: number }

async function loadBorders(): Promise<BorderData> {
  const response = await fetch(`${import.meta.env.BASE_URL}geography/country-borders.json`);
  if (!response.ok) throw new Error(`State and province boundaries returned HTTP ${response.status}.`);
  return response.json() as Promise<BorderData>;
}

function* outlinePaths(ring: BorderPath) {
  let start = 0, firstCut = 0;
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i - 1][0]) !== 180 || Math.abs(ring[i][0]) !== 180) continue;
    if (start === 0) firstCut = i;
    else if (i > start + 1) yield ring.slice(start, i);
    start = i;
  }
  // Keep the real outline connected across the ring's start, without the antimeridian closure edges.
  if (start === 0) yield ring;
  else yield [...ring.slice(start), ...ring.slice(1, firstCut)];
}

export function initCountryBorders(canvas: HTMLCanvasElement, notify: (message: string) => void) {
  const ctx = canvas.getContext('2d');
  let borders: BorderData | undefined;
  let loading = false;
  let frame: BorderFrame | undefined;
  window.addEventListener('online', () => { if (!borders) frame = undefined; });

  function paint(ctx: CanvasRenderingContext2D, { country, view, width, height }: BorderFrame) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.clearRect(0, 0, width, height);
    const scale = width / 1440;
    ctx.strokeStyle = '#fff';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.5 * scale;
    ctx.setLineDash([0, 5 * scale]);
    for (const path of borders?.[country.code] ?? []) strokeWrappedMapPath(ctx, path, view);

    ctx.lineWidth = 2 * scale;
    ctx.setLineDash([]);
    for (const polygon of country.polygons) {
      for (const ring of polygon) {
        for (const path of outlinePaths(ring)) strokeWrappedMapPath(ctx, path, view);
      }
    }
    canvas.hidden = false;
  }

  function draw(country: Country | undefined, view: MapView, width: number, height: number) {
    if (!country) {
      canvas.hidden = true;
      frame = undefined;
      return;
    }
    if (frame?.country === country && frame.view === view && frame.width === width && frame.height === height) return;
    frame = { country, view, width, height };
    if (!ctx) {
      console.warn('A canvas is unavailable for country and subdivision borders.');
      notify('Country and subdivision borders are unavailable.');
      return;
    }
    paint(ctx, frame);
    if (borders || loading) return;
    loading = true;
    void loadBorders().then((data) => {
      borders = data;
      if (frame && Object.hasOwn(data, frame.country.code)) paint(ctx, frame);
    }).catch((cause: unknown) => {
      if (!frame) return;
      console.warn('State and province boundaries could not be displayed.', cause);
      notify('State and province boundaries are unavailable.');
    }).finally(() => { loading = false; });
  }

  return { draw };
}
