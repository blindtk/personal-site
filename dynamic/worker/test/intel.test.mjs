// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Tests for the external honeypot summary (lib/intel.js + the /api/intel
// route + the cron), with no network: only fetch, KV and the clock are
// mocked. The sample in fixtures/intel/ is the real history.json published by
// the sensor on 2026-11-14 (per-day aggregates only; CC0 licence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  summarizeHistory, fetchIntelSummary, INTEL_URL, INTEL_MAX_AGE_MS, INTEL_MAX_TECHNIQUES,
} from '../src/lib/intel.js';
import worker from '../src/index.js';

const HISTORY = readFileSync(new URL('./fixtures/intel/history-2026-11-14.json', import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-14T13:00:00Z');
const DAY = 86_400_000;
const day = (d, extra = {}) => ({ day: d, addresses: 100, ...extra });

async function withFetch(impl, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}
const jsonRes = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

function fakeKV() {
  const store = new Map();
  const opts = new Map();
  return {
    store,
    opts,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value, o) { store.set(key, value); opts.set(key, o); },
    async delete(key) { store.delete(key); },
  };
}
const fakeRequest = (path) => ({ url: `https://danielmala.co${path}`, method: 'GET', headers: { get: () => null }, cf: {} });
async function run(fn) {
  const tasks = [];
  const out = await fn({ waitUntil: (p) => tasks.push(p) });
  await Promise.allSettled(tasks);
  return out;
}

// ---------- summarizeHistory ----------

test('real history.json: last day, 7-day sessions and techniques by count', () => {
  const s = summarizeHistory(JSON.parse(HISTORY), NOW);
  assert.equal(s.ok, true);
  assert.equal(s.day, '2026-11-14');
  assert.equal(s.addresses, 13185);
  assert.equal(s.addressesNotScanners, 9668);
  assert.equal(s.credentialPairs, 3908);
  assert.equal(s.artifacts, 83);
  assert.deepEqual(s.techniques.slice(0, 3), [
    { id: 'T1595.002', count: 8003 },
    { id: 'T1078', count: 1212 },
    { id: 'T1059.004', count: 631 },
  ]);
  assert.equal(s.techniques.length, INTEL_MAX_TECHNIQUES);
  assert.deepEqual(s.campaigns, ['bashlite', 'komari', 'mirai', 'outlaw', 'panchan', 'redtail']);
  // 10 days in the archive: only the last 7 (08 to 14) count for the window
  assert.equal(s.sessionDays, 7);
  assert.equal(s.deltaDays, 6);
});

test('7-day window: the day exactly 7 days before the last one is left out', () => {
  const doc = {
    days: [
      day('2026-11-07', { sessions_started: 1000, addresses: 10 }),
      day('2026-11-08', { sessions_started: 5, addresses: 40 }),
      day('2026-11-14', { sessions_started: 7, addresses: 100 }),
    ],
  };
  const s = summarizeHistory(doc, NOW);
  assert.equal(s.sessions7d, 12);
  assert.equal(s.addressesDelta, 60);
  assert.equal(s.deltaDays, 6);
});

test('sessions: old rows without sessions_started do not count as 0', () => {
  const s = summarizeHistory({ days: [day('2026-11-13'), day('2026-11-14')] }, NOW);
  assert.equal(s.sessions7d, null);
  assert.equal(s.sessionDays, 0);
});

test('a single day: no made-up change', () => {
  const s = summarizeHistory({ days: [day('2026-11-14')] }, NOW);
  assert.equal(s.addressesDelta, null);
});

test('freshness: the last day is valid until 3 days after it starts, not one ms more', () => {
  const doc = { days: [day('2026-11-14')] };
  const limit = Date.parse('2026-11-14T00:00:00Z') + INTEL_MAX_AGE_MS + DAY;
  assert.equal(summarizeHistory(doc, limit).ok, true);
  assert.deepEqual(summarizeHistory(doc, limit + 1), { ok: false, error: 'stale' });
});

test('a day in the future (sensor clock ahead) is not published', () => {
  const doc = { days: [day('2026-11-15')] };
  assert.deepEqual(summarizeHistory(doc, NOW), { ok: false, error: 'future_day' });
  // at exactly UTC midnight the day has already started
  assert.equal(summarizeHistory(doc, Date.parse('2026-11-15T00:00:00Z')).ok, true);
});

test('error document, empty, or without an address count: no summary', () => {
  for (const doc of [null, 'x', {}, { days: 'x' }, { days: [] }, { days: [{ day: '14/11/2026', addresses: 1 }] }, { days: [{ day: '2026-02-31', addresses: 1 }] }]) {
    assert.deepEqual(summarizeHistory(doc, NOW), { ok: false, error: 'no_days' }, JSON.stringify(doc));
  }
  for (const addresses of [undefined, -1, 1.5, '13185', null]) {
    assert.deepEqual(summarizeHistory({ days: [{ day: '2026-11-14', addresses }] }, NOW), { ok: false, error: 'bad_addresses' });
  }
});

test('techniques and campaigns: only ATT&CK ids and slugs pass — an address never leaves', () => {
  const doc = {
    days: [day('2026-11-14', {
      techniques: { T1110: 5, 'T1110.001': 9, 't1110': 3, 'T11': 4, '203.0.113.7': 99, T1059: '7', T1105: 0, T1082: -2 },
      campaigns: ['mirai', 'mirai', '203.0.113.7', 'Mirai', '<script>', 'red-tail', 42, 'a'.repeat(33)],
    })],
  };
  const s = summarizeHistory(doc, NOW);
  assert.deepEqual(s.techniques, [{ id: 'T1110.001', count: 9 }, { id: 'T1110', count: 5 }]);
  assert.deepEqual(s.campaigns, ['mirai', 'red-tail']);
  assert.doesNotMatch(JSON.stringify(s), /203\.0\.113\.7/);
});

test('invalid optional counts become null instead of 0', () => {
  const s = summarizeHistory({ days: [day('2026-11-14', { artifacts: '83', usernames: -1, addresses_not_scanners: 101 })] }, NOW);
  assert.equal(s.artifacts, null);
  assert.equal(s.usernames, null);
  assert.equal(s.addressesNotScanners, null); // larger than the total: inconsistent
});

// ---------- fetchIntelSummary ----------

const feedOf = (handler) => ({ fetch: async (url, init) => handler(String(url), init) });

test('fetch: reads history.json through the binding', async () => {
  const seen = [];
  const s = await fetchIntelSummary(feedOf((url) => { seen.push(url); return jsonRes(HISTORY); }), { now: NOW });
  assert.deepEqual(seen, [INTEL_URL]);
  assert.equal(s.ok, true);
  assert.equal(s.fetched, '2026-11-14T13:00:00.000Z');
});

test('fetch: a redirect is not followed and counts as a failure', async () => {
  let redirectMode;
  const s = await fetchIntelSummary(feedOf((_url, init) => {
    redirectMode = init.redirect;
    return new Response(null, { status: 302, headers: { location: 'https://example.com/history.json' } });
  }), { now: NOW });
  assert.equal(redirectMode, 'manual');
  assert.deepEqual(s, { ok: false, error: 'http_302' });
});

test('fetch: invalid JSON, an outage and a missing binding give { ok: false }, they do not throw', async () => {
  const outage = () => { throw new TypeError('network'); };
  assert.deepEqual(await fetchIntelSummary(feedOf(() => jsonRes('<html>'))), { ok: false, error: 'bad_json' });
  assert.deepEqual(await fetchIntelSummary(feedOf(outage)), { ok: false, error: 'fetch_failed' });
  assert.deepEqual(await fetchIntelSummary(undefined), { ok: false, error: 'no_binding' });
});

// ---------- route and cron ----------

test('/api/intel: serves the summary from KV without fetching anything; without one it gives { ok: false }', async () => {
  const env = { KV: fakeKV() };
  const noFetch = async () => { throw new Error('the route must not fetch'); };
  const empty = await withFetch(noFetch, () => run((ctx) => worker.fetch(fakeRequest('/api/intel'), env, ctx)));
  assert.deepEqual(await empty.json(), { ok: false });

  const stored = { ok: true, day: '2026-11-14', addresses: 13185, fetched: '2026-11-14T13:00:00.000Z' };
  env.KV.store.set('intel:summary', JSON.stringify(stored));
  const res = await withFetch(noFetch, () => run((ctx) => worker.fetch(fakeRequest('/api/intel'), env, ctx)));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), stored);
});

