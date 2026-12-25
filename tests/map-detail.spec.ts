import { expect, test } from '@playwright/test';
import { mapPosition, regionView } from '../src/map-view';
import { solarPosition } from '../src/solar';
import { blueMarbleTiles, closeSettings, nightLightTiles, openSettings } from './fixtures';
import { florida, northAmerica, snap, unitedStates, zoomOut } from './geographic-helpers';

test.use({ serviceWorkers: 'block' });

test('ocean relief stays enabled from world to state zoom and leaves land pixels alone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, oceanRelief: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#020514';
    ctx.fillRect(0, 0, 512, 512);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const body = Buffer.from(image, 'base64');
  await page.route(blueMarbleTiles, (route) => route.fulfill({ contentType: 'image/png', body }));
  await page.route(/\/textures\/\d{2}\.jpg$/, (route) => route.fulfill({ contentType: 'image/png', body }));
  const instant = new Date('2026-03-20T18:00:00Z');
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  const gulf = [-85.2, 24.9] as const;
  const shelf = [-83.3, 27.5] as const;
  const land = [-81.65, 28.5] as const;
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.locator('#about-toggle').click();
  await expect(page.getByRole('checkbox', { name: /ocean.floor relief/i })).toHaveCount(0);
  await page.locator('#about-close').click();

  const pixel = (layer: string, view: ReturnType<typeof regionView>, point: readonly [number, number]) =>
    page.locator(layer).evaluate((canvas: HTMLCanvasElement, { x, y }) => {
      const column = Math.floor(x * canvas.width), row = Math.floor(y * canvas.height);
      const gl = canvas.id === 'earth' ? canvas.getContext('webgl2') : null;
      if (gl) {
        const rgba = new Uint8Array(4);
        gl.readPixels(column, canvas.height - 1 - row, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
        return Array.from(rgba);
      }
      return Array.from(canvas.getContext('2d')!.getImageData(column, row, 1, 1).data);
    }, mapPosition(view, ...point));

  expect((await pixel('#earth', world, gulf))[1]).toBeGreaterThan(30);
  const detail = '#map-detail-layer';
  const steps = [
    [world, northAmerica, 'North America'],
    [northAmerica, unitedStates, 'United States of America'],
    [unitedStates, florida, 'Florida, United States of America'],
  ] as const;
  for (const [from, view, name] of steps) {
    await snap(page, from, ...land, name);
    await expect(page.locator(detail)).toBeVisible();
    await expect.poll(async () => (await pixel(detail, view, gulf))[1]).toBeGreaterThan(30);
    expect((await pixel(detail, view, shelf))[1]).toBeGreaterThan((await pixel(detail, view, gulf))[1] + 10);
    expect(await pixel(detail, view, land)).toEqual([2, 5, 20, 255]);
  }
});

test('high-resolution NASA detail loads only when zoomed, caches offline, and dims at night', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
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
  await zoomOut(page);
  await zoomOut(page);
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
  await expect.poll(async () => detail.evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data)))
    .toEqual([0, 81, 0, 255]);
  await zoomOut(page);
  await zoomOut(page);
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();
});

test('local zoom falls back to saved NASA overview when high-resolution tiles are unavailable', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false,
  })));
  await page.route('**/geoclock/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<head>', '<head><meta name="geoclock-edition" content="local">');
    await route.fulfill({ response, body });
  });
  await page.route('**/_geoclock/storage/session', (route) => route.fulfill({ body: 'local-token' }));
  const tile = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, 512, 512);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.route('**/_geoclock/storage/terrain/**', (route) =>
    new URL(route.request().url()).pathname.includes('/3-')
      ? route.fulfill({ contentType: 'image/png', body: Buffer.from(tile, 'base64') })
      : route.fulfill({ status: 404 }));
  await page.route(blueMarbleTiles, (route) => route.abort());
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await expect(page.locator('#map-detail-status')).toContainText('using the saved overview');
  await expect(page.locator('#map-detail-layer')).toBeVisible();
});

