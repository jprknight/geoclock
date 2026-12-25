import { expect, type Page } from '@playwright/test';
import { mapPosition, regionView, type MapView } from '../src/map-view';

export const northAmerica = regionView(-100, 45, 1.8);
export const unitedStates = regionView(-95.8485, 36.956, 0.9 * 360 / 57.723);
export const bermudaRegion = regionView(-64.7668, 32.3184, 256);
export const bermudaCountry = regionView(-64.7668, 32.3184, 0.9 * 180 / 0.1406);
export const florida = regionView(-83.8295, 27.7715, 0.9 * 180 / 6.457);
export const floridaBorders = [
  [[-87.594, 31], [-85.007, 31]],
  [[-80.686, 28.272], [-80.226, 27.207]],
] as const;

type Point = readonly [longitude: number, latitude: number];

export function borderStyles(page: Page, view: MapView, segments: readonly (readonly [Point, Point])[]) {
  const projected = segments.map(([a, b]) => ({ a: mapPosition(view, ...a), b: mapPosition(view, ...b) }));
  return page.locator('#country-borders').evaluate((canvas: HTMLCanvasElement, lines) => {
    const ctx = canvas.getContext('2d')!;
    return lines.map(({ a, b }) => {
      const x0 = a.x * canvas.width, y0 = a.y * canvas.height;
      const x1 = b.x * canvas.width, y1 = b.y * canvas.height;
      const left = Math.floor(Math.min(x0, x1)), top = Math.floor(Math.min(y0, y1));
      const width = Math.floor(Math.max(x0, x1)) - left + 1;
      const height = Math.floor(Math.max(y0, y1)) - top + 1;
      const data = ctx.getImageData(left, top, width, height).data;
      const samples = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
      let white = 0;
      for (let i = 0; i < samples; i++) {
        const fraction = 0.1 + 0.8 * i / samples;
        const x = Math.floor(x0 + (x1 - x0) * fraction) - left;
        const y = Math.floor(y0 + (y1 - y0) * fraction) - top;
        const index = (y * width + x) * 4;
        if (data[index] > 250 && data[index + 1] > 250 && data[index + 2] > 250 && data[index + 3] > 80) white++;
      }
      return white === 0 ? 'none' : white === samples ? 'solid' : 'dotted';
    });
  }, projected);
}

export async function snap(page: Page, view: MapView, longitude: number, latitude: number, name: string) {
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the world map');
  const position = mapPosition(view, longitude, latitude);
  await page.mouse.move(box.x + box.width * position.x, box.y + box.height * position.y);
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, -120);
  await expect(page.locator('#notice')).toHaveText(name);
}

export async function zoomOut(page: Page) {
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the world map');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, 120);
}
