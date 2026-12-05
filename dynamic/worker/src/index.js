// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Cloudflare Worker — backend for the site's security features (Block 3).
// A single Worker, a single KV namespace (prefixed keys). It serves:
//   · /api/pwned-range         — k-anonymous HIBP relay (24 h cache per prefix)
//   · /api/ct                  — CT watch: certificate issuances for the domain (6 h cache)
//   · /api/cf-stats            — Cloudflare zone status: requests/cache/Worker (6 h cache)
//   · /api/threat-intel        — the zone firewall's breakdown accumulated over 7 d (6 h cache)
//   · /api/vitals (GET)        — Core Web Vitals p75 (RUM, 7 d)
//   · /api/vitals (POST)       — first-party RUM beacon (aggregates, no PII)
//   · /api/mirror              — what the server sees of this request (nothing stored)
//   · /api/radar               — Radar: cyber alerts and news from RSS (collected by the cron)
//   · /api/radar-attacks       — origin→target pairs of L7 attacks in the last hour (Cloudflare Radar, global)
//   · /api/intel               — aggregated summary of the external honeypot (history.json, collected by the cron)
//   · /api/health
// The honeypot (decoy paths, IP list, map and SOC ticker) left this Worker —
// ADR 0022: the sensor is now only the external honeypot
// (honeypot-vps-infra). `purgeLegacyHoneypotKeys` deletes what it left in
// KV. See README.md for deploy (routes on the domain) and secrets.

import { mergeFirewall7d } from './lib/firewall.js';
import { normalizeVitals, vitalsStats } from './lib/vitals.js';
import { vitalsDayKey } from './lib/vitals-counter.js';
import { nextState, clientHash, dailySalt } from './lib/ratelimit.js';
import { underCap } from './lib/kvcap.js';
import { normalizePrefix, fetchRange, relayFailureReason } from './lib/pwned.js';
import { fetchCtWatch, CT_PARTIAL_TTL_SEC } from './lib/ct.js';
import { fetchCfStats } from './lib/cf-analytics.js';
import { fetchRadarAttacks } from './lib/radar-attacks.js';
import { serverView } from './lib/mirror.js';
import { collectRadar } from './lib/radar-feed.js';
import { fetchIntelSummary } from './lib/intel.js';
import { edgeCache, edgeKey, edgeGetJSON, edgePutJSON } from './lib/edgecache.js';
import { createKeyedLock } from './lib/keyed-lock.js';

// The Durable Object class has to be exported from the main module (wrangler.toml).
export { VitalsCounter } from './lib/vitals-counter.js';

const HOUR_MS = 3600_000;
const DAY_MS = 86400_000;

// Timeout for upstream fetches (the HIBP relay in /api/pwned-range) — don't
// let a slow target hang the request.
const UPSTREAM_TIMEOUT_MS = 5000;

// Core Web Vitals RUM: a tiny body (4 numbers). Aggregates only; see
// lib/vitals.js. The histogram and the daily sample ceiling live in the
// VITALS Durable Object (lib/vitals-counter.js), which updates them
// atomically and doesn't spend the KV write budget.
const VITALS_MAX_BODY = 2 * 1024;

// ---------- time/KV helpers ----------

const dayKey = (ms) => `d:${new Date(ms).toISOString().slice(0, 10)}`; // d:2026-07-15

async function getJSON(env, key, dflt = null) {
  return (await env.KV.get(key, 'json')) ?? dflt;
}

/**
 * Keys the internal honeypot left in KV (ADR 0022). `iplist` holds published
 * origin IPs (ADR 0020) — personal data with no reason to exist any more;
 * `recent`/`meta` had no TTL; the removed routes' caches would linger up to
 * ~1 day as stale. `cache:threatintel` is the old /api/threat-intel cache,
 * which still carried `ips` — the route now uses another key
 * (THREAT_INTEL_CACHE), so it never serves it. The h:/d: buckets and the
 * wcap: counters are anonymous and expire on their own in ≤ 9 days.
 *
 * Runs in the cron: it reads first (reads are cheap) and only deletes what
 * still exists — after the 1st cleanup, each tick costs only these reads and
 * no writes.
 */
const LEGACY_HONEYPOT_KEYS = [
  'iplist', 'recent', 'meta', 'cache:honeypot', 'cache:map', 'cache:ticker', 'cache:threatintel',
];

async function purgeLegacyHoneypotKeys(env) {
  const values = await Promise.all(LEGACY_HONEYPOT_KEYS.map((key) => env.KV.get(key)));
  const stale = LEGACY_HONEYPOT_KEYS.filter((_, i) => values[i] !== null);
  await Promise.all(stale.map((key) => env.KV.delete(key)));
}

// KV and Cache API keys for /api/threat-intel. New on purpose: the old ones
// (`cache:threatintel`, `threatintel`) may hold a response from before ADR
// 0022, with IPs, still within its TTL — with new keys, the first request
// after the deploy can't serve it any more, without waiting for the cron or
// for the Cache API entry to expire.
const THREAT_INTEL_CACHE = { kv: 'cache:firewall7d', edge: 'firewall7d' };

// ---------- Cloudflare Radar: L7 attacks in the last hour (global) ----------

