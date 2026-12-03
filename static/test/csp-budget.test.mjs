// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashToken, withHashes, maxHashes, HASH_LEN, LINE_LIMIT } from '../src/scripts/csp-budget.js';

const csp = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  .split('\n').find((l) => l.trim().startsWith('Content-Security-Policy:')).split('Content-Security-Policy:')[1].trim();
const tok = (s) => hashToken(createHash('sha256').update(s).digest());

test('hashToken: the example vector from the CSP specification', () => {
  // CSP3 §8.3: the hash of alert('Hello, world.'); is qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng=
  assert.equal(tok("alert('Hello, world.');"), "'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='");
  assert.equal(tok('').length, HASH_LEN);
});

test('withHashes: script-src takes the even ones, style-src the odd ones; the rest untouched', () => {
  const out = withHashes("default-src 'self'; script-src 'self'; style-src 'self'", ['A', 'B', 'C']);
  assert.equal(out, "default-src 'self'; script-src 'self' A C; style-src 'self' B");
  assert.equal(withHashes(csp, []), csp);
});

test('maxHashes: with the real CSP, the limit falls exactly between n and n + 1', () => {
  const n = maxHashes(csp);
  const tokens = Array.from({ length: n + 1 }, (_, i) => tok(`bloco ${i}`));
  assert.ok(withHashes(csp, tokens.slice(0, n)).length <= LINE_LIMIT);
  assert.ok(withHashes(csp, tokens).length > LINE_LIMIT);
  assert.ok(n >= 20 && n <= 40, `"algumas dezenas": ${n}`);
  assert.equal(maxHashes('x'.repeat(LINE_LIMIT + 5)), 0);
});
