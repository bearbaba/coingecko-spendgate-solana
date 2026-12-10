# Verification status — 2026-12-10

## Devnet deployment — LIVE (2026-12-10)

- Program ID: `GWqis3kbFVxbM2NXU4ivKaUr3mBjFU1w5XB2VoK6deMB`
  (SBPFv3 build, Solana CLI 4.3.0 toolchain; devnet enforces SIMD-0500,
  so v0–v2 bytecode is rejected at deploy).
- Deploy tx: https://explorer.solana.com/tx/2rXjN8RzcSkb11L85RbXirbP6j3q4M3NdpCUcGT6U95XNCyKxTqajv2DxjoDbJ4DjjgQXAy47FasDdLuMRo5sVQG?cluster=devnet
- Policy PDA: `5invi92f9fjgA5k8TYa6VPtKErzPTpS8BzKMgVVj9Gg`
  (init tx `4fQmyLykmCQgmUCE73vP4sJFq4twhLu2myNSrhxtejminmJwZ4diUSA9NAUfywt7SGsaab1ftquJcK4T5BcpLz4G`)
- Live verdicts recorded 2026-12-10 at CoinGecko SOL $60.92
  (Analyst key, pro host):
  - ALLOW/OK — receipt `BedcLBhJv8EkRzRWRhjDc1hvnmpWJ8x1uJuzokFpm8oj`,
    tx https://explorer.solana.com/tx/3F1TeSpPoGj8rDyoSZ8czSk8QqxMgMXN4xETdKGaoqoxRmQJfKoZa4W5tAn3CsEQM6uY49xF9spijUr7r8gSk3XC?cluster=devnet
  - REVIEW/DUPLICATE_EVIDENCE_ID — receipt `AHVwG7VLPx18LsVGz2hhDaFsMip8sGdUWVpyFv6LTYju`,
    tx https://explorer.solana.com/tx/677cFZ8iU49v41gevg4YX5Z66yfTFCuZ376Ke1iLzjUnV9HRq6b1wU9vzXarVpMo6NNSHtz7qQsiaERDe7KB5BEf?cluster=devnet
  - BLOCK/BUDGET_EXCEEDED_CUMULATIVE — receipt `H6mLgnEjPSqUiX491cH9CsSfWhwJkpGtNJThtr4rGPdw`,
    tx https://explorer.solana.com/tx/3U3M8qHrLALkVj3xpsswZQoKQEjoZCmjrbbhHcyPj8YR88WSV1QhEUZPPLSP4kmQnnqTxxLYo3xavZAczjzTYosf?cluster=devnet
- The Analyst key is verified live (pro host returned the $60.92 quote
  above). Reproduce with `npm run record`.

## CoinGecko Analyst key

- **Received.** Email "Your Coingecko API key for the Long Tail hackathon"
  from Brian at Coingecko, 2026-12-09 22:06 VN. Analyst access until
  31/12/2026.
- Key stored only in local `.env` (gitignored), never committed or logged.
- Live key verification: **passed 2026-12-10** — the devnet record run
  priced SOL at $60.92 via the pro host (`coingecko-pro`).
- Live keyless prices verified 2026-12-09: SOL $62.86–$62.98,
  BTC $50,528, USDC $0.999914 (fixture in `fixtures/`).

## Tests (all green, 2026-12-09)

- TypeScript gate/client: **12/12 pass** (`npm test`), typecheck clean.
  Covers integer-cent pricing at the captured SOL price, ALLOW,
  cumulative split-payment BLOCK, duplicate/conflict/insufficient-evidence
  REVIEWs, owner-approval REVIEW, receipt-hash determinism, and both
  CoinGecko client auth paths.
- Anchor program: builds and IDL generated.
  Program ID: `GWqis3kbFVxbM2NXU4ivKaUr3mBjFU1w5XB2VoK6deMB`.
- On-chain execution: **LiteSVM lifecycle test passes**
  (`cargo test -p spend-gate --test litesvm`): initialize policy, ALLOW,
  four REVIEW paths, cumulative BLOCK; final state spent=9429/10000 cents,
  8 receipts, `payment_executed=false` throughout.
- Demo: `npm run demo` runs all scenarios on live CoinGecko prices
  (output in `evidence/demo-run-2026-12-09.txt`).

## Remaining submission steps

1. Post X progress thread from @bearbaba168 tagging @coingecko_api and
   @superteam (draft in `submission/SUBMISSION.md`), paste link there.
2. Submit on Superteam Earn by 15/12/2026 23:59 UTC (06:59 16/12/2026 VN).
