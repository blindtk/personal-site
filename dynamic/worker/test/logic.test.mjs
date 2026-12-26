// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Tests for the Worker's pure logic (node --test, no network and no Cloudflare).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeHtml, sanitizeText, normalizeCountry, normalizeAsn,
} from '../src/lib/sanitize.js';
import { mergeFirewall7d } from '../src/lib/firewall.js';
import {
  normalizeVitals, emptyVitalsBucket, addVitals, mergeVitalsBuckets, vitalsStats,
} from '../src/lib/vitals.js';
import { nextState, dailySalt, clientHash, rateLimitIdentity } from '../src/lib/ratelimit.js';
import { underCap } from '../src/lib/kvcap.js';
import { normalizePrefix, parseRanges, fetchRange, relayFailureReason, MAX_RANGE_ENTRIES } from '../src/lib/pwned.js';
import {
  issuerLabel, isExpectedIssuer, parseExpectedIssuers, normalizeCtEntry, parseCtEntries, ctStats,
  DEFAULT_EXPECTED_ISSUERS, MAX_CERTS, CT_PARTIAL_TTL_SEC, CT_MAX_BYTES, fetchCtWatch,
} from '../src/lib/ct.js';
import { parseCfStats, firewallBreakdown, firewallDetailBreakdown, asnNames, withAsnNames, CF_FIREWALL_MIN_COUNT } from '../src/lib/cf-analytics.js';
import { serverView, normalizeIp } from '../src/lib/mirror.js';
import { edgeKey, edgeGetJSON, edgePutJSON } from '../src/lib/edgecache.js';
import { createKeyedLock } from '../src/lib/keyed-lock.js';
import {
  normalizeAlpha2, normalizePct, normalizeRadarAttacks, radarWindow, radarAttacksUrl, RADAR_ATTACKS_MAX_PAIRS,
} from '../src/lib/radar-attacks.js';
import { readFileSync } from 'node:fs';
import worker from '../src/index.js';
import {
  VitalsCounter, VITALS_MAX_SAMPLES_PER_DAY, vitalsDayKey,
} from '../src/lib/vitals-counter.js';

test('escapeHtml covers the five characters', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a">'&`), '&lt;img src=x onerror=&quot;a&quot;&gt;&#39;&amp;');
});

test('sanitizeText removes controls and tags and truncates', () => {
  assert.equal(sanitizeText('hello\x00\x07 <b>world</b>'), 'hello bworld/b');
  assert.equal(sanitizeText('a'.repeat(200), 10), `${'a'.repeat(9)}…`);
  assert.equal(sanitizeText(42), '');
});

test('sanitizeText: text of exactly maxLen chars is not truncated', () => {
  assert.equal(sanitizeText('a'.repeat(10), 10), 'a'.repeat(10));
  assert.equal(sanitizeText('a'.repeat(11), 10), `${'a'.repeat(9)}…`);
});

test('sanitizeText: truncating does not split an emoji (surrogate pair) in half', () => {
  // the cut falls between the two halves of 😀: the whole emoji goes, not half
  assert.equal(sanitizeText('a😀cd', 3), 'a…');
  // the cut falls right after the emoji: it stays whole
  assert.equal(sanitizeText('a😀cd', 4), 'a😀…');
  // a lone surrogate in the input (outside JSON) doesn't reach the client
  assert.equal(sanitizeText('a\uD83Db'), 'a\uFFFDb');
});

test('sanitizeText removes C1 controls and bidi controls', () => {
  // C1: U+0080 and U+009F are the ends of the range; U+009B is CSI
  assert.equal(sanitizeText('a\u0080b\u009Bc\u009Fd'), 'a b c d');
  // U+00A0 (NBSP) is the first after C1: not a control, \s collapses it
  assert.equal(sanitizeText('a\u00A0b'), 'a b');
  // an RLO in a user-agent would visually reverse the rest in the panel
  assert.equal(sanitizeText('curl\u202E1.8/exe'), 'curl1.8/exe');
  assert.equal(sanitizeText('\u200E\u200F\u061C\u202A\u202D\u2066\u2069x'), 'x');
});

test('sanitizeText removes zero-width/invisible characters but keeps ZWNJ/ZWJ', () => {
  // a user-agent that renders exactly like "curl/8.0" but isn't
  assert.equal(sanitizeText('cu\u200Brl/\u20608.\u00AD0\uFEFF'), 'curl/8.0');
  // ends of the U+2060..U+2064 range
  assert.equal(sanitizeText('a\u2060b\u2064c'), 'abc');
  // ZWJ joins emoji sequences and ZWNJ is needed by some scripts: kept
  assert.equal(sanitizeText('\u{1F468}\u200D\u{1F469}'), '\u{1F468}\u200D\u{1F469}');
  assert.equal(sanitizeText('a\u200Cb'), 'a\u200Cb');
});

test('rate limit: a fixed window blocks on reaching the maximum', () => {
  const cfg = { now: 1000, windowMs: 60_000, max: 2 };
  const s1 = nextState(null, cfg);
  assert.equal(s1.allowed, true);
  const s2 = nextState(s1.state, cfg);
  assert.equal(s2.allowed, true);
  const s3 = nextState(s2.state, cfg);
  assert.equal(s3.allowed, false);
  assert.ok(s3.retryAfterSec > 0);
  // a new window frees it
  const s4 = nextState(s3.state, { ...cfg, now: 1000 + 60_001 });
  assert.equal(s4.allowed, true);
});

test('rate limit: the window resets at the exact ms it ends, not before', () => {
  const cfg = { now: 1000, windowMs: 60_000, max: 1 };
  const full = nextState(nextState(null, cfg).state, cfg);
  assert.equal(full.allowed, false);
  assert.equal(nextState(full.state, { ...cfg, now: 1000 + 59_999 }).allowed, false);
  assert.equal(nextState(full.state, { ...cfg, now: 1000 + 60_000 }).allowed, true);
});

test('dailySalt rotates per UTC day', () => {
  const a = dailySalt('sec', Date.parse('2026-07-15T23:00:00Z'));
  const b = dailySalt('sec', Date.parse('2026-07-16T01:00:00Z'));
  assert.notEqual(a, b);
});

// ---------- pwned: k-anonymity (prefix validation + range parsing) ----------

test('normalizePrefix: only 5 hex, upper case', () => {
  assert.equal(normalizePrefix('5baa6'), '5BAA6');
  assert.equal(normalizePrefix('ABCDE'), 'ABCDE');
  assert.equal(normalizePrefix('5BAA'), ''); // 4 digits
  assert.equal(normalizePrefix('5BAA61'), ''); // 6 digits
  assert.equal(normalizePrefix('5BAAG'), ''); // G is not hex
  assert.equal(normalizePrefix(''), '');
  assert.equal(normalizePrefix(null), '');
  assert.equal(normalizePrefix(12345), '');
});

test('parseRanges: parses SUFFIX:COUNT, keeps padding (0), drops junk', () => {
  const A = 'A'.repeat(35);
  const B = 'b'.repeat(35); // lower case → normalised to upper case
  const body = [
    `${A}:3`,
    `${B}:0`, // Add-Padding padding — kept
    'GGGG:1', // suffix too short and non-hex → dropped
    `${'C'.repeat(35)}:-4`, // negative count → dropped
    `${'D'.repeat(35)}:xx`, // non-numeric count → dropped
    `${'E'.repeat(34)}:5`, // 34 chars (':' index ≠ 35) → dropped
  ].join('\r\n');
  const out = parseRanges(body);
  assert.deepEqual(out, [[A, 3], ['B'.repeat(35), 0]]);
});

test('parseRanges: invalid input and respecting the limit', () => {
  assert.deepEqual(parseRanges(42), []);
  assert.deepEqual(parseRanges(''), []);
  const many = Array.from({ length: 10 }, (_, i) => `${'F'.repeat(35)}:${i + 1}`).join('\n');
  assert.equal(parseRanges(many, 3).length, 3);
});

test('pwned-range: a valid prefix relays the parsed suffixes from HIBP', async () => {
  const env = { RATE_SALT: 'test', KV: fakeKV() };
  const A = 'A'.repeat(35);
  const orig = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = async (url) => {
    calledUrl = String(url);
    return { ok: true, status: 200, text: async () => `${A}:7\r\n${'B'.repeat(35)}:0\r\n` };
  };
  try {
    const res = await runFetch(fakeRequest('/api/pwned-range?prefix=5baa6'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.suffixes, [[A, 7], ['B'.repeat(35), 0]]);
    assert.match(calledUrl, /\/range\/5BAA6$/); // prefix normalised to upper case
  } finally {
    globalThis.fetch = orig;
  }
});

test('pwned-range: invalid prefix → 400 without touching upstream', async () => {
  const env = { KV: fakeKV() };
  const orig = globalThis.fetch;
  let hit = false;
  globalThis.fetch = async () => { hit = true; return { ok: true, status: 200, text: async () => '' }; };
  try {
    const res = await runFetch(fakeRequest('/api/pwned-range?prefix=nope'), env);
    assert.equal(res.status, 400);
    assert.equal(hit, false, 'an invalid prefix must not reach HIBP');
  } finally {
    globalThis.fetch = orig;
  }
});

test('pwned-range: per-client rate limit returns 429', async () => {
  const env = { RATE_SALT: 'test', KV: fakeKV() };
  const ip = '203.0.113.60';
  const id = await clientHash(ip, dailySalt('test'));
  env.KV.store.set(`rl:pwned:${id}`, JSON.stringify({ count: 20, windowStart: Date.now() }));
  const res = await runFetch(fakeRequest('/api/pwned-range?prefix=5BAA6', { ip }), env);
  assert.equal(res.status, 429);
  assert.ok(res.headers.get('retry-after'));
});

// ---------- input validation (Session 6, task 1/5) ----------

test('normalizeCountry: only accepts 2 letters, the rest becomes XX', () => {
  assert.equal(normalizeCountry('ru'), 'RU');
  assert.equal(normalizeCountry('US'), 'US');
  assert.equal(normalizeCountry('T1'), 'XX'); // Tor exit (letter+digit)
  assert.equal(normalizeCountry('ATTACKER'), 'XX'); // forged header
  assert.equal(normalizeCountry(''), 'XX');
  assert.equal(normalizeCountry(null), 'XX');
  assert.equal(normalizeCountry(42), 'XX');
});

test('normalizeAsn: an integer within the 32-bit space or null', () => {
  assert.equal(normalizeAsn(64512), 64512);
  assert.equal(normalizeAsn(1), 1);
  assert.equal(normalizeAsn(4_294_967_294), 4_294_967_294);
  assert.equal(normalizeAsn(0), null);
  assert.equal(normalizeAsn(-5), null);
  assert.equal(normalizeAsn(1.5), null);
  assert.equal(normalizeAsn(undefined), null);
});

test('normalizeAsn: accepts the digit string of Cloudflare\'s clientAsn', () => {
  // `request.cf.asn` (Mirror) is a number, but firewallEventsAdaptive's
  // `clientAsn` comes as a string — accepting only numbers left every
  // `fw:<day>` with byAsn {} (which is what happened in production).
  assert.equal(normalizeAsn('64512'), 64512);
  assert.equal(normalizeAsn(' 32613 '), 32613);
  assert.equal(normalizeAsn('4294967294'), 4_294_967_294);
  assert.equal(normalizeAsn('0'), null);
  assert.equal(normalizeAsn('4294967295'), null); // outside the 32-bit space
  assert.equal(normalizeAsn('AS64512'), null); // an already-prefixed value is not a raw ASN
  assert.equal(normalizeAsn('-5'), null);
  assert.equal(normalizeAsn('12.5'), null);
  assert.equal(normalizeAsn(''), null);
});

// ---------- KV write cap (task 6) ----------

test('underCap: blocks at the ceiling and resets per window', () => {
  const cfg = { now: 1000, windowMs: 60_000, max: 2 };
  const s1 = underCap(null, cfg);
  assert.equal(s1.allowed, true);
  assert.equal(s1.state.count, 1);
  const s2 = underCap(s1.state, cfg);
  assert.equal(s2.allowed, true);
  assert.equal(s2.state.count, 2);
  const s3 = underCap(s2.state, cfg);
  assert.equal(s3.allowed, false);
  assert.equal(s3.state.count, 2); // doesn't increment above the ceiling
  // a new window frees and resets the count
  const s4 = underCap(s3.state, { ...cfg, now: 1000 + 60_001 });
  assert.equal(s4.allowed, true);
  assert.equal(s4.state.count, 1);
});

// ---------- rate-limit hashing per IP+route (task 2) ----------

test('clientHash: isolates per IP and per salt, 16 hex chars', async () => {
  const salt = dailySalt('sec', Date.parse('2026-07-16T12:00:00Z'));
  const a = await clientHash('203.0.113.7', salt);
  const b = await clientHash('198.51.100.9', salt);
  const c = await clientHash('203.0.113.7', dailySalt('sec', Date.parse('2026-07-17T12:00:00Z')));
  assert.notEqual(a, b); // IPs diferentes → chaves diferentes
  assert.notEqual(a, c); // a different day (salt) → a different key
  assert.match(a, /^[0-9a-f]{16}$/);
});

// ---------- ipguard: public IP validation (ADR 0020) ----------

// ---------- integration: the Worker's fetch() with no network ----------

function fakeKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    },
    async put(key, value) { store.set(key, value); },
    async delete(key) { store.delete(key); },
  };
}

// VITALS Durable Object: the REAL class (VitalsCounter) over an in-memory
// storage — only the storage and the binding (the edge) are mocked.
// Atomicity (input gates) is guaranteed by the platform and not tested
// here.
function fakeDoStorage() {
  const map = new Map();
  return {
    map,
    async get(k) {
      if (Array.isArray(k)) return new Map(k.filter((x) => map.has(x)).map((x) => [x, structuredClone(map.get(x))]));
      return map.has(k) ? structuredClone(map.get(k)) : undefined;
    },
    async put(k, v) { map.set(k, structuredClone(v)); },
    async delete(k) { for (const x of Array.isArray(k) ? k : [k]) map.delete(x); },
    async list({ prefix = '' } = {}) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)));
    },
  };
}
function fakeVitalsNamespace() {
  const storage = fakeDoStorage();
  const counter = new VitalsCounter({ storage });
  return {
    storage,
    counter,
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) }),
  };
}

function fakeRequest(path, { ip, country, asn, method = 'GET' } = {}) {
  const h = new Map([
    ['cf-connecting-ip', ip],
    ['cf-ipcountry', country],
  ]);
  return {
    url: `https://danielmala.co${path}`,
    method,
    headers: { get: (k) => h.get(String(k).toLowerCase()) ?? null },
    cf: { asn, country },
  };
}

async function runFetch(request, env) {
  const tasks = [];
  const ctx = { waitUntil: (p) => tasks.push(p) };
  const res = await worker.fetch(request, env, ctx);
  await Promise.allSettled(tasks); // let the background work (ctx.waitUntil) finish
  return res;
}

async function runScheduled(env) {
  const tasks = [];
  const ctx = { waitUntil: (p) => tasks.push(p) };
  await worker.scheduled({}, env, ctx);
  await Promise.allSettled(tasks);
}

// ---------- security headers on the Worker's responses ----------
// Pages' _headers doesn't cover the Worker's routes — every response has to
// carry nosniff + CSP 'none' by itself.