// The cron writes, the route only reads — no visitor request reaches Radar
// or writes to KV. 3 h TTL: if the cron stops getting data (Radar down, a
// token without permission), the "last hour" isn't served forever — the key
// expires and the route starts saying { ok: false }.
const RADAR_ATTACKS_KEY = 'radar:attacks';
const RADAR_ATTACKS_TTL_SEC = 3 * 3600;

/**
 * One cron tick: asks Radar for the last hour and stores it (1 write, ~48/day
 * — the window moves 30 min per tick, so there is always new data). Without
 * permission (401/403) or without a token, it stores `{ ok: false }` once —
 * later ticks with the same error only read — so the page says why instead
 * of showing stale data. Transient errors (5xx, an empty or invalid
 * response) are only logged: the last good value stays until it expires.
 */
async function refreshRadarAttacks(env) {
  const result = await fetchRadarAttacks(env);
  if (result.ok) {
    await env.KV.put(RADAR_ATTACKS_KEY, JSON.stringify(result), { expirationTtl: RADAR_ATTACKS_TTL_SEC });
    return;
  }
  if (result.error === 'forbidden' || result.error === 'not_configured') {
    console.error('radar_attacks_forbidden', result.error, 'CF_API_TOKEN needs Account > Radar > Read');
    const prev = await getJSON(env, RADAR_ATTACKS_KEY);
    if (prev?.ok === false && prev.error === result.error) return;
    await env.KV.put(RADAR_ATTACKS_KEY, JSON.stringify({ ok: false, error: result.error }), {
      expirationTtl: RADAR_ATTACKS_TTL_SEC,
    });
    return;
  }
  console.error('radar_attacks_fetch_failed', result.error);
}

// ---------- Radar (alerts and news from RSS) ----------

// The Radar document in KV. Only the cron writes it; the public route only
// reads it — it never fetches feeds on a visitor's request.
const RADAR_KEY = 'radar:feed';

// Radar's own cron (wrangler.toml): every 6 hours (4 writes/day), at minute
// 13 so it doesn't coincide with the caches cron's :00/:30 ticks. In a
// separate invocation, with its own 10 ms of Free-plan CPU — parsing the
// feeds is the Worker's most expensive job (CNCS's ~2 MB feed reaches it
// already cut down by the radar relay, see radar-feed.js). Alerts and news up to 6 h
// late are fine for a radar; it must match the entry in `crons` character
// for character.
const RADAR_CRON = '13 */6 * * *';
const RADAR_EMPTY = { generated: null, sources: [], items: [] };

/**
 * Collects every source (lib/radar-feed.js, in parallel with a per-source
 * timeout) and stores the result. The previous document is passed in so a
 * source that is down keeps the items it had. Expires in 7 days: if the cron
 * stops, Radar ends up empty instead of showing old news as new.
 */
async function refreshRadar(env, now = Date.now()) {
  const prev = await getJSON(env, RADAR_KEY);
  const doc = await collectRadar(undefined, { now, prev });
  await env.KV.put(RADAR_KEY, JSON.stringify(doc), { expirationTtl: 7 * 86400 });
}

// ---------- External honeypot summary (history.json) ----------

// The cron writes, the route only reads. 3-day TTL: if the sensor or the
// collection stops, the panel has no data instead of showing an old day.
const INTEL_KEY = 'intel:summary';
const INTEL_TTL_SEC = 3 * 86400;
// The archive is daily and the sensor rewrites the current day on every run:
// collecting every 6 hours is enough (4 writes/day). It runs on the */30
// tick, which first reads what is stored and only fetches once the interval
// has passed — the day's other ~44 ticks cost one read and nothing more.
const INTEL_REFRESH_MS = 6 * 3600_000;

async function refreshIntel(env, now = Date.now()) {
  const prev = await getJSON(env, INTEL_KEY);
  const fetched = Date.parse(prev?.fetched ?? '');
  if (prev?.ok === true && Number.isFinite(fetched) && now - fetched < INTEL_REFRESH_MS) return;
  const result = await fetchIntelSummary({ now });
  if (!result.ok) {
    // The last good summary stays until it expires; the reason only goes to the logs.
    console.error('intel_fetch_failed', result.error);
    return;
  }
  await env.KV.put(INTEL_KEY, JSON.stringify(result), { expirationTtl: INTEL_TTL_SEC });
}

// ---------- Core Web Vitals (RUM): write/read ----------

const vitalsStub = (env) => env.VITALS.get(env.VITALS.idFromName('global'));

/**
 * Accumulates an already-normalised Web Vitals sample into the daily
 * histogram (in the Durable Object, which also enforces the samples/day
 * ceiling). Aggregates only — no individual value, IP or UA is persisted.
 * Throws if the DO fails; the caller logs it and answers 204 anyway.
 */
async function recordVitals(env, sample, now) {
  const res = await vitalsStub(env).fetch('https://vitals.internal/record', {
    method: 'POST',
    body: JSON.stringify({ sample, now }),
  });
  if (!res.ok) throw new Error(`vitals_do_${res.status}`);
}

/**
 * Reads the 7 daily Web Vitals histograms (today first). From the Durable
 * Object; if it fails (or the binding is missing), it falls back to the KV
 * `vit:<day>` keys — where the histograms lived before the DO, and which
 * expire on their own in 9 days — so the page isn't empty. During the
 * transition it also fills in the days the DO doesn't have yet.
 */
