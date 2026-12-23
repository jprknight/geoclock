import { expect, test, type Page } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mockIss } from './fixtures';

const SERVICE = 'https://satcorps.larc.nasa.gov/api/zarr/datasets/gcc_geo_leo_spatial/wms';
const FRESHNESS = 'https://satcorps.larc.nasa.gov/api/zarr/api/datastores/gcc_geo_leo/freshness';
const INSTANT = new Date('2026-12-23T02:00:00Z');
function metadata(time = '2026-12-23T01:00:00Z') {
  return { status: 'ready', latest_spatial_data_time: time };
}

async function fixture(page: Page) {
  const pngs = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillRect(256, 0, 256, 512);
    ctx.fillStyle = 'rgb(144,238,144)';
    ctx.fillRect(512, 0, 256, 512);
    ctx.fillStyle = '#fff';
    ctx.fillRect(512, 0, 128, 512);
    const mask = canvas.toDataURL().split(',')[1];
    ctx.clearRect(0, 0, 1024, 512);
    ctx.fillStyle = 'rgb(40,40,40)';
    ctx.fillRect(0, 0, 256, 512);
    ctx.fillStyle = 'rgb(120,120,120)';
    ctx.fillRect(256, 0, 256, 512);
    ctx.fillStyle = 'rgb(240,240,240)';
    ctx.fillRect(512, 0, 512, 512);
    return { mask, thermal: canvas.toDataURL().split(',')[1] };
  });
  return { mask: Buffer.from(pngs.mask, 'base64'), thermal: Buffer.from(pngs.thermal, 'base64') };
}

async function enable(page: Page) {
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.keyboard.press('c');
  await expect(page.locator('#cloud-observation')).toContainText('2026-12-23 01:00 UTC composite');
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(INSTANT);
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
});

