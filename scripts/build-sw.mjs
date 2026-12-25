import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../dist/', import.meta.url);
const paths = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js' && entry.name !== 'sentinel-2025-tiles.bin')
  .map((entry) => path.relative(fileURLToPath(root), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
  .sort();
const hash = createHash('sha256');
for (const file of paths) hash.update(await readFile(new URL(file, root)));
const version = hash.digest('hex').slice(0, 16);
const source = `
const PREFIX = 'earth-sunlight-' + self.registration.scope + '-';
const CACHE = PREFIX + '${version}';
const FILES = ${JSON.stringify(['./', ...paths.map((file) => `./${file}`)])};
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});
self.addEventListener('message', (event) => {
  if (event.data === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (event.request.mode === 'navigate') {
      try {
        const response = await fetch(event.request);
        if (response.ok) return response;
        throw new Error('Navigation returned HTTP ' + response.status);
      } catch {
        const shell = await cache.match(new URL('./index.html', self.registration.scope).href);
        return shell || Response.error();
      }
    }
    // Bundled public assets do not vary by the request's Origin header.
    return (await cache.match(event.request, { ignoreVary: true })) || fetch(event.request);
  })());
});
`;
await writeFile(new URL('sw.js', root), source.trimStart());
console.log(`Offline cache generated: ${paths.length} files, ${version}`);
