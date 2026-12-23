import { expect, test, type Page } from '@playwright/test';
import { longitudeAtMapFraction, mapFractionAtLongitude, solarElevation, solarPosition } from '../src/solar';
import { mockIss } from './fixtures';

test.beforeEach(async ({ page }) => {
  await mockIss(page);
  await page.route('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms',
    (route) => route.fulfill({ json: { events: [] } }));
});

async function expectReadableCityLabels(page: Page) {
  const labels = page.locator('.city-label:visible');
  await expect(labels.first()).toBeVisible();
  await expect.poll(() => labels.evaluateAll((elements) => {
    const map = document.querySelector('#map-stage')!.getBoundingClientRect();
    const boxes = elements.map((element) => element.getBoundingClientRect());
    return elements.filter((_, i) => {
      const a = boxes[i];
      return a.left < map.left || a.right > map.right || a.top < map.top || a.bottom > map.bottom
        || boxes.slice(i + 1).some((b) => a.left < b.right && a.right > b.left
          && a.top < b.bottom && a.bottom > b.top);
    }).map((element) => element.textContent);
  })).toEqual([]);
}

test('centers the moving map on the Sun and resolves hovered civil time', async ({ page }) => {
  const instant = new Date('2026-01-02T15:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await expect(page.locator('#local-time')).toContainText('10:00:00 AM');
  await expect(page.locator('#utc-time')).toHaveText('15:00:00 UTC');
  await expect(page.locator('#hour-strip')).toHaveCount(0);

  const map = await page.locator('#map-stage').boundingBox();
  if (!map) throw new Error('Expected the world clock map to be visible');
  const nearDarwin = { latitude: -16.46, longitude: 130.84 };
  const subsolar = solarPosition(instant);
  const offset = ((nearDarwin.longitude - subsolar.longitude + 540) % 360 + 360) % 360 - 180;
  const x = map.x + ((offset + 180) / 360) * map.width;
  const y = map.y + ((90 - nearDarwin.latitude) / 180) * map.height;
  await page.mouse.move(x, y);

  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText('12:30:00 AM');
  await expect(tooltip).toContainText('Sat, Jan 3');
  await expect(tooltip).toContainText('Australian Central Standard Time');
  await expect(tooltip).toContainText('Approximate time zone');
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

test('current-offset boundaries span land and oceans without dividing places showing the same time', async ({ page }) => {
  const instant = new Date('2026-07-10T17:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.getByRole('button', { name: 'Cities', exact: true }).click();
  const map = await page.locator('#earth').boundingBox();
  if (!map) throw new Error('Expected the map');
  for (const [latitude, longitude, zone, time] of [
    [34, -112, 'America/Phoenix', '10:00:00 AM'],
    [34, -106.3, 'America/Denver', '11:00:00 AM'],
  ] as const) {
    const x = map.x + mapFractionAtLongitude(longitude, solarPosition(instant).longitude) * map.width;
    const y = map.y + (90 - latitude) / 180 * map.height;
    await page.mouse.move(x, y);
    await expect(page.locator('#city-offset')).toContainText(zone);
    await expect(page.locator('#city-time')).toHaveText(time);
  }
  const orange = await page.locator('#timezone-boundaries').evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 240 && pixels[i + 1] > 120 && pixels[i + 1] < 200 && pixels[i + 2] < 120) count++;
    }
    return count;
  });
  expect(orange).toBeGreaterThan(300);
  const counts = await page.locator('#timezone-boundaries').evaluate((canvas: HTMLCanvasElement, center) => {
    const context = canvas.getContext('2d')!;
    const count = (latitude: number, longitude: number) => {
      const offset = ((longitude - center + 540) % 360 + 360) % 360 - 180;
      const x = Math.round((offset + 180) / 360 * canvas.width);
      const y = Math.round((90 - latitude) / 180 * canvas.height);
      const pixels = context.getImageData(x - 3, y - 3, 7, 7).data;
      let visible = 0;
      for (let i = 3; i < pixels.length; i += 4) if (pixels[i]) visible++;
      return visible;
    };
    return {
      arizona: count(32.5, -109.125),
      franceGermany: count(48.5, 7.875),
      atlanticBoundary: count(35, -37.5),
      atlanticInterior: count(35, -30),
    };
  }, solarPosition(instant).longitude);
  expect(counts.arizona).toBeGreaterThan(0);
  expect(counts.franceGermany).toBe(0);
  expect(counts.atlanticBoundary).toBeGreaterThan(0);
  expect(counts.atlanticInterior).toBe(0);
  for (const [timestamp, boundaryVisible] of [
    ['2026-03-08T08:59:00Z', false],
    ['2026-03-08T09:01:00Z', true],
  ] as const) {
    const date = new Date(timestamp);
    const center = solarPosition(date).longitude;
    await page.clock.setFixedTime(date);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const london = page.getByRole('button', { name: 'Local time in London', exact: true, includeHidden: true });
    await expect.poll(() => london.evaluate((marker) => Number.parseFloat(marker.style.left)))
      .toBeCloseTo(mapFractionAtLongitude(-0.125278, center) * 100, 4);
    const visible = await page.locator('#timezone-boundaries').evaluate((canvas: HTMLCanvasElement, longitudeAtCenter) => {
      const longitude = -109.125;
      const offset = ((longitude - longitudeAtCenter + 540) % 360 + 360) % 360 - 180;
      const x = Math.round((offset + 180) / 360 * canvas.width);
      const y = Math.round((90 - 32.5) / 180 * canvas.height);
      const pixels = canvas.getContext('2d')!.getImageData(x - 3, y - 3, 7, 7).data;
      return pixels.some((value, i) => i % 4 === 3 && value > 0);
    }, center);
    expect(visible).toBe(boundaryVisible);
  }
});

