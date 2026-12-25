import { expect, test, type Page } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';
import { mapPosition, regionView } from '../src/map-view';
import { blueMarbleTiles } from './fixtures';
import { bermudaCountry, bermudaRegion, borderStyles, florida, floridaBorders, northAmerica, snap, unitedStates, zoomOut } from './geographic-helpers';

test.use({ serviceWorkers: 'block' });

async function zoomAt(page: Page, x: number, y: number) {
  await page.mouse.move(x, y);
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, -120);
}

for (const backend of ['WebGL 2', 'Canvas 2D']) {
  test(`regional zoom keeps geography and sunlight aligned in ${backend}`, async ({ page }) => {
    if (backend === 'Canvas 2D') {
      await page.addInitScript(
        "const getContext = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...options) { if (type === 'webgl2') return null; return getContext.call(this, type, ...options); };",
      );
    }
    await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
      lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
    })));
    await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
    const [png, transparentRelief] = await page.evaluate(() => {
      const tile = document.createElement('canvas');
      tile.width = 64;
      tile.height = 32;
      const ctx = tile.getContext('2d')!;
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, 64, 32);
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(44, 16, 16, 8);
      const surface = tile.toDataURL().split(',')[1];
      ctx.clearRect(0, 0, tile.width, tile.height);
      return [surface, tile.toDataURL().split(',')[1]];
    });
    await page.route(/\/textures\/\d{2}\.jpg$/, (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
    await page.route('**/textures/ocean-relief.png', (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(transparentRelief, 'base64') }));
    const instant = new Date('2026-03-20T12:00:00Z');
    await page.clock.setFixedTime(instant);
    await page.goto('./');
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#render-quality')).toContainText(backend);
    const map = page.locator('#earth');
    const box = await map.boundingBox();
    if (!box) throw new Error('Expected the world map');
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const sample = (position = { x: 0.5, y: 0.5 }) => map.evaluate((canvas: HTMLCanvasElement, point) => {
      const x = Math.floor(canvas.width * point.x), y = Math.floor(canvas.height * point.y);
      const gl = canvas.getContext('webgl2');
      if (!gl) return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data.slice(0, 3));
      const pixel = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel.slice(0, 3));
    }, position);
    const darwin = page.getByRole('button', { name: 'Local time in Darwin' });
    const london = page.getByRole('button', { name: 'Local time in London' });
    const darwinBefore = await darwin.boundingBox();
    if (!darwinBefore) throw new Error('Expected the Darwin marker');
    expect(await sample()).toEqual([255, 0, 0]);

    const oceania = regionView(170, -12.5, 2.16);
    const regionalPoint = mapPosition(oceania, 130.84, -16.46);
    await zoomAt(page, box.x + mapFractionAtLongitude(130.84, solarPosition(instant).longitude) * box.width,
      box.y + (90 + 16.46) / 180 * box.height);
    await expect(page.locator('#notice')).toHaveText('Oceania');
    await expect.poll(async () => {
      const [red, , blue] = await sample(regionalPoint);
      return red === 0 && blue > 0 && blue < 60;
    }).toBe(true);
    await expect(london).toBeHidden();
    await page.mouse.move(box.x + regionalPoint.x * box.width, box.y + regionalPoint.y * box.height);
    await expect(page.getByRole('tooltip')).toContainText('Australia/Darwin');
    const regionalDarwin = await darwin.boundingBox();
    if (!regionalDarwin) throw new Error('Expected the Darwin marker in the regional view');
    await zoomAt(page, box.x + regionalPoint.x * box.width, box.y + regionalPoint.y * box.height);
    await expect(page.locator('#notice')).toHaveText('Australia');
    await expect.poll(async () => (await darwin.boundingBox())?.x).not.toBeCloseTo(regionalDarwin.x, 0);
    await zoomOut(page);
    await expect.poll(async () => (await darwin.boundingBox())?.y).toBeCloseTo(regionalDarwin.y, 0);
    await zoomOut(page);
    await expect.poll(sample).toEqual([255, 0, 0]);
    await expect(london).toBeVisible();
    await expect.poll(async () => (await darwin.boundingBox())?.x).toBeCloseTo(darwinBefore.x, 0);
    await page.mouse.click(center.x, center.y);
    await expect(page.locator('#location')).toContainText('Daylight');
    await zoomAt(page, box.x + mapFractionAtLongitude(130.84, solarPosition(instant).longitude) * box.width,
      box.y + (90 + 16.46) / 180 * box.height);
    await expect(london).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(london).toBeVisible();
  });
}

