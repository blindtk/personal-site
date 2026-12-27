// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck } from '../src/scripts/cross-check.js';

const PT = ['Atlantic/Azores', 'Atlantic/Madeira', 'Europe/Lisbon'];

test('crossCheck: any zone of the country agrees, another one differs', () => {
  assert.equal(crossCheck('PT', 'Europe/Lisbon', PT), 'agree');
  assert.equal(crossCheck('PT', 'Atlantic/Azores', PT), 'agree');
  assert.equal(crossCheck('PT', 'America/New_York', PT), 'differ');
});

test('crossCheck: the old and new names of a zone are the same place', () => {
  assert.equal(crossCheck('IN', 'Asia/Calcutta', ['Asia/Kolkata']), 'agree');
});

test('crossCheck: says nothing when there is nothing to compare', () => {
  assert.equal(crossCheck('PT', 'UTC', PT), null);
  assert.equal(crossCheck('PT', 'Etc/GMT+1', PT), null);
  assert.equal(crossCheck('PT', 'not a zone', PT), null);
  assert.equal(crossCheck('XX', 'Europe/Lisbon', PT), null);
  assert.equal(crossCheck('T1', 'Europe/Lisbon', PT), null, 'Tor');
  assert.equal(crossCheck(undefined, 'Europe/Lisbon', PT), null);
  assert.equal(crossCheck('PT', 'Europe/Lisbon', []), null, 'a browser without the list');
});
