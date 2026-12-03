// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firewallStopped, unexpectedCerts, pulseCadence } from '../src/scripts/home-proof.js';

test('firewallStopped: sums blocked and challenged, leaves out what got through', () => {
  const doc = {
    firewall7d: {
      byAction: [
        { key: 'block', count: 445 },
        { key: 'managed_challenge', count: 120 },
        // contains "challenge" but was solved: it got through, it was not stopped
        { key: 'managed_challenge_bypassed', count: 503 },
        { key: 'skip', count: 12 },
      ],
    },
  };
  assert.equal(firewallStopped(doc), 565);
});

test('firewallStopped: an empty list is a legitimate 0 (a week without events)', () => {
  assert.equal(firewallStopped({ firewall7d: { byAction: [] } }), 0);
});

test('firewallStopped: an error document or invalid count claims nothing', () => {
  for (const doc of [
    null,
    { error: 'rate_limited' },
    { firewall7d: {} },
    { firewall7d: { byAction: 'x' } },
    { firewall7d: { byAction: [{ key: 'block', count: '445' }] } },
    { firewall7d: { byAction: [{ key: 'block', count: -1 }] } },
    { firewall7d: { byAction: [{ key: 'block', count: 1.5 }] } },
    { firewall7d: { byAction: [{ key: 'block', count: NaN }] } },
    { firewall7d: { byAction: [{ count: 3 }] } },
  ]) {
    assert.equal(firewallStopped(doc), null, JSON.stringify(doc));
  }
});

test('unexpectedCerts: returns the count when certificates were observed', () => {
  assert.equal(unexpectedCerts({ summary: { total: 14, unexpected: 0 } }), 0);
  assert.equal(unexpectedCerts({ summary: { total: 14, unexpected: 2 } }), 2);
  assert.equal(unexpectedCerts({ summary: { total: 1, unexpected: 1 } }), 1);
});

test('unexpectedCerts: with no observed certificates there is no "0 unexpected"', () => {
  assert.equal(unexpectedCerts({ summary: { total: 0, unexpected: 0 } }), null);
});

test('unexpectedCerts: a missing, inconsistent or malformed summary fails closed', () => {
  for (const doc of [
    null,
    { error: 'upstream' },
    { summary: {} },
    { summary: { total: 14 } },
    { summary: { total: 14, unexpected: '0' } },
    { summary: { total: 14, unexpected: -1 } },
    { summary: { total: 2, unexpected: 3 } },
  ]) {
    assert.equal(unexpectedCerts(doc), null, JSON.stringify(doc));
  }
});

test('pulseCadence: high rate in real time, each pulse is worth N requests', () => {
  // 50 400 in 7 days = 300/h = one every 12 s → already ≥ 3 s with N = 1
  assert.deepEqual(pulseCadence(50400), { perHour: 300, eventsPerPulse: 1, speedup: 1, periodSec: 12 });
  // 604 800 in 7 days = 3600/h = one per second → N = 5 (5 s); N = 2 would give 2 s
  assert.deepEqual(pulseCadence(604800), { perHour: 3600, eventsPerPulse: 5, speedup: 1, periodSec: 5 });
});

test('pulseCadence: exact boundaries of the readability limits', () => {
  // one every exactly 15 s (240/h) is still real time, no fast-forward
  assert.deepEqual(pulseCadence(240 * 168), { perHour: 240, eventsPerPulse: 1, speedup: 1, periodSec: 15 });
  // one every exactly 3 s (1200/h) is already enough with N = 1
  assert.equal(pulseCadence(1200 * 168).eventsPerPulse, 1);
  // a little faster than 3 s needs N = 2
  assert.equal(pulseCadence(1201 * 168).eventsPerPulse, 2);
});

test('pulseCadence: low rate uses fast-forward, one request per pulse', () => {
  // 565 in 7 days ≈ 3.36/h = one every ~1070.4 s → ×100 gives 10.7 s (×50 would give 21.4 s)
  const c = pulseCadence(565);
  assert.equal(c.eventsPerPulse, 1);
  assert.equal(c.speedup, 100);
  assert.equal(c.periodSec, 10.7);
  // one every 15.01 s no longer fits in real time
  assert.equal(pulseCadence(Math.floor((3600 / 15.01) * 168)).speedup, 2);
});

test('pulseCadence: a week without events stops the trace; an invalid count claims nothing', () => {
  assert.deepEqual(pulseCadence(0), { perHour: 0, eventsPerPulse: null, speedup: null, periodSec: null });
  for (const v of [null, -1, 1.5, NaN, '565', undefined]) assert.equal(pulseCadence(v), null, String(v));
});