test('API responses carry nosniff and CSP none', async () => {
  const env = { KV: fakeKV() };
  const res = await runFetch(fakeRequest('/api/health'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('content-security-policy'), "default-src 'none'");
});

// ---------- cache: stale-while-revalidate ----------

test('an expired cache serves the stale value and refreshes in the background', async () => {
  const env = { KV: fakeKV() };
  const now = Date.now();
  // a logically expired value, still present in KV (stale window)
  env.KV.store.set('cache:vitals', JSON.stringify({ data: { stale: 42 }, exp: now - 1000 }));

  const res = await runFetch(fakeRequest('/api/vitals'), env);
  const body = await res.json();
  assert.equal(body.stale, 42); // resposta imediata = stale

  // after waitUntil, the cache was refreshed (exp in the future, fresh data)
  const refreshed = JSON.parse(env.KV.store.get('cache:vitals'));
  assert.ok(refreshed.exp > now, 'the background refresh should have renewed exp');
  assert.equal(refreshed.data.stale, undefined); // recomputed from the histograms
});

// ---------- rate limit: the limiter's own global write ceiling ----------
// Finding from the 2026-07 security review: a client within the per-route
// limit (e.g. 30/min on /api/mirror) forces one KV write per request —
// without this cap, ~43 thousand writes/day ON THIS ROUTE ALONE, far above
// the whole account's ~1,000/day ceiling on the Free plan, exhausting the
// budget vitals and the caches also need.
//
// UPDATED 2026-07-29 (finding A1 of the 2026-07-29 security review, not
// published): the original version of this test asserted
// `res.status === 200` with the cap exhausted — that is, with the write
// budget at its ceiling, ANY request on that route was accepted indefinitely
// (the per-client state was never persisted again, so the window froze).
// ~300 trivial requests (10 min at 30/min from a single IP on /api/mirror or
// /api/vitals, without spreading over several origins) were enough to turn
// off the whole route's rate limit until UTC midnight. Fixed to fail CLOSED:
// with the cap exhausted, the route returns 429 (spending no extra write —
// the 429 stays "free") until the global cap reopens.

test('rate limit: the global daily cap at its ceiling fails closed (429) without writing anything', async () => {
  const kv = fakeKV();
  const env = { RATE_SALT: 'test', KV: kv };
  const now = Date.now();
  // rlcap:d:<day> — the "d:" comes from dayKey() (same pattern as the other counters)
  const capKey = `rlcap:d:${new Date(now).toISOString().slice(0, 10)}`;
  // preload the rate limiter's GLOBAL cap already at the ceiling (max=300)
  kv.store.set(capKey, JSON.stringify({ count: 300, windowStart: now }));

  let puts = 0;
  const origPut = kv.put.bind(kv);
  kv.put = async (...args) => { puts += 1; return origPut(...args); };

  const logs = [];
  const origError = console.error;
  console.error = (...a) => logs.push(a.map(String).join(' '));
  let res;
  try {
    res = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.99' }), env);
  } finally {
    console.error = origError;
  }
  assert.equal(res.status, 429); // A1: fail closed, don't let everything through
  assert.ok(res.headers.get('retry-after'), 'should carry retry-after even on the global cap path');
  assert.equal(puts, 0, 'with the global cap at its ceiling, no extra write (not even the cap one) may happen');
  assert.ok(logs.some((l) => l.includes('ratelimit_write_cap_exhausted')), 'should warn loudly about the exhausted cap');
});

test('rate limit: an exhausted global cap blocks EVERY client of the route, not just the one who exhausted it', async () => {
  // A1: the cap is global (not per client) — a second IP, never seen before
  // on this route, must also be refused while the day's budget is
  // exhausted. It proves the fail-closed behaviour doesn't depend on that
  // specific client's (non-existent) state.
  const kv = fakeKV();
  const env = { RATE_SALT: 'test', KV: kv };
  const now = Date.now();
  const capKey = `rlcap:d:${new Date(now).toISOString().slice(0, 10)}`;
  kv.store.set(capKey, JSON.stringify({ count: 300, windowStart: now }));

  const res = await runFetch(fakeRequest('/api/mirror', { ip: '198.51.100.200' }), env);
  assert.equal(res.status, 429);
});

test('rate limit: below the global ceiling it writes normally and the cap accumulates', async () => {
  const env = { RATE_SALT: 'test', KV: fakeKV() };
  const res = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.98' }), env);
  assert.equal(res.status, 200);
  const capKey = [...env.KV.store.keys()].find((k) => k.startsWith('rlcap:'));
  assert.ok(capKey, 'should have created the global cap counter');
  assert.equal(JSON.parse(env.KV.store.get(capKey)).count, 2); // 2 writes per accepted request
  const rlKey = [...env.KV.store.keys()].find((k) => k.startsWith('rl:mirror:'));
  assert.ok(rlKey, 'should have persisted the per-client state too');
});

// Without a salt the limiter cannot tell clients apart safely: every
// rate-limited route must refuse, not count with a value anyone can guess.
for (const [name, secret] of [['missing', undefined], ['empty', '']]) {
  test(`RATE_SALT ${name}: every rate-limited route answers 503, logs it and stores nothing`, async (t) => {
    const logs = [];
    t.mock.method(console, 'error', (...a) => logs.push(a.map(String).join(' ')));
    const upstream = t.mock.method(globalThis, 'fetch', async () => { throw new Error('no request may go out'); });
    const requests = {
      mirror: fakeRequest('/api/mirror', { ip: '203.0.113.97' }),
      pwned: fakeRequest('/api/pwned-range?prefix=ABCDE', { ip: '203.0.113.97' }),
      cfstats: fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.97' }),
      vitals: vitalsPost(vitalsJson(60)),
    };
    for (const [route, request] of Object.entries(requests)) {
      const env = { KV: fakeKV(), VITALS: fakeVitalsNamespace(), RATE_SALT: secret };
      const res = await runFetch(request, env);
      assert.equal(res.status, 503, route);
      assert.deepEqual(await res.json(), { error: 'misconfigured' }, route);
      assert.equal(env.KV.store.size, 0, `${route} must not write to KV`);
      assert.ok(logs.some((l) => l.includes(`rate_salt_missing ${route}`)), `${route} must be loud in the logs`);
    }
    assert.equal(upstream.mock.callCount(), 0);
  });
}

test('RATE_SALT missing: a route without a rate limit still answers', async () => {
  const res = await runFetch(fakeRequest('/api/health'), { KV: fakeKV() });
  assert.equal(res.status, 200);
});

// ---------- concurrency: shared counters under requests in flight ----------
// Security audit 2026-12-04 (not published): every shared counter was a
// read → decide → put with nothing in between to stop two requests reading
// the same state. 100 concurrent /api/mirror from one IP were all allowed
// (limit 30), and N stale reads each started their own refresh. The stores
// below yield to the event loop on every operation, like the real ones do,
// so requests in flight really interleave.

const tick = () => new Promise((r) => setTimeout(r, 0));

function slowKV() {
  const kv = fakeKV();
  const { get, put } = kv;
  kv.puts = [];
  kv.get = async (...a) => { await tick(); return get.apply(kv, a); };
  kv.put = async (k, v, o) => { await tick(); kv.puts.push(k); return put.call(kv, k, v, o); };
  return kv;
}

function slowEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(url) { await tick(); const v = store.get(url); return v === undefined ? undefined : new Response(v); },
    async put(url, res) { await tick(); store.set(url, await res.text()); },
  };
}

async function withSlowEdgeCache(fn) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prev = globalThis.caches;
  globalThis.caches = { default: slowEdgeCache() };
  try {
    return await fn();
  } finally {
    if (had) globalThis.caches = prev;
    else delete globalThis.caches;
  }
}

test('keyed lock: same key runs strictly in order, other keys do not wait', async () => {
  const lock = createKeyedLock();
  const log = [];
  const job = (name, ms) => async () => { log.push(`${name}+`); await new Promise((r) => setTimeout(r, ms)); log.push(`${name}-`); return name; };
  const [a, b, c] = await Promise.all([lock.run('k', job('a', 5)), lock.run('k', job('b', 0)), lock.run('other', job('c', 0))]);
  assert.deepEqual([a, b, c], ['a', 'b', 'c']);
  // b only starts after a ends; c (another key) starts before a ends.
  assert.ok(log.indexOf('b+') > log.indexOf('a-'));
  assert.ok(log.indexOf('c+') < log.indexOf('a-'));
  assert.equal(lock.size(), 0, 'drained keys must not stay in the map');
});

test('keyed lock: a call that throws does not block the next one on the same key', async () => {
  const lock = createKeyedLock();
  const first = lock.run('k', async () => { throw new Error('boom'); });
  const second = lock.run('k', async () => 'ran');
  await assert.rejects(first, /boom/);
  assert.equal(await second, 'ran');
  await tick();
  assert.equal(lock.size(), 0);
});

