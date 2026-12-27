// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bitsOf, changedBits } from '../src/scripts/hash-bits.js';

test('bitsOf: most significant bit first, in either case', () => {
  assert.deepEqual(bitsOf('8f'), [1, 0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual(bitsOf('8F'), bitsOf('8f'));
});

test('changedBits: points at the bits that differ, and only compares equal sizes', () => {
  assert.deepEqual(changedBits('00', '81'), [0, 7]);
  assert.deepEqual(changedBits('ab', 'ab'), []);
  assert.deepEqual(changedBits('', 'ab'), [], 'no digest before the first one');
});

test('changedBits: one letter changes about half of a SHA-256', () => {
  const sha = (s) => createHash('sha256').update(s).digest('hex');
  const n = changedBits(sha('hello world'), sha('hello worle')).length;
  assert.ok(n > 96 && n < 160, String(n));
});
