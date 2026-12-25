import { expect, test } from '@playwright/test';
import { closeSettings, mockIss, openSettings } from './fixtures';

test.beforeEach(async ({ page }) => {
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
});

test('live map controls, settings, and mobile layout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');
  await expect(page).toHaveTitle('GeoClock');
  await expect(page.getByRole('heading', { name: 'GeoClock', exact: true })).toBeVisible();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('#city-markers .city-dot:visible')).toHaveCount(47);
  await expect(page.locator('#connection')).toBeHidden();
  await expect(page.locator('.provenance')).toBeHidden();
  await expect(page.locator('#storm-status')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Map controls' }).getByRole('button')).toHaveCount(2);
  await openSettings(page);
  await expect(page.getByRole('radio', { name: 'Storms' })).toBeChecked();
  for (const name of ['ISS', 'Lights', 'Cities']) await expect(page.getByRole('checkbox', { name, exact: true })).toBeChecked();
  await closeSettings(page);
  await expect(page.locator('#solar-summary')).toHaveCount(0);
  await expect(page.locator('#mode')).toHaveCount(0);
  await expect(page.locator('#utc-time')).toContainText('UTC');
  await expect(page.getByRole('button', { name: /Time travel/i })).toHaveCount(0);
  await page.keyboard.press('t');
  await expect(page.locator('#about')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('l');
  await expect(page.locator('#lights-toggle')).not.toBeChecked();
  await page.keyboard.press('Shift+/');
  await expect(page.locator('#about')).toBeVisible();
  await expect(page.locator('#connection')).toBeVisible();
  await expect(page.locator('.provenance')).toBeVisible();
  await expect(page.locator('#storm-status')).toBeVisible();
  await page.locator('#auto-hide').uncheck();
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#lights-toggle')).not.toBeChecked();
  await page.keyboard.press('?');
  await expect(page.locator('#auto-hide')).not.toBeChecked();
  await page.keyboard.press('Escape');
  const clickPoint = await page.locator('#earth').evaluate((canvas) => {
    const bounds = canvas.getBoundingClientRect();
    for (let y = 0.1; y < 0.9; y += 0.1) {
      for (let x = 0.1; x < 0.9; x += 0.1) {
        const point = { x: bounds.left + bounds.width * x, y: bounds.top + bounds.height * y };
        if (document.elementFromPoint(point.x, point.y) === canvas) return point;
      }
    }
    return undefined;
  });
  if (!clickPoint) throw new Error('Expected an unobstructed part of the map for location inspection');
  await page.mouse.click(clickPoint.x, clickPoint.y);
  await expect(page.locator('#location')).toContainText('Sun altitude');
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('#earth')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Settings' })).toBeInViewport({ ratio: 1 });
  expect(errors).toEqual([]);
});

test('a saved Clouds selection becomes None without resetting display preferences', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('earth-settings', JSON.stringify({
      lights: false, cities: false, iss: true, brightness: 0.1, autoHide: false, weatherOverlay: 'clouds',
    }));
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await openSettings(page);
  await expect(page.getByRole('radio', { name: 'None', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Clouds', exact: true })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Lights', exact: true })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Cities', exact: true })).not.toBeChecked();
});

test('presentation control reports when fullscreen is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Permission denied'));
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const button = page.getByRole('button', { name: 'Fullscreen', exact: true });
  await button.click();
  await expect(page.locator('#notice')).toHaveText('Fullscreen was not allowed by this browser.');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('renderer selects a supported adaptive profile up to 4K', async ({ page }) => {
  await page.setViewportSize({ width: 3840, height: 2160 });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const dimensions = await page.locator('#earth').evaluate((canvas) => {
    const map = canvas as HTMLCanvasElement;
    return { width: map.width, height: map.height, webgl: map.getContext('webgl2') !== null };
  });
  const status = await page.locator('#render-quality').textContent();
  expect(status).toContain(`${dimensions.width} × ${dimensions.height}`);
  expect(dimensions.width).toBeLessThanOrEqual(3840);
  expect(dimensions.height * 2).toBe(dimensions.width);
  if (dimensions.webgl) expect(status).toContain('WebGL 2');
  else {
    expect(dimensions.width).toBe(1440);
    expect(status).toContain('Canvas 2D');
  }
});

