# CI/CD — build and security pipeline

The single source for the detail behind every check that runs on push/PR
or against production. `README.md` keeps only a summary with a link here —
this table is the full version.

## Checks on every push/PR

| Check | Where | What it guarantees |
| --- | --- | --- |
| **Build + type check + tests** | `ci.yml` | ESLint passes (`npm run lint`, recommended rules) in `static/` and `dynamic/worker/`, the site builds with no errors, `astro check` passes with TypeScript in strict mode, the `node --test` suites keep at least 90% line and 80% branch coverage of the modules they test, the `node --test` suites in `static/` and `dynamic/worker/` pass, and the Worker bundles (`wrangler deploy --dry-run`). Dependency advisories are OSV-Scanner's job below (`npm audit` was retired, [ADR 0024](adr/0024-osv-scanner-single-vulnerability-gate.md)). |
| **Coverage report (Codecov)** | `ci.yml` (`coverage` job) | Uploads the lcov reports of both test suites to [Codecov](https://codecov.io/gh/blindtk/personal-site) for the README badge and a coverage comment on PRs. A report, not a gate (`codecov.yml`: informational) — the gate is `npm test`'s threshold. Isolated on purpose: its own job, no secrets, OIDC instead of a stored token, only the two lcov files as input. |
| **CodeRabbit** | GitHub App (`.coderabbit.yaml`), not a workflow | AI-assisted PR review, free on a public repo. Not a blocking gate — a comment, not pass/fail. Calibrated with per-folder `path_instructions` (e.g. reminds it of the KV write budget in `dynamic/worker/`, PT/EN parity in `i18n/`, thin routes in `pages/`) instead of generic. |
| **Dependency Review** | `security-dependency-review.yml` | Blocks PRs that introduce a new dependency with a known vulnerability, or one whose license is not on the allowlist ([`vulnerability-policy.md`](vulnerability-policy.md), "Licenses"), scoped to the PR's diff (GitHub Dependency Graph) — the fast gate, complementary to the full-lockfile OSV-Scanner sweep below. |
| **OSV-Scanner** | `security.yml` | The three lockfiles (`static/`, `dynamic/worker/`, `.clusterfuzzlite/`) have no known vulnerabilities ([OSV.dev](https://osv.dev), includes GHSA and the OpenSSF malicious-packages feed); fails CI on any known advisory. The single full-lockfile vulnerability gate, with its exceptions in `osv-scanner.toml` ([ADR 0024](adr/0024-osv-scanner-single-vulnerability-gate.md)); `check-vex.mjs` fails the job if an exception has no `not_affected` statement in `.github/vex.openvex.json`. Thresholds and exception rules: [`vulnerability-policy.md`](vulnerability-policy.md). |
| **SPDX headers** | `ci.yml` (`build` job) | Every tracked source file starts with the project's copyright and MIT license statement as SPDX tags (`.github/scripts/check-spdx.mjs`); fails closed. |
| **DCO sign-off** | `security.yml` (`dco` job, PRs only) | Every commit the PR adds carries a `Signed-off-by:` trailer for its own author (`git commit -s`), the contributor's per-commit assertion of the right to submit it; GitHub App commits are exempt ([`CONTRIBUTING.md`](../CONTRIBUTING.md)). |
| **gitleaks** | `security.yml` + local hook | Scans for secrets (Cloudflare tokens, keys) matching its configured rules — detection, not a guarantee against every possible secret. Locally: `pipx install pre-commit && pre-commit install`. |
| **CodeQL** | `security-codeql.yml` | Semantic SAST for JavaScript/TypeScript — a different analysis class from Semgrep's pattern-matching, run separately. |
| **Semgrep** | `security.yml` | SAST via `p/typescript`/`p/javascript` plus custom rules for DOM-XSS sinks in `.astro` components (`.semgrep/`) — public rulesets don't parse that file type. |
| **zizmor** | `security.yml` | Audits the workflows themselves: missing pins, excessive permissions, template injection, persisted credentials. |
| **actionlint** | `security.yml` (step of the `zizmor` job) | Different failure class than zizmor: the workflow YAML against GitHub's schema (bad `if:` expressions, typo'd contexts) and shellcheck on every embedded `run:` block. Pinned release + sha256; fails if shellcheck is missing instead of silently skipping. Found SC2046 in `update-pr-labels.yml` on its first run (2026-09-25), fixed with it. |
| **Headers in production** | `verify-headers.yml` | After every production deploy (the "Cloudflare Pages" check run on `main` completing, via `check_run`) and on a daily cron, production is checked against `.github/expected-headers.json` — a missing or regressed security header fails the workflow. Until 2026-10-07 the post-deploy trigger was `deployment_status`, which never fired: Cloudflare posts a check run per deploy, not a GitHub Deployment. |
| **`npm audit signatures` + SBOM** | `security-supply-chain.yml` (PRs that change a lockfile + weekly + manual) | Verifies npm registry signatures (catches a package served without its expected signature) on the PR that changes the lockfile, before it reaches `main`; the weekly run also generates a CycloneDX SBOM for both lockfiles, as an artifact. |
| **Production invariants** | `verify-worker.yml` (after every Worker deploy + daily + manual) | Checks `/api/health` and the Worker's read routes right after a deploy (the "Workers Builds" check run on `main` completing, via `check_run`) and once a day; opens an Issue if something is genuinely broken (self-closes when it recovers). Closes the loop the Worker-backed panels otherwise leave open — they're pull-only, so nothing would alert anyone without someone looking. |
| **Radar feed relay** | `ops-radar-relay.yml` (every 6 h + manual, `main` only) | Not a check: fetches the Radar feeds that block Cloudflare's network (today CNCS, which answers Workers with a 513), keeps the newest items (`trimFeed`) and force-pushes them as a single commit to the `radar-relay` branch, which the Worker reads from `raw.githubusercontent.com`. Publishes nothing when the fetch fails or the feed is unchanged; `contents: write` is its only permission. See `dynamic/PLAN.md` (2026-12-04). |
| **TLS/cipher/vuln scan in production** | `verify-tls.yml` (monthly + manual) | Runs [testssl.sh](https://testssl.sh) against production; findings are classified by testssl.sh's own severity — CRITICAL/HIGH (weak protocols, known vulnerabilities like Heartbleed/POODLE, an invalid/expired cert) fail the workflow, MEDIUM/LOW only warn. |
| **DNS hygiene in production** | `verify-dns.yml` (weekly + manual) | Checks SPF, DMARC, CAA, and the DNSSEC trust chain (`AD` flag from two independent resolvers) against `.github/expected-dns.json` — any regression fails the workflow, including a missing CAA record or a CA outside the list; only the extra CAs Cloudflare is known to inject (Universal SSL) warn. |
| **Mozilla Observatory grade in production** | `verify-observatory.yml` (weekly + manual) | Calls the free [Mozilla HTTP Observatory](https://github.com/mdn/mdn-http-observatory) API — a second, independent grading rubric (cookies, redirect chain, cross-origin isolation) on top of the exact-header checks in `verify-headers.yml`. Grade D/F fails the workflow, B/C only warns. |
| **Fuzzing** ([ClusterFuzzLite](https://google.github.io/clusterfuzzlite/) + Jazzer.js) | `ci-fuzzing.yml` (weekly + manual — see note below) | One harness (`sanitize_fuzz.js`) fuzzes the Worker's output sanitizers `sanitizeText()`/`escapeHtml()`, which handle untrusted upstream data — unlike the client-side tools, a real trust boundary. |
| **OpenSSF Scorecard** | `security-scorecard.yml` (weekly + manual) | Scores supply-chain practices (pins, permissions, branch protection, dangerous triggers) and publishes the result as SARIF and on the public [Scorecard dashboard](https://securityscorecards.dev/viewer/?uri=github.com/blindtk/personal-site) — guards against regressing work already done by hand, not a bug finder. |
| **PR labels** | `update-pr-labels.yml` (on PR) | Not a security check: labels each PR by area (`content`, `static`, `dynamic`, `documentation`, `ci`, `claude`) with the runner's `gh`, no third-party action ([ADR 0017](adr/0017-gh-cli-instead-of-third-party-actions.md)). |
| **Signed releases** | `release.yml` (on `v*` tag + manual) | Builds `static/dist` and a dry-run Worker bundle, generates a CycloneDX SBOM for both, and signs their provenance with Sigstore ([`actions/attest-build-provenance`](https://github.com/actions/attest-build-provenance)) before attaching everything to a GitHub Release. Doesn't touch the real deploy — that's automatic via Cloudflare (Pages + Workers Builds on push to `main`), outside this workflow. |

## Cross-cutting practices

Every action **pinned to a commit SHA** ([Renovate](../renovate.json5)
keeps the digests current and batches updates into a weekly PR),
`permissions: {}` by default with least-privilege per job,
`persist-credentials: false` on every checkout, and
`npm ci --ignore-scripts` in `ci.yml` (no dependency runs an arbitrary
postinstall in CI). The CSP is one static line in
`static/public/_headers` — no hashes, because there's no inline
`<script>`/`<style>` on the site.

The checks that hit production (`check-headers.mjs`,
`check-invariants.mjs`, `check-observatory.mjs`) take their target from a
constant in code — `.github/scripts/lib/target.mjs` — not from the `url`
field of `.github/expected-headers.json`. Those scripts attach secrets to
that target (Cloudflare Access service token, WAF bypass header), so the
allowlist deciding where secrets may go must not come from the same data
file that picks the destination; the JSON's `url` is now only the "is
production checkable yet" switch (`SET-ME` = skip) and is cross-checked
against the constant, failing the job if the two disagree. This is also
what CodeQL's `js/file-access-to-http` flagged: the fetch URL derived from
a `readFileSync`.

## Cadence

**SBOM/signature verification — weekly, plus PRs that change a
lockfile.** The weekly-only cadence predates the repository going public,
when Actions minutes were metered against the private-repo free tier
(2,000 min/month). Since 2026-10-07 the signature check also runs on PRs
that touch `static/package-lock.json` or `dynamic/worker/package-lock.json`
(almost always Renovate's): weekly alone let a package served without a
valid signature reach `main` and sit there for up to a week. The SBOM is
still only kept from the weekly/manual runs. The workflow must not become
a required check: with a `paths` filter, a PR that doesn't touch a
lockfile would wait forever for it.

**Scheduled runs start hours late.** Measured over September–October
2026, every cron in this repo started 5–8 hours after its scheduled time
(e.g. `verify-headers` at `17 6 * * *` ran between 10:38 and 14:47 UTC).
GitHub queues scheduled runs behind other load; nothing here depends on
the exact time, so don't add ordering assumptions between crons (e.g.
"runs before Renovate's window") — they won't hold.

**Fuzzing — weekly, back from manual-only.** `ci-fuzzing.yml` ran only on
manual dispatch while it failed on every run, for two reasons fixed in
`.clusterfuzzlite/` on 2026-10-01: the OSS-Fuzz compile step copied the
base image's honggfuzz compiler wrappers into `$OUT`, where `run_fuzzers`
took them for fuzz targets (the Dockerfile now deletes them), and
Jazzer.js 4.x needs glibc 2.38 while the `run_fuzzers` image had 2.31
(pinned to Jazzer.js 2.1.0 until the OSS-Fuzz images moved to Ubuntu 24.04
in December 2026; now on 4.0.0, whose prebuilds ship inside the npm
package, see #211). After four green manual runs in a row the weekly cron
came back. The ClusterFuzzLite images are still floating tags resolved
inside Google's action, which this repo can't pin without forking it — an
accepted residual risk, limited by the workflow having only
`contents: read` and running on this repository's own code.

## External scans (manual)

Beyond the automated checks above, these third-party scanners run
manually against production, not wired into CI — either because they have
no API, the API is redundant with a check this repo already runs, or the
free tier doesn't fit a recurring cron. Each link below is a live report
for `danielmala.co`, not a static snapshot:

| Scanner | What it checks | Report |
| --- | --- | --- |
| ImmuniWeb | Full website security test — headers, CSP, cookies, GDPR/PCI DSS signals, CMS fingerprinting, AI-crawler blocking, DNSSEC | [immuniweb.com](https://www.immuniweb.com/websec/danielmala.co/) |
| Qualys SSL Labs | TLS/cipher/certificate grade | [ssllabs.com/ssltest](https://www.ssllabs.com/ssltest/analyze.html?d=danielmala.co) |
| Security Headers | HTTP security header grade (A+–F) | [securityheaders.com](https://securityheaders.com/?q=danielmala.co&followRedirects=on) |
| Mozilla HTTP Observatory | Headers, cookies, redirects, cross-origin isolation | [developer.mozilla.org/observatory](https://developer.mozilla.org/en-US/observatory/analyze?host=danielmala.co) |
| Hardenize | DNS/TLS/email configuration monitoring | [hardenize.com](https://www.hardenize.com/report/danielmala.co/1785606965) |
| DNSViz | DNSSEC chain validation and visualization | [dnsviz.net](https://dnsviz.net/d/danielmala.co/dnssec/) |
| Cloudflare Agent Readiness | AI-agent/LLM discoverability — canonical/hreflang signals via HTTP `Link` headers | [isitagentready.com](https://isitagentready.com/danielmala.co) |
| MXToolbox | Ad-hoc DNS/email lookups (blacklists, SPF/DMARC syntax) | [mxtoolbox.com](https://mxtoolbox.com/) |
