import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { mockIss } from './fixtures';

test('a waiting update reloads only the tab that accepts it', async ({ page, context }) => {
  let version = 1;
  const root = new URL('../dist/', import.meta.url);
  const types = new Map([
    ['html', 'text/html'], ['js', 'text/javascript'], ['css', 'text/css'], ['json', 'application/json'],
  ]);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (!path.startsWith('/geoclock/')) { res.writeHead(404).end(); return; }
    const file = path.slice('/geoclock/'.length) || 'index.html';
    let data: Buffer | string;
    try { data = await readFile(new URL(file, root)); }
    catch { res.writeHead(404).end(); return; }
    if (file === 'sw.js') data = data.toString().replace("const CACHE = PREFIX + '", `const CACHE = PREFIX + 'test-${version}-`);
    if (file === 'index.html') data = data.toString().replace('<title>GeoClock</title>', `<title>GeoClock ${version}</title>`);
    res.writeHead(200, {
      'Content-Type': types.get(file.split('.').at(-1) ?? '') ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    }).end(data);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    if (!address || typeof address === 'string') throw new Error('No local test port');
    const url = `http://127.0.0.1:${address.port}/geoclock/`;
    const other = await context.newPage();
    for (const tab of [page, other]) {
      await mockIss(tab);
      await tab.route('https://eonet.gsfc.nasa.gov/**', (route) => route.fulfill({ json: { events: [] } }));
      await tab.goto(url);
      await tab.evaluate(async () => {
        await navigator.serviceWorker.ready;
        if (navigator.serviceWorker.controller) return;
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }));
      });
      await expect(tab).toHaveTitle('GeoClock 1');
      await expect(tab.getByRole('button', { name: 'Reload to update' })).toBeHidden();
    }

    version = 2;
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    const apply = page.getByRole('button', { name: 'Reload to update' });
    await expect(apply).toBeVisible();
    await expect(page).toHaveTitle('GeoClock 1');
    await apply.click();
    await expect(page).toHaveTitle('GeoClock 2');
    await expect(apply).toBeHidden();
    await expect(other).toHaveTitle('GeoClock 1');
    await expect(other.getByRole('button', { name: 'Reload to update' })).toBeHidden();
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test('local edition unregisters an existing app worker and does not register another', async ({ page, context }) => {
  let local = false;
  const root = new URL('../dist/', import.meta.url);
  const types = new Map([
    ['html', 'text/html'], ['js', 'text/javascript'], ['css', 'text/css'], ['json', 'application/json'],
  ]);
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (!path.startsWith('/geoclock/')) { res.writeHead(404).end(); return; }
    const file = path.slice('/geoclock/'.length) || 'index.html';
    let data: Buffer | string;
    try { data = await readFile(new URL(file, root)); }
    catch { res.writeHead(404).end(); return; }
    if (local && file === 'index.html') {
      data = data.toString().replace('<head>', '<head><meta name="geoclock-edition" content="local">');
    }
    res.writeHead(200, {
      'Content-Type': types.get(file.split('.').at(-1) ?? '') ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    }).end(data);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    if (!address || typeof address === 'string') throw new Error('No local test port');
    const url = `http://127.0.0.1:${address.port}/geoclock/`;
    await mockIss(page);
    await page.route('https://eonet.gsfc.nasa.gov/**', (route) => route.fulfill({ json: { events: [] } }));
    let configured = false;
    let limit = 10 * 1024 ** 3;
    await context.route('**/_geoclock/storage/session', (route) => route.fulfill({ body: 'storage-test-token' }));
    await context.route('**/_geoclock/storage', (route) => {
      expect(route.request().headers().authorization).toBe('Bearer storage-test-token');
      if (route.request().method() === 'PUT') {
        limit = route.request().postDataJSON().limit;
        configured = true;
      }
      return route.fulfill({ json: {
        configured, limit, keep: { terrain: true, night: true, modeled: true, sentinel: true },
        used: { terrain: 512, night: 0, modeled: 0, sentinel: 0 }, total: 512, appBytes: 2048,
      } });
    });
    let switches = 0;
    await context.route('**/_geoclock/storage/updates', (route) => route.fulfill({
      json: { enabled: true, active: 0, previous: 0, staged: 17, checking: false, error: '', releaseBytes: 2048, stagedBytes: 2048 },
    }));
    await context.route('**/_geoclock/storage/packs', (route) => route.fulfill({
      json: { terrain: { state: 'ready', bytes: 1024, saved: 0 }, night: { state: 'idle', bytes: 0, saved: 0 } },
    }));
    await context.route('**/_geoclock/storage/updates/activate', (route) => {
      expect(route.request().postDataJSON()).toBe(17);
      switches++;
      return route.fulfill({ status: 204 });
    });
    await page.goto(url);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(() => page.evaluate(async () => !!await navigator.serviceWorker.getRegistration())).toBe(true);

    local = true;
    await page.reload();
    await expect(page.locator('#connection')).toContainText('Local app available offline');
    await expect.poll(() => page.evaluate(async () => !!await navigator.serviceWorker.getRegistration())).toBe(false);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.locator('#storage-status')).toContainText('Choose a storage budget');
    await page.getByLabel('Imagery budget (GiB)').fill('0');
    await page.getByRole('button', { name: 'Save storage settings' }).click();
    await expect(page.locator('#storage-status')).toContainText('Existing imagery was not deleted');
    await expect(page.locator('#storage-totals')).toContainText('Managed imagery: 512 bytes');
    await page.getByRole('button', { name: 'Continue without saving' }).click();
    await expect(page.getByRole('button', { name: 'Resume saving' })).toBeVisible();
    await page.getByText('Download worldwide imagery packs').click();
    await expect(page.getByText(/1,024 bytes to download/)).toBeVisible();
    const other = await context.newPage();
    await mockIss(other);
    await other.route('https://eonet.gsfc.nasa.gov/**', (route) => route.fulfill({ json: { events: [] } }));
    await other.goto(url);
    await expect(other.locator('#connection')).toContainText('Local app available offline');
    expect(await other.evaluate(async () => !!await navigator.serviceWorker.getRegistration())).toBe(false);
    const switchUpdate = page.getByRole('button', { name: 'Switch to verified update' });
    await expect(switchUpdate).toBeVisible();
    await switchUpdate.click();
    expect(switches).toBe(0);
    await page.route(`${new URL(url).origin}/`, (route) => route.fulfill({ body: 'Redirected to active release' }));
    page.once('dialog', (dialog) => dialog.accept());
    await switchUpdate.click();
    await expect(page.getByText('Redirected to active release')).toBeVisible();
    expect(switches).toBe(1);
    await expect(other).toHaveURL(url);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
