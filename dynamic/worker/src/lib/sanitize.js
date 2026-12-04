// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Sanitisation and normalisation of output derived from outside sources
// (feeds, upstream APIs). Pure, no dependencies — testable in Node. The
// project rule: nothing from outside reaches the client without going
// through here. The frontend still renders via textContent (never
// innerHTML), but this is the server-side defence in depth.

/**
 * Normalises an ISO-3166-1 alpha-2 country code (e.g. cf-ipcountry). Only
 * accepts exactly two A-Z letters; anything else (including Tor's 'T1',
 * forged headers, or empty values) becomes 'XX'. Defence in depth: even if
 * the header arrived tampered with (only possible outside Cloudflare), no
 * junk ever enters the buckets.
 */
export function normalizeCountry(input) {
  return typeof input === 'string' && /^[A-Za-z]{2}$/.test(input) ? input.toUpperCase() : 'XX';
}

/**
 * Normalises an ASN to a positive integer within the valid space
 * (1..4_294_967_294, 32-bit) or null. Two sources with different types:
 *   · `request.cf.asn` (the request itself, e.g. /api/mirror) — a number;
 *   · `clientAsn` from `firewallEventsAdaptive` (Cloudflare's GraphQL) — a
 *     **string** of digits.
 * Only numbers used to be accepted, so `firewallDetailBreakdown` dropped
 * ALL of the firewall's ASNs: in production, every daily `fw:<day>` snapshot
 * was stored with `byAsn: {}`, and the panel's network tables (24 h on the
 * Cloudflare tab, 7 d on Trends) never showed a row from Cloudflare. The
 * digit string is now accepted, with the same validation.
 */
export function normalizeAsn(input) {
  let value = input;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    // Digits only: an "AS32613" or "" is not a valid ASN to persist.
    if (!/^\d+$/.test(trimmed)) return null;
    value = Number.parseInt(trimmed, 10);
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  return value >= 1 && value <= 4_294_967_294 ? value : null;
}

/** Escapes the five dangerous characters in an HTML context. */
export function escapeHtml(str) {
  // `detect-replaceall-sanitization` asks for DOMPurify/sanitize-html: it
  // doesn't apply — this isn't allowlist-based HTML cleaning, it's the full
  // escape of the five characters (`&` first, so no double escaping). The
  // Worker has no DOM or third-party HTML to clean, and putting a
  // sanitisation library in the bundle would add surface, not remove it.
  // `no-replaceall` warns that `replaceAll` is missing in old browsers: this
  // file only runs in workerd (recent V8) and in the tests' Node.
  // nosemgrep: javascript.audit.detect-replaceall-sanitization, javascript.lang.correctness.no-replaceall
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Safe plain text: removes control characters and tag signs, collapses
 * whitespace and truncates. Never returns markup or malformed UTF-16.
 */
export function sanitizeText(input, maxLen = 160) {
  if (typeof input !== 'string') return '';
  const cleaned = input
    // lone surrogates (outside JSON can carry them) become U+FFFD
    .toWellFormed()
    // remove control characters (C0 + DEL + C1), including \n and \t —
    // C1 includes CSI (U+009B), which a terminal reads as ESC [
    // eslint-disable-next-line no-control-regex -- removing control characters is this regex's purpose
    .replace(/[\x00-\x1F\x7F-\x9F]/g, ' ')
    // bidi controls (LRM/RLM/ALM, embeddings/overrides, isolates): a U+202E
    // in a firewall path or user-agent visually reverses the rest of the text
    // in the panel. They are invisible, so they're removed without a space.
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    // zero-width and invisible formatting characters (ZWSP, word joiner,
    // invisible operators, BOM, soft hyphen): text that looks identical in
    // the panel but differs underneath, e.g. a user-agent dressed up as a
    // known bot. ZWNJ/ZWJ (U+200C/U+200D) stay: scripts and emoji need them.
    .replace(/[\u00AD\u200B\u2060-\u2064\uFEFF]/g, '')
    // strip tag signs as a precaution (legitimate text doesn't have them)
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  let cut = cleaned.slice(0, maxLen - 1);
  // don't split a surrogate pair (emoji and the like) in half
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}
