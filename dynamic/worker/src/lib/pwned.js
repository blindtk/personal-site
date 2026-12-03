// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Breached-password checker using k-anonymity (Have I Been Pwned range
// API). The client computes the SHA-1 locally and only sends the hash's first
// 5 hex characters; the Worker relays the query to HIBP and returns the
// suffixes sharing that prefix — the final match happens in the browser. The
// password NEVER reaches the Worker, and HIBP only sees Cloudflare's egress
// IP.
//
// Like the rest of the Worker: the PARSE function (pure, testable) is
// separate from the FETCH one (network). Nothing leaves here without going
// through parseRanges' validation.

/**
 * Validates/normalises a SHA-1 hash prefix: exactly 5 hex, upper case. It is
 * the only input shape the route accepts — it can't be reused as an open
 * proxy (you can't ask anyone for anything else through it). '' if invalid.
 */
export function normalizePrefix(input) {
  return typeof input === 'string' && /^[0-9a-fA-F]{5}$/.test(input) ? input.toUpperCase() : '';
}

/**
 * Parses the range API's text response (`SUFFIX:COUNT` per line, with
 * `\r\n`) → a list of [suffix (35 hex, upper case), count (int >= 0)].
 * Malformed lines are dropped. Count-0 entries are kept (HIBP's
 * `Add-Padding` padding): keeping them evens out the response size end to
 * end; the client match only counts as "breached" if count > 0.
 */
export function parseRanges(text, limit = 2000) {
  if (typeof text !== 'string') return [];
  const out = [];
  for (const rawLine of text.split('\n')) {
    if (out.length >= limit) break;
    const line = rawLine.trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx !== 35) continue; // the suffix is always 35 hex (40 minus the 5-char prefix)
    const suffix = line.slice(0, idx);
    if (!/^[0-9A-F]{35}$/.test(suffix.toUpperCase())) continue;
    const count = Number.parseInt(line.slice(idx + 1), 10);
    if (!Number.isInteger(count) || count < 0) continue;
    out.push([suffix.toUpperCase(), count]);
  }
  return out;
}

/**
 * Maps a fetchRange failure to a fixed, non-sensitive reason code the route
 * returns next to its 502, so a failure can be told apart from the browser
 * without the Worker's logs. Only a closed set of values ever comes out:
 * never an error message, URL or stack.
 */
export function relayFailureReason(err) {
  const msg = typeof err?.message === 'string' ? err.message : '';
  const status = /^hibp_status_(\d{3})$/.exec(msg);
  if (status) return msg;
  if (msg === 'hibp_range_too_large' || msg === 'hibp_range_empty') return msg;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'hibp_timeout';
  if (err?.name === 'TypeError') return 'hibp_network_error';
  return 'hibp_fetch_failed';
}

const RANGE_URL ='https://api.pwnedpasswords.com/range/';

// Ceiling on entries accepted from an HIBP response. A real range has
// hundreds to a few thousand lines (and the corpus only grows); going past
// this ceiling is anomalous. What must NOT happen is a silent cut: the client
// reads "suffix absent" as "password not found", so a truncated list turned
// breached passwords into "safe" ones. Above the ceiling the route fails
// (502) and the client shows "unavailable".
export const MAX_RANGE_ENTRIES = 20_000;

/**
 * Fetches and parses a prefix's suffixes. `Add-Padding: true` asks HIBP to
 * inject fake entries (count 0) so the response size doesn't reveal how many
 * real hits exist. The caller is responsible for validating the prefix
 * (normalizePrefix) before getting here.
 */
export async function fetchRange(prefix, { timeoutMs = 5000 } = {}) {
  const res = await fetch(`${RANGE_URL}${prefix}`, {
    headers: {
      'user-agent': 'personal-site-worker (pwned k-anonymity check)',
      'add-padding': 'true',
    },
    signal: AbortSignal.timeout(timeoutMs),
    // A fixed, trusted destination: a redirect isn't expected, and following
    // one would take the request (and the response) away from the URL above.
    // 'manual' (like the other upstream fetches) hands the 3xx back as a
    // non-ok response => hibp_status_30x; 'error' made fetch throw a bare
    // TypeError that could not be told apart from a network failure.
    redirect: 'manual',
    cf: { cacheTtl: 86400 },
  });
  if (!res.ok) throw new Error(`hibp_status_${res.status}`);
  const entries = parseRanges(await res.text(), MAX_RANGE_ENTRIES + 1);
  if (entries.length > MAX_RANGE_ENTRIES) throw new Error('hibp_range_too_large');
  // With Add-Padding a real range is never empty: empty = a broken response,
  // which must not be cached for 24 h as if it meant "no suffix" (=> "safe").
  if (entries.length === 0) throw new Error('hibp_range_empty');
  return entries;
}
