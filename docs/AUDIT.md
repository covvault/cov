# Self-review notes

**This is not an audit.** These are the automated checks that were run and what was done about each finding. COV has not been reviewed by an independent auditor.

## Tools

| Tool | Result |
|---|---|
| Slither | **Not run.** It is not installed on this machine, and neither is Python. Run `pip install slither-analyzer && slither chain/` before mainnet. |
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

## Before mainnet (recommended)
1. Run Slither and a second reviewer on `Covenant.sol` and `CovenantFactory.sol`, about 400 lines.
2. Decide on DECISIONS.md D1 (the concept) and D6 (opening is final).
3. Deploy with small amounts first. Run `sdk/scripts/smoke-anvil.mjs` against a fork of the target chain.
