# COV: Covenant

**Your crypto reaches your family if you stop showing up. Not before. Signed with post-quantum keys.**

COV is an inheritance vault on EVM chains. You control it with an **ML-DSA-65** key (NIST FIPS 204), the same lattice signature scheme and on-chain verifier as [Vex](https://vexvault.xyz). You name up to 8 heirs and how much each gets. If you go silent for a period you choose, your heirs can claim. Until then, nobody but you can move anything.

> Status: built and tested locally. **Not audited.** No mainnet deployment yet. Keep amounts small until it has been reviewed.

## How it works, in plain words

1. **Create.** You make a key on your device and choose:
   - your heirs, with shares that add up to 100%,
   - an **inactivity period**, 30 days to 10 years (for example 6 months),
   - a **grace period**, 2 to 90 days (for example 2 weeks).

   The factory deploys your vault at an address you can know in advance.
2. **Live normally.** Send ETH or tokens in. Anything you sign (a transfer, a change of heirs, or just a "ping") proves you are alive and resets the clock.
3. **If you go silent** for the whole inactivity period, any heir can press "start claim". That only starts the grace period: you get notified, and one signed action from you cancels it.
4. **After the grace period** the vault is open for good. Each heir takes its share of ETH and of every token. Money that arrives later is split too.

## Who can do what

| Who | Can | Cannot |
|---|---|---|
| **Your key** (ML-DSA-65) | send ETH and tokens, change heirs and shares, change both periods, rotate to a new key, ping, cancel a pending claim | act once the vault is open (that is final) |
| **An heir** (any normal wallet) | start a claim after the inactivity period; claim its share once the vault is open, to any address | move anything before the vault opens; change shares; stop you cancelling a claim during grace |
| **Anyone else** | send money in; submit an action *you* signed (a relayer); create a vault for someone (they get no power over it) | anything else |
| **Us / the deployer** | nothing | there is no admin, no upgrade, no fee, no pause |

## Why post-quantum

A wallet's ECDSA public key appears on-chain the first time it signs. A large enough quantum computer could compute the private key from it. Inheritance runs over years, which is exactly the horizon where that risk matters. Your control of a Covenant uses ML-DSA-65, which has no known quantum shortcut. Your heirs' claim wallets are ordinary wallets. They only need to be safe at the moment they claim, and they can claim to a fresh address.

## Repo

```
chain/   Foundry: contracts, tests (unit, fuzz, invariant, real ML-DSA end to end), deploy script
  src/Covenant.sol            the vault
  src/CovenantFactory.sol     CREATE2 factory, registers the key
  src/verifiers/, src/vendor/ ML-DSA-65 verifier, unchanged from Vex (skalenetwork/mldsa-solidity v1.0.0)
sdk/     zero-dependency JavaScript: keys, digests, signatures, calldata, reads
docs/    API.md (SDK for the app), THREAT-MODEL.md, AUDIT.md, GAS.md
PLAN.md  the three concepts and the spec · DECISIONS.md  every judgment call · HANDOFF.md  status
```

## Run it

```sh
# contracts
cd chain
forge install foundry-rs/forge-std --no-git   # once (lib/ is gitignored)
forge test                                     # 92 tests

# SDK
cd sdk && node --test test/                    # 22 tests

# local end to end
anvil &
cd chain && forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked \
  --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
node sdk/scripts/smoke-anvil.mjs
```

Mainnet deployment is described in [HANDOFF.md](HANDOFF.md). The script refuses any chain except anvil unless you set `COV_ALLOW_LIVE=1` yourself.

## Licence

MIT. Vendored code keeps its own licence (see `chain/src/vendor/mldsa/LICENSE` and `sdk/vendor/*/LICENSE`).
