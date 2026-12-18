// Sending transactions. Two kinds of signer:
//  - a browser wallet (EIP-6963 announced, or window.ethereum), for any network;
//  - an anvil test account (local chain 31337 only): eth_sendTransaction on the node's unlocked accounts, so the
//    app can be tried without a browser wallet. Never offered on any other chain.
// Reads always go to the chain's RPC (rpc from the SDK). Adapted from Vex's wallet.js.
import { rpc, call, selector, toHex, decode } from '/sdk/src/index.js';
import { CHAINS } from '../../config.js';

const hexId = (id) => '0x' + Number(id).toString(16);
const announced = new Map();
const listeners = new Set();
const emit = () => listeners.forEach((f) => f());
export const onWalletChange = (f) => listeners.add(f);

addEventListener('eip6963:announceProvider', (ev) => {
  const d = ev?.detail;
  if (!d?.info || typeof d.provider?.request !== 'function') return;
  announced.set(String(d.info.rdns || d.info.uuid || d.info.name), { name: String(d.info.name), provider: d.provider });
  emit();
});
dispatchEvent(new Event('eip6963:requestProvider'));

/** Signer choices for a chain: [{ id, name }]. */
export async function signers(chainId) {
  const out = [...announced].map(([id, w]) => ({ id: `w:${id}`, name: w.name }));
  if (!out.length && globalThis.ethereum) out.push({ id: 'w:default', name: 'Browser wallet' });
  if (Number(chainId) === 31337) {
    try {
      const accts = await rpc(CHAINS[31337].rpc, 'eth_accounts');
      accts.slice(0, 10).forEach((a, i) => out.push({ id: `anvil:${a}`, name: `Anvil test account #${i}` }));
    } catch { /* node offline */ }
  }
  return out;
}

const S = { id: null, account: null };
export const current = () => ({ ...S });

function injected(id) {
  if (id === 'w:default') return globalThis.ethereum;
  const w = announced.get(id.slice(2));
  if (!w) throw new Error('That wallet is not available any more.');
  return w.provider;
}

/** Selects a signer and returns its account. */
export async function connect(id) {
  if (id.startsWith('anvil:')) { S.id = id; S.account = id.slice(6); emit(); return S.account; }
  const p = injected(id);
  const [acct] = await p.request({ method: 'eth_requestAccounts' });
  if (!acct) throw new Error('The wallet returned no account.');
  S.id = id; S.account = acct;
  if (p.on) p.on('accountsChanged', (a) => { S.account = a[0] ?? null; emit(); });
  emit();
  return acct;
}
export function disconnect() { S.id = null; S.account = null; emit(); }

async function ensureChain(p, chainId) {
  if (Number(await p.request({ method: 'eth_chainId' })) === Number(chainId)) return;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId(chainId) }] });
  } catch (e) {
    if (e?.code !== 4902) throw e;
    const c = CHAINS[chainId];
    await p.request({ method: 'wallet_addEthereumChain', params: [{ chainId: hexId(chainId), chainName: c.name, rpcUrls: [c.rpc], nativeCurrency: { name: c.currency, symbol: c.currency, decimals: 18 }, ...(c.explorer ? { blockExplorerUrls: [c.explorer] } : {}) }] });
  }
}

