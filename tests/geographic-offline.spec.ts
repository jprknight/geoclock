import { expect, test } from '@playwright/test';
import { solarPosition } from '../src/solar';
import { borderStyles, florida, floridaBorders, northAmerica, snap, unitedStates } from './geographic-helpers';

test('geographic snapping remains available after an offline reload', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, oceanRelief: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#connection')).toContainText('Offline ready', { timeout: 60000 });
  await page.evaluate(async () => {
    if (navigator.serviceWorker.controller) return;
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  const borders = page.getByRole('img', { name: 'Country and subdivision borders' });
  await expect(borders).toBeVisible();
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  await expect.poll(() => borderStyles(page, florida, floridaBorders)).toEqual(['dotted', 'solid']);
});
