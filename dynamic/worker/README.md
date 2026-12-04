# personal-site-worker

Backend for the site's security features: the Cloudflare/firewall
panels, CT watch, Web Vitals, the HIBP range relay and the mirror. A single
Cloudflare Worker + one KV namespace.

> The site's internal honeypot (decoy paths, IP list, hostile-traffic map
> and the KEV/NVD ticker) was retired on 2026-10-02 —
> [ADR 0022](../../docs/adr/0022-retire-internal-honeypot.md). The
> honeypot is now the separate `honeypot-vps-infra` project. The cron's
> `purgeLegacyHoneypotKeys` deletes what it left in KV.

> **Why it lives here and not in `static/`:** the monorepo rule is that
> `static/` is 100% client, no backend. Anything that needs a server
> belongs in `dynamic/`.

## Endpoints

| Route | What it does | Cache | Rate limit |
| --- | --- | --- | --- |
| `GET /api/pwned-range` | k-anonymity proxy to the Have I Been Pwned range API (the `pwned` tool) — only the 5-character hash prefix leaves the browser; a range over 20 000 entries (or an empty one) is a 502, never a silently truncated list | 24 h per prefix (data-center Cache API — never KV) | 20/min per client |
| `GET /api/threat-intel` | The zone firewall's 7-day breakdown (`firewall7d`: by action, source, country, ASN, and per day), from the cron's daily snapshots — never an IP. The name dates from when it also served the honeypot dashboards | 6 h | — |
| `POST /api/vitals` | Web Vitals receiver (LCP/CLS/etc.) — unauthenticated first-party beacon, the Worker's only public POST endpoint | — | 30/min per client (429 past this limit) + global cap of 1000 samples per UTC day, enforced atomically by the `VITALS` Durable Object (silently dropped past the cap, still 204) |
| `GET /api/vitals` | Web Vitals aggregates (p75 + rating, per histogram) | 120 s (data-center Cache API, then KV) | — |
| `GET /api/ct` | CT watcher: certificates issued for the domain (Certificate Transparency logs, 90 d) | 6 h | — |
| `GET /api/cf-stats` | Cloudflare zone status: zone requests/cache/threats (+ top countries by threats) + this Worker's invocations/errors (GraphQL Analytics API) | 6 h | `?refresh=1`: 3/10 min |
| `GET /api/mirror` | Mirror: the "server's view" of this request (TLS/ASN/country/UA, and the requester's own IP — echoed back, **never stored**; ADR 0023) | — (per-request, `no-store`) | 30/min per client |
| `GET /api/radar` | Radar: cybersecurity alerts and news (`{generated, sources:[{id,name,type,lang,ok,err?,since?}], items:[{t,u,s,d}]}`; a source that is down says why — `err` — and since when), read from the document the cron writes to KV (`radar:feed`) — **never fetches a feed on a visitor's request** | 30 min (data-center Cache API, then KV; its own cron, `13 */6 * * *`, rewrites it every 6 h) | 60/min per client |
| `GET /api/intel` | Honeypot summary on the Threat Intel project page: aggregates reduced from the external sensor's `history.json` (published addresses, sessions started in 7 days, credential pairs, artifacts, top ATT&CK techniques, recognised tooling). Only reads what the cron stored (`intel:summary`); no summary is `{ ok: false }`. **No IP address is fetched, stored or served** | 30 min (data-center Cache API); KV value refreshed every 6 h by the `*/30` cron | — (no visitor input, no upstream call) |
| `GET /api/radar-attacks` | Attack map, World tab (`/este-site/mapa-de-ataques/`): the last hour's top 30 layer 7 attack pairs, origin country → target country, in % — **global** Cloudflare Radar data, not attacks on this site. Only reads what the cron stored (`radar:attacks`); any failure is `{ ok: false }` | 5 min (data-center Cache API); KV value refreshed every 30 min by the cron | — (no visitor input, no upstream call) |
| `GET /api/health` | Liveness | — | — |

## Privacy

[ADR 0004](../../docs/adr/0004-zero-pii-honeypot.md): no IP address is
stored anywhere by this Worker — and since ADR 0022 that has no
exception. The only thing derived from the IP is the rate-limit key — a
truncated SHA-256 hash combining `RATE_SALT` with the UTC date (this
derived key changes daily even though the underlying `RATE_SALT` secret
itself is rotated manually on a weekly cadence, see the secrets table
below), kept only during the limit's window and never associated with any
event. `/api/mirror` returns the IP of the request it answers to that
same requester (`no-store`) and never stores or logs it
([ADR 0023](../../docs/adr/0023-mirror-echoes-client-ip.md)).

## CT watcher (`/api/ct`)

Any TLS certificate issued for the domain gets recorded in public
Certificate Transparency logs — including one an attacker managed to
issue after a DNS/registrar takeover. The Worker queries crt.sh (two
queries: apex and `%.domain`, because a certificate issued only for a
subdomain would never show up in the apex query), deduplicates
precert/leaf by serial, and compares every issuance against the
`CT_EXPECTED_ISSUERS` allowlist — anything that doesn't match shows up as
**unexpected** on the Evidence page panel (`/este-site/provas/`).

No visitor input (the query is fixed, derived from `SCAN_TARGET`) — not
reusable as a proxy and doesn't need its own rate limit. crt.sh is
unstable by nature: the 6h cache with stale-while-revalidate serves the
last good snapshot while the refresh runs in the background, the cron
warms the cache, and if one of the two queries fails, the other's
partial result is used (both failing ⇒ 502 and the panel shows the
fallback). The data is 100% public (it's in the CT logs); everything that
still reaches the client goes through `sanitizeText`, and only names
belonging to the domain are persisted (`src/lib/ct.js`, covered by a
test).

## Cloudflare Status (`/api/cf-stats`)

Panels on the Cloudflare page (`/este-site/cloudflare/`, also read by
the Overview's performance panel) with real metrics for this zone/Worker —
requests, cache rate, threats blocked by Cloudflare's edge (with a table
of the origin countries with the most blocked threats over the last 7
days), and this Worker's own invocations and errors — via the
**GraphQL Analytics API** (`api.cloudflare.com/client/v4/graphql`).

The country table sums the `countryMap` field from each day in the
window (it's per day, not per period — the aggregation happens here, in
`topCountriesByThreats` in `src/lib/cf-analytics.js`), filters out
countries with zero threats and invalid codes, and shows the top 10 by
blocked threats, covering what the Cloudflare WAF/edge blocked across the
**entire** zone.

**This is not Cloudflare Radar** (Radar only feeds the separate attack
globe, `/api/radar-attacks`, see `src/lib/radar-attacks.js`). Radar is a global, anonymous aggregate
across all Cloudflare customers — it knows nothing about this specific
domain, it only serves as borrowed context ("how the internet out there
is doing"). The GraphQL Analytics API, by contrast, only returns data for
**this** zone/account, authenticated with `CF_API_TOKEN` — it's the same
source that feeds the Cloudflare dashboard when you log in. Daily
aggregates only; never IPs or individual visitor data.

Needs three vars (`CF_ZONE_TAG`, `CF_ACCOUNT_ID`, `CF_WORKER_SCRIPT`, see
`wrangler.toml`) and the `CF_API_TOKEN` secret, created at
dash.cloudflare.com → My Profile → API Tokens, with the scopes:

- `Zone Analytics:Read` + `Account Analytics:Read` — zone requests/cache/
  threats and Worker invocations (`CF_STATS_QUERY`).
- `Zone Firewall Services:Read` + `Zone WAF:Read` +
  `Account Firewall Access Rules:Read` — for the separate, best-effort
  request that reads the raw `firewallEventsAdaptive` dataset (24h, the
  only one accessible on the Free plan) and aggregates by
  action/origin/country (`CF_FIREWALL_QUERY`/`firewallBreakdown` in
  `src/lib/cf-analytics.js`). A daily cron (`scheduled()` in
  `src/index.js`) snapshots whatever `cache:cfstats` currently holds — no
  matter whether the cron, `?refresh=1` or a stale-while-revalidate GET
  refreshed it; the snapshot is idempotent per fetch — into KV and merges
  7 days (`snapshotFirewall`/`readFirewall7d`) — that's what feeds the
  firewall-by-action/origin/country (7d) and mitigation-per-day panels
  on the Cloudflare page (`/api/threat-intel`).
  Without these three scopes, the request fails silently (it's
  *best-effort*, never takes down the core) and those panels stay stuck
  at zero — with no visible error, because that's exactly the intended
  graceful-degradation behavior. The same three scopes also feed a
  **second, separate request**
  (`CF_FIREWALL_DETAIL_QUERY`/`firewallDetailBreakdown`, same raw
  dataset, `clientRequestPath`/`userAgent`/`clientAsn` fields) that
  powers the most-targeted-URLs, user-agents and networks tables on the
  same page — no 7-day accumulation
  (stays at 24h). A separate request on purpose: a schema drift here
  should never wipe out the action/origin/country tables that already
  work. `clientIP` is available in this same dataset but is never
  requested or processed — zero-PII by the site's own choice. A URL or
  user-agent is only published when it was seen at least
  `CF_FIREWALL_MIN_COUNT` (5) times in the window (weighted by
  `sampleInterval`, inclusive cut): a rare one can identify a single
  visitor. Networks (ASN) are coarse enough to have no threshold.

Without the first group's vars/secret, the route returns 502 and the
panel shows the fallback — the same pattern as the CT watcher without
`SCAN_TARGET`.

The 6h cache already limits how often the Cloudflare API gets hit on the
normal path. `?refresh=1` forces a fresh request ahead of that — useful
so you don't have to wait 6h after changing the data's shape (e.g. when
`topCountries` was added, old KV entries lacked that field until they
expired or a manual refresh replaced them) — and, since it accepts input
(the parameter itself), it carries a tight rate limit (3/10 min).

Pure logic in `src/lib/cf-analytics.js` (parses the GraphQL response,
tested with known vectors — any missing field or schema change on
Cloudflare's side degrades to 0, never breaks the panel).

### Errors and logs

Client-facing error responses are always generic (`upstream_error`,
`rate_limited`, …) — never stack traces, internal paths, or KV detail.
The detail (the stack) stays only in the Worker's logs (server-side) via
`console.error`, and those logs never include the IP.

### KV write budget

The Workers KV Free plan allows ~1,000 writes/day for the **whole**
account, shared by everything this Worker persists. Every write reachable
from an anonymous request is therefore counted against a **daily budget
measured in writes** (not events — `src/lib/kvcap.js`, `cost` = the number
of puts the event makes, including its own counter):

| Budget | Writes/day | Covers |
| --- | --- | --- |
| `CACHE_WRITE_CAP` | 80 | KV cache refreshes triggered by public GETs (2 puts each) |
| `REFRESH_WRITE_CAP` | 40 | `/api/cf-stats?refresh=1` (2 puts each) |
| cron (fixed rate) | ~16 (≤ 48 worst case) | cache warm-up every 30 min, firewall snapshot — one write per distinct `cache:cfstats` fetch, so request-driven refreshes can add a few (the legacy-honeypot clean-up writes only once) |
| cron: Radar | 4 | `radar:feed`, one put per collection, every 6 h (`src/lib/radar-feed.js`) |

Total ≈ 445/day, leaving headroom for the overshoot concurrent requests can
cause (the counters are best-effort read-then-write on an eventually
consistent store). Past a budget, the sample is dropped (the beacon still
returns the same 204) or the cache serves its
stale copy instead of rewriting it.

Two things deliberately **don't** use KV, so they cost none of that budget
(`src/lib/edgecache.js`, the data-center Cache API): the per-client
rate-limit state and the HIBP range cache. Before the 2026-09-25 security
audit both lived in KV, and a single client could exhaust the account's
daily writes through them in ~16 minutes (the audit report is not
published).
Every public cached route (`/api/vitals`, `/api/threat-intel`, `/api/ct`,
`/api/cf-stats`, `/api/radar`, `/api/radar-attacks`) is also
cached there first, for as long as its response `max-age`. Repeated
requests therefore cost no KV operations, and they don't re-run the
producer even while the KV write budget is exhausted. The Cache API is
best-effort: a failed read counts as a miss and a failed write is ignored.
If the rate limiter's Cache API calls fail, it falls back to the KV path. See `dynamic/PLAN.md` and ADRs 0003/0006.

## Development

```bash
cd dynamic/worker
npm install
npm test          # pure logic (node --test) — no network, no Cloudflare
npx wrangler dev  # local Worker with in-memory KV
```

The modules in `src/lib/` are pure and covered by `test/logic.test.mjs`
(aggregation, sanitization, rate limiting, CT, mirror, write budgets)
with known vectors.

## Deploy

> This section describes the manual flow via the `wrangler` CLI. In
> production, deploy runs automatically via **Workers Builds**
> (Cloudflare's Git integration) on every push to `main` — same idea, the
> commands underneath are the same (`wrangler deploy`), but configured in
> the dashboard instead of run by hand. See
> [`docs/cloudflare-deploy.md`](../../docs/cloudflare-deploy.md) for that
> process and the real problems solved (routes not taking effect because
> `routes` was misplaced in `wrangler.toml`, `workers.dev` public by
> default, etc.) — worth reading before touching this file again.

### 1. KV namespace + secrets

```bash
npx wrangler kv namespace create HONEYPOT
npx wrangler kv namespace create HONEYPOT --preview
# paste the ids into wrangler.toml (id / preview_id). The namespace name
# predates ADR 0022; the binding the code reads is `KV`.

npx wrangler secret put RATE_SALT     # any long random string
```

### 2a. Deploy on the real domain (what's in production)

The `routes` block in `wrangler.toml` (`/api/*` on `danielmala.co`) is
already active — `npx wrangler deploy` (or a push to `main`, via Workers
Builds) intercepts those paths; the rest of the site
stays served by Cloudflare Pages. Since the API ends up **same-origin**,
the frontend calls `/api/...` and the CSP's `connect-src 'self'` is
enough — nothing to change.

### 2b. Deploy on `*.workers.dev` (to test right away, without a domain)

`npx wrangler deploy` with no routes publishes to
`personal-site-worker.<account>.workers.dev`. In that case:

1. Set `PUBLIC_API_BASE` in the site's build to that URL (see
   `static/src/config.ts`).
2. Authorize the site's origin on the Worker: `ALLOWED_ORIGINS` (var)
   with the `*.pages.dev` URL.
3. Add that origin to the CSP's `connect-src` in
   `static/public/_headers` — the **only** exception to the `'self'`
   CSP, and only needed in this test mode. Not needed in mode 2a.

## Variables and secrets — summary

| Name | Type | Where | For |
| --- | --- | --- | --- |
| `KV` | binding | wrangler.toml | single namespace (firewall snapshots, caches, write budgets) |
| `VITALS` | Durable Object binding | wrangler.toml (`[[durable_objects.bindings]]` + `[[migrations]]`, `new_sqlite_classes`) | `VitalsCounter`: Web Vitals histograms and the 1000 samples/day cap, updated atomically (`src/lib/vitals-counter.js`). The class migration is applied by the first `wrangler deploy`. |
| `RATE_SALT` | secret, **mandatory** | `wrangler secret put` | rate-limit hash; the secret itself is rotated manually WEEKLY (invalidates accumulated limits on purpose) — the *effective* rate-limit key derived from it already changes daily (see Privacy section above). **Unresolved risk:** if unset, the Worker logs `rate_salt_missing` but doesn't fail closed — it falls back to the public, hardcoded `'rotate-me'` string (`dailySalt` in `src/lib/ratelimit.js`), so rate-limiting continues to "work" with a predictable salt instead of stopping. Fixing this (reject requests when the secret is absent) is tracked as a separate Worker change, not a docs fix. |
| `CF_API_TOKEN` | secret | `wrangler secret put` | Analytics:Read (zone + account) + Firewall/WAF:Read (zone + account) token, for `/api/cf-stats` — see the "Cloudflare Status" section above |
| `ALLOWED_ORIGINS` | var | wrangler.toml | CORS (mode 2b only) |
| `SCAN_TARGET` | var | wrangler.toml | own site URL — feeds the CT watch's domain |
| `CF_ZONE_TAG` | var | wrangler.toml | zone ID, for `/api/cf-stats` |
| `CF_ACCOUNT_ID` | var | wrangler.toml | account ID, for `/api/cf-stats` |
| `CF_WORKER_SCRIPT` | var | wrangler.toml | this Worker's name on the account, for `/api/cf-stats` |
