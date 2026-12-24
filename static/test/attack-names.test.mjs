// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { techniqueName } from '../src/scripts/attack-names.js';

const parents = { T1110: 'Brute Force', T1595: 'Active Scanning' };

test('techniqueName: a sub-technique is not shown under its parent name alone', () => {
  assert.equal(techniqueName('T1110.001', parents), 'Brute Force: Password Guessing');
  assert.equal(techniqueName('T1110', parents), 'Brute Force');
  assert.equal(techniqueName('T1059.004', parents), 'Unix Shell');
});

test('techniqueName: unknown ids give the parent or nothing, never an inherited key', () => {
  assert.equal(techniqueName('T1595.003', parents), 'Active Scanning');
  assert.equal(techniqueName('T9999', parents), '');
  assert.equal(techniqueName('constructor', parents), '');
});
