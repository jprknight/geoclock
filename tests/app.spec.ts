import { expect, test } from '@playwright/test';

test('live map controls, settings, screenshot, and mobile layout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('#solar-summary')).toHaveCount(0);
  await expect(page.locator('#mode')).toHaveCount(0);
  await expect(page.locator('#utc-time')).toContainText('UTC');
  await expect(page.getByRole('button', { name: /Time travel/i })).toHaveCount(0);
  await page.keyboard.press('t');
  await expect(page.locator('#about')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('l');
  await expect(page.locator('#lights-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('?');
  await expect(page.locator('#about')).toBeVisible();
  await page.locator('#auto-hide').uncheck();
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#lights-toggle')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('?');
  await expect(page.locator('#auto-hide')).not.toBeChecked();
  await page.keyboard.press('Escape');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^earth-.*\.png$/);
  await page.locator('#earth').click({ position: { x: 100, y: 100 } });
  await expect(page.locator('#location')).toContainText('Sun altitude');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('#earth')).toBeInViewport();
  expect(errors).toEqual([]);
});

test('the map renders no Sun or Moon overhead-position marker', async ({ page }) => {
  await page.addInitScript(() => {
    const originalArc = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      document.documentElement.dataset.mapArcCalls = String(Number(document.documentElement.dataset.mapArcCalls ?? 0) + 1);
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

test('the map fills the viewport without changing its 2:1 proportions', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    const map = await page.locator('#map-stage').boundingBox();
    const frame = await page.locator('.clock-case').boundingBox();
    expect(map).not.toBeNull();
    expect(frame).not.toBeNull();
    const mobile = viewport.width <= 760;
    const frameWidth = Math.min(viewport.width - 32, viewport.height * 2 - (mobile ? 214 : 256));
    const frameInset = mobile ? 14 : 20;
    expect(frame!.width).toBeCloseTo(frameWidth, 0);
    expect(map!.width).toBeCloseTo(frameWidth - frameInset, 0);
    expect(map!.height).toBeCloseTo(map!.width / 2, 0);
    expect(map!.x).toBeCloseTo(frame!.x + (frame!.width - map!.width) / 2, 0);
    expect(map!.y).toBeGreaterThan(frame!.y);
    expect(map!.y + map!.height).toBeLessThan(frame!.y + frame!.height);
  }
});
