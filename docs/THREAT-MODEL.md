# Threat model

What COV protects against, what it does not, and why. "Owner key" means the owner's ML-DSA-65 key.

## Assets
- Funds in a Covenant: ETH and ERC-20 tokens.
- Control of the vault, which belongs to the owner key until the vault opens and to the heirs' shares afterwards.

## Protected

| Threat | How |
|---|---|
| Quantum attacker breaks ECDSA | Owner control is ML-DSA-65 (FIPS 204), verified on-chain. No ECDSA key can act for the owner. |
| Signature replay (same vault, another vault, another chain) | The digest binds chain id, vault address, nonce, kind, params and `validUntil`. The nonce increases on every action. |
| Cross-protocol replay with Vex or plain ML-DSA | FIPS 204 context `"COV_V1"` plus the digest tag `COV_V1_ACTION`. Tested with real signatures under the empty context and under `VEX_V2`. |
| A relayer holds a signed action and submits it much later | `validUntil` is signed. An expired action reverts. |
| Heir claims early | `startClaim` requires `lastProof + inactivity` to have passed. Then the grace period passes before anything can be claimed. |
| Owner is alive but missed the inactivity window | During the grace period any owner action cancels the claim. |
| A malicious heir drains the others | Pull-based splitting gives each heir exactly `received × bps / 10,000` minus what it already took (invariant-tested). |
| One heir's wallet rejects ETH | Pull-based, so it only blocks itself. It can also claim to another address. |
| Reentrancy through ETH or token callbacks | Transient-storage lock on `execute` and `claim`, with state updated before external calls (tested with re-entering receivers). |
| Front-running `create` with other heirs | The CREATE2 address commits to every init parameter. |
| Admin, upgrade or rug | None exists. No owner address, no proxy, no fee. |

## Not protected (by design or out of scope)

| Risk | Note |
|---|---|
| **Owner key stolen** | The thief can drain the vault and reset the clock. Same as any wallet. Keep the seed offline. |
| **Owner loses the key** | There is no recovery to the owner. The heirs inherit after the inactivity and grace periods. This is the product, but users must understand it. |
| **Owner forgets to ping for too long** | The vault opens and that is final (DECISIONS.md D6). Use long periods, and have the app send reminders. |
| **Heirs' wallets are ECDSA** | Their claim is not post-quantum. Mitigation: claim to a fresh address right after the vault opens. |
| **Heir keys stolen** | A thief with an heir key can start a claim (the owner can cancel it) and, after the vault opens, take that heir's share. |
| **Miner/validator timestamp drift** | Seconds of drift do not matter against periods of days. |
| **Fee-on-transfer or rebasing tokens** | Splitting assumes balances change only through transfers. Such tokens may leave dust or get stuck (DECISIONS.md D9). |
| **Gas price of creation** | Registering a new ML-DSA key costs about 15.3M gas. It is cheap on L2s and expensive on Ethereum L1. |
| **Verifier bugs** | COV trusts the vendored ML-DSA verifier, which is tested against NIST ACVP vectors and malformed-signature cases. It is shared with Vex and has not been independently audited. |
| **Chain without the Prague EVM** | Compiled for `evm_version = prague`. Check the target chain first. |
