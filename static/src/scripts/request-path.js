// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "Your request, step by step" (/este-site/) — pure logic, no DOM.
// Turns what the browser knows about the request that brought this page
// (Navigation Timing, the headers of a HEAD to the same page, the
// /api/mirror response) into facts ready to show, one per step. The drawing
// and the animation live in src/components/site/RequestPath.astro and
// request-path-anim.ts.
//
// General rule: a value that can't be validated returns null and the page
// shows "—". A number that didn't come from the request is never claimed.

const ms = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);

const PROTOCOLS = { h3: 'HTTP/3', h2: 'HTTP/2', 'http/1.1': 'HTTP/1.1', 'http/1.0': 'HTTP/1.0' };

/** `nextHopProtocol` (ALPN: "h2", "h3", "http/1.1") → "HTTP/2" etc.; unknown → null. */
export function protocolLabel(alpn) {
  return typeof alpn === 'string' ? PROTOCOLS[alpn.toLowerCase()] ?? null : null;
}

/**
 * PerformanceNavigationTiming → request phases, in whole ms.
 *
 * - `dnsMs` 0 → `dnsCached`: the system already knew the name, nothing went out to the network.
 * - `connectMs` 0 → `reused`: connection reused (or a response from cache).
 * - `tlsMs` only exists when there was a TLS handshake on this request
 *   (`secureConnectionStart` > 0).
 * - `prerendered`: the page was preloaded (speculation rules) and only
 *   activated later — the phases measure the preload, not the click.
 * - `fromCache`: came from the browser's HTTP cache (transferSize 0 with a body).
 *
 * Invalid input or inconsistent timings (end before start) → null.
 */
export function navPhases(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const n = (k) => (typeof entry[k] === 'number' ? entry[k] : NaN);
  const dnsMs = ms(n('domainLookupEnd') - n('domainLookupStart'));
  const connectMs = ms(n('connectEnd') - n('connectStart'));
  const ttfbMs = ms(n('responseStart') - n('requestStart'));
  if (dnsMs === null || connectMs === null || ttfbMs === null) return null;
  const secure = n('secureConnectionStart');
  const tlsMs = secure > 0 ? ms(n('connectEnd') - secure) : null;
  return {
    protocol: protocolLabel(entry.nextHopProtocol),
    dnsMs,
    dnsCached: dnsMs === 0,
    connectMs,
    reused: connectMs === 0,
    tlsMs,
    ttfbMs,
    prerendered: n('activationStart') > 0,
    fromCache: n('transferSize') === 0 && n('decodedBodySize') > 0,
  };
}

/**
 * `cf-ray` → IATA code of the Cloudflare data centre that answered
 * ("8f1c2a3b4d5e6f70-LIS" → "LIS"). Unexpected format → null.
 */
export function coloFromRay(ray) {
  if (typeof ray !== 'string') return null;
  const m = /^[0-9a-f]{16}-([A-Z]{3})$/.exec(ray.trim());
  return m ? m[1] : null;
}

const CACHE_STATES = new Set([
  'HIT', 'MISS', 'EXPIRED', 'STALE', 'BYPASS', 'REVALIDATED', 'UPDATING', 'DYNAMIC', 'NONE',
]);

/** `cf-cache-status` → one of the values documented by Cloudflare, or null. */
export function cacheState(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toUpperCase();
  return CACHE_STATES.has(v) ? v : null;
}

/**
 * Compares received headers with the .github/expected-headers.json contract
 * ({ name: [required substrings] }), with the same rule as the verify-headers
 * workflow (.github/scripts/check-headers.mjs): the header must exist and
 * contain each substring, case-insensitively.
 *
 * `get(name)` returns the value or null (like Headers#get).
 */
export function checkHeaders(get, contract) {
  const rows = [];
  if (typeof get !== 'function' || !contract || typeof contract !== 'object') {
    return { present: 0, total: 0, rows };
  }
  for (const [name, required] of Object.entries(contract)) {
    if (!Array.isArray(required)) continue;
    const raw = get(name);
    const value = typeof raw === 'string' ? raw.toLowerCase() : null;
    const missing = value === null
      ? [...required]
      : required.filter((part) => !value.includes(String(part).toLowerCase()));
    rows.push({ name, ok: value !== null && missing.length === 0, absent: value === null, missing });
  }
  return { present: rows.filter((r) => r.ok).length, total: rows.length, rows };
}

/**
 * Expected CAA records (`0 issue "letsencrypt.org"`, ...) → the authorities
 * that may issue certificates for the domain, without repeats, in the order
 * they appear. Only `issue`: `issuewild` repeats the same ones and `iodef` is
 * the contact, not an authority.
 */
export function caaIssuers(records) {
  const out = [];
  for (const rec of Array.isArray(records) ? records : []) {
    const m = /^\d+\s+issue\s+"([^";\s]+)/.exec(typeof rec === 'string' ? rec : '');
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

const TOKEN = /^[A-Za-z0-9._/-]{1,24}$/;

/**
 * /api/mirror response → only what the Worker step shows: TLS version, HTTP
 * protocol and data centre. The IP, the ASN and the user-agent are left out
 * on purpose (this is a reading page, not the Mirror).
 * Error document or one with no valid field → null.
 */
export function mirrorFacts(doc) {
  if (!doc || typeof doc !== 'object' || 'error' in doc) return null;
  const pick = (v) => (typeof v === 'string' && TOKEN.test(v) ? v : null);
  const facts = {
    tlsVersion: pick(doc.tlsVersion),
    httpProtocol: pick(doc.httpProtocol),
    colo: typeof doc.colo === 'string' && /^[A-Z]{3}$/.test(doc.colo) ? doc.colo : null,
  };
  return Object.values(facts).some((v) => v !== null) ? facts : null;
}
