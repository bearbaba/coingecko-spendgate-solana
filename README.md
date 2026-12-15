# SpendGate on Solana — CoinGecko-priced spend gate for AI agents

An AI agent proposes a spend (token + amount). SpendGate prices it in USD
with the **CoinGecko API**, checks the evidence behind the request, applies a
cumulative integer-cent USD budget and owner-approval policy, and returns
**ALLOW / REVIEW / BLOCK** sealed in a SHA-256 receipt. The verdict and
budget accounting are enforced by an **Anchor program on Solana**; the gate
never pays — every receipt carries `paymentExecuted=false`. Humans execute
payments after an ALLOW.

Entry for the **CoinGecko API × Superteam Solana Hackathon** (AI Agents
track), 1–15 Dec 2026.

**Live web app:** https://spendgate-solana.vercel.app — sidebar app with a
browser Live Gate (same verdict logic as `src/gate.ts`, live CoinGecko
public prices via a same-origin `/api/price` proxy, SHA-256 receipts
computed in-browser) and the devnet evidence below. Source in `web/` +
`api/price.js`, deployed on Vercel (`vercel.json` → `outputDirectory: web`).

## Why this exists

Agents that can spend need a checkpoint that is cheaper than a human
reviewing every transaction, but stricter than a vibe. Three failure modes
drive the design:

1. **Echo-chamber evidence** — an agent citing the same invoice three times
   is not three pieces of evidence. The gate counts *distinct* evidence IDs.
2. **Split payments** — ten $9 spends evade a $10-per-transaction limit but
   not a cumulative budget. The budget is cumulative and only ALLOWs
   advance it, on-chain.
3. **Conflicting evidence** — the same evidence ID with two different
   payload hashes means something was tampered with. That is a REVIEW,
   never a silent pass.

## How it works

```
agent proposes spend (coin, amount, evidence[], ownerApproved)
        │
        ▼
CoinGecko REST  /simple/price  ──► USD price (micro-USD integer)
        │
        ▼
off-chain gate (src/gate.ts)          on-chain program (Anchor)
  distinct-evidence counting            Policy PDA per (owner, agent)
  duplicate / conflict detection        budget_cents + spent_cents (u64)
  integer-cent pricing (BigInt)         re-derives verdict deterministically
  SHA-256 receipt over canonical form   Receipt PDA per verdict
        └──────────────┬───────────────┘
                       ▼
        ALLOW / REVIEW / BLOCK + receipt hash
        paymentExecuted = false (always)
```

Verdict derivation (identical off-chain and on-chain):

| Condition | Verdict | Reason |
|---|---|---|
| `spent + amount > budget` (cumulative) | BLOCK | `BUDGET_EXCEEDED_CUMULATIVE` |
| same evidence ID, different payload hash | REVIEW | `CONFLICTING_EVIDENCE` |
| same evidence ID repeated | REVIEW | `DUPLICATE_EVIDENCE_ID` |
| distinct evidence < policy minimum | REVIEW | `INSUFFICIENT_EVIDENCE` |
| owner approval required, not granted | REVIEW | `OWNER_APPROVAL_REQUIRED` |
| otherwise | ALLOW | `OK` |

Only ALLOW advances `spent_cents`. Money math is integer cents end-to-end:
CoinGecko prices become micro-USD integers (`price * 1_000_000`), token
amounts become cents via BigInt with half-up rounding — no floats anywhere
near the budget.

## CoinGecko integration

`src/coingecko.ts` is a key-ready REST client:

- `COINGECKO_API_KEY` + `COINGECKO_PLAN=analyst` → `pro-api.coingecko.com`
  with `x-cg-pro-api-key` (the hackathon Analyst access).
- `COINGECKO_PLAN=demo` → demo host header.
- No key → public keyless endpoint (rate-limited), used for the live demo
  in this repo while the Analyst key email is pending.

The key is read from `.env` (gitignored), never logged or committed. Every
quote records its source and fetch time, and the receipt stores the exact
micro-USD price used, so any verdict can be re-priced and audited later.

## Solana program

`programs/spend-gate` (Anchor):

- **Policy PDA** `["policy", owner, agent]` — budget, spent, min evidence,
  owner-approval flag, receipt counter.
- **Receipt PDA** `["receipt", policy, index]` — verdict, reason, amount in
  cents, CoinGecko micro-USD price, token hash, SHA-256 receipt hash,
  `payment_executed=false`, timestamp.
- Instructions: `initialize_policy`, `update_policy` (owner-only),
  `record_verdict` (re-derives the verdict from policy state; a caller
  cannot forge an ALLOW past the budget).

Devnet program ID and sample transactions: see `VERDICT.md`.

## Run it

```bash
npm install
npm test          # 12 gate/client tests (node:test)
npm run demo      # live CoinGecko prices + ALLOW/BLOCK/REVIEW scenarios
npm run typecheck
```

On-chain (needs Solana CLI + Anchor, devnet only):

```bash
anchor build
anchor keys sync
cargo test -p spend-gate --test litesvm   # in-process execution: ALLOW, REVIEW x4, cumulative BLOCK
# Devnet: fund the deployer at https://faucet.solana.com (RPC faucet is closed), then:
bash scripts/deploy-devnet.sh             # deploy + record verdicts on devnet
```

Copy `.env.example` to `.env` and paste the Analyst key when it arrives;
no code changes needed.

## Reuse disclosure

The gate design (distinct-evidence counting, cumulative integer-cent
budgets, owner approval, ALLOW/REVIEW/BLOCK with receipt-chained audit,
`paymentExecuted=false`) reuses Pham's earlier SpendProof/SpendGate work
(github.com/bearbaba/SpendProof, github.com/bearbaba/SpendGate). New in this
hackathon window: the Solana Anchor program (policy/receipt PDAs with
on-chain verdict re-derivation and cumulative budget enforcement), the
CoinGecko pricing integration, and the TypeScript client/demo/tests in this
repository.

## Layout

```
programs/spend-gate/   Anchor program (Rust)
src/coingecko.ts       CoinGecko REST client (key-ready)
src/gate.ts            deterministic gate + SHA-256 receipts
tests/gate.test.ts     12 unit tests incl. recorded-price fixture
tests/spend-gate.ts    Anchor localnet tests
scripts/demo.ts        live-price end-to-end demo
scripts/record-onchain.ts  devnet verdict recording
fixtures/              real CoinGecko response captured 2026-12-09
submission/            Superteam Earn submission text
VERDICT.md             verification status and evidence links
```
