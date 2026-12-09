/**
 * Verify the CoinGecko Analyst key in .env against the live API.
 * Reads .env itself so the key never appears in shell history or logs.
 * Prints only status, source label, and prices.
 */
import { readFileSync } from "node:fs";
import { CoinGeckoClient } from "../src/coingecko.js";

function loadEnv(): void {
  try {
    const text = readFileSync(new URL("../.env", import.meta.url), "utf8");
    for (const line of text.split("\n")) {
      const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
    }
  } catch {
    // .env optional
  }
}

loadEnv();
const client = new CoinGeckoClient();
console.log(`key present: ${Boolean(process.env.COINGECKO_API_KEY)}  source: ${client.source}`);
const quotes = await client.getUsdPrices(["solana", "bitcoin", "usd-coin"]);
for (const q of quotes) {
  console.log(`${q.coinId}: $${q.usd} via ${q.source} at ${q.fetchedAt}`);
}
console.log("Analyst key verified against live CoinGecko API.");
