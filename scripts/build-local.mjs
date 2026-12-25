import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const target = new URL('../cmd/geoclock/web/', import.meta.url);
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(new URL('../dist/', import.meta.url), target, { recursive: true });
const index = new URL('index.html', target);
const html = await readFile(index, 'utf8');
if (!html.includes('<head>')) throw new Error('Local application entry point has no head element.');
await writeFile(index, html.replace('<head>', '<head>\n    <meta name="geoclock-edition" content="local">'));
const windows = (process.env.GOOS || process.platform) === 'windows' || (!process.env.GOOS && process.platform === 'win32');
const key = process.env.GEOCLOCK_RELEASE_PUBLIC_KEY;
if (key && !/^[A-Za-z0-9+/]{43}=$/.test(key)) throw new Error('Expected a base64-encoded raw Ed25519 public key.');
const args = key ? ['-ldflags', `-X main.releasePublicKey=${key}`] : [];
const go = process.env.GO_BIN || 'go';
const result = spawnSync(go, ['build', ...args, '-o', join('build', windows ? 'geoclock.exe' : 'geoclock'), './cmd/geoclock'], {
  cwd: fileURLToPath(root), stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

const goroot = spawnSync(go, ['env', 'GOROOT'], { encoding: 'utf8' });
if (goroot.error) throw goroot.error;
if (goroot.status !== 0) throw new Error(`Could not find the Go runtime license: ${goroot.stderr}`);
const notices = ['Go runtime and standard library', await readFile(join(goroot.stdout.trim(), 'LICENSE'), 'utf8')];
const { packages } = JSON.parse(await readFile(new URL('package-lock.json', root), 'utf8'));
for (const [path, meta] of Object.entries(packages)) {
  if (!path.startsWith('node_modules/') || meta.dev) continue;
  const folder = new URL(`${path}/`, root);
  let files;
  try { files = await readdir(folder); }
  catch (error) { if (meta.optional && error.code === 'ENOENT') continue; throw error; }
  const pkg = JSON.parse(await readFile(new URL('package.json', folder), 'utf8'));
  notices.push(`${pkg.name} ${pkg.version} (${pkg.license ?? 'see package'})`);
  for (const file of files.filter((name) => /^(?:licen[cs]e|copying|notice)(?:[.-]|$)/i.test(name))) {
    notices.push(await readFile(new URL(file, folder), 'utf8'));
  }
}
await writeFile(new URL('build/THIRD-PARTY-NOTICES.txt', root), notices.join('\n\n'));
