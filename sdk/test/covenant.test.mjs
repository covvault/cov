import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KIND, actionDigest, encodeClaim, encodeCreate, encodeExecute, encodeParams, encodeStartClaim, signAction, validateHeirs, validatePeriods, DAY } from '../src/covenant.js';
import { keygen, verifyDigest } from '../src/keys.js';
import { selector } from '../src/abi.js';
import { fromHex, toHex } from '../src/hex.js';

const fx = JSON.parse(readFileSync(new URL('../../chain/test/vectors/cov-fixtures.json', import.meta.url)));
const owner = keygen(new Uint8Array(32).fill(0xc0));
const A = '0x00000000000000000000000000000000000a11ce';
const B = '0x0000000000000000000000000000000000000b0b';

// The Solidity E2E test proves these fixture digests equal the contract's; here they guard the SDK against drift.
test('actionDigest reproduces every fixture digest', () => {
  for (const [name, c] of Object.entries(fx.cases)) {
    const d = actionDigest({ chainId: fx.chainId, covenant: fx.covenant, nonce: c.nonce, validUntil: fx.validUntil, kind: c.kind, params: c.params });
    assert.equal(toHex(d), c.digest, name);
  }
});

test('digest changes with every field', () => {
  const base = { chainId: 1, covenant: A, nonce: 0, validUntil: 100, kind: KIND.Ping, params: '0x' };
  const d = toHex(actionDigest(base));
  for (const [k, v] of [['chainId', 2], ['covenant', B], ['nonce', 1], ['validUntil', 101], ['kind', 1], ['params', '0x00']]) {
    assert.notEqual(toHex(actionDigest({ ...base, [k]: v })), d, k);
  }
});

test('signAction gives a verifiable signature and execute calldata', () => {
  const r = signAction({ sk: owner.sk, pk: owner.pk, chainId: 31337, covenant: fx.covenant, nonce: 0, validUntil: fx.validUntil, kind: KIND.Ping, fields: {} });
  assert.equal(r.digest, fx.cases.ping.digest);
  assert.ok(verifyDigest(owner.pk, fromHex(r.digest), fromHex(r.sig)));
  assert.ok(r.data.startsWith(toHex(selector('execute(uint8,bytes,uint64,bytes,bytes)'))));
});

test('params encoders', () => {
  assert.equal(encodeParams(KIND.Ping).length, 0);
  assert.equal(toHex(encodeParams(KIND.SetHeirs, { heirs: [A, B], bps: [7000, 3000] })), fx.cases.set_heirs.params);
  assert.equal(toHex(encodeParams(KIND.SetPeriods, { inactivity: 365n * DAY, grace: 30n * DAY })), fx.cases.set_periods.params);
  assert.throws(() => encodeParams(9), /unknown kind/);
});

test('heir validation mirrors the contract', () => {
  validateHeirs([A, B], [5000, 5000]);
  assert.throws(() => validateHeirs([], []), /1 to 8/);
  assert.throws(() => validateHeirs(Array(9).fill(A), Array(9).fill(1)), /1 to 8/);
  assert.throws(() => validateHeirs([A, A], [5000, 5000]), /duplicate/);
  assert.throws(() => validateHeirs([A, '0x' + A.slice(2).toUpperCase()], [5000, 5000]), /duplicate/, 'case-insensitive');
  assert.throws(() => validateHeirs(['0x' + '0'.repeat(40), B], [5000, 5000]), /zero/);
  assert.throws(() => validateHeirs([A, B], [5000, 5000], A.toUpperCase().replace('0X', '0x')), /vault itself/, 'the vault cannot be its own heir');
  validateHeirs([A, B], [5000, 5000], '0x' + 'c'.repeat(40));
  assert.throws(() => validateHeirs([A, B], [5000, 4999]), /sum/);
  assert.throws(() => validateHeirs([A, B], [10000, 0]), /1-10000/);
  assert.throws(() => validateHeirs([A], [5000, 5000]), /one share/);
});

test('period validation mirrors the contract', () => {
  validatePeriods(30n * DAY, 2n * DAY);
  validatePeriods(3650n * DAY, 90n * DAY);
  assert.throws(() => validatePeriods(30n * DAY - 1n, 2n * DAY), /inactivity/);
  assert.throws(() => validatePeriods(3651n * DAY, 2n * DAY), /inactivity/);
  assert.throws(() => validatePeriods(30n * DAY, 2n * DAY - 1n), /grace/);
  assert.throws(() => validatePeriods(30n * DAY, 91n * DAY), /grace/);
});

test('calldata helpers', () => {
  assert.equal(toHex(encodeStartClaim()), toHex(selector('startClaim()')));
  assert.ok(toHex(encodeClaim(A, B)).startsWith(toHex(selector('claim(address,address)'))));
  const c = encodeCreate({ pk: owner.pk, heirs: [A, B], bps: [5000, 5000], inactivity: 180n * DAY, grace: 14n * DAY });
  assert.ok(toHex(c).startsWith(toHex(selector('create(bytes,address[],uint16[],uint64,uint64,bytes32)'))));
  assert.throws(() => encodeCreate({ pk: owner.pk, heirs: [A], bps: [5000], inactivity: 180n * DAY, grace: 14n * DAY }), /sum/);
  assert.throws(() => encodeExecute(0, '0x', 1, '0x12', '0x12'), /pk must be/);
});
