import { expect, test } from '@playwright/test';
import { mapPosition, regionView } from '../src/map-view';
import { solarPosition } from '../src/solar';
import { blueMarbleTiles } from './fixtures';
import { northAmerica, snap, unitedStates } from './geographic-helpers';

test.use({ serviceWorkers: 'block' });

test('high-resolution NASA detail loads only when zoomed, caches offline, and follows daylight', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, oceanRelief: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const tile = await page.evaluate(() => {
    const source = document.createElement('canvas');
    source.width = source.height = 512;
    const context = source.getContext('2d')!;
    context.fillStyle = '#00ff00';
    context.fillRect(0, 0, 512, 512);
    return source.toDataURL('image/png').split(',')[1];
  });
  const requests: string[] = [];
  await page.route(blueMarbleTiles, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(tile, 'base64') });
  });
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const detail = page.locator('#map-detail-layer');
  await expect(detail).toBeHidden();
  expect(requests).toEqual([]);

  const earth = page.locator('#earth');
  const bounds = await earth.boundingBox();
  if (!bounds) throw new Error('Expected the world map');
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await expect(detail).toBeVisible();
  const regionalRequests = requests.length;
  expect(regionalRequests).toBeGreaterThan(0);
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await expect(detail).toBeVisible();
  await expect(page.locator('#map-detail-status')).toBeHidden();
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(detail).toBeVisible();
  expect(requests.length).toBeGreaterThan(regionalRequests);

  const alpha = () => detail.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3]);
  await expect.poll(alpha).toBeGreaterThan(245);
  const color = await detail.evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data));
  expect(color[1]).toBe(255);
  expect(color[0]).toBe(0);

  const tileRequestCount = requests.length;
  await context.setOffline(true);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(detail).toBeVisible();
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await expect(detail).toBeVisible();
  await expect.poll(alpha).toBeGreaterThan(245);
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(detail).toBeVisible();
  await expect.poll(alpha).toBeGreaterThan(245);
  expect(requests).toHaveLength(tileRequestCount);
  await context.setOffline(false);

  await page.clock.setFixedTime(new Date('2026-03-21T06:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(alpha).toBeLessThan(10);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('native regional tiles stay aligned across the antimeridian and reach the South Pole', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, oceanRelief: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const colors = await page.evaluate(() => {
    const source = document.createElement('canvas');
    source.width = source.height = 512;
    const ctx = source.getContext('2d')!;
    return ['#00ff00', '#0000ff'].map((color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
      return source.toDataURL('image/png').split(',')[1];
    });
  });
  await page.route(blueMarbleTiles, (route) => {
    const column = Number(route.request().url().split('/').at(-1)?.split('.')[0]);
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(colors[column === 0 ? 1 : 0], 'base64') });
  });
  const detail = page.locator('#map-detail-layer');
  const pixel = (view: ReturnType<typeof regionView>, longitude: number, latitude: number) =>
    detail.evaluate((canvas: HTMLCanvasElement, { x, y }) => Array.from(canvas.getContext('2d')!
      .getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data),
    mapPosition(view, longitude, latitude));

  const pacificNoon = new Date('2026-12-21T00:40:00Z');
  await page.clock.setFixedTime(pacificNoon);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(pacificNoon).longitude, latitude: 0, zoom: 1 }, 151.2, -33.85, 'Oceania');
  await expect(detail).toBeVisible();
  const oceania = regionView(170, -12.5, 2.16);
  expect(await pixel(oceania, 179.8, -17)).toEqual([0, 255, 0, 255]);
  expect(await pixel(oceania, -179.8, -17)).toEqual([0, 0, 255, 255]);

  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await snap(page, { longitude: solarPosition(pacificNoon).longitude, latitude: 0, zoom: 1 }, 160, -74, 'Antarctica');
  await expect(detail).toBeVisible();
  const antarctica = regionView(0, -75, 1.001);
  expect(await pixel(antarctica, 0, -89.9)).toEqual([0, 255, 0, 255]);
});
