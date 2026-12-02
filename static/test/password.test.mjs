// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPool, entropyBits, strengthKey, generatePassword, CHARSETS } from '../src/scripts/password.js';

test('buildPool: concatenates the requested charsets, in lower/upper/digits/symbols order', () => {
  assert.equal(buildPool({}), '');
  assert.equal(buildPool({ lower: true }), CHARSETS.lower);
  assert.equal(buildPool({ lower: true, digits: true }), CHARSETS.lower + CHARSETS.digits);
  assert.equal(
    buildPool({ lower: true, upper: true, digits: true, symbols: true }),
    CHARSETS.lower + CHARSETS.upper + CHARSETS.digits + CHARSETS.symbols,
  );
});

test('buildPool: noAmbiguous removes the ambiguous characters from any active charset', () => {
  const pool = buildPool({ lower: true, upper: true, digits: true, symbols: true, noAmbiguous: true });
  for (const c of "l1IO0o|`'\"") {
    assert.equal(pool.includes(c), false, `"${c}" devia ter sido removido`);
  }
  // non-ambiguous characters are still present
  assert.ok(pool.includes('a'));
  assert.ok(pool.includes('Z'));
  assert.ok(pool.includes('9'));
});

test('entropyBits: length × log2(poolSize), rounded', () => {
  assert.equal(entropyBits(26, 8), 38); // 8 * log2(26) ≈ 37.60
  assert.equal(entropyBits(94, 20), 131); // 20 * log2(94) ≈ 131.15
  assert.equal(entropyBits(1, 10), 0); // 1-symbol pool: zero entropy
  assert.equal(entropyBits(0, 10), 0);
});

test('strengthKey: exact rating boundaries', () => {
  assert.equal(strengthKey(44), 'weak');
  assert.equal(strengthKey(45), 'ok');
  assert.equal(strengthKey(69), 'ok');
  assert.equal(strengthKey(70), 'strong');
  assert.equal(strengthKey(99), 'strong');
  assert.equal(strengthKey(100), 'excellent');
});

test('generatePassword: exact length and only characters from the pool (CSPRNG)', () => {
  const pool = CHARSETS.lower + CHARSETS.digits;
  const pw = generatePassword(pool, 32);
  assert.equal(pw.length, 32);
  assert.ok([...pw].every((c) => pool.includes(c)));
});

test('generatePassword: a single-character pool is deterministic', () => {
  assert.equal(generatePassword('x', 10), 'xxxxxxxxxx');
});
