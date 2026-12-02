// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Live "curl -sI" in the Proofs (/este-site/provas/#h-headers) — pure logic.
// Takes the headers the browser got from a HEAD to the page itself and
// returns the lines to show, each checked against the
// .github/expected-headers.json contract with the same rule as the
// verify-headers workflow (checkHeaders, in request-path.js). The DOM lives
// in HeaderProof.astro.
import { checkHeaders } from './request-path.js';

/**
 * `entries`: [name, value] pairs (Headers#entries — names already lowercase,
 * in alphabetical order). Returns:
 *   lines   — one per header received, ordered by name, with `status`
 *             'ok' | 'bad' (from the contract) or null (outside the
 *             contract); at the end, one 'absent' line (value null) for each
 *             contract header that didn't arrive.
 *   present / total — how many of the contract's headers comply.
 * Entries that aren't pairs of strings are ignored; a repeated name keeps
 * the first value (Headers already joins repeats with ", ").
 */
export function headerLines(entries, contract) {
  const received = new Map();
  for (const pair of entries ?? []) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') continue;
    const name = pair[0].trim().toLowerCase();
    if (name && !received.has(name)) received.set(name, pair[1]);
  }
  const { present, total, rows } = checkHeaders((n) => received.get(n.toLowerCase()) ?? null, contract);
  const byName = new Map(rows.map((r) => [r.name.toLowerCase(), r]));
  const lines = [...received.keys()].sort().map((name) => {
    const row = byName.get(name);
    return { name, value: received.get(name), status: row ? (row.ok ? 'ok' : 'bad') : null, missing: row?.missing ?? [] };
  });
  for (const row of rows) {
    if (row.absent) lines.push({ name: row.name.toLowerCase(), value: null, status: 'absent', missing: row.missing });
  }
  return { lines, present, total };
}