test('WebGL draws north-up Earth textures', async ({ page }) => {
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 16;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 32, 8);
    ctx.fillStyle = 'blue';
    ctx.fillRect(0, 8, 32, 8);
    return canvas.toDataURL().split(',')[1];
  });
  await page.route(/\/textures\/\d{2}\.jpg$/, (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }));
  await page.clock.setFixedTime(new Date('2026-03-20T12:00:00Z'));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#render-quality')).toContainText('WebGL 2');
  const [north, south] = await page.locator('#earth').evaluate((canvas) => {
    const map = canvas as HTMLCanvasElement;
    const gl = map.getContext('webgl2')!;
    return [0.75, 0.25].map((fraction) => {
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(map.width / 2), Math.floor(map.height * fraction), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel);
    });
  });
  expect(north[0]).toBeGreaterThan(north[2]);
  expect(south[2]).toBeGreaterThan(south[0]);
});

test('WebGL night lights stay bright without lighting the day side', async ({ page }) => {
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 1, 1);
    return canvas.toDataURL().split(',')[1];
  });
  await page.route('**/textures/night.jpg', (route) =>
    route.fulfill({ contentType: 'image/png', body: Buffer.from(image, 'base64') }));
  await page.clock.setFixedTime(new Date('2026-03-20T12:00:00Z'));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#render-quality')).toContainText('WebGL 2');
  const sample = () => page.locator('#earth').evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2')!;
    return [0.05, 0.5].map((fraction) => {
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(canvas.width * fraction), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0];
    });
  });
  const [nightOn, dayOn] = await sample();
  await openSettings(page);
  await page.locator('#lights-toggle').click();
  await closeSettings(page);
  await expect.poll(async () => nightOn - (await sample())[0]).toBeGreaterThan(200);
  expect((await sample())[1]).toBe(dayOn);
});

test('Canvas 2D fallback keeps the bounded 1440 profile', async ({ page }) => {
  await page.addInitScript(
    "const getContext = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...options) { if (type === 'webgl2') return null; return getContext.call(this, type, ...options); };",
  );
  await page.setViewportSize({ width: 3840, height: 2160 });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#render-quality')).toHaveText('Canvas 2D · 1440 × 720');
  await expect(page.locator('#earth')).toHaveAttribute('width', '1440');
  await expect(page.locator('#earth')).toHaveAttribute('height', '720');
});

test('the local time, UTC time, and date share one row and size', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#utc-time')).toContainText('UTC');
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const [local, utc, date] = await page.locator('#map-clock-overlay time').evaluateAll((times) =>
      times.map((time) => {
        const { left, right, top } = time.getBoundingClientRect();
        const { color, fontSize } = getComputedStyle(time);
        return { left, right, top, color, fontSize };
      }));
    expect(utc.top).toBe(local.top);
    expect(date.top).toBe(local.top);
    expect(utc.fontSize).toBe(date.fontSize);
    expect(local.fontSize).toBe(date.fontSize);
    expect(utc.color).not.toBe(local.color);
    expect(local.right).toBeLessThan(utc.left);
    expect(utc.right).toBeLessThan(date.left);
    await expect(page.locator('#local-date')).toBeInViewport({ ratio: 1 });
  }
});

test('the map renders no Sun or Moon overhead-position marker', async ({ page }) => {
  await page.addInitScript(() => {
    const originalArc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      if (this.canvas.id === 'earth') {
        document.documentElement.dataset.mapArcCalls = String(Number(document.documentElement.dataset.mapArcCalls ?? 0) + 1);
      }
      return originalArc.apply(this, args);
    };
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#solar-summary')).toHaveCount(0);
  expect(await page.locator('html').getAttribute('data-map-arc-calls')).toBeNull();
});

test('a complete seasonal atlas survives an offline reload on a project subpath', async ({ page, context }) => {
  page.on('requestfailed', (request) => console.error('Request failed:', request.url(), request.failure()?.errorText));
  page.on('pageerror', (error) => console.error('Browser error:', error.message));
  await page.goto('./');
  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) => navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('#utc-time')).toContainText('UTC');
  await expect(page.getByRole('button', { name: /Time travel/i })).toHaveCount(0);
  await expect(page.locator('#solar-summary')).toHaveCount(0);
  await expect(page.locator('#error')).toBeHidden();
});

