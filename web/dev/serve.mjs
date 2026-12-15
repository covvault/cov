// Local dev server for the COV site. No dependencies. Serves web/ at /, the SDK at /sdk/, and the local anvil
// deployment files at /chain/deployments/*.json. Binds to 127.0.0.1 only.
// Usage: node web/dev/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const port = Number(process.argv[2] ?? 4321);
const MOUNTS = [
  ['/sdk/', join(root, 'sdk')],
  ['/chain/deployments/', join(root, 'chain', 'deployments')],
  ['/', join(root, 'web')],
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8' };

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const [prefix, dir] = MOUNTS.find(([p]) => path.startsWith(p));
    const file = normalize(join(dir, path.slice(prefix.length)));
    if (!file.startsWith(dir + sep) && file !== dir) throw Object.assign(new Error('forbidden'), { code: 403 });
    if (prefix === '/chain/deployments/' && extname(file) !== '.json') throw Object.assign(new Error('forbidden'), { code: 403 });
    if ((await stat(file)).isDirectory()) throw Object.assign(new Error('not found'), { code: 404 });
    const body = await readFile(file);
    const head = { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes' };
    // byte ranges, so <video> can seek and loop
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, body.length - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
      if (start > end || start >= body.length) { res.writeHead(416, { 'content-range': 'bytes */' + body.length }).end(); return; }
      res.writeHead(206, { ...head, 'content-range': 'bytes ' + start + '-' + end + '/' + body.length, 'content-length': end - start + 1 });
      res.end(body.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, { ...head, 'content-length': body.length });
    res.end(body);
  } catch (e) {
    const code = e.code === 403 ? 403 : 404;
    res.writeHead(code, { 'content-type': 'text/plain' }).end(String(code));
  }
}).listen(port, '127.0.0.1', () => console.log(`COV site on http://127.0.0.1:${port}/`));
