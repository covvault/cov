// Builds the public static site into dist/ (for GitHub Pages or any static host). No dependencies.
//  - copies web/ (without web/dev/) and the SDK (sdk/src, sdk/vendor with its licences) into dist/
//  - rewrites the dev server's absolute '/sdk/src/index.js' imports to relative paths, so the site works under a
//    sub-path such as https://<user>.github.io/<repo>/
//  - drops the local anvil network: off the network menu, out of the CSP, and not the default
// Usage: node web/dev/build.mjs
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const web = join(root, 'web');
const out = join(root, 'dist');
const posix = (p) => p.split(sep).join('/');

await rm(out, { recursive: true, force: true });
await cp(web, out, { recursive: true, filter: (src) => !posix(relative(web, src)).startsWith('dev') });
await mkdir(join(out, 'sdk'), { recursive: true });
await cp(join(root, 'sdk', 'src'), join(out, 'sdk', 'src'), { recursive: true });
await cp(join(root, 'sdk', 'vendor'), join(out, 'sdk', 'vendor'), { recursive: true });
await writeFile(join(out, '.nojekyll'), '');

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (p !== join(out, 'sdk')) yield* files(p); } else yield p;
  }
}

const problems = [];
for await (const f of files(out)) {
  const rel = posix(relative(out, f));
  if (!/\.(js|mjs|html)$/.test(f)) continue;
  let s = await readFile(f, 'utf8');
  const before = s;
  // '/sdk/src/index.js' -> './sdk/src/index.js' or '../sdk/src/index.js'
  let up = posix(relative(dirname(f), join(out, 'sdk', 'src', 'index.js')));
  if (!up.startsWith('.')) up = './' + up;
  s = s.replaceAll("'/sdk/src/index.js'", `'${up}'`);
  if (rel === 'config.js') {
    const order = /export const CHAIN_ORDER = \[([^\]]*)\];/;
    if (!order.test(s)) problems.push('config.js: CHAIN_ORDER not found');
    s = s.replace(order, (_, list) => `export const CHAIN_ORDER = [${list.split(',').map((x) => x.trim()).filter((x) => x !== '31337').join(', ')}];`);
    const def = /export const DEFAULT_CHAIN = (\d+);/;
    if (!def.test(s)) problems.push('config.js: DEFAULT_CHAIN not found');
    s = s.replace(def, (m, id) => (id === '31337' ? 'export const DEFAULT_CHAIN = 4663;' : m));
  }
  if (rel.endsWith('.html')) s = s.replaceAll(' http://127.0.0.1:8545', '');
  if (s !== before) await writeFile(f, s);
  // anything left that only the dev server can serve
  if (/['"]\/sdk\//.test(s)) problems.push(`${rel}: absolute /sdk/ path left`);
  if (rel.endsWith('.html') && s.includes('127.0.0.1')) problems.push(`${rel}: 127.0.0.1 left`);
}

if (problems.length) { console.error('build failed:\n  ' + problems.join('\n  ')); process.exit(1); }
console.log(`built ${posix(relative(root, out))}/`);
