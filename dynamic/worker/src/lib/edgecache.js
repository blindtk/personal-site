// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Data-center-local cache (Cache API, `caches.default`) — pure in the sense
// of knowing nothing about the router: it gets the cache object as a
// parameter, so tests can pass a fake one.
//
// Why (security audit of 2026-09-25, not published): KV on the Free plan has
// ~1,000 writes/day for the WHOLE ACCOUNT, and three things spent that
// budget from anonymous requests — rate limiter state (2 puts per accepted
// request), the HIBP relay cache (1 put per new prefix, chosen by the
// client) and the short read caches. The Cache API counts against no KV
// quota: `match`/`put` are local to the data center and free. The price is
// consistency — each data center has its own copy, and an entry can be
// evicted before its max-age. It suits data that can be recomputed (caches)
// and best-effort counters (per-client rate limits, which in KV weren't
// consistent across colos either — ~60 s propagation, see ADR 0003).
//
// Keys live under /api/__cache/ on the request's own origin: a path only the
// Worker serves (route danielmala.co/api/*) and that answers 404 JSON to
// anyone requesting it from outside — Cache API entries are never served by
// the CDN to normal requests, but this way they can't collide with a Pages
// page even by mistake.

/** The data center's cache, or null outside the Cloudflare runtime (Node, tests). */
export function edgeCache() {
  return globalThis.caches?.default ?? null;
}

/**
 * Key URL of an entry, on the request's host. Scheme and port are fixed
 * (https, 443): the Cache API keys on the full URL, so deriving them from the
 * request let `https://host:8443/…` (or `http://`, if it reached the Worker)
 * have a rate-limit bucket and cache of its own — multiplying the per-client
 * limit by the number of HTTPS ports the zone serves.
 */
export function edgeKey(requestUrl, key) {
  const { hostname } = new URL(requestUrl);
  return new URL(`https://${hostname}/api/__cache/${encodeURIComponent(key)}`).href;
}

/** Reads a JSON entry; null if it doesn't exist or the body isn't valid JSON. */
export async function edgeGetJSON(cache, url) {
  const res = await cache.match(url);
  if (!res) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** Stores `value` as JSON for `ttlSec` seconds (minimum 1). */
export async function edgePutJSON(cache, url, value, ttlSec) {
  const maxAge = Math.max(1, Math.ceil(ttlSec));
  await cache.put(url, new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
  }));
}