test.describe('network recovery without an offline cache', () => {
  test.use({ serviceWorkers: 'block' });

  test('a failed texture is visible to the user and recovers when connectivity returns', async ({ page }) => {
    await page.route('**/textures/*.jpg', (route) => route.abort());
    await page.goto('./');
    await expect(page.locator('#error')).toBeVisible();
    await expect(page.locator('#loading')).toBeHidden();
    await page.unroute('**/textures/*.jpg');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('#error')).toBeHidden();
    await expect(page.locator('#solar-summary')).toHaveCount(0);
  });

  test('a failed time-zone dataset reports the error and retries when connectivity returns', async ({ page }) => {
    await page.route('**/textures/timezone-zones.png', (route) => route.abort());
    await page.goto('./');
    await expect(page.locator('#error')).toBeVisible();
    await page.unroute('**/textures/timezone-zones.png');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('#error')).toBeHidden();
    await expect(page.locator('#date-line')).toBeVisible();
  });
});

test('the complete 2:1 map fills available space with controls at the top right', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  for (const { minMapWidth, ...viewport } of [
    { width: 1440, height: 900, minMapWidth: 1430 },
    { width: 1920, height: 1080, minMapWidth: 1900 },
    { width: 2560, height: 1080, minMapWidth: 2040 },
    { width: 866, height: 600, minMapWidth: 860 },
    { width: 390, height: 844, minMapWidth: 380 },
    { width: 844, height: 390, minMapWidth: 660 },
    { width: 667, height: 375, minMapWidth: 630 },
    { width: 568, height: 320, minMapWidth: 530 },
    { width: 320, height: 568, minMapWidth: 310 },
  ]) {
    await test.step(`${viewport.width} x ${viewport.height}`, async () => {
      await page.setViewportSize(viewport);
      const [map, frame, controls, clock, local, utc, date] = await Promise.all([
        page.locator('#earth').boundingBox(),
        page.locator('.clock-case').boundingBox(),
        page.locator('.chrome').boundingBox(),
        page.locator('#map-clock-overlay').boundingBox(),
        page.locator('#local-time').boundingBox(),
        page.locator('#utc-time').boundingBox(),
        page.locator('#local-date').boundingBox(),
      ]);
      if (!map || !frame || !controls || !clock || !local || !utc || !date) {
        throw new Error('Expected the map and its overlays to be visible');
      }
      await expect(page.getByRole('heading', { name: 'GeoClock', exact: true })).toBeAttached();
      await expect(page.locator('.clock-face, .minute-dial')).toHaveCount(0);
      expect(map.width).toBeGreaterThanOrEqual(minMapWidth);
      expect(map.height).toBeCloseTo(map.width / 2, 0);
      expect(frame.x).toBeGreaterThanOrEqual(0);
      expect(frame.x + frame.width).toBeLessThanOrEqual(viewport.width);
      expect(frame.y).toBeGreaterThanOrEqual(0);
      expect(frame.y + frame.height).toBeLessThanOrEqual(viewport.height);
      expect(controls.x).toBeGreaterThanOrEqual(map.x);
      expect(controls.x + controls.width).toBeLessThanOrEqual(map.x + map.width);
      expect(controls.x + controls.width).toBeGreaterThan(map.x + map.width - 16);
      expect(controls.y).toBeLessThan(map.y + 16);
      expect(utc.x + utc.width).toBeLessThan(date.x);
      expect(clock.y + clock.height).toBeCloseTo(map.y + map.height, 0);
      const settings = await page.locator('#about-toggle').boundingBox();
      const fullscreen = await page.locator('#fullscreen').boundingBox();
      if (!settings || !fullscreen) throw new Error('Expected the settings and fullscreen buttons');
      expect(fullscreen.y).toBeGreaterThan(settings.y);
      expect(Math.min(viewport.width - frame.width, viewport.height - frame.height)).toBeLessThan(1);
    });
  }

  await page.setViewportSize({ width: 667, height: 375 });
  const visibleMap = await page.locator('#earth').boundingBox();
  if (!visibleMap) throw new Error('Expected the map to be visible before hiding controls');
  await page.evaluate(() => document.body.classList.add('idle'));
  await expect(page.locator('.chrome')).toBeHidden();
  await expect(page.locator('.layer-controls')).toBeHidden();
  expect(await page.locator('#earth').boundingBox()).toEqual(visibleMap);
  await page.mouse.move(30, 30);
  await expect(page.locator('.chrome')).toBeVisible();
  await expect(page.locator('.layer-controls')).toBeHidden();
  expect(await page.locator('#earth').boundingBox()).toEqual(visibleMap);
});
