// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatNumber,
  formatCompact,
  formatBytes,
  formatPercent,
  formatVital,
  isStale,
  DATA_STALE_MS,
  agoText,
  relativeTime,
  groupBy,
  withBars,
  threatRate,
  sparkPath,
  plural,
  firewallActionClass,
  firewallActionTone,
  sumByActionClass,
  classifyDaily,
  currentCertificate,
  daysUntil,
  certProgressPct,
} from '../src/scripts/observability.js';

test('formatNumber: thousands and non-numbers', () => {
  assert.equal(formatNumber(1234567, 'en-GB'), '1,234,567');
  assert.equal(formatNumber(0, 'en-GB'), '0');
  assert.equal(formatNumber('nope'), '—');
});

test('formatBytes: base 1024 with known vectors', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1024, 'en-GB'), '1 KB');
  assert.equal(formatBytes(1536, 'en-GB'), '1.5 KB');
  assert.equal(formatBytes(1048576, 'en-GB'), '1 MB');
  assert.equal(formatBytes(-5), '0 B');
});

test('formatPercent: fraction → percentage', () => {
  assert.equal(formatPercent(0.1234), '12.3%');
  assert.equal(formatPercent(1), '100.0%');
  assert.equal(formatPercent(0), '0%');
  assert.equal(formatPercent(0.4376, 'pt-PT'), '43,8%');
  assert.equal(formatPercent(NaN), '—');
});

test('relativeTime: picks the largest unit', () => {
  const now = 1_000_000_000_000;
  assert.deepEqual(relativeTime(now - 30_000, now), { value: 30, unit: 'second' });
  assert.deepEqual(relativeTime(now - 5 * 60_000, now), { value: 5, unit: 'minute' });
  assert.deepEqual(relativeTime(now - 3 * 3600_000, now), { value: 3, unit: 'hour' });
  assert.deepEqual(relativeTime(now - 2 * 86400_000, now), { value: 2, unit: 'day' });
  // the future is treated as now (never negative)
  assert.deepEqual(relativeTime(now + 10_000, now), { value: 0, unit: 'second' });
});

test('groupBy: aggregates, sums, sorts and truncates', () => {
  const rows = [
    { country: 'PT', hits: 3 },
    { country: 'US', hits: 5 },
    { country: 'PT', hits: 2 },
    { country: '', hits: 9 },
  ];
  const out = groupBy(rows, (r) => r.country, (r) => r.hits, 2);
  // Tie (PT=5, US=5): the stable sort keeps insertion order (PT was seen
  // first), so PT comes before US.
  assert.deepEqual(out, [
    { key: 'PT', value: 5 },
    { key: 'US', value: 5 },
  ]);
  // default count (valueFn = 1)
  assert.deepEqual(groupBy(['a', 'b', 'a'], (x) => x), [
    { key: 'a', value: 2 },
    { key: 'b', value: 1 },
  ]);
  assert.deepEqual(groupBy(null, (x) => x), []);
});

test('withBars: scale relative to the maximum', () => {
  assert.deepEqual(withBars([{ value: 10 }, { value: 5 }, { value: 0 }]), [
    { value: 10, pct: 100 },
    { value: 5, pct: 50 },
    { value: 0, pct: 0 },
  ]);
  assert.deepEqual(withBars([{ value: 0 }]), [{ value: 0, pct: 0 }]);
});

test('sparkPath: line/area in a viewBox, empty degrades', () => {
  assert.deepEqual(sparkPath([]), { line: '', area: '', max: 0 });
  const sp = sparkPath([0, 10], { width: 100, height: 30, pad: 2 });
  assert.equal(sp.max, 10);
  // 2 points: x starts at pad (2) and ends at width-pad (98)
  assert.ok(sp.line.startsWith('M2.00 28.00')); // value 0 → bottom (30-2)
  assert.ok(sp.line.includes('L98.00 2.00')); // value 10 (=max) → top (pad)
  // the area closes down to the baseline
  assert.ok(sp.area.endsWith('Z'));
});

test('threatRate: clamping and defensiveness', () => {
  assert.equal(threatRate(50, 1000), 0.05);
  assert.equal(threatRate(5, 0), 0);
  assert.equal(threatRate(2000, 1000), 1);
  assert.equal(threatRate('x', 10), 0);
});

