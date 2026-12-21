import { expect, test } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';

const feed = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms';
const report = (date: string) => ({
  id: 'EONET_42',
  title: 'Hurricane Ada',
  closed: null,
  geometry: [{ type: 'Point', coordinates: [-90, 30], date }],
  sources: [{ id: 'NOAA_NHC', url: 'https://www.nhc.noaa.gov/' }],
});

test('storms are opt-in and markers open source-attributed details at the reported location', async ({ page }) => {
  const now = '2026-07-10T17:00:00Z';
  await page.clock.setFixedTime(new Date(now));
  let requests = 0;
  await page.route(feed, async (route) => {
    requests++;
    await route.fulfill({ json: { events: [report('2026-07-10T12:00:00Z')] } });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  expect(requests).toBe(0);
  await expect(page.locator('footer')).not.toContainText('No live weather imagery');
  const toggle = page.getByRole('button', { name: 'Storms', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: '1 named tropical cyclone' })).toBeVisible();
  expect(requests).toBe(1);

  const marker = page.getByRole('button', { name: 'Hurricane Ada' });
  const map = await page.locator('#earth').boundingBox();
  const markerBox = await marker.boundingBox();
  if (!map || !markerBox) throw new Error('Expected map and marker to be visible');
  const subsolar = solarPosition(new Date(now));
  const markerX = map.x + mapFractionAtLongitude(-90, subsolar.longitude) * map.width;
  expect(markerBox.x + markerBox.width / 2).toBeCloseTo(markerX, 0);
  expect(markerBox.y + markerBox.height / 2).toBeCloseTo(map.y + map.height / 3, 0);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  const image = await download;
  const imageStream = await image.createReadStream();
  if (!imageStream) throw new Error('Expected the saved image to be readable');
  const imageChunks: Buffer[] = [];
  for await (const chunk of imageStream) imageChunks.push(Buffer.from(chunk));
  const markerImage = Buffer.concat(imageChunks).toString('base64');
  const markerPosition = await page.evaluate(({ markerBounds, mapBounds }) => {
    const mapCanvas = document.querySelector<HTMLCanvasElement>('#earth');
    const strip = document.querySelector<HTMLElement>('#hour-strip');
    if (!mapCanvas || !strip) throw new Error('Expected the map canvas and time scale to be visible');
    const mapRect = mapCanvas.getBoundingClientRect();
    const scale = mapCanvas.width / mapRect.width;
    return {
      x: Math.floor((markerBounds.x + markerBounds.width / 2 - mapBounds.x) * scale),
      y: Math.round(strip.getBoundingClientRect().height * scale
        + (markerBounds.y + markerBounds.height / 2 - mapBounds.y) * scale),
    };
  }, { markerBounds: markerBox, mapBounds: map });
  const markerPixel = await page.evaluate(async ({ base64, x, y }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const pixels = new OffscreenCanvas(image.width, image.height);
    const context = pixels.getContext('2d');
    if (!context) throw new Error('Expected an image canvas');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(x, y, 1, 1).data);
  }, { base64: markerImage, ...markerPosition });
  expect(markerPixel[0]).toBe(0xe8);
  expect(markerPixel[1]).toBe(0xa6);
  expect(markerPixel[2]).toBe(0x57);

  await marker.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Tropical cyclone reports' });
  await expect(panel.getByRole('heading', { name: 'Hurricane Ada' })).toBeFocused();
  await expect(panel).toContainText('10 Jul 2026, 12:00 UTC');
  await expect(panel).toContainText('Latitude 30.0');
  await expect(panel.getByRole('link', { name: 'NOAA National Hurricane Center' })).toHaveAttribute('href', 'https://www.nhc.noaa.gov/');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(marker).toBeFocused();
  await page.setViewportSize({ width: 844, height: 300 });
  await page.getByRole('button', { name: 'Storm reports', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Close storm reports' })).toBeInViewport();
  await panel.getByRole('button', { name: 'Close storm reports' }).click();
  await toggle.click();
  await expect(marker).toHaveCount(0);
});

test('storms distinguish unavailable, empty, and out-of-date reports', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-07-10T17:00:00Z'));
  let response: { status?: number; json?: unknown } = { status: 503 };
  await page.route(feed, (route) => route.fulfill(response));
  await page.goto('./');
  const toggle = page.getByRole('button', { name: 'Storms', exact: true });
  const status = page.locator('#storm-status');
  await toggle.click();
  await expect(status).toHaveText('Storm reports unavailable from NASA EONET.');
  await expect(page.locator('#error')).toBeHidden();
  await toggle.click();
  response = { json: { events: [] } };
  await toggle.click();
  await expect(status).toHaveText('No open named tropical cyclones listed by NASA EONET.');
  await toggle.click();
  response = { json: { events: [report('2026-07-07T12:00:00Z')] } };
  await toggle.click();
  await expect(status).toHaveText('No recent storm positions in NASA EONET; older reports are hidden.');
  const footerFont = await page.locator('footer .provenance').evaluate((caption) => {
    const { fontFamily, fontSize } = getComputedStyle(caption);
    return { fontFamily, fontSize };
  });
  for (const text of [status, page.getByRole('button', { name: 'Storm reports', exact: true })]) {
    await expect(text).toHaveCSS('font-family', footerFont.fontFamily);
    await expect(text).toHaveCSS('font-size', footerFont.fontSize);
  }
  await context.setOffline(true);
  await expect(status).toHaveText('Storm reports unavailable offline.');
  response = { json: { events: [report('2026-07-10T12:00:00Z')] } };
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Hurricane Ada' })).toBeVisible();
});
