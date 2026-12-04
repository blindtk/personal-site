// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Global cap on KV writes per time window. Pure and testable — the state
// transition lives here; index keeps the counter in KV.
//
// Why: the KV Free plan has ~1,000 writes/day for the whole account, and
// some write paths are reachable by anonymous requests (vitals samples,
// cache refreshes, ?refresh=1). An attacker hammering them could exhaust
// that budget. This fixed-window counter (global, not per IP) puts a hard
// ceiling: past the maximum, extra events are dropped (the request returns
// the same, indistinguishable response). It is best-effort — KV is
// eventually consistent, so requests in other isolates or data centers can
// go over the ceiling; the goal is to bound the order of magnitude of the
// cost, not to count every single event. Within one isolate the callers in
// index.js run underCap's read → decide → put under a per-key lock
// (lib/keyed-lock.js): without it, N concurrent requests all read the same
// count and passed (security audit 2026-12-04, not published).
//
// The unit is WRITES, not events (security audit of 2026-09-25, not
// published): a honeypot event (since retired, ADR 0022) cost 4-5 puts and
// a request accepted by the rate limiter costs 2 (state + counter), but the
// caps counted 1 per event — the real total exceeded the account budget
// the caps claimed to respect. `cost` is the number of puts the event will
// make, INCLUDING the counter's own write, and `max` is now a budget of
// writes per window.

/**
 * Decides whether an event costing `cost` writes fits in the window's cap.
 *   prev — { count, windowStart } | null (state read from KV)
 *   now  — epoch ms
 *   windowMs, max — window configuration (max in writes)
 *   cost — writes the event will make (default 1)
 * Returns { allowed, state }. When allowed is false, state keeps the count
 * (without incrementing it) so it doesn't grow without bound.
 */
export function underCap(prev, { now, windowMs, max, cost = 1 }) {
  let count = prev?.count ?? 0;
  let windowStart = prev?.windowStart ?? now;
  if (now - windowStart >= windowMs) {
    count = 0;
    windowStart = now;
  }
  const allowed = count + cost <= max;
  return { allowed, state: { count: allowed ? count + cost : count, windowStart } };
}
