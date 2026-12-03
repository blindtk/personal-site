// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Compromised-password check through k-anonymity (Have I Been Pwned).
 * All the cryptography happens here, in the browser: the password is reduced
 * to SHA-1, only the first 5 hex characters (the "prefix") go out to the
 * Worker, and the rest of the hash is matched locally. The password never
 * leaves the machine.
 *
 * Pure logic (no DOM) so it can be tested in Node — the PwnedCheck.astro
 * component only does the wiring to the DOM and the network.
 */

/** SHA-1 of a UTF-8 string → 40 uppercase hex. WebCrypto (browser + Node). */
export async function sha1Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-1', bytes);
  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

/**
 * Splits a SHA-1 hash (40 hex) into { prefix (5), suffix (35) }, the cut the
 * HIBP range protocol uses. Returns null if it isn't a valid SHA-1.
 */
export function splitHash(hash) {
  if (typeof hash !== 'string' || !/^[0-9A-Fa-f]{40}$/.test(hash)) return null;
  const up = hash.toUpperCase();
  return { prefix: up.slice(0, 5), suffix: up.slice(5) };
}

/**
 * Looks for the suffix in the list returned by the Worker ([suffix, count])
 * and returns the breach count. 0 = not found (or a padding entry with count
 * 0). The comparison is case-insensitive to be safe.
 */
export function matchCount(suffixes, suffix) {
  if (!Array.isArray(suffixes) || typeof suffix !== 'string') return 0;
  const target = suffix.toUpperCase();
  for (const entry of suffixes) {
    if (!Array.isArray(entry)) continue;
    const [s, c] = entry;
    if (typeof s === 'string' && s.toUpperCase() === target) {
      return Number.isInteger(c) && c > 0 ? c : 0;
    }
  }
  return 0;
}

/**
 * Verdict from the body returned by the Worker. A missing, non-array or
 * empty list is NOT proof the password is clean: a real HIBP range is never
 * empty (Add-Padding fills it), so that can only be a broken response — and
 * "absent from the list" only counts as "safe" if the list is usable.
 * Returns { kind: 'unavailable' } in that case, instead of 'safe'.
 */
export function rangeVerdict(data, suffix) {
  const suffixes = data?.suffixes;
  if (!Array.isArray(suffixes) || suffixes.length === 0) return { kind: 'unavailable', received: 0, count: 0 };
  const count = matchCount(suffixes, suffix);
  return { kind: count > 0 ? 'pwned' : 'safe', received: suffixes.length, count };
}
