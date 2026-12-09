// Covenant and CovenantFactory: action digests, params, calldata. Mirrors chain/src/Covenant.sol.
import { encode, encodeCall, keccak } from './abi.js';
import { asBytes, toHex } from './hex.js';
import { PK_BYTES, SIG_BYTES, signDigest } from './keys.js';

export const KIND = Object.freeze({ Ping: 0, TransferETH: 1, TransferERC20: 2, SetHeirs: 3, SetPeriods: 4, RotateKey: 5 });
export const STATE = Object.freeze(['Active', 'Claiming', 'Open']);
export const ETH = '0x0000000000000000000000000000000000000000';
export const DAY = 86_400n;
export const LIMITS = Object.freeze({
  maxHeirs: 8, totalBps: 10_000,
  minInactivity: 30n * DAY, maxInactivity: 3650n * DAY, minGrace: 2n * DAY, maxGrace: 90n * DAY,
});

const ACTION_TAG = keccak('COV_V1_ACTION');

/** abi.encode of an action's params, from named fields. */
export function encodeParams(kind, f = {}) {
  switch (kind) {
    case KIND.Ping: return new Uint8Array(0);
    case KIND.TransferETH: return encode(['address', 'uint256'], [f.to, f.amount]);
    case KIND.TransferERC20: return encode(['address', 'address', 'uint256'], [f.token, f.to, f.amount]);
    case KIND.SetHeirs: validateHeirs(f.heirs, f.bps); return encode(['address[]', 'uint16[]'], [f.heirs, f.bps]);
    case KIND.SetPeriods: validatePeriods(f.inactivity, f.grace); return encode(['uint64', 'uint64'], [f.inactivity, f.grace]);
    case KIND.RotateKey: return encode(['bytes32'], [f.newKeyHash]);
    default: throw new TypeError(`unknown kind ${kind}`);
  }
}

/** The same checks the contract makes, so the app can show an error before signing. */
/** Throws on heirs the contract would reject. Pass `covenant` (the vault address) to also reject the vault itself. */
export function validateHeirs(heirs, bps, covenant) {
  if (!Array.isArray(heirs) || !Array.isArray(bps)) throw new TypeError('heirs and bps must be arrays');
  if (heirs.length === 0 || heirs.length > LIMITS.maxHeirs) throw new RangeError('1 to 8 heirs');
  if (heirs.length !== bps.length) throw new RangeError('one share per heir');
  const seen = new Set();
  let sum = 0;
  heirs.forEach((h, i) => {
    const k = String(h).toLowerCase();
    if (/^0x0{40}$/.test(k)) throw new RangeError('heir cannot be the zero address');
    if (covenant && k === String(covenant).toLowerCase()) throw new RangeError('heir cannot be the vault itself');
    if (seen.has(k)) throw new RangeError('duplicate heir');
    seen.add(k);
    if (!Number.isInteger(bps[i]) || bps[i] <= 0 || bps[i] > 10_000) throw new RangeError('each share must be 1-10000 bps');
    sum += bps[i];
  });
  if (sum !== LIMITS.totalBps) throw new RangeError('shares must sum to 10000 bps');
}

export function validatePeriods(inactivity, grace) {
  const i = BigInt(inactivity);
  const g = BigInt(grace);
  if (i < LIMITS.minInactivity || i > LIMITS.maxInactivity) throw new RangeError('inactivity must be 30-3650 days');
  if (g < LIMITS.minGrace || g > LIMITS.maxGrace) throw new RangeError('grace must be 2-90 days');
}

/** keccak256(abi.encode(keccak256("COV_V1_ACTION"), chainId, covenant, nonce, validUntil, kind, keccak256(params))) */
export function actionDigest({ chainId, covenant, nonce, validUntil, kind, params }) {
  return keccak(
    encode(
      ['bytes32', 'uint256', 'address', 'uint256', 'uint64', 'uint8', 'bytes32'],
      [ACTION_TAG, BigInt(chainId), covenant, BigInt(nonce), BigInt(validUntil), kind, keccak(asBytes(params, 'params'))],
    ),
  );
}

/** Builds, signs and encodes an owner action. Returns calldata for Covenant.execute plus the pieces. */
export function signAction({ sk, pk, chainId, covenant, nonce, validUntil, kind, fields }) {
  if (kind === KIND.SetHeirs) validateHeirs(fields?.heirs, fields?.bps, covenant);
  const params = encodeParams(kind, fields);
  const digest = actionDigest({ chainId, covenant, nonce, validUntil, kind, params });
  const sig = signDigest(sk, digest);
  return { params: toHex(params), digest: toHex(digest), sig: toHex(sig), data: toHex(encodeExecute(kind, params, validUntil, pk, sig)) };
}

export function encodeExecute(kind, params, validUntil, pk, sig) {
  const p = asBytes(pk, 'pk');
  const s = asBytes(sig, 'sig');
  if (p.length !== PK_BYTES) throw new TypeError(`pk must be ${PK_BYTES} bytes`);
  if (s.length !== SIG_BYTES) throw new TypeError(`sig must be ${SIG_BYTES} bytes`);
  return encodeCall('execute(uint8,bytes,uint64,bytes,bytes)', ['uint8', 'bytes', 'uint64', 'bytes', 'bytes'], [kind, asBytes(params, 'params'), BigInt(validUntil), p, s]);
}

export const encodeStartClaim = () => encodeCall('startClaim()', [], []);
export const encodeClaim = (token, to) => encodeCall('claim(address,address)', ['address', 'address'], [token, to]);

/** CovenantFactory.create(pk, heirs, bps, inactivity, grace, salt) */
export function encodeCreate({ pk, heirs, bps, inactivity, grace, salt = '0x' + '00'.repeat(32) }) {
  validateHeirs(heirs, bps);
  validatePeriods(inactivity, grace);
  return encodeCall('create(bytes,address[],uint16[],uint64,uint64,bytes32)', ['bytes', 'address[]', 'uint16[]', 'uint64', 'uint64', 'bytes32'], [asBytes(pk, 'pk'), heirs, bps, BigInt(inactivity), BigInt(grace), salt]);
}

export function encodePredict({ keyHash, heirs, bps, inactivity, grace, salt = '0x' + '00'.repeat(32) }) {
  return encodeCall('predict(bytes32,address[],uint16[],uint64,uint64,bytes32)', ['bytes32', 'address[]', 'uint16[]', 'uint64', 'uint64', 'bytes32'], [keyHash, heirs, bps, BigInt(inactivity), BigInt(grace), salt]);
}

/** MlDsa65Verifier.register(pk): needed before RotateKey to a new key. */
export const encodeRegister = (pk) => encodeCall('register(bytes)', ['bytes'], [asBytes(pk, 'pk')]);
