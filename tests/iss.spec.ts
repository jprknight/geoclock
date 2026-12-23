import { expect, test } from '@playwright/test';
import { degreesLat, degreesLong, eciToGeodetic, gstime, propagate, twoline2satrec } from 'satellite.js';
import { issElements, issFeed } from './fixtures';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';

test.beforeEach(async ({ page }) => {
  await page.route('https://api.wheretheiss.at/v1/satellites/25544/tles?format=text', (route) => route.abort());
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
});

test('a blocked primary ISS feed falls back without a user-facing failure', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T05:30:00Z'));
  await page.route(issFeed, (route) => route.fulfill({ status: 403 }));
  await page.route('https://api.wheretheiss.at/v1/satellites/25544/tles?format=text',
    (route) => route.fulfill({ contentType: 'text/plain', body: issElements }));
  const warnings: string[] = [];
  await page.exposeFunction('captureNotice', (text: string) => warnings.push(text));
  await page.addInitScript(() => {
    new MutationObserver(() => {
      const text = document.querySelector('#notice')?.textContent;
      if (text) void (window as Window & { captureNotice: (text: string) => Promise<void> }).captureNotice(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('./');
  await expect(page.locator('#iss-status')).toContainText('Source: Where the ISS at?');
  await expect(page.locator('#iss-track')).toBeVisible();
  expect(warnings.filter((text) => text.includes('Unable to refresh ISS'))).toEqual([]);
});

test('ISS position and dotted ground track update and can be disabled', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T05:30:00Z'));
  let requests = 0;
  await page.route(issFeed, (route) => {
    requests++;
    return route.fulfill({ contentType: 'text/plain', body: issElements });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const status = page.locator('#iss-status');
  await expect(status).toContainText('ISS estimated position:');
  await expect(status).toContainText('Orbital elements epoch 2026-12-22');
  const original = await status.textContent();
  const canvas = page.locator('#iss-track');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((element: HTMLCanvasElement) => {
    const data = element.getContext('2d')!.getImageData(0, 0, element.width, element.height).data;
    let yellow = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 200 && data[i + 1] > 170 && data[i + 2] < 120 && data[i + 3] > 0) yellow++;
    }
    return yellow;
  })).toBeGreaterThan(300);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save image', exact: true }).click();
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Expected the saved image');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const colors = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const pixels = new OffscreenCanvas(image.width, image.height);
    const context = pixels.getContext('2d')!;
    context.drawImage(image, 0, 0);
    const data = context.getImageData(0, 0, image.width, 720).data;
    let yellow = 0;
    let white = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 240 && data[i + 1] > 200 && data[i + 2] < 100) yellow++;
      if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) white++;
    }
    return { yellow, white };
  }, Buffer.concat(chunks).toString('base64'));
  expect(colors.yellow).toBeGreaterThan(100);
  expect(colors.white).toBeGreaterThan(100);
  await page.clock.setFixedTime(new Date('2026-12-22T05:35:00Z'));
  await expect.poll(() => status.textContent()).not.toBe(original);
  await page.locator('#iss-toggle').uncheck();
  await expect(canvas).toBeHidden();
  await expect(status).toHaveText('ISS tracking is off.');
  expect(requests).toBe(1);
  await page.reload();
  await expect(page.locator('#iss-toggle')).not.toBeChecked();
  await expect(canvas).toBeHidden();
  expect(requests).toBe(1);
});

test('ISS dots continue to both map edges when the track crosses the seam', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T11:50:00Z'));
  await page.route(issFeed, (route) => route.fulfill({ contentType: 'text/plain', body: issElements }));
  await page.goto('./');
  await expect(page.locator('#iss-status')).toContainText('ISS estimated position:');
  const edges = await page.locator('#iss-track').evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    const scale = canvas.width / 1440;
    const width = Math.ceil(4 * scale);
    return [0, canvas.width - width].map((x) => {
      const data = ctx.getImageData(x, Math.floor(365 * scale), width, Math.ceil(17 * scale)).data;
      return data.some((value, i) => i % 4 === 3 && value > 32);
    });
  });
  expect(edges).toEqual([true, true]);
});

test('ISS track continues beyond the International Date Line crossing', async ({ page }) => {
  const instant = new Date('2026-12-23T01:42:35Z');
  await page.clock.setFixedTime(instant);
  await page.route(issFeed, (route) => route.fulfill({ contentType: 'text/plain', body: issElements }));
  await page.goto('./');
  await expect(page.locator('#iss-status')).toContainText('ISS estimated position:');

  const record = twoline2satrec(...issElements.split('\n').slice(1) as [string, string]);
  const future = new Date(instant.getTime() + 48 * 60_000);
  const propagated = propagate(record, future);
  if (!propagated.position) throw new Error('Expected the future ISS position to be available');
  const point = eciToGeodetic(propagated.position, gstime(future));
  const expected = {
    x: mapFractionAtLongitude(degreesLong(point.longitude), solarPosition(instant).longitude) * 1440,
    y: (90 - degreesLat(point.latitude)) / 180 * 720,
  };
  const yellowPixels = await page.locator('#iss-track').evaluate((canvas: HTMLCanvasElement, { x, y }) => {
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.getImageData(Math.round(x) - 16, Math.round(y) - 16, 32, 32).data;
    let yellow = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 200 && pixels[i + 1] > 150 && pixels[i + 2] < 120 && pixels[i + 3] > 0) yellow++;
    }
    return yellow;
  }, expected);
  expect(yellowPixels).toBeGreaterThan(2);
});

test('unavailable or outdated orbital elements are not shown as a live position', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-30T12:00:00Z'));
  await page.route(issFeed, (route) => route.fulfill({ contentType: 'text/plain', body: issElements }));
  await page.goto('./');
  await expect(page.locator('#iss-status')).toContainText('ISS position unavailable');
  await expect(page.locator('#notice')).toContainText('Unable to refresh ISS orbital elements');
});

test('recent cached orbital elements remain usable if the feed is unavailable', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-22T05:30:00Z'));
  await page.addInitScript((elements) => localStorage.setItem('geoclock-iss-elements', elements), issElements);
  await page.route(issFeed, (route) => route.abort());
  await page.goto('./');
  await expect(page.locator('#iss-status')).toContainText('ISS estimated position:');
  await expect(page.locator('#iss-status')).toContainText('Unable to refresh ISS orbital elements.');
  await expect(page.locator('#iss-track')).toBeVisible();
});
