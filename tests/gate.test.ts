import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CoinGeckoClient, usdToMicroUsd, type PriceQuote } from "../src/coingecko.js";
import {
  analyzeEvidence,
  evaluateSpend,
  sha256Hex,
  tokenAmountToCents,
  REASONS,
  type GatePolicy,
  type SpendRequest,
} from "../src/gate.js";

// Real CoinGecko response captured 2026-12-09 (fixtures/coingecko-price-2026-12-09.json).
const fixture = JSON.parse(
  readFileSync(new URL("../fixtures/coingecko-price-2026-12-09.json", import.meta.url), "utf8"),
) as Record<string, { usd: number; last_updated_at: number }>;

function quoteFromFixture(coinId: string): PriceQuote {
  const entry = fixture[coinId];
  return {
    coinId,
    usd: String(entry.usd),
    priceMicroUsd: usdToMicroUsd(entry.usd),
    lastUpdatedAt: entry.last_updated_at,
    fetchedAt: "2026-12-09T15:07:00.000Z",
    source: "coingecko-public-keyless",
  };
}

const ev = (id: string, payload: string) => ({ evidenceId: id, payloadHash: sha256Hex(payload) });

const basePolicy: GatePolicy = {
  budgetCents: 10_000n, // $100.00
  spentCents: 0n,
  minEvidence: 2,
  requireOwnerApproval: true,
};

function request(overrides: Partial<SpendRequest> = {}): SpendRequest {
  return {
    coinId: "solana",
    tokenAmount: "0.5",
    evidence: [ev("invoice-1", "a"), ev("quote-1", "b")],
    ownerApproved: true,
    purpose: "pay API credits",
    ...overrides,
  };
}

test("usdToMicroUsd converts exactly", () => {
  assert.equal(usdToMicroUsd(62.86), 62_860_000n);
  assert.equal(usdToMicroUsd("0.999914"), 999_914n);
  assert.equal(usdToMicroUsd("50528"), 50_528_000_000n);
});

test("tokenAmountToCents uses integer math at the captured SOL price", () => {
  // 0.5 SOL * $62.86 = $31.43 -> 3143 cents
  assert.equal(tokenAmountToCents("0.5", 62_860_000n), 3143n);
  // 1 USDC at $0.999914 -> 100 cents (99.9914 rounds half-up)
  assert.equal(tokenAmountToCents("1", 999_914n), 100n);
  // 0.0001 BTC at $50,528 = $5.0528 -> 505 cents
  assert.equal(tokenAmountToCents("0.0001", 50_528_000_000n), 505n);
});

test("ALLOW: sufficient distinct evidence, approved, within budget", () => {
  const { receipt, policy } = evaluateSpend(basePolicy, request(), quoteFromFixture("solana"));
  assert.equal(receipt.verdict, "ALLOW");
  assert.equal(receipt.reasonCode, REASONS.OK);
  assert.equal(receipt.amountCents, 3143n);
  assert.equal(receipt.paymentExecuted, false);
  assert.equal(policy.spentCents, 3143n);
  assert.match(receipt.receiptHash, /^[0-9a-f]{64}$/);
});

test("BLOCK: cumulative split payments cannot evade the budget", () => {
  let policy = basePolicy;
  // Three $31.43 spends fit in $100; the fourth breaches cumulatively.
  for (let i = 0; i < 3; i++) {
    const out = evaluateSpend(policy, request(), quoteFromFixture("solana"));
    assert.equal(out.receipt.verdict, "ALLOW");
    policy = out.policy;
  }
  assert.equal(policy.spentCents, 9429n);
  const fourth = evaluateSpend(policy, request(), quoteFromFixture("solana"));
  assert.equal(fourth.receipt.verdict, "BLOCK");
  assert.equal(fourth.receipt.reasonCode, REASONS.BUDGET_EXCEEDED_CUMULATIVE);
  assert.equal(fourth.policy.spentCents, 9429n, "BLOCK must not advance spent");
});

