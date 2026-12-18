// Networks COV can use. The site is static, so deployment addresses live here.
// After a mainnet deploy, copy `factory` from chain/deployments/<chainId>.json into the entry below, and keep the
// CSP connect-src of index.html and app/index.html equal to the `rpc` values here plus SCAN_RPCS.
// The local entry's factory is read at runtime from /chain/deployments/31337.json (dev server only).
// txGasCap: most gas one transaction may use (default 16,777,216, EIP-7825; Arbitrum-style chains allow 32M and
// count L1 data as gas).
export const CHAINS = {
  31337: {
    name: 'Local (anvil)', short: 'Local', rpc: 'http://127.0.0.1:8545', explorer: null, currency: 'ETH',
    mainnet: false, factory: null, deployments: '/chain/deployments/31337.json', demo: '/chain/deployments/31337-demo.json',
  },
  4663: {
    name: 'Robinhood Chain', short: 'Robinhood', rpc: 'https://rpc.mainnet.chain.robinhood.com', explorer: 'https://robinhoodchain.blockscout.com',
    currency: 'ETH', mainnet: true, txGasCap: 32_000_000n, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  1: {
    name: 'Ethereum', short: 'Ethereum', rpc: 'https://ethereum-rpc.publicnode.com', explorer: 'https://etherscan.io',
    currency: 'ETH', mainnet: true, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  8453: {
    name: 'Base', short: 'Base', rpc: 'https://mainnet.base.org', explorer: 'https://basescan.org',
    currency: 'ETH', mainnet: true, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  42161: {
    name: 'Arbitrum One', short: 'Arbitrum', rpc: 'https://arb1.arbitrum.io/rpc', explorer: 'https://arbiscan.io',
    currency: 'ETH', mainnet: true, txGasCap: 32_000_000n, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  10: {
    name: 'Optimism', short: 'Optimism', rpc: 'https://mainnet.optimism.io', explorer: 'https://optimistic.etherscan.io',
    currency: 'ETH', mainnet: true, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  56: {
    name: 'BNB Chain', short: 'BNB', rpc: 'https://bsc-dataseed.bnbchain.org', explorer: 'https://bscscan.com',
    currency: 'BNB', mainnet: true, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
  137: {
    name: 'Polygon', short: 'Polygon', rpc: 'https://polygon.drpc.org', explorer: 'https://polygonscan.com',
    currency: 'POL', mainnet: true, factory: '0xECA2345d60f979Fb1c8238D6734ad19F14f27099', // deployed, checked on-chain
  },
};
/** Order of the network menu (object keys that are numbers would otherwise sort by chain id). */
export const CHAIN_ORDER = [4663, 1, 8453, 42161, 10, 56, 137, 31337];
export const DEFAULT_CHAIN = 4663;

/** The ML-DSA-65 verifier COV shares with Vex on mainnets (no admin, permissionless registration). */
export const VERIFIER_SHARED = '0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF';

/** Public endpoints the exposure scanner asks (read-only: eth_getTransactionCount). */
export const SCAN_RPCS = [
  { name: 'Ethereum', url: 'https://ethereum-rpc.publicnode.com' },
  { name: 'Robinhood Chain', url: 'https://rpc.mainnet.chain.robinhood.com' },
  { name: 'Base', url: 'https://mainnet.base.org' },
  { name: 'Arbitrum One', url: 'https://arb1.arbitrum.io/rpc' },
  { name: 'Optimism', url: 'https://mainnet.optimism.io' },
  { name: 'BNB Chain', url: 'https://bsc-dataseed.bnbchain.org' },
  { name: 'Polygon', url: 'https://polygon.drpc.org' },
];

/** Gas limits sent with each transaction (measured in docs/GAS.md, plus margin). */
export const GAS = { create: 16_000_000n, register: 15_000_000n, execute: 6_000_000n, startClaim: 300_000n, claim: 300_000n };

/** The token's contract address, shown in the CA strip of the home page. null: the page reads token.json (written by
 *  the admin page on covvault.xyz), and shows "coming soon" without one. */
export const TOKEN_CA = null;
export const LINKS = { github: 'https://github.com/covvault/cov', x: 'https://x.com/covvaultrh' };

/** Fills the local chain's factory from the dev server; resolves to the chain object (live: node reachable). */
export async function loadLocal() {
  const c = CHAINS[31337];
  if (c.loaded) return c;
  if (!CHAIN_ORDER.includes(31337)) { c.loaded = true; c.live = false; return c; } // public build: no local node
  c.loaded = true;
  try {
    const [dep, demo] = await Promise.all([
      fetch(c.deployments, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch(c.demo, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    if (dep) { c.factory = dep.factory; c.verifier = dep.mlDsaVerifier; }
    if (demo) c.demoVaults = demo.vaults;
    const r = await fetch(c.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' });
    c.live = r.ok && !!c.factory;
  } catch { c.live = false; }
  return c;
}
