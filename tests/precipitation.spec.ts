import { expect, test } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mapPosition, regionView } from '../src/map-view';
import { mockIss } from './fixtures';

const NOW = new Date('2026-12-24T01:30:00Z');
const FRAME = '2026-12-23T19:30:00Z';
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const LAYER = 'IMERG_Precipitation_Rate_30min/default';

test('precipitation is opt-in, plays recent frames, and keeps only the latest for offline reload', async ({ page, context }) => {
  await page.clock.setFixedTime(NOW);
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/**', (route) => route.fulfill({ json: { events: [] } }));
  await page.route('https://gibs.earthdata.nasa.gov/wmts/epsg3857/**', (route) => route.fulfill({ status: 404 }));
  const png = await page.evaluate(() => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    const context = tile.getContext('2d')!;
    context.fillStyle = '#e70000';
    context.fillRect(160, 105, 50, 50);
    context.fillRect(220, 220, 292, 292);
    const marks = tile.toDataURL().split(',')[1];
    context.clearRect(0, 0, 512, 512);
    return [marks, tile.toDataURL().split(',')[1]];
  });
  const tiles = new Set<string>();
  let domains = 0;
  let empty = false;
  await page.route(`${GIBS}/**`, async (route) => {
    const path = route.request().url().slice(GIBS.length);
    if (path.endsWith('.xml')) {
      domains++;
      return route.fulfill({ contentType: 'application/xml', body: `<Domains><DimensionDomain>
        <Domain>${empty ? '' : `2026-12-23/${FRAME}/PT30M`}</Domain>
        </DimensionDomain></Domains>` });
    }
    tiles.add(path);
    const marked = path.endsWith('/2/4.png') || path.endsWith('/1/2.png');
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(marked ? png[0] : png[1], 'base64') });
  });

  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const radio = page.getByRole('radio', { name: 'Precipitation' });
  const canvas = page.locator('#precipitation-layer');
  const badge = page.locator('#precipitation-observation');
  const legend = page.locator('#precipitation-legend');
  await expect(page.getByRole('radio', { name: 'Storms' })).toBeChecked();
  await expect(badge).toBeHidden();
  expect(domains).toBe(0);

  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the world map');
  const dryPixel = { x: Math.floor(box.x + .55 * box.width), y: Math.floor(box.y + .35 * box.height), width: 1, height: 1 };
  async function dryBasemapBrightness() {
    const png = await page.screenshot({ clip: dryPixel, scale: 'css' });
    return page.evaluate(async (base64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const sample = document.createElement('canvas').getContext('2d')!;
      sample.drawImage(image, 0, 0);
      const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
      return r + g + b;
    }, png.toString('base64'));
  }
  const normalBrightness = await dryBasemapBrightness();

  await radio.check();
  await expect(badge).toContainText('2026-12-23 19:30 UTC');
  await expect(legend).toBeVisible();
  await expect(canvas).toBeVisible();
  const precipitationBrightness = await dryBasemapBrightness();
  expect(precipitationBrightness).toBeLessThan(normalBrightness);
  expect(precipitationBrightness).toBeGreaterThan(0);
  expect([...tiles].sort()).toEqual(Array.from({ length: 15 }, (_, i) =>
    `/${LAYER}/${FRAME}/2km/2/${Math.floor(i / 5)}/${i % 5}.png`).sort());

  const center = solarPosition(NOW).longitude;
  const points = [[172, -89], [160, -89], [179, -89], [-179, -89]].map(([lon, lat]) =>
    [mapFractionAtLongitude(lon, center), (90 - lat) / 180]);
  await expect.poll(() => canvas.evaluate((layer: HTMLCanvasElement, fractions) => {
    const ctx = layer.getContext('2d')!;
    return fractions.map(([x, y]) =>
      ctx.getImageData(Math.floor(x * layer.width), Math.floor(y * layer.height), 1, 1).data[3]);
  }, points)).toEqual([255, 0, 0, 0]);

  await page.keyboard.down('Control');
  await page.mouse.dblclick(box.x + mapFractionAtLongitude(14.5, center) * box.width, box.y + (101 / 180) * box.height);
  await page.keyboard.up('Control');
  const selectedPoint = mapPosition(regionView(14.5, 1, 2.4), 14.5, -11);
  const selectedAlpha = () => canvas.evaluate((layer: HTMLCanvasElement, point) =>
    layer.getContext('2d')!.getImageData(Math.floor(layer.width * point.x), Math.floor(layer.height * point.y), 1, 1).data[3], selectedPoint);
  await expect.poll(selectedAlpha).toBe(255);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(selectedAlpha).toBe(0);

  const play = page.getByRole('button', { name: 'Play recent rain and snow' });
  await expect(play).toBeVisible();
  await play.click();
  await expect(badge).toContainText('2026-12-23 17:30 UTC');
  await expect(badge).toContainText('2026-12-23 18:30 UTC');
  await expect(badge).toContainText('2026-12-23 19:30 UTC');
  await expect(play).toBeVisible();
  expect(tiles.size).toBe(45);

  empty = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toContainText('Stale · Refresh failed');
  await expect(canvas).toBeVisible();

  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(radio).toBeChecked();
  await expect(badge).toContainText('2026-12-23 19:30 UTC · Stale · Offline');
  await expect(canvas).toBeVisible();
  await expect(play).toBeHidden();

  await page.clock.setFixedTime(new Date('2026-12-24T19:31:00Z'));
  await page.reload();
  await expect(badge).toContainText('Precipitation unavailable offline');
  await expect(canvas).toBeHidden();
  await expect(legend).toBeHidden();
  await page.getByRole('radio', { name: 'None' }).check();
  await expect(badge).toBeHidden();
});