async function readVitalsBuckets(env, now) {
  let fromDo = [];
  try {
    const res = await vitalsStub(env).fetch(`https://vitals.internal/read?now=${now}`);
    if (!res.ok) throw new Error(`vitals_do_${res.status}`);
    fromDo = (await res.json()).buckets;
  } catch (err) {
    console.error('vitals_read_failed', err?.message ?? String(err));
  }
  return Promise.all(
    Array.from({ length: 7 }, (_, i) => fromDo[i] ?? getJSON(env, vitalsDayKey(now - i * DAY_MS))),
  );
}

// ---------- Cloudflare firewall: daily accumulation (24 h → 7 d) ----------

const fwDayKey = (ms) => `fw:${new Date(ms).toISOString().slice(0, 10)}`; // fw:2026-07-24

/**
 * Snapshots the last 24 h's firewall breakdown (already computed in
 * `stats.zone` by cf-analytics) into a daily snapshot in KV. Since the raw
 * dataset only has 24 h on Free, this is how a 7-day window is accumulated
 * (the "phase 2" recorded in PLAN.md). Counters per action/source, per
 * country×action (the most common action from each country, that day) and
 * per network (ASN, from `firewallDetailBreakdown`) — never an IP.
 */
async function snapshotFirewall(env, stats) {
  const zone = stats?.zone;
  const fetchedAt = Number(stats?.fetchedAt);
  if (!zone || !Number.isFinite(fetchedAt)) return;
  // Idempotent per fetch: the cron passes here on every tick, but only stores
  // when `stats` is newer than the day's snapshot — whoever refreshed
  // `cache:cfstats` (the cron, ?refresh=1 or a GET with
  // stale-while-revalidate). The day is the fetch's, not the tick's: a 23:50
  // fetch seen on a 00:00 tick doesn't duplicate the same 24 h the next day.
  const key = fwDayKey(fetchedAt);
  const prev = await getJSON(env, key);
  if (Number(prev?.fetchedAt) >= fetchedAt) return;
  const toMap = (list) => Object.fromEntries((Array.isArray(list) ? list : []).map((r) => [r.key, r.count]));
  const byCountry = Object.fromEntries(
    (Array.isArray(zone.firewallByCountry) ? zone.firewallByCountry : [])
      .filter((r) => r?.country && r?.action)
      .map((r) => [r.country, { action: r.action, count: r.count }]),
  );
  const snap = {
    fetchedAt,
    byAction: toMap(zone.firewallByAction),
    bySource: toMap(zone.firewallBySource),
    byCountry,
    byAsn: toMap(zone.firewallByAsn),
  };
  if (
    Object.keys(snap.byAction).length === 0 &&
    Object.keys(snap.bySource).length === 0 &&
    Object.keys(snap.byCountry).length === 0 &&
    Object.keys(snap.byAsn).length === 0
  ) return;
  await env.KV.put(key, JSON.stringify(snap), { expirationTtl: 8 * 86400 });
}

/**
 * Reads the last 7 days' firewall snapshots and merges them
 * (`mergeFirewall7d`, lib/firewall.js — pure and testable) into tops per
 * action/source/network/country PLUS the raw daily series that feeds the
 * "Mitigation per day" dashboard.
 */
async function readFirewall7d(env, now) {
  const dates = Array.from({ length: 7 }, (_, i) => new Date(now - i * DAY_MS).toISOString().slice(0, 10));
  const snaps = await Promise.all(dates.map((date) => getJSON(env, `fw:${date}`)));
  return mergeFirewall7d(dates.map((date, i) => ({ date, snap: snaps[i] })));
}

// ---------- read caching ----------

// Read cache with stale-while-revalidate: an expired value is still served
// immediately while a single refresh runs in the background (ctx.waitUntil)
// — it avoids a stampede of N concurrent upstream fetches when the cache
// expires under traffic.
//
// Every refresh is a KV WRITE — and the public routes without a rate limit
// (at the time /api/honeypot and /api/map with a 60 s TTL, today /api/vitals
// with 120 s) put the pace of those writes in the hands of any anonymous
// visitor: 3 requests a minute were enough for ~3,500 puts/day, far above
// the account's ~1,000/day ceiling (security audit 2026-09-25, a
// medium-severity finding). So refreshes coming from requests go through the
// CACHE_WRITE_CAP daily budget; once it's exhausted, the stale value is
// served (without recomputing) or, with no stale value, the computed value
// is returned without persisting it. The cron (`scheduled`) passes
// `{ capped: false }`: its pace is fixed (every 30 min) and already counted
// in the budget. The KV copy lives STALE_GRACE_SEC past the logical expiry,
// so there is always a stale value to serve while the day's budget is
// exhausted.
const STALE_GRACE_SEC = 86400;