const TICK = { cron: '*/30 * * * *' };
// Everything else the cron fetches is offline: only the binding answers.
const offline = async () => { throw new Error('offline'); };
const intelFeed = (calls) => feedOf((url) => { calls.push(url); return jsonRes(HISTORY); });

// The cron uses the real clock and the sample is from 2026-11-14: without a
// fixed clock, from 2026-11-17 on the summary turns 'stale' and these tests
// fail because of the date, not the code. The clock is the edge; it is
// pinned here.
const atSampleDay = (t) => t.mock.timers.enable({ apis: ['Date'], now: NOW });

test('cron: with no stored summary, it collects and stores with a 3-day TTL', async (t) => {
  atSampleDay(t);
  const calls = [];
  const env = { KV: fakeKV(), INTEL_FEED: intelFeed(calls) };
  await withFetch(offline, () => run((ctx) => worker.scheduled(TICK, env, ctx)));
  assert.deepEqual(calls, [INTEL_URL]);
  assert.equal(JSON.parse(env.KV.store.get('intel:summary')).ok, true);
  assert.deepEqual(env.KV.opts.get('intel:summary'), { expirationTtl: 3 * 86400 });
});

test('cron: a summary under 6 h old is not fetched again; at exactly 6 h it is', async (t) => {
  atSampleDay(t);
  for (const [ageMs, expected] of [[6 * 3600_000 - 1000, 0], [6 * 3600_000, 1]]) {
    const calls = [];
    const env = { KV: fakeKV(), INTEL_FEED: intelFeed(calls) };
    const fetched = new Date(Date.now() - ageMs).toISOString();
    env.KV.store.set('intel:summary', JSON.stringify({ ok: true, day: '2026-11-14', addresses: 1, fetched }));
    await withFetch(offline, () => run((ctx) => worker.scheduled(TICK, env, ctx)));
    assert.equal(calls.length, expected, `idade ${ageMs} ms`);
  }
});

test('cron: a sensor outage keeps the last good summary', async () => {
  const env = { KV: fakeKV(), INTEL_FEED: feedOf(() => jsonRes('down', 503)) };
  const prev = JSON.stringify({ ok: true, day: '2026-11-13', addresses: 9, fetched: '2026-11-13T00:00:00.000Z' });
  env.KV.store.set('intel:summary', prev);
  await withFetch(offline, () => run((ctx) => worker.scheduled(TICK, env, ctx)));
  assert.equal(env.KV.store.get('intel:summary'), prev);
});
