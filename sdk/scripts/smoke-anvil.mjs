// End-to-end smoke test on a local anvil node with the SDK: create a Covenant with a fresh ML-DSA-65 key, fund it,
// sign owner actions, let the owner go silent, start a claim, open, claim. Uses anvil's unlocked accounts
// (eth_sendTransaction), so no private key is involved. Refuses to run against anything but chain 31337.
// Usage: anvil &  (then)  forge script ... (Deploy.s.sol)  then  node sdk/scripts/smoke-anvil.mjs [rpcUrl]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { keygen, keyHash, randomSeed } from '../src/keys.js';
import { KIND, ETH, DAY, encodeCreate, encodeClaim, encodeStartClaim, signAction } from '../src/covenant.js';
import { readCovenant, pending, predictAddress, rpc, chainId } from '../src/rpc.js';
import { toHex } from '../src/hex.js';

const url = process.argv[2] ?? 'http://127.0.0.1:8545';
if ((await chainId(url)) !== 31337n) throw new Error('smoke test runs on anvil (31337) only');
const dep = JSON.parse(readFileSync(fileURLToPath(new URL('../../chain/deployments/31337.json', import.meta.url))));
const [deployer, heir1, heir2, relayer, payee] = await rpc(url, 'eth_accounts');

async function send(from, to, data, value = 0n, gas = 16_000_000n) {
  const hash = await rpc(url, 'eth_sendTransaction', [{ from, to, data: typeof data === 'string' ? data : toHex(data), value: '0x' + value.toString(16), gas: '0x' + gas.toString(16) }]);
  let r = null;
  for (let i = 0; i < 200 && !r; i++) {
    r = await rpc(url, 'eth_getTransactionReceipt', [hash]);
    if (!r) await new Promise((res) => setTimeout(res, 50));
  }
  if (!r) throw new Error(`no receipt for ${hash}`);
  if (r.status !== '0x1') throw new Error(`tx reverted: ${hash}`);
  return BigInt(r.gasUsed);
}
const ok = (cond, msg) => { if (!cond) throw new Error('FAILED: ' + msg); console.log('  ✓', msg); };
const now = async () => BigInt((await rpc(url, 'eth_getBlockByNumber', ['latest', false])).timestamp);
const warp = async (s) => { await rpc(url, 'evm_increaseTime', [Number(s)]); await rpc(url, 'evm_mine'); };
const bal = async (a) => BigInt(await rpc(url, 'eth_getBalance', [a, 'latest']));

const key = keygen(randomSeed());
const params = { pk: key.pk, keyHash: keyHash(key.pk), heirs: [heir1, heir2], bps: [6000, 4000], inactivity: 30n * DAY, grace: 2n * DAY };
const cov = await predictAddress(url, dep.factory, params);
console.log('factory ', dep.factory, '\ncovenant', cov);

const gCreate = await send(deployer, dep.factory, encodeCreate(params));
ok((await rpc(url, 'eth_getCode', [cov, 'latest'])).length > 2, `created at the predicted address (gas ${gCreate})`);
await send(deployer, cov, '0x', 10n ** 18n);
let s = await readCovenant(url, cov);
ok(s.state === 'Active' && s.nonce === 0n && s.balance === 10n ** 18n, 'active, nonce 0, holds 1 ETH');

const action = async (kind, fields) => {
  const st = await readCovenant(url, cov);
  const a = signAction({ sk: key.sk, pk: key.pk, chainId: 31337, covenant: cov, nonce: st.nonce, validUntil: (await now()) + 3600n, kind, fields });
  return send(relayer, cov, a.data);
};
const gPing = await action(KIND.Ping, {});
ok((await readCovenant(url, cov)).nonce === 1n, `ping by relayer with an ML-DSA signature (gas ${gPing})`);
const before = await bal(payee);
await action(KIND.TransferETH, { to: payee, amount: 10n ** 17n });
ok((await bal(payee)) - before === 10n ** 17n, 'signed transfer of 0.1 ETH');

await warp(30n * DAY);
await send(heir2, cov, encodeStartClaim(), 0n, 300_000n);
ok((await readCovenant(url, cov)).state === 'Claiming', 'owner silent 30 days: heir started a claim');
await warp(2n * DAY);
s = await readCovenant(url, cov);
ok(s.state === 'Open', 'grace over: vault open');
const p1 = await pending(url, cov, ETH, heir1);
ok(p1 === 54n * 10n ** 16n, 'heir1 is due 60% of 0.9 ETH');
const b1 = await bal(payee);
await send(heir1, cov, encodeClaim(ETH, payee), 0n, 300_000n);
ok((await bal(payee)) - b1 === p1, 'heir1 claimed to an address it chose');
ok((await pending(url, cov, ETH, heir2)) === 36n * 10n ** 16n, 'heir2 still due 40%');
console.log('\nsmoke test passed');
