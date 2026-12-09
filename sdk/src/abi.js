// Minimal ABI encoder/decoder for the types COV uses:
// uint8/16/64/256, address, bytes32, bool, bytes, address[], uint16[].
import { keccak_256 } from '../vendor/noble-hashes/sha3.js';
import { asBytes, concat, fromHex, toHex } from './hex.js';

const enc = new TextEncoder();
const MAX = { uint8: 8, uint16: 16, uint64: 64, uint256: 256 };

export const keccak = (b) => keccak_256(typeof b === 'string' ? enc.encode(b) : b);
export const selector = (sig) => keccak(sig).slice(0, 4);

function uintWord(v, bits, name) {
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v)) throw new TypeError(`${name} must be an integer`);
    v = BigInt(v);
  }
  if (typeof v !== 'bigint' || v < 0n || v >= 1n << BigInt(bits)) throw new TypeError(`${name} out of uint${bits} range`);
  const w = new Uint8Array(32);
  for (let i = 31; i >= 0 && v > 0n; i--, v >>= 8n) w[i] = Number(v & 0xffn);
  return w;
}

function addressWord(a, name) {
  const w = new Uint8Array(32);
  w.set(fromHex(a, 20, name), 12);
  return w;
}

const isDynamic = (t) => t === 'bytes' || t.endsWith('[]');

function encodeStatic(t, v, name) {
  if (t in MAX) return uintWord(v, MAX[t], name);
  if (t === 'address') return addressWord(v, name);
  if (t === 'bytes32') {
    const b = asBytes(v, name);
    if (b.length !== 32) throw new TypeError(`${name} must be 32 bytes`);
    return b;
  }
  if (t === 'bool') return uintWord(v ? 1n : 0n, 8, name);
  throw new TypeError(`unsupported type ${t}`);
}

function encodeDynamic(t, v, name) {
  if (t === 'bytes') {
    const b = asBytes(v, name);
    const padded = new Uint8Array(Math.ceil(b.length / 32) * 32);
    padded.set(b);
    return concat(uintWord(BigInt(b.length), 256, name), padded);
  }
  const inner = t.slice(0, -2);
  if (!Array.isArray(v)) throw new TypeError(`${name} must be an array`);
  return concat(uintWord(BigInt(v.length), 256, name), ...v.map((x, i) => encodeStatic(inner, x, `${name}[${i}]`)));
}

/** abi.encode(types..., values...) */
export function encode(types, values) {
  if (types.length !== values.length) throw new TypeError('types and values differ in length');
  const heads = [];
  const tails = [];
  let tailLen = 0;
  const headLen = 32 * types.length;
  types.forEach((t, i) => {
    if (isDynamic(t)) {
      heads.push(uintWord(BigInt(headLen + tailLen), 256, 'offset'));
      const tail = encodeDynamic(t, values[i], `arg${i}`);
      tails.push(tail);
      tailLen += tail.length;
    } else {
      heads.push(encodeStatic(t, values[i], `arg${i}`));
    }
  });
  return concat(...heads, ...tails);
}

/** selector ‖ abi.encode(...) */
export const encodeCall = (sig, types, values) => concat(selector(sig), encode(types, values));

// ── Decoding (results of eth_call) ─────────────────────────────────────────

const word = (b, i) => b.slice(i * 32, i * 32 + 32);
const big = (w) => w.reduce((n, x) => (n << 8n) | BigInt(x), 0n);

export function decode(types, data) {
  const b = asBytes(data, 'data');
  return types.map((t, i) => {
    if (isDynamic(t)) {
      const off = Number(big(word(b, i)));
      const len = Number(big(b.slice(off, off + 32)));
      if (t === 'bytes') return toHex(b.slice(off + 32, off + 32 + len));
      const inner = t.slice(0, -2);
      return Array.from({ length: len }, (_, k) => decodeStatic(inner, b.slice(off + 32 + k * 32, off + 64 + k * 32)));
    }
    return decodeStatic(t, word(b, i));
  });
}

function decodeStatic(t, w) {
  if (t === 'address') return toHex(w.slice(12));
  if (t === 'bytes32') return toHex(w);
  if (t === 'bool') return big(w) !== 0n;
  if (t in MAX) return big(w);
  throw new TypeError(`unsupported type ${t}`);
}
