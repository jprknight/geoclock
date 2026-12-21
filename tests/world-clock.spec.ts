import { expect, test } from '@playwright/test';
import { longitudeAtMapFraction, mapFractionAtLongitude, solarElevation, solarPosition } from '../src/solar';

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
  await expect(page.locator('#location')).toContainText(expectedLongitude);
  await expect(page.locator('#location')).toContainText('Daylight');
  await expect(page.locator('#location')).toContainText(`Sun altitude ${solarElevation(0, longitude, sun).toFixed(1)}°`);
});

test('optional major-city labels roll with the map and show each city local time', async ({ page }) => {
  const instant = new Date('2026-01-02T15:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();

  const toggle = page.getByRole('button', { name: 'Cities', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#city-markers')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#city-markers .city-marker')).toHaveCount(9);

  const map = await page.locator('#earth').boundingBox();
  const london = await page.getByRole('button', { name: 'Local time in London' }).boundingBox();
  if (!map || !london) throw new Error('Expected the map and London label to be visible');
  const sun = solarPosition(instant);
  const expectedX = map.x + mapFractionAtLongitude(-0.125278, sun.longitude) * map.width;
  expect(london.x + london.width / 2).toBeCloseTo(expectedX, 0);
  await page.mouse.move(london.x + london.width / 2, london.y + london.height / 2);

  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('London');
  await expect(tooltip).toContainText('3:00:00 PM');
  await expect(tooltip).toContainText('UTC+00:00 · Europe/London');

  await page.getByRole('button', { name: 'Local time in Tokyo' }).dispatchEvent('pointerdown', { pointerType: 'touch' });
  await expect(tooltip).toContainText('Tokyo');
  await expect(tooltip).toContainText('12:00:00 AM');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  const image = await download;
  const imageStream = await image.createReadStream();
  if (!imageStream) throw new Error('Expected the saved image to be readable');
  const imageChunks: Buffer[] = [];
  for await (const chunk of imageStream) imageChunks.push(Buffer.from(chunk));
  const cityImage = Buffer.concat(imageChunks).toString('base64');
  const cityDot = await page.evaluate(({ mapBounds, cityBounds }) => {
    const mapCanvas = document.querySelector<HTMLCanvasElement>('#earth');
    const strip = document.querySelector<HTMLElement>('#hour-strip');
    const label = document.querySelector<HTMLButtonElement>('.city-marker[aria-label="Local time in London"]');
    if (!mapCanvas || !strip || !label) throw new Error('Expected the map, time scale, and city label');
    const mapRect = mapCanvas.getBoundingClientRect();
    const scale = mapCanvas.width / mapRect.width;
    return {
      x: Math.floor((cityBounds.x - mapBounds.x + Number.parseFloat(getComputedStyle(label).paddingLeft) + 2) * scale),
      y: Math.floor(strip.getBoundingClientRect().height * scale
        + (cityBounds.y + cityBounds.height / 2 - mapBounds.y) * scale),
    };
  }, { mapBounds: map, cityBounds: london });
  const dotPixel = await page.evaluate(async ({ base64, x, y }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const pixels = new OffscreenCanvas(image.width, image.height);
    const context = pixels.getContext('2d');
    if (!context) throw new Error('Expected an image canvas');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(x, y, 1, 1).data);
  }, { base64: cityImage, ...cityDot });
  expect(dotPixel.slice(0, 3)).toEqual([0xe5, 0xce, 0x96]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#city-markers .city-marker:visible')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Local time in Mumbai' })).toBeHidden();
});
