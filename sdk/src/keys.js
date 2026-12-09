// ML-DSA-65 (FIPS 204) keys and COV action signatures, over the vendored noble implementation.
import { ml_dsa65 } from '../vendor/noble-post-quantum/ml-dsa.js';
import { keccak } from './abi.js';
import { toHex } from './hex.js';

export const PK_BYTES = 1952;
export const SIG_BYTES = 3309;
/** FIPS 204 context string of every COV owner signature. */
export const CONTEXT = new TextEncoder().encode('COV_V1');

const check = (name, a, n) => {
  if (!(a instanceof Uint8Array) || a.length !== n) throw new TypeError(`${name} must be ${n} bytes`);
};

/** A fresh 32-byte seed from the platform CSPRNG. Whoever has the seed has the key: store it like a seed phrase. */
export function randomSeed() {
  const s = new Uint8Array(32);
  globalThis.crypto.getRandomValues(s);
  return s;
}

/** ML-DSA-65 key pair from a 32-byte seed (deterministic). */
export function keygen(seed32) {
  check('seed', seed32, 32);
  const { publicKey, secretKey } = ml_dsa65.keygen(seed32);
  return { pk: publicKey, sk: secretKey };
}

/** keccak256(pk): the value a Covenant stores. */
export function keyHash(pk) {
  check('pk', pk, PK_BYTES);
  return toHex(keccak(pk));
}

/** Signs a 32-byte action digest (pure ML-DSA-65, context "COV_V1", deterministic). */
export function signDigest(sk, digest32) {
  check('digest', digest32, 32);
  return ml_dsa65.sign(digest32, sk, { extraEntropy: false, context: CONTEXT });
}

/** Never throws: malformed input is simply not valid. */
export function verifyDigest(pk, digest32, sig) {
  if (!(pk instanceof Uint8Array) || pk.length !== PK_BYTES) return false;
  if (!(digest32 instanceof Uint8Array) || digest32.length !== 32) return false;
  if (!(sig instanceof Uint8Array) || sig.length !== SIG_BYTES) return false;
  return ml_dsa65.verify(sig, digest32, pk, { context: CONTEXT });
}
