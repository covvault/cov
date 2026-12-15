// Copies mainnet factory addresses from chain/deployments/<chainId>.json into web/config.js, after checking each one
// on-chain: right chain id, Vex's shared verifier, and factory code whose hash matches the deployment file.
// Usage (repo root): node web/dev/sync-deployments.mjs
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rpc, keccak, toHex } from '../../sdk/src/index.js';
import { CHAINS, CHAIN_ORDER, VERIFIER_SHARED } from '../config.js';

const configPath = fileURLToPath(new URL('../config.js', import.meta.url));
let config = readFileSync(configPath, 'utf8');
const hexToBytes = (h) => Uint8Array.from(h.slice(2).match(/../g) ?? [], (b) => parseInt(b, 16));
let changed = 0;

for (const id of CHAIN_ORDER) {
  const c = CHAINS[id];
  if (!c.mainnet) continue;
  const file = fileURLToPath(new URL(`../../chain/deployments/${id}.json`, import.meta.url));
  if (!existsSync(file)) { console.log(`${c.name.padEnd(16)} not deployed`); continue; }
  const dep = JSON.parse(readFileSync(file, 'utf8'));
  if (Number(dep.chainId) !== id) throw new Error(`${file}: chainId ${dep.chainId}, expected ${id}`);
  if (dep.mlDsaVerifier.toLowerCase() !== VERIFIER_SHARED.toLowerCase()) throw new Error(`${c.name}: verifier ${dep.mlDsaVerifier} is not the shared one`);
  if (BigInt(await rpc(c.rpc, 'eth_chainId')) !== BigInt(id)) throw new Error(`${c.name}: RPC answers for another chain`);
  const code = await rpc(c.rpc, 'eth_getCode', [dep.factory, 'latest']);
  if (code === '0x') throw new Error(`${c.name}: no code at ${dep.factory}`);
  const hash = toHex(keccak(hexToBytes(code)));
  if (hash.toLowerCase() !== dep.factoryCodeHash.toLowerCase()) throw new Error(`${c.name}: factory code hash ${hash} does not match the deployment file`);

  const re = new RegExp(`(\\n  ${id}: \\{[\\s\\S]*?factory: )(null|'0x[0-9a-fA-F]{40}')(,[^\\n]*)`);
  if (!re.test(config)) throw new Error(`config.js: no entry for ${id}`);
  config = config.replace(re, `$1'${dep.factory}', // deployed, checked on-chain`);
  console.log(`${c.name.padEnd(16)} ${dep.factory} ✓`);
  changed++;
}

// once Robinhood Chain is live, the app opens on it instead of the local node
if (existsSync(fileURLToPath(new URL('../../chain/deployments/4663.json', import.meta.url)))) {
  config = config.replace('export const DEFAULT_CHAIN = 31337;', 'export const DEFAULT_CHAIN = 4663;');
}
writeFileSync(configPath, config);
console.log(`\n${changed} chain(s) written to web/config.js`);