test('rate limit (Cache API): 100 concurrent requests from one IP → exactly the limit (30) allowed', async () => {
  const env = { KV: fakeKV(), RATE_SALT: 's' };
  const statuses = await withSlowEdgeCache(() => Promise.all(
    Array.from({ length: 100 }, () => runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.50' }), env).then((r) => r.status)),
  ));
  assert.equal(statuses.filter((s) => s === 200).length, 30);
  assert.equal(statuses.filter((s) => s === 429).length, 70);
});

test('rate limit (KV fallback): concurrent requests respect the limit and the global cap counts every write', async () => {
  const env = { KV: slowKV(), RATE_SALT: 's' };
  const statuses = await Promise.all(
    Array.from({ length: 100 }, () => runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.52' }), env).then((r) => r.status)),
  );
  assert.equal(statuses.filter((s) => s === 200).length, 30);
  const capKey = [...env.KV.store.keys()].find((k) => k.startsWith('rlcap:'));
  // 30 accepted × 2 writes each — and exactly that many puts really happened.
  assert.equal(JSON.parse(env.KV.store.get(capKey)).count, 60);
  assert.equal(env.KV.puts.length, 60);
});

test('cache: N concurrent stale reads share ONE refresh (one budget charge, one value put)', async () => {
  const env = { KV: slowKV() };
  env.KV.store.set('cache:vitals', JSON.stringify({ data: { stale: 1 }, exp: Date.now() - 1000 }));
  await Promise.all(Array.from({ length: 50 }, () => runFetch(fakeRequest('/api/vitals'), env)));
  const capKey = [...env.KV.store.keys()].find((k) => k.startsWith('cachecap:'));
  assert.equal(JSON.parse(env.KV.store.get(capKey)).count, 2);
  assert.deepEqual(env.KV.puts.sort(), [capKey, 'cache:vitals'].sort());
});

test('cache write budget: two concurrent refreshes with room for one → only one is admitted', async () => {
  const env = { KV: slowKV() };
  const now = Date.now();
  const capKey = `cachecap:d:${new Date(now).toISOString().slice(0, 10)}`;
  env.KV.store.set(capKey, JSON.stringify({ count: 78, windowStart: now })); // max 80, cost 2
  env.KV.store.set('cache:vitals', JSON.stringify({ data: { stale: 1 }, exp: now - 1000 }));
  env.KV.store.set('cache:firewall7d', JSON.stringify({ data: { stale: 1 }, exp: now - 1000 }));
  const origError = console.error;
  console.error = () => {};
  try {
    await Promise.all([runFetch(fakeRequest('/api/vitals'), env), runFetch(fakeRequest('/api/threat-intel'), env)]);
  } finally {
    console.error = origError;
  }
  assert.equal(JSON.parse(env.KV.store.get(capKey)).count, 80);
  const refreshed = ['cache:vitals', 'cache:firewall7d'].filter((k) => env.KV.puts.includes(k));
  assert.equal(refreshed.length, 1, 'the budget had room for exactly one refresh');
});

// ---------- CT watch: crt.sh parsing and the /api/ct endpoint ----------

// A realistic crt.sh JSON entry (the fields the lib uses).
function crtshEntry(over = {}) {
  return {
    issuer_ca_id: 295810,
    issuer_name: "C=US, O=Let's Encrypt, CN=R11",
    common_name: 'danielmala.co',
    name_value: 'danielmala.co\n*.danielmala.co',
    id: 130000001,
    entry_timestamp: '2026-07-02T09:00:00.123',
    not_before: '2026-07-02T08:00:00',
    not_after: '2026-09-30T08:00:00',
    serial_number: '04a1b2c3d4e5f60718293a4b5c6d7e8f9012',
    ...over,
  };
}

const CT_NOW = Date.parse('2026-07-17T12:00:00Z');
const CT_OPTS = { domain: 'danielmala.co', now: CT_NOW };

// The endpoint tests run with the real clock (/api/ct filters to the
// CT_WINDOW_DAYS window from Date.now()), so the fixture's dates must be
// relative to now — fixed dates expire and the test breaks on its own.
// crt.sh response as fetch returns it (the Worker reads the body as text,
// capped at CT_MAX_BYTES).
function crtshRes(body, { status = 200 } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}

function recentCrtshEntry() {
  const crtshDate = (ms) => new Date(ms).toISOString().replace(/Z$/, ''); // crt.sh: no timezone
  const now = Date.now();
  return crtshEntry({
    entry_timestamp: crtshDate(now - 86400_000),
    not_before: crtshDate(now - 86400_000 - 3600_000),
    not_after: crtshDate(now + 89 * 86400_000),
  });
}

test('issuerLabel: crt.sh DN → short sanitised label', () => {
  assert.equal(issuerLabel("C=US, O=Let's Encrypt, CN=R11"), "Let's Encrypt R11");
  assert.equal(issuerLabel('C=US, O=Google Trust Services, CN=WE1'), 'Google Trust Services WE1');
  assert.equal(issuerLabel('CN=Only CN'), 'Only CN');
  assert.equal(issuerLabel('O=Same, CN=Same'.replace('Same, CN=Same', 'Equal, CN=Equal')), 'Equal');
  assert.equal(issuerLabel('junk without DN <b>'), 'junk without DN b'); // sanitised, never markup
  assert.equal(issuerLabel(null), '');
});

test('isExpectedIssuer: case-insensitive substring, against the allowlist', () => {
  assert.equal(isExpectedIssuer("let's encrypt r11", DEFAULT_EXPECTED_ISSUERS), true);
  assert.equal(isExpectedIssuer('Google Trust Services WE1', DEFAULT_EXPECTED_ISSUERS), true);
  assert.equal(isExpectedIssuer('Encryption Everywhere DV', DEFAULT_EXPECTED_ISSUERS), false);
});

test('parseExpectedIssuers: CSV from env or the default list', () => {
  assert.deepEqual(parseExpectedIssuers("Let's Encrypt, ZeroSSL"), ["Let's Encrypt", 'ZeroSSL']);
  assert.deepEqual(parseExpectedIssuers(''), DEFAULT_EXPECTED_ISSUERS);
  assert.deepEqual(parseExpectedIssuers(undefined), DEFAULT_EXPECTED_ISSUERS);
});

test('normalizeCtEntry: only names on the domain, sanitised; off the domain → null', () => {
  const cert = normalizeCtEntry(
    crtshEntry({ name_value: 'danielmala.co\n*.danielmala.co\nevil.com\nDANIELMALA.CO' }),
    { domain: 'danielmala.co', expectedIssuers: DEFAULT_EXPECTED_ISSUERS },
  );
  assert.deepEqual(cert.names, ['*.danielmala.co', 'danielmala.co']); // evil.com out, no duplicates
  assert.equal(cert.expected, true);
  // "danielmala.co.evil.com" does NOT belong to the domain (the suffix is evil.com)
  const forged = normalizeCtEntry(
    crtshEntry({ name_value: 'danielmala.co.evil.com' }),
    { domain: 'danielmala.co', expectedIssuers: DEFAULT_EXPECTED_ISSUERS },
  );
  assert.equal(forged, null);
});

test('normalizeCtEntry: a name longer than the 80-char display cut is still matched to the domain', () => {
  const issuer_name = 'C=XX, O=Unexpected CA, CN=Rogue R1';
  // Name lengths: 80 (the display limit), 81 (one past it) and 88 (a valid
  // hostname: 63-char label + 10-char label + the domain).
  const name80 = `${'a'.repeat(80 - '.danielmala.co'.length)}.danielmala.co`;
  const name81 = `${'a'.repeat(81 - '.danielmala.co'.length)}.danielmala.co`;
  const name88 = `${'a'.repeat(63)}.${'b'.repeat(10)}.danielmala.co`;
  assert.equal(name80.length, 80);
  assert.equal(name81.length, 81);
  assert.equal(name88.length, 88);
  const opts = { domain: 'danielmala.co', expectedIssuers: DEFAULT_EXPECTED_ISSUERS };
  for (const name of [name80, name81, name88]) {
    const e = normalizeCtEntry(crtshEntry({ issuer_name, name_value: name }), opts);
    assert.ok(e, `a cert for ${name.length}-char ${name} must not be dropped`);
    assert.equal(e.expected, false);
    assert.ok(e.names[0].length <= 80, 'the displayed name is still cut to 80');
  }
  // A long name OFF the domain is still rejected.
  assert.equal(normalizeCtEntry(crtshEntry({ issuer_name, name_value: `${'a'.repeat(90)}.example.com` }), opts), null);
});

test('parseCtEntries: precert/leaf dedupe, 90-day window, ordering and classification', () => {
  const entries = [
    crtshEntry(), // folha
    crtshEntry({ id: 130000002 }), // precertificate: same serial → dedupe
    crtshEntry({
      entry_timestamp: '2026-07-16T10:00:00', not_before: '2026-07-16T09:00:00',
      serial_number: '0badc0ffee', issuer_name: 'C=US, O=DigiCert Inc, CN=Encryption Everywhere DV TLS CA',
      name_value: 'webmail.danielmala.co', common_name: 'webmail.danielmala.co',
    }),
    crtshEntry({
      entry_timestamp: '2026-01-02T09:00:00', not_before: '2026-01-02T08:00:00',
      not_after: '2026-04-02T08:00:00', serial_number: '00ancient',
    }), // logged outside the 90-day window and already expired
  ];
  const certs = parseCtEntries(entries, CT_OPTS);
  assert.equal(certs.length, 2);
  // newest first, and it's the unexpected one
  assert.equal(certs[0].issuer, 'DigiCert Inc Encryption Everywhere DV TLS CA');
  assert.equal(certs[0].expected, false);
  assert.deepEqual(certs[0].names, ['webmail.danielmala.co']);
  assert.equal(certs[1].expected, true);
  assert.equal('serial' in certs[0], false); // the serial doesn't go to the client

  const stats = ctStats(certs);
  assert.deepEqual(stats, { total: 2, issuerCount: 2, nameCount: 3, unexpected: 1 });
});

test('parseCtEntries: a still-valid certificate logged before the window stays; one that expired at the boundary goes', () => {
  // Logged 100 days before CT_NOW (outside the 90-day window).
  const old = { entry_timestamp: '2026-04-08T12:00:00', not_before: '2026-04-08T11:00:00' };
  const rogue = 'C=XX, O=Unexpected CA, CN=Rogue R1';
  const certs = parseCtEntries([
    // valid for a year: still usable today → must stay, flagged unexpected
    crtshEntry({ ...old, issuer_name: rogue, serial_number: '0a', not_after: '2027-04-08T11:00:00' }),
    // expires exactly at CT_NOW → still valid at the boundary, stays
    crtshEntry({ ...old, issuer_name: rogue, serial_number: '0b', not_after: '2026-07-17T12:00:00' }),
    // expired 1 s before CT_NOW → goes
    crtshEntry({ ...old, issuer_name: rogue, serial_number: '0c', not_after: '2026-07-17T11:59:59' }),
  ], CT_OPTS);
  assert.equal(certs.length, 2);
  assert.ok(certs.every((c) => c.expected === false));
  assert.equal(ctStats(certs).unexpected, 2);
});

test('parseCtEntries: the same serial from two issuers is two certificates', () => {
  const certs = parseCtEntries([
    crtshEntry(),
    crtshEntry({ issuer_name: 'C=XX, O=Unexpected CA, CN=Rogue R1' }), // same serial, other CA
    crtshEntry({ id: 130000002 }), // leaf/precert pair of the first: still one
  ], CT_OPTS);
  assert.equal(certs.length, 2);
  assert.equal(ctStats(certs).unexpected, 1);
});

test('parseCtEntries: dates without a timezone parse as UTC (deterministic)', () => {
  const [cert] = parseCtEntries([crtshEntry()], CT_OPTS);
  assert.equal(cert.notBefore, Date.parse('2026-07-02T08:00:00Z'));
  assert.equal(cert.loggedAt, Date.parse('2026-07-02T09:00:00.123Z'));
});

test('/api/ct: merges both crt.sh queries, deduplicates and returns the summary', async () => {
  const env = { KV: fakeKV(), SCAN_TARGET: 'https://danielmala.co/' };
  const orig = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    // both queries return the same certificate — dedupe handles the overlap
    return crtshRes([recentCrtshEntry()]);
  };
  try {
    const res = await runFetch(fakeRequest('/api/ct'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.domain, 'danielmala.co');
    assert.equal(data.certs.length, 1);
    assert.equal(data.summary.unexpected, 0);
    assert.equal(urls.length, 2);
    assert.ok(urls.some((u) => u.includes('q=danielmala.co')), 'apex query');
    assert.ok(urls.some((u) => u.includes(encodeURIComponent('%.danielmala.co'))), 'subdomain query');
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchCtWatch: a redirect or an oversized body is a failed query (partial), never followed or parsed', async () => {
  const env = { SCAN_TARGET: 'https://danielmala.co/' };
  const orig = globalThis.fetch;
  const inits = [];
  try {
    // apex answers 301 (with redirect: 'manual' the Worker sees the 3xx)
    globalThis.fetch = async (url, init) => {
      inits.push(init);
      return String(url).includes(encodeURIComponent('%.')) ? crtshRes([recentCrtshEntry()]) : crtshRes('', { status: 301 });
    };
    let out = await fetchCtWatch(env);
    assert.ok(inits.every((i) => i.redirect === 'manual'));
    assert.equal(out.partial, true);
    assert.equal(out.certs.length, 1);

    // %.domain answers a body one byte past the cap: cut, unparseable → failed
    const entry = JSON.stringify(recentCrtshEntry());
    // the closing ']' sits one byte past the cap
    const big = `[${entry},`.padEnd(CT_MAX_BYTES - entry.length, ' ') + entry + ']';
    assert.equal(big.length, CT_MAX_BYTES + 1);
    globalThis.fetch = async (url) => (String(url).includes(encodeURIComponent('%.')) ? crtshRes(big) : crtshRes([recentCrtshEntry()]));
    out = await fetchCtWatch(env);
    assert.equal(out.partial, true);

    // both fine → not partial
    globalThis.fetch = async () => crtshRes([recentCrtshEntry()]);
    out = await fetchCtWatch(env);
    assert.equal(out.partial, false);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/ct: one failed query degrades to the other; both → 502', async () => {
  const env = { KV: fakeKV(), SCAN_TARGET: 'https://danielmala.co/' };
  const orig = globalThis.fetch;
  let call = 0;
  globalThis.fetch = async () => {
    call += 1;
    if (call === 1) throw new Error('timeout');
    return crtshRes([recentCrtshEntry()]);
  };
  try {
    const res = await runFetch(fakeRequest('/api/ct'), env);
    assert.equal(res.status, 200); // partial beats nothing
    const data = await res.json();
    assert.equal(data.certs.length, 1);
    assert.equal(data.partial, true); // said, not presented as complete
    // kept for CT_PARTIAL_TTL_SEC, not the usual 6 h, so the next tick retries
    const stored = JSON.parse(env.KV.store.get('cache:ct'));
    const ttlMs = stored.exp - Date.now();
    assert.ok(ttlMs > 0 && ttlMs <= CT_PARTIAL_TTL_SEC * 1000, `partial TTL ${ttlMs} ms`);
  } finally {
    globalThis.fetch = orig;
  }

  const env2 = { KV: fakeKV(), SCAN_TARGET: 'https://danielmala.co/' };
  globalThis.fetch = async () => { throw new Error('down'); };
  try {
    const res = await runFetch(fakeRequest('/api/ct'), env2);
    assert.equal(res.status, 502); // generic error, the panel shows the fallback
    assert.deepEqual(await res.json(), { error: 'upstream_error' });
  } finally {
    globalThis.fetch = orig;
  }
});

// ---------- Cloudflare status (/api/cf-stats) ----------

function graphqlFixture({ zoneRows = [], workerRows = [] } = {}) {
  return {
    data: {
      viewer: {
        zones: [{ httpRequests1dGroups: zoneRows }],
        accounts: [{ workersInvocationsAdaptive: workerRows }],
      },
    },
  };
}

test('parseCfStats: sums several days and computes the ratios', () => {
  const raw = graphqlFixture({
    zoneRows: [
      { sum: { requests: 100, cachedRequests: 60, bytes: 1_000_000, threats: 3 } },
      { sum: { requests: 200, cachedRequests: 150, bytes: 2_000_000, threats: 1 } },
    ],
    workerRows: [
      { sum: { requests: 50, errors: 2 } },
      { sum: { requests: 30, errors: 0 } },
    ],
  });
  const stats = parseCfStats(raw, { now: 1_753_200_000_000, windowDays: 7 });
  assert.deepEqual(stats.zone, {
    requests: 300, visitors: 0, cachedRequests: 210, cacheRatio: 210 / 300, bytes: 3_000_000, threats: 4,
    topCountries: [], riskByCountry: [], blockedByStatus: [], series: [],
    firewallByAction: [], firewallBySource: [], firewallByCountry: [],
    firewallByPath: [], firewallByUserAgent: [], firewallByAsn: [],
  });
  assert.deepEqual(stats.worker, { requests: 80, errors: 2, errorRatio: 2 / 80 });
  assert.equal(stats.windowDays, 7);
  assert.equal(stats.fetchedAt, 1_753_200_000_000);
});

test('parseCfStats: an unexpected or empty shape degrades to zeros, never throws', () => {
  assert.deepEqual(parseCfStats({}).zone, {
    requests: 0, visitors: 0, cachedRequests: 0, cacheRatio: 0, bytes: 0, threats: 0,
    topCountries: [], riskByCountry: [], blockedByStatus: [], series: [],
    firewallByAction: [], firewallBySource: [], firewallByCountry: [],
    firewallByPath: [], firewallByUserAgent: [], firewallByAsn: [],
  });
  assert.deepEqual(parseCfStats(null).worker, { requests: 0, errors: 0, errorRatio: 0 });
  assert.deepEqual(parseCfStats({ data: { viewer: {} } }).zone.requests, 0);
  // a missing `sum` field in one row doesn't break the others' sum
  const partial = graphqlFixture({ zoneRows: [{ sum: { requests: 10 } }, {}] });
  assert.equal(parseCfStats(partial).zone.requests, 10);
});

test('parseCfStats: per-day series, visitors and per-country risk score', () => {
  const raw = graphqlFixture({
    zoneRows: [
      {
        dimensions: { date: '2026-07-21' },
        uniq: { uniques: 40 },
        sum: {
          requests: 1000, cachedRequests: 700, bytes: 5_000_000, threats: 10,
          countryMap: [
            { clientCountryName: 'PT', requests: 800, threats: 1 },
            { clientCountryName: 'CN', requests: 200, threats: 90 }, // high ratio
          ],
        },
      },
      {
        dimensions: { date: '2026-07-20' }, // order reversed on purpose
        uniq: { uniques: 35 },
        sum: {
          requests: 500, cachedRequests: 300, bytes: 2_000_000, threats: 4,
          countryMap: [
            { clientCountryName: 'XX', requests: 999, threats: 5 }, // XX always stays out
            { clientCountryName: 'US', requests: 50, threats: 5 }, // < 100 requests: included, but lowSample
          ],
        },
      },
    ],
  });
  const zone = parseCfStats(raw).zone;
  assert.equal(zone.visitors, 75); // 40 + 35
  // series sorted oldest to newest
  assert.deepEqual(zone.series.map((d) => d.date), ['2026-07-20', '2026-07-21']);
  assert.equal(zone.series[1].requests, 1000);
  assert.equal(zone.series[1].visitors, 40);
  // risk score: CN with 90/200 = 0.45 (confident, 1st); PT 1/800 (confident);
  // US 5/50 = 0.1 (lowSample — < 100 requests), comes AFTER PT despite a
  // higher rate: confidence sorts before rate. XX never gets in.
  assert.equal(zone.riskByCountry[0].country, 'CN');
  assert.ok(Math.abs(zone.riskByCountry[0].rate - 0.45) < 1e-9);
  assert.equal(zone.riskByCountry[0].lowSample, false);
  assert.ok(!zone.riskByCountry.some((r) => r.country === 'XX'));
  const us = zone.riskByCountry.find((r) => r.country === 'US');
  assert.ok(us, 'US is no longer excluded for a small sample');
  assert.equal(us.lowSample, true);
  assert.ok(Math.abs(us.rate - 0.1) < 1e-9);
  const ptIndex = zone.riskByCountry.findIndex((r) => r.country === 'PT');
  const usIndex = zone.riskByCountry.findIndex((r) => r.country === 'US');
  assert.ok(ptIndex < usIndex, 'countries with enough sample come before small-sample ones');
});

test('parseCfStats: topCountries sums threats across days, sorts and filters XX/zero', () => {
  const raw = graphqlFixture({
    zoneRows: [
      {
        sum: {
          requests: 100, threats: 12,
          countryMap: [
            { clientCountryName: 'CN', requests: 40, threats: 5 },
            { clientCountryName: 'ru', requests: 20, threats: 3 }, // lower case normalises
            { clientCountryName: 'PT', requests: 30, threats: 0 }, // no threats → out
            { clientCountryName: '??', requests: 5, threats: 9 }, // invalid country → XX → out
          ],
        },
      },
      {
        sum: {
          requests: 50, threats: 6,
          countryMap: [
            { clientCountryName: 'CN', requests: 10, threats: 2 }, // adds to the previous day
            { clientCountryName: 'US', requests: 40, threats: 4 },
          ],
        },
      },
    ],
  });
  const stats = parseCfStats(raw);
  assert.deepEqual(stats.zone.topCountries, [
    { country: 'CN', threats: 7 },
    { country: 'RU', threats: 3 },
    { country: 'US', threats: 4 },
  ].sort((a, b) => b.threats - a.threats));
});

test('parseCfStats: topCountries cuts at the limit (more countries than the requested top)', () => {
  const countryMap = Array.from({ length: 15 }, (_, i) => ({
    clientCountryName: String.fromCharCode(65 + i, 65 + i), // AA, BB, CC...
    requests: 10,
    threats: 15 - i, // descending, so the order is predictable
  }));
  const raw = graphqlFixture({ zoneRows: [{ sum: { requests: 150, threats: 120, countryMap } }] });
  const stats = parseCfStats(raw);
  assert.equal(stats.zone.topCountries.length, 10);
  assert.equal(stats.zone.topCountries[0].country, 'AA');
  assert.equal(stats.zone.topCountries[0].threats, 15);
});

test('parseCfStats: blockedByStatus sums per HTTP status, 4xx/5xx only, sorted', () => {
  const raw = graphqlFixture({
    zoneRows: [
      {
        sum: {
          requests: 1000,
          responseStatusMap: [
            { edgeResponseStatus: 200, requests: 500 }, // < 400 → fora
            { edgeResponseStatus: 403, requests: 900 },
            { edgeResponseStatus: 503, requests: 100 },
            { edgeResponseStatus: 302, requests: 300 }, // redirect → fora
          ],
        },
      },
      {
        sum: {
          requests: 500,
          responseStatusMap: [
            { edgeResponseStatus: 403, requests: 474 }, // adds to the previous day
            { edgeResponseStatus: 429, requests: 2 },
            { edgeResponseStatus: 404, requests: 0 }, // zero → fora
          ],
        },
      },
    ],
  });
  const stats = parseCfStats(raw);
  assert.deepEqual(stats.zone.blockedByStatus, [
    { key: '403', count: 1374 }, // 900 + 474
    { key: '503', count: 100 },
    { key: '429', count: 2 },
  ]);
});

test('parseCfStats: blockedByStatus cuts at the limit and degrades to [] without the field', () => {
  const responseStatusMap = Array.from({ length: 15 }, (_, i) => ({
    edgeResponseStatus: 400 + i, // 400, 401, 402… todos >= 400
    requests: 15 - i, // decrescente
  }));
  const raw = graphqlFixture({ zoneRows: [{ sum: { requests: 150, responseStatusMap } }] });
  const stats = parseCfStats(raw);
  assert.equal(stats.zone.blockedByStatus.length, 10);
  assert.deepEqual(stats.zone.blockedByStatus[0], { key: '400', count: 15 });
  // responseStatusMap ausente → []
  assert.deepEqual(parseCfStats(graphqlFixture({ zoneRows: [{ sum: { requests: 5 } }] })).zone.blockedByStatus, []);
});

// Helper: a CF_FIREWALL_QUERY response (raw firewallEventsAdaptive).
function firewallFixture(events) {
  return { data: { viewer: { zones: [{ firewallEventsAdaptive: events }] } } };
}

test('firewallBreakdown: aggregates the raw events by action and by source, sorted', () => {
  const raw = firewallFixture([
    { action: 'managed_challenge', source: 'firewallCustom' },
    { action: 'managed_challenge', source: 'firewallCustom' },
    { action: 'block', source: 'firewallCustom' },
    { action: 'block', source: 'ratelimit' },
    { action: 'block', source: 'ratelimit' },
    { action: 'js_challenge', source: 'bic' },
  ]);
  const fw = firewallBreakdown(raw);
  assert.deepEqual(fw.firewallByAction, [
    { key: 'block', count: 3 },
    { key: 'managed_challenge', count: 2 },
    { key: 'js_challenge', count: 1 },
  ]);
  assert.deepEqual(fw.firewallBySource, [
    { key: 'firewallCustom', count: 3 },
    { key: 'ratelimit', count: 2 },
    { key: 'bic', count: 1 },
  ]);
});

test('firewallBreakdown: pesa por sampleInterval (amostragem), falta/zero conta como 1', () => {
  const raw = firewallFixture([
    { action: 'block', source: 'firewallCustom', sampleInterval: 5 },
    { action: 'block', source: 'firewallCustom', sampleInterval: 5 },
    { action: 'managed_challenge', source: 'ratelimit' }, // no sampleInterval → 1
    { action: 'skip', source: 'firewallCustom', sampleInterval: 0 }, // 0 → 1
  ]);
  const fw = firewallBreakdown(raw);
  assert.deepEqual(fw.firewallByAction, [
    { key: 'block', count: 10 }, // 5 + 5
    { key: 'managed_challenge', count: 1 },
    { key: 'skip', count: 1 },
  ]);
  assert.deepEqual(fw.firewallBySource, [
    { key: 'firewallCustom', count: 11 }, // 5 + 5 + 1
    { key: 'ratelimit', count: 1 },
  ]);
});

test('firewallBreakdown: a missing field becomes "unknown"; an absent/null shape degrades to []', () => {
  const fw = firewallBreakdown(firewallFixture([{ action: 'block' }, { source: 'ratelimit' }]));
  assert.deepEqual(fw.firewallByAction, [{ key: 'block', count: 1 }, { key: 'unknown', count: 1 }]);
  assert.deepEqual(fw.firewallBySource, [{ key: 'unknown', count: 1 }, { key: 'ratelimit', count: 1 }]);
  assert.deepEqual(firewallBreakdown({}).firewallByAction, []);
  assert.deepEqual(firewallBreakdown(null).firewallBySource, []);
});

test('firewallBreakdown: firewallByCountry crosses the country with its dominant action', () => {
  const fw = firewallBreakdown(firewallFixture([
    { action: 'block', source: 'ratelimit', clientCountryName: 'NL' },
    { action: 'block', source: 'ratelimit', clientCountryName: 'NL' },
    { action: 'managed_challenge', source: 'firewallCustom', clientCountryName: 'NL' },
    { action: 'js_challenge', source: 'bic', clientCountryName: 'DE' },
    { action: 'block', source: 'ratelimit', clientCountryName: 'xx' }, // normaliza p/ 'XX' (sentinela): fora
  ]));
  assert.deepEqual(fw.firewallByCountry, [
    { country: 'NL', action: 'block', count: 2 }, // NL: block=2 domina sobre managed_challenge=1
    { country: 'DE', action: 'js_challenge', count: 1 },
  ]);
});

test('firewallDetailBreakdown: aggregates by URL, user-agent and ASN, weighted by sampleInterval', () => {
  const login = { clientRequestPath: '/wp-login.php', userAgent: 'curl/8.0', clientAsn: 64512, sampleInterval: 2 };
  const raw = firewallFixture([
    ...Array.from({ length: 5 }, () => login), // 5 rows × weight 2
    { clientRequestPath: '/.env', userAgent: 'python-requests/2.31', clientAsn: 64512 }, // no sampleInterval → 1
    { clientRequestPath: '/.env', userAgent: 'Mozilla/5.0', clientAsn: 4837 },
  ]);
  const fw = firewallDetailBreakdown(raw);
  // /.env (2 rows) and the 1-row UAs are below the k threshold: they don't come out.
  assert.deepEqual(fw.firewallByPath, [{ key: '/wp-login.php', count: 10 }]);
  assert.deepEqual(fw.firewallByUserAgent, [{ key: 'curl/8.0', count: 10 }]);
  // The ASN is a coarse aggregate: no threshold, everything counts.
  assert.deepEqual(fw.firewallByAsn, [
    { key: 'AS64512', count: 11 },
    { key: 'AS4837', count: 1 },
  ]);
});

test('firewallDetailBreakdown: exact k threshold — needs k rows AND weight k (path and user-agent)', () => {
  assert.equal(CF_FIREWALL_MIN_COUNT, 5);
  const k = CF_FIREWALL_MIN_COUNT;
  const rows = (n, path, ua, sampleInterval) =>
    Array.from({ length: n }, () => ({ clientRequestPath: path, userAgent: ua, sampleInterval }));
  const fw = firewallDetailBreakdown(firewallFixture([
    // ONE sampled row worth k events: one client's value, must stay out.
    ...rows(1, '/one-row-weight-k', 'ua-one-row-weight-k', k),
    // k-1 rows, weight far above k: still out.
    ...rows(k - 1, '/rows-k-minus-1', 'ua-rows-k-minus-1', 10),
    // exactly k rows of weight 1: in (inclusive cut).
    ...rows(k, '/rows-k', 'ua-rows-k', 1),
  ]));
  assert.deepEqual(fw.firewallByPath.map((r) => r.key), ['/rows-k']);
  assert.deepEqual(fw.firewallByUserAgent.map((r) => r.key), ['ua-rows-k']);
});

test('firewallDetailBreakdown: clientAsn as a string (as Cloudflare returns it) still counts', () => {
  // Regression of the bug that left every production `fw:<day>` snapshot
  // with byAsn {} — the detail query ran, but the ASN was dropped.
  const fw = firewallDetailBreakdown(firewallFixture([
    { clientRequestPath: '/wp-login.php', userAgent: 'curl/8.0', clientAsn: '32613', sampleInterval: 5 },
    { clientRequestPath: '/.env', userAgent: 'curl/8.0', clientAsn: '32613' },
    { clientRequestPath: '/.env', userAgent: 'curl/8.0', clientAsn: 4837 }, // a number is still valid
  ]));
  assert.deepEqual(fw.firewallByAsn, [
    { key: 'AS32613', count: 6 },
    { key: 'AS4837', count: 1 },
  ]);
});

test('firewallDetailBreakdown: never processes clientIP (even if it came in the response), sanitises path/UA and ignores an invalid ASN', () => {
  const hostile = { clientIP: '203.0.113.7', clientRequestPath: '/<script>x</script>', userAgent: 'a'.repeat(200), clientAsn: -1 };
  const fw = firewallDetailBreakdown(firewallFixture([
    ...Array.from({ length: 5 }, () => hostile), // k rows, so path/UA come out
    { clientRequestPath: '', userAgent: '', clientAsn: 0, sampleInterval: 5 },
  ]));
  assert.ok(!JSON.stringify(fw).includes('203.0.113.7'));
  assert.equal(fw.firewallByPath[0].key, '/scriptx/script'); // <> removidos por sanitizeText
  assert.equal(fw.firewallByUserAgent[0].key.length, 140); // truncado (139 + '…')
  assert.deepEqual(fw.firewallByAsn, []); // -1 and 0 are invalid for normalizeAsn
});

test('asnNames/withAsnNames: attaches the description to the ASN, sanitises, and ignores an invalid ASN or empty description', () => {
  const names = asnNames(firewallFixture([
    { clientAsn: '16509', clientASNDescription: 'AMAZON-02' },
    { clientAsn: 16509, clientASNDescription: 'outro nome' }, // a primeira vence
    { clientAsn: 4837, clientASNDescription: '<b>CHINA169</b>' },
    { clientAsn: 64512, clientASNDescription: '' },
    { clientAsn: -1, clientASNDescription: 'INVALIDA' },
  ]));
  assert.deepEqual([...names], [['AS16509', 'AMAZON-02'], ['AS4837', 'bCHINA169/b']]);
  assert.deepEqual(
    withAsnNames([{ key: 'AS16509', count: 3 }, { key: 'AS64512', count: 1 }], names),
    [{ key: 'AS16509', count: 3, name: 'AMAZON-02' }, { key: 'AS64512', count: 1 }],
  );
  assert.equal(asnNames(null).size, 0);
});

test('firewallDetailBreakdown: an absent/null shape degrades to empty lists', () => {
  assert.deepEqual(firewallDetailBreakdown({}).firewallByPath, []);
  assert.deepEqual(firewallDetailBreakdown(null).firewallByUserAgent, []);
  assert.deepEqual(firewallDetailBreakdown(firewallFixture([])).firewallByAsn, []);
});

test('/api/cf-stats: the 2nd request (firewall) fills firewallByAction/Source', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const isFw = JSON.parse(init.body).query.includes('firewallEventsAdaptive');
    if (isFw) {
      return { ok: true, json: async () => firewallFixture([
        { action: 'managed_challenge', source: 'firewallCustom' },
        { action: 'managed_challenge', source: 'firewallCustom' },
        { action: 'block', source: 'ratelimit' },
      ]) };
    }
    return { ok: true, json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 10, threats: 676 } }] }) };
  };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.zone.threats, 676);
    assert.deepEqual(data.zone.firewallByAction, [
      { key: 'managed_challenge', count: 2 },
      { key: 'block', count: 1 },
    ]);
    assert.deepEqual(data.zone.firewallBySource, [
      { key: 'firewallCustom', count: 2 },
      { key: 'ratelimit', count: 1 },
    ]);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats: an error only in the 2nd request (firewall) keeps the core (no 502)', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const isFw = JSON.parse(init.body).query.includes('firewallEventsAdaptive');
    if (isFw) return { ok: true, json: async () => ({ errors: [{ message: 'does not have access to the path' }] }) };
    return { ok: true, json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 10, threats: 5 } }] }) };
  };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200); // core intact — NOT 502
    const data = await res.json();
    assert.equal(data.zone.threats, 5);
    assert.deepEqual(data.zone.firewallByAction, []);
    assert.deepEqual(data.zone.firewallBySource, []);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats: the 3rd request (firewall detail) fills firewallByPath/UserAgent/Asn', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const query = JSON.parse(init.body).query;
    if (query.includes('CfFirewallDetail')) {
      return { ok: true, json: async () => firewallFixture([
        ...Array.from({ length: 5 }, () => ({ clientRequestPath: '/wp-login.php', userAgent: 'curl/8.0', clientAsn: 64512, sampleInterval: 2 })),
        { clientRequestPath: '/rare', userAgent: 'ua-rare/1.0', clientAsn: 64512 }, // 1 event: below k
      ]) };
    }
    if (query.includes('firewallEventsAdaptive')) {
      return { ok: true, json: async () => firewallFixture([{ action: 'block', source: 'ratelimit' }]) };
    }
    return { ok: true, json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 10, threats: 676 } }] }) };
  };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.zone.firewallByPath, [{ key: '/wp-login.php', count: 10 }]);
    assert.deepEqual(data.zone.firewallByUserAgent, [{ key: 'curl/8.0', count: 10 }]);
    assert.deepEqual(data.zone.firewallByAsn, [{ key: 'AS64512', count: 11 }]);
    // The 2nd request stays intact — the two firewall requests are independent.
    assert.deepEqual(data.zone.firewallByAction, [{ key: 'block', count: 1 }]);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats: an error only in the 3rd request (firewall detail) does not wipe the already-filled firewallByAction/Source', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const query = JSON.parse(init.body).query;
    if (query.includes('CfFirewallDetail')) {
      return { ok: true, json: async () => ({ errors: [{ message: 'schema drift' }] }) };
    }
    if (query.includes('firewallEventsAdaptive')) {
      return { ok: true, json: async () => firewallFixture([{ action: 'block', source: 'ratelimit' }]) };
    }
    return { ok: true, json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 10, threats: 5 } }] }) };
  };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200); // core AND firewall action/source intact — NOT 502
    const data = await res.json();
    assert.deepEqual(data.zone.firewallByAction, [{ key: 'block', count: 1 }]);
    assert.deepEqual(data.zone.firewallByPath, []);
    assert.deepEqual(data.zone.firewallByUserAgent, []);
    assert.deepEqual(data.zone.firewallByAsn, []);
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/threat-intel: merges fw:<day> snapshots from several days into firewall7d.byCountry', async () => {
  const env = { KV: fakeKV() };
  const now = Date.now();
  const fwDayKey = (ms) => `fw:${new Date(ms).toISOString().slice(0, 10)}`;
  const DAY_MS = 86_400_000;
  // Today: NL dominates with block=3. Yesterday: NL also showed up, but with
  // managed_challenge=2 — the week's sum (block=3, managed_challenge=2) must
  // still point at 'block' as NL's dominant action.
  env.KV.store.set(fwDayKey(now), JSON.stringify({
    byAction: { block: 3 }, bySource: { ratelimit: 3 },
    byCountry: { NL: { action: 'block', count: 3 }, DE: { action: 'js_challenge', count: 1 } },
    byAsn: { AS1000: 3 },
  }));
  env.KV.store.set(fwDayKey(now - DAY_MS), JSON.stringify({
    byAction: { managed_challenge: 2 }, bySource: { firewallCustom: 2 },
    byCountry: { NL: { action: 'managed_challenge', count: 2 } },
    byAsn: { AS1000: 2, AS2000: 1 },
  }));
  const res = await runFetch(fakeRequest('/api/threat-intel'), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.firewall7d.byAction, [{ key: 'block', count: 3 }, { key: 'managed_challenge', count: 2 }]);
  assert.deepEqual(data.firewall7d.byCountry, [
    { country: 'NL', action: 'block', count: 3, total: 5 },
    { country: 'DE', action: 'js_challenge', count: 1, total: 1 },
  ]);
  // AS1000 showed up on both days (3 + 2 = 5) — the week's sum, not just
  // the last day, decides the order.
  assert.deepEqual(data.firewall7d.byAsn, [{ key: 'AS1000', count: 5 }, { key: 'AS2000', count: 1 }]);
  // daily: 7 days (even those without a snapshot), oldest to newest, today
  // last with that day's raw byAction.
  assert.equal(data.firewall7d.daily.length, 7);
  assert.equal(data.firewall7d.daily[6].date, new Date(now).toISOString().slice(0, 10));
  assert.deepEqual(data.firewall7d.daily[6].byAction, { block: 3 });
  assert.deepEqual(data.firewall7d.daily[5].byAction, { managed_challenge: 2 });
  assert.deepEqual(data.firewall7d.daily[0].byAction, {});
});

