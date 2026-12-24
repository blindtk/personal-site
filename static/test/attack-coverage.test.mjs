// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverageCounts } from '../src/scripts/attack-coverage.js';

test('coverageCounts: a technique under two tactics counts once, in production if either is', () => {
  const tactics = [
    { techniques: [{ id: 'T1078', level: 'exp' }, { id: 'T1190', level: 'prod' }] },
    { techniques: [{ id: 'T1078', level: 'prod' }, { id: 'T1548', level: 'exp' }] },
  ];
  assert.deepEqual(coverageCounts(tactics), { total: 3, prod: 2, exp: 1 });
});
