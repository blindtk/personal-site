# Assurance case

Why the project's security requirements are believed to be met. It ties
together the threat model, the trust boundaries, the secure-design
principles applied, and the common implementation weaknesses that are
countered, each with the evidence a reader can check.

## Claim

The site and its Worker do not expose visitors to script injection, do
not collect or leak visitor personal data, cannot be turned into an open
proxy or abused to exhaust the protections they depend on, and only
production code that passed the repository's security gates is deployed
and released.

## Threat model

The assets, attackers, most likely and highest-impact attacks, and
accepted residual risks are in [`threat-model.md`](threat-model.md). The
highest-value asset is the Cloudflare account, followed by the GitHub
repository and its Actions secrets (who holds them:
[`GOVERNANCE.md`](../GOVERNANCE.md); how they are managed:
[`secrets.md`](secrets.md)).

## Trust boundaries

Identified in [`architecture.md`](architecture.md#trust-boundaries) and
the threat model:

| Boundary | How it is controlled |
| --- | --- |
| Internet → Cloudflare edge → Pages/Worker | Zone WAF, rate limits in the Worker, no client header trusted without validation (`sanitize.js`) |
| Worker → upstream APIs (crt.sh, HIBP, Cloudflare GraphQL, RSS feeds) | Read-only calls with timeouts; every upstream value is sanitized before it reaches the browser (`sanitizeText`, `escapeHtml`, fuzzed in CI) |
| Browser → Worker (`POST /api/vitals`) | Size cap, schema normalization, sampling cap and a sized KV write budget |
| Developer → GitHub → Cloudflare deploy | Pull request + required checks ruleset, no deploy credential on GitHub ([ADR 0011](adr/0011-sem-token-cloudflare-no-github-actions.md)) |
| npm registry → build | Lockfiles, `npm ci --ignore-scripts`, OSV-Scanner, registry signature checks, Renovate's release-age delay |

## Secure design principles applied

The Saltzer and Schroeder principles, as applied here:

- **Economy of mechanism.** A static site plus one small Worker; no
  database, no accounts, no server-side sessions.
- **Fail-safe defaults.** CSP `default-src 'self'`, `trusted-types 'none'`,
  every workflow starting from `permissions: {}`, deny-by-default WAF
  policy, and checks that fail closed (`check-vex.mjs`, `check-dco.mjs`).
- **Complete mediation.** Every `/api/*` request passes the same
  validation and rate-limit path in the Worker.
- **Open design.** The repository, threat model and controls are public;
  nothing depends on secrecy of the design, only of a few secrets.
- **Separation of privilege.** Signing a release needs the `release` job's
  OIDC identity; the job that runs third-party build code cannot sign
  (`release.yml`).
- **Least privilege.** Read-only Cloudflare API token, per-job GitHub
  token scopes, no deploy token on GitHub.
- **Least common mechanism.** Browser tools run entirely client-side; only
  two tools need the Worker, and they are labelled as such.
- **Psychological acceptability.** Security is visible and verifiable from
  the site itself (the evidence page, X-ray mode, live header checks).

## Common implementation weaknesses countered

| Weakness (OWASP Top 10 / CWE) | Countermeasure | Evidence |
| --- | --- | --- |
| XSS (CWE-79) | No inline scripts; strict CSP with Trusted Types; DOM built without HTML sinks; output sanitizers for upstream data | `static/public/_headers`, Semgrep custom DOM-XSS rules (`.semgrep/`), CodeQL, `sanitize.js` fuzzing (`ci-fuzzing.yml`), live "Try to break this" page |
| Injection in CI (CWE-78, CWE-94) | No untrusted input interpolated into `run:`; env-only | zizmor + actionlint required checks |
| Sensitive data exposure (CWE-200, CWE-359) | Zero-PII design: no IPs stored, k-anonymity for password checks | [ADR 0004](adr/0004-zero-pii-honeypot.md), [ADR 0022](adr/0022-retire-internal-honeypot.md), `/ferramentas/pwned/` |
| Resource exhaustion (CWE-400, CWE-770) | Rate limits, payload caps, sized KV write budget | Threat model A1, `ratelimit.js`, KV write-cap tests in `dynamic/worker/test/logic.test.mjs` |
| SSRF / open proxy (CWE-918) | The Worker only calls a fixed set of upstream hosts; no user-supplied URL is fetched | `dynamic/worker/src/`, `dynamic/PLAN.md` principles |
| Vulnerable or malicious dependencies (CWE-1395) | OSV-Scanner (any severity) + Dependency Review + `npm audit signatures` | [`vulnerability-policy.md`](vulnerability-policy.md) |
| Hard-coded credentials (CWE-798) | Push protection + gitleaks on full history | [`secrets.md`](secrets.md) |
| Clickjacking, MIME sniffing, downgrade | `frame-ancestors 'none'`, `X-Frame-Options`, `nosniff`, HSTS (2 years, `includeSubDomains`; preload deliberately deferred, `security-headers.md`) | [`security-headers.md`](security-headers.md), `verify-headers.yml` daily against production |
| Weak TLS | Cloudflare-terminated TLS, graded monthly | `verify-tls.yml` (testssl.sh) |
| Tampered releases | Sigstore provenance, reproducible tarballs | [`releases.md`](releases.md) |

## Residual risk

What is not argued away is listed in the threat model's "Explicitly
accepted residual risks" and in [`GOVERNANCE.md`](../GOVERNANCE.md)
("Review of changes"): changes are reviewed by automated tools and one
human, the maintainer, not by a second independent person.
