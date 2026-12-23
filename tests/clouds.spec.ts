import { expect, test, type Page } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mockIss } from './fixtures';

const SERVICE = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi';
const PALETTE = 'https://gibs.earthdata.nasa.gov/colormaps/v1.3/MODIS_Cloud_Fraction.xml';
const INSTANT = new Date('2026-12-23T02:00:00Z');
const palette = `<ColorMaps><ColorMap><Entries>
  <ColorMapEntry rgb="255,0,5" value="100" />
  <ColorMapEntry rgb="0,220,0" value="50" />
  <ColorMapEntry rgb="102,0,119" value="0" />
</Entries></ColorMap></ColorMaps>`;

function metadata(last = '2026-12-23') {
  return `<WMS_Capabilities xmlns="http://www.opengis.net/wms"><Capability><Layer><Layer>
    <Name>MODIS_Aqua_Cloud_Fraction_Day</Name>
    <Dimension name="time" default="${last}">2026-12-20/2026-12-20/P1D,2026-12-22/${last}/P1D</Dimension>
  </Layer></Layer></Capability></WMS_Capabilities>`;
}

async function fixture(page: Page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'rgb(255,0,5)';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = 'rgb(0,220,0)';
    ctx.fillRect(512, 0, 512, 1024);
    ctx.fillStyle = 'rgb(102,0,119)';
    ctx.fillRect(1024, 0, 512, 1024);
    return canvas.toDataURL().split(',')[1];
  });
  return Buffer.from(png, 'base64');
}

async function enable(page: Page) {
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.keyboard.press('c');
  await expect(page.locator('#cloud-observation')).toContainText('observed 2026-12-22 UTC');
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(INSTANT);
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
  await page.route(PALETTE, (route) => route.fulfill({ contentType: 'text/xml', body: palette }));
});

