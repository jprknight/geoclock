import { expect, test } from '@playwright/test';
import { longitudeAtMapFraction, mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mockIss } from './fixtures';

test.beforeEach(async ({ page }) => { await mockIss(page); });

const feed = 'https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms';
const report = (date: string) => ({
  id: 'EONET_42',
  title: 'Hurricane Ada',
  closed: null,
  geometry: [{ type: 'Point', coordinates: [-90, 30], date }],
  sources: [{ id: 'NOAA_NHC', url: 'https://www.nhc.noaa.gov/' }],
});

test('storms start off and enabled markers open source-attributed details at the reported location', async ({ page }) => {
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
  const toggle = page.getByRole('radio', { name: 'Storms', exact: true });
  const none = page.getByRole('radio', { name: 'None' });
  await expect(none).toBeChecked();
  expect(requests).toBe(0);
  await none.press('ArrowLeft');
  await expect(toggle).toBeChecked();
  await expect(none).not.toBeChecked();
  await expect(page.locator('#storm-status')).toContainText('1 tropical cyclone');
  await expect(page.locator('#storm-status')).toBeHidden();
  expect(requests).toBe(1);

  const marker = page.getByRole('button', { name: 'Hurricane Ada' });
  const map = await page.locator('#earth').boundingBox();
  const markerBox = await marker.boundingBox();
  if (!map || !markerBox) throw new Error('Expected map and marker to be visible');
  const subsolar = solarPosition(new Date(now));
  const markerX = map.x + mapFractionAtLongitude(-90, subsolar.longitude) * map.width;
  expect(markerBox.x + markerBox.width / 2).toBeCloseTo(markerX, 0);
  expect(markerBox.y + markerBox.height / 2).toBeCloseTo(map.y + map.height / 3, 0);

  await marker.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('region', { name: 'Tropical cyclone reports' });
  await expect(panel.getByRole('heading', { name: 'Hurricane Ada' })).toBeFocused();
  await expect(panel).toContainText('10 Jul 2026, 12:00 UTC');
  await expect(panel).toContainText('Latitude 30.0');
  await expect(page.locator('#storm-track')).toBeHidden();
  await expect(panel.getByRole('link', { name: 'NOAA National Hurricane Center' })).toHaveAttribute('href', 'https://www.nhc.noaa.gov/');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(marker).toBeFocused();
  await page.setViewportSize({ width: 844, height: 300 });
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await page.getByRole('button', { name: 'Storm reports', exact: true }).click();
  await expect(page.locator('#about')).toBeHidden();
  await expect(panel.getByRole('button', { name: 'Close storm reports' })).toBeInViewport();
  await panel.getByRole('button', { name: 'Close storm reports' }).click();
  await expect(toggle).toBeFocused();
  await none.check();
  await expect(toggle).not.toBeChecked();
  await expect(marker).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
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
  await page.getByRole('radio', { name: 'Storms', exact: true }).check();
  const marker = page.getByRole('button', { name: 'Tropical Cyclone 08P' });
  const track = page.locator('#storm-track');
  await expect(marker).toBeVisible();
  await expect(track).toBeHidden();
  await marker.press('Enter');
  await expect(marker).toHaveAttribute('aria-current', 'true');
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
  await expect(marker).toBeFocused();
});

test('storms distinguish unavailable, empty, and out-of-date reports', async ({ page, context }) => {
  await page.clock.setFixedTime(new Date('2026-07-10T17:00:00Z'));
  let response: { status?: number; json?: unknown } = { status: 503 };
  await page.route(feed, (route) => route.fulfill(response));
  await page.goto('./');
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
  await expect(status).toBeHidden();
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(status).toBeVisible();
  await context.setOffline(true);
  await expect(status).toHaveText('Storm reports unavailable offline.');
  response = { json: { events: [report('2026-07-10T12:00:00Z')] } };
  await context.setOffline(false);
  await expect(page.getByRole('button', { name: 'Hurricane Ada' })).toBeVisible();
});

test('the selected GOES-West cyclone loads a bounded, timestamped loop on demand', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-23T16:34:00Z') });
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 678;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#5696d3';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg').split(',')[1];
  });
  await page.route(feed, (route) => route.fulfill({ json: { events: [{
    ...report('2026-12-23T06:00:00Z'),
    title: 'Tropical Cyclone 08P',
    geometry: [
      { type: 'Point', coordinates: [-148.6, -12.5], date: '2026-12-23T06:00:00Z' },
      { type: 'Point', coordinates: [-148.2, -12], date: '2026-12-23T00:00:00Z' },
    ],
  }] } }));
  const downloads: string[] = [];
  await page.route('https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/13/**', (route) => {
    const url = route.request().url();
    downloads.push(url);
    if (url.includes('20263571430_')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(image, 'base64') });
  });
  await page.goto('./');
  await page.getByRole('radio', { name: 'Storms', exact: true }).check();
  await page.getByRole('button', { name: 'Tropical Cyclone 08P' }).press('Enter');
  const track = page.locator('#storm-track');
  await expect(track).toBeVisible();
  expect(downloads).toEqual([]);
  await page.getByRole('button', { name: 'Play satellite loop' }).click();
  const pause = page.getByRole('button', { name: 'Pause satellite loop' });
  await expect(pause).toBeVisible();
  await expect(page.locator('#storm-satellite-figure')).toBeVisible();
  await expect(page.locator('#storm-satellite-status')).toContainText('6 frames');
  await expect(track).toBeVisible();
  expect(downloads).toHaveLength(7);
  expect(downloads.at(-1)).toContain('20263571610_GOES18-ABI-FD-13-678x678.jpg');
  const time = page.locator('#storm-satellite-time');
  const first = await time.getAttribute('datetime');
  await expect(time).not.toHaveAttribute('datetime', first!);
  await pause.click();
  const paused = await time.getAttribute('datetime');
  await page.clock.runFor(1000);
  await expect(time).toHaveAttribute('datetime', paused!);
  await page.keyboard.press('Escape');
  await expect(track).toBeHidden();
  await expect(page.locator('#storm-satellite-figure')).toBeHidden();
});
