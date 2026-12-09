import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCovenant, pending, rpc, RpcError } from '../src/rpc.js';
import { encode, selector } from '../src/abi.js';
import { toHex } from '../src/hex.js';

const A = '0x00000000000000000000000000000000000a11ce';
const B = '0x0000000000000000000000000000000000000b0b';
const W = (types, vals) => toHex(encode(types, vals));

// A fake JSON-RPC node that answers the Covenant views by selector.
function fakeNode() {
  const answers = {
    'keyHash()': W(['bytes32'], ['0x' + 'ab'.repeat(32)]),
    'nonce()': W(['uint256'], [3n]),
    'lastProof()': W(['uint64'], [1000n]),
    'inactivity()': W(['uint64'], [2592000n]),
    'grace()': W(['uint64'], [172800n]),
    'claimStartedAt()': W(['uint64'], [0n]),
    'state()': W(['uint8'], [0]),
    'claimableAt()': W(['uint256'], [2593000n]),
    'opensAt()': W(['uint256'], [0n]),
    'heirs()': W(['address[]', 'uint16[]'], [[A, B], [6000, 4000]]),
    'pending(address,address)': W(['uint256'], [42n]),
  };
  const bySel = Object.fromEntries(Object.entries(answers).map(([sig, v]) => [toHex(selector(sig)), v]));
  return async (_url, req) => {
    const { method, params, id } = JSON.parse(req.body);
    let result;
    if (method === 'eth_call') result = bySel[params[0].data.slice(0, 10)];
    else if (method === 'eth_getBalance') result = '0xde0b6b3a7640000';
    else if (method === 'boom') return { ok: true, json: async () => ({ jsonrpc: '2.0', id, error: { code: -32000, message: 'execution reverted' } }) };
    return { ok: true, json: async () => ({ jsonrpc: '2.0', id, result }) };
  };
}

test('readCovenant decodes every view', async () => {
  const c = await readCovenant('http://x', A, fakeNode());
  assert.equal(c.nonce, 3n);
  assert.equal(c.state, 'Active');
  assert.equal(c.balance, 10n ** 18n);
  assert.deepEqual(c.heirs, [{ address: A, bps: 6000 }, { address: B, bps: 4000 }]);
  assert.equal(c.claimableAt, 2593000n);
});

test('pending', async () => {
  assert.equal(await pending('http://x', A, A, B, fakeNode()), 42n);
});

test('rpc errors surface as RpcError', async () => {
  await assert.rejects(rpc('http://x', 'boom', [], fakeNode()), (e) => e instanceof RpcError && e.code === -32000);
  await assert.rejects(rpc('http://x', 'x', [], async () => ({ ok: false, status: 502 })), /HTTP 502/);
});
