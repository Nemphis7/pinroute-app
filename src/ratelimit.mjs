// Requests per minute, counted in memory on this server: per signed-in account, and per network address for requests
// that come without a valid sign-in. A flood guard, not a quota: the daily limits on searches live in the store.
// Claude's requests for many travellers can share one address, so the address limit is far above one person's use.
export function makeLimiter({ limit, windowMs = 60_000, now = () => Date.now() }) {
  let start = now(), counts = new Map();
  // weight: how many requests this one counts as (a JSON-RPC array counts once for each message in it)
  return (key, weight = 1) => {
    const t = now();
    if (t - start >= windowMs) { start = t; counts = new Map(); }
    const n = (counts.get(key) || 0) + weight;
    counts.set(key, n);
    return n <= limit ? 0 : Math.max(1, Math.ceil((start + windowMs - t) / 1000));   // seconds to wait, or 0
  };
}

export const limits = (env = process.env) => ({
  account: Number(env.RATE_LIMIT_PER_MINUTE) || 300,
  address: Number(env.RATE_LIMIT_ADDRESS_PER_MINUTE) || 3000,
});