test('major-city dots align with their coordinates on the map and in PNG exports', async ({ page }) => {
  const instant = new Date('2026-01-02T15:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();

  const toggle = page.getByRole('button', { name: 'Cities', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#city-markers')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expectReadableCityLabels(page);
  await expect(page.locator('#city-markers .city-marker')).toHaveCount(46);
  await expect(page.getByRole('button', { name: 'Local time in Paris', exact: true })).toHaveCount(0);
  const riyadh = page.getByRole('button', { name: 'Local time in Riyadh', exact: true });
  await expect(riyadh).toHaveClass(/\blabel-left\b/);
  await expect(riyadh.getByText('Riyadh', { exact: true })).toBeVisible();
  for (const city of ['Los Angeles', 'Seattle', 'Miami', 'Hong Kong', 'Dubai', 'Casablanca',
    'Buenos Aires', 'Santiago', 'Lima', 'Bogotá', 'Lagos', 'Nairobi', 'Perth', 'Auckland', 'Singapore', 'Shanghai',
    'Cape Town',
    'Berlin', 'Madrid', 'Rome', 'Istanbul']) {
    await expect(page.getByRole('button', { name: `Local time in ${city}`, exact: true })).toBeVisible();
  }

  const london = page.getByRole('button', { name: 'Local time in London' });
  const londonDot = london.locator('.city-dot');
  const longitude = -0.125278;
  const yFraction = (90 - 51.508333) / 180;
  const xFraction = mapFractionAtLongitude(longitude, solarPosition(instant).longitude);
  const map = await page.locator('#earth').boundingBox();
  const dot = await londonDot.boundingBox();
  if (!map || !dot) throw new Error('Expected the map and London dot to be visible');
  expect(dot.x + dot.width / 2).toBeCloseTo(map.x + xFraction * map.width, 0);
  expect(dot.y + dot.height / 2).toBeCloseTo(map.y + yFraction * map.height, 0);
  await london.getByText('London', { exact: true }).hover();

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
  const dotPixel = await page.evaluate(async ({ base64, xFraction, yFraction }) => {
    const mapCanvas = document.querySelector<HTMLCanvasElement>('#earth');
    if (!mapCanvas) throw new Error('Expected the map');
    const scale = mapCanvas.width / mapCanvas.getBoundingClientRect().width;
    const x = Math.floor(xFraction * mapCanvas.width);
    const y = Math.floor(yFraction * mapCanvas.height);
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const pixels = new OffscreenCanvas(image.width, image.height);
    const context = pixels.getContext('2d');
    if (!context) throw new Error('Expected an image canvas');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(x, y, 1, 1).data);
  }, { base64: Buffer.concat(imageChunks).toString('base64'), xFraction, yFraction });
  expect(dotPixel.slice(0, 3)).toEqual([0xe5, 0xce, 0x96]);

  await page.setViewportSize({ width: 390, height: 844 });

  const evening = new Date('2026-01-02T23:30:00Z');
  await page.clock.setFixedTime(evening);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const mobileMap = await page.locator('#earth').boundingBox();
  if (!mobileMap) throw new Error('Expected the mobile map to be visible');
  const eveningX = mobileMap.x + mapFractionAtLongitude(longitude, solarPosition(evening).longitude) * mobileMap.width;
  await expect.poll(async () => {
    const bounds = await londonDot.boundingBox();
    if (!bounds) throw new Error('Expected the London dot to be visible');
    return Math.abs(bounds.x + bounds.width / 2 - eveningX);
  }).toBeLessThan(0.5);
  await expectReadableCityLabels(page);
});

test('city popups open with the current time and keep ticking across midnight', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-02T14:59:57Z'));
  await page.goto('./');
  await page.clock.setFixedTime(new Date('2026-01-02T14:59:59Z'));
  await expect(page.locator('#utc-time')).toHaveText('14:59:59 UTC');
  await page.getByRole('button', { name: 'Local time in Tokyo' }).focus();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('11:59:59 PM');
  await expect(tooltip).toContainText('Fri, Jan 2');

  await page.clock.setFixedTime(new Date('2026-01-02T15:00:02Z'));
  await expect(tooltip).toContainText('12:00:02 AM');
  await expect(tooltip).toContainText('Sat, Jan 3');
});

test('new cities show their own civil times and local dates', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-02T15:00:00Z'));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  for (const [city, time, zone, date] of [
    ['Buenos Aires', '12:00:00 PM', 'America/Argentina/Buenos_Aires', 'Fri, Jan 2'],
    ['Santiago', '12:00:00 PM', 'America/Santiago', 'Fri, Jan 2'],
    ['Lima', '10:00:00 AM', 'America/Lima', 'Fri, Jan 2'],
    ['Bogotá', '10:00:00 AM', 'America/Bogota', 'Fri, Jan 2'],
    ['Lagos', '4:00:00 PM', 'Africa/Lagos', 'Fri, Jan 2'],
    ['Nairobi', '6:00:00 PM', 'Africa/Nairobi', 'Fri, Jan 2'],
    ['Perth', '11:00:00 PM', 'Australia/Perth', 'Fri, Jan 2'],
    ['Darwin', '12:30:00 AM', 'Australia/Darwin', 'Sat, Jan 3'],
    ['Auckland', '4:00:00 AM', 'Pacific/Auckland', 'Sat, Jan 3'],
    ['Singapore', '11:00:00 PM', 'Asia/Singapore', 'Fri, Jan 2'],
    ['Shanghai', '11:00:00 PM', 'Asia/Shanghai', 'Fri, Jan 2'],
    ['Berlin', '4:00:00 PM', 'Europe/Berlin', 'Fri, Jan 2'],
    ['Madrid', '4:00:00 PM', 'Europe/Madrid', 'Fri, Jan 2'],
    ['Rome', '4:00:00 PM', 'Europe/Rome', 'Fri, Jan 2'],
    ['Istanbul', '6:00:00 PM', 'Europe/Istanbul', 'Fri, Jan 2'],
    ['Nuuk', '1:00:00 PM', 'America/Nuuk', 'Fri, Jan 2'],
    ['Reykjavík', '3:00:00 PM', 'Atlantic/Reykjavik', 'Fri, Jan 2'],
    ['Kolkata', '8:30:00 PM', 'Asia/Kolkata', 'Fri, Jan 2'],
    ['Timbuktu', '3:00:00 PM', 'Africa/Bamako', 'Fri, Jan 2'],
    ['Montréal', '10:00:00 AM', 'America/Toronto', 'Fri, Jan 2'],
    ['Honolulu', '5:00:00 AM', 'Pacific/Honolulu', 'Fri, Jan 2'],
    ['Easter Island', '10:00:00 AM', 'Pacific/Easter', 'Fri, Jan 2'],
    ['Oslo', '4:00:00 PM', 'Europe/Oslo', 'Fri, Jan 2'],
    ['Helsinki', '5:00:00 PM', 'Europe/Helsinki', 'Fri, Jan 2'],
    ['New Delhi', '8:30:00 PM', 'Asia/Kolkata', 'Fri, Jan 2'],
    ['Chennai', '8:30:00 PM', 'Asia/Kolkata', 'Fri, Jan 2'],
    ['Cape Town', '5:00:00 PM', 'Africa/Johannesburg', 'Fri, Jan 2'],
    ['Beijing', '11:00:00 PM', 'Asia/Shanghai', 'Fri, Jan 2'],
    ['Taipei', '11:00:00 PM', 'Asia/Taipei', 'Fri, Jan 2'],
    ['Riyadh', '6:00:00 PM', 'Asia/Riyadh', 'Fri, Jan 2'],
    ['Baghdad', '6:00:00 PM', 'Asia/Baghdad', 'Fri, Jan 2'],
  ]) {
    await page.getByRole('button', { name: `Local time in ${city}`, exact: true }).focus();
    await expect(page.locator('#city-name')).toHaveText(city);
    await expect(page.locator('#city-time')).toHaveText(time);
    await expect(page.locator('#city-offset')).toContainText(zone);
    await expect(page.locator('#city-date')).toHaveText(date);
  }
});

