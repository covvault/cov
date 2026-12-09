import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keygen, keyHash, randomSeed, signDigest, verifyDigest, PK_BYTES, SIG_BYTES } from '../src/keys.js';
import { fromHex, toHex } from '../src/hex.js';
import { ml_dsa65 } from '../vendor/noble-post-quantum/ml-dsa.js';

const fx = JSON.parse(readFileSync(new URL('../../chain/test/vectors/cov-fixtures.json', import.meta.url)));
const owner = keygen(new Uint8Array(32).fill(0xc0));
const digest = new Uint8Array(32).fill(7);

test('keygen is deterministic and matches the fixture key', () => {
  assert.equal(owner.pk.length, PK_BYTES);
  assert.equal(toHex(owner.pk), fx.keys.owner.pk);
  assert.equal(keyHash(owner.pk), fx.keys.owner.keyHash);
});

test('randomSeed gives 32 fresh bytes', () => {
  const a = randomSeed();
  const b = randomSeed();
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, b);
});

test('sign/verify with the COV context', () => {
  const sig = signDigest(owner.sk, digest);
  assert.equal(sig.length, SIG_BYTES);
  assert.ok(verifyDigest(owner.pk, digest, sig));
  assert.deepEqual(signDigest(owner.sk, digest), sig, 'deterministic');
});

test('a COV signature is not a plain or Vex signature, and the reverse', () => {
  const sig = signDigest(owner.sk, digest);
  assert.equal(ml_dsa65.verify(sig, digest, owner.pk), false, 'empty context');
  const vex = ml_dsa65.sign(digest, owner.sk, { extraEntropy: false, context: new TextEncoder().encode('VEX_V2') });
  assert.equal(verifyDigest(owner.pk, digest, vex), false);
});

test('verify never throws on junk', () => {
  assert.equal(verifyDigest(new Uint8Array(3), digest, new Uint8Array(3)), false);
  assert.equal(verifyDigest(owner.pk, new Uint8Array(31), new Uint8Array(SIG_BYTES)), false);
  const sig = signDigest(owner.sk, digest);
  sig[10] ^= 1;
  assert.equal(verifyDigest(owner.pk, digest, sig), false);
});

test('input checks', () => {
  assert.throws(() => keygen(new Uint8Array(31)), /32 bytes/);
  assert.throws(() => signDigest(owner.sk, new Uint8Array(33)), /32 bytes/);
  assert.throws(() => keyHash(fromHex('0x12')), /1952 bytes/);
});