test('/api/cf-stats: 200 with the summary when the GraphQL API answers', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization };
    return {
      ok: true,
      json: async () => graphqlFixture({
        zoneRows: [{ sum: { requests: 10, cachedRequests: 5, bytes: 1000, threats: 0 } }],
        workerRows: [{ sum: { requests: 4, errors: 0 } }],
      }),
    };
  };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.zone.requests, 10);
    assert.equal(data.worker.requests, 4);
    assert.equal(captured.auth, 'Bearer tok');
    assert.equal(captured.body.variables.zoneTag, 'zone123');
    assert.equal(captured.body.variables.accountTag, 'acc456');
    assert.equal(captured.body.variables.scriptName, 'personal-site-worker');
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats: without CF_API_TOKEN/IDs configured → 502 (the panel shows the fallback)', async () => {
  const env = { KV: fakeKV() };
  const res = await runFetch(fakeRequest('/api/cf-stats'), env);
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'upstream_error' });
});

test('/api/cf-stats?refresh=1: ignores the existing cache and writes a new entry', async () => {
  const env = {
    RATE_SALT: 'test',
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  // old cache, still valid, without the topCountries field (pre-refresh shape)
  env.KV.store.set('cache:cfstats', JSON.stringify({
    data: { zone: { requests: 1 }, worker: {}, fetchedAt: 1 },
    exp: Date.now() + 3600_000,
  }));
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 99, threats: 5 } }] }),
  });
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.10' }), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.zone.requests, 99); // came from the new fetch, not from the old cache
    const stored = JSON.parse(env.KV.store.get('cache:cfstats'));
    assert.equal(stored.data.zone.requests, 99); // a cache ficou atualizada
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats: 200 returns blockedByStatus from responseStatusMap', async () => {
  const env = {
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => graphqlFixture({
      zoneRows: [{ sum: { requests: 10, threats: 676, responseStatusMap: [
        { edgeResponseStatus: 200, requests: 1443 },
        { edgeResponseStatus: 403, requests: 1374 },
      ] } }],
    }),
  });
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats'), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.zone.blockedByStatus, [{ key: '403', count: 1374 }]); // 200 stays out
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats?refresh=1: 3/10 min rate limit', async () => {
  const kv = fakeKV();
  let puts = 0;
  const origPut = kv.put.bind(kv);
  kv.put = async (...args) => { puts += 1; return origPut(...args); };
  const env = {
    RATE_SALT: 'test',
    KV: kv,
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const ip = '203.0.113.11';
  const id = await clientHash(ip, dailySalt('test'));
  kv.store.set(`rl:cfstats:${id}`, JSON.stringify({ count: 3, windowStart: Date.now() }));

  const res = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip }), env);
  assert.equal(res.status, 429);
  assert.ok(res.headers.get('retry-after'));
  assert.equal(puts, 0, 'a 429 must not cost a KV write');
});

