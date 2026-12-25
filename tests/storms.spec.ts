import { expect, test, type Page } from '@playwright/test';
import { longitudeAtMapFraction, mapFractionAtLongitude, solarPosition } from '../src/solar';
import { closeSettings, mockIss, openSettings } from './fixtures';

test.beforeEach(async ({ page }) => {
  await mockIss(page);
  await page.route('https://cdn.star.nesdis.noaa.gov/GOES{18,19}/ABI/FD/13/**', (route) => route.fulfill({ status: 404 }));
});

const feed = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms';
const report = (date: string) => ({
  id: 'EONET_42',
  title: 'Hurricane Ada',
  closed: null,
  geometry: [{ type: 'Point', coordinates: [-90, 30], date }],
  sources: [{ id: 'NOAA_NHC', url: 'https://www.nhc.noaa.gov/' }],
});

async function openReports(page: Page) {
  await openSettings(page);
  await page.getByRole('button', { name: 'Storm reports', exact: true }).click();
  return page.getByRole('region', { name: 'Tropical cyclone reports' });
}

test('storms start on and their source-attributed reports are available without map markers', async ({ page }) => {
  const now = '2026-07-10T17:00:00Z';
  await page.clock.setFixedTime(new Date(now));
  let requests = 0;
  await page.route(feed, async (route) => {
    requests++;
    await route.fulfill({ json: { events: [report('2026-07-10T12:00:00Z')] } });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Map controls' })).not.toContainText('No live weather imagery');
  const toggle = page.locator('#storms-toggle');
  const none = page.locator('#weather-none');
  await expect(toggle).toBeChecked();
  await expect(none).not.toBeChecked();
  await expect(page.locator('#storm-status')).toContainText('1 tropical cyclone');
  await expect(page.locator('#storm-status')).toBeHidden();
  expect(requests).toBe(1);

  await expect(page.locator('#storm-image-details')).toBeHidden();
  await page.setViewportSize({ width: 844, height: 300 });
  const panel = await openReports(page);
  const close = panel.getByRole('button', { name: 'Close storm reports' });
  await expect(page.locator('#about')).toBeHidden();
  await expect(close).toBeInViewport();
  await expect(close).toBeFocused();
  await expect(panel.getByRole('heading', { name: 'Hurricane Ada' })).toBeVisible();
  await expect(panel).toContainText('10 Jul 2026, 12:00 UTC');
  await expect(panel).toContainText('Latitude 30.0');
  await expect(page.locator('#storm-track')).toBeHidden();
  await expect(panel.getByRole('link', { name: 'NOAA National Hurricane Center' })).toHaveAttribute('href', 'https://www.nhc.noaa.gov/');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('#about-toggle')).toBeFocused();
  await openSettings(page);
  await none.check();
  await closeSettings(page);
  await expect(toggle).not.toBeChecked();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(requests).toBe(1);
  await page.reload();
  await expect(none).toBeChecked();
  expect(requests).toBe(1);
});

test('a numbered cyclone shows its reported track on selection and wraps at the map seam', async ({ page }) => {
  const now = new Date('2026-07-10T17:00:00Z');
  await page.clock.setFixedTime(now);
  const center = solarPosition(now).longitude;
  await page.route(feed, (route) => route.fulfill({ json: { events: [{
    ...report('2026-07-10T12:00:00Z'),
    title: 'Tropical Cyclone 08P',
    geometry: [
      { type: 'Point', coordinates: [longitudeAtMapFraction(0.06, center), 30], date: '2026-07-10T12:00:00Z' },
      { type: 'Point', coordinates: [longitudeAtMapFraction(0.96, center), 30], date: '2026-07-10T06:00:00Z' },
    ],
  }] } }));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await openSettings(page);
  await page.getByRole('radio', { name: 'Storms', exact: true }).check();
  await closeSettings(page);
  const panel = await openReports(page);
  const track = page.locator('#storm-track');
  const show = panel.getByRole('button', { name: 'Show on map: Tropical Cyclone 08P' });
  await expect(track).toBeHidden();
  await show.press('Enter');
  await expect(show).toHaveAttribute('aria-current', 'true');
  await expect(page.getByText('10 Jul 2026, 06:00 UTC')).toBeVisible();
  await expect(track).toBeVisible();
  expect(await track.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    const y = Math.floor(canvas.height / 3);
    return [1, Math.floor(canvas.width / 2), canvas.width - 2].map((x) =>
      ctx.getImageData(x, y - 2, 1, 5).data.some((value, i) => i % 4 === 3 && value > 32));
  })).toEqual([true, false, true]);
  await page.keyboard.press('Escape');
  await expect(track).toBeHidden();
  await expect(page.locator('#about-toggle')).toBeFocused();
});

