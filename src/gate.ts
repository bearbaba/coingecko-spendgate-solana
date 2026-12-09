/**
 * Deterministic off-chain spend gate.
 *
 * Mirrors the on-chain Anchor program's verdict derivation exactly, and adds
 * the evidence-integrity analysis that happens before a verdict is recorded:
 * distinct-evidence counting (echo-chamber resistant), duplicate evidence
 * ID detection, and conflicting-evidence detection (same ID, different
 * payload hash). All money math is integer cents via BigInt — no floats.
 *
 * The gate never pays: every receipt carries paymentExecuted=false.
 */

import { createHash } from "node:crypto";
import type { PriceQuote } from "./coingecko.js";

export type Verdict = "ALLOW" | "REVIEW" | "BLOCK";

export const REASONS = {
  OK: 0,
  INSUFFICIENT_EVIDENCE: 1,
  BUDGET_EXCEEDED_CUMULATIVE: 2,
  OWNER_APPROVAL_REQUIRED: 3,
  CONFLICTING_EVIDENCE: 4,
  DUPLICATE_EVIDENCE_ID: 5,
} as const;

export interface EvidenceItem {
  /** Stable identifier for the piece of evidence (e.g. invoice id, URL). */
  evidenceId: string;
  /** SHA-256 hex of the evidence payload, as computed by the collector. */
  payloadHash: string;
}

export interface SpendRequest {
  /** CoinGecko coin id, e.g. "solana". */
  coinId: string;
  /** Token amount as a decimal string, e.g. "0.5". */
  tokenAmount: string;
  evidence: EvidenceItem[];
  ownerApproved: boolean;
  /** Free-text purpose, recorded in the receipt. */
  purpose: string;
}

export interface GatePolicy {
  /** Cumulative USD budget in integer cents. */
  budgetCents: bigint;
  /** Cumulative USD already approved, in integer cents. */
  spentCents: bigint;
  minEvidence: number;
  requireOwnerApproval: boolean;
}

