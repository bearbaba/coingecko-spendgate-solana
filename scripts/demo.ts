/**
 * End-to-end demo: fetch live CoinGecko prices and run the gate through
 * ALLOW / split-payment BLOCK / evidence REVIEW scenarios.
 *
 * Prices are live from CoinGecko (Analyst key via .env when present,
 * public keyless endpoint otherwise). If the network call fails, the
 * recorded 2026-12-09 fixture is used and labeled as recorded.
 *
 * Run: npm run demo
 */

import { readFileSync } from "node:fs";
import { CoinGeckoClient, usdToMicroUsd, type PriceQuote } from "../src/coingecko.js";
import { evaluateSpend, sha256Hex, type GatePolicy, type GateReceipt, type SpendRequest } from "../src/gate.js";

const ev = (id: string, payload: string) => ({ evidenceId: id, payloadHash: sha256Hex(payload) });

async function loadQuotes(): Promise<Map<string, PriceQuote>> {
  const client = new CoinGeckoClient();
  try {
    const quotes = await client.getUsdPrices(["solana", "usd-coin"]);
    console.log(`Live CoinGecko prices via ${client.source}:`);
    for (const q of quotes) console.log(`  ${q.coinId}: $${q.usd} (fetched ${q.fetchedAt})`);
    return new Map(quotes.map((q) => [q.coinId, q]));
  } catch (err) {
    console.log(`Live fetch failed (${(err as Error).message}); using recorded 2026-12-09 fixture.`);
    const fixture = JSON.parse(
      readFileSync(new URL("../fixtures/coingecko-price-2026-12-09.json", import.meta.url), "utf8"),
    ) as Record<string, { usd: number; last_updated_at: number }>;
    const map = new Map<string, PriceQuote>();
    for (const [coinId, entry] of Object.entries(fixture)) {
      map.set(coinId, {
        coinId,
        usd: String(entry.usd),
        priceMicroUsd: usdToMicroUsd(entry.usd),
        lastUpdatedAt: entry.last_updated_at,
        fetchedAt: "2026-12-09T15:07:00.000Z (recorded)",
        source: "coingecko-public-keyless",
      });
    }
    return map;
  }
}

function show(label: string, receipt: GateReceipt): void {
  console.log(
    `\n${label}\n  verdict=${receipt.verdict} reason=${receipt.reason} amount=$${(Number(receipt.amountCents) / 100).toFixed(2)}` +
      ` distinctEvidence=${receipt.distinctEvidence} spentAfter=$${(Number(receipt.spentAfterCents) / 100).toFixed(2)}` +
      `\n  receipt=${receipt.receiptHash.slice(0, 16)}… paymentExecuted=${receipt.paymentExecuted}`,
  );
}

async function main(): Promise<void> {
  const quotes = await loadQuotes();
  const sol = quotes.get("solana")!;
  let policy: GatePolicy = {
    budgetCents: 10_000n, // $100.00 cumulative budget
    spentCents: 0n,
    minEvidence: 2,
    requireOwnerApproval: true,
  };
  console.log(`\nPolicy: budget $100.00 cumulative, min 2 distinct evidence, owner approval required.`);

  const spend = (overrides: Partial<SpendRequest> = {}): SpendRequest => ({
    coinId: "solana",
    tokenAmount: "0.5",
    evidence: [ev("invoice-2026-121", "invoice body"), ev("vendor-quote-9", "quote body")],
    ownerApproved: true,
    purpose: "pay API credits",
    ...overrides,
  });

  // 1) Normal approved spend -> ALLOW
  let out = evaluateSpend(policy, spend(), sol);
  show("1) Approved 0.5 SOL spend with 2 distinct evidence", out.receipt);
  policy = out.policy;

  // 2) Split payments: repeat until the cumulative budget bites -> BLOCK
  for (let i = 2; i <= 4; i++) {
    out = evaluateSpend(policy, spend(), sol);
    show(`${i}) Repeat 0.5 SOL spend (split-payment probe)`, out.receipt);
    policy = out.policy;
  }

  // 3) Echo chamber: same evidence ID twice -> REVIEW
  out = evaluateSpend(
    { ...policy, spentCents: 0n },
    spend({ evidence: [ev("invoice-2026-121", "invoice body"), ev("invoice-2026-121", "invoice body")] }),
    sol,
  );
  show("5) Same evidence submitted twice (echo chamber)", out.receipt);

  // 4) Conflicting evidence payloads -> REVIEW
  out = evaluateSpend(
    { ...policy, spentCents: 0n },
    spend({ evidence: [ev("invoice-2026-121", "invoice body"), ev("invoice-2026-121", "tampered body")] }),
    sol,
  );
  show("6) Conflicting payloads under one evidence ID", out.receipt);

  // 5) No owner approval -> REVIEW
  out = evaluateSpend({ ...policy, spentCents: 0n }, spend({ ownerApproved: false }), sol);
  show("7) Owner approval missing", out.receipt);

  console.log("\nAll receipts carry paymentExecuted=false: the gate decides, humans pay.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
