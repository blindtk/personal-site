// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shuffle, streaks, parseBest, loadBest, saveBest } from '../src/scripts/game-kit.js';

test('shuffle: is a permutation, leaves the original untouched and uses the rng', () => {
  const src = [1, 2, 3, 4, 5];
  assert.deepEqual([...shuffle(src, () => 0.999999)].sort(), src);
  assert.deepEqual(src, [1, 2, 3, 4, 5]);
  assert.notDeepEqual(shuffle(src, () => 0), src);
});

test('streaks: a miss ends the running streak but not the best one', () => {
  assert.deepEqual(streaks([]), { now: 0, best: 0 });
  assert.deepEqual(streaks([true, true, true, false, true]), { now: 1, best: 3 });
  assert.deepEqual(streaks([true, false]), { now: 0, best: 1 });
});

test('parseBest: only accepts an integer 0..max; junk in localStorage becomes null', () => {
  assert.equal(parseBest('0', 10), 0);
  assert.equal(parseBest('7', 10), 7);
  assert.equal(parseBest('10', 10), 10);
  for (const bad of ['11', '-1', '7.5', ' 7', '7 ', '1e1', 'NaN', 'Infinity', '0x7', '', '9999', '{"a":1}', null, undefined, 7]) {
    assert.equal(parseBest(bad, 10), null, String(bad));
  }
  assert.equal(parseBest('2880'), 2880, 'no max: any reasonable integer');
});

test('loadBest/saveBest: stores only records, the first counts, and tolerates a throwing storage', () => {
  const mem = new Map();
  const ok = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(loadBest(ok, 'k'), null);
  assert.deepEqual(saveBest(ok, 'k', 0), { previous: null, record: true, best: 0 }, '0 on the 1st game is kept too');
  assert.deepEqual(saveBest(ok, 'k', 80), { previous: 0, record: true, best: 80 });
  assert.equal(saveBest(ok, 'k', 80).record, false, 'a tie is not a record');
  assert.deepEqual(saveBest(ok, 'k', 40), { previous: 80, record: false, best: 80 });
  assert.equal(loadBest(ok, 'k'), 80);
  assert.equal(loadBest(ok, 'outra'), null, 'per-game keys do not mix');
  mem.set('k', '99');
  assert.equal(loadBest(ok, 'k', 10), null, 'above the game maximum is junk');

  const boom = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceeded'); } };
  assert.equal(loadBest(boom, 'k'), null);
  assert.equal(loadBest(null, 'k'), null, 'no localStorage at all');
  assert.deepEqual(saveBest(boom, 'k', 50), { previous: null, record: false, best: null }, 'write failed: nothing stored');
  const readOnly = { getItem: () => '20', setItem() { throw new Error('QuotaExceeded'); } };
  assert.deepEqual(saveBest(readOnly, 'k', 50), { previous: 20, record: false, best: 20 });
});
