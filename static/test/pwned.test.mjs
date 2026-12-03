// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha1Hex, splitHash, matchCount, rangeVerdict } from '../src/scripts/pwned.js';

// Known SHA-1 test vectors (checked against Node's crypto.createHash): ""
// and "abc" are the official FIPS 180 vectors; "password" is the classic
// example used in HIBP's own demos.
test('sha1Hex: known test vectors, 40 uppercase hex', async () => {
  assert.equal(await sha1Hex(''), 'DA39A3EE5E6B4B0D3255BFEF95601890AFD80709');
  assert.equal(await sha1Hex('abc'), 'A9993E364706816ABA3E25717850C26C9CD0D89D');
  assert.equal(await sha1Hex('password'), '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8');
});

test('splitHash: cuts into a 5 prefix + 35 suffix (HIBP range protocol)', () => {
  const hash = '5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8';
  const split = splitHash(hash);
  assert.equal(split.prefix, '5BAA6');
  assert.equal(split.suffix, '1E4C9B93F3F0682250B6CF8331B7EE68FD8');
  assert.equal(split.prefix.length, 5);
  assert.equal(split.suffix.length, 35);
  // normalises to uppercase even with lowercase input
  assert.deepEqual(splitHash(hash.toLowerCase()), split);
});

test('splitHash: rejects anything that is not exactly 40 hex', () => {
  assert.equal(splitHash('abc'), null);
  assert.equal(splitHash('g'.repeat(40)), null); // 'g' is not hex
  assert.equal(splitHash(''), null);
  assert.equal(splitHash(null), null);
});

test('matchCount: finds the suffix (case-insensitive) and returns the count', () => {
  const suffixes = [['1E4C9B93F3F0682250B6CF8331B7EE68FD8', 9545824], ['OUTRO', 3]];
  assert.equal(matchCount(suffixes, '1E4C9B93F3F0682250B6CF8331B7EE68FD8'), 9545824);
  assert.equal(matchCount(suffixes, '1e4c9b93f3f0682250b6cf8331b7ee68fd8'), 9545824); // case-insensitive
  assert.equal(matchCount(suffixes, 'outro'), 3);
});

test('matchCount: not found or an invalid count returns 0', () => {
  assert.equal(matchCount([['AAAA', 5]], 'BBBB'), 0);
  assert.equal(matchCount([['AAAA', 0]], 'AAAA'), 0); // padding entry, count 0
  assert.equal(matchCount([['AAAA', -1]], 'AAAA'), 0); // negative is invalid
  assert.equal(matchCount(null, 'AAAA'), 0);
  assert.equal(matchCount([], 'AAAA'), 0);
});

test('rangeVerdict: a missing, invalid or empty list is "unavailable", never "safe"', () => {
  for (const data of [null, undefined, {}, { suffixes: null }, { suffixes: 'x' }, { suffixes: [] }]) {
    assert.equal(rangeVerdict(data, 'AAAA').kind, 'unavailable', JSON.stringify(data));
  }
});

test('rangeVerdict: pwned only with count > 0; padding (0) and absence give safe', () => {
  assert.deepEqual(rangeVerdict({ suffixes: [['AAAA', 7], ['BBBB', 0]] }, 'aaaa'), { kind: 'pwned', received: 2, count: 7 });
  assert.equal(rangeVerdict({ suffixes: [['AAAA', 7], ['BBBB', 0]] }, 'BBBB').kind, 'safe');
  assert.equal(rangeVerdict({ suffixes: [['AAAA', 7]] }, 'CCCC').kind, 'safe');
});