test('snaps to country and subdivision views with solid outlines and dotted internal borders', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const borders = page.locator('#country-borders');
  const countryNames = page.getByRole('group', { name: 'Country names' });
  await expect(borders).toBeHidden();
  await expect(countryNames).toBeHidden();
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, -81.65, 28.5, 'North America');
  await expect(borders).toBeVisible();
  await expect(countryNames.getByText('Canada', { exact: true })).toBeVisible();
  await expect.poll(() => borderStyles(page, northAmerica, [
    [[-122.789, 48.993], [-95.162, 48.992]],
    [[-102.04, 37], [-102.051, 40]],
  ])).toEqual(['solid', 'none']);
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await expect(countryNames).toBeHidden();
  const canadaProvinceBorder = [[-109.9998, 51], [-109.9997, 52]] as const;
  const countryStyles = () => borderStyles(page, unitedStates, [
    [[-102.04, 37], [-102.051, 40]],
    [[-122.789, 48.993], [-95.162, 48.992]],
    canadaProvinceBorder,
  ]);
  await expect.poll(countryStyles).toEqual(['dotted', 'solid', 'none']);
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  const miami = page.getByRole('button', { name: 'Local time in Miami' });
  await expect(miami).toBeVisible();
  await expect.poll(() => borderStyles(page, florida, floridaBorders)).toEqual(['dotted', 'solid']);
  await zoomOut(page);
  await expect.poll(countryStyles).toEqual(['dotted', 'solid', 'none']);
  await snap(page, unitedStates, -112, 51.5, 'Alberta, Canada');
  const alberta = regionView(-115, 54.4965, 0.9 * 180 / 11.007);
  await expect.poll(() => borderStyles(page, alberta, [canadaProvinceBorder])).toEqual(['dotted']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Local time in London' })).toBeVisible();
  await expect(borders).toBeHidden();
});

test('country outlines cross the antimeridian without a false border along it', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  await page.route('**/geography/countries.json', (route) => route.fulfill({ json: [{
    code: 'FIX', name: 'Dateline Islands', continent: 'Oceania', polygons: [
      [[[176, -20], [180, -20], [180, -14], [176, -14], [176, -20]]],
      [[[-180, -20], [-176, -20], [-176, -14], [-180, -14], [-180, -20]]],
    ],
  }] }));
  const instant = new Date('2026-03-20T00:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, 178, -17, 'Oceania');
  await snap(page, regionView(170, -12.5, 2.16), 178, -17, 'Dateline Islands');
  await expect.poll(() => borderStyles(page, regionView(-180, -17, 27), [
    [[178, -20], [-178, -20]],
    [[180, -19], [180, -15]],
  ])).toEqual(['solid', 'none']);
});

for (const [name, view, longitude, latitude, territory, names] of [
  ['Central America', regionView(-84.5, 12.75, 12), -84.1, 9.95, 'Costa Rica',
    ['Belize', 'Guatemala', 'El Salvador', 'Honduras', 'Nicaragua', 'Costa Rica', 'Panama']],
  ['Caribbean', regionView(-72, 18.5, 0.9 * 180 / 19), -66.4, 18.2, 'Puerto Rico',
    ['Cuba', 'Haiti', 'Dominican Republic', 'Puerto Rico']],
] as const) {
  test(`snaps to ${name} and then ${territory}`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
      lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
    })));
    await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
    const instant = new Date('2026-03-20T18:00:00Z');
    await page.clock.setFixedTime(instant);
    await page.goto('./');
    await expect(page.locator('#loading')).toBeHidden();
    const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
    await snap(page, world, longitude, latitude, name);
    await expect(page.locator('#map-stage')).toHaveClass(/\bregion-view\b/);
    const borders = page.locator('#country-borders');
    await expect(borders).toBeVisible();
    const countryNames = page.getByRole('group', { name: 'Country names' });
    for (const label of names) await expect(countryNames.getByText(label, { exact: true })).toBeVisible();
    if (name === 'Caribbean') {
      await expect(countryNames.getByText('Barbados', { exact: true })).toBeVisible();
      await expect.poll(() => borderStyles(page, view, [
        [[-59.643, 13.15], [-59.647, 13.303]],
        [[-63.123, 18.069], [-63.011, 18.069]],
        [[-66.813, 18.493], [-66.189, 18.476]],
      ])).toEqual(['none', 'solid', 'solid']);
    }
    await snap(page, view, longitude, latitude, territory);
    await expect(borders).toBeVisible();
    await expect(countryNames).toBeHidden();
    if (name === 'Caribbean') {
      await zoomOut(page);
      await expect(countryNames).toBeVisible();
      await snap(page, view, -59.56, 13.17, 'Barbados');
      await expect(borders).toBeHidden();
    }
  });
}

