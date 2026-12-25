import { expect, test, type Page } from '@playwright/test';
import { estimatedPlan } from '../src/estimated-night';
import { mapPosition } from '../src/map-view';
import { solarPosition } from '../src/solar';
import { blueMarbleTiles, closeSettings, nightLightTiles, openSettings } from './fixtures';
import { florida, northAmerica, snap, unitedStates } from './geographic-helpers';

const source = 'https://data.source.coop/mindearth/supr-ntl/supr-ntl-world.zarr/';
const shapes = [
  [116449, 291679], [58224, 145839], [29112, 72919], [14556, 36459],
  [7278, 18229], [3639, 9114], [1819, 4557], [909, 2278],
];

async function setUp(page: Page, estimated = false) {
  await page.addInitScript((estimatedLights) => {
    if (!localStorage.getItem('earth-settings')) localStorage.setItem('earth-settings', JSON.stringify({
      lights: true, estimatedLights, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
    }));
  }, estimated);
  const images = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const context = canvas.getContext('2d')!;
    return ['#00ff00', '#ff0000'].map((color) => {
      context.fillStyle = color;
      context.fillRect(0, 0, 512, 512);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  });
  await page.route(blueMarbleTiles, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(images[0], 'base64') }));
  await page.route(nightLightTiles, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(images[1], 'base64') }));
}

test('modeled lights are opt-in, distinguish no data from darkness, and survive offline reload', async ({ page, context }) => {
  test.setTimeout(90000);
  await setUp(page);
  const chunk = Buffer.alloc(512 * 512 * 4);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) chunk.writeFloatLE(x < 170 ? 0 : x < 340 ? 100 : NaN, (y * 512 + x) * 4);
  }
  let requests = 0;
  const requested: string[] = [];
  let offline = false;
  await page.route(`${source}**`, (route) => {
    requests++;
    requested.push(route.request().url());
    if (offline) return route.abort('internetdisconnected');
    const path = route.request().url().slice(source.length);
    const level = Number(path.split('/')[0]);
    if (!Number.isInteger(level) || !shapes[level]) return route.fulfill({ status: 404 });
    if (path.endsWith('/time/zarr.json')) return route.fulfill({ json: {
      zarr_format: 3, node_type: 'array', data_type: 'int64', shape: [1],
      chunk_grid: { name: 'regular', configuration: { chunk_shape: [1] } },
      chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
      fill_value: 0, codecs: [{ name: 'bytes', configuration: { endian: 'little' } }],
      dimension_names: ['time'], attributes: { units: 'days since 1970-01-01', calendar: 'proleptic_gregorian' },
    } });
    if (path.endsWith('/time/c/0')) {
      const year = Buffer.alloc(8);
      year.writeBigInt64LE(20089n);
      return route.fulfill({ contentType: 'application/octet-stream', body: year });
    }
    if (path.endsWith('/zarr.json')) return route.fulfill({ json: {
      zarr_format: 3, node_type: 'array', data_type: 'float32', shape: [1, ...shapes[level]],
      chunk_grid: { name: 'regular', configuration: { chunk_shape: [1, 512, 512] } },
      chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
      fill_value: 'NaN', codecs: [{ name: 'bytes', configuration: { endian: 'little' } }],
      dimension_names: ['time', 'y', 'x'], attributes: {},
    } });
    if (path.includes('/c/0/')) return route.fulfill({ contentType: 'application/octet-stream', body: chunk });
    return route.fulfill({ status: 404 });
  });
  const instant = new Date('2026-03-21T06:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  expect(requests).toBe(0);
  const detail = page.locator('#map-detail-layer');
  await expect(detail).toBeVisible();
  await expect.poll(() => detail.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(1000);
  const width = await detail.evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const level = estimatedPlan(florida, width).level;
  const resolution = 0.0012342 * 2 ** level;
  const locationFor = (kind: 'dark' | 'light' | 'missing') => {
    for (let longitude = -88; longitude < -80; longitude += 0.01) {
      const local = Math.floor((longitude + 179.99) / resolution) % 512;
      if (kind === 'dark' ? local > 50 && local < 120
        : kind === 'light' ? local > 220 && local < 290 : local > 380 && local < 450) return longitude;
    }
    throw new Error('Expected modeled and missing areas in the Florida view');
  };
  const pixel = (longitude: number) => detail.evaluate((canvas: HTMLCanvasElement, { x, y }) =>
    Array.from(canvas.getContext('2d')!.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data),
  mapPosition(florida, longitude, florida.latitude));
  const dark = locationFor('dark');
  const light = locationFor('light');
  const missing = locationFor('missing');
  await expect.poll(async () => (await pixel(dark))[0]).toBeGreaterThan(220);
  await page.locator('#about-toggle').click();
  await page.locator('#estimated-lights').check();
  await page.locator('#about-close').click();
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights: MindEarth 2025', { timeout: 30000 });
  expect(requests).toBeGreaterThan(0);
  expect((await pixel(dark))[0]).toBe(0);
  const estimated = await pixel(light);
  expect(estimated[0]).toBeGreaterThan(estimated[1]);
  expect(estimated[1]).toBeGreaterThan(estimated[2] + 60);
  expect((await pixel(missing))[0]).toBeGreaterThan(220);

  await openSettings(page);
  await page.locator('#lights-toggle').uncheck();
  await expect.poll(async () => (await pixel(missing))[0]).toBe(0);
  await page.locator('#lights-toggle').check();
  await closeSettings(page);
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights: MindEarth 2025');
  const nightRequests = requests;
  await page.clock.setFixedTime(new Date('2026-03-20T18:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await pixel(dark))[1]).toBe(255);
  expect(requests).toBe(nightRequests);
  await page.clock.setFixedTime(instant);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights: MindEarth 2025');
  offline = true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, world, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  const floridaRequests = () => requested.filter((url) => url.startsWith(`${source}${level}/`)).length;
  const before = floridaRequests();
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights: MindEarth 2025', { timeout: 30000 });
  expect(floridaRequests()).toBe(before);
  expect((await pixel(dark))[0]).toBe(0);
  expect(await pixel(light)).toEqual(estimated);
  expect((await pixel(missing))[0]).toBeGreaterThan(220);
});

test('reports model failure and retains observed lights', async ({ page }) => {
  await setUp(page, true);
  await page.route(`${source}**`, (route) => route.fulfill({ status: 503 }));
  const instant = new Date('2026-03-21T06:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights unavailable; using available fallback.');
  await expect.poll(() => page.locator('#map-detail-layer').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0])).toBeGreaterThan(220);
});

