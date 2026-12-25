import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const exe = process.argv[2] ? resolve(process.argv[2]) : resolve('build', process.platform === 'win32' ? 'geoclock.exe' : 'geoclock');
const profile = await mkdtemp(join(tmpdir(), 'geoclock-smoke-'));
const env = { ...process.env, APPDATA: profile, XDG_CONFIG_HOME: profile, HOME: profile };
const base = 'http://127.0.0.1:47781';
const app = spawn(exe, ['--no-browser'], { env });
const exited = once(app, 'exit');

try {
  const serverReady = new Promise((resolveReady, reject) => {
    const timer = setTimeout(() => reject(new Error('Native launcher startup timed out.')), 10_000);
    app.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Native launcher exited before startup: ${code}.`));
    });
    app.stderr.setEncoding('utf8');
    let logs = '';
    app.stderr.on('data', (text) => {
      logs += text;
      if (logs.includes('GeoClock is running')) {
        clearTimeout(timer);
        resolveReady();
      }
    });
  });
  await Promise.race([serverReady, exited.then(() => { throw new Error('Launcher stopped before becoming ready.'); })]);
  const headers = { 'Sec-Fetch-Site': 'same-origin', 'X-GeoClock-Client': 'storage' };
  const session = await fetch(`${base}/_geoclock/storage/session`, { headers });
  assert.equal(session.status, 200);
  headers.Authorization = `Bearer ${await session.text()}`;
  const page = await fetch(base);
  assert.equal(page.status, 200);
  const index = await page.text();
  assert.match(index, /<meta name="geoclock-edition" content="local">/);
  const js = index.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1];
  assert(js);
  const module = await fetch(new URL(js, `${base}/`));
  assert.equal(module.status, 200);
  assert.match(module.headers.get('content-type') ?? '', /javascript/);
  await module.arrayBuffer();
  const storage = await fetch(`${base}/_geoclock/storage`, { headers }).then((result) => result.json());
  assert.equal(storage.total, 0);
  assert.equal(storage.configured, false);
  assert(storage.appBytes > 0);
  assert(storage.available > 0);
  const quit = spawn(exe, ['quit'], { env });
  assert.equal((await once(quit, 'exit'))[0], 0);
  assert.equal((await exited)[0], 0);
  console.log('Native GeoClock launch, embedded app, storage, and explicit quit verified.');
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    app.kill();
    await exited.catch(() => {});
  }
  await rm(profile, { recursive: true, force: true });
}