test('keeps Bermuda borderless until parish zoom while preserving its regional name', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  await page.clock.setFixedTime(new Date('2026-03-20T18:00:00Z'));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const label = page.getByRole('button', { name: 'Local time in Hamilton', exact: true }).getByText('Hamilton', { exact: true });
  await label.hover();
  await page.mouse.wheel(0, -120);
  await expect(page.locator('#notice')).toHaveText('Bermuda region');
  await expect(page.locator('#map-stage')).toHaveClass(/\bregion-view\b/);
  const borders = page.locator('#country-borders');
  await expect(borders).toBeVisible();
  const coastline = [[[-64.8197, 32.2675], [-64.7809, 32.2875]]] as const;
  await expect.poll(() => borderStyles(page, bermudaRegion, coastline)).toEqual(['none']);
  await expect(page.getByRole('group', { name: 'Country names' }).getByText('Bermuda', { exact: true })).toBeVisible();
  await snap(page, bermudaRegion, -64.81, 32.27, 'Bermuda');
  await expect(borders).toBeHidden();
  await snap(page, bermudaCountry, -64.81, 32.27, 'Warwick, Bermuda');
  await expect(borders).toBeVisible();
  await expect.poll(() => borderStyles(page, regionView(-64.8106, 32.2721, 4096), coastline)).toEqual(['solid']);
});

test('reports missing boundaries, retries, and uses the geographic region of overseas land', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.route('**/geography/countries.json', (route) => route.fulfill({ status: 503 }));
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, -52.6, 4.5, 'Geographic boundaries are unavailable. Try again when online.');
  await page.unroute('**/geography/countries.json');
  await snap(page, world, -140, 0, 'No land boundary found here. Try another location.');
  await snap(page, world, -52.6, 4.5, 'South America');
});

test('snaps to a first-level subdivision outside North America', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  const instant = new Date('2026-03-20T12:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, 11.58, 48.15, 'Europe');
  const countryNames = page.getByRole('group', { name: 'Country names' });
  for (const name of ['France', 'Germany', 'Italy']) {
    await expect(countryNames.getByText(name, { exact: true })).toBeVisible();
  }
  await snap(page, regionView(19.5, 58, 3.375), 11.58, 48.15, 'Germany');
  await snap(page, regionView(10.4375, 51.169, 0.9 * 180 / 7.78), 11.58, 48.15, 'Bayern, Germany');
});

test('France snaps to its European land rather than the Atlantic', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  const instant = new Date('2026-03-20T12:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, 2.35, 48.86, 'Europe');
  await snap(page, regionView(19.5, 58, 3.375), 2.35, 48.86, 'France');
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the country map');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('tooltip')).toContainText('Europe/Paris');
  await snap(page, regionView(2.3945, 46.241, 0.9 * 180 / 9.712), 2.35, 48.86, 'Paris, France');
});

test('Portugal snaps to the mainland instead of centering between islands', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  await page.route(blueMarbleTiles, (route) => route.fulfill({ status: 404 }));
  const instant = new Date('2026-03-20T12:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  await snap(page, { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 }, -8, 39.5, 'Europe');
  await snap(page, regionView(19.5, 58, 3.375), -8, 39.5, 'Portugal');
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the country map');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole('tooltip')).toContainText('Europe/Lisbon');
});

