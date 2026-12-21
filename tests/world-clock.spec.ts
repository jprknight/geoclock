import { expect, test } from '@playwright/test';
import { solarElevation, solarPosition } from '../src/solar';

test('centers the moving map on the Sun and resolves hovered civil time', async ({ page }) => {
  const instant = new Date('2026-01-02T15:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#local-time')).toContainText('10:00:00 AM');
  await expect(page.locator('#utc-time')).toHaveText('15:00:00 UTC');
  const hours = await page.locator('#hour-ticks span').allTextContents();
  expect(hours).toEqual(Array.from({ length: 24 }, (_, i) => String(i % 12 || 12)));

  const map = await page.locator('#map-stage').boundingBox();
  if (!map) throw new Error('Expected the world clock map to be visible');
  const darwin = { latitude: -12.46, longitude: 130.84 };
  const subsolar = solarPosition(instant);
  const offset = ((darwin.longitude - subsolar.longitude + 540) % 360 + 360) % 360 - 180;
  const x = map.x + ((offset + 180) / 360) * map.width;
  const y = map.y + ((90 - darwin.latitude) / 180) * map.height;
  await page.mouse.move(x, y);

  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('12:30:00 AM');
  await expect(tooltip).toContainText('Sat, Jan 3');
  await expect(tooltip).toContainText('Australian Central Standard Time');
  await expect(tooltip).toContainText('Darwin');
  await expect(tooltip).toContainText('UTC+09:30');
  await expect(tooltip).toContainText('Australia/Darwin');
});

test('map clicks report the geographic longitude beneath the rolled map', async ({ page }) => {
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();

  const map = await page.locator('#earth').boundingBox();
  if (!map) throw new Error('Expected the world clock map to be visible');
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2);

  const sun = solarPosition(instant);
  const longitude = sun.longitude;
  const expectedLongitude = `${Math.abs(longitude).toFixed(1)}°${longitude >= 0 ? 'E' : 'W'}`;
  await expect(page.locator('#location')).toContainText(`0.0°N, ${expectedLongitude}`);
  await expect(page.locator('#location')).toContainText('Daylight');
  await expect(page.locator('#location')).toContainText(`Sun altitude ${solarElevation(0, longitude, sun).toFixed(1)}°`);
});
