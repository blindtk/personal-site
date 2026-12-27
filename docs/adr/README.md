# ADRs (Architecture Decision Records)

Short record of architecture decisions with real trade-offs — what was
chosen, what was rejected, and why. Most of these decisions were already
documented in code comments, in `dynamic/PLAN.md`, or in security reviews
that were not published; these files summarize them in a format that doesn't
require reading hundreds of lines of planning to get the essentials.

Format: Context → Decision → Consequences. No empty sections, no
"Alternatives considered" pretending there were options that never
existed.

## Site & Worker architecture

| ADR | Decision |
| --- | --- |
| [0001](0001-csp-no-inline.md) | CSP without `unsafe-inline`, without per-block hashes: eliminate inline instead of cataloguing it |
| [0003](0003-rate-limit-kv-vs-native.md) | Rate limiting in KV (fail-closed) as a transition to a native Cloudflare rule |
| [0004](0004-zero-pii-honeypot.md) | Honeypot and analytics zero-PII by choice, not plan limitation (honeypot half superseded by 0020, then 0022) |
| [0005](0005-csp-report-manual.md) | CSP violation reporting: manual instead of automatic, to save the KV write budget (superseded: reporting removed 2026-08-06) |
| [0006](0006-daily-write-caps.md) | Worker write caps: daily, sized to the budget, not to abuse resistance |
| [0007](0007-honeypot-managed-challenge.md) | Honeypot decoy paths behind Managed Challenge: protection over full observability (superseded by ADR 0022) |
| [0020](0020-honeypot-public-ip.md) | Honeypot events record and publish the source IP, for cross-honeypot correlation (superseded by ADR 0022) |
| [0022](0022-retire-internal-honeypot.md) | Retire the site's internal honeypot (decoys, IP list, map, ticker); the external sensor is the honeypot (supersedes 0007 and 0020; ADR 0004's zero-IP firewall panel is unchanged) |
| [0023](0023-mirror-echoes-client-ip.md) | The Mirror tool shows visitors their own public IP (echoed, never stored, hidden until clicked) |
| [0025](0025-motion-without-widening-the-csp.md) | Motion without widening the CSP; GSAP core as the first third-party library served to visitors (since removed from the site; three.js followed) |
| [0026](0026-media-src-videos-offline.md) | Explainer videos rendered offline from `media-src/` (HyperFrames), served as static MP4 with PT/EN captions from `content/` |
| [0027](0027-live-webgl-bridge.md) | A section of the home is a live WebGL scene of Porto's Luís I bridge, over a poster that is its first frame |

## Repository & tooling

| ADR | Decision |
| --- | --- |
| [0002](0002-renovate-dependabot-split.md) | Renovate for version updates, Dependabot only for security updates |
| [0008](0008-mcp-cloudflare-read-only.md) | Cloudflare MCP servers in `.mcp.json`: read-only, no `cloudflare-bindings` (superseded: `.mcp.json` removed 2026-09-26) |
| [0009](0009-public-repository.md) | Public repository, not private |

## CI/CD & security pipeline

| ADR | Decision |
| --- | --- |
| [0010](0010-coderabbit-ai-review.md) | CodeRabbit for AI PR review, not Copilot Code Review or Strix in CI |
| [0011](0011-no-cloudflare-token-in-github-actions.md) | No Cloudflare deploy credential in GitHub Actions: Workers Builds over a CI-driven deploy |
| [0012](0012-github-actions-hardening-baseline.md) | GitHub Actions hardening baseline: SHA-pinned actions, `permissions: {}`, no `persist-credentials` |
| [0013](0013-osv-scanner-direct-action.md) | OSV-Scanner called directly, not via the official reusable workflow |
| [0014](0014-astro-check-node-test-required-in-ci.md) | `astro check` and `node --test` as required CI gates, not a human-confirmed checklist item |
| [0015](0015-semgrep-severity-and-unpinnable-rulesets.md) | Semgrep: gated at ERROR and WARNING, with retry logic that never masks a real finding |
| [0016](0016-check-npm-audit-wrapper.md) | A custom `check-npm-audit.mjs` wrapper instead of raw `npm audit` (superseded by 0024) |
| [0017](0017-gh-cli-instead-of-third-party-actions.md) | Prefer the `gh` CLI over third-party Actions for simple GitHub operations |
| [0018](0018-production-scan-tool-selection.md) | Production-scan tool selection: automate by elimination, don't collect scanners |
| [0021](0021-workflow-naming-convention.md) | Workflow naming: `<family>[-<object>].yml`, `name:` equal to the file name — same convention in every repo of the account |
| [0024](0024-osv-scanner-single-vulnerability-gate.md) | OSV-Scanner as the single full-lockfile vulnerability gate; `npm audit` retired from CI |

## External / research infrastructure

Assets outside this repository's deploy surface (not Cloudflare, not
`dynamic/worker/`) — recorded here because they're still architecture
decisions with real trade-offs, just on infrastructure this repo doesn't
own or provision.

| ADR | Decision |
| --- | --- |
| [0019](0019-external-cowrie-honeypot-vps.md) | External Cowrie honeypot + spider trap: separate machine, separate privacy boundary |
