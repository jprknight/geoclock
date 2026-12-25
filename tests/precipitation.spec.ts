import { expect, test } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mapPosition, regionView } from '../src/map-view';
import { blueMarbleTiles, closeSettings, mockIss, openSettings } from './fixtures';
import { florida, northAmerica, snap, unitedStates, zoomOut } from './geographic-helpers';

const NOW = new Date('2026-12-24T01:30:00Z');
const FRAME = '2026-12-23T19:30:00Z';
const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best';
const LAYER = 'IMERG_Precipitation_Rate_30min/default';
const NOAA = 'https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer';
const CANADA = 'https://geo.weather.gc.ca/geomet';

test('precipitation is opt-in, plays recent frames, and keeps only the latest for offline reload', async ({ page, context }) => {
  await page.clock.setFixedTime(NOW);
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/**', (route) => route.fulfill({ json: { events: [] } }));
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
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));

  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const radio = page.locator('#precipitation-toggle');
  const canvas = page.locator('#precipitation-layer');
  const badge = page.locator('#precipitation-observation');
  const legend = page.locator('#precipitation-legend');
  await expect(page.locator('#storms-toggle')).toBeChecked();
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

  await openSettings(page);
  await radio.check();
  await closeSettings(page);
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

  await page.mouse.move(box.x + mapFractionAtLongitude(14.5, center) * box.width, box.y + (101 / 180) * box.height);
  await page.mouse.wheel(0, -120);
  const selectedPoint = mapPosition(regionView(14.5, 1, 2.4), 14.5, -11);
  const selectedAlpha = () => canvas.evaluate((layer: HTMLCanvasElement, point) =>
    layer.getContext('2d')!.getImageData(Math.floor(layer.width * point.x), Math.floor(layer.height * point.y), 1, 1).data[3], selectedPoint);
  await expect.poll(selectedAlpha).toBe(255);
  await zoomOut(page);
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
  await openSettings(page);
  await page.getByRole('radio', { name: 'None' }).check();
  await expect(badge).toBeHidden();
});

test('US country and Florida views show fresh radar in place of IMERG, with an explicit fallback', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    weatherOverlay: 'none', lights: false, autoHide: false, brightness: 0.1, cities: false, iss: false,
  })));
  const blank = await page.evaluate(() => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    return tile.toDataURL().split(',')[1];
  });

  await page.route(`${GIBS}/**`, (route) => route.request().url().endsWith('.xml')
    ? route.fulfill({ contentType: 'application/xml', body: `<Domains><DimensionDomain><Domain>${FRAME}</Domain></DimensionDomain></Domains>` })
    : route.fulfill({ contentType: 'image/png', body: Buffer.from(blank, 'base64') }));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));

  const echo = { lon: -81.65, lat: 28.5 };
  const scan = Date.parse('2026-12-24T01:24:10Z');
  let scanTime = scan;
  const queries: string[] = [];
  const exports: { center: number; span: number; raster: unknown }[] = [];
  await page.route(`${NOAA}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/query')) {
      queries.push(url.searchParams.get('where') ?? '');
      return route.fulfill({ json: { features: [{ attributes: { objectid: 42, idp_validtime: scanTime } }] } });
    }
    const [west, south, east, north] = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
    const [width, height] = (url.searchParams.get('size') ?? '').split(',').map(Number);
    exports.push({ center: (west + east) / 2, span: east - west, raster: JSON.parse(url.searchParams.get('mosaicRule') ?? 'null') });
    const tile = await page.evaluate(({ width, height, x, y }) => {
      const image = document.createElement('canvas');
      image.width = width;
      image.height = height;
      const ctx = image.getContext('2d')!;
      ctx.fillStyle = '#5eadcf';
      ctx.fillRect(Math.round(x * width) - 8, Math.round(y * height) - 8, 16, 16);
      return image.toDataURL().split(',')[1];
    }, { width, height, x: (echo.lon - west) / (east - west), y: (north - echo.lat) / (north - south) });
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(tile, 'base64') });
  });

  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(NOW).longitude, latitude: 0, zoom: 1 }, echo.lon, echo.lat, 'North America');
  await expect(page.locator('#map-stage.region-view')).toBeVisible();
  await snap(page, northAmerica, echo.lon, echo.lat, 'United States of America');
  expect(queries).toHaveLength(0);
  const badge = page.locator('#precipitation-observation');
  const radar = page.getByRole('group', { name: /radar reflectivity/i });
  const imerg = page.locator('#precipitation-legend');
  const canvas = page.locator('#precipitation-layer');
  const echoAt = (view: ReturnType<typeof regionView>) => canvas.evaluate((layer: HTMLCanvasElement, { x, y }) =>
    Array.from(layer.getContext('2d')!.getImageData(Math.floor(x * layer.width), Math.floor(y * layer.height), 1, 1).data),
  mapPosition(view, echo.lon, echo.lat));

  await openSettings(page);
  await page.getByRole('radio', { name: 'Precipitation' }).check();
  await closeSettings(page);
  await expect(badge).toHaveText('NOAA radar scan: 2026-12-24 01:24 UTC');
  await expect(radar).toBeVisible();
  await expect(imerg).toBeHidden();
  await expect.poll(() => echoAt(unitedStates)).toEqual([94, 173, 207, 255]);

  await snap(page, unitedStates, echo.lon, echo.lat, 'Florida, United States of America');
  await expect.poll(() => exports.length).toBe(2);
  await expect(badge).toHaveText('NOAA radar scan: 2026-12-24 01:24 UTC');
  await expect.poll(() => echoAt(florida)).toEqual([94, 173, 207, 255]);
  expect(queries.every((where) => where.includes('CONUS'))).toBe(true);
  expect(exports[1].center).toBeCloseTo(florida.longitude, 2);
  expect(exports[1].span).toBeLessThan(exports[0].span);
  expect(exports[1].raster).toEqual({ mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: [42] });

  scanTime = scan - 40 * 60_000;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toHaveText('NOAA radar unavailable · NASA IMERG estimate: 2026-12-23 19:30 UTC');
  await expect(imerg).toBeVisible();
  await expect(radar).toBeHidden();
  expect(exports).toHaveLength(2);

  const beforeZoomOut = queries.length;
  await zoomOut(page);
  await expect.poll(() => queries.length).toBeGreaterThan(beforeZoomOut);
  await expect(badge).toContainText('NOAA radar unavailable');
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the country map');
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .85, { steps: 4 });
  await page.mouse.up();
  await expect(badge).toHaveText('NASA IMERG estimate: 2026-12-23 19:30 UTC');

  await page.keyboard.press('Escape');
  await expect(badge).toHaveText('NASA IMERG estimate: 2026-12-23 19:30 UTC');
  const catalogRequests = queries.length;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(queries).toHaveLength(catalogRequests);
});

test('Canadian radar uses a timestamp-locked precipitation type and falls back when stale', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    weatherOverlay: 'none', lights: false, autoHide: false, brightness: 0.1, cities: false, iss: false,
  })));
  const png = await page.evaluate(() => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 512;
    return tile.toDataURL().split(',')[1];
  });
  await page.route(`${GIBS}/**`, (route) => route.request().url().endsWith('.xml')
    ? route.fulfill({ contentType: 'application/xml', body: `<Domains><DimensionDomain><Domain>${FRAME}</Domain></DimensionDomain></Domains>` })
    : route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  let time = '2026-12-24T01:24:00Z';
  const maps: URL[] = [];
  await page.route(`${CANADA}?**`, async (route) => {
    const url = new URL(route.request().url());
    const request = url.searchParams.get('request');
    if (request === 'GetCapabilities') {
      return route.fulfill({ contentType: 'text/xml', body: `<WMS_Capabilities xmlns="http://www.opengis.net/wms"><Capability><Layer>
        <Layer><Name>Radar_1km_SfcPrecipType</Name><Dimension name="time" default="${time}">${time}</Dimension></Layer>
        </Layer></Capability></WMS_Capabilities>` });
    }
    if (request === 'GetMap') {
      maps.push(url);
      const body = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 1280; canvas.height = 640;
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#00ff00'; context.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL().split(',')[1];
      });
      return route.fulfill({ contentType: 'image/png', body: Buffer.from(body, 'base64') });
    }
    return route.fulfill({ status: 404 });
  });

  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(NOW).longitude, latitude: 0, zoom: 1 }, -110, 55, 'North America');
  await snap(page, northAmerica, -110, 55, 'Canada');
  await openSettings(page);
  await page.getByRole('radio', { name: 'Precipitation' }).check();
  await closeSettings(page);
  const badge = page.locator('#precipitation-observation');
  await expect(badge).toHaveText('ECCC radar + model: 2026-12-24 01:24 UTC');
  await expect(page.locator('#canada-radar-legend')).toBeVisible();
  await expect(page.locator('#precipitation-legend')).toBeHidden();
  expect(maps).toHaveLength(1);
  expect(maps[0].searchParams.get('time')).toBe(time);
  expect(maps[0].searchParams.get('srs')).toBe('EPSG:4326');
  await expect.poll(() => page.locator('#precipitation-layer').evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data))).toEqual([0, 255, 0, 255]);

  time = '2026-12-24T00:00:00Z';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(badge).toHaveText('ECCC radar unavailable · NASA IMERG estimate: 2026-12-23 19:30 UTC');
  await expect(page.locator('#canada-radar-legend')).toBeHidden();
  await expect(page.locator('#precipitation-legend')).toBeVisible();
  expect(maps).toHaveLength(1);
});
