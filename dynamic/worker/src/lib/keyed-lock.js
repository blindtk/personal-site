// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Per-key async mutex: calls with the same key run one after another, calls
// with different keys run concurrently.
//
// Why: the rate limiter and the daily write budgets are read → decide → put
// sequences on stores without compare-and-swap (Cache API, KV). With N
// requests in flight, every one read the same prior state, passed, and wrote
// the same count+1 — 100 concurrent requests from one IP were all allowed
// against a limit of 30 (security audit 2026-12-04, not published). Holding a
// per-key lock across the whole sequence makes it atomic for every request
// that lands in the same isolate. Requests in other isolates or data centers
// are not covered by this (that needs a native rate-limiting rule or a
// Durable Object — see the 2026-12-04 update in ADR 0003).
//
// The map only holds keys with work in flight: an entry is removed as soon
// as its queue drains, so it cannot grow with the number of clients seen.

/** @returns {{ run: <T>(key: string, fn: () => Promise<T>) => Promise<T>, size: () => number }} */
export function createKeyedLock() {
  const tails = new Map();
  return {
    run(key, fn) {
      const prev = tails.get(key) ?? Promise.resolve();
      // The next caller waits for this one to settle, whether it resolved or
      // threw: one failed request must not block the key forever.
      const result = prev.then(() => fn());
      const tail = result.then(() => undefined, () => undefined);
      tails.set(key, tail);
      tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    size: () => tails.size,
  };
}
