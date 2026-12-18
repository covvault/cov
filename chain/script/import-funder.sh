#!/usr/bin/env bash
# Imports the deploy wallet into Foundry's encrypted keystore as `cov-funder`.
# You only paste the private key (hidden prompt). A random password is made and saved to
# ~/.foundry/keystores/.cov-pass, so deploy-all.sh can run without asking for it. Delete that file after deploying.
#
#   bash chain/script/import-funder.sh
set -euo pipefail
command -v cast >/dev/null || export PATH="$HOME/.foundry/bin:$PATH"
KS="$HOME/.foundry/keystores"
mkdir -p "$KS"
[[ -e "$KS/cov-funder" ]] && { echo "cov-funder already exists. To redo: rm \"$KS/cov-funder\" \"$KS/.cov-pass\""; exit 1; }

umask 077
openssl rand -hex 32 > "$KS/.cov-pass"
echo "Paste the deploy wallet's private key below (it is not shown, and not saved in plain text)."
if ! CAST_UNSAFE_PASSWORD="$(cat "$KS/.cov-pass")" cast wallet import cov-funder --interactive; then
  rm -f "$KS/.cov-pass"; echo "Import failed. Nothing kept."; exit 1
fi
echo
echo "Done. Address: $(cast wallet address --account cov-funder --password-file "$KS/.cov-pass")"
