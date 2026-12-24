// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certStatus, splitCerts } from '../src/scripts/certs.js';

const kind = (item, iso) => certStatus(item, new Date(iso))?.kind;

test('certStatus: valid through the whole expiry day, expired from the next midnight', () => {
  const it = { expires: '2026-09-29' };
  assert.equal(kind(it, '2026-09-29T23:59:59.999Z'), 'valid');
  assert.equal(kind(it, '2026-09-30T00:00:00.000Z'), 'expired');
});

test('certStatus: an unreadable expiry date is never shown as in force', () => {
  assert.equal(kind({ expires: '2026-13-40' }, '2026-01-01T00:00:00Z'), 'expired');
});

test('certStatus: the expiry date wins over the issue date; no dates, no status', () => {
  assert.deepEqual(certStatus({ issued: '2022-06-01', expires: '2023-06-01' }, new Date('2026-01-01')), { kind: 'expired', date: '2023-06-01' });
  assert.deepEqual(certStatus({ issued: '2022-06-01' }, new Date('2026-01-01')), { kind: 'issued', date: '2022-06-01' });
  assert.equal(certStatus({}, new Date('2026-01-01')), null);
});

test('splitCerts: training never lands among the certifications, even with a badge', () => {
  const items = [
    { name: 'badge', group: 'product', issued: '2024-01-01' },
    { name: 'old badge', group: 'nse', expires: '2025-01-01' },
    { name: 'no badge', group: 'vendor', verified: false },
    { name: 'course', group: 'sans', verified: false },
    { name: 'course with badge', group: 'sans', issued: '2024-01-01' },
  ];
  const out = splitCerts({ items, training: ['sans'] }, new Date('2026-01-01'));
  assert.deepEqual(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.map((i) => i.name)])), {
    current: ['badge'], expired: ['old badge'], others: ['no badge'], training: ['course', 'course with badge'],
  });
});