test('experimental ocean relief can be compared with the original colors and remembered', async ({ page }) => {
  const instant = new Date('2026-03-20T12:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await page.getByRole('button', { name: 'About' }).click();
  const toggle = page.getByRole('checkbox', { name: 'Ocean-floor relief (experimental)' });
  await expect(toggle).toBeChecked();

  const x = Math.floor(mapFractionAtLongitude(0, solarPosition(instant).longitude) * 1440);
  const readOceanPixel = () => page.locator('#earth').evaluate((canvas, pixelX) => {
    const context = (canvas as HTMLCanvasElement).getContext('2d');
    if (!context) throw new Error('Expected the Earth canvas');
    return Array.from(context.getImageData(pixelX, 360, 1, 1).data);
  }, x);
  const reliefColor = await readOceanPixel();
  await toggle.uncheck();
  await expect.poll(readOceanPixel).not.toEqual(reliefColor);
  await page.reload();
  await expect(page.locator('#loading')).toBeHidden();
  await page.getByRole('button', { name: 'About' }).click();
  await expect(toggle).not.toBeChecked();
});

test('crowded names yield to dots that still open city popups on small screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.clock.setFixedTime(new Date('2026-01-02T12:00:00Z'));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const toggle = page.getByRole('button', { name: 'Cities', exact: true });
  await expect(page.locator('#city-markers .city-dot:visible')).toHaveCount(46);
  await expectReadableCityLabels(page);

  const dotOnly = page.locator('.city-marker.dot-only').first();
  await expect(dotOnly).toBeVisible();
  const name = await dotOnly.locator('.city-label').textContent();
  if (!name) throw new Error('Expected a city name for the dot');
  await expect(dotOnly.locator('.city-label')).toBeHidden();
  await dotOnly.focus();
  await expect(page.locator('#city-name')).toHaveText(name);
  await expect(page.getByRole('tooltip')).toBeVisible();
  await toggle.press('Enter');
  await expect(page.getByRole('tooltip')).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.click();
  await expect(page.locator('#city-markers .city-dot:visible')).toHaveCount(46);
  await expectReadableCityLabels(page);
});