test('clouds are opt-in, observation-dated, north-up, projected, and included in exports', async ({ page }) => {
  const png = await fixture(page);
  await page.setViewportSize({ width: 3840, height: 2160 });
  const requests: URL[] = [];
  await page.route(FRESHNESS, (route) => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({ json: metadata() });
  });
  await page.route(`${SERVICE}?*`, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    return route.fulfill({ contentType: 'image/png',
      body: url.searchParams.get('LAYERS') === 'cloud_mask' ? png.mask : png.thermal });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  expect(requests).toHaveLength(0);
  await expect(page.locator('#cloud-observation')).toBeHidden();
  await expect(page.locator('#cloud-layer')).toBeHidden();
  await page.keyboard.press('c');
  const badge = page.locator('#cloud-observation');
  await expect(badge).toContainText('2026-12-23 01:00 UTC composite (observation times vary)');
  await expect(badge).toHaveAttribute('data-stale', 'false');
  await expect(page.locator('#cloud-layer')).toBeVisible();
  const mapRequest = requests.find((url) => url.searchParams.get('REQUEST') === 'GetMap')!;
  expect(mapRequest.searchParams.get('TIME')).toBe('2026-12-23T01:00:00.000Z');
  expect(mapRequest.searchParams.get('BBOX')).toBe('-180,-90,180,90');
  const maps = requests.filter((url) => url.searchParams.get('REQUEST') === 'GetMap');
  expect(maps.map((url) => url.searchParams.get('LAYERS')).sort()).toEqual(['BT_10.8um', 'cloud_mask']);
  expect(maps.every((url) => url.searchParams.get('TIME') === '2026-12-23T01:00:00.000Z'
    && url.searchParams.get('CRS') === 'CRS:84' && url.searchParams.get('BBOX') === '-180,-90,180,90')).toBe(true);
  const samples = [-135, -45, 45, 135].map((longitude) =>
    mapFractionAtLongitude(longitude, solarPosition(INSTANT).longitude));
  const warm = mapFractionAtLongitude(22.5, solarPosition(INSTANT).longitude);
  const alphas = await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement, fractions) => {
    const ctx = canvas.getContext('2d')!;
    return [...fractions.map((x) => ctx.getImageData(Math.floor(x * canvas.width), canvas.height / 4, 1, 1).data[3]),
      ctx.getImageData(Math.floor(fractions[0] * canvas.width), canvas.height * 3 / 4, 1, 1).data[3]];
  }, samples);
  // Both observed cloud bands are on the night side at this instant; missing/clear data stays transparent.
  expect(alphas[0]).toBeGreaterThan(0);
  expect(alphas[0]).toBeLessThan(100);
  expect(alphas[1]).toBeGreaterThan(0);
  expect(alphas[1]).toBeLessThanOrEqual(70);
  expect(alphas.slice(2)).toEqual([0, 0, 0]);
  expect(await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement, x) =>
    canvas.getContext('2d')!.getImageData(Math.floor(x * canvas.width), canvas.height / 4, 1, 1).data[3], warm)).toBe(0);

  const dimensions = await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement) =>
    ({ width: canvas.width, height: canvas.height }));
  expect(dimensions).toEqual(await page.locator('#earth').evaluate((canvas: HTMLCanvasElement) =>
    ({ width: canvas.width, height: canvas.height })));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Expected the cloud-layer screenshot');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const cloudPixel = await page.evaluate(async ({ base64, x, y }) => {
    const earth = document.querySelector<HTMLCanvasElement>('#earth')!;
    const gl = earth.getContext('webgl2')!;
    const surface = new Uint8Array(4);
    gl.readPixels(x, earth.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, surface);
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    image.close();
    return { exported: Array.from(ctx.getImageData(x, y, 1, 1).data), surface: Array.from(surface) };
  }, {
    base64: Buffer.concat(chunks).toString('base64'),
    x: Math.floor(samples[0] * dimensions.width), y: dimensions.height / 4,
  });
  for (let channel = 0; channel < 3; channel++) {
    const expected = cloudPixel.surface[channel] * (1 - alphas[0] / 255) + alphas[0];
    expect(Math.abs(cloudPixel.exported[channel] - expected)).toBeLessThanOrEqual(2);
  }

  await page.reload();
  await expect(badge).toContainText('2026-12-23 01:00 UTC composite');
  expect(requests.filter((url) => url.searchParams.get('REQUEST') === 'GetMap')).toHaveLength(2);
  await page.keyboard.press('c');
  await expect(badge).toBeHidden();
  await expect(page.locator('#cloud-layer')).toBeHidden();
});

test('failed and empty refreshes retain the dated image as stale, then recover', async ({ page }) => {
  const png = await fixture(page);
  const empty = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    return canvas.toDataURL().split(',')[1];
  });
  let mode: 'good' | 'failed' | 'empty' = 'good';
  await page.route(FRESHNESS, (route) => {
    if (mode === 'failed') return route.abort();
    return route.fulfill({ json: metadata(mode === 'good' ? '2026-12-23T01:00:00Z' : '2026-12-24T01:00:00Z') });
  });
  await page.route(`${SERVICE}?*`, (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: mode === 'empty' ? Buffer.from(empty, 'base64')
      : url.searchParams.get('LAYERS') === 'cloud_mask' ? png.mask : png.thermal });
  });
  await enable(page);
  const previous = await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  mode = 'failed';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const badge = page.locator('#cloud-observation');
  await expect(badge).toContainText('Refresh failed; showing last image');
  await expect(badge).toHaveAttribute('data-stale', 'true');
  expect(await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())).toBe(previous);
  mode = 'good';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toHaveAttribute('data-stale', 'false');
  mode = 'empty';
  await page.clock.setFixedTime(new Date('2026-12-24T02:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toContainText('Refresh failed; showing last image');
  await expect(badge).toContainText('2026-12-23 01:00 UTC composite');
  mode = 'good';
  await page.unroute(FRESHNESS);
  await page.route(FRESHNESS, (route) => route.fulfill({ json: metadata('2026-12-24T01:00:00Z') }));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toContainText('2026-12-24 01:00 UTC composite');
  await expect(badge).toHaveAttribute('data-stale', 'false');
});

