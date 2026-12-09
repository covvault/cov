import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decode, encode, encodeCall, selector } from '../src/abi.js';
import { toHex } from '../src/hex.js';

const A = '0x00000000000000000000000000000000000a11ce';

test('selector matches known ERC-20 selectors', () => {
  assert.equal(toHex(selector('transfer(address,uint256)')), '0xa9059cbb');
  assert.equal(toHex(selector('balanceOf(address)')), '0x70a08231');
});

test('static words', () => {
  assert.equal(toHex(encode(['uint256', 'address'], [1n, A])), '0x' + '00'.repeat(31) + '01' + '00'.repeat(12) + A.slice(2));
});

test('dynamic bytes: offset, length, right padding', () => {
  const h = toHex(encode(['bytes'], ['0x1234'])).slice(2);
  assert.equal(h.slice(0, 64), '00'.repeat(31) + '20');
  assert.equal(h.slice(64, 128), '00'.repeat(31) + '02');
  assert.equal(h.slice(128), '1234' + '00'.repeat(30));
});

test('arrays round-trip through decode', () => {
  const data = encode(['address[]', 'uint16[]'], [[A, '0x0000000000000000000000000000000000000b0b'], [7000, 3000]]);
  const [addrs, bps] = decode(['address[]', 'uint16[]'], data);
  assert.deepEqual(addrs, [A, '0x0000000000000000000000000000000000000b0b']);
  assert.deepEqual(bps, [7000n, 3000n]);
});

test('range and shape errors', () => {
  assert.throws(() => encode(['uint16'], [70000]), /range/);
  assert.throws(() => encode(['uint8'], [-1]), /range/);
  assert.throws(() => encode(['address'], ['0x1234']), /20 bytes/);
  assert.throws(() => encode(['bytes32'], ['0x12']), /32 bytes/);
  assert.throws(() => encode(['uint256'], []), /length/);
});

test('encodeCall prefixes the selector', () => {
  assert.equal(toHex(encodeCall('startClaim()', [], [])), toHex(selector('startClaim()')));
});