async function gesturePoint(page: Page) {
  await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
    lights: false, cities: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
  })));
  const instant = new Date('2026-03-20T18:00:00Z');
  await page.clock.setFixedTime(instant);
  await page.goto('./');
  await expect(page.locator('#loading')).toBeHidden();
  const box = await page.locator('#earth').boundingBox();
  if (!box) throw new Error('Expected the world map');
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  const point = mapPosition(world, -81.65, 28.5);
  return { x: Math.round(box.x + point.x * box.width), y: Math.round(box.y + point.y * box.height) };
}

test('scrolling over the map snaps in and back out', async ({ page }) => {
  const { x, y } = await gesturePoint(page);
  const stage = page.locator('#map-stage');
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -120);
  await expect(stage).toHaveClass(/\bregion-view\b/);
  await page.mouse.wheel(0, 120);
  await expect(stage).not.toHaveClass(/\bregion-view\b/);
});

test('clicks inspect without zooming, while mouse dragging pans country and state views', async ({ page }) => {
  const { x, y } = await gesturePoint(page);
  const stage = page.locator('#map-stage');
  const notice = page.locator('#notice');
  await page.keyboard.down('Control');
  await page.mouse.dblclick(x, y);
  await page.keyboard.up('Control');
  await expect(stage).not.toHaveClass(/\bregion-view\b/);
  await expect(page.locator('#location')).toContainText('Sun altitude');

  const instant = new Date('2026-03-20T18:00:00Z');
  const world = { longitude: solarPosition(instant).longitude, latitude: 0, zoom: 1 };
  await snap(page, world, -81.65, 28.5, 'North America');
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  const map = page.locator('#earth');
  const box = await map.boundingBox();
  if (!box) throw new Error('Expected the country map');
  const inspect = async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    return page.locator('#location').textContent();
  };
  const before = await inspect();
  const drag = async () => {
    await page.mouse.move(box.x + box.width * .45, box.y + box.height * .45);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .65, box.y + box.height * .55, { steps: 4 });
    await page.mouse.up();
    await expect(notice).toBeEmpty();
    await expect(page.locator('#location')).toBeEmpty();
  };
  await drag();
  await expect(stage).toHaveClass(/\bregion-view\b/);
  await expect.poll(inspect).not.toBe(before);
  await zoomOut(page);
  await expect(page.getByRole('group', { name: 'Country names' }).getByText('Canada', { exact: true })).toBeVisible();
  await snap(page, northAmerica, -81.65, 28.5, 'United States of America');
  await snap(page, unitedStates, -81.65, 28.5, 'Florida, United States of America');
  const stateBefore = await inspect();
  await drag();
  await expect.poll(inspect).not.toBe(stateBefore);
});

test.describe('touch zoom', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 420, height: 800 } });

  test('spreading and pinching zoom one step at a time without triggering a click', async ({ page }) => {
    const { x, y } = await gesturePoint(page);
    const stage = page.locator('#map-stage');
    const session = await page.context().newCDPSession(page);
    const pinch = async (x: number, y: number, from: number, to: number, changed: () => Promise<void>) => {
      const points = (radius: number) => [{ x: x - radius, y, id: 1 }, { x: x + radius, y, id: 2 }];
      expect(await page.evaluate((starts) => starts.map(({ x, y }) => document.elementFromPoint(x, y)?.id),
        points(from))).toEqual(['earth', 'earth']);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(from) });
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(to) });
      await changed();
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await pinch(x, y, 12, 40, () => expect(stage).toHaveClass(/\bregion-view\b/));
    await expect(stage).toHaveClass(/\bregion-view\b/);
    const box = await page.locator('#earth').boundingBox();
    if (!box) throw new Error('Expected the regional map');
    await pinch(Math.round(box.x + box.width / 4), Math.round(box.y + box.height / 2), 40, 12,
      () => expect(stage).not.toHaveClass(/\bregion-view\b/));
    await expect(stage).not.toHaveClass(/\bregion-view\b/);
    await page.locator('#earth').tap();
    await expect(page.locator('#location')).toContainText('Sun altitude');
  });
});
