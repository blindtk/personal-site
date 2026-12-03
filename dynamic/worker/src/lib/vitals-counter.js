// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Core Web Vitals Durable Object: a single global object ("global") that
// owns the daily histograms and the per-day sample ceiling.
//
// Why: in KV, `recordVitals` was read → add → write, and two concurrent
// samples read the same histogram and one disappeared; the daily ceiling
// (`underCap`) had the same flaw and let a little past the limit through
// (see lib/kvcap.js). A Durable Object is single-threaded and its storage
// operations don't interleave (the platform's input gates), so
// read-add-write here is atomic: each accepted sample counts exactly once
// and the ceiling is exact.
//
// Good side effect: the writes no longer spend the KV budget (Free plan:
// ~1,000 writes/day for the account) — DO storage has its own quota.
//
// A "classic" class (fetch + constructor(state)), without `extends
// DurableObject` from `cloudflare:workers`, so `node --test` can import it.
// It is only reachable through the Worker's VITALS binding: it has no public
// route. Histogram logic in lib/vitals.js (pure).

import { emptyVitalsBucket, addVitals } from './vitals.js';

const DAY_MS = 86400_000;

/** Maximum samples accepted per UTC day (the rest are dropped). */
export const VITALS_MAX_SAMPLES_PER_DAY = 1000;
/** Histograms older than this many days are deleted (the read window is 7). */
export const VITALS_RETENTION_DAYS = 9;
export const VITALS_READ_DAYS = 7;

export const vitalsDayKey = (ms) => `vit:${new Date(ms).toISOString().slice(0, 10)}`; // vit:2026-07-24

export class VitalsCounter {
  constructor(state) {
    this.storage = state.storage;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/record') {
      const { sample, now } = await request.json();
      return Response.json({ accepted: await this.record(sample, Number(now)) });
    }
    if (request.method === 'GET' && url.pathname === '/read') {
      return Response.json({ buckets: await this.read(Number(url.searchParams.get('now'))) });
    }
    return new Response(null, { status: 404 });
  }

  /** Counts the sample on `now`'s day. false = the day's ceiling was reached (dropped). */
  async record(sample, now) {
    if (!Number.isFinite(now)) throw new Error('vitals_bad_now');
    const key = vitalsDayKey(now);
    const bucket = (await this.storage.get(key)) ?? emptyVitalsBucket();
    if (bucket.count >= VITALS_MAX_SAMPLES_PER_DAY) return false;
    addVitals(bucket, sample);
    await this.storage.put(key, bucket);
    // Only on the day's 1st record: the rest of the day doesn't pay for the listing.
    if (bucket.count === 1) await this.prune(now);
    return true;
  }

  /** The last 7 days' histograms, today first (null = a day with no data). */
  async read(now) {
    if (!Number.isFinite(now)) throw new Error('vitals_bad_now');
    const keys = Array.from({ length: VITALS_READ_DAYS }, (_, i) => vitalsDayKey(now - i * DAY_MS));
    const found = await this.storage.get(keys);
    return keys.map((k) => found.get(k) ?? null);
  }

  async prune(now) {
    const oldest = vitalsDayKey(now - (VITALS_RETENTION_DAYS - 1) * DAY_MS);
    const all = await this.storage.list({ prefix: 'vit:' });
    const stale = [...all.keys()].filter((k) => k < oldest); // ISO → lexical order = chronological
    if (stale.length) await this.storage.delete(stale);
  }
}