// ---------- global cap on manual refreshes (/api/cf-stats?refresh=1) ----------
// Finding from the 2026-07 security review (round 4, N2): this route's
// per-client rate limit (3/10 min) still allows up to 432 writes/day per IP
// — without a global cap, the same risk class as gap #1 (the rate limiter),
// just applied too late to this path. The cap itself is global (not per
// route) by design — see REFRESH_WRITE_CAP in src/index.js — to cover any
// future manual-refresh route with no extra effort.

test('/api/cf-stats?refresh=1: the global cap at its ceiling degrades to the existing cache, with no new GraphQL API request', async () => {
  const env = {
    RATE_SALT: 'test',
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const now = Date.now();
  const capKey = `refreshcap:d:${new Date(now).toISOString().slice(0, 10)}`;
  env.KV.store.set(capKey, JSON.stringify({ count: 40, windowStart: now })); // ceiling in writes (2 per refresh)
  env.KV.store.set('cache:cfstats', JSON.stringify({
    data: { zone: { requests: 7 }, worker: {}, fetchedAt: 1 },
    exp: now + 3600_000,
  }));

  const orig = globalThis.fetch;
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; return { ok: true, json: async () => graphqlFixture({}) }; };
  try {
    const res = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.204' }), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.zone.requests, 7); // came from the existing cache
    assert.equal(fetched, false, 'with the shared cap at its ceiling, it must not repeat the GraphQL API request');
  } finally {
    globalThis.fetch = orig;
  }
});

test('global manual-refresh cap: accumulates across requests, it is not per client', async () => {
  const env = {
    RATE_SALT: 'test',
    KV: fakeKV(),
    CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
  };
  const orig = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => graphqlFixture({}) });
  try {
    const r1 = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.202' }), env);
    assert.equal(r1.status, 200);
    const capKey = [...env.KV.store.keys()].find((k) => k.startsWith('refreshcap:'));
    assert.ok(capKey, 'should have created the global refresh cap counter');
    assert.equal(JSON.parse(env.KV.store.get(capKey)).count, 2); // 2 writes per refresh (counter + cache)

    // another client (a different IP, so the per-client rate limit is not hit)
    const r2 = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.203' }), env);
    assert.equal(r2.status, 200);
    assert.equal(
      JSON.parse(env.KV.store.get(capKey)).count,
      4,
      'the global counter accumulates across requests from different clients',
    );
  } finally {
    globalThis.fetch = orig;
  }
});

// ---------- Espelho (/api/mirror) ----------

test('serverView: sanitises, validates country/ASN and returns the requester IP', () => {
  const headers = new Map([
    ['user-agent', 'Mozilla/5.0 (X11; Linux) Chrome/126'],
    ['accept-language', 'pt-PT,pt;q=0.9,en;q=0.8'],
    ['referer', 'https://danielmala.co/ferramentas/'],
    ['cf-connecting-ip', '203.0.113.9'],
  ]);
  const get = (k) => headers.get(String(k).toLowerCase()) ?? null;
  const cf = {
    tlsVersion: 'TLSv1.3', tlsCipher: 'AEAD-AES128-GCM-SHA256', httpProtocol: 'HTTP/3',
    country: 'PT', asn: 3243, asOrganization: 'MEO', colo: 'LIS',
  };
  const v = serverView(get, cf);
  assert.equal(v.tlsVersion, 'TLSv1.3');
  assert.equal(v.httpProtocol, 'HTTP/3');
  assert.equal(v.country, 'PT');
  assert.equal(v.asn, 3243);
  assert.equal(v.asOrganization, 'MEO');
  assert.equal(v.refererPresent, true);
  assert.equal(v.ip, '203.0.113.9');
  assert.equal(v.ipVersion, 4);
  // The referer value never leaves — only its presence.
  assert.ok(!JSON.stringify(v).includes('/ferramentas/'));
});

test('serverView: a cf-connecting-ip forged with HTML is not echoed (fail-closed → null)', () => {
  const v = serverView((k) => (k === 'cf-connecting-ip' ? '<img src=x onerror=alert(1)>' : null));
  assert.equal(v.ip, null);
  assert.equal(v.ipVersion, null);
});

test('normalizeIp: IPv4 — octet limits, leading zeros and lists', () => {
  assert.deepEqual(normalizeIp('255.255.255.255'), { ip: '255.255.255.255', version: 4 });
  assert.deepEqual(normalizeIp('0.0.0.0'), { ip: '0.0.0.0', version: 4 });
  assert.equal(normalizeIp('256.0.0.1'), null);
  assert.equal(normalizeIp('192.0.2.01'), null); // ambiguous octal
  assert.equal(normalizeIp('192.0.2'), null);
  assert.equal(normalizeIp('192.0.2.1.5'), null);
  assert.equal(normalizeIp('192.0.2.1:443'), null);
  assert.equal(normalizeIp('192.0.2.1, 198.51.100.1'), null); // an X-Forwarded-For style list
  assert.equal(normalizeIp(' 192.0.2.1'), null);
  assert.equal(normalizeIp(''), null);
  assert.equal(normalizeIp(null), null);
});

test('normalizeIp: IPv6 — RFC 4291 (::, embedded IPv4), group count and zone ID', () => {
  assert.deepEqual(normalizeIp('2001:DB8::1'), { ip: '2001:db8::1', version: 6 });
  assert.deepEqual(normalizeIp('::'), { ip: '::', version: 6 });
  assert.deepEqual(normalizeIp('::ffff:192.0.2.1'), { ip: '::ffff:192.0.2.1', version: 6 });
  assert.deepEqual(normalizeIp('1:2:3:4:5:6:7:8'), { ip: '1:2:3:4:5:6:7:8', version: 6 });
  assert.deepEqual(normalizeIp('1:2:3:4:5:6:192.0.2.1'), { ip: '1:2:3:4:5:6:192.0.2.1', version: 6 });
  // An IPv6's maximum text length (45 chars) passes; 46 does not.
  const max = 'ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255';
  assert.equal(max.length, 45);
  assert.deepEqual(normalizeIp(max), { ip: max, version: 6 });
  assert.equal(normalizeIp(`0${max}`), null);
  assert.equal(normalizeIp('1:2:3:4:5:6:7'), null); // 7 groups without ::
  assert.equal(normalizeIp('1:2:3:4:5:6:7:8:9'), null);
  assert.equal(normalizeIp('1:2:3:4::5:6:7:8'), null); // :: with 8 explicit groups
  assert.equal(normalizeIp('1::2::3'), null);
  assert.equal(normalizeIp('1:::2'), null);
  assert.equal(normalizeIp(':1:2:3:4:5:6:7'), null);
  assert.equal(normalizeIp('12345::1'), null);
  assert.equal(normalizeIp('1.2.3.4::1'), null); // IPv4 outside the tail
  assert.equal(normalizeIp('::ffff:256.0.0.1'), null);
  assert.equal(normalizeIp('fe80::1%eth0'), null);
});

test('serverView: a forged country becomes XX; an invalid ASN becomes null; empty fields null', () => {
  const v = serverView(() => null, { country: 'ZZZ', asn: -1 });
  assert.equal(v.country, 'XX');
  assert.equal(v.asn, null);
  assert.equal(v.userAgent, null);
  assert.equal(v.refererPresent, false);
});

test('serverView: dnt and sec-gpc recognised', () => {
  assert.equal(serverView((k) => (k === 'dnt' ? '1' : null)).dnt, 'dnt');
  assert.equal(serverView((k) => (k === 'sec-gpc' ? '1' : null)).dnt, 'gpc');
  assert.equal(serverView(() => null).dnt, 'unset');
});

test('/api/mirror: 200 with the requester IP, nothing persisted, no-store, and a rate limit after 30/min', async () => {
  const env = { KV: fakeKV(), RATE_SALT: 's' };
  const mkReq = () => ({
    url: 'https://danielmala.co/api/mirror',
    method: 'GET',
    headers: { get: (k) => (String(k).toLowerCase() === 'cf-connecting-ip' ? '198.51.100.7' : String(k).toLowerCase() === 'user-agent' ? 'UA/1.0' : null) },
    cf: { tlsVersion: 'TLSv1.3', country: 'PT', asn: 3243 },
  });
  const res = await runFetch(mkReq(), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.tlsVersion, 'TLSv1.3');
  assert.equal(body.ip, '198.51.100.7');
  // Returned, never stored: nothing in KV (keys or values) contains the IP —
  // the rate limit only uses a hash.
  for (const [k, v] of env.KV.store) {
    assert.ok(!`${k}${JSON.stringify(v)}`.includes('198.51.100.7'), `IP persisted in ${k}`);
  }

  // Exhaust the bucket (1 of 30 already spent).
  let last;
  for (let i = 0; i < 40; i++) last = await runFetch(mkReq(), env);
  assert.equal(last.status, 429);
});

// ---------- Threat Intelligence (aggregate.js) ----------

// ---------- mergeFirewall7d (the "Mitigation per day" dashboard) ----------

test('mergeFirewall7d: tops equal to the old readFirewall7d embedded in index.js', () => {
  // Same scenario as the '/api/threat-intel merges fw:<day> snapshots…'
  // integration test — NL dominates today with block=3, yesterday with
  // managed_challenge=2; the week's sum still points at 'block' as NL's
  // dominant action.
  const fw = mergeFirewall7d([
    {
      date: '2026-08-05',
      snap: {
        byAction: { block: 3 }, bySource: { ratelimit: 3 },
        byCountry: { NL: { action: 'block', count: 3 }, DE: { action: 'js_challenge', count: 1 } },
        byAsn: { AS1000: 3 },
      },
    },
    {
      date: '2026-08-04',
      snap: {
        byAction: { managed_challenge: 2 }, bySource: { firewallCustom: 2 },
        byCountry: { NL: { action: 'managed_challenge', count: 2 } },
        byAsn: { AS1000: 2, AS2000: 1 },
      },
    },
  ]);
  assert.deepEqual(fw.byAction, [{ key: 'block', count: 3 }, { key: 'managed_challenge', count: 2 }]);
  assert.deepEqual(fw.byCountry, [
    { country: 'NL', action: 'block', count: 3, total: 5 },
    { country: 'DE', action: 'js_challenge', count: 1, total: 1 },
  ]);
  assert.deepEqual(fw.byAsn, [{ key: 'AS1000', count: 5 }, { key: 'AS2000', count: 1 }]);
});

test('mergeFirewall7d: daily is sorted oldest to newest, with the raw byAction per day', () => {
  // Entries passed out of order (the caller doesn't guarantee order) and a
  // day without a snapshot (snap null) — it must still appear, with
  // byAction {}.
  const fw = mergeFirewall7d([
    { date: '2026-08-03', snap: { byAction: { block: 5 } } },
    { date: '2026-08-05', snap: { byAction: { skip: 10, block: 1 } } },
    { date: '2026-08-04', snap: null },
  ]);
  assert.deepEqual(fw.daily, [
    { date: '2026-08-03', byAction: { block: 5 } },
    { date: '2026-08-04', byAction: {} },
    { date: '2026-08-05', byAction: { skip: 10, block: 1 } },
  ]);
});

test('mergeFirewall7d: empty input does not break', () => {
  const fw = mergeFirewall7d([]);
  assert.deepEqual(fw.byAction, []);
  assert.deepEqual(fw.byCountry, []);
  assert.deepEqual(fw.daily, []);
});

// ---------- Core Web Vitals (vitals.js) ----------

test('normalizeVitals: accepts valid values, rejects junk', () => {
  assert.deepEqual(normalizeVitals({ lcp: 1800, cls: 0.05, inp: 120, ttfb: 300 }), { lcp: 1800, cls: 0.05, inp: 120, ttfb: 300 });
  // out-of-range fields are dropped; a numeric string is accepted
  assert.deepEqual(normalizeVitals({ lcp: '2000', cls: -1, inp: 999999999 }), { lcp: 2000 });
  assert.equal(normalizeVitals({ foo: 1 }), null);
  assert.equal(normalizeVitals(null), null);
});

