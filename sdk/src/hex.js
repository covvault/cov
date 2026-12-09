// Hex and byte helpers. Every hex string is 0x-prefixed.
export const toHex = (u) => '0x' + Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');

export function fromHex(h, bytes, name = 'value') {
  if (typeof h !== 'string' || !/^0x[0-9a-fA-F]*$/.test(h) || h.length % 2 !== 0) {
    throw new TypeError(`${name} must be a 0x hex string`);
  }
  if (bytes !== undefined && h.length !== 2 + bytes * 2) throw new TypeError(`${name} must be ${bytes} bytes`);
  const out = new Uint8Array((h.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 + i * 2, 4 + i * 2), 16);
  return out;
}

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const asBytes = (v, name) => (v instanceof Uint8Array ? v : fromHex(v, undefined, name));
