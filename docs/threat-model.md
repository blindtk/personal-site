# Threat model

Living document — review every quarter or whenever a relevant architecture
decision is made (record the review date at the bottom of this file).
Origin: initial analysis in
§8 of the 2026-07-29 security review (not published).

## Assets

1. **The Cloudflare account** — by far the highest-value one; a compromise
   gives DNS control, certificate issuance, and traffic interception for
   the domain.
2. **The GitHub repository and its Actions secrets.**
3. **Domain and published-content reputation/integrity.**
4. **Visitor privacy** — the site explicitly promises zero-PII (see
   [ADR 0004](adr/0004-zero-pii-honeypot.md); since
   [ADR 0022](adr/0022-retire-internal-honeypot.md) the Worker stores no IP
   address at all); it's a breakable reputational asset.
5. **The Free-plan quota budget** (KV writes/day, Worker invocations) —
   unusually, a *budget* is an asset here: exhausting it degrades real
   protections (see Attack A1 below).
6. **The site's own security claims** — a site that documents its
   controls takes greater reputational damage if one of them turns out to
   be false.

## Trust boundaries

Internet → Cloudflare edge (WAF/Access) → Worker → upstream KV/APIs.
Developer laptop → GitHub (pull request + required checks; the only
human reviewer is the author — see `GOVERNANCE.md`) → Cloudflare Workers
Builds / Pages (automatic deploy, no verifiable provenance between CI and
production — *real gap, see H3*) → production (see `docs/architecture.md`).
Third-party news and alert feeds, Cloudflare Radar's API → the Worker's crons →
KV → browser DOM. The honeypot's feed Worker → service binding (`INTEL_FEED`)
→ this Worker's cron. The owner's home runner → `radar-relay` branch → Worker.
Tagged releases are a separate path: built and signed in GitHub Actions
(Sigstore provenance, reproducible, `docs/releases.md`), never deployed. npm registry → lockfile → build →
deployed artifact. Upstream APIs (crt.sh, HIBP, Cloudflare GraphQL) →
Worker → browser DOM. Browser → POST endpoint → KV.

## Attack surfaces

10 GET endpoints (most with no visitor input; `dynamic/worker/README.md`
lists them); 1 unauthenticated POST endpoint (`/api/vitals`); the static site; the
client-side tools (all local except `pwned`, `mirror`); the
GitHub Actions supply chain; the npm dependency tree; the Cloudflare
dashboard/API credentials.

## Most likely attacks

### A1 — Rate limit disablement via write-budget exhaustion
**Status: fixed on 2026-07-29** (see [ADR 0003](adr/0003-rate-limit-kv-vs-native.md)).
Original finding: with the global write cap (300/day) exhausted,
`rateLimit()` kept returning `allowed: true` without persisting state —
~300 trivial requests would disable the entire route's rate limit until
midnight UTC. Fixed to fail closed; migration to a native Cloudflare Rate
Limiting rule remains pending (manual dashboard decision).

### A2 — Honeypot dashboard poisoning
**Status: retired on 2026-10-02 with the internal honeypot
([ADR 0022](adr/0022-retire-internal-honeypot.md)).** Kept as the record: The honeypot's 60-events/day cap means
an attacker can fill the day's budget with trivial requests from a chosen
ASN, making the Threat Intelligence dashboard show attacker-chosen data and
hiding genuine scanning. Low impact (no security control depends on this
data); a possible mitigation (per-ASN sub-cap) is recorded as a
*nice-to-have*.

