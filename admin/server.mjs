// COV admin: sets the token CA shown on covvault.xyz. Runs on the VPS behind nginx (basic auth on /admin/),
// listening on 127.0.0.1 only. It writes one file, the site's token.json, which web/main.js reads.
// No dependencies (Node 18+). Env: PORT (4391), TOKEN_FILE, LOG_FILE, RPC (Robinhood Chain), ORIGIN.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4391);
const TOKEN_FILE = process.env.TOKEN_FILE || '/var/www/covvault.xyz/token.json';
const LOG_FILE = process.env.LOG_FILE || join(here, 'data', 'history.log');
const RPC = process.env.RPC || 'https://rpc.mainnet.chain.robinhood.com';
const ORIGIN = process.env.ORIGIN || 'https://covvault.xyz';
const ADDR = /^0x[0-9a-fA-F]{40}$/;

const page = { '/admin/': ['admin.html', 'text/html; charset=utf-8'], '/admin/admin.js': ['admin.js', 'text/javascript; charset=utf-8'] };

// ---- chain reads
async function rpc(method, params) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || 'RPC error');
  return j.result;
}
const call = (to, data) => rpc('eth_call', [{ to, data }, 'latest']).catch(() => '0x');
function abiString(hex) {
  const h = hex.slice(2);
  if (h.length === 64) return Buffer.from(h, 'hex').toString('utf8').replace(/\0+$/, ''); // bytes32 tokens
  if (h.length < 128) return null;
  const len = parseInt(h.slice(64, 128), 16);
  return Buffer.from(h.slice(128, 128 + len * 2), 'hex').toString('utf8');
}
async function inspect(ca) {
  const code = await rpc('eth_getCode', [ca, 'latest']);
  if (!code || code === '0x') return { ca, contract: false };
  const [name, symbol, decimals, supply] = await Promise.all(['0x06fdde03', '0x95d89b41', '0x313ce567', '0x18160ddd'].map((d) => call(ca, d)));
  const dec = decimals.length > 2 ? Number(BigInt(decimals)) : null;
  let total = null;
  if (supply.length > 2 && dec !== null && dec <= 36) {
    const v = BigInt(supply), unit = 10n ** BigInt(dec);
    total = (v / unit).toLocaleString('en-US') + (v % unit ? '.' + (v % unit).toString().padStart(dec, '0').replace(/0+$/, '').slice(0, 4) : '');
  }
  return { ca, contract: true, name: abiString(name), symbol: abiString(symbol), decimals: dec, totalSupply: total };
}

// ---- state
const current = () => { try { const j = JSON.parse(readFileSync(TOKEN_FILE, 'utf8')); return ADDR.test(j.ca) ? j : null; } catch { return null; } };
function history() { try { return readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).slice(-15).reverse().map((l) => JSON.parse(l)); } catch { return []; } }
function setCa(ca, who) {
  const rec = { ca, at: new Date().toISOString() };
  writeFileSync(TOKEN_FILE, ca ? JSON.stringify(rec) + '\n' : '{}\n');
  try { appendFileSync(LOG_FILE, JSON.stringify({ ...rec, who }) + '\n'); } catch {}
}

// ---- http
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, {
    'content-type': type, 'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};
const readBody = (req) => new Promise((ok, no) => {
  let s = ''; req.on('data', (c) => { s += c; if (s.length > 2000) { no(new Error('too large')); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(new Error('bad JSON')); } });
});

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && page[url.pathname]) {
      const [f, type] = page[url.pathname];
      return send(res, 200, readFileSync(join(here, f)), type);
    }
    if (req.method === 'GET' && url.pathname === '/admin/api/state') return send(res, 200, { current: current(), history: history() });

    if (req.method === 'POST' && url.pathname.startsWith('/admin/api/')) {
      // nginx asked for the password already; these two stop another site from posting with the browser's saved login
      if (req.headers.origin !== ORIGIN || req.headers['x-cov-admin'] !== '1') return send(res, 403, { error: 'Forbidden' });
      const body = await readBody(req);
      const who = String(req.headers['x-remote-user'] || 'admin').slice(0, 40);
      if (url.pathname === '/admin/api/check') {
        if (!ADDR.test(body.ca ?? '')) return send(res, 400, { error: 'Alamat harus 0x diikuti 40 karakter hex.' });
        return send(res, 200, await inspect(body.ca));
      }
      if (url.pathname === '/admin/api/set') {
        if (!ADDR.test(body.ca ?? '')) return send(res, 400, { error: 'Alamat harus 0x diikuti 40 karakter hex.' });
        const info = await inspect(body.ca);
        if (!info.contract) return send(res, 400, { error: 'Tidak ada kontrak di alamat ini di Robinhood Chain.' });
        setCa(body.ca, who);
        return send(res, 200, { ok: true, current: current(), info });
      }
      if (url.pathname === '/admin/api/clear') { setCa(null, who); return send(res, 200, { ok: true, current: null }); }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 500, { error: String(e.message || e) });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`cov-admin on 127.0.0.1:${PORT}, token file ${TOKEN_FILE}${existsSync(TOKEN_FILE) ? '' : ' (not created yet)'}`));