// Daily budget (in writes) for cache refreshes coming from requests. Each
// accepted refresh costs 2 (value + counter). Sum of the Worker's daily
// budgets: cache 80 + manual refresh 40 + cron (~16:
// ct/cfstats/fw/threatintel; the old honeypot cleanup only writes once) +
// vitals warm-up (48: 1 put per tick) +
// Radar RSS (4: 1 put every 6 h) + Cloudflare Radar attacks (48: 1 put per
// tick) ≈ 240 — below the account's ~1,000/day, with room for the overshoot
// requests in other isolates or colos can cause (the lock below is per
// isolate, see lib/kvcap.js).
// The rate limiter is no longer part of this sum: it lives in the Cache API
// (see rateLimit).
const CACHE_WRITE_CAP = { windowMs: DAY_MS, max: 80 };

// /api/vitals' KV copy: warmed by the */30 cron (48 writes/day, outside
// CACHE_WRITE_CAP, like the other warmed keys). A p75 over 7 days doesn't
// move in 30 minutes; the edge copy (120 s) is what keeps repeat visits off KV.
const VITALS_CACHE_TTL_SEC = 1800;

// Serialises every read → decide → put on a shared counter (rate-limit
// state, daily write budgets) within this isolate: without it, N concurrent
// requests read the same count and all pass (security audit 2026-12-04, not
// published). See lib/keyed-lock.js and ADR 0027 for what it does not cover.
const counterLock = createKeyedLock();

// In-flight request-driven cache refreshes, by KV key: N concurrent requests
// that find the same stale value share ONE refresh (one producer call, one
// budget charge, one put) instead of starting N.
const inflightRefresh = new Map();

/**
 * Spends `cost` writes from the `prefix` daily budget (counter at
 * `<prefix>:d:<day>`). Returns true if it fits (and the spending is already
 * recorded — that is one of the `cost` writes); false if the day's budget is
 * exhausted, writing nothing.
 */
async function consumeWriteBudget(env, prefix, cap, cost, now = Date.now()) {
  const capKey = `${prefix}:${dayKey(now)}`;
  return counterLock.run(capKey, async () => {
    const { allowed, state } = underCap(await getJSON(env, capKey), { now, cost, ...cap });
    if (allowed) {
      await env.KV.put(capKey, JSON.stringify(state), { expirationTtl: Math.ceil(cap.windowMs / 1000) + 60 });
    }
    return allowed;
  });
}

const ctTtl = (data) => (data?.partial ? CT_PARTIAL_TTL_SEC : undefined);

// `ttlFor(data)` may shorten the TTL for a given value (e.g. a partial CT
// result, kept for minutes instead of hours so the next tick retries).
async function cached(env, ctx, key, ttlSec, producer, { capped = true, ttlFor } = {}) {
  const now = Date.now();
  const hit = await getJSON(env, key);
  if (hit && hit.exp > now) return hit.data;
  const refresh = async () => {
    if (capped && !(await consumeWriteBudget(env, 'cachecap', CACHE_WRITE_CAP, 2))) {
      console.error('cache_write_cap_exhausted', key);
      return hit ? hit.data : producer();
    }
    const data = await producer();
    const ttl = (ttlFor && ttlFor(data)) || ttlSec;
    await env.KV.put(key, JSON.stringify({ data, exp: Date.now() + ttl * 1000 }), {
      expirationTtl: ttl + STALE_GRACE_SEC,
    });
    return data;
  };
  const shared = () => {
    let p = inflightRefresh.get(key);
    if (!p) {
      p = refresh().finally(() => inflightRefresh.delete(key));
      inflightRefresh.set(key, p);
    }
    return p;
  };
  if (hit && ctx) {
    ctx.waitUntil(shared().catch((err) => console.error('cache_refresh_failed', key, err?.message ?? String(err))));
    return hit.data;
  }
  return shared();
}

// ---------- rate limiting ----------

// Where the rate limiter's per-client state lives (security audit
// 2026-09-25, not published, a low-severity finding):
//
// In KV, each accepted request cost 2 writes (state + global counter) and
// the global ceiling counted 1 — RATE_LIMIT_WRITE_CAP's 300 "writes"/day were
// really 600, and a single IP, while staying within the per-route limits,
// went past the account's ~1,000 writes/day in ~16 minutes (adding the HIBP
// relay cache, which also wrote to KV per new prefix). So the state moved to
// the data center's Cache API (lib/edgecache.js): zero KV writes, and so no
// global ceiling to exhaust — ADR 0003's "fail closed for EVERY visitor" can
// no longer be reached by a single client. The limit is per data center, as
// it already was in practice with KV (~60 s eventual propagation between
// colos, see ADR 0003); an entry evicted before the window ends only resets
// that client's count.
//
// KV stays as the fallback (a runtime without the Cache API — Node in the
// tests, or a Worker behind Cloudflare Access, where the Cache API doesn't
// exist), with the global ceiling in WRITES (2 per accepted request) and the
// fail-CLOSED behaviour from finding A1 of the 2026-07-29 security review,
// not published: with the budget exhausted the route returns 429 to
// everyone, writing nothing, instead of letting everything through with a
// frozen window.
const RATE_LIMIT_WRITE_CAP = { windowMs: DAY_MS, max: 300 };
const RATE_LIMIT_WRITE_COST = 2;