test('vitalsStats: p75 and rating from the histogram', () => {
  const b = emptyVitalsBucket();
  // 4 LCP samples: 1000,1000,1000,3000 → p75 (cum≥3) falls in the 1000 bucket = "good"
  addVitals(b, { lcp: 1000 });
  addVitals(b, { lcp: 1000 });
  addVitals(b, { lcp: 1000 });
  addVitals(b, { lcp: 3000 });
  const stats = vitalsStats([b]);
  assert.equal(stats.samples, 4);
  assert.equal(stats.metrics.lcp.p75, 1000);
  assert.equal(stats.metrics.lcp.rating, 'good');
  // a metric with no samples → null
  assert.equal(stats.metrics.cls, null);
});

test('vitalsStats: LCP mau classifica poor; merge soma histogramas', () => {
  const b1 = emptyVitalsBucket();
  for (let i = 0; i < 3; i++) addVitals(b1, { lcp: 6000 });
  const b2 = emptyVitalsBucket();
  addVitals(b2, { lcp: 6000 });
  const merged = mergeVitalsBuckets([b1, b2]);
  assert.equal(merged.count, 4);
  const stats = vitalsStats([b1, b2]);
  assert.equal(stats.metrics.lcp.rating, 'poor');
  assert.equal(stats.metrics.lcp.samples, 4);
});

// ---------- security audit of 2026-09-25 (not published) ----------
// Regressions for the audit's findings: KV writes from anonymous requests
// must fit within the account's daily budget (~1,000/day on Free).

/** A fake Cache API (Map per URL), with the same match/put contract. */
function fakeEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(url) {
      const v = store.get(String(url));
      return v === undefined ? undefined : new Response(v);
    },
    async put(url, res) { store.set(String(url), await res.text()); },
  };
}

/** Runs `fn` with `caches.default` defined (Cloudflare runtime) and restores it at the end. */
async function withEdgeCache(fn) {
  const cache = fakeEdgeCache();
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prev = globalThis.caches;
  globalThis.caches = { default: cache };
  try {
    return await fn(cache);
  } finally {
    if (had) globalThis.caches = prev;
    else delete globalThis.caches;
  }
}

/** Counts puts in the fake KV, by key prefix. */
function countingKV() {
  const kv = fakeKV();
  kv.puts = {};
  const orig = kv.put.bind(kv);
  kv.put = async (key, ...rest) => {
    const prefix = key.split(':')[0];
    kv.puts[prefix] = (kv.puts[prefix] ?? 0) + 1;
    return orig(key, ...rest);
  };
  kv.total = () => Object.values(kv.puts).reduce((a, b) => a + b, 0);
  return kv;
}

/** Date.now simulado durante `fn`. */
async function withClock(start, fn) {
  const orig = Date.now;
  let t = start;
  Date.now = () => t;
  try {
    return await fn({ advance: (ms) => { t += ms; }, now: () => t });
  } finally {
    Date.now = orig;
  }
}

test('underCap: `cost` counts writes, not events', () => {
  const now = 1_000_000;
  const cfg = { now, windowMs: 1000, max: 10, cost: 4 };
  const a = underCap(null, cfg);
  assert.deepEqual(a, { allowed: true, state: { count: 4, windowStart: now } });
  const b = underCap(a.state, cfg);
  assert.equal(b.state.count, 8);
  // 8 + 4 > 10: recusado, contagem inalterada
  const c = underCap(b.state, cfg);
  assert.equal(c.allowed, false);
  assert.equal(c.state.count, 8);
  // without cost it still counts 1 (compatible)
  assert.equal(underCap(null, { now, windowMs: 1000, max: 1 }).state.count, 1);
});

test('cached: repeated public GETs stay within the daily write budget (medium finding)', async () => {
  // Reproduces the finding (then with /api/honeypot and /api/map, 60 s TTL;
  // today /api/vitals, 120 s, and /api/threat-intel): each route every 61 s
  // for 24 simulated hours. Before: ~3,500 `cache:*` puts, no ceiling.
  const kv = countingKV();
  const env = { KV: kv, RATE_SALT: 'test' };
  await withClock(Date.parse('2026-09-25T00:00:30Z'), async ({ advance }) => {
    for (let i = 0; i < 24 * 60; i += 1) {
      for (const route of ['/api/vitals', '/api/threat-intel']) {
        const res = await runFetch(fakeRequest(route), env);
        assert.equal(res.status, 200);
      }
      advance(61_000);
      if (Date.now() >= Date.parse('2026-09-26T00:00:00Z')) break;
    }
  });
  // CACHE_WRITE_CAP budget = 80 writes (counter included)
  assert.ok(kv.total() <= 80, `puts no KV: ${JSON.stringify(kv.puts)}`);
});

test('cached: with the budget exhausted it serves the stale value without rewriting', async () => {
  const kv = countingKV();
  const env = { KV: kv };
  const now = Date.now();
  kv.store.set(`cachecap:d:${new Date(now).toISOString().slice(0, 10)}`, JSON.stringify({ count: 80, windowStart: now }));
  kv.store.set('cache:vitals', JSON.stringify({ data: { stale: 42 }, exp: now - 1000 }));
  const logs = [];
  const origError = console.error;
  console.error = (...a) => logs.push(a.map(String).join(' '));
  try {
    const res = await runFetch(fakeRequest('/api/vitals'), env);
    assert.equal((await res.json()).stale, 42);
  } finally {
    console.error = origError;
  }
  assert.equal(kv.total(), 0);
  assert.ok(logs.some((l) => l.includes('cache_write_cap_exhausted')));
});

test('scheduled: the cron warms the caches even with the request budget exhausted', async () => {
  const kv = countingKV();
  const env = { KV: kv };
  const now = Date.now();
  kv.store.set(`cachecap:d:${new Date(now).toISOString().slice(0, 10)}`, JSON.stringify({ count: 80, windowStart: now }));
  await runScheduled(env);
  assert.ok(kv.store.has('cache:firewall7d'), 'the cron does not go through the request budget');
  // /api/vitals is warmed too: with the request budget spent, it used to
  // freeze for the rest of the UTC day.
  const vitals = JSON.parse(kv.store.get('cache:vitals'));
  const ttlMs = vitals.exp - now;
  assert.ok(ttlMs > 29 * 60_000 && ttlMs <= 30 * 60_000 + 5_000, `vitals TTL ${ttlMs} ms`);
});

// ---------- ADR 0022: cleaning up what the internal honeypot left in KV ----------
// `iplist` kept published origin IPs (ADR 0020). With the honeypot out of
// the Worker, the cron has to delete them — and, after that, must not spend
// writes on every tick (the account ceiling is ~1,000/day).

test('scheduled: deletes iplist/recent/meta and the old threat-intel cache (with `ips`)', async () => {
  const kv = countingKV();
  const env = { KV: kv };
  kv.store.set('iplist', JSON.stringify({ '203.0.113.9': { lastSeen: Date.now() } }));
  kv.store.set('recent', JSON.stringify([{ path: '/.env' }]));
  kv.store.set('meta', JSON.stringify({ firstScanTs: 1 }));
  kv.store.set('cache:map', JSON.stringify({ data: {}, exp: Date.now() + 60_000 }));
  kv.store.set('cache:threatintel', JSON.stringify({ data: { ips: [{ ip: '203.0.113.9' }] }, exp: Date.now() + 3600_000 }));
  await runScheduled(env);
  for (const key of ['iplist', 'recent', 'meta', 'cache:map', 'cache:threatintel']) {
    assert.equal(kv.store.has(key), false, key);
  }
  assert.ok(JSON.parse(kv.store.get('cache:firewall7d')).data.firewall7d);
});

test('scheduled: with nothing old to delete, the cleanup neither deletes the new cache nor writes', async () => {
  const kv = countingKV();
  const deletes = [];
  const origDelete = kv.delete.bind(kv);
  kv.delete = async (key) => { deletes.push(key); return origDelete(key); };
  const env = { KV: kv };
  const fresh = { data: { firewall7d: { byAction: [] } }, exp: Date.now() + 3600_000 };
  kv.store.set('cache:firewall7d', JSON.stringify(fresh));
  await runScheduled(env);
  assert.deepEqual(deletes, []);
  assert.deepEqual(JSON.parse(kv.store.get('cache:firewall7d')), fresh);
});

// The 1st request after the deploy arrives before the cron: the old caches
// (KV and Cache API), still within their TTL and with IPs, must not be
// served.
test('/api/threat-intel: caches from before ADR 0022 (KV and Cache API) are never served', async () => {
  await withEdgeCache(async (cache) => {
    const env = { KV: fakeKV() };
    const legacy = { ips: [{ ip: '203.0.113.9' }], firewall7d: {} };
    env.KV.store.set('cache:threatintel', JSON.stringify({ data: legacy, exp: Date.now() + 3600_000 }));
    const req = fakeRequest('/api/threat-intel');
    cache.store.set(new URL('/api/__cache/threatintel', req.url).href, JSON.stringify(legacy));
    const res = await runFetch(req, env);
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(await res.json()), ['firewall7d']);
  });
});

test('/api/threat-intel: only the firewall, never IPs', async () => {
  const env = { KV: fakeKV() };
  env.KV.store.set('iplist', JSON.stringify({ '203.0.113.9': { lastSeen: Date.now() } }));
  const res = await runFetch(fakeRequest('/api/threat-intel'), env);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(await res.json()), ['firewall7d']);
});

test('rate limit: with the Cache API the per-client state does not write to KV and still limits', async () => {
  await withEdgeCache(async (cache) => {
    const kv = countingKV();
    const env = { KV: kv, RATE_SALT: 'test' };
    for (let i = 0; i < 30; i += 1) {
      const res = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.50' }), env);
      assert.equal(res.status, 200);
    }
    const blocked = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.50' }), env);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    // another client is not affected (no global ceiling to exhaust)
    const other = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.51' }), env);
    assert.equal(other.status, 200);
    assert.equal(kv.total(), 0, `puts no KV: ${JSON.stringify(kv.puts)}`);
    assert.ok([...cache.store.keys()].every((k) => k.startsWith('https://danielmala.co/api/__cache/')));
  });
});

test('pwned-range: per-prefix cache in the Cache API, no KV writes', async () => {
  await withEdgeCache(async () => {
    const kv = countingKV();
    const env = { KV: kv, RATE_SALT: 'test' };
    const orig = globalThis.fetch;
    let upstream = 0;
    globalThis.fetch = async () => { upstream += 1; return { ok: true, status: 200, text: async () => 'ABCDEF0123456789ABCDEF0123456789ABC:3\r\n' }; };
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await runFetch(fakeRequest('/api/pwned-range?prefix=21BD1', { ip: '203.0.113.60' }), env);
        assert.equal(res.status, 200);
      }
    } finally {
      globalThis.fetch = orig;
    }
    assert.equal(upstream, 1, 'the 2nd request for the same prefix comes from the cache');
    assert.equal(kv.total(), 0);
  });
});

test('budget: a single IP, only through capped paths, stays within the account daily writes (low finding)', async () => {
  // Reproduces the finding: 20 new prefixes/min on /api/pwned-range for 16
  // min, from the same IP. Before: 1,141 KV puts (with the hits on the
  // internal honeypot's decoys, which left with ADR 0022).
  await withEdgeCache(async () => {
    const kv = countingKV();
    const env = { KV: kv, RATE_SALT: 'test' };
    const orig = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '' });
    try {
      await withClock(Date.parse('2026-09-25T10:00:00Z'), async ({ advance }) => {
        let n = 0x10000;
        for (let m = 0; m < 16; m += 1) {
          for (let i = 0; i < 20; i += 1) {
            n += 1;
            await runFetch(fakeRequest(`/api/pwned-range?prefix=${n.toString(16).toUpperCase()}`, { ip: '8.8.8.8' }), env);
          }
          advance(61_000);
        }
      });
    } finally {
      globalThis.fetch = orig;
    }
    // rate limit and per-prefix cache live in the Cache API: zero KV writes
    assert.equal(kv.total(), 0, `puts no KV: ${JSON.stringify(kv.puts)}`);
    assert.equal(kv.puts.rl ?? 0, 0);
    assert.equal(kv.puts.cache ?? 0, 0);
  });
});

test('edgecache: key on the request origin, JSON round trip, junk → null', async () => {
  const cache = fakeEdgeCache();
  const url = edgeKey('https://danielmala.co/api/mirror?x=1', 'rl:mirror:abc');
  assert.equal(url, 'https://danielmala.co/api/__cache/rl%3Amirror%3Aabc');
  await edgePutJSON(cache, url, { count: 1 }, 0.2);
  assert.deepEqual(await edgeGetJSON(cache, url), { count: 1 });
  cache.store.set(url, 'not json');
  assert.equal(await edgeGetJSON(cache, url), null);
  assert.equal(await edgeGetJSON(cache, `${url}x`), null);
});

test('POST /api/vitals: a rate limiter failure gives the uniform 204, not an exception', async () => {
  const env = {
    RATE_SALT: 'test',
    KV: { async get() { throw new Error('kv down'); }, async put() { throw new Error('kv down'); } },
  };
  const req = { ...fakeRequest('/api/vitals', { method: 'POST', ip: '203.0.113.70' }), text: async () => '{}' };
  const origError = console.error;
  console.error = () => {};
  try {
    const res = await runFetch(req, env);
    assert.equal(res.status, 204);
  } finally {
    console.error = origError;
  }
});

// ---------- CodeRabbit review of PR #183: the Cache API is best-effort ----------

test('edgeCached: a Cache API failure (match/put) does not become a 502 — it computes and answers', async () => {
  const broken = {
    async match() { throw new Error('cache down'); },
    async put() { throw new Error('cache down'); },
  };
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prev = globalThis.caches;
  globalThis.caches = { default: broken };
  const origError = console.error;
  const logs = [];
  console.error = (...a) => logs.push(a.map(String).join(' '));
  try {
    const env = { KV: fakeKV() };
    const res = await runFetch(fakeRequest('/api/vitals'), env);
    assert.equal(res.status, 200);
    assert.equal(typeof (await res.json()), 'object');
    assert.ok(logs.some((l) => l.includes('edge_cache_read_failed')));
    assert.ok(logs.some((l) => l.includes('edge_cache_write_failed')));
  } finally {
    console.error = origError;
    if (had) globalThis.caches = prev;
    else delete globalThis.caches;
  }
});

test('/api/pwned-range: a Cache API failure never logs the prefix of the hash', async () => {
  const fail = async () => { throw new Error('cache down'); };
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prev = globalThis.caches;
  const origFetch = globalThis.fetch;
  const origError = console.error;
  const logs = [];
  globalThis.caches = { default: { match: fail, put: fail } };
  globalThis.fetch = async () => new Response('0018A45C4D1DEF81644B54AB7F969B88D65:1');
  console.error = (...a) => logs.push(a.map(String).join(' '));
  try {
    const env = { KV: fakeKV(), RATE_SALT: 'test' };
    const res = await runFetch(fakeRequest('/api/pwned-range?prefix=21BD1'), env);
    assert.equal(res.status, 200);
    assert.ok(logs.some((l) => l.startsWith('edge_cache_write_failed pwned')));
    assert.ok(logs.every((l) => !l.includes('21BD1')), logs.join('\n'));
  } finally {
    console.error = origError;
    globalThis.fetch = origFetch;
    if (had) globalThis.caches = prev;
    else delete globalThis.caches;
  }
});

