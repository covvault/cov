#!/usr/bin/env bash
# Deploys CovenantFactory to the seven mainnets COV supports, reusing Vex's ML-DSA-65 verifier on each.
#
#   cast wallet import cov-deployer --interactive     # once: stores the key encrypted, never in a file
#   cd chain && bash script/deploy-all.sh [account]   # account defaults to cov-deployer
#   COV_ONLY="4663 8453" bash script/deploy-all.sh    # only these chain ids (others are left for a later run)
#
# It first checks every chain (chain id, verifier code hash, deployer balance and nonce), prints a table, and asks for
# "yes" before sending anything. Chains that already have deployments/<id>.json are skipped, so a failed run can simply
# be run again. Use a fresh deployer address with nonce 0 everywhere: then the factory gets the same address on all
# seven chains (plain CREATE, see DECISIONS D13). Afterwards run `node web/dev/sync-deployments.mjs` from the repo root.
set -euo pipefail
cd "$(dirname "$0")/.."

ACCOUNT="${1:-cov-deployer}"
VERIFIER=0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF
VERIFIER_CODEHASH=0x980fa8833a1b4c59b017f1a4be47601d8a0bf26a09fa398356f0ec9374f9ff03
# The factory deploy uses ~2.0M gas. Each chain's fee cap is set from its live gas price (x1.5) and the balance
# needed is that cap times GAS_BUDGET, plus a small fixed amount for the L1 data fee on OP-stack chains.
GAS_BUDGET=2400000
# id|name|rpc|extra wei for L1 data fees
CHAINS=(
  "4663|Robinhood Chain|https://rpc.mainnet.chain.robinhood.com|0"
  "1|Ethereum|https://ethereum-rpc.publicnode.com|0"
  "8453|Base|https://mainnet.base.org|20000000000000"
  "42161|Arbitrum One|https://arb1.arbitrum.io/rpc|0"
  "10|Optimism|https://mainnet.optimism.io|20000000000000"
  "56|BNB Chain|https://bsc-dataseed.bnbchain.org|0"
  "137|Polygon|https://polygon.drpc.org|0"
)
if [[ -n "${COV_ONLY:-}" ]]; then
  picked=(); for c in "${CHAINS[@]}"; do [[ " $COV_ONLY " == *" ${c%%|*} "* ]] && picked+=("$c"); done
  [[ ${#picked[@]} -gt 0 ]] || { echo "COV_ONLY matches no chain: $COV_ONLY"; exit 1; }
  CHAINS=("${picked[@]}")
fi

command -v forge >/dev/null || export PATH="$HOME/.foundry/bin:$PATH"
echo "Keystore account: $ACCOUNT (cast will ask for its password)"
SENDER=$(cast wallet address --account "$ACCOUNT")
echo "Deployer: $SENDER"
echo

ok=1; nonces=(); declare -A MAXFEE TIP
printf '%-16s %-8s %-9s %-24s %-6s %s\n' CHAIN ID VERIFIER BALANCE NONCE STATUS
for c in "${CHAINS[@]}"; do
  IFS='|' read -r id name rpc extra <<<"$c"
  got_id=$(cast chain-id --rpc-url "$rpc")
  code=$(cast code "$VERIFIER" --rpc-url "$rpc")
  hash=$(cast keccak "$code")
  bal=$(cast balance "$SENDER" --rpc-url "$rpc")
  nonce=$(cast nonce "$SENDER" --rpc-url "$rpc")
  gp=$(cast gas-price --rpc-url "$rpc")
  tip=$(cast rpc eth_maxPriorityFeePerGas --rpc-url "$rpc" 2>/dev/null | tr -d '"' || echo 0x0)
  read -r MAXFEE[$id] TIP[$id] min < <(node -e "const gp=BigInt('$gp'), m=gp*3n/2n; let t=BigInt('${tip:-0x0}'||0); if('$id'==='1' && t<20000000n) t=20000000n; if(t>m) t=m; console.log(m.toString(), t.toString(), (m*BigInt($GAS_BUDGET)+BigInt('$extra')).toString())")
  status=ready
  [[ -f "deployments/$id.json" ]] && status="already deployed (skip)"
  [[ "$got_id" != "$id" ]] && { status="WRONG CHAIN ID $got_id"; ok=0; }
  [[ "$hash" != "$VERIFIER_CODEHASH" ]] && { status="VERIFIER MISSING"; ok=0; }
  if [[ "$status" == ready ]]; then
    nonces+=("$nonce")
    if [[ $(node -e "console.log(BigInt('$bal') < BigInt('$min') ? 1 : 0)") == 1 ]]; then status="LOW BALANCE (need $(cast from-wei "$min"))"; ok=0; fi
  fi
  printf '%-16s %-8s %-9s %-24s %-6s %s\n' "$name" "$id" "$([[ $hash == "$VERIFIER_CODEHASH" ]] && echo ok || echo NO)" "$(cast from-wei "$bal")" "$nonce" "$status"
done
echo

[[ $ok == 1 ]] || { echo "Fix the rows above first. Nothing was sent."; exit 1; }
if [[ ${#nonces[@]} -gt 0 ]] && [[ $(printf '%s\n' "${nonces[@]}" | sort -u | wc -l) -gt 1 ]]; then
  echo "Note: the deployer's nonce differs between chains, so the factory address will differ too."
  echo "      (Use a fresh address with nonce 0 everywhere if you want one address on every chain.)"
fi
read -r -p "Deploy CovenantFactory to every chain marked ready? Type yes: " answer
[[ "$answer" == yes ]] || { echo "Stopped. Nothing was sent."; exit 1; }

for c in "${CHAINS[@]}"; do
  IFS='|' read -r id name rpc extra <<<"$c"
  [[ -f "deployments/$id.json" ]] && continue
  echo; echo "== $name ($id)"
  MLDSA_VERIFIER=$VERIFIER COV_ALLOW_LIVE=1 forge script script/Deploy.s.sol \
    --rpc-url "$rpc" --broadcast --slow --account "$ACCOUNT" --sender "$SENDER" \
    --with-gas-price "${MAXFEE[$id]}" --priority-gas-price "${TIP[$id]}" --gas-estimate-multiplier 115
done

echo; echo "Done. Factory per chain:"
for c in "${CHAINS[@]}"; do IFS='|' read -r id name _ _ <<<"$c"; [[ -f "deployments/$id.json" ]] && printf '  %-16s %s\n' "$name" "$(node -e "console.log(require('./deployments/$id.json').factory)")"; done
echo "Next, from the repo root: node web/dev/sync-deployments.mjs"