test('storms distinguish unavailable, empty, and out-of-date reports', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-07-10T17:00:00Z'));
  let response: { status?: number; json?: unknown } = { status: 503 };
  await page.route(feed, (route) => route.fulfill(response));
  await page.goto('./');
  await openSettings(page);
  const toggle = page.getByRole('radio', { name: 'Storms', exact: true });
  const none = page.getByRole('radio', { name: 'None' });
  const status = page.locator('#storm-status');
  await toggle.check();
  await expect(status).toHaveText('Storm reports unavailable from NASA EONET.');
  await expect(page.locator('#error')).toBeHidden();
  await none.check();
  response = { json: { events: [] } };
  await toggle.check();
  await expect(status).toHaveText('No open tropical cyclones listed by NASA EONET.');
  await none.check();
  response = { json: { events: [report('2026-07-07T12:00:00Z')] } };
  await toggle.check();
  await expect(status).toHaveText('No recent storm positions in NASA EONET; older reports are hidden.');
  await closeSettings(page);
  await expect(status).toBeHidden();
  await openSettings(page);
  await expect(status).toBeVisible();
  await context.setOffline(true);
  await expect(status).toHaveText('Storm reports unavailable offline.');
  response = { json: { events: [report('2026-07-10T12:00:00Z')] } };
  await context.setOffline(false);
  await expect(status).toContainText('1 tropical cyclone');
});

test('the satellite loop loads without a dot and wraps as the map rolls', async ({ page }) => {
  const now = new Date('2026-12-23T16:34:00Z');
  await page.clock.install({ time: now });
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 678;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#555555';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#5696d3';
    ctx.fillRect(185, 170, 85, 80);
    // Kauai's north coast in the NOAA 678 x 678 full-disk product.
    ctx.fillStyle = '#f52222';
    ctx.fillRect(198, 189, 8, 8);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await page.route(feed, (route) => route.fulfill({ json: { events: [{
    ...report('2026-12-23T06:00:00Z'),
    title: 'Tropical Cyclone 08P',
    geometry: [
      { type: 'Point', coordinates: [-156, 20], date: '2026-12-23T06:00:00Z' },
      { type: 'Point', coordinates: [-156.4, 19.5], date: '2026-12-23T00:00:00Z' },
    ],
  }] } }));
  const downloads: string[] = [];
  let releaseFirstFrame: () => void = () => {};
  const firstFrameGate = new Promise<void>((resolve) => { releaseFirstFrame = resolve; });
  await page.route('https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/13/**', async (route) => {
    const url = route.request().url();
    downloads.push(url);
    if (downloads.length === 1) await firstFrameGate;
    if (url.includes('20263571430_')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(image, 'base64') });
  });
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const imageDetails = page.getByRole('button', { name: 'Open report for Tropical Cyclone 08P' });
  const track = page.locator('#storm-track');
  const panel = page.getByRole('region', { name: 'Tropical cyclone reports' });
  const layer = page.locator('#storm-satellite-image');
  const controls = page.getByRole('group', { name: 'Cyclone satellite playback' });
  try {
    await expect(controls).toContainText('Loading NOAA scans');
    await expect(page.locator('#storm-image-details')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Tropical Cyclone 08P', exact: true })).toHaveCount(0);
    await expect(layer).toBeHidden();
  } finally {
    releaseFirstFrame();
  }
  const pause = controls.getByRole('button', { name: 'Pause satellite loop' });
  const resume = controls.getByRole('button', { name: 'Resume satellite loop' });
  await expect(pause).toBeEnabled();
  await expect(pause).not.toBeFocused();
  await expect(layer).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(controls).toContainText('6 of 7 scans available.');
  await expect(controls).toContainText('NOAA GOES-West infrared');
  await expect(track).toBeVisible();
  await expect(imageDetails).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await imageDetails.evaluate((button) => getComputedStyle(button, '::before').content)).toBe('none');
  expect(downloads).toHaveLength(7);
  expect(downloads.at(-1)).toContain('20263571610_GOES18-ABI-FD-13-678x678.jpg');
  const time = page.locator('#storm-satellite-time');
  const first = await time.getAttribute('datetime');
  if (!first) throw new Error('Expected the first displayed scan time');
  await expect(time).not.toHaveAttribute('datetime', first);
  await pause.click();
  const paused = await time.getAttribute('datetime');
  if (!paused) throw new Error('Expected the paused scan time');
  await page.clock.runFor(1000);
  await expect(time).toHaveAttribute('datetime', paused);

  const fraction = (longitude: number, date: Date) => mapFractionAtLongitude(longitude, solarPosition(date).longitude);
  const pixels = await layer.evaluate((canvas: HTMLCanvasElement, points) => points.map(([x, y]) =>
    Array.from(canvas.getContext('2d')!.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data)), [
    [fraction(-156, now), (90 - 20) / 180],
    [fraction(-159.51, now), (90 - 22.23) / 180],
    [fraction(-156, now), (90 - 12) / 180],
    [fraction(-156, now), (90 + 20) / 180],
  ]);
  expect(pixels[0][2]).toBeGreaterThan(180);
  expect(pixels[0][3]).toBe(255);
  expect(pixels[1][0]).toBeGreaterThan(200);
  expect(pixels[1][1]).toBeLessThan(80);
  expect(pixels[2][3]).toBe(0);
  expect(pixels[3][3]).toBe(0);

  const refreshed = '2026-12-23T17:10:00.000Z';
  await page.clock.setFixedTime(new Date('2026-12-23T19:34:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => downloads.length).toBe(14);
  await expect(time).toHaveAttribute('datetime', refreshed);
  await expect(resume).toBeVisible();

  await imageDetails.press('Enter');
  await expect(panel.getByRole('heading', { name: 'Tropical Cyclone 08P' })).toBeFocused();
  await panel.getByRole('button', { name: 'Return to satellite loop' }).click();
  await expect(resume).toBeFocused();
  await expect(time).toHaveAttribute('datetime', refreshed);
  expect(downloads).toHaveLength(14);

  const rolled = new Date('2026-12-23T10:24:00Z');
  await page.clock.setFixedTime(rolled);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => imageDetails.evaluate((button) => parseFloat(button.style.left)))
    .toBeCloseTo(fraction(-156, rolled) * 100, 1);
  expect(await layer.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    const y = Math.floor(canvas.height * (90 - 20) / 180);
    return [1, Math.floor(canvas.width / 2), canvas.width - 2].map((x) => ctx.getImageData(x, y, 1, 1).data[3]);
  })).toEqual([255, 0, 255]);
  const stop = controls.getByRole('button', { name: 'Stop satellite loop' });
  await expect(stop).toBeInViewport();
  await stop.click();
  await expect(page.locator('#about-toggle')).toBeFocused();
  await expect(track).toBeHidden();
  await expect(layer).toBeHidden();
  await expect(controls).toBeHidden();
});