test("REVIEW: echo-chamber duplicates do not count as distinct evidence", () => {
  const dup = request({ evidence: [ev("invoice-1", "a"), ev("invoice-1", "a")] });
  const { receipt } = evaluateSpend(basePolicy, dup, quoteFromFixture("solana"));
  assert.equal(receipt.verdict, "REVIEW");
  assert.equal(receipt.reasonCode, REASONS.DUPLICATE_EVIDENCE_ID);
  assert.equal(receipt.distinctEvidence, 1);
});

test("REVIEW: same evidence ID with different payload is a conflict", () => {
  const conflict = request({ evidence: [ev("invoice-1", "a"), ev("invoice-1", "tampered")] });
  const { receipt } = evaluateSpend(basePolicy, conflict, quoteFromFixture("solana"));
  assert.equal(receipt.verdict, "REVIEW");
  assert.equal(receipt.reasonCode, REASONS.CONFLICTING_EVIDENCE);
});

test("REVIEW: below minimum distinct evidence", () => {
  const thin = request({ evidence: [ev("invoice-1", "a")] });
  const { receipt } = evaluateSpend(basePolicy, thin, quoteFromFixture("solana"));
  assert.equal(receipt.verdict, "REVIEW");
  assert.equal(receipt.reasonCode, REASONS.INSUFFICIENT_EVIDENCE);
});

test("REVIEW: owner approval required but not granted", () => {
  const { receipt } = evaluateSpend(
    basePolicy,
    request({ ownerApproved: false }),
    quoteFromFixture("solana"),
  );
  assert.equal(receipt.verdict, "REVIEW");
  assert.equal(receipt.reasonCode, REASONS.OWNER_APPROVAL_REQUIRED);
});

test("analyzeEvidence counts distinct IDs only", () => {
  const analysis = analyzeEvidence([ev("a", "1"), ev("b", "2"), ev("a", "1"), ev("c", "3")]);
  assert.equal(analysis.distinctEvidence, 3);
  assert.equal(analysis.duplicateEvidence, true);
  assert.equal(analysis.evidenceConflict, false);
});

test("receipt hash is deterministic and sensitive to verdict inputs", () => {
  const a = evaluateSpend(basePolicy, request(), quoteFromFixture("solana")).receipt;
  const b = evaluateSpend(basePolicy, request(), quoteFromFixture("solana")).receipt;
  assert.equal(a.receiptHash, b.receiptHash);
  const c = evaluateSpend(basePolicy, request({ purpose: "other" }), quoteFromFixture("solana")).receipt;
  assert.notEqual(a.receiptHash, c.receiptHash);
});

test("CoinGecko client parses a recorded response and labels its source", async () => {
  const client = new CoinGeckoClient({
    fetchImpl: async () =>
      new Response(JSON.stringify(fixture), { status: 200, headers: { "content-type": "application/json" } }),
  });
  const quote = await client.getUsdPrice("solana");
  assert.equal(quote.priceMicroUsd, 62_860_000n);
  assert.equal(quote.source, "coingecko-public-keyless");
  assert.equal(quote.lastUpdatedAt, fixture.solana.last_updated_at);
});

test("CoinGecko client uses the pro host and header when an Analyst key is set", async () => {
  let seenUrl = "";
  let seenHeaders: Record<string, string> = {};
  const client = new CoinGeckoClient({
    apiKey: "test-key-not-real",
    plan: "analyst",
    fetchImpl: async (url, init) => {
      seenUrl = String(url);
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(JSON.stringify(fixture), { status: 200 });
    },
  });
  const quote = await client.getUsdPrice("bitcoin");
  assert.match(seenUrl, /^https:\/\/pro-api\.coingecko\.com\/api\/v3\/simple\/price/);
  assert.equal(seenHeaders["x-cg-pro-api-key"], "test-key-not-real");
  assert.equal(quote.source, "coingecko-pro");
});
