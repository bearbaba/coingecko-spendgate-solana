// Same-origin price proxy for the Live Gate web app.
// Fetches USD prices from the CoinGecko public API server-side (no API key
// in the frontend, no CORS/rate-limit surprises for visitors).
const IDS = "solana,bitcoin,ethereum,usd-coin";

export default async function handler(req, res) {
  try {
    const upstream = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${IDS}&vs_currencies=usd`,
      { headers: { accept: "application/json" } }
    );
    if (!upstream.ok) {
      res.status(502).json({ error: `CoinGecko upstream HTTP ${upstream.status}` });
      return;
    }
    const data = await upstream.json();
    res.setHeader("Cache-Control", "s-maxage=30, stale-while-revalidate=60");
    res.status(200).json({ source: "coingecko-public", fetchedAt: new Date().toISOString(), prices: data });
  } catch (err) {
    res.status(502).json({ error: String(err && err.message ? err.message : err) });
  }
}