export interface GateReceipt {
  verdict: Verdict;
  reasonCode: number;
  reason: string;
  coinId: string;
  tokenAmount: string;
  /** USD value of the request in integer cents. */
  amountCents: bigint;
  priceMicroUsd: bigint;
  priceSource: PriceQuote["source"];
  priceFetchedAt: string;
  distinctEvidence: number;
  duplicateEvidence: boolean;
  evidenceConflict: boolean;
  budgetCents: bigint;
  spentBeforeCents: bigint;
  spentAfterCents: bigint;
  purpose: string;
  paymentExecuted: false;
  /** SHA-256 hex over the canonical receipt fields (see canonicalReceipt). */
  receiptHash: string;
  /** SHA-256 hex of the coin id, stored on-chain as token_hash. */
  tokenHash: string;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Convert a token amount (decimal string) at a micro-USD price to integer
 * USD cents, rounding half-up at the cent boundary. BigInt throughout.
 */
export function tokenAmountToCents(tokenAmount: string, priceMicroUsd: bigint): bigint {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(tokenAmount.trim());
  if (!match) throw new Error(`Invalid token amount: ${tokenAmount}`);
  const [, whole, frac = ""] = match;
  // Scale token amount to 1e9 base units to keep precision.
  const scaled = BigInt(whole) * 1_000_000_000n + BigInt((frac + "000000000").slice(0, 9));
  // cents = scaled/1e9 * priceMicroUsd/1e6 * 100 = scaled * priceMicroUsd / 1e13
  const numerator = scaled * priceMicroUsd;
  const denominator = 10_000_000_000_000n;
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  return remainder * 2n >= denominator ? quotient + 1n : quotient;
}

export interface EvidenceAnalysis {
  distinctEvidence: number;
  duplicateEvidence: boolean;
  evidenceConflict: boolean;
}

/**
 * Count distinct evidence IDs. The same ID repeated with the same payload
 * hash is a duplicate (echo chamber); the same ID with a different payload
 * hash is a conflict. Both degrade the verdict to REVIEW.
 */
export function analyzeEvidence(evidence: EvidenceItem[]): EvidenceAnalysis {
  const byId = new Map<string, string>();
  let duplicateEvidence = false;
  let evidenceConflict = false;
  for (const item of evidence) {
    const existing = byId.get(item.evidenceId);
    if (existing === undefined) {
      byId.set(item.evidenceId, item.payloadHash);
    } else if (existing === item.payloadHash) {
      duplicateEvidence = true;
    } else {
      evidenceConflict = true;
    }
  }
  return { distinctEvidence: byId.size, duplicateEvidence, evidenceConflict };
}

const REASON_TEXT: Record<number, string> = {
  [REASONS.OK]: "OK",
  [REASONS.INSUFFICIENT_EVIDENCE]: "INSUFFICIENT_EVIDENCE",
  [REASONS.BUDGET_EXCEEDED_CUMULATIVE]: "BUDGET_EXCEEDED_CUMULATIVE",
  [REASONS.OWNER_APPROVAL_REQUIRED]: "OWNER_APPROVAL_REQUIRED",
  [REASONS.CONFLICTING_EVIDENCE]: "CONFLICTING_EVIDENCE",
  [REASONS.DUPLICATE_EVIDENCE_ID]: "DUPLICATE_EVIDENCE_ID",
};

/** Canonical string hashed into the receipt. Field order is part of the spec. */
export function canonicalReceipt(fields: {
  verdict: Verdict;
  reasonCode: number;
  coinId: string;
  tokenAmount: string;
  amountCents: bigint;
  priceMicroUsd: bigint;
  distinctEvidence: number;
  budgetCents: bigint;
  spentBeforeCents: bigint;
  purpose: string;
}): string {
  return [
    "spendgate-solana/v1",
    fields.verdict,
    String(fields.reasonCode),
    fields.coinId,
    fields.tokenAmount,
    fields.amountCents.toString(),
    fields.priceMicroUsd.toString(),
    String(fields.distinctEvidence),
    fields.budgetCents.toString(),
    fields.spentBeforeCents.toString(),
    fields.purpose,
    "paymentExecuted=false",
  ].join("|");
}

/**
 * Evaluate one spend request against a policy at a CoinGecko price.
 * Returns the receipt and the updated policy (spent advances only on ALLOW).
 */
export function evaluateSpend(
  policy: GatePolicy,
  request: SpendRequest,
  quote: PriceQuote,
): { receipt: GateReceipt; policy: GatePolicy } {
  if (quote.coinId !== request.coinId) {
    throw new Error(`Quote coin ${quote.coinId} does not match request coin ${request.coinId}`);
  }
  const amountCents = tokenAmountToCents(request.tokenAmount, quote.priceMicroUsd);
  const evidence = analyzeEvidence(request.evidence);

  let verdict: Verdict;
  let reasonCode: number;
  if (policy.spentCents + amountCents > policy.budgetCents) {
    verdict = "BLOCK";
    reasonCode = REASONS.BUDGET_EXCEEDED_CUMULATIVE;
  } else if (evidence.evidenceConflict) {
    verdict = "REVIEW";
    reasonCode = REASONS.CONFLICTING_EVIDENCE;
  } else if (evidence.duplicateEvidence) {
    verdict = "REVIEW";
    reasonCode = REASONS.DUPLICATE_EVIDENCE_ID;
  } else if (evidence.distinctEvidence < policy.minEvidence) {
    verdict = "REVIEW";
    reasonCode = REASONS.INSUFFICIENT_EVIDENCE;
  } else if (policy.requireOwnerApproval && !request.ownerApproved) {
    verdict = "REVIEW";
    reasonCode = REASONS.OWNER_APPROVAL_REQUIRED;
  } else {
    verdict = "ALLOW";
    reasonCode = REASONS.OK;
  }

  const spentAfterCents = verdict === "ALLOW" ? policy.spentCents + amountCents : policy.spentCents;
  const receiptHash = sha256Hex(
    canonicalReceipt({
      verdict,
      reasonCode,
      coinId: request.coinId,
      tokenAmount: request.tokenAmount,
      amountCents,
      priceMicroUsd: quote.priceMicroUsd,
      distinctEvidence: evidence.distinctEvidence,
      budgetCents: policy.budgetCents,
      spentBeforeCents: policy.spentCents,
      purpose: request.purpose,
    }),
  );

  const receipt: GateReceipt = {
    verdict,
    reasonCode,
    reason: REASON_TEXT[reasonCode],
    coinId: request.coinId,
    tokenAmount: request.tokenAmount,
    amountCents,
    priceMicroUsd: quote.priceMicroUsd,
    priceSource: quote.source,
    priceFetchedAt: quote.fetchedAt,
    distinctEvidence: evidence.distinctEvidence,
    duplicateEvidence: evidence.duplicateEvidence,
    evidenceConflict: evidence.evidenceConflict,
    budgetCents: policy.budgetCents,
    spentBeforeCents: policy.spentCents,
    spentAfterCents,
    purpose: request.purpose,
    paymentExecuted: false,
    receiptHash,
    tokenHash: sha256Hex(request.coinId),
  };

  return { receipt, policy: { ...policy, spentCents: spentAfterCents } };
}
