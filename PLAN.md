# COV: plan

KONSEP was left empty in the prompt, and the owner asked for something ready to test on mainnet. So this file lists three concepts. **Concept 1 was chosen** and built (see DECISIONS.md D1). The other two are kept as options.

## Concept 1: Covenant, a post-quantum inheritance vault ✅ chosen

- **Problem.** If you die or lose access, your crypto dies with you. Telling someone your seed phrase today hands them your funds today. Existing "dead man's switch" contracts are signed with ECDSA, which a large quantum computer breaks.
- **Users.** Anyone holding crypto who wants it to reach family or a partner if they stop showing up, without giving anyone access now.
- **Contract features.**
  - One vault per owner, controlled by an **ML-DSA-65 key** (FIPS 204), the same verifier Vex uses.
  - The owner proves they are alive with any signed action (or a plain "ping").
  - Up to 8 **heirs** with shares in basis points.
  - If the owner is silent for the **inactivity period**, any heir can start a claim. A **grace period** follows, and one signed action from the owner cancels it.
  - After the grace period, heirs **pull** their share of ETH and of any ERC-20, pro rata.
  - No admin, no upgrade.
- **Risks.**
  - An owner who forgets to ping loses control. Mitigated by a long minimum period, the grace period, and reminders in the app.
  - A stolen owner key can drain the vault (true of any key).
  - Heirs' wallets are ordinary ECDSA wallets: their *claim* is not post-quantum, but the owner's control is.

## Concept 2: PQ team vault (M-of-N ML-DSA)

- **Problem.** Team treasuries use ECDSA multisigs.
- **Users.** DAOs and teams.
- **Contract features.** N ML-DSA-65 keys, threshold M, proposals and approvals, timelock.
- **Risks.** Every approval is a ~3.3 KB signature with expensive verification, and coordinating M signers needs off-chain infrastructure (a relayer or a proposal store). Too big for one night.

## Concept 3: PQ escrow

- **Problem.** OTC deals and freelance payments need a neutral escrow.
- **Users.** Two parties plus an optional arbiter.
- **Contract features.** Deposit, release by the payer's ML-DSA key, refund after a deadline, arbiter split.
- **Risks.** The arbiter is a trust point, and there are fewer users per contract.

---

## Concept 1 specification

### Covenant (one per owner)

| | |
|---|---|
| Owner key | ML-DSA-65 public key, stored as `keyHash = keccak256(pk)`. The pk is passed with each action. |
| Signed action | `execute(kind, params, validUntil, pk, sig)`. Anyone can submit it (relayer-friendly). |
| Digest | `keccak256(abi.encode(keccak256("COV_V1_ACTION"), chainid, address(this), nonce, validUntil, kind, keccak256(params)))`, signed with FIPS 204 context `"COV_V1"` |
| Kinds | 0 Ping · 1 TransferETH(to, amount) · 2 TransferERC20(token, to, amount) · 3 SetHeirs(address[], uint16[] bps) · 4 SetPeriods(inactivity, grace) · 5 RotateKey(newPk registered) |
| Effect of every action | `nonce++`, `lastProof = now`, and any pending claim is cancelled |
| Heirs | 1–8, non-zero, unique, each bps > 0, sum = 10,000 |
| Periods | inactivity 30–3,650 days; grace 2–90 days |
| Claim | an heir calls `startClaim()` once `now ≥ lastProof + inactivity`. The vault is `open` once `now ≥ claimStartedAt + grace`. |
| After open | owner actions revert (final). Heirs call `claim(token)` and get `(balance + totalReleased) * bps / 10000 − released[heir]`. |

### CovenantFactory

- `create(pk, heirs, bps, inactivity, grace, salt)`:
  - registers the pk at the verifier (idempotent),
  - deploys with CREATE2, where the salt hashes **every** init parameter (so a front-runner cannot occupy your address with other heirs),
  - emits `Created`.
- `predict(...)` gives the address before deployment.
- No owner, no admin.
