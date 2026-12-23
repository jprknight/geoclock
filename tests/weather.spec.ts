import { expect, test } from '@playwright/test';
import { GFS_FIELDS, type GfsField } from '../src/gfs-grib';
import { longitudeAtMapFraction, solarPosition } from '../src/solar';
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
  await page.keyboard.press('w');
  await expect(layer).toBeHidden();
  await expect(badge).toBeHidden();
});
