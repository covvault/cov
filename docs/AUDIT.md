# Self-review notes

**This is not an audit.** These are the automated checks and the internal reviews that were run, and what was done about each finding. COV has not been reviewed by an independent auditor or audit firm.

## Tools

| Tool | Result |
|---|---|
| Slither 0.11.6 (Python 3.12 via uv, solc 0.8.37) | Run on 2026-12-09 on `src/` (vendor, test, script and lib filtered). 22 results from 102 detectors, none a bug. Findings below. |
| `forge lint` (Foundry 1.10.1, a Slither-like set of detectors) | Run on `Covenant.sol`, `CovenantFactory.sol` and `SafeTransfer.sol`. Findings below. |
| Mutation check (manual) | 6 deliberate bugs, each caught by the test suite (see HANDOFF.md). |
| Fuzz | 1,000 runs per property. |
| Invariant | 128 runs × 64 calls per run. Checks that the invariants reach the Open state, proven by mutation. |

## `forge lint` findings

| Detector | Where | Verdict |
|---|---|---|
| reentrancy-events | Covenant `execute`, `claim` | **Fixed:** events are now emitted before external calls. |
| uninitialized-local | Covenant `_setHeirs` `sum` | **Fixed:** explicit `= 0` (was already 0). |
| reentrancy-events | CovenantFactory `create` | Accepted. The event needs the deployed address, and the only external call before it is the trusted verifier (`register` and the constructor's `isRegistered`). |
| reentrancy-eth, arbitrary-send-eth | Covenant `_sendEth` | Accepted by design. The destination is owner-signed (`execute`) or chosen by the heir for its own share (`claim`). Both functions hold the transient lock and update state first. Tested with re-entering receivers. |
| divide-before-multiply | Covenant `_due` | Intentional: `(r / 10000) * s + (r % 10000) * s / 10000` equals `floor(r * s / 10000)` exactly and cannot overflow. Fuzz-tested against the direct formula. |
| encode-packed-collision | CovenantFactory `_initCode` | False positive: `creationCode` is a constant and only one dynamic value follows, so no collision is possible. |
| unsafe-typecast | `uint64(block.timestamp)` | Safe for billions of years. |
| block-timestamp | periods, `validUntil` | By design. Periods are days long, and drift is seconds. |
| require-revert-in-loop | `_setHeirs` validation | By design (at most 8 entries). |

## Slither findings

Command: `slither . --filter-paths "lib/|test/|src/vendor/|script/" --exclude-dependencies` (run in `chain/`).

| Detector | Where | Verdict |
|---|---|---|
| arbitrary-send-eth, low-level-calls | Covenant `_sendEth` | Same as the `forge lint` finding above. Accepted by design: the destination is owner-signed or the heir's own choice for its own share, under the transient lock, with state written first. |
| low-level-calls | `SafeTransfer` | Intentional: it tolerates tokens that return no bool, and checks code length first. |
| divide-before-multiply | Covenant `_due` | Same as above: an exact, overflow-free `floor(r * s / 10000)`, fuzz-tested. |
| incorrect-equality | `claim` (`amount == 0`), `state`/`opensAt` (`c == 0`) | False positive: these are sentinel checks (nothing due, no claim pending), not balance comparisons that can be manipulated. |
| timestamp | `execute`, `startClaim`, `state`, `opensAt` | By design. Periods are measured in days, and validator drift is seconds. |
| reentrancy-benign, reentrancy-events | Factory `create` | Same as above: the only external call is the trusted, admin-free verifier's `register`. |
| unused-return | `MlDsa65Verifier.register` (vendored) | Out of scope: the file is copied byte for byte from Vex/upstream and is unchanged. Covenant does not rely on it, because the constructor and `RotateKey` check `isRegistered` themselves. |
| assembly | Factory `create` | Needed for `create2`. The block is `memory-safe` and checks for a zero address. |
| pragma | `IMlDsa65Verifier.sol` uses `^0.8.28` | Harmless: it is an interface, and everything compiles with 0.8.37. |
| naming-convention, too-many-digits | `VERIFIER`, `creationCode` | Style only. `VERIFIER` is an immutable named like a constant, and the "digits" are the creation bytecode. |

## Second review (2026-12-09)

A separate AI agent that did not write the code reviewed `Covenant.sol` and `CovenantFactory.sol` (read-only, PoCs written outside the repo). **This is not a human or professional audit.** It found no Critical, High or Medium issues, and no way for a non-owner to move funds, replay a signature or lock heirs out. Each finding was checked against the code here.

| ID | Severity | Finding | Action |
|---|---|---|---|
| L-1 | Low | A token with two contract addresses sharing one balance lets an heir claim once through each and take more than its share (PoC: 750 of 1000 instead of 500). | Documented as unsupported (NatSpec, THREAT-MODEL.md). The app must only offer claims for known tokens. No contract change: telling two addresses apart on-chain is not possible in general. |
| L-2 | Low | `_setHeirs` accepted the vault itself as an heir, whose share could then never be claimed (PoC: 50 of 100 ETH stuck). | **Fixed:** `_setHeirs` rejects `address(this)` (`InvalidHeirs`). Test: `test_setHeirsValidation`. The SDK's `validateHeirs` takes the vault address too. Other contracts that cannot call `claim` (e.g. a token) cannot be detected on-chain; the app should warn when an heir address has code. |
| I-1 | Info | `claim(token, address(this))` sent the caller's share back to be re-split; it only harmed the caller, and solvency held. | **Fixed:** reverts with `InvalidRecipient`. Test: `test_claimToVaultRejected`. |
| I-2 | Info | An unused pre-signed action can be submitted by anyone before `validUntil` and cancels a claim, so a stack of them could postpone inheritance. | Documented (THREAT-MODEL.md, API.md). The app signs one action at a time with about a one-hour `validUntil`. |
| I-3 | Info | Rotating A → B → A revives unused A signatures for future nonces. | Documented: never rotate back to an old key. |
| I-4 | Info | `create` can be front-run with identical parameters, wasting only the victim's gas. | Documented: the app treats code at the predicted address as success. |
| I-5 | Info | A `Covenant` deployed directly (not by the factory) can use a fake verifier. | Documented: the app only shows vaults with `factory.isCovenant`. |

Areas the reviewer checked and found safe include: replay across chain, vault, nonce and kind; params encoding; reentrancy through ETH, ERC-20 and ERC-777 callbacks; the pro-rata math, dust and late deposits; the boundary between grace and open; and griefing of factory registration.

## Before mainnet (recommended)
1. ~~Run Slither~~ (done, above). ~~Get a second reviewer~~ (an AI second review is done, above; a human or professional review is still missing) on `Covenant.sol` and `CovenantFactory.sol`, about 400 lines.
2. Decide on DECISIONS.md D1 (the concept) and D6 (opening is final).
3. Deploy with small amounts first. Run `sdk/scripts/smoke-anvil.mjs` against a fork of the target chain.
