#!/usr/bin/env bash
# Deploy SpendGate to Solana devnet and record sample verdicts.
# Prerequisite: the deployer wallet (~/.config/solana/id.json) must hold
# devnet SOL. The devnet RPC faucet is closed (verified 2026-12-09:
# requestAirdrop returns code 410); fund the wallet at
# https://faucet.solana.com (web faucet), then run this script.
set -euo pipefail
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"
cd "$(dirname "$0")/.."

solana config set --url devnet
echo "Deployer: $(solana address)"
BALANCE=$(solana balance | awk '{print $1}')
echo "Balance: $BALANCE SOL"
if [ "$(echo "$BALANCE < 1" | bc)" -eq 1 ]; then
  echo "Need >= 1 devnet SOL. Fund $(solana address) at https://faucet.solana.com and re-run."
  exit 1
fi

anchor build
anchor keys sync
anchor build
anchor deploy --provider.cluster devnet
echo "Program ID:"
solana address -k target/deploy/spend_gate-keypair.json
npm run record
