// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Fixed-window rate limiting, pure and testable. The state (count + window
// start) is kept by index in the Cache API (KV only as a fallback); only the
// transition lives here. The per-client key is a truncated, salted hash of
// the IP (the salt rotates daily) — it is never tied to any event nor kept
// beyond the window's TTL. It is the only IP-derived value the Worker stores
// (/api/mirror returns the IP to the request itself, without storing it —
// ADR 0023).

/**
 * Computes the window's next state.
 *   prev — { count, windowStart } | null
 *   now  — epoch ms
 *   windowMs, max — window configuration
 * Returns { allowed, state, retryAfterSec }.
 */
export function nextState(prev, { now, windowMs, max }) {
  let count = prev?.count ?? 0;
  let windowStart = prev?.windowStart ?? now;
  if (now - windowStart >= windowMs) {
    count = 0;
    windowStart = now;
  }
  if (count >= max) {
    const retryAfterSec = Math.ceil((windowStart + windowMs - now) / 1000);
    return { allowed: false, state: { count, windowStart }, retryAfterSec };
  }
  return { allowed: true, state: { count: count + 1, windowStart }, retryAfterSec: 0 };
}

/**
 * Rate-limit identity of an IP: the IPv4 itself, or the /64 of an IPv6. An
 * IPv6 client gets at least a whole /64 (2^64 addresses) — with the full
 * address as the key, rotating the suffix gave it a fresh bucket on every
 * request and the per-client limit stopped limiting. Input that isn't a
 * recognisable IPv6 (including 'unknown') passes through unchanged.
 */
export function rateLimitIdentity(ip) {
  if (typeof ip !== 'string' || !ip.includes(':') || ip.includes('.') || !/^[0-9a-fA-F:]+$/.test(ip)) return ip ?? 'unknown';
  const halves = ip.toLowerCase().split('::');
  if (halves.length > 2) return ip;
  const head = halves[0] === '' ? [] : halves[0].split(':');
  const tail = halves.length === 2 ? (halves[1] === '' ? [] : halves[1].split(':')) : [];
  if (halves.length === 1 ? head.length !== 8 : head.length + tail.length > 7) return ip;
  const groups = halves.length === 1 ? head : [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/**
 * Truncated, salted hash of an identifier (IP) for a rate-limit key. Uses
 * WebCrypto (available in the Worker and in modern Node). The daily salt must
 * come from outside (env + date) so it rotates. Returns 16 hex chars.
 */
export async function clientHash(ip, dailySalt) {
  const data = new TextEncoder().encode(`${dailySalt}:${rateLimitIdentity(ip)}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The day's salt: a secret prefix (env RATE_SALT) + the UTC date. The date
 * component makes the salt rotate automatically at UTC midnight, which:
 *   · prevents re-identifying the same IP across days from the rate-limit
 *     key (the `rl:<route>:<hash>` key changes every day), and
 *   · resets accumulated counts cleanly.
 * Since the key includes the route (see index: `rl:${route}:${id}`), the
 * limit is per IP+route — each route has its own bucket per client.
 *
 * Rotating the SECRET (RATE_SALT), separate from the automatic daily
 * rotation: changing the secret with `wrangler secret put RATE_SALT`
 * immediately invalidates ALL accumulated rate limits (the hash no longer
 * matches). This is intentional — it's the panic button if the limiting
 * scheme is abused. Recommended cadence: WEEKLY (e.g. a Monday security
 * routine). Manual steps on the day of the real deploy (not here): generate a
 * long random string, `wrangler secret put RATE_SALT`, and schedule the
 * weekly reminder. There is no default: the caller must refuse the request
 * when the secret is missing or empty (see rateLimit in index.js).
 */
export function dailySalt(secret, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  return `${secret}:${day}`;
}