test('old advertised observations are stale even after a successful online refresh', async ({ page }) => {
  const png = await fixture(page);
  await page.clock.setFixedTime(new Date('2026-12-25T02:00:00Z'));
  await page.route(FRESHNESS, (route) => route.fulfill({ json: metadata() }));
  await page.route(`${SERVICE}?*`, (route) => route.fulfill({ contentType: 'image/png',
    body: new URL(route.request().url()).searchParams.get('LAYERS') === 'cloud_mask' ? png.mask : png.thermal }));
  await enable(page);
  await expect(page.locator('#cloud-observation')).toHaveAttribute('data-stale', 'true');
  await expect(page.locator('#cloud-observation')).not.toContainText('Refresh failed');
});

test('invalid cloud masks and missing infrared data cannot replace the last good frame', async ({ page }) => {
  const png = await fixture(page);
  const invalid = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const empty = canvas.toDataURL().split(',')[1];
    ctx.fillStyle = '#f00';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return { empty, mask: canvas.toDataURL().split(',')[1] };
  });
  let mode: 'good' | 'mask' | 'infrared' = 'good';
  await page.route(FRESHNESS, (route) => route.fulfill({ json: metadata(mode === 'good'
    ? '2026-12-23T01:00:00Z' : '2026-12-23T02:00:00Z') }));
  await page.route(`${SERVICE}?*`, (route) => {
    const mask = new URL(route.request().url()).searchParams.get('LAYERS') === 'cloud_mask';
    const body = mode === 'mask' && mask ? Buffer.from(invalid.mask, 'base64')
      : mode === 'infrared' && !mask ? Buffer.from(invalid.empty, 'base64')
        : mask ? png.mask : png.thermal;
    return route.fulfill({ contentType: 'image/png', body });
  });
  await enable(page);
  const badge = page.locator('#cloud-observation');
  for (const invalidMode of ['mask', 'infrared'] as const) {
    mode = invalidMode;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(badge).toContainText('Refresh failed; showing last image');
    await expect(badge).toContainText('2026-12-23 01:00 UTC composite');
    mode = 'good';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(badge).not.toContainText('Refresh failed');
  }
});

test('the last cloud observation survives an offline reload on the Canvas 2D fallback', async ({ page, context }) => {
  await page.addInitScript(
    "const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...options) { return type === 'webgl2' ? null : original.call(this, type, ...options); };",
  );
  const png = await fixture(page);
  await page.route(FRESHNESS, (route) => route.fulfill({ json: metadata() }));
  await page.route(`${SERVICE}?*`, (route) => route.fulfill({ contentType: 'image/png',
    body: new URL(route.request().url()).searchParams.get('LAYERS') === 'cloud_mask' ? png.mask : png.thermal }));
  await enable(page);
  await expect(page.locator('#render-quality')).toContainText('Canvas 2D');
  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  const badge = page.locator('#cloud-observation');
  await expect(badge).toContainText('2026-12-23 01:00 UTC composite');
  await expect(badge).toContainText('Stale');
  await expect(badge).toContainText('Offline');
  await expect(page.locator('#cloud-layer')).toBeVisible();
  await expect(page.locator('#error')).toBeHidden();
});

test('missing observations are explicit and a disabled request cannot reveal clouds later', async ({ page }) => {
  let release: (() => void) | undefined;
  await page.route(FRESHNESS, async (route) => {
    await new Promise<void>((resolve) => { release = resolve; });
    await route.fulfill({ json: {} });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.keyboard.press('c');
  await expect.poll(() => Boolean(release)).toBe(true);
  await page.keyboard.press('c');
  release!();
  await expect(page.locator('#cloud-layer')).toBeHidden();
  await expect(page.locator('#cloud-observation')).toBeHidden();
  await page.unroute(FRESHNESS);
  await page.route(FRESHNESS, (route) => route.fulfill({ json: {} }));
  await page.keyboard.press('c');
  await expect(page.locator('#cloud-observation')).toContainText('Satellite clouds unavailable; retrying');
  await expect(page.locator('#cloud-layer')).toBeHidden();
});
