// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck, zonesOf } from '../src/scripts/cross-check.js';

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

// Browsers disagree on how they give the list: a method (current), a getter
// (older) or nothing at all. Only Intl is replaced.
const withLocale = (Locale, run) => {
  const real = Intl.Locale;
  Intl.Locale = Locale;
  try { return run(); } finally { Intl.Locale = real; }
};

test('zonesOf: reads the list as a method or as a getter', () => {
  const asMethod = class { getTimeZones() { return PT; } };
  const asGetter = class { get timeZones() { return PT; } };
  assert.deepEqual(withLocale(asMethod, () => zonesOf('PT')), PT);
  assert.deepEqual(withLocale(asGetter, () => zonesOf('PT')), PT);
});

test('zonesOf: asks about the country it was given', () => {
  const byRegion = class { constructor(_tag, { region }) { this.timeZones = region === 'PT' ? PT : ['Asia/Tokyo']; } };
  assert.equal(withLocale(byRegion, () => crossCheck('PT', 'Europe/Lisbon')), 'agree');
  assert.equal(withLocale(byRegion, () => crossCheck('JP', 'Europe/Lisbon')), 'differ');
});

test('zonesOf: a browser without the list, or a bad country, gives an empty one', () => {
  assert.deepEqual(withLocale(class {}, () => zonesOf('PT')), []);
  assert.equal(withLocale(class {}, () => crossCheck('PT', 'Europe/Lisbon')), null);
  assert.deepEqual(zonesOf('not a country'), []);
});
