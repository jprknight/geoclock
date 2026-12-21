import { expect, test } from '@playwright/test';

test('time travel, controls, settings, screenshot, and mobile layout', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#error')).toBeHidden();
  await expect(page.locator('#solar-summary')).toContainText('Sun overhead');
  await page.keyboard.press('t');
  await expect(page.locator('#timeline')).toBeVisible();
  await page.locator('#datetime').fill('2024-06-20T12:30');
  await page.locator('#datetime').dispatchEvent('change');
  await expect(page.locator('#clock')).toContainText('12:30:00');
  await expect(page.locator('#mode')).toHaveText('TIME TRAVEL');
  await page.getByRole('button', { name: 'December solstice' }).click();
  await expect(page.locator('#datetime')).toHaveValue(/^2024-12-21T/);
  await page.getByRole('button', { name: 'Play a year' }).click();
  await expect(page.locator('#mode')).toHaveText('SEASONAL JOURNEY');
  await page.getByRole('button', { name: 'Pause journey' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#timeline')).toBeHidden();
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
  await page.getByRole('button', { name: 'Time travel' }).click();
  await expect(page.locator('#datetime')).toBeInViewport();
  expect(errors).toEqual([]);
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
  await page.keyboard.press('t');
  await page.locator('#datetime').fill('2024-01-15T00:00');
  await page.locator('#datetime').dispatchEvent('change');
  await expect(page.locator('#clock')).toContainText('15 Jan 2024');
  await page.getByRole('button', { name: 'June solstice' }).click();
  await expect(page.locator('#datetime')).toHaveValue(/^2024-06-20T/);
  await expect(page.locator('#solar-summary')).toContainText('23.4°N');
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
  await expect(page.locator('#solar-summary')).toContainText('Sun overhead');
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
    expect(map).not.toBeNull();
    expect(map!.width).toBeCloseTo(Math.min(viewport.width, viewport.height * 2), 0);
    expect(map!.height).toBeCloseTo(map!.width / 2, 0);
    expect(map!.x).toBeCloseTo((viewport.width - map!.width) / 2, 0);
    expect(map!.y).toBeCloseTo((viewport.height - map!.height) / 2, 0);
  }
});