test('plural: by the rules of the language, not by n===1 by hand', () => {
  assert.equal(plural(1, { one: 'país', other: 'países' }, 'pt-PT'), 'país');
  assert.equal(plural(0, { one: 'país', other: 'países' }, 'pt-PT'), 'países');
  assert.equal(plural(2, { one: 'país', other: 'países' }, 'pt-PT'), 'países');
  assert.equal(plural(1, { one: 'country', other: 'countries' }, 'en-GB'), 'country');
  assert.equal(plural(5, { one: 'country', other: 'countries' }, 'en-GB'), 'countries');
  // with no 'one' defined, it falls back to 'other'
  assert.equal(plural(1, { other: 'x' }, 'en-GB'), 'x');
});

test('firewallActionClass: bypassed/solved count as allowed, not as challenged', () => {
  assert.equal(firewallActionClass('block'), 'blocked');
  assert.equal(firewallActionClass('drop'), 'blocked');
  assert.equal(firewallActionClass('skip'), 'allowed');
  assert.equal(firewallActionClass('allow'), 'allowed');
  assert.equal(firewallActionClass('log'), 'allowed');
  assert.equal(firewallActionClass('managed_challenge'), 'challenged');
  assert.equal(firewallActionClass('js_challenge'), 'challenged');
  assert.equal(firewallActionClass('link_maze_injected'), 'challenged');
  // order matters: "bypassed"/"solved" contain "challenge" but are passes
  assert.equal(firewallActionClass('managed_challenge_bypassed'), 'allowed');
  assert.equal(firewallActionClass('managed_challenge_non_interactive_solved'), 'allowed');
  // unknown falls back to 'allowed' (never invents an alarm)
  assert.equal(firewallActionClass('something_new'), 'allowed');
});

test('firewallActionTone: only blocked/challenged are coloured; allowed stays neutral', () => {
  assert.equal(firewallActionTone('block'), 'down');
  assert.equal(firewallActionTone('managed_challenge'), 'warn');
  assert.equal(firewallActionTone('skip'), undefined);
  assert.equal(firewallActionTone('managed_challenge_bypassed'), undefined);
});

test('sumByActionClass: sums only the rows whose class is in the list', () => {
  const rows = [
    { key: 'skip', count: 411 },
    { key: 'block', count: 39 },
    { key: 'managed_challenge', count: 21 },
    { key: 'managed_challenge_bypassed', count: 24 },
  ];
  assert.equal(sumByActionClass(rows, ['blocked', 'challenged']), 60); // 39+21
  assert.equal(sumByActionClass(rows, ['allowed']), 435); // 411+24
  assert.equal(sumByActionClass([], ['blocked']), 0);
});

test('classifyDaily: splits the raw byAction of each day into blocked/challenged/allowed', () => {
  const out = classifyDaily([
    { date: '2026-08-01', byAction: { block: 445, managed_challenge: 111, skip: 311 } },
    { date: '2026-08-02', byAction: {} },
    { date: '2026-08-03', byAction: { managed_challenge_bypassed: 444, block: 42 } },
  ]);
  assert.deepEqual(out, [
    { date: '2026-08-01', blocked: 445, challenged: 111, allowed: 311, total: 867 },
    { date: '2026-08-02', blocked: 0, challenged: 0, allowed: 0, total: 0 },
    { date: '2026-08-03', blocked: 42, challenged: 0, allowed: 444, total: 486 },
  ]);
  assert.deepEqual(classifyDaily(undefined), []);
});

test('currentCertificate: picks the valid one, for the exact domain, from an expected issuer, most recent', () => {
  const now = 1_700_000_000_000;
  const DAY = 86_400_000;
  const certs = [
    // wildcard: does not cover the exact domain in `names`
    { notBefore: now - 5 * DAY, notAfter: now + 80 * DAY, issuer: 'Let\'s Encrypt', names: ['*.danielmala.co'], expected: true },
    // expired
    { notBefore: now - 100 * DAY, notAfter: now - 10 * DAY, issuer: 'Let\'s Encrypt', names: ['danielmala.co'], expected: true },
    // unexpected issuer
    { notBefore: now - 2 * DAY, notAfter: now + 88 * DAY, issuer: 'Evil CA', names: ['danielmala.co'], expected: false },
    // valid, exact domain, expected — the older of the two valid ones
    { notBefore: now - 10 * DAY, notAfter: now + 80 * DAY, issuer: 'Google Trust Services WR1', names: ['danielmala.co'], expected: true },
    // valid, exact domain, expected — most recent notBefore: this one wins
    { notBefore: now - 1 * DAY, notAfter: now + 89 * DAY, issuer: 'Google Trust Services WE1', names: ['danielmala.co'], expected: true },
  ];
  const current = currentCertificate(certs, { domain: 'danielmala.co', now });
  assert.equal(current.issuer, 'Google Trust Services WE1');
  assert.equal(currentCertificate([], { domain: 'danielmala.co', now }), null);
  assert.equal(currentCertificate(certs, { domain: 'outro.dominio', now }), null);
});

