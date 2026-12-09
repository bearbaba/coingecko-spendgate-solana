/**
 * CoinGecko price client.
 *
 * Key handling:
 * - If COINGECKO_API_KEY is set, requests go to the authenticated host:
 *   COINGECKO_PLAN=analyst|pro  -> https://pro-api.coingecko.com/api/v3
 *                                  header x-cg-pro-api-key
 *   COINGECKO_PLAN=demo (default when a key is set)
 *                               -> https://api.coingecko.com/api/v3
 *                                  header x-cg-demo-api-key
 * - With no key, the public keyless endpoint is used (rate-limited).
 *   The hackathon Analyst key is delivered by email; drop it into .env
 *   as COINGECKO_API_KEY with COINGECKO_PLAN=analyst and no code changes
 *   are needed. The key is never logged.
 */

export interface PriceQuote {
  coinId: string;
  /** USD price as a decimal string exactly as returned by CoinGecko. */
  usd: string;
  /** USD price scaled by 1_000_000 (integer micro-USD), for on-chain use. */
  priceMicroUsd: bigint;
  /** CoinGecko `last_updated_at` (unix seconds), when present. */
  lastUpdatedAt: number | null;
  /** ISO timestamp of when this client fetched the quote. */
  fetchedAt: string;
  /** Which CoinGecko surface produced the quote. */
  source: "coingecko-pro" | "coingecko-demo" | "coingecko-public-keyless";
}

export interface CoinGeckoClientOptions {
  apiKey?: string;
  plan?: "analyst" | "pro" | "demo";
  fetchImpl?: typeof fetch;
}

const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
const PRO_BASE = "https://pro-api.coingecko.com/api/v3";

/** Convert a USD decimal (number or string) to integer micro-USD. */
export function usdToMicroUsd(usd: number | string): bigint {
  const text = typeof usd === "number" ? usd.toFixed(6) : usd;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new Error(`Invalid USD amount: ${usd}`);
  const [, sign, whole, frac = ""] = match;
  const micro = BigInt(whole) * 1_000_000n + BigInt((frac + "000000").slice(0, 6));
  return sign === "-" ? -micro : micro;
}

export class CoinGeckoClient {
  private readonly apiKey?: string;
  private readonly plan: "analyst" | "pro" | "demo";
  private readonly fetchImpl: typeof fetch;

  constructor(options: CoinGeckoClientOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.COINGECKO_API_KEY;
    this.plan =
      options.plan ??
      (process.env.COINGECKO_PLAN as "analyst" | "pro" | "demo" | undefined) ??
      "demo";
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  get source(): PriceQuote["source"] {
    if (!this.apiKey) return "coingecko-public-keyless";
    return this.plan === "demo" ? "coingecko-demo" : "coingecko-pro";
  }

  /** Fetch USD prices for one or more CoinGecko coin ids. */
  async getUsdPrices(coinIds: string[]): Promise<PriceQuote[]> {
    if (coinIds.length === 0) return [];
    const base = this.source === "coingecko-pro" ? PRO_BASE : PUBLIC_BASE;
    const url = `${base}/simple/price?ids=${coinIds.join(",")}&vs_currencies=usd&include_last_updated_at=true`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.apiKey) {
      if (this.source === "coingecko-pro") headers["x-cg-pro-api-key"] = this.apiKey;
      else headers["x-cg-demo-api-key"] = this.apiKey;
    }
    const res = await this.fetchImpl(url, { headers });
    if (!res.ok) {
      throw new Error(`CoinGecko price request failed: HTTP ${res.status}`);
    }
    const body = (await res.json()) as Record<
      string,
      { usd?: number; last_updated_at?: number }
    >;
    const fetchedAt = new Date().toISOString();
    return coinIds.map((coinId) => {
      const entry = body[coinId];
      if (!entry || typeof entry.usd !== "number") {
        throw new Error(`CoinGecko returned no USD price for ${coinId}`);
      }
      return {
        coinId,
        usd: String(entry.usd),
        priceMicroUsd: usdToMicroUsd(entry.usd),
        lastUpdatedAt: entry.last_updated_at ?? null,
        fetchedAt,
        source: this.source,
      };
    });
  }

  async getUsdPrice(coinId: string): Promise<PriceQuote> {
    const [quote] = await this.getUsdPrices([coinId]);
    return quote;
  }
}
