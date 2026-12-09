// JSON-RPC reads of a Covenant. Works with any EIP-1193-free HTTP endpoint (fetch).
import { decode, encodeCall } from './abi.js';
import { toHex } from './hex.js';
import { encodePredict, STATE } from './covenant.js';

export class RpcError extends Error {
  constructor(message, code, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

let id = 0;
export async function rpc(url, method, params = [], fetchFn = globalThis.fetch) {
  const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  if (!res.ok) throw new RpcError(`HTTP ${res.status}`, res.status);
  const j = await res.json();
  if (j.error) throw new RpcError(j.error.message, j.error.code, j.error.data);
  return j.result;
}

export async function call(url, to, data, fetchFn) {
  return rpc(url, 'eth_call', [{ to, data: typeof data === 'string' ? data : toHex(data) }, 'latest'], fetchFn);
}

const view = async (url, to, sig, out, fetchFn, types = [], values = []) => decode(out, await call(url, to, encodeCall(sig, types, values), fetchFn));

/** Everything the app needs to draw a Covenant. Amounts and times are bigint (seconds). */
export async function readCovenant(url, covenant, fetchFn) {
  const v = (sig, out) => view(url, covenant, sig, out, fetchFn).then((r) => r[0]);
  const [keyHash, nonce, lastProof, inactivity, grace, claimStartedAt, state, claimableAt, opensAt, heirsRes, balance] = await Promise.all([
    v('keyHash()', ['bytes32']), v('nonce()', ['uint256']), v('lastProof()', ['uint64']), v('inactivity()', ['uint64']),
    v('grace()', ['uint64']), v('claimStartedAt()', ['uint64']), v('state()', ['uint8']), v('claimableAt()', ['uint256']),
    v('opensAt()', ['uint256']), view(url, covenant, 'heirs()', ['address[]', 'uint16[]'], fetchFn),
    rpc(url, 'eth_getBalance', [covenant, 'latest'], fetchFn).then(BigInt),
  ]);
  return {
    address: covenant, keyHash, nonce, lastProof, inactivity, grace, claimStartedAt, claimableAt, opensAt, balance,
    state: STATE[Number(state)], heirs: heirsRes[0].map((a, i) => ({ address: a, bps: Number(heirsRes[1][i]) })),
  };
}

export async function pending(url, covenant, token, heir, fetchFn) {
  return (await view(url, covenant, 'pending(address,address)', ['uint256'], fetchFn, ['address', 'address'], [token, heir]))[0];
}

export async function predictAddress(url, factory, args, fetchFn) {
  return decode(['address'], await call(url, factory, encodePredict(args), fetchFn))[0];
}

export async function chainId(url, fetchFn) {
  return BigInt(await rpc(url, 'eth_chainId', [], fetchFn));
}