### A3 — Metric poisoning (Vitals)
**Status: accepted residual risk, out of necessity.** The POST endpoint
is unauthenticated by nature (that's what makes it useful). An attacker
can submit fabricated LCP/CLS values within the cap (1000 samples per UTC
day, enforced atomically by the `VITALS` Durable Object). Impact:
cosmetic/reputational — mitigation: be explicit on the page that this is
an unauthenticated first-party beacon.

### A4 — Dependency compromise via npm
**Status: mitigated in depth.** `minimumReleaseAge: 3 days`, OSV-Scanner
(every lockfile, on every PR), `npm audit signatures` (verifies registry
signatures, on lockfile PRs and weekly),
`npm ci --ignore-scripts` (no arbitrary postinstall runs in CI). Residual
risk: a compromised package with only scripts *required* to function (no
known case in this repo today).

### A5 — Predictable rate-limit salt if `RATE_SALT` is missing
**Status: closed 2026-12-24 ([issue #279](https://github.com/blindtk/personal-site/issues/279)).**
If the `RATE_SALT` secret is missing or empty (a misconfigured redeploy), the
rate-limited routes answer 503 and the Worker logs `rate_salt_missing`. Until
then it fell back to a public string, so anyone could compute the per-client
keys and target someone else's bucket. Residual risk: availability. A deploy
without the secret takes the Mirror, the password check, the manual refresh
and the Web Vitals beacon down until it is set; the rest of the API and the
site keep working.

### A6 — Hostile content in a Radar feed
**Status: mitigated.** The nine sources in `radar-feed.js` are fetched by a
cron, never on a visitor's request, without following redirects and with a
byte ceiling. Titles become plain text, links must be `https:` on the
source's own domain, and the page renders with `textContent`. The attack-map
data from Cloudflare Radar is reduced to country codes and percentages.
Residual risk: a compromised publisher can put a misleading title, linking to
its own site, on the page.

### A7 — The Radar relay
**Status: accepted, narrow.** CNCS blocks datacenter networks, so a job on
the owner's home runner fetches its feed and pushes a trimmed copy to the
`radar-relay` branch with a deploy key that can write to this repository
(`docs/secrets.md`). The ruleset keeps that key off `main`. Whoever held it
could change what the CNCS source shows, still within A6's limits. It is a
write credential for the repository, so it is handled as one: stored only as
a secret of a private repository, rotated yearly, and revoked at the first
doubt. In the other direction, that runner executes
`.github/scripts/radar-relay.mjs` from this repository's `main`: **a merge
here runs code on the owner's home network**, which is part of why `main`
needs a review. A relay that stops shows CNCS as down after 48 hours.

## Highest-impact attacks

### B1 — Cloudflare account compromise
Catastrophic and with no technical mitigation possible from this
repository — DNS control implies certificate issuance and full traffic
interception. **Controls to confirm outside the code:** hardware-key MFA
on the Cloudflare account, minimally-scoped and rotated API tokens,
account audit log review. This is the highest-impact risk and the least
discussed in the repository — deserves explicit confirmation, not
assumption. **Since 2026-12-02** the account credentials are also held in
an escrow vault for continuity (`GOVERNANCE.md`, "Continuity"): that vault
is now part of this asset's attack surface and needs the same strong MFA.

### B2 — GitHub account/Actions compromise
Well mitigated for the *pipeline* (SHA pins, an Actions allowlist,
`permissions: {}`, `persist-credentials: false`, zizmor + actionlint,
DCO, required checks). Third-party code in CI is kept away from secrets:
the Codecov upload runs in its own job with no secrets and an OIDC token
only. Residual risks: account-level MFA, and a single human reviewer —
the ruleset lets the admin merge their own PR without a second approval
(direct pushes to `main` are blocked).
Production deploy runs through Workers Builds, entirely outside GitHub
Actions (see B3, [ADR 0011](adr/0011-no-cloudflare-token-in-github-actions.md))
— finding H3 is the missing provenance and reviewer gate on that path,
not a deploy token, since no deploy credential lives on the GitHub side
at all. A deploy token would only become relevant if H3's remediation
moved production deployment into GitHub Actions instead.

### B3 — Developer laptop compromise
The normal path to Worker production is automatic (Workers Builds, on
push to `main` — see `docs/architecture.md`), not the laptop. But a
secondary manual path still exists (`npx wrangler deploy` from the laptop,
for the owner only and on purpose; agents only use `--dry-run`, `CLAUDE.md`)
that points at the same production Worker — a compromised laptop can still publish directly,
without going through GitHub. See finding H3 in
the 2026-07-29 security review (not published): the real gap isn't "manual deploy",
it's the absence of verifiable provenance and a reviewer gate on either
path.

## Abuse cases

- **Quota exhaustion** (A1) is the dominant one.
- `/api/pwned-range` as an HIBP proxy: contained — `normalizePrefix`
  restricts input to exactly 5 hex characters, rate limiting applies,
  results are cached for 24h. The prefix is never logged.
- The Worker's `CF_API_TOKEN` is read-only (analytics, firewall events,
  Radar) and is never sent along a redirect.
- `/api/intel` serves counts, ATT&CK technique ids and campaign slugs that
  match a fixed pattern: an allowlist reduces the summary before it is stored (`docs/intel-sync.md`).

## Supply-chain risks

`content/catalog.json` arrives as a pull request from a GitHub App
(`stars-catalog-sync[bot]`, `docs/catalog-sync.md`). It is data, checked by a
schema at build time, and goes through the same ruleset as any change.

Semgrep's `p/*` packages aren't pinnable (documented, mitigated by local
rules + retry). npm lifecycle scripts (mitigated: `--ignore-scripts` in
CI). New dependencies must also pass a license allowlist (Dependency
Review); every exception is recorded in `docs/vulnerability-policy.md`. **No provenance between CI and production on the Worker** — the
largest gap (finding H3).

## GitHub risks

The repository is public (since 2026-07-31, see `docs/cloudflare-deploy.md`
§6). Secret scanning and push protection are **on** (confirmed through
the repository API on 2026-12-02), in addition to gitleaks; private
vulnerability reporting is on too. The CI secrets live only in the
`production-checks` Environment, which only `main` can use (2026-12-26,
`docs/cloudflare-deploy.md` §7). Actions quota pressure — a real constraint while the repo was
private — no longer applies (public repos get unlimited Actions minutes).
Branch protection: `main` is behind a ruleset (PR, squash only, Code
Owners review, signed commits, no deletion or force-push, required checks
incl. `dco` — see `docs/ci-cd.md`); the admin can bypass the approval on a
pull request only, never push directly. `v*` tags, which start the signed
release, have their own ruleset: only a repository admin can create, move or
delete them (2026-12-26).

## Cloudflare risks

Free-plan quota exhaustion as a denial-of-service vector against
protections (A1). KV's eventual consistency undermining security logic
(partially mitigated by fail-closed). No Logpush — incident reconstruction
depends on the Observability retention window, which holds the Worker's own
error lines and exceptions only: invocation logs are off on purpose
(`wrangler.toml`), because they would store each visitor's IP and headers and
break the site's privacy claim. The cost is no per-request trail in the Worker.

## Explicitly accepted residual risks

Public-dashboard poisoning (A3) — unavoidable without authentication,
which would cost more than it's worth. Fidelity limits of the firewall
panels on the Free plan. Availability of crt.sh as the CT watcher's single
source. Zero-day in Astro or workerd. Cloudflare as a single point of
failure — accepted deliberately, the right call for a personal site.

---

## Review log

Next scheduled review: **2027-03-02** (quarterly).

| Date | Change |
| --- | --- |
| 2026-07-29 | Created, from the same day's security review (not published). |
| 2026-07-30 | Attack-surface counts corrected; Worker deploy described as automatic (Workers Builds), with H3 open for missing provenance/reviewer gate, not for lack of automation. |
| 2026-08-02 | "GitHub risks" updated: repository public since 2026-07-31; secret scanning/push protection noted as unconfirmed. |
| 2026-08-06 | Self-scan (`/api/scan`) removed — Cloudflare's challenge page was being graded instead of the site. Later the same day CSP violation reporting (`/api/csp-report`, `/api/csp-violations`) removed too, for a suspected false-signal problem of the same kind; the CSP itself is still enforced. A3 lost its CSP half. |
| 2026-10-02 | Internal honeypot retired ([ADR 0022](adr/0022-retire-internal-honeypot.md)): no decoy routes, IP list, `/api/honeypot`/`/api/map`/`/api/ticker`; 7 GET endpoints; NVD/CISA KEV no longer upstream; A2 retired. |
| 2026-10-06 | GitHub risks: branch protection recorded (ruleset on `main`); remaining settings checks tracked in `docs/cloudflare-deploy.md` §7. |
| 2026-12-02 | Quarterly review (late; due 2026-10-29). Endpoint count corrected (10 GET + 1 POST). Secret scanning and push protection confirmed on. New A5 (`RATE_SALT` fallback, issue #279). B1: the continuity escrow vault added to the attack surface. B2/trust boundaries: single human reviewer recorded, ruleset bypass limited to pull requests, Codecov job isolation, Actions allowlist. Supply chain: license allowlist, signed and reproducible releases (which do not close H3: releases are not what is deployed). |
| 2026-12-24 | A5 closed: the rate-limited routes fail closed (503) without `RATE_SALT` (issue #279). |
| 2026-12-26 | Checked against the code: added the Radar feeds (A6), the relay and its deploy key (A7), the honeypot service binding, the Worker's API token and the catalog PRs. B3: manual deploy described as it is now. |