// Global write cap for manual refreshes (/api/cf-stats?refresh=1) — this
// route's per-client rate limit (3/10 min) still allowed up to 432
// writes/day per IP, almost half the account's daily ceiling ON THIS ROUTE
// ALONE. Global (not per route) by design, to cover any other manual-refresh
// route that may appear with no extra effort. Found in a security review
// (2026-07, round 4). In writes: each accepted refresh costs 2 (counter +
// cache:cfstats) — the same 20 refreshes/day as before.
const REFRESH_WRITE_CAP = { windowMs: DAY_MS, max: 40 };

async function rateLimit(env, request, route, { windowMs, max }) {
  if (!env.RATE_SALT) {
    // A silent configuration failure: without the secret, dailySalt falls
    // back to the dev value ('rotate-me') — the rate limit keeps "working",
    // just with a public, predictable salt. It has to be loud in the Worker's
    // logs (see [observability] in wrangler.toml), not a silent degradation
    // (issue #279 makes it fail closed).
    console.error('rate_salt_missing', route);
  }
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const salt = dailySalt(env.RATE_SALT);
  const id = await clientHash(ip, salt);
  const key = `rl:${route}:${id}`;
  const now = Date.now();

  const cache = edgeCache();
  if (cache) {
    try {
      const url = edgeKey(request.url, key);
      // Under the per-key lock: concurrent requests from the same client see
      // each other's count instead of all reading the same prior state.
      return await counterLock.run(key, async () => {
        const { allowed, state, retryAfterSec } = nextState(await edgeGetJSON(cache, url), { now, windowMs, max });
        // Blocked ⇒ the state didn't change — nothing to store.
        if (allowed) await edgePutJSON(cache, url, state, (state.windowStart + windowMs - now) / 1000 + 1);
        return { allowed, retryAfterSec };
      });
    } catch (err) {
      // Cache API failing: fall through to the KV path below (with its global
      // ceiling and fail-closed behaviour), instead of breaking the route with
      // a 502.
      console.error('ratelimit_edge_cache_failed', route, err?.message ?? String(err));
    }
  }

  return counterLock.run(key, async () => {
    const prev = await getJSON(env, key);
    const { allowed, state, retryAfterSec } = nextState(prev, { now, windowMs, max });
    // Blocked ⇒ the state didn't change (nextState returns the same count) —
    // no KV write is spent per refused request, otherwise hammering the route
    // would turn each 429 into a paid put. The put only happens when it
    // counts AND when the rate limiter's own GLOBAL daily cap still has room.
    if (!allowed) return { allowed, retryAfterSec };
    const capKey = `rlcap:${dayKey(now)}`;
    // The global cap is shared by every client: its read → decide → put runs
    // under its own lock (always taken after the per-client one, so the
    // order is fixed and the two cannot deadlock).
    const cap = await counterLock.run(capKey, async () => {
      const capPrev = await getJSON(env, capKey);
      const { allowed: capAllowed, state: capState } = underCap(capPrev, {
        now, cost: RATE_LIMIT_WRITE_COST, ...RATE_LIMIT_WRITE_CAP,
      });
      if (capAllowed) {
        await env.KV.put(capKey, JSON.stringify(capState), {
          expirationTtl: Math.ceil(RATE_LIMIT_WRITE_CAP.windowMs / 1000) + 60,
        });
      }
      return { capAllowed, capState };
    });
    if (!cap.capAllowed) {
      // The day's write budget is exhausted: fail CLOSED (see the
      // RATE_LIMIT_WRITE_CAP comment above) instead of letting
      // `allowed: true` through without persisting state — writing nothing,
      // exactly like a normal 429.
      console.error('ratelimit_write_cap_exhausted', route);
      const capRetrySec = Math.max(1, Math.ceil((cap.capState.windowStart + RATE_LIMIT_WRITE_CAP.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec: capRetrySec };
    }
    await env.KV.put(key, JSON.stringify(state), { expirationTtl: Math.ceil(windowMs / 1000) + 1 });
    return { allowed, retryAfterSec };
  });
}

/**
 * JSON response computed by `compute` and kept in the data center's Cache API
 * for `ttlSec` — in front of KV, so repeated traffic on the public routes
 * costs neither KV reads nor writes. Without the Cache API (Node/tests), it
 * always computes.
 */
async function edgeCached(request, key, ttlSec, compute) {
  const cache = edgeCache();
  if (!cache) return compute();
  const url = edgeKey(request.url, key);
  // The Cache API is best-effort: a read failure is a miss, and a write
  // failure must not turn an already-computed response into a 502.
  let hit = null;
  try {
    hit = await edgeGetJSON(cache, url);
  } catch (err) {
    console.error('edge_cache_read_failed', key, err?.message ?? String(err));
  }
  if (hit !== null) return hit;
  const data = await compute();
  try {
    await edgePutJSON(cache, url, data, ttlSec);
  } catch (err) {
    console.error('edge_cache_write_failed', key, err?.message ?? String(err));
  }
  return data;
}

// ---------- request body with a ceiling ----------

/**
 * Reads the request body as text, but never more than `maxBytes`. Returns
 * null if the body goes past the ceiling — without reading all of it: it
 * refuses straight away on the declared Content-Length and, for a streamed
 * body, cancels the read as soon as the ceiling is crossed.
 * `request.text()` alone pulled the whole body (a multi-MiB request) before
 * the 2 KB ceiling was even consulted.
 */
async function readBodyCapped(request, maxBytes) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = request.body?.getReader?.();
  if (!reader) {
    // No stream (tests/runtimes without a body): the text is already in memory.
    const text = await request.text();
    return new TextEncoder().encode(text).length > maxBytes ? null : text;
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  return new TextDecoder().decode(bytes);
}

// ---------- responses ----------

// Security headers on EVERY Worker response. Pages' _headers only covers the
// static content — the routes the Worker serves (API) answer for themselves
// and, without this, went out without nosniff or CSP (and the Headers
// workflow, which checks the site root, would never catch it). CSP 'none' is
// standard practice for JSON endpoints: even with everything sanitised, it
// guarantees nothing executes if a browser renders the response directly.
const RESPONSE_SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'",
  // Only the site itself (same origin) may include these responses in
  // no-cors mode; /api/mirror carries the requester's IP.
  'cross-origin-resource-policy': 'same-origin',
  // Pages' _headers covers the static content; without this, the Worker's
  // API responses went out without HSTS — harmless today (the zone already
  // forces HTTPS), but an outside scanner flags the absence, and this is
  // literally a site about security headers. Same max-age as _headers (2
  // years), without "preload" for the same reason (see there).
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
};

function corsHeaders(request, env) {
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  const headers = { Vary: 'Origin' };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS';
  }
  return headers;
}

