import { expect, test } from '@playwright/test';
import { GFS_FIELDS, type GfsField } from '../src/gfs-grib';
import { longitudeAtMapFraction, mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mockIss } from './fixtures';
import { fixtureFields, fixtureGrib } from './gfs-fixture';

const NOW = new Date('2026-12-23T02:00:00Z');
const CYCLE = new Date('2026-12-22T18:00:00Z');
const ARCHIVE = 'https://noaa-gfs-bdp-pds.s3.amazonaws.com';

test('weather is opt-in, uses the last available global analysis, wraps at the map edge, and survives offline reload', async ({ page, context }) => {
  await page.clock.setFixedTime(NOW);
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
  const seam = Math.round(longitudeAtMapFraction(0, solarPosition(NOW).longitude));
  const grids = fixtureFields([{ lat: 48, lon: seam }, { lat: -51, lon: 90 }]);
  for (const [longitude, speed] of [[10, 25], [30, 40], [50, 55], [70, 70]] as const) {
    for (let y = 87; y <= 93; y++) {
      for (let x = longitude - 3; x <= longitude + 3; x++) grids.eastWind[y * 360 + x] = speed / 1.943844492;
    }
  }
  const ranges = new Map<string, Buffer>();
  const inventory: string[] = [];
  let start = 0;
  for (const field of Object.keys(grids) as GfsField[]) {
    const message = Buffer.from(fixtureGrib(field, CYCLE, grids[field]));
    inventory.push(`${inventory.length + 1}:${start}:d=2026122218:${GFS_FIELDS[field].inventory}:anl:`);
    ranges.set(`bytes=${start}-${start + message.length - 1}`, message);
    start += message.length;
  }
  inventory.push(`5:${start}:d=2026122218:TMP:surface:anl:`);
  const seen: string[] = [];
  let fail = false;
  await page.route(`${ARCHIVE}/**`, async (route) => {
    const url = new URL(route.request().url());
    const range = route.request().headers().range;
    seen.push(range ?? url.pathname);
    if (fail) return route.fulfill({ status: 503 });
    if (!url.pathname.includes('/18/')) return route.fulfill({ status: 404 });
    if (url.pathname.endsWith('.idx')) return route.fulfill({ status: 200, body: inventory.join('\n') });
    const body = ranges.get(range);
    return route.fulfill(body ? { status: 206, body } : { status: 416 });
  });

  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const badge = page.locator('#weather-observation');
  const layer = page.locator('#weather-layer');
  await expect(badge).toBeHidden();
  expect(seen).toEqual([]);
  await page.keyboard.press('w');
  await expect(badge).toContainText('2026-12-22 18:00 UTC');
  await expect(badge).toHaveAttribute('data-stale', 'false');
  await expect(page.locator('#weather-status')).toContainText('2 selected lows');
  await expect(layer).toBeVisible();
  expect(seen.slice(0, 2)).toEqual([
    '/gfs.20261223/00/atmos/gfs.t00z.pgrb2.1p00.f000.idx',
    '/gfs.20261222/18/atmos/gfs.t18z.pgrb2.1p00.f000.idx',
  ]);
  expect(seen.slice(2).sort()).toEqual([...ranges.keys()].sort());
  const edgeInk = await layer.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    const y = Math.round(canvas.height * (90 - 48) / 180);
    return [0, canvas.width - 30].map((x) =>
      ctx.getImageData(x, y - 22, 30, 44).data.some((value, index) => index % 4 === 3 && value > 0));
  });
  expect(edgeInk).toEqual([true, true]);
  await expect(page.locator('#weather-legend')).toBeVisible();
  const samples = [10, 30, 50, 70, 90].map((lon) => mapFractionAtLongitude(lon, solarPosition(NOW).longitude));
  const colors = await layer.evaluate((canvas: HTMLCanvasElement, fractions) => {
    const ctx = canvas.getContext('2d')!;
    return fractions.map((x) => Array.from(ctx.getImageData(Math.floor(x * canvas.width), canvas.height / 2, 1, 1).data));
  }, samples);
  expect(colors[0][1]).toBeGreaterThan(colors[0][0]);
  expect(colors[1][0]).toBeGreaterThan(200);
  expect(colors[1][1]).toBeGreaterThan(180);
  expect(colors[2][0]).toBeGreaterThan(200);
  expect(colors[2][1]).toBeLessThan(160);
  expect(colors[3][0]).toBeGreaterThan(200);
  expect(colors[3][1]).toBeLessThan(80);
  expect(colors[4][3]).toBe(0);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Expected the weather screenshot');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const exported = await page.evaluate(async ({ base64, fraction }) => {
    const earth = document.querySelector<HTMLCanvasElement>('#earth')!;
    const x = Math.floor(fraction * earth.width), y = earth.height / 2;
    const gl = earth.getContext('webgl2')!;
    const surface = new Uint8Array(4);
    gl.readPixels(x, earth.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, surface);
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0); image.close();
    return { surface: Array.from(surface), pixel: Array.from(ctx.getImageData(x, y, 1, 1).data) };
  }, { base64: Buffer.concat(chunks).toString('base64'), fraction: samples[0] });
  for (let channel = 0; channel < 3; channel++) {
    const expected = exported.surface[channel] * (1 - colors[0][3] / 255) + colors[0][channel] * colors[0][3] / 255;
    expect(Math.abs(exported.pixel[channel] - expected)).toBeLessThanOrEqual(3);
  }

  fail = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toContainText('Refresh failed');
  await expect(badge).toHaveAttribute('data-stale', 'true');
  await expect(layer).toBeVisible();
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toHaveAttribute('data-stale', 'false');
  await page.clock.setFixedTime(new Date('2026-12-23T06:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(badge).toHaveAttribute('data-stale', 'true');
  await expect(badge).not.toContainText('Refresh failed');

  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(badge).toContainText('2026-12-22 18:00 UTC · Stale · Offline');
  await expect(layer).toBeVisible();
  const offlineSamples = [10, 30, 50, 70, 90].map((lon) =>
    mapFractionAtLongitude(lon, solarPosition(new Date('2026-12-23T06:00:00Z')).longitude));
  await expect.poll(() => layer.evaluate((canvas: HTMLCanvasElement, fractions) => {
    const ctx = canvas.getContext('2d')!;
    return fractions.map((x) => Array.from(ctx.getImageData(Math.floor(x * canvas.width), canvas.height / 2, 1, 1).data));
  }, offlineSamples)).toEqual(colors);
  await page.keyboard.press('w');
  await expect(layer).toBeHidden();
  await expect(badge).toBeHidden();
  await expect(page.locator('#weather-legend')).toBeHidden();
  await expect(page.getByRole('radio', { name: 'None' })).toBeChecked();
  await page.getByRole('radio', { name: 'Wind' }).check();
  await expect(layer).toBeVisible();
  await page.getByRole('radio', { name: 'Storms' }).check();
  await expect(layer).toBeHidden();
  await expect(page.getByRole('radio', { name: 'Wind' })).not.toBeChecked();
});
