import { expect, test } from '@playwright/test';
import { mapPosition, type MapView } from '../src/map-view';
import { solarPosition } from '../src/solar';
import { bermudaCountry, bermudaRegion, borderStyles, florida, floridaBorders, northAmerica, snap, unitedStates } from './geographic-helpers';

test('geographic snapping remains available after an offline reload', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, -81.65, 28.5, 'North America');
  await expect(page.getByRole('group', { name: 'Country names' }).getByText('Canada', { exact: true })).toBeVisible();
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  const borders = page.getByRole('img', { name: 'Country and subdivision borders' });
  await expect(borders).toBeVisible();
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect.poll(() => borderStyles(page, florida, floridaBorders)).toEqual(['dotted', 'solid']);

  await page.keyboard.press('Escape');
  await expect(borders).toBeHidden();
  await snap(page, world, -64.78303, 32.2949, 'Bermuda region');
  await expect(borders).toBeVisible();
  const status = page.locator('#map-detail-status');
  await expect(status).toHaveText('Bermuda Sentinel-2 basemap: 2026-03-05');
  const detail = page.locator('#map-detail-layer');
  const readPixel = (view: MapView, longitude: number, latitude: number) => detail.evaluate((canvas: HTMLCanvasElement, { x, y }) =>
    Array.from(canvas.getContext('2d')!.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data),
  mapPosition(view, longitude, latitude));
  async function expectSharpCoast(view: MapView) {
    const land = await readPixel(view, -64.81, 32.27);
    const ocean = await readPixel(view, -64.89, 32.35);
    expect(land[3]).toBe(255);
    expect(ocean[3]).toBe(255);
    expect(ocean[1]).toBeGreaterThan(75);
    expect(land[0]).toBeGreaterThan(ocean[0] + 20);
  }
  await expectSharpCoast(bermudaRegion);
  const edgeAlpha = (await readPixel(bermudaRegion, -64.933, 32.32))[3];
  expect(edgeAlpha).toBeGreaterThan(0);
  expect(edgeAlpha).toBeLessThan(128);

  await snap(page, bermudaRegion, -64.81, 32.27, 'Bermuda');
  await expect(borders).toBeHidden();
  await expectSharpCoast(bermudaCountry);
  const dayLand = await readPixel(bermudaCountry, -64.81, 32.27);

  await page.clock.setFixedTime(new Date('2026-03-21T06:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await readPixel(bermudaCountry, -64.81, 32.27))[0]).toBeLessThan(dayLand[0] / 2);
  const nightLand = await readPixel(bermudaCountry, -64.81, 32.27);
  expect(nightLand[0]).toBeGreaterThan(dayLand[0] / 5);
  expect(nightLand[3]).toBe(255);
});
