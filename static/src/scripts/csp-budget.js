// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// CSP budget (the "This site" project page) — pure logic.
// Why the site doesn't use hashes: every inline block needs its own
// 'sha256-…' in the CSP, and Cloudflare Pages only accepts _headers lines up
// to 2000 characters.

export const LINE_LIMIT = 2000;
/** "'sha256-" + 44 base64 characters + "'" */
export const HASH_LEN = 53;

/** The CSP token for a SHA-256 (bytes) — what the browser compares. */
export function hashToken(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `'sha256-${btoa(bin)}'`;
}

/**
 * The CSP with `tokens` added to script-src (the even ones) and to style-src
 * (the odd ones), as it would be with hashed inline scripts and styles.
 */
export function withHashes(csp, tokens) {
  const scripts = tokens.filter((_, i) => i % 2 === 0);
  const styles = tokens.filter((_, i) => i % 2 === 1);
  return csp.split(';').map((d) => {
    const dir = d.trim().split(/\s+/)[0];
    const add = dir === 'script-src' ? scripts : dir === 'style-src' ? styles : [];
    return add.length ? `${d.trimEnd()} ${add.join(' ')}` : d;
  }).join(';');
}

/** How many hashes fit before the limit (each costs HASH_LEN + 1 space). */
export function maxHashes(csp, limit = LINE_LIMIT) {
  return Math.max(0, Math.floor((limit - csp.length) / (HASH_LEN + 1)));
}
