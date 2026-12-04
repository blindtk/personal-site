# ADR 0003 — Rate limiting in KV (fail-closed) as a transition to a native Cloudflare rule

**Status:** accepted, with a pending migration recorded as manual.

## Context

The Worker implements per-client rate limiting in
`dynamic/worker/src/lib/ratelimit.js`: a salted, daily-rotating hash of the
IP → KV key `rl:<route>:<hash>` → fixed window (count + window start).
There's also a **global write cap** for the rate limiter itself
(`RATE_LIMIT_WRITE_CAP`, 300/day) so a single client staying within its
per-route limit can't alone exhaust the ~1,000 writes/day ceiling for the
entire account on the Free plan.

KV is eventually consistent (~60s of global propagation). That's
acceptable for the honeypot/CSP/vitals aggregated counters (they don't
need per-request accuracy), but it's a structurally wrong foundation for a
rate limiter: concurrent requests across different colos can read stale
counts.

**Finding from a security review (2026-07-29,
the 2026-07-29 security review (not published),
finding A1):** when the global write cap (300/day) was exhausted,
`rateLimit()` kept returning `allowed: true` — it just stopped persisting
per-client state. That froze that client's window indefinitely: ~300
trivial requests (10 minutes of traffic from a single IP against
`/api/mirror` or `/api/vitals`, no need to distribute across origins)
would disable the entire route's rate limit until midnight UTC.

## Decision

**Short term (done, 2026-07-29):** `rateLimit()` now fails **closed** when
the global cap is exhausted — the route returns 429 to all clients until
the budget reopens, without spending any extra write (the 429 stays
"free", as it already did for per-client rate limiting). "Everyone gets
through" is traded for "everyone waits", which is the safe side of this
trade-off.

**Medium term (pending, manual decision by the repo owner):** replace the
rate limiting with a [native Cloudflare Rate Limiting
rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) (WAF,
available on the Free plan). Advantages over the current implementation:

- Applies **before** the Worker runs — zero CPU, zero KV writes.
- Doesn't depend on eventual consistency — the WAF enforces the limit correctly.
- Eliminates `ratelimit.js`, the `rl:`/`rlcap:` key space, and ~300
  writes/day from the KV budget, freeing them up for
  honeypot/CSP/vitals/firewall.

Not done in this round because it's a configuration change in the
Cloudflare dashboard (outside what a code PR can express) — see
§9 of the 2026-07-29 security review (not published) for the rule design.

## Consequences

- Until the migration to the native rule happens, failing closed is the
  safety net: even under deliberate abuse of the global cap, the worst
  case becomes "routes with visitor input are unavailable until midnight
  UTC", never "rate limiting silently turns off".
- Public reads with no rate limit (`/api/threat-intel`, `GET /api/vitals`,
  `/api/ct`, `/api/cf-stats` without `?refresh=1`) are
  unaffected — still served from cache regardless of this cap's state.
- A regression test in `dynamic/worker/test/logic.test.mjs` ("rate limit:
  daily global cap at ceiling fails closed…") pins this behavior; any
  future change that reverts it fails the tests.

## Update — 2026-09-25: per-client state moved to the Cache API

The 2026-09-25 security audit (not published)
confirmed that the KV rate limiter undercounted its own cost: each allowed
request wrote **two** keys (`rl:<route>:<hash>` + `rlcap:<day>`) while
`RATE_LIMIT_WRITE_CAP` counted one, and the HIBP relay also wrote an
uncapped `cache:pwned:<prefix>` per new prefix. One client staying within
every per-IP limit reached 1,141 KV writes in ~16 minutes, above the whole
account's daily budget.

**Decision:** the per-client state now lives in the data-center Cache API
(`caches.default`, `src/lib/edgecache.js`), which costs no KV writes, and
the HIBP cache moved there too. Consequences:

- No global rate-limiter budget remains to exhaust, so the "429 for every
  visitor until midnight UTC" failure mode of the fail-closed design above
  is no longer reachable by a single client.
- The limit is per data center, which matches what the KV version did in
  practice (eventual consistency meant colos could read stale counts). A
  cache entry evicted before its window ends only resets that one
  client's count.
- KV remains as the fallback when the Cache API is unavailable (Node in the
  tests, or a Worker fronted by Cloudflare Access). The fallback keeps the
  fail-closed behavior, now with its cap counted in writes (2 per allowed
  request).
- The native WAF rate-limiting rule is still the preferred end state. It
  enforces the limit before the Worker runs, so it also bounds CPU. It is
  still a dashboard change, pending the repo owner.

## Update — 2026-12-04: same-isolate concurrency

The second `security-audit` run (2026-12-04, not published) found that the
Cache API move kept the same read → `nextState` → put sequence, and that
neither the Cache API nor KV offers compare-and-swap. Every request a client
had in flight read the same prior count and passed: 100 concurrent requests
from one IP were all allowed against a limit of 30, and in the KV fallback
the global `rlcap` counter recorded 200 writes as 2. The daily write budgets
(`consumeWriteBudget`) had the same flaw.

**Decision:** every shared counter runs its read → decide → put under a
per-key async lock (`src/lib/keyed-lock.js`). Consequences:

- Within one isolate, concurrent requests are serialised per key, so the
  count is exact. A burst from one client pays its own latency; other keys
  are unaffected.
- Isolates and data centers are still independent. A client whose requests
  land on several isolates or colos can still exceed the limit by that
  factor. This is why the native WAF rate-limiting rule, enforced before
  the Worker runs, remains the end state. It is an owner action item.
- A Durable Object was considered and not chosen. Every request,
  including blocked ones, would cost a DO request, and the Free plan's
  daily DO quota is shared with `VITALS`. A flood could then exhaust it
  and take the vitals route down with the limiter.


## Update — 2026-12-04: native WAF rule in place

The owner configured the zone's native rate-limiting rule (the Free plan
allows one): `API rate limit`, matching `/api/pwned-range`, `/api/mirror`,
`/api/vitals` and `/api/cf-stats`, 20 requests per 10 s per IP, Block for
10 s (`docs/cloudflare-deploy.md` §5). It replaced a "Leaked credential
check" rule that could never fire, since the site has no login.

This is the end state the previous updates pointed to. The rule runs before
the Worker, in every data center, so it also bounds CPU. The Worker's own
per-route limiter stays: it is finer (per route, 30 or 20 per minute
against the WAF's 20 per 10 s across all four routes) and still covers a
runtime outside the zone.
