// Seeds a local anvil node with two real demo vaults for the site's checker: one Claiming, one Active.
// Uses anvil's unlocked accounts (no private key involved). Refuses any chain but 31337.
// Writes chain/deployments/31337-demo.json (gitignored).
// Usage: anvil  →  forge script script/Deploy.s.sol (see README)  →  node web/dev/seed-local.mjs [rpcUrl]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { keygen, keyHash, randomSeed } from '../../sdk/src/keys.js';
import { KIND, DAY, encodeCreate, encodeStartClaim, signAction } from '../../sdk/src/covenant.js';
import { readCovenant, predictAddress, rpc, chainId } from '../../sdk/src/rpc.js';
import { toHex } from '../../sdk/src/hex.js';

const url = process.argv[2] ?? 'http://127.0.0.1:8545';
if ((await chainId(url)) !== 31337n) throw new Error('seed runs on anvil (31337) only');
const depFile = new URL('../../chain/deployments/31337.json', import.meta.url);
const dep = JSON.parse(readFileSync(fileURLToPath(depFile)));
const [deployer, a, b, c, relayer] = await rpc(url, 'eth_accounts');

async function send(from, to, data, value = 0n, gas = 16_000_000n) {
  const hash = await rpc(url, 'eth_sendTransaction', [{ from, to, data: typeof data === 'string' ? data : toHex(data), value: '0x' + value.toString(16), gas: '0x' + gas.toString(16) }]);
  for (let i = 0; i < 200; i++) {
    const r = await rpc(url, 'eth_getTransactionReceipt', [hash]);
    if (r) { if (r.status !== '0x1') throw new Error(`reverted ${hash}`); return r; }
    await new Promise((res) => setTimeout(res, 50));
  }
  throw new Error(`no receipt ${hash}`);
}
const now = async () => BigInt((await rpc(url, 'eth_getBlockByNumber', ['latest', false])).timestamp);
const warp = async (s) => { await rpc(url, 'evm_increaseTime', [Number(s)]); await rpc(url, 'evm_mine'); };

async function make(heirs, bps, inactivity, grace, eth) {
  const key = keygen(randomSeed());
  const p = { pk: key.pk, keyHash: keyHash(key.pk), heirs, bps, inactivity, grace };
  const addr = await predictAddress(url, dep.factory, p);
  await send(deployer, dep.factory, encodeCreate(p));
  await send(deployer, addr, '0x', eth);
  return { addr, key };
}

// 1. A vault whose owner went silent: an heir started a claim, grace is running.
const silent = await make([a, b], [7000, 3000], 30n * DAY, 14n * DAY, 3n * 10n ** 18n);
await warp(31n * DAY);
await send(b, silent.addr, encodeStartClaim(), 0n, 300_000n);

// 2. A healthy vault: three heirs, 180 days, the owner pinged once with a real ML-DSA-65 signature.
const active = await make([a, b, c], [6000, 2500, 1500], 180n * DAY, 30n * DAY, 25n * 10n ** 17n);
const st = await readCovenant(url, active.addr);
const ping = signAction({ sk: active.key.sk, pk: active.key.pk, chainId: 31337, covenant: active.addr, nonce: st.nonce, validUntil: (await now()) + 3600n, kind: KIND.Ping, fields: {} });
await send(relayer, active.addr, ping.data);

const out = { vaults: { 'Active vault': active.addr, 'Vault in grace': silent.addr } };
writeFileSync(fileURLToPath(new URL('../../chain/deployments/31337-demo.json', import.meta.url)), JSON.stringify(out, null, 2) + '\n');
for (const [k, v] of Object.entries(out.vaults)) console.log(`${k.padEnd(16)} ${v}  ${(await readCovenant(url, v)).state}`);