test('rate limit: a Cache API failure falls back to the KV path (still limits, no 502)', async () => {
  const broken = {
    async match() { throw new Error('cache down'); },
    async put() { throw new Error('cache down'); },
  };
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'caches');
  const prev = globalThis.caches;
  globalThis.caches = { default: broken };
  const origError = console.error;
  console.error = () => {};
  try {
    const env = { KV: fakeKV(), RATE_SALT: 'test' };
    const ok = await runFetch(fakeRequest('/api/mirror', { ip: '203.0.113.80' }), env);
    assert.equal(ok.status, 200);
    assert.ok([...env.KV.store.keys()].some((k) => k.startsWith('rl:mirror:')), 'per-client state went to KV');
  } finally {
    console.error = origError;
    if (had) globalThis.caches = prev;
    else delete globalThis.caches;
  }
});

test('threat-intel/ct/cf-stats also go through the Cache API (no KV on repeated requests)', async () => {
  await withEdgeCache(async (cache) => {
    const env = { KV: countingKV() };
    const now = Date.now();
    env.KV.store.set('cache:ct', JSON.stringify({ data: { items: [] }, exp: now + 3600_000 }));
    let reads = 0;
    const origGet = env.KV.get.bind(env.KV);
    env.KV.get = async (...a) => { reads += 1; return origGet(...a); };
    await runFetch(fakeRequest('/api/ct'), env);
    const readsAfterFirst = reads;
    await runFetch(fakeRequest('/api/ct'), env);
    assert.equal(reads, readsAfterFirst, '2nd request served by the Cache API, without reading KV');
    assert.ok([...cache.store.keys()].some((k) => k.endsWith('/api/__cache/ct')));
  });
});

// ---------- security review (cloudflare/security-audit-skill audit) ----------

const CF_ENV = {
  CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'zone123', CF_ACCOUNT_ID: 'acc456', CF_WORKER_SCRIPT: 'personal-site-worker',
};

/** A fake Cloudflare GraphQL fetch: core + one `block` firewall event. */
function stubCfGraphql() {
  return async (_url, init) => {
    const isFw = JSON.parse(init.body).query.includes('firewallEventsAdaptive');
    if (isFw) return { ok: true, json: async () => firewallFixture([{ action: 'block', source: 'firewallCustom' }]) };
    return { ok: true, json: async () => graphqlFixture({ zoneRows: [{ sum: { requests: 10, threats: 1 } }] }) };
  };
}

test('scheduled: a cache:cfstats refresh made by a request does not prevent the fw:<day> snapshot', async () => {
  // Before, the snapshot only ran inside the cron's producer: an anonymous
  // `?refresh=1` (~4×/day, within every limit) kept the cache always fresh,
  // the cron never ran the producer and the 7-day panel stayed empty.
  const orig = globalThis.fetch;
  globalThis.fetch = stubCfGraphql();
  try {
    await withClock(Date.parse('2026-10-05T03:00:00Z'), async ({ advance }) => {
      const env = { KV: countingKV(), RATE_SALT: 'sal', ...CF_ENV };
      const res = await runFetch(fakeRequest('/api/cf-stats?refresh=1', { ip: '203.0.113.9' }), env);
      assert.equal(res.status, 200);
      advance(30 * 60_000); // next cron tick: the cache is still fresh (6 h)
      await runScheduled(env);
      assert.deepEqual(JSON.parse(env.KV.store.get('fw:2026-10-05')).byAction, { block: 1 });
    });
  } finally {
    globalThis.fetch = orig;
  }
});

test('scheduled: the snapshot is for the fetch day, and a tick with no new data does not write again', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = stubCfGraphql();
  try {
    await withClock(Date.parse('2026-10-05T23:50:00Z'), async ({ advance }) => {
      const env = { KV: countingKV(), ...CF_ENV };
      await runScheduled(env); // fetch at 23:50
      assert.equal(env.KV.puts.fw, 1);
      advance(10 * 60_000); // 00:00 the next day, same cache
      await runScheduled(env);
      assert.equal(env.KV.puts.fw, 1, 'no new fetch, no write');
      assert.equal(env.KV.store.has('fw:2026-10-06'), false, 'the same 24 h are not duplicated on the next day');
    });
  } finally {
    globalThis.fetch = orig;
  }
});

test('/api/cf-stats?refresh=1 stores cache:cfstats with the same retention (with stale grace) as a normal GET', async () => {
  // Without the stale window, the copy vanished ~1 min after expiring and,
  // with the write budget exhausted, every GET started calling GraphQL.
  const ttlOf = async (path) => {
    const kv = fakeKV();
    let ttl = null;
    const put = kv.put.bind(kv);
    kv.put = async (key, value, opts) => { if (key === 'cache:cfstats') ttl = opts?.expirationTtl; return put(key, value, opts); };
    await runFetch(fakeRequest(path, { ip: '203.0.113.9' }), { KV: kv, RATE_SALT: 'sal', ...CF_ENV });
    return ttl;
  };
  const orig = globalThis.fetch;
  globalThis.fetch = stubCfGraphql();
  try {
    const viaGet = await ttlOf('/api/cf-stats');
    const viaRefresh = await ttlOf('/api/cf-stats?refresh=1');
    assert.ok(viaGet > 6 * 3600, 'the normal GET already keeps more than the logical TTL');
    assert.equal(viaRefresh, viaGet);
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchRange: above the ceiling it fails instead of truncating silently (exact limit)', async () => {
  const body = (n) => Array.from({ length: n }, (_, i) => `${i.toString(16).toUpperCase().padStart(35, '0')}:1`).join('\r\n');
  const orig = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, text: async () => body(MAX_RANGE_ENTRIES) });
    assert.equal((await fetchRange('ABCDE')).length, MAX_RANGE_ENTRIES);
    globalThis.fetch = async () => ({ ok: true, text: async () => body(MAX_RANGE_ENTRIES + 1) });
    await assert.rejects(fetchRange('ABCDE'), /hibp_range_too_large/);
    // an empty range = a broken response, not "no suffix"
    globalThis.fetch = async () => ({ ok: true, text: async () => '' });
    await assert.rejects(fetchRange('ABCDE'), /hibp_range_empty/);
    globalThis.fetch = async () => ({ ok: true, text: async () => body(MAX_RANGE_ENTRIES + 1) });
    // through the route: 502 (the client shows "unavailable"), never a truncated list
    const res = await runFetch(fakeRequest('/api/pwned-range?prefix=ABCDE', { ip: '203.0.113.80' }), { KV: fakeKV(), RATE_SALT: 'sal' });
    assert.equal(res.status, 502);
  } finally {
    globalThis.fetch = orig;
  }
});

test('pwned-range: a 502 carries a fixed reason code, never the raw error', async () => {
  const orig = globalThis.fetch;
  const call = async (impl, ip) => {
    globalThis.fetch = impl;
    const res = await runFetch(fakeRequest('/api/pwned-range?prefix=ABCDE', { ip }), { KV: fakeKV(), RATE_SALT: 'sal' });
    return [res.status, (await res.json()).reason];
  };
  try {
    assert.deepEqual(await call(async () => ({ ok: false, status: 403 }), '203.0.113.81'), [502, 'hibp_status_403']);
    assert.deepEqual(await call(async () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); }, '203.0.113.82'), [502, 'hibp_timeout']);
    // an unknown error must not leak its message
    assert.deepEqual(await call(async () => { throw new Error('secret internal detail'); }, '203.0.113.83'), [502, 'hibp_fetch_failed']);
  } finally {
    globalThis.fetch = orig;
  }
});

test('fetchRange: a redirect is not followed and surfaces as its status', async () => {
  const orig = globalThis.fetch;
  let mode;
  try {
    globalThis.fetch = async (_url, init) => { mode = init.redirect; return { ok: false, status: 301 }; };
    await assert.rejects(fetchRange('ABCDE'), /hibp_status_301/);
    assert.equal(mode, 'manual');
    assert.equal(relayFailureReason(new TypeError('network')), 'hibp_network_error');
  } finally {
    globalThis.fetch = orig;
  }
});

test('edgeKey: the request scheme and port do not change the key (a single rate-limit bucket per host)', () => {
  const k = edgeKey('https://danielmala.co/api/mirror', 'rl:mirror:abc');
  assert.equal(edgeKey('https://danielmala.co:8443/api/mirror?x=1', 'rl:mirror:abc'), k);
  assert.equal(edgeKey('http://danielmala.co/api/mirror', 'rl:mirror:abc'), k);
  assert.notEqual(edgeKey('https://outro.example/api/mirror', 'rl:mirror:abc'), k);
});

// POST /api/vitals: the 2 KB ceiling must apply BEFORE the body is read.
const vitalsJson = (bytes) => {
  const core = '{"lcp":1200,"cls":0.05,"inp":150,"ttfb":300';
  return `${core}${' '.repeat(bytes - core.length - 1)}}`; // valid JSON of `bytes` bytes
};
const vitalsPost = (body) => new Request('https://danielmala.co/api/vitals', {
  method: 'POST',
  headers: { 'cf-connecting-ip': '203.0.113.71', 'content-type': 'text/plain' },
  body,
});

test('POST /api/vitals: a body of exactly 2048 bytes is accepted and 2049 gives 413', async () => {
  const ok = { RATE_SALT: 'test', KV: fakeKV(), VITALS: fakeVitalsNamespace() };
  assert.equal((await runFetch(vitalsPost(vitalsJson(2048)), ok)).status, 204);
  assert.ok([...ok.VITALS.storage.map.keys()].some((k) => k.startsWith('vit:')), 'the sample was recorded');
  const big = { RATE_SALT: 'test', KV: fakeKV(), VITALS: fakeVitalsNamespace() };
  assert.equal((await runFetch(vitalsPost(vitalsJson(2049)), big)).status, 413);
  assert.equal(big.VITALS.storage.map.size, 0);
});

test('POST /api/vitals: a Content-Length above the ceiling is refused without reading the body', async () => {
  const req = {
    ...fakeRequest('/api/vitals', { method: 'POST', ip: '203.0.113.72' }),
    headers: { get: (k) => ({ 'cf-connecting-ip': '203.0.113.72', 'content-length': '2049' })[String(k).toLowerCase()] ?? null },
    text: async () => { throw new Error('the body should not be read'); },
  };
  assert.equal((await runFetch(req, { RATE_SALT: 'test', KV: fakeKV() })).status, 413);
});

test('POST /api/vitals: a streamed body without Content-Length is cut near the ceiling', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) {
      pulled += 1024;
      controller.enqueue(new Uint8Array(1024).fill(0x20));
      if (pulled >= 4 * 1024 * 1024) controller.close();
    },
  });
  const req = new Request('https://danielmala.co/api/vitals', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '203.0.113.73', 'content-type': 'text/plain' },
    body: stream,
    duplex: 'half',
  });
  assert.equal((await runFetch(req, { RATE_SALT: 'test', KV: fakeKV() })).status, 413);
  assert.ok(pulled <= 8 * 1024, `leu ${pulled} bytes de um corpo de 4 MiB`);
});

test('mergeFirewall7d: keys equal to Object.prototype members count like any others', () => {
  // The keys come from KV (JSON.parse creates `__proto__` as an own key).
  const snap = JSON.parse('{"byAction":{"toString":2,"constructor":1,"__proto__":5},"byCountry":{"NL":{"action":"hasOwnProperty","count":3}}}');
  const out = mergeFirewall7d([{ date: '2026-10-05', snap }, { date: '2026-10-04', snap }]);
  assert.deepEqual(out.byAction, [
    { key: '__proto__', count: 10 },
    { key: 'toString', count: 4 },
    { key: 'constructor', count: 2 },
  ]);
  assert.deepEqual(out.byCountry, [{ country: 'NL', action: 'hasOwnProperty', count: 6, total: 6 }]);
});

test('firewallBreakdown: action/source go through sanitizeText (controls, tags and an exact 40 ceiling)', () => {
  const fw = firewallBreakdown(firewallFixture([
    { action: 'bl\x00ock<b>', source: 'a'.repeat(40) },
    { action: 'x'.repeat(41), source: '<>' },
  ]));
  assert.deepEqual(fw.firewallByAction.map((r) => r.key).sort(), [`${'x'.repeat(39)}…`, 'bl ockb'].sort());
  assert.deepEqual(fw.firewallBySource.map((r) => r.key).sort(), ['a'.repeat(40), 'unknown']);
});

test('API responses carry Cross-Origin-Resource-Policy same-origin (200 and 404)', async () => {
  const env = { KV: fakeKV() };
  for (const path of ['/api/health', '/api/nope']) {
    const res = await runFetch(fakeRequest(path), env);
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin', path);
  }
});