test('daysUntil and certProgressPct: certificate countdown and progress', () => {
  const now = 1_700_000_000_000;
  const DAY = 86_400_000;
  assert.equal(daysUntil(now + 73 * DAY + 1, now), 74); // rounds up
  assert.equal(daysUntil(now - DAY, now), 0); // already passed → never negative
  assert.equal(daysUntil(now, now), 0);
  // 18% elapsed: issued 13 days ago, 73-day validity
  const notBefore = now - 13 * DAY;
  const notAfter = now + 60 * DAY;
  assert.equal(certProgressPct(notBefore, notAfter, now), 18);
  assert.equal(certProgressPct(now, now, now), 0); // span 0 does not blow up
});

test('formatPercent: a small but real rate never reads as zero', () => {
  assert.equal(formatPercent(0.0004), '<0.1%');
  assert.equal(formatPercent(0.0004, 'pt-PT'), '<0,1%');
  assert.equal(formatPercent(0.0005), '0.1%');
  assert.equal(formatPercent(0.00004, 'en-GB', 2), '<0.01%');
});

test('formatVital: a histogram edge is a bound, not a measurement', () => {
  assert.equal(formatVital('lcp', { p75: 1500 }, 'pt-PT'), '≤ 1,5 s');
  assert.equal(formatVital('inp', { p75: 200 }), '≤ 200 ms');
  assert.equal(formatVital('ttfb', { p75: 1000 }), '≤ 1 s');
  assert.equal(formatVital('cls', { p75: 0.05 }, 'pt-PT'), '≤ 0,05');
  assert.equal(formatVital('lcp', { p75: 8000, overflow: true }), '> 8 s');
  assert.equal(formatVital('cls', { p75: null }), '—');
  assert.equal(formatVital('cls', null), '—');
});

test('isStale: only past the exact limit, and never for an unknown time', () => {
  const now = 1_800_000_000_000;
  assert.equal(isStale(now - DATA_STALE_MS, now), false);
  assert.equal(isStale(now - DATA_STALE_MS - 1, now), true);
  assert.equal(isStale(undefined, now), false);
  assert.equal(isStale(null, now), false);
});

test('agoText: singular, plural and the language word order', () => {
  const now = 1_800_000_000_000;
  const pt = { ago: 'há', units: { hour: 'horas' }, unitsOne: { hour: 'hora' } };
  const en = { ago: '', units: { hour: 'hours ago' }, unitsOne: { hour: 'hour ago' } };
  assert.equal(agoText(now - 3600_000, pt, 'pt-PT', now), 'há 1 hora');
  assert.equal(agoText(now - 7200_000, pt, 'pt-PT', now), 'há 2 horas');
  assert.equal(agoText(now - 7200_000, en, 'en-GB', now), '2 hours ago');
});

test('formatCompact: only from the threshold up, in the locale\'s notation', () => {
  assert.equal(formatCompact(999_999, 'en-GB'), '999,999');
  assert.equal(formatCompact(1_000_000, 'en-GB'), '1m');
  assert.equal(formatCompact(6_913_578, 'en-GB'), '6.91m');
  assert.equal(formatCompact(6_913_578, 'pt-PT').replace(/\s/g, ' '), '6,91 M');
  assert.equal(formatCompact('nope'), '—');
});

test('sparkPath: a window of zeros has a peak of zero, and one value draws a line', () => {
  assert.equal(sparkPath([0, 0, 0]).max, 0);
  assert.equal(sparkPath([5]).line, 'M2.00 2.00 L98.00 2.00');
});