test('clouds are opt-in, observation-dated, north-up, projected, and included in exports', async ({ page }) => {
  const png = await fixture(page);
  await page.setViewportSize({ width: 3840, height: 2160 });
  const requests: URL[] = [];
  await page.route(`${SERVICE}?*`, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    return url.searchParams.get('REQUEST') === 'GetCapabilities'
      ? route.fulfill({ contentType: 'text/xml', body: metadata() })
      : route.fulfill({ contentType: 'image/png', body: png });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  expect(requests).toHaveLength(0);
  await expect(page.locator('#cloud-observation')).toBeHidden();
  await expect(page.locator('#cloud-layer')).toBeHidden();
  await page.keyboard.press('c');
  const badge = page.locator('#cloud-observation');
  await expect(badge).toContainText('observed 2026-12-22 UTC (daily composite; times vary)');
  await expect(badge).toHaveAttribute('data-stale', 'false');
  await expect(page.locator('#cloud-layer')).toBeVisible();
  const mapRequest = requests.find((url) => url.searchParams.get('REQUEST') === 'GetMap')!;
  expect(mapRequest.searchParams.get('TIME')).toBe('2026-12-22');
  expect(mapRequest.searchParams.get('BBOX')).toBe('-90,-180,90,180');
  const samples = [-135, -45, 45, 135].map((longitude) =>
    mapFractionAtLongitude(longitude, solarPosition(INSTANT).longitude));
  const alphas = await page.locator('#cloud-layer').evaluate((canvas: HTMLCanvasElement, fractions) => {
    const ctx = canvas.getContext('2d')!;
    return [...fractions.map((x) => ctx.getImageData(Math.floor(x * canvas.width), canvas.height / 4, 1, 1).data[3]),
      ctx.getImageData(Math.floor(fractions[0] * canvas.width), canvas.height * 3 / 4, 1, 1).data[3]];
  }, samples);
  // Both observed cloud bands are on the night side at this instant; missing/clear data stays transparent.
  expect(alphas[0]).toBeGreaterThan(0);
  expect(alphas[0]).toBeLessThan(30);
  expect(alphas[1]).toBeGreaterThan(0);
  expect(alphas[1]).toBeLessThanOrEqual(70);
  expect(alphas.slice(2)).toEqual([0, 0, 0]);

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
  await expect(badge).toContainText('observed 2026-12-22 UTC');
  expect(requests.filter((url) => url.searchParams.get('REQUEST') === 'GetMap')).toHaveLength(1);
  await page.keyboard.press('c');
  await expect(badge).toBeHidden();
  await expect(page.locator('#cloud-layer')).toBeHidden();
});

test('failed and empty refreshes retain the dated image as stale, then recover', async ({ page }) => {
  const png = await fixture(page);
  const empty = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    return canvas.toDataURL().split(',')[1];
  });
  let mode: 'good' | 'failed' | 'empty' = 'good';
  await page.route(`${SERVICE}?*`, (route) => {
    if (mode === 'failed') return route.abort();
    const url = new URL(route.request().url());
    return url.searchParams.get('REQUEST') === 'GetCapabilities'
      ? route.fulfill({ contentType: 'text/xml', body: metadata('2026-12-24') })
      : route.fulfill({ contentType: 'image/png', body: mode === 'empty' ? Buffer.from(empty, 'base64') : png });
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
  await expect(badge).toContainText('observed 2026-12-22 UTC');
  mode = 'good';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toContainText('observed 2026-12-23 UTC');
  await expect(badge).toHaveAttribute('data-stale', 'false');
});

test('old advertised observations are stale even after a successful online refresh', async ({ page }) => {
  const png = await fixture(page);
  await page.clock.setFixedTime(new Date('2026-12-25T02:00:00Z'));
  await page.route(`${SERVICE}?*`, (route) =>
    new URL(route.request().url()).searchParams.get('REQUEST') === 'GetCapabilities'
      ? route.fulfill({ contentType: 'text/xml', body: metadata('2026-12-22') })
      : route.fulfill({ contentType: 'image/png', body: png }));
  await enable(page);
  await expect(page.locator('#cloud-observation')).toHaveAttribute('data-stale', 'true');
  await expect(page.locator('#cloud-observation')).not.toContainText('Refresh failed');
});

test('the last cloud observation survives an offline reload on the Canvas 2D fallback', async ({ page, context }) => {
  await page.addInitScript(
    "const original = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...options) { return type === 'webgl2' ? null : original.call(this, type, ...options); };",
  );
  const png = await fixture(page);
  await page.route(`${SERVICE}?*`, (route) =>
    new URL(route.request().url()).searchParams.get('REQUEST') === 'GetCapabilities'
      ? route.fulfill({ contentType: 'text/xml', body: metadata() })
      : route.fulfill({ contentType: 'image/png', body: png }));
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
  await expect(badge).toContainText('observed 2026-12-22 UTC');
  await expect(badge).toContainText('Stale');
  await expect(badge).toContainText('Offline');
  await expect(page.locator('#cloud-layer')).toBeVisible();
  await expect(page.locator('#error')).toBeHidden();
});

test('missing observations are explicit and a disabled request cannot reveal clouds later', async ({ page }) => {
  let release: (() => void) | undefined;
  await page.route(`${SERVICE}?*`, async (route) => {
    await new Promise<void>((resolve) => { release = resolve; });
    await route.fulfill({ contentType: 'text/xml', body: '<invalid />' });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.keyboard.press('c');
  await expect.poll(() => Boolean(release)).toBe(true);
  await page.keyboard.press('c');
  release!();
  await expect(page.locator('#cloud-layer')).toBeHidden();
  await expect(page.locator('#cloud-observation')).toBeHidden();
  await page.unroute(`${SERVICE}?*`);
  await page.route(`${SERVICE}?*`, (route) =>
    route.fulfill({ contentType: 'text/xml', body: '<invalid />' }));
  await page.keyboard.press('c');
  await expect(page.locator('#cloud-observation')).toContainText('Satellite clouds unavailable; retrying');
  await expect(page.locator('#cloud-layer')).toBeHidden();
});