test('rateLimitIdentity: IPv6 counts by its /64, IPv4 and non-IPs stay as they are', () => {
  const a = rateLimitIdentity('2001:db8:1:2:aaaa:bbbb:cccc:dddd');
  assert.equal(a, '2001:db8:1:2::/64');
  assert.equal(rateLimitIdentity('2001:DB8:1:2::1'), a); // compressed form and upper case
  assert.equal(rateLimitIdentity('2001:db8:1:0002:0:0:0:ffff'), a); // leading zeros
  assert.notEqual(rateLimitIdentity('2001:db8:1:3::1'), a); // another /64
  assert.equal(rateLimitIdentity('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(rateLimitIdentity('::1'), '0:0:0:0::/64');
  for (const same of ['203.0.113.7', 'unknown', '::ffff:203.0.113.7', '1:2:3', '2001:db8::1::2', 'zz::1']) {
    assert.equal(rateLimitIdentity(same), same, same);
  }
  assert.equal(rateLimitIdentity(null), 'unknown');
});

test('clientHash: two IPv6 in the same /64 share a bucket; distinct IPv4 stay distinct', async () => {
  const salt = dailySalt('s', Date.parse('2026-07-16T12:00:00Z'));
  assert.equal(await clientHash('2001:db8:1:2::1', salt), await clientHash('2001:db8:1:2:ffff::9', salt));
  assert.notEqual(await clientHash('2001:db8:1:2::1', salt), await clientHash('2001:db8:1:3::1', salt));
  assert.notEqual(await clientHash('203.0.113.7', salt), await clientHash('203.0.113.8', salt));
});

test('rate limit: rotating the IPv6 suffix within the same /64 does not give a new bucket', async () => {
  const env = { KV: fakeKV(), RATE_SALT: 'sal' };
  const suffix = (n) => `2001:db8:5:5:${n.toString(16)}::1`;
  const statuses = [];
  for (let i = 0; i < 25; i++) statuses.push((await runFetch(fakeRequest('/api/pwned-range?prefix=ABCDE', { ip: suffix(i + 1) }), env)).status);
  // pwned: 20/min per client — requests 21+ must get 429 even with ever-changing suffixes
  assert.equal(statuses.filter((s) => s === 429).length, 5);
});

test('/api/ct: an unexpected issuer pushed out of the MAX_CERTS most recent stays in the alert', async () => {
  const recent = (daysAgo, i, over = {}) => {
    const d = (ms) => new Date(ms).toISOString().replace(/Z$/, '');
    const t = Date.now() - daysAgo * 86400_000;
    return crtshEntry({ id: i, serial_number: `aa${i.toString(16).padStart(8, '0')}`, entry_timestamp: d(t), not_before: d(t - 3600_000), not_after: d(t + 89 * 86400_000), ...over });
  };
  // MAX_CERTS more recent expected issuances + 1 older unexpected one (outside the list shown)
  const entries = Array.from({ length: MAX_CERTS }, (_, i) => recent(0.01 * (i + 1), i + 1));
  entries.push(recent(5, 9999, { issuer_name: 'C=US, O=Emissor Estranho, CN=Evil CA' }));
  const env = { KV: fakeKV(), SCAN_TARGET: 'https://danielmala.co/' };
  const orig = globalThis.fetch;
  globalThis.fetch = async () => crtshRes(entries);
  try {
    const data = await (await runFetch(fakeRequest('/api/ct'), env)).json();
    assert.equal(data.certs.length, MAX_CERTS);
    assert.ok(data.certs.every((c) => c.expected), 'the unexpected one is not in the list shown');
    assert.equal(data.summary.unexpected, 1);
  } finally {
    globalThis.fetch = orig;
  }
});

test('POST /api/vitals: stores in the Durable Object and writes no vitals to KV', async () => {
  const env = { KV: fakeKV(), VITALS: fakeVitalsNamespace(), RATE_SALT: 'sal' };
  assert.equal((await runFetch(vitalsPost(vitalsJson(60)), env)).status, 204);
  const [key] = [...env.VITALS.storage.map.keys()];
  assert.equal(key, vitalsDayKey(Date.now()));
  assert.equal(env.VITALS.storage.map.get(key).count, 1);
  assert.deepEqual([...env.KV.store.keys()].filter((k) => k.startsWith('vit')), []);
});

test('POST /api/vitals: an unavailable DO gives the uniform 204 and logs the error', async () => {
  const logs = [];
  const origError = console.error;
  console.error = (...a) => logs.push(a.map(String).join(' '));
  try {
    const res = await runFetch(vitalsPost(vitalsJson(60)), { KV: fakeKV(), RATE_SALT: 'sal' }); // no VITALS binding
    assert.equal(res.status, 204);
    assert.ok(logs.some((l) => l.includes('vitals_write_failed')));
  } finally {
    console.error = origError;
  }
});

test('GET /api/vitals: reads from the Durable Object; a day the DO lacks falls back to legacy KV', async () => {
  const env = { KV: fakeKV(), VITALS: fakeVitalsNamespace() };
  const now = Date.now();
  await env.VITALS.counter.record({ lcp: 1000 }, now);
  const legacy = emptyVitalsBucket();
  for (let i = 0; i < 4; i++) addVitals(legacy, { lcp: 3000 });
  env.KV.store.set(vitalsDayKey(now - 86400_000), JSON.stringify(legacy)); // yesterday, only in KV
  const res = await runFetch(fakeRequest('/api/vitals'), env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).samples, 5); // 1 from the DO (today) + 4 from KV (yesterday)
});

test('GET /api/vitals: a DO outage does not give 500 — it serves legacy KV', async () => {
  const origError = console.error;
  console.error = () => {};
  try {
    const env = { KV: fakeKV() }; // no binding
    const res = await runFetch(fakeRequest('/api/vitals'), env);
    assert.equal(res.status, 200);
  } finally {
    console.error = origError;
  }
});

// ---------- VitalsCounter (Durable Object) ----------

test('VitalsCounter: the ceiling is exact — sample MAX gets in, MAX+1 is dropped', async () => {
  const { counter, storage } = fakeVitalsNamespace();
  const now = Date.UTC(2026, 9, 7, 12);
  for (let i = 0; i < VITALS_MAX_SAMPLES_PER_DAY; i++) {
    assert.equal(await counter.record({ lcp: 1000 }, now), true, `sample ${i + 1}`);
  }
  assert.equal(await counter.record({ lcp: 1000 }, now), false);
  assert.equal(storage.map.get(vitalsDayKey(now)).count, VITALS_MAX_SAMPLES_PER_DAY);
});

test('VitalsCounter: the UTC day turns at exact midnight and each day has its own ceiling', async () => {
  const { counter, storage } = fakeVitalsNamespace();
  const lastMs = Date.UTC(2026, 9, 7, 23, 59, 59, 999);
  const firstMs = Date.UTC(2026, 9, 8, 0, 0, 0, 0);
  for (let i = 0; i < VITALS_MAX_SAMPLES_PER_DAY; i++) await counter.record({ lcp: 1000 }, lastMs);
  assert.equal(await counter.record({ lcp: 1000 }, lastMs), false);
  assert.equal(await counter.record({ lcp: 1000 }, firstMs), true); // next day: new ceiling
  assert.equal(storage.map.get('vit:2026-10-07').count, VITALS_MAX_SAMPLES_PER_DAY);
  assert.equal(storage.map.get('vit:2026-10-08').count, 1);
});

test('VitalsCounter: histograms older than 9 days are deleted; the 9th day one stays', async () => {
  const { counter, storage } = fakeVitalsNamespace();
  const now = Date.UTC(2026, 9, 20, 12);
  const day = (n) => vitalsDayKey(now - n * 86400_000);
  for (const n of [8, 9]) storage.map.set(day(n), emptyVitalsBucket()); // 8 days ago: stays; 9: goes
  await counter.record({ lcp: 1000 }, now); // the day's 1st record triggers the cleanup
  assert.ok(storage.map.has(day(8)));
  assert.ok(!storage.map.has(day(9)));
  assert.ok(storage.map.has(day(0)));
});

test('VitalsCounter.read: today first, 7 days, null where there is no data', async () => {
  const { counter } = fakeVitalsNamespace();
  const now = Date.UTC(2026, 9, 7, 12);
  await counter.record({ lcp: 1000 }, now);
  await counter.record({ lcp: 1000 }, now - 2 * 86400_000);
  const buckets = await counter.read(now);
  assert.equal(buckets.length, 7);
  assert.deepEqual(buckets.map((b) => b?.count ?? null), [1, null, 1, null, null, null, null]);
});

test('VitalsCounter: an invalid `now` fails closed instead of storing under a NaN key', async () => {
  const { counter, storage } = fakeVitalsNamespace();
  await assert.rejects(counter.record({ lcp: 1000 }, Number('x')), /vitals_bad_now/);
  await assert.rejects(counter.read(Number('x')), /vitals_bad_now/);
  assert.equal(storage.map.size, 0);
});

// ---------- Cloudflare Radar: L7 attacks in the last hour (/api/radar-attacks) ----------

const radarFixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const RADAR_NOW = Date.parse('2026-10-29T21:07:00Z');
const radarRow = (o, t, value) => ({ originCountryAlpha2: o, targetCountryAlpha2: t, value });
const radarOk = (rows) => ({ success: true, result: { meta: {}, top_0: rows } });

test('normalizeRadarAttacks: API response (fixture) → 30 sorted pairs with the meta window', () => {
  const out = normalizeRadarAttacks(radarFixture('radar-layer7-top-attacks.json'), { now: RADAR_NOW });
  assert.equal(out.ok, true);
  assert.equal(out.window, '1h');
  assert.equal(out.start, '2026-10-29T20:00:00.000Z');
  assert.equal(out.end, '2026-10-29T21:00:00.000Z');
  assert.equal(out.fetched, '2026-10-29T21:07:00.000Z');
  assert.equal(out.pairs.length, 30);
  assert.deepEqual(out.pairs[0], ['US', 'US', 9.8734]);
  assert.deepEqual(out.pairs.at(-1), ['PT', 'US', 0.5803]);
  for (let i = 1; i < out.pairs.length; i++) assert.ok(out.pairs[i - 1][2] >= out.pairs[i][2]);
});

test('normalizeRadarAttacks: success:false (a real API error response) → ok:false', () => {
  assert.deepEqual(normalizeRadarAttacks(radarFixture('radar-error-missing-auth.json')), {
    ok: false, error: 'upstream_unsuccessful',
  });
  assert.deepEqual(normalizeRadarAttacks(null), { ok: false, error: 'upstream_unsuccessful' });
  assert.deepEqual(normalizeRadarAttacks({ success: true, result: {} }), { ok: false, error: 'bad_shape' });
});

test('normalizeRadarAttacks: an empty response, or only junk, → ok:false empty', () => {
  assert.deepEqual(normalizeRadarAttacks(radarOk([])), { ok: false, error: 'empty' });
  assert.deepEqual(normalizeRadarAttacks(radarOk([radarRow('XX', 'US', '5'), null])), { ok: false, error: 'empty' });
});

test('normalizeAlpha2: only assigned ISO 3166-1 codes (+XK); XX/T1/EU/ZZ and non-strings are dropped', () => {
  assert.equal(normalizeAlpha2('pt'), 'PT');
  assert.equal(normalizeAlpha2('XK'), 'XK');
  for (const bad of ['XX', 'T1', 'EU', 'ZZ', 'UK', 'PRT', 'P', '', ' ', null, undefined, 620]) {
    assert.equal(normalizeAlpha2(bad), null, String(bad));
  }
});

test('normalizePct: 0 and 100 limits inclusive; NaN, negative, >100 and empty string are dropped', () => {
  assert.equal(normalizePct('0'), 0);
  assert.equal(normalizePct('100'), 100);
  assert.equal(normalizePct('4.323214'), 4.3232);
  assert.equal(normalizePct(12.5), 12.5);
  // Number('') and Number(' ') are 0 — they must not pass as "0%"
  for (const bad of ['100.0001', '-0.1', -1, 'NaN', NaN, Infinity, '', ' ', '5%', '0x10', null, undefined]) {
    assert.equal(normalizePct(bad), null, String(bad));
  }
});

test('normalizeRadarAttacks: drops invalid and duplicate pairs, keeps the valid ones', () => {
  const out = normalizeRadarAttacks(radarOk([
    radarRow('US', 'GB', '3'),
    radarRow('U1', 'GB', '9'),      // invalid code
    radarRow('CN', 'US', 'NaN'),    // pct NaN
    radarRow('RU', 'UA', '-2'),     // negative pct
    radarRow('DE', undefined, '4'), // missing target
    'lixo',
    radarRow('us', 'gb', '7'),      // duplicate of US>GB (the first one stays)
    radarRow('BR', 'BR', '1.5'),
  ]), { now: RADAR_NOW });
  assert.deepEqual(out.pairs, [['US', 'GB', 3], ['BR', 'BR', 1.5]]);
});

test('normalizeRadarAttacks: exact pair ceiling, and it cuts AFTER sorting', () => {
  const codes = ['AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ',
    'BA', 'BB', 'BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR'];
  // 31 pairs in ascending order: the lowest % one (the 1st) is the one that must go
  const rows = codes.map((c, i) => radarRow(c, 'US', String(i + 1)));
  const out = normalizeRadarAttacks(radarOk(rows), { now: RADAR_NOW });
  assert.equal(out.pairs.length, RADAR_ATTACKS_MAX_PAIRS);
  assert.deepEqual(out.pairs[0], ['BR', 'US', 31]);
  assert.ok(!out.pairs.some(([o]) => o === 'AD'));
  assert.equal(normalizeRadarAttacks(radarOk(rows.slice(0, 30)), { now: RADAR_NOW }).pairs.length, 30);
});

test('radarWindow: last hour aligned to the quarter hour (the ms the quarter changes)', () => {
  const t = Date.parse('2026-10-29T21:15:00Z');
  assert.deepEqual(radarWindow(t - 1), { start: Date.parse('2026-10-29T20:00:00Z'), end: Date.parse('2026-10-29T21:00:00Z') });
  assert.deepEqual(radarWindow(t), { start: Date.parse('2026-10-29T20:15:00Z'), end: t });
  const url = new URL(radarAttacksUrl(t));
  assert.equal(url.pathname, '/client/v4/radar/attacks/layer7/top/attacks');
  assert.equal(url.searchParams.get('dateStart'), '2026-10-29T20:15:00.000Z');
  assert.equal(url.searchParams.get('dateEnd'), '2026-10-29T21:15:00.000Z');
  assert.equal(url.searchParams.get('limit'), '30');
});

// KV that counts the writes on the globe's key — the `radar` prefix is
// shared with `radar:feed` (Radar RSS), which the same tick also writes.
function attacksKV() {
  const kv = fakeKV();
  kv.attackPuts = 0;
  const put = kv.put.bind(kv);
  kv.put = async (key, ...rest) => {
    if (key === 'radar:attacks') kv.attackPuts += 1;
    return put(key, ...rest);
  };
  return kv;
}

// Cron + route: fetch is the edge. `radar` decides Radar's response; the
// rest (crt.sh, GraphQL) fails, as in a deploy without those upstreams.
async function withRadarFetch(radar, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/radar/attacks/')) return radar();
    throw new Error('offline');
  };
  try { return await fn(); } finally { globalThis.fetch = orig; }
}

test('radar: the cron stores the last hour and /api/radar-attacks serves it', async () => {
  const env = { KV: attacksKV(), CF_API_TOKEN: 't' };
  const fixture = radarFixture('radar-layer7-top-attacks.json');
  await withRadarFetch(() => ({ ok: true, status: 200, json: async () => fixture }), () => runScheduled(env));
  const res = await runFetch(fakeRequest('/api/radar-attacks'), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.pairs.length, 30);
});

test('radar: a token without permission (403) → { ok: false }, logs, stores only once, and the cron carries on', async () => {
  const env = { KV: attacksKV(), CF_API_TOKEN: 't' };
  const errors = [];
  const origError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const forbidden = () => ({ ok: false, status: 403, json: async () => ({ success: false }) });
    await withRadarFetch(forbidden, () => runScheduled(env));
    await withRadarFetch(forbidden, () => runScheduled(env));
  } finally {
    console.error = origError;
  }
  assert.ok(errors.some((e) => e.startsWith('radar_attacks_forbidden')));
  assert.equal(env.KV.attackPuts, 1);
  // the reason stays in the logs; the public route only says ok:false
  const res = await runFetch(fakeRequest('/api/radar-attacks'), env);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: false });
});

test('a request that carries the API token never follows a redirect', async () => {
  const seen = [];
  const orig = globalThis.fetch;
  const origError = console.error;
  console.error = () => {};
  globalThis.fetch = async (url, init) => {
    if (init?.headers?.authorization) seen.push([new URL(url).pathname, init.redirect]);
    return { ok: true, status: 200, json: async () => graphqlFixture({}) };
  };
  try {
    const env = { KV: fakeKV(), CF_API_TOKEN: 'tok', CF_ZONE_TAG: 'z', CF_ACCOUNT_ID: 'a', CF_WORKER_SCRIPT: 'w' };
    await runScheduled(env);
    await runFetch(fakeRequest('/api/cf-stats'), env);
  } finally {
    globalThis.fetch = orig;
    console.error = origError;
  }
  // Both callers have to have been exercised, or the check proves nothing.
  assert.ok(seen.some(([p]) => p.endsWith('/graphql')));
  assert.ok(seen.some(([p]) => p.includes('/radar/')));
  assert.deepEqual(seen.filter(([, mode]) => mode !== 'manual'), []);
});

test('radar: a transient error (500) keeps the last good value', async () => {
  const env = { KV: attacksKV(), CF_API_TOKEN: 't' };
  const fixture = radarFixture('radar-layer7-top-attacks.json');
  await withRadarFetch(() => ({ ok: true, status: 200, json: async () => fixture }), () => runScheduled(env));
  const origError = console.error;
  console.error = () => {};
  try {
    await withRadarFetch(() => ({ ok: false, status: 500 }), () => runScheduled(env));
  } finally {
    console.error = origError;
  }
  assert.equal(env.KV.attackPuts, 1);
  assert.equal((await (await runFetch(fakeRequest('/api/radar-attacks'), env)).json()).ok, true);
});

test('radar: nothing in KV → { ok: false }', async () => {
  const res = await runFetch(fakeRequest('/api/radar-attacks'), { KV: fakeKV() });
  assert.deepEqual(await res.json(), { ok: false });
});
