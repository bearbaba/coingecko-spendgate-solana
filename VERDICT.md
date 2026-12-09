# Verification status — 2026-12-09

## CoinGecko Analyst key

- **Received.** Email "Your Coingecko API key for the Long Tail hackathon"
  from Brian at Coingecko, 2026-12-09 22:06 VN. Analyst access until
  31/12/2026.
- Key stored only in local `.env` (gitignored), never committed or logged.
- Live key verification from this sandbox is **blocked by the sandbox
  egress-approval gate**: requests carrying the key header time out
  awaiting approval, while keyless requests succeed. The key-ready client
  paths (pro host + `x-cg-pro-api-key`, demo host + `x-cg-demo-api-key`)
  are unit-tested against recorded responses. Verify live with
  `npx tsx scripts/check-key.ts` from an approved environment.
- Live keyless prices verified 2026-12-09: SOL $62.86–$62.98,
  BTC $50,528, USDC $0.999914 (fixture in `fixtures/`).

## Tests (all green, 2026-12-09)

- TypeScript gate/client: **12/12 pass** (`npm test`), typecheck clean.
  Covers integer-cent pricing at the captured SOL price, ALLOW,
  cumulative split-payment BLOCK, duplicate/conflict/insufficient-evidence
  REVIEWs, owner-approval REVIEW, receipt-hash determinism, and both
  CoinGecko client auth paths.
- Anchor program: `anchor build` succeeds, IDL generated.
  Program ID: `7KHzLsceH4SG9zmvhC4ryDa5qDQUqkfuCqYZBsRwoWt4`.
- On-chain execution: **LiteSVM lifecycle test passes**
  (`cargo test -p spend-gate --test litesvm`): initialize policy, ALLOW,
  four REVIEW paths, cumulative BLOCK; final state spent=9429/10000 cents,
  8 receipts, `payment_executed=false` throughout.
- Demo: `npm run demo` runs all scenarios on live CoinGecko prices
  (output in `evidence/demo-run-2026-12-09.txt`).

## Devnet deployment — blocked on faucet funding

- Deployer wallet (throwaway devnet keypair):
  `B3WR4JotQAB4WGHuh8Lnsts8XWz4pCtq53r2jHxUcNwT`, balance 0 SOL.
- The devnet RPC faucet is closed: `requestAirdrop` returns code 410
  ("The RPC faucet is closed on this cluster. Request test SOL at
  https://faucet.solana.com"), verified 2026-12-09.
- Local `solana-test-validator` cannot receive transactions in this
  sandbox (UDP send is not permitted; TPU path unreachable), which is why
  execution evidence uses LiteSVM in-process tests instead.
- **To deploy:** fund the deployer address at https://faucet.solana.com
  (web faucet, needs a browser), then run `scripts/deploy-devnet.sh`.
  It builds, syncs keys, deploys, and records sample verdicts on devnet
  via `scripts/record-onchain.ts`. Devnet RPC submission itself uses
  HTTPS and is not affected by the sandbox UDP limit.

## Remaining submission steps

1. Fund devnet wallet via web faucet → run `scripts/deploy-devnet.sh` →
   paste program ID + tx links here and in `submission/SUBMISSION.md`.
2. Post X progress thread from @bearbaba168 tagging @coingecko_api and
   @superteam (draft in `submission/SUBMISSION.md`), paste link there.
3. Submit on Superteam Earn by 15/12/2026 23:59 UTC (06:59 16/12/2026 VN).
4. Optionally verify the Analyst key live (`scripts/check-key.ts`) once
   egress approval is granted.