test('does not present a different model year as 2025', async ({ page }) => {
  await setUp(page, true);
  let chunkRequests = 0;
  await page.route(`${source}**`, (route) => {
    const path = route.request().url().slice(source.length);
    const level = Number(path.split('/')[0]);
    if (!Number.isInteger(level) || !shapes[level]) return route.fulfill({ status: 404 });
    const time = path.includes('/time/');
    if (path.endsWith('/zarr.json')) return route.fulfill({ json: {
      zarr_format: 3, node_type: 'array', data_type: time ? 'int64' : 'float32',
      shape: time ? [1] : [1, ...shapes[level]],
      chunk_grid: { name: 'regular', configuration: { chunk_shape: time ? [1] : [1, 512, 512] } },
      chunk_key_encoding: { name: 'default', configuration: { separator: '/' } },
      fill_value: time ? 0 : 'NaN', codecs: [{ name: 'bytes', configuration: { endian: 'little' } }],
      dimension_names: time ? ['time'] : ['time', 'y', 'x'],
      attributes: time ? { units: 'days since 1970-01-01', calendar: 'proleptic_gregorian' } : {},
    } });
    if (path.endsWith('/time/c/0')) {
      const year = Buffer.alloc(8);
      year.writeBigInt64LE(19723n);
      return route.fulfill({ contentType: 'application/octet-stream', body: year });
    }
    if (path.includes('/me-DNB/c/')) chunkRequests++;
    return route.fulfill({ status: 404 });
  });
  const instant = new Date('2026-03-21T06:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(page.locator('#map-detail-status')).toContainText('Estimated night lights unavailable; using available fallback.');
  expect(chunkRequests).toBe(0);
});
