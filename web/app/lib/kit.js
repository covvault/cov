// CV1 key kit: the owner's ML-DSA seed sealed with a password. PBKDF2-HMAC-SHA256 (600,000 rounds) -> AES-256-GCM.
// Same construction as Vex's VX1 kit (that project is the source of this file), with a COV prefix.
// The kit is plain text: CV1.<iterations>.<salt>.<iv>.<ciphertext>, base64url. Its JSON body: { v, chainId, vault, seed }.
const PREFIX = 'CV1';
const ITER = 600000;
const enc = new TextEncoder();
const dec = new TextDecoder();

export class KitFormatError extends Error { constructor(m = 'This is not a COV kit file (it should start with CV1).') { super(m); this.name = 'KitFormatError'; } }
export class KitPasswordError extends Error { constructor(m = 'Wrong password, or the kit file is damaged.') { super(m); this.name = 'KitPasswordError'; } }

const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64(str) {
  if (!/^[A-Za-z0-9_-]*$/.test(str) || str.length % 4 === 1) throw new KitFormatError();
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function deriveKey(password, salt, iterations) {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', enc.encode(String(password).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealKit(kit, password) {
  const c = globalThis.crypto;
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, ITER);
  const ad = enc.encode(`${PREFIX}.${ITER}`);
  const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ad }, key, enc.encode(JSON.stringify(kit))));
  return [PREFIX, ITER, b64(salt), b64(iv), b64(ct)].join('.');
}

export async function openKit(text, password) {
  if (typeof text !== 'string') throw new KitFormatError();
  const parts = text.replace(/\s+/g, '').split('.');
  if (parts.length !== 5 || parts[0] !== PREFIX) throw new KitFormatError();
  const iter = Number(parts[1]);
  if (!Number.isInteger(iter) || iter < 100000 || iter > 10000000) throw new KitFormatError();
  const salt = unb64(parts[2]), iv = unb64(parts[3]), ct = unb64(parts[4]);
  if (salt.length !== 16 || iv.length !== 12 || ct.length < 17) throw new KitFormatError();
  const key = await deriveKey(password, salt, iter);
  let pt;
  try { pt = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(`${PREFIX}.${iter}`) }, key, ct); } catch { throw new KitPasswordError(); }
  let kit;
  try { kit = JSON.parse(dec.decode(pt)); } catch { throw new KitFormatError(); }
  if (!kit || kit.v !== 1 || !/^0x[0-9a-f]{64}$/.test(kit.seed)) throw new KitFormatError('The kit opened, but its contents are not a COV owner key.');
  return kit;
}

/** Offers `text` as a download named `name`. */
export function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
