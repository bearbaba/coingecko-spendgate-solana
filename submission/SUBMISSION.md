# Superteam Earn submission — CoinGecko Long Tail (AI Agents track)

**Listing:** CoinGecko API × Superteam Solana Hackathon — AI Agents track
**Submit by:** 15/12/2026 23:59 UTC (06:59 16/12/2026 VN)
**Superteam profile:** https://superteam.fun/earn/t/bearbaba168

## Title

SpendGate on Solana — CoinGecko-priced spend gate for AI agents

## Description

An AI agent proposes a spend; SpendGate prices it in USD with the CoinGecko
API, counts distinct evidence (echo-chamber resistant), detects duplicate
and conflicting evidence IDs, applies a cumulative integer-cent USD budget
plus owner approval, and returns ALLOW / REVIEW / BLOCK sealed in a SHA-256
receipt. Verdicts and budget accounting are enforced by an Anchor program
on Solana devnet: a Policy PDA per (owner, agent) and a Receipt PDA per
verdict, with the program re-deriving every verdict from policy state so a
caller cannot forge an ALLOW past the budget. Only ALLOW advances the
cumulative spent total, which is what makes split-payment budget evasion
fail. The gate never pays — every receipt carries paymentExecuted=false;
humans execute payments after an ALLOW.

Built with CoinGecko REST pricing (key-ready client for the Analyst plan;
live demo runs on real CoinGecko prices), integer-cent money math via
BigInt end-to-end, 12 passing gate/client tests plus Anchor localnet tests
covering ALLOW, four REVIEW paths, and the cumulative BLOCK.

Reuse disclosure: the gate design reuses my earlier SpendProof/SpendGate
work. New in this hackathon window: the Solana Anchor program, the
CoinGecko integration, and this repository's client, demo, and tests.

## Links

- Repository: https://github.com/bearbaba/coingecko-spendgate-solana
- Devnet program: `GWqis3kbFVxbM2NXU4ivKaUr3mBjFU1w5XB2VoK6deMB` — https://explorer.solana.com/address/GWqis3kbFVxbM2NXU4ivKaUr3mBjFU1w5XB2VoK6deMB?cluster=devnet
- Sample verdicts on devnet (SOL $60.92 via CoinGecko Analyst key, 2026-12-10):
  ALLOW https://explorer.solana.com/tx/3F1TeSpPoGj8rDyoSZ8czSk8QqxMgMXN4xETdKGaoqoxRmQJfKoZa4W5tAn3CsEQM6uY49xF9spijUr7r8gSk3XC?cluster=devnet ·
  REVIEW https://explorer.solana.com/tx/677cFZ8iU49v41gevg4YX5Z66yfTFCuZ376Ke1iLzjUnV9HRq6b1wU9vzXarVpMo6NNSHtz7qQsiaERDe7KB5BEf?cluster=devnet ·
  BLOCK https://explorer.solana.com/tx/3U3M8qHrLALkVj3xpsswZQoKQEjoZCmjrbbhHcyPj8YR88WSV1QhEUZPPLSP4kmQnnqTxxLYo3xavZAczjzTYosf?cluster=devnet
  (full evidence in VERDICT.md)
- Demo: `npm run demo` in the repo (live CoinGecko prices)
- X progress post: https://x.com/bearbaba168/status/2130876667019268209 (posted 2026-12-10, tags @coingecko_api and @superteam)

## X progress post (parent step, @bearbaba168)

Draft:

Building SpendGate on Solana for the @coingecko_api × @superteam hackathon: an AI agent proposes a spend, CoinGecko prices it in USD, the gate counts distinct evidence, enforces a cumulative budget on-chain, and returns ALLOW / REVIEW / BLOCK with a SHA-256 receipt. paymentExecuted=false — the gate decides, humans pay.

Repo: https://github.com/bearbaba/coingecko-spendgate-solana