function json(data, request, env, { status = 200, maxAge = 0, extra = {} } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
      ...RESPONSE_SECURITY_HEADERS,
      ...corsHeaders(request, env),
      ...extra,
    },
  });
}

// ---------- router ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS preflight.
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { ...RESPONSE_SECURITY_HEADERS, ...corsHeaders(request, env) },
      });
    }

    // Core Web Vitals beacon (first-party RUM). The Worker's only public
    // POST — layered defence: restricted Content-Type (navigator.sendBeacon
    // sends text/plain by default), a tiny body, a per-client rate limit, a
    // global write cap, and only aggregates stored. The response is always
    // 204 (accepted or dropped — indistinguishable).
    if (path === '/api/vitals' && request.method === 'POST') {
      const ctype = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (ctype !== '' && ctype !== 'application/json' && ctype !== 'text/plain') {
        return json({ error: 'unsupported_media_type' }, request, env, { status: 415 });
      }
      // Outside the router's try/catch (this POST comes before it): a rate
      // limiter failure (KV/Cache API) must give the same uniform response as
      // any dropped beacon, not an unhandled exception.
      let limit;
      try {
        limit = await rateLimit(env, request, 'vitals', { windowMs: 60_000, max: 30 });
      } catch (err) {
        console.error('vitals_ratelimit_failed', err?.message ?? String(err));
        return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
      }
      const { allowed, retryAfterSec } = limit;
      if (!allowed) {
        return json({ error: 'rate_limited' }, request, env, {
          status: 429,
          extra: { 'retry-after': String(retryAfterSec) },
        });
      }
      let text;
      try {
        text = await readBodyCapped(request, VITALS_MAX_BODY);
      } catch {
        return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
      }
      if (text === null) {
        return json({ error: 'payload_too_large' }, request, env, { status: 413 });
      }
      let sample;
      try {
        sample = normalizeVitals(JSON.parse(text));
      } catch {
        sample = null;
      }
      if (sample) {
        ctx.waitUntil(
          recordVitals(env, sample, Date.now()).catch((err) =>
            console.error('vitals_write_failed', err?.message ?? String(err)),
          ),
        );
      }
      return new Response(null, { status: 204, headers: RESPONSE_SECURITY_HEADERS });
    }

    if (request.method !== 'GET') {
      return json({ error: 'method_not_allowed' }, request, env, { status: 405 });
    }

    try {
      if (path === '/api/health') {
        return json({ ok: true, ts: Date.now() }, request, env);
      }

      // k-anonymous HIBP relay: the client only sends the SHA-1's first 5 hex
      // (the password never gets here). The prefix is strictly validated (5
      // hex) — it can't be reused to ask for anything else. Per-client rate
      // limit (it's user input, it mustn't become an HIBP amplifier) and a
      // 24 h cache per prefix (a public dataset). The prefix is never logged.
      if (path === '/api/pwned-range') {
        const prefix = normalizePrefix(url.searchParams.get('prefix'));
        if (!prefix) {
          return json({ error: 'invalid_prefix' }, request, env, { status: 400 });
        }
        const { allowed, retryAfterSec } = await rateLimit(env, request, 'pwned', {
          windowMs: 60_000,
          max: 20,
        });
        if (!allowed) {
          return json({ error: 'rate_limited' }, request, env, {
            status: 429,
            extra: { 'retry-after': String(retryAfterSec) },
          });
        }
        // Per-prefix cache in the Cache API, not KV (security audit
        // 2026-09-25): the prefix is chosen by the client, so every new
        // prefix was a KV write outside any ceiling — ~300/day from a single
        // IP within the rate limit.
        let data;
        try {
          data = await edgeCached(request, `pwned:${prefix}`, 86400, async () => ({
            suffixes: await fetchRange(prefix, { timeoutMs: UPSTREAM_TIMEOUT_MS }),
          }));
        } catch (err) {
          // Same 502 as the generic handler, plus a fixed reason code (no
          // message, no prefix) so the failure can be diagnosed from the client.
          console.error('request_failed', path, err?.stack ?? err?.message ?? String(err));
          return json({ error: 'upstream_error', reason: relayFailureReason(err) }, request, env, { status: 502 });
        }
        return json(data, request, env, { maxAge: 3600 });
      }

      // The zone firewall's breakdown, accumulated over 7 days from the
      // cron's daily snapshots (fw:<day>) — never an IP. The route's name
      // dates from when it also served the honeypot dashboards (ADR 0022);
      // the Cloudflare and Overview pages still read it under this name. 6 h
      // cache in KV (warmed by the cron) and 5 min in the data center.
      if (path === '/api/threat-intel') {
        const data = await edgeCached(request, THREAT_INTEL_CACHE.edge, 300, () =>
          cached(env, ctx, THREAT_INTEL_CACHE.kv, 6 * 3600, async () => ({
            firewall7d: await readFirewall7d(env, Date.now()),
          })),
        );
        return json(data, request, env, { maxAge: 300 });
      }

      // Core Web Vitals (RUM): p75 per metric over the last 7 days, from the
      // histograms accumulated by the beacon. Aggregates only.
      if (path === '/api/vitals') {
        const data = await edgeCached(request, 'vitals', 120, () =>
          cached(env, ctx, 'cache:vitals', VITALS_CACHE_TTL_SEC, async () =>
            vitalsStats(await readVitalsBuckets(env, Date.now())),
          ),
        );
        return json(data, request, env, { maxAge: 120 });
      }

      // CT watch: certificate issuances for the site's own domain, from the
      // public Certificate Transparency logs (crt.sh). No visitor input (the
      // query is fixed — it can't be reused as a proxy), so no rate limit of
      // its own: the 6 h cache with SWR already ensures crt.sh is only
      // queried now and then.
      if (path === '/api/ct') {
        const data = await edgeCached(request, 'ct', 1800, () =>
          cached(env, ctx, 'cache:ct', 6 * 3600, () => fetchCtWatch(env), { ttlFor: ctTtl }),
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // Cloudflare zone status: the zone's requests/cache/threats and this
      // Worker's invocations/errors, via the GraphQL Analytics API (data for
      // this zone/account only — not Radar, which is global and anonymous).
      // The 6 h cache already limits how often the Cloudflare API is hit;
      // ?refresh=1 forces a new request before then — since it accepts input
      // (the parameter), it gets a tight rate limit.
      if (path === '/api/cf-stats') {
        const refresh = url.searchParams.get('refresh') === '1';
        if (refresh) {
          const { allowed, retryAfterSec } = await rateLimit(env, request, 'cfstats', {
            windowMs: 10 * 60_000,
            max: 3,
          });
          if (!allowed) {
            return json({ error: 'rate_limited' }, request, env, {
              status: 429,
              extra: { 'retry-after': String(retryAfterSec) },
            });
          }
          // Global cap on manual refreshes (see REFRESH_WRITE_CAP).
          if (!(await consumeWriteBudget(env, 'refreshcap', REFRESH_WRITE_CAP, 2))) {
            const data = await edgeCached(request, 'cfstats', 1800, () =>
              cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env)),
            );
            return json(data, request, env, { maxAge: 1800 });
          }
          const data = await fetchCfStats(env);
          await env.KV.put('cache:cfstats', JSON.stringify({ data, exp: Date.now() + 6 * HOUR_MS }), {
            expirationTtl: 6 * 3600 + STALE_GRACE_SEC,
          });
          // The data center's copy becomes the fresh one too — otherwise the
          // next normal GETs in this colo kept seeing the old one for up to
          // 30 min.
          const cache = edgeCache();
          if (cache) {
            await edgePutJSON(cache, edgeKey(request.url, 'cfstats'), data, 1800).catch((err) =>
              console.error('edge_cache_write_failed', 'cfstats', err?.message ?? String(err)),
            );
          }
          return json(data, request, env);
        }
        const data = await edgeCached(request, 'cfstats', 1800, () =>
          cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env)),
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // L7 attacks in the last hour, global (Cloudflare Radar) — NOT attacks
      // on this site. It only reads what the cron stored
      // (refreshRadarAttacks): no visitor input, no fetch to Radar, no KV
      // write. Any failure (no data, a token without permission) is just
      // { ok: false } — the reason stays in the logs, not on a public route.
      if (path === '/api/radar-attacks') {
        const data = await edgeCached(request, 'radar-attacks', 300, async () => {
          const stored = await getJSON(env, RADAR_ATTACKS_KEY);
          return stored?.ok === true ? stored : { ok: false };
        });
        return json(data, request, env, { maxAge: 300 });
      }

      // External honeypot summary: it only reads what the cron stored
      // (refreshIntel). No visitor input, no fetch to the sensor, no KV write
      // — so no rate limit, like /api/radar. Aggregates only; see
      // lib/intel.js.
      if (path === '/api/intel') {
        const data = await edgeCached(request, 'intel', 1800, async () => {
          const stored = await getJSON(env, INTEL_KEY);
          return stored?.ok === true ? stored : { ok: false };
        });
        return json(data, request, env, { maxAge: 1800 });
      }

      // Radar: cybersecurity alerts and news, from the document the cron
      // writes to KV (it never fetches feeds here). No visitor input, so no
      // rate limit, like /api/ct and /api/radar-attacks: rateLimit falls back
      // to KV when the Cache API fails, and then each request would spend 2
      // writes of the ceiling shared with /api/pwned-range and /api/mirror.
      // 30 min in the data center in front of KV (the cron only changes the
      // document every 6 h).
      if (path === '/api/radar') {
        const data = await edgeCached(request, 'radar', 1800, async () =>
          (await getJSON(env, RADAR_KEY)) ?? RADAR_EMPTY,
        );
        return json(data, request, env, { maxAge: 1800 });
      }

      // Mirror: the "server's view" of this very request. No visitor input
      // (it isn't a proxy) and no state written at all — it only reads what
      // the request already carried. The IP is returned only to the requester
      // and never stored (ADR 0023). A light rate limit anyway, so the route
      // can't be hammered; the response is per-request, hence no-store (never
      // in a shared cache — otherwise one visitor's IP would reach another).
      if (path === '/api/mirror') {
        const { allowed, retryAfterSec } = await rateLimit(env, request, 'mirror', {
          windowMs: 60_000,
          max: 30,
        });
        if (!allowed) {
          return json({ error: 'rate_limited' }, request, env, {
            status: 429,
            extra: { 'retry-after': String(retryAfterSec) },
          });
        }
        const get = (name) => request.headers.get(name);
        return json(serverView(get, request.cf ?? {}), request, env);
      }
    } catch (err) {
      // Detail (stack) only in the Worker's logs — server side. The client
      // gets a generic error, with no stack, no internal path, no KV details.
      // `path` is safe (it contains no IP or secrets).
      console.error('request_failed', path, err?.stack ?? err?.message ?? String(err));
      return json({ error: 'upstream_error' }, request, env, { status: 502 });
    }

    return json({ error: 'not_found' }, request, env, { status: 404 });
  },

  // Crons (see wrangler.toml). Radar's (RADAR_CRON) only collects the feeds.
  // The */30 one warms the caches so the 1st visit after expiry doesn't pay
  // the upstream latency, and cleans up what the internal honeypot left in KV
  // (ADR 0022 — it only writes while there is something to delete).
  async scheduled(event, env, ctx) {
    if (event?.cron === RADAR_CRON) {
      ctx.waitUntil(
        refreshRadar(env).catch((err) => console.error('radar_refresh_failed', err?.message ?? String(err))),
      );
      return;
    }
    ctx.waitUntil(
      (async () => {
        await purgeLegacyHoneypotKeys(env).catch((err) =>
          console.error('legacy_honeypot_purge_failed', err?.message ?? String(err)),
        );

        await Promise.all([
          cached(env, ctx, 'cache:ct', 6 * 3600, () => fetchCtWatch(env), { capped: false, ttlFor: ctTtl }).catch(() => {}),
          // Cloudflare status + the firewall's daily snapshot (accumulates
          // 7 d). The snapshot does NOT live in cached()'s producer:
          // `cache:cfstats` is also refreshed by requests (?refresh=1 and GET
          // with stale-while-revalidate), and then the cron's producer
          // doesn't even run. Instead, each tick snapshots the most recent
          // thing in the cache — snapshotFirewall is idempotent per fetch, so
          // a tick with no new data costs a single read and no writes.
          cached(env, ctx, 'cache:cfstats', 6 * 3600, () => fetchCfStats(env), { capped: false })
            .then((stats) => snapshotFirewall(env, stats))
            .catch(() => {}),
          // Web Vitals p75 (7 d): warmed here like the rest. With a 120 s TTL
          // refreshed only by requests, the route alone spent the day's
          // CACHE_WRITE_CAP about 80 minutes after midnight UTC and then
          // served a frozen value for the rest of the day (security audit
          // 2026-12-04, not published).
          cached(env, ctx, 'cache:vitals', VITALS_CACHE_TTL_SEC, async () =>
            vitalsStats(await readVitalsBuckets(env, Date.now())), { capped: false }).catch(() => {}),
          // Firewall 7 d: warmed here so visits always hit the cache (6 h TTL,
          // see the /api/threat-intel route).
          cached(env, ctx, THREAT_INTEL_CACHE.kv, 6 * 3600, async () => ({
            firewall7d: await readFirewall7d(env, Date.now()),
          }), { capped: false }).catch(() => {}),
          // Cloudflare Radar attacks (globe): isolated like the others — a
          // failure here (network, a token without permission) never stops the
          // panels above from warming.
          refreshRadarAttacks(env).catch((err) =>
            console.error('radar_attacks_refresh_failed', err?.message ?? String(err)),
          ),
          // External honeypot summary: a file of a few KB, every 6 h.
          refreshIntel(env).catch((err) => console.error('intel_refresh_failed', err?.message ?? String(err))),
          // Radar (RSS feeds) is NOT collected here, not even when there is no
          // document yet: parsing CNCS (~1.7 MB) on top of these warm-ups
          // risked exceeding the Free plan's 10 ms of CPU in a single
          // invocation. Without a document, /api/radar serves RADAR_EMPTY
          // until the next RADAR_CRON.
        ]);
      })(),
    );
  },
};