// Revert reasons of Covenant, CovenantFactory and the verifier, by selector.
const ERRORS = {
  KeyNotRegistered: 'The key is not registered at the verifier.', InvalidHeirs: 'Heirs rejected: 1 to 8 unique, non-zero addresses (not the vault), each share above 0, total exactly 100%.',
  InvalidPeriods: 'Periods rejected: inactivity 30 to 3,650 days, grace 2 to 90 days.', VaultOpen: 'The vault is open: owner actions are over for good.',
  Expired: 'The signature expired before it was mined. Sign again.', WrongKey: 'This key is not the owner key of this vault.', BadSignature: 'The signature did not verify (stale nonce? sign again).',
  UnknownKind: 'Unknown action.', ZeroAddress: 'The zero address is not allowed here.', TransferFailed: 'The transfer failed (no balance, a token without code, or a recipient that refuses).',
  NotHeir: 'This wallet is not an heir of the vault.', NotInactive: 'The owner has not been silent long enough yet.', ClaimAlreadyStarted: 'A claim is already running.',
  NotOpen: 'The vault is not open yet.', NothingToClaim: 'Nothing to claim for this wallet and asset right now.', Reentrancy: 'Re-entrant call refused.',
  InvalidRecipient: 'An heir cannot claim to the vault itself.', DeployFailed: 'Deployment failed: a vault with exactly these settings already exists, or a setting is invalid.',
};
const BY_SEL = Object.fromEntries(Object.entries(ERRORS).map(([n, m]) => [toHex(selector(`${n}()`)), `${n}: ${m}`]));
export function explain(e) {
  const data = e?.data?.data ?? e?.data ?? e?.error?.data;
  if (typeof data === 'string' && data.length >= 10 && BY_SEL[data.slice(0, 10)]) return BY_SEL[data.slice(0, 10)];
  if (e?.code === 4001) return 'You rejected the request in your wallet.';
  return e?.message ?? String(e);
}

/**
 * Simulates, sends and waits for a transaction. `onStep(text)` reports progress. Returns the receipt.
 * The simulation goes to the chain's RPC first, so a revert is explained before anything is signed in the wallet.
 */
export async function send(chainId, { to, data = '0x', value = 0n, gas }, onStep = () => {}) {
  if (!S.account) throw new Error('Connect a wallet first (top right).');
  const c = CHAINS[chainId];
  const tx = { from: S.account, to, data: typeof data === 'string' ? data : toHex(data), value: '0x' + BigInt(value).toString(16), ...(gas ? { gas: '0x' + BigInt(gas).toString(16) } : {}) };
  onStep('Checking that it will succeed…');
  try { await rpc(c.rpc, 'eth_call', [tx, 'latest']); } catch (e) { throw new Error(explain(e)); }
  // The fixed limit covers execution; the chain's own estimate adds what it charges on top (Arbitrum-style chains
  // count L1 data as gas, and that rises with L1 fees). Use the larger, plus 10%, within the chain's per-tx cap.
  if (gas) {
    const { gas: _, ...probe } = tx;
    let est = 0n;
    try { est = BigInt(await rpc(c.rpc, 'eth_estimateGas', [probe, 'latest'])); } catch { /* keep the fixed limit */ }
    let g = BigInt(gas);
    if (est + est / 10n > g) g = est + est / 10n;
    const cap = c.txGasCap ?? 16_777_216n; // EIP-7825
    if (g > cap) g = cap;
    if (est > g) throw new Error(`This transaction needs about ${est} gas, more than ${c.name} allows in one transaction right now. Try again later.`);
    tx.gas = '0x' + g.toString(16);
  }
  let hash;
  if (S.id.startsWith('anvil:')) {
    onStep('Sending from the anvil test account…');
    hash = await rpc(c.rpc, 'eth_sendTransaction', [tx]);
  } else {
    const p = injected(S.id);
    onStep('Confirm in your wallet…');
    await ensureChain(p, chainId);
    try { hash = await p.request({ method: 'eth_sendTransaction', params: [tx] }); } catch (e) { throw new Error(explain(e)); }
  }
  onStep(`Waiting for the block · ${hash.slice(0, 10)}…`);
  for (let i = 0; i < 600; i++) {
    const r = await rpc(c.rpc, 'eth_getTransactionReceipt', [hash]);
    if (r) { if (r.status !== '0x1') throw new Error(`The transaction reverted (${hash.slice(0, 10)}…).`); return r; }
    await new Promise((res) => setTimeout(res, 800));
  }
  throw new Error(`No receipt yet for ${hash}. Check it in an explorer.`);
}

export async function isCovenant(chainId, addr) {
  const c = CHAINS[chainId];
  if (!c.factory) return false;
  const { encodeCall } = await import('/sdk/src/index.js');
  return decode(['bool'], await call(c.rpc, c.factory, encodeCall('isCovenant(address)', ['address'], [addr])))[0];
}
