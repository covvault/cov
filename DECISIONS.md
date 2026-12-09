# Decisions

Each entry gives the decision, the reason, and the alternatives. ⚠️ marks an entry the owner should check.

**D1 ⚠️ Concept: Covenant (PQ inheritance vault).**
- KONSEP was empty, but the owner wanted something to test on mainnet next, so concept 1 from PLAN.md was built, not just a foundation.
- Reason: it reuses pieces already built and tested in Vex (ML-DSA-65 verifier, signing scheme), it is small enough to finish and test well in one night, and it is clearly different from Vex (inheritance, not daily custody).
- Alternatives: concept 2 (PQ multisig) and concept 3 (PQ escrow).

**D2 Reuse Vex's ML-DSA-65 verifier unchanged.**
- The vendored skalenetwork/mldsa-solidity v1.0.0 and `MlDsa65Verifier` are copied byte for byte, with the same compiler settings.
- On mainnets, COV can point at Vex's already deployed verifier `0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF` (code hash `0x980fa883…ff03`, the same on all 7 chains including Robinhood Chain 4663). It has no admin and is permissionless, and it saves the verifier deployment.
- `Deploy.s.sol` takes `MLDSA_VERIFIER` and checks the code hash.
- Alternative: deploy a fresh copy, which the script does when `MLDSA_VERIFIER` is unset.

**D3 Signing context `"COV_V1"` and a tag in the digest.** A Vex signature can never be replayed as a COV action, or the reverse: different FIPS 204 context and a different digest tag.

**D4 `validUntil` in the digest.** A signed action handed to a relayer cannot be held and submitted months later. Vex has no such field. This is a small safety gain.

**D5 Every owner action is proof of life and cancels a pending claim.** It is simpler for the owner, since anything they do counts. `ping` exists for when there is nothing else to do.

**D6 ⚠️ After the grace period ends, the vault is final.** Owner actions revert, so the owner and the heirs never race.
- Cost: an owner who comes back late cannot undo it.
- Mitigations: minimum inactivity of 30 days, minimum grace of 2 days, and the owner can set both longer.
- Alternative: let the owner cancel until the last heir claims. Rejected because it opens races and partial-claim states.

**D7 Pull-based distribution (PaymentSplitter math).** One heir with a reverting wallet cannot block the others. Funds that arrive after the vault opens are split too.

**D8 Limits.** 1–8 heirs; inactivity 30–3,650 days; grace 2–90 days. Bounded loops and sane ranges.

**D9 Fee-on-transfer and rebasing tokens are not supported for claims.** The split assumes `balanceOf` only changes through transfers. This is documented in THREAT-MODEL.md. Plain ERC-20s and tokens that return no bool (USDT style) are handled.

**D10 No admin, no upgrade, no fee.** Same principle as Vex.

**D11 CREATE2 salt covers every init parameter.** `predict()` is deterministic, and nobody can deploy a vault at your address with different heirs.

**D12 Tests: a signature mock for logic, real ML-DSA for end to end.**
- Solidity cannot sign ML-DSA, and ffi is avoided (as in Vex).
- Logic, fuzz and invariant tests use `MockMlDsa`, which accepts a deterministic keccak "signature" bound to (pk, context, digest), so wrong-digest, wrong-key and wrong-context cases still fail.
- `CovenantE2E.t.sol` uses the real verifier with signatures precomputed by `sdk/scripts/make-fixtures.mjs`. That also proves the SDK's digest equals the contract's.

**D13 Factory deploys with a plain `new` (nonce-based address), like Vex.** The same factory address on every chain needs the same deployer nonce. The deterministic CREATE2 deployer is not guaranteed on Robinhood Chain.

**D14 `forge lint` instead of Slither (superseded 2026-12-09: Slither 0.11.6 has now been run, see docs/AUDIT.md).** Slither and Python are not installed, and installing a Python toolchain was out of scope. `forge lint` runs a comparable detector set. Findings and verdicts are in docs/AUDIT.md. Slither should still be run before mainnet.

**D15 Test order (honesty note).** The contracts were written test-first: the tests failed to compile, then the contracts made them pass, and a mutation check confirmed the tests catch bugs. The SDK was written before its node tests. For the SDK the failing-first check was the Solidity E2E test, which only passes if the SDK's digest equals the contract's, and the node tests came after.

**D16 Gas: creation with a new key takes about 15.3M gas (91% of the EIP-7825 per-transaction cap).** Almost all of it is ML-DSA key registration, which is the same in Vex. It fits, but with little margin. If a chain lowers its cap, register the key in its own transaction first (`verifier.register(pk)`); then `create` is about 1.5M.

**D17 Two fixes after the second review (2026-12-09).**
- The vault cannot be its own heir (`InvalidHeirs`), because that share could never be claimed.
- `claim` to the vault itself reverts (`InvalidRecipient`).
- Both are small checks that close mistakes with no upside.
- Not done: rejecting every heir with code (a Safe or another smart wallet is a valid heir) and detecting tokens with two addresses (impossible on-chain in general). Both are left to warnings in the app.
