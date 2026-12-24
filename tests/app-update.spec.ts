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