test('GOES-East plays automatically for a Caribbean storm and uses the eastern projection', async ({ page }) => {
  const now = new Date('2026-12-24T01:34:00Z');
  await page.clock.setFixedTime(now);
  const image = await page.evaluate(() => {
    const disk = document.createElement('canvas');
    disk.width = disk.height = 678;
    const ctx = disk.getContext('2d')!;
    ctx.fillStyle = '#555';
    ctx.fillRect(0, 0, 678, 678);
    ctx.fillStyle = '#f52222';
    ctx.fillRect(422, 221, 8, 8); // Antigua on the GOES-19 ABI fixed grid.
    return disk.toDataURL('image/jpeg').split(',')[1];
  });
  const downloads: string[] = [];
  await page.route('https://cdn.star.nesdis.noaa.gov/GOES{18,19}/ABI/FD/13/**', (route) => {
    downloads.push(route.request().url());
    return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(image, 'base64') });
  });
  await page.route(feed, (route) => route.fulfill({ json: { events: [{
    ...report('2026-12-24T00:00:00Z'),
    geometry: [{ type: 'Point', coordinates: [-61, 16], date: '2026-12-24T00:00:00Z' }],
  }] } }));
  await page.goto('./');
  const layer = page.locator('#storm-satellite-image');
  await expect(layer).toBeVisible();
  await expect(page.locator('#storm-satellite-source')).toContainText('NOAA GOES-East');
  await expect(page.getByRole('region', { name: 'Tropical cyclone reports' })).toBeHidden();
  expect(downloads).toHaveLength(7);
  expect(downloads.every((url) => url.includes('/GOES19/'))).toBe(true);
  const pixel = await layer.evaluate((canvas: HTMLCanvasElement, point) => {
    const ctx = canvas.getContext('2d')!;
    return Array.from(ctx.getImageData(Math.floor(point.x * canvas.width), Math.floor(point.y * canvas.height), 1, 1).data);
  }, { x: mapFractionAtLongitude(-61.85, solarPosition(now).longitude), y: (90 - 17.12) / 180 });
  expect(pixel[0]).toBeGreaterThan(200);
  expect(pixel[3]).toBe(255);
});

test('missing NOAA imagery leaves the selected storm report open', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-07-10T17:00:00Z'));
  await page.route(feed, (route) => route.fulfill({ json: { events: [report('2026-07-10T12:00:00Z')] } }));
  await page.goto('./');
  await expect(page.locator('#storm-satellite-frame-status')).toContainText('NOAA scans unavailable');
  await expect(page.locator('#storm-image-details')).toBeHidden();
  const panel = await openReports(page);
  const play = panel.getByRole('button', { name: 'Play satellite loop' });
  await play.click();
  await expect(panel.getByRole('status')).toContainText('NOAA satellite loop unavailable');
  await expect(play).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Show on map: Hurricane Ada' })).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#storm-satellite-image')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page.locator('#about-toggle')).toBeFocused();
});