test('zoomed night lights use detailed tiles, honor settings, and reuse cached tiles offline', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: true, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const images = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    return ['#00ff00', '#ff0000'].map((color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  });
  await page.route(blueMarbleTiles, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(images[0], 'base64') }));
  const requests: string[] = [];
  await page.route(nightLightTiles, (route) => {
    requests.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: Buffer.from(images[1], 'base64') });
  });
  const noon = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(noon);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(noon).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  const requestsBeforeFlorida = requests.length;
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  const detail = page.locator('#map-detail-layer');
  const sample = () => detail.evaluate((canvas: HTMLCanvasElement) =>
    Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data));
  await expect.poll(sample).toEqual([0, 255, 0, 255]);
  expect(requests).toHaveLength(requestsBeforeFlorida);

  await page.clock.setFixedTime(new Date('2026-03-21T06:00:00Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await sample())[0], { timeout: 30000 }).toBeGreaterThan(220);
  expect((await sample())[1]).toBe(81);
  const count = requests.length;
  expect(count).toBeGreaterThan(0);

  await openSettings(page);
  await page.locator('#lights-toggle').uncheck();
  await expect.poll(sample).toEqual([0, 81, 0, 255]);
  await page.locator('#brightness').fill('0.3');
  await expect.poll(sample).toEqual([0, 140, 0, 255]);
  await page.locator('#about-close').click();

  await context.setOffline(true);
  await openSettings(page);
  await page.locator('#lights-toggle').check();
  await closeSettings(page);
  await expect.poll(async () => (await sample())[0]).toBeGreaterThan(220);
  expect((await sample())[1]).toBe(140);
  expect(requests).toHaveLength(count);
  await page.clock.setFixedTime(noon);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(sample).toEqual([0, 255, 0, 255]);
  expect(requests).toHaveLength(count);
});

for (const fallback of [false, true]) {
  test(`subdivision lights are warm while country colors stay unchanged (${fallback ? 'global fallback' : 'NASA tiles'})`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
      lights: true, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
    })));
    const images = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      const ctx = canvas.getContext('2d')!;
      return ['#000000', '#ffffff'].map((color) => {
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 512, 512);
        return canvas.toDataURL('image/png').split(',')[1];
      });
    });
    await page.route(blueMarbleTiles, (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(images[0], 'base64') }));
    await page.route(nightLightTiles, (route) => fallback
      ? route.fulfill({ status: 503 })
      : route.fulfill({ contentType: 'image/png', body: Buffer.from(images[1], 'base64') }));
    await page.route('**/textures/night.jpg', (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(images[1], 'base64') }));
    const instant = new Date('2026-03-21T06:00:00Z');
    await page.clock.setFixedTime(instant);
    await page.goto('./');
    await expect(page.locator('#loading')).toBeHidden();
    await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
    await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
    const detail = page.locator('#map-detail-layer');
    const pixel = () => detail.evaluate((canvas: HTMLCanvasElement) =>
      Array.from(canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data));
    if (fallback) await expect(page.locator('#map-detail-status')).toContainText('Detailed night lights unavailable; using global lights.');
    await expect.poll(async () => {
      const [red, green, blue] = await pixel();
      return red > 220 && red === green && green === blue;
    }).toBe(true);
    await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
    if (fallback) await expect(page.locator('#map-detail-status')).toContainText('Detailed night lights unavailable; using global lights.');
    const warm = async () => {
      const [red, green, blue] = await pixel();
      return red > 220 && green > 180 && green < red && blue > 110 && blue < green - 50;
    };
    await expect.poll(warm).toBe(true);
    await openSettings(page);
    await page.locator('#lights-toggle').uncheck();
    await expect.poll(pixel).toEqual([0, 0, 0, 255]);
    await page.locator('#lights-toggle').check();
    await closeSettings(page);
    await expect.poll(warm).toBe(true);
    await page.clock.setFixedTime(new Date('2026-03-20T18:00:00Z'));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect.poll(pixel).toEqual([0, 0, 0, 255]);
  });
}

test('unavailable detailed night lights fall back to bundled global lights', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: true, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const images = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    return ['#00ff00', '#ff0000'].map((color) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 512, 512);
      return canvas.toDataURL('image/png').split(',')[1];
    });
  });
  await page.route(blueMarbleTiles, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(images[0], 'base64') }));
  await page.route('**/textures/night.jpg', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(images[1], 'base64') }));
  await page.route(nightLightTiles, (route) => route.fulfill({ status: 503 }));
  const instant = new Date('2026-03-21T06:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect(page.locator('#map-detail-status')).toContainText('Detailed night lights unavailable; using global lights.');
  await expect.poll(() => page.locator('#map-detail-layer').evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0])).toBeGreaterThan(220);
});

test('native regional tiles stay aligned across the antimeridian and reach the South Pole', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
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
