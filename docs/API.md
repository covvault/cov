# SDK API (for the app)

`sdk/src/index.js` re-exports everything below. It is plain ES modules with no dependencies (noble is vendored), so it runs in the browser with `<script type="module">` and in Node 20+.

Conventions:
- Bytes are `Uint8Array`. Hex strings start with `0x`.
- Amounts, times and nonces are `bigint`. Times are in seconds.
- Shares are `number`s in basis points (10,000 = 100%).

## Keys: `keys.js`

| Function | Returns | Notes |
|---|---|---|
| `randomSeed()` | `Uint8Array(32)` | From the platform CSPRNG. **This is the secret.** Back it up like a seed phrase (show it as hex or words, or encrypt it with a password). |
| `keygen(seed32)` | `{ pk, sk }` | Deterministic. `pk` is 1,952 bytes and is public. `sk` is secret: never store it, derive it from the seed when needed. |
| `keyHash(pk)` | `0x…` (32 bytes) | What the vault stores. Use it to show "which key controls this vault". |
| `signDigest(sk, digest)` | `Uint8Array(3309)` | Low level. Prefer `signAction`. |
| `verifyDigest(pk, digest, sig)` | `boolean` | Never throws. |
| `PK_BYTES`, `SIG_BYTES`, `CONTEXT` | constants | 1952, 3309, `"COV_V1"` |

## Vault actions: `covenant.js`

```js
import { KIND, signAction } from './sdk/src/index.js';
const { data } = signAction({
  sk, pk, chainId: 4663, covenant: '0x…', nonce,            // nonce from readCovenant()
  validUntil: BigInt(Math.floor(Date.now() / 1000) + 3600),   // the signature expires after this
  kind: KIND.TransferETH, fields: { to: '0x…', amount: 10n ** 17n },
});
// send `data` to the covenant address from any wallet (or a relayer); value 0
```

| `KIND` | `fields` |
|---|---|
| `Ping` (0) | `{}` |
| `TransferETH` (1) | `{ to, amount }` |
| `TransferERC20` (2) | `{ token, to, amount }` |
| `SetHeirs` (3) | `{ heirs: [addr…], bps: [n…] }` |
| `SetPeriods` (4) | `{ inactivity, grace }` (seconds, bigint) |
| `RotateKey` (5) | `{ newKeyHash }`. Register the new pk first with `encodeRegister(pk)` sent to the verifier. |

| Function | Use |
|---|---|
| `signAction({...})` | Returns `{ params, digest, sig, data }`. `data` is the calldata for `execute`. |
| `encodeCreate({ pk, heirs, bps, inactivity, grace, salt? })` | Calldata for `CovenantFactory.create`. Use about **16,000,000 gas** with a new key (registration is about 15.3M). |
| `encodePredict({ keyHash, heirs, bps, inactivity, grace, salt? })` | Calldata for `factory.predict`. Prefer `predictAddress()` below. |
| `encodeStartClaim()` | Heir: start a claim. About 50k gas. |
| `encodeClaim(token, to)` | Heir: claim to `to`. Use `ETH` (the zero address) for ETH. |
| `encodeRegister(pk)` | Verifier: register a key (needed before `RotateKey`). |
| `validateHeirs(heirs, bps)`, `validatePeriods(i, g)` | Throw the same errors the contract would. Call them in forms before signing. |
| `actionDigest({...})`, `encodeParams(kind, fields)`, `encodeExecute(...)` | Low level |
| `KIND`, `STATE` (`['Active','Claiming','Open']`), `ETH`, `DAY`, `LIMITS` | constants |

## Reads: `rpc.js`

| Function | Returns |
|---|---|
| `readCovenant(rpcUrl, covenant)` | `{ address, keyHash, nonce, state, balance, lastProof, inactivity, grace, claimStartedAt, claimableAt, opensAt, heirs: [{ address, bps }] }` |
| `pending(rpcUrl, covenant, token, heir)` | What `heir` can claim now (0 before open) |
| `predictAddress(rpcUrl, factory, args)` | The vault address before creation |
| `chainId(rpcUrl)`, `rpc(url, method, params)`, `call(url, to, data)` | Helpers. `RpcError` carries `code` and `data`. |

All read functions accept an optional `fetchFn` as their last argument (for tests or a custom transport).

## Screens the design needs

These are the states the app has to show, all available from `readCovenant`.

- **Active:** time left until `claimableAt`, with a "Ping now" button, heirs and shares, balance.
- **Claiming:** a red banner with a countdown to `opensAt`. The owner sees "Cancel (ping)". Heirs see "waiting".
- **Open:** heirs see `pending()` per token and a "Claim to…" button. The owner sees that the vault is final.
- **Create flow:** generate a seed, force a backup, pick heirs, shares and periods, show the predicted address, send `create` with a 16M gas limit, then fund.

## Errors (revert reasons)

`KeyNotRegistered`, `InvalidHeirs`, `InvalidPeriods`, `VaultOpen`, `Expired`, `WrongKey`, `BadSignature`, `UnknownKind`, `ZeroAddress`, `TransferFailed`, `NotHeir`, `NotInactive`, `ClaimAlreadyStarted`, `NotOpen`, `NothingToClaim`, `Reentrancy`. The factory adds `DeployFailed`, which means the same parameters were already used or the parameters are invalid.
