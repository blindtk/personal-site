# Roadmap

What the project intends to do over roughly the next year, and what it
deliberately does not intend to do. It is a statement of direction, not a
promise of dates: this is a personal project with a single maintainer
([`GOVERNANCE.md`](../GOVERNANCE.md)). Detailed decisions live in
[`dynamic/PLAN.md`](../dynamic/PLAN.md) and the ADRs in [`adr/`](adr/).

## Intended

- **Keep everything current and secure.** Weekly dependency updates
  (Renovate), the held-back major upgrades tracked in
  [issue #211](https://github.com/blindtk/personal-site/issues/211)
  (TypeScript 7, Jazzer.js 4), and the security gates in
  [`ci-cd.md`](ci-cd.md) and [`vulnerability-policy.md`](vulnerability-policy.md).
- **Close known residual risks** recorded in the threat model and the
  Worker README, such as making the rate limiter fail closed when its
  salt secret is missing.
- **Server-side tools**, in the priority order of `dynamic/PLAN.md`
  ("Next tools"): DNS lookup, whois, HTTP security header analysis for any
  site, DNSBL check. Each needs an explicit decision before work starts.
- **Content:** more blog posts and project write-ups, always in both
  Portuguese and English.
- **OpenSSF Best Practices:** keep the Baseline and Metal badges current.
  The levels that require independent human review of every change
  (Baseline-3, Metal gold) need a second maintainer; that is the blocker,
  not tooling.

## Not intended

- Accounts, logins, or storing any personal data about visitors.
- Third-party scripts, trackers or analytics on the site.
- Turning the Worker into a generic proxy for arbitrary requests.
- Ideas listed under "Shelved ideas" in `dynamic/PLAN.md` without a new
  decision.

Suggestions are welcome as GitHub Issues.
