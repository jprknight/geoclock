import { expect, test, type Page } from '@playwright/test';
import { mapFractionAtLongitude, solarPosition } from '../src/solar';

test.use({ serviceWorkers: 'block' });

async function zoomAt(page: Page, x: number, y: number) {
  await page.keyboard.down('Control');
  await page.mouse.dblclick(x, y);
  await page.keyboard.up('Control');
}

for (const backend of ['WebGL 2', 'Canvas 2D']) {
  test(`regional zoom keeps geography and sunlight aligned in ${backend}`, async ({ page }) => {
    if (backend === 'Canvas 2D') {
      await page.addInitScript(
        "const getContext = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function(type, ...options) { if (type === 'webgl2') return null; return getContext.call(this, type, ...options); };",
      );
    }
    await page.addInitScript(() => localStorage.setItem('earth-settings', JSON.stringify({
      lights: false, oceanRelief: false, iss: false, weatherOverlay: 'none', autoHide: false, brightness: 0.1,
    })));
    await page.route('https://gibs.earthdata.nasa.gov/wmts/epsg3857/**', (route) => route.fulfill({ status: 404 }));
    const png = await page.evaluate(() => {
      const tile = document.createElement('canvas');
      tile.width = 64;
      tile.height = 32;
      const ctx = tile.getContext('2d')!;
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, 64, 32);
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(44, 16, 16, 8);
      return tile.toDataURL().split(',')[1];
    });
    await page.route(/\/textures\/\d{2}\.jpg$/, (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
    const instant = new Date('2026-03-20T12:00:00Z');
    await page.clock.setFixedTime(instant);
    await page.goto('./');
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#render-quality')).toContainText(backend);
    const map = page.locator('#earth');
    const box = await map.boundingBox();
    if (!box) throw new Error('Expected the world map');
    const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const sample = () => map.evaluate((canvas: HTMLCanvasElement) => {
      const x = Math.floor(canvas.width / 2), y = Math.floor(canvas.height / 2);
      const gl = canvas.getContext('webgl2');
      if (!gl) return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data.slice(0, 3));
      const pixel = new Uint8Array(4);
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Array.from(pixel.slice(0, 3));
    });
    const darwin = page.getByRole('button', { name: 'Local time in Darwin' });
    const london = page.getByRole('button', { name: 'Local time in London' });
    const darwinBefore = await darwin.boundingBox();
    if (!darwinBefore) throw new Error('Expected the Darwin marker');
    expect(await sample()).toEqual([255, 0, 0]);

    await zoomAt(page, box.x + mapFractionAtLongitude(130.84, solarPosition(instant).longitude) * box.width,
      box.y + (90 + 16.46) / 180 * box.height);
    await expect.poll(async () => {
      const [red, , blue] = await sample();
      return red === 0 && blue > 0 && blue < 60;
    }).toBe(true);
    await expect(london).toBeHidden();
    await page.mouse.move(center.x, center.y);
    await expect(page.getByRole('tooltip')).toContainText('Australia/Darwin');
    const regionalDarwin = await darwin.boundingBox();
    if (!regionalDarwin) throw new Error('Expected the Darwin marker in the regional view');
    expect(Math.abs(regionalDarwin.x + regionalDarwin.width / 2 - center.x)).toBeLessThan(3);

    await zoomAt(page, center.x, center.y);
    await expect.poll(async () => (await darwin.boundingBox())?.y ?? box.y).toBeLessThan(regionalDarwin.y - 20);
    await page.mouse.click(center.x, center.y);
    await expect.poll(async () => (await darwin.boundingBox())?.y).toBeCloseTo(regionalDarwin.y, 0);
    await page.mouse.click(center.x, center.y);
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
