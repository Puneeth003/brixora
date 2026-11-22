// The caller's address as the host's proxy (Hostinger) saw it. A client can send any
// X-Forwarded-For, and CF-Connecting-IP too (the site is not behind Cloudflare), so only
// the proxy's own values count: X-Real-IP when it sets one, else the LAST X-Forwarded-For
// entry, which is the one the proxy appends. Used for per-IP limits and sign-in logs.

const MAX_LEN = 64;

// Internal hops (the host's own load balancers) are skipped, so a chain of proxies
// still yields the visitor and never one shared internal address.
const PRIVATE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:|::ffff:(10\.|127\.|192\.168\.))/i;

export function ipFromHeaders(h: Headers): string | null {
  const real = h.get("x-real-ip")?.trim();
  if (real && !PRIVATE.test(real)) return real.slice(0, MAX_LEN);
  const hops = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) if (!PRIVATE.test(hops[i])) return hops[i].slice(0, MAX_LEN);
  const fallback = real || hops.at(-1);
  return fallback ? fallback.slice(0, MAX_LEN) : null;
}
