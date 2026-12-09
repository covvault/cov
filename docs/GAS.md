# Gas

Measured on 2026-12-09, after the second-review fixes (D17), with Foundry 1.10.1, solc 0.8.37, evm prague, on the **real** ML-DSA-65 verifier unless noted. "Tx gas" includes the 21,000 base cost and calldata (EIP-7623 floor applied). The per-transaction cap is 16,777,216 gas (EIP-7825).

| Action | Tx gas | Source |
|---|---|---|
| `factory.create` with a **new** key (includes ML-DSA key registration) | **15,325,022** (91% of the cap) | `CovenantE2E.t.sol::test_gasCreateWithFreshKey`. Anvil smoke test: 15,320,476. |
| `factory.create` with an already registered key | 1,473,645 | same test |
| `execute` (Ping) with a real ML-DSA-65 signature | **3,813,645** | `test_gasExecuteRealSignature`. Anvil: 3,813,508. |
| `execute` other kinds | about 3.8M + the action itself (a transfer adds about 10–30k) | ML-DSA verification dominates |
| `startClaim` | about 51k (30,362 exec) | gas report, mock verifier (no signature involved) |
| `claim` (ETH or ERC-20) | about 45k–131k (24,593–110,178 exec) | gas report. The first claim of a token costs more (cold storage). |
| Send ETH in (`receive`) | about 43.5k (22,491 exec) | gas report |

## What it costs

- **Robinhood Chain and other L2s:** a few cents to well under a dollar at typical L2 gas prices. Check before deploying.
- **Ethereum L1:** creation alone is 15.3M gas, which is expensive at any normal gas price. Every owner action (each ping included) is about 3.8M.
- **The owner pays for each ping.** With a 6-month inactivity period, that is about 2 pings a year.
