import { expect, test, type Page } from '@playwright/test';
import { approximateRect, reflectanceTable } from '../src/sentinel-mosaic';
import { regionView } from '../src/map-view';
import { solarPosition } from '../src/solar';
import { blueMarbleTiles } from './fixtures';
import { snap } from './geographic-helpers';
import { int16GeoTiff } from './geotiff-fixture';

test.use({ serviceWorkers: 'block' });

const INSTANT = new Date('2026-07-01T11:00:00Z');
const REFLECTANCE = { B04: 800, B03: 1600, B02: 400 } as const;

async function openLuxembourg(page: Page, mosaic: (path: string) => { status: number; body?: Buffer }) {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const nasa = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#204020';
    ctx.fillRect(0, 0, 512, 512);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route(blueMarbleTiles, (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(nasa, 'base64') }));
  const requests: string[] = [];
  await page.route('https://data.source.coop/**', (route) => {
    const { pathname } = new URL(route.request().url());
    requests.push(pathname);
    const { status, body } = mosaic(pathname);
    if (!body) return route.fulfill({ status, headers: { 'Access-Control-Allow-Origin': '*' } });
    const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers().range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    return route.fulfill({
      status: range ? 206 : 200,
      headers: {
        'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': '*', 'Accept-Ranges': 'bytes',
        'Content-Type': 'image/tiff', 'Content-Range': `bytes ${start}-${end}/${body.length}`,
      },
      body: body.subarray(start, end + 1),
    });
  });
  await page.clock.setFixedTime(INSTANT);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  expect(requests).toEqual([]);
  const world = { longitude: solarPosition(INSTANT).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, 6.1, 49.8, 'Europe');
  await snap(page, regionView(19.5, 58, 3.375), 6.1, 49.8, 'Luxembourg');
  return requests;
}

const centerPixel = (page: Page) => page.locator('#map-detail-layer').evaluate((canvas: HTMLCanvasElement) =>
  Array.from(canvas.getContext('2d')!.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data));

test('zoomed views load free Sentinel-2 mosaic imagery on demand and credit it', async ({ page }) => {
  const requests = await openLuxembourg(page, (path) => {
    const match = /\/2025\/Q(\d)\/(\d{2}[A-Z]{3})_0_0\/(B0[234])\.tif$/.exec(path);
    if (!match) return { status: 404 };
    const rect = approximateRect({ id: `${match[2]}_0_0`, quarter: 3, longitude: 6, latitude: 49.5 })!;
    return {
      status: 200,
      body: int16GeoTiff({
        width: 100, height: 100, originX: rect.west, originY: rect.north, resolution: 1000,
        value: () => REFLECTANCE[match[3] as keyof typeof REFLECTANCE],
      }),
    };
  });
  const status = page.locator('#map-detail-status');
  await expect(status).toContainText('Sentinel-2 2025 quarterly mosaic; contains modified Copernicus Sentinel data');
  const table = reflectanceTable();
  await expect.poll(() => centerPixel(page)).toEqual([table[REFLECTANCE.B04], table[REFLECTANCE.B03], table[REFLECTANCE.B02], 255]);
  expect(requests.length).toBeGreaterThan(2);
  expect(requests.every((path) => path.includes('/2025/Q3/'))).toBe(true);
  for (const band of ['B04', 'B03', 'B02']) expect(requests.some((path) => path.endsWith(`/${band}.tif`))).toBe(true);

  const settled = requests.length;
  await page.keyboard.press('Escape');
  await expect(status).toBeHidden();
  expect(requests).toHaveLength(settled);
});

test('unavailable Sentinel-2 imagery is reported and the NASA basemap remains', async ({ page }) => {
  await openLuxembourg(page, () => ({ status: 500 }));
  await expect(page.locator('#map-detail-status')).toContainText('Sentinel-2 detail unavailable; using NASA imagery.');
  await expect(page.locator('#map-detail-layer')).toBeVisible();
  await expect.poll(() => centerPixel(page)).toEqual([32, 64, 32, 255]);
});
