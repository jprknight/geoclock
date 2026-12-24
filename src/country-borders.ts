import { strokeWrappedMapPath } from './map-path';
import type { MapView } from './map-view';

type BorderData = Record<string, [number, number][][]>;

async function loadBorders(): Promise<BorderData> {
  const response = await fetch(`${import.meta.env.BASE_URL}geography/country-borders.json`);
  if (!response.ok) throw new Error(`State and province boundaries returned HTTP ${response.status}.`);
  return response.json() as Promise<BorderData>;
}

export function initCountryBorders(canvas: HTMLCanvasElement, notify: (message: string) => void) {
  let borders: Promise<BorderData> | undefined;
  let frame: { view: MapView; width: number; height: number } | undefined;
  window.addEventListener('online', () => { if (!borders) frame = undefined; });

  function draw(country: string | undefined, view: MapView, width: number, height: number) {
    if (!country) {
      canvas.hidden = true;
      frame = undefined;
      return;
    }
    if (frame?.view === view && frame.width === width && frame.height === height) return;
    const nextFrame = frame = { view, width, height };
    canvas.hidden = true;
    borders ??= loadBorders().catch((cause: unknown) => {
      borders = undefined;
      throw cause;
    });
    void borders.then((data) => {
      if (frame !== nextFrame || !Object.hasOwn(data, country)) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('A canvas is unavailable for state and province borders.');
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5 * width / 1440;
      ctx.lineJoin = 'round';
      for (const path of data[country]) strokeWrappedMapPath(ctx, path, view);
      canvas.hidden = false;
    }).catch((cause: unknown) => {
      if (frame !== nextFrame) return;
      console.warn('State and province boundaries could not be displayed.', cause);
      notify('State and province boundaries are unavailable.');
    });
  }

  return { draw };
}
