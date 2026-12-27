# personal-site

<!-- OpenSSF: best practices, baseline, scorecard -->
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17394/badge)](https://www.bestpractices.dev/projects/17394)
[![OpenSSF Baseline](https://www.bestpractices.dev/projects/17394/baseline)](https://www.bestpractices.dev/projects/17394)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/blindtk/personal-site/badge)](https://securityscorecards.dev/viewer/?uri=github.com/blindtk/personal-site)

<!-- Project health: CI and security checks -->
[![ci](https://github.com/blindtk/personal-site/actions/workflows/ci.yml/badge.svg)](https://github.com/blindtk/personal-site/actions/workflows/ci.yml)
[![security](https://github.com/blindtk/personal-site/actions/workflows/security.yml/badge.svg)](https://github.com/blindtk/personal-site/actions/workflows/security.yml)

<!-- Coverage -->
[![codecov](https://codecov.io/gh/blindtk/personal-site/graph/badge.svg)](https://codecov.io/gh/blindtk/personal-site)

<!-- License -->
[![License: MIT](https://img.shields.io/github/license/blindtk/personal-site)](LICENSE)

Daniel Malaco's personal site ([danielmala.co](https://danielmala.co)):
interactive security tools and live, production-backed demonstrations of
defensive engineering — and a working demonstration of security
engineering practice at a scale most personal sites don't bother with.
That scale is deliberate; see
["Why so much for a personal site?"](#why-so-much-for-a-personal-site).

## Repository layout

| Path | What it is |
| --- | --- |
| `content/` | All editorial content in markdown/JSON (about, projects, blog, links, ATT&CK data) — **the single source of truth**, no code |
| `static/` | The static site (Astro): every page, the 10 tools, the Lab; security headers in `static/public/_headers` |
| `dynamic/` | The Cloudflare Worker backend (`dynamic/worker/`) and its decision log (`dynamic/PLAN.md`) |
| `docs/` | Architecture, threat model, CI/CD, deploy, headers, DNS/TLS, and the ADRs (`docs/adr/`) |
| `.github/` | Workflows, the scripts behind the production checks (`scripts/`), their expected values (`expected-headers.json`, `expected-dns.json`), `CODEOWNERS`, `SECURITY.md`, the VEX document (`vex.openvex.json`) and the PR template |
| `.semgrep/` | Custom Semgrep rules for DOM-XSS sinks in `.astro` components |
| `media-src/` | Source of the rendered explainer videos (HyperFrames); offline only, never in CI — output goes to `static/public/video/` (ADR 0026) |
| `.clusterfuzzlite/` | Fuzzing harness for the Worker's output sanitizers (Jazzer.js) |
| `renovate.json5` | Dependency and action-digest updates |
| `.coderabbit.yaml` | AI review instructions, per folder |
| `osv-scanner.toml`, `.gitleaksignore`, `.pre-commit-config.yaml` | Scanner configuration and the local gitleaks hook |
| `CLAUDE.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `GOVERNANCE.md`, `LICENSE` | Repository conventions, how to contribute, the code of conduct, who maintains it and holds access, the code's license |

## Features

| Feature | Page | Uses the Worker |
| --- | --- | --- |
| **Browser-only tools** — subnet calculator, hashes, password generator, email-header analyser, EXIF viewer, CSP analyser, phishing quiz, fake-links game | `/ferramentas/` | No — no network calls |
| **Password breach check** — k-anonymity: only 5 characters of the hash leave the browser | `/ferramentas/pwned/` | `/api/pwned-range` |
| **Mirror** — what any server learns about you from a request | `/ferramentas/mirror/` | `/api/mirror` |
| **Cloudflare panels** — zone threats, firewall by action/source/country/network, mitigation per day | `/este-site/cloudflare/` | `/api/cf-stats`, `/api/threat-intel` |
| **Performance** — first-party Core Web Vitals, no third-party script | `/este-site/` (overview) | `/api/vitals` |
| **Your request, step by step** — the path of the request that loaded the page (DNS, edge, firewall, Pages, headers, Worker), each step with a value measured on it | `/este-site/` (overview) | `/api/mirror` |
| **Try the rule** — pick two homelab segments and see what the default-deny firewall does; 3D view (three.js, loaded near the section on wide screens, on click on small ones) | `/projetos/homelab/` | No |
| **Live `curl -sI`** — the page's own headers, fetched from your browser and checked against the header contract | `/este-site/provas/` | No |
| **Explainer videos** — the honeypot pipeline, and a looping commit-to-production clip; pre-rendered MP4, no sound, PT/EN captions and a transcript | `/projetos/threat-intel/`, `/este-site/provas/` | No |
| **Verified boot** — on the first visit of a session, the home checks the site live in your browser (DNS, TLS, headers, firewall rate, last deploy) and carries each value into place; skippable, never with reduced motion | `/` | `/api/mirror`, `/api/threat-intel` |
| **Live map** — the real infrastructure in 3D (three.js, loaded near the section), each object linking to its page, with live Worker state and the real firewall rate | `/este-site/` | `/api/health`, `/api/threat-intel` |
| **X-ray mode** — any page annotates itself: requests and bytes by type, third parties (none), headers against the contract, CSP violations, storage, and what each component loaded | footer, every page | No |
| **Try to break this** — nine classic attacks run against the page in your browser (inline script, innerHTML, eval, external script, iframe, fetch out, inline style, Worker, `<base>`) and the browser blocks each live, naming the CSP directive or Trusted Types sink; only runs when the CSP is in force | `/este-site/provas/` | No |
| **Tool micro-demos and request counter** — tools grouped by where they run (browser only, with the server, games); each tile runs its real logic on a known vector (RFC 1321, HIBP prefix, this site's CSP…); each tool page counts the requests that could carry your data, live | `/ferramentas/` | No |
| **Sweeping radar** — the Radar feed on a radar: a sector per source, distance = age, hover to read, click to open | `/radar/` | `/api/radar` |
| **Project constellation** — how the projects really connect (documented flows only), drawn on scroll | `/projetos/` | No |
| **Star galaxy** — the GitHub-stars catalog as clusters, each star sized by its GitHub stars (log scale, with a legend); zoom into one to filter the list | `/links/` | No |
| **Live category scorer** — three real stars scored by star-organizer's real rules (topic 3, keyword 2, language 1, threshold 2), point by point | `/projetos/star-organizer/` | No |
| **Shell session → ATT&CK** — an example honeypot session typed out, each command tagged with its technique and lighting its tactic | `/projetos/threat-intel/` | No |
| **CSP budget** — the real CSP growing one SHA-256 hash per inline block until it passes Cloudflare Pages' 2000-character line limit | `/este-site/` | No |
| **Honeypot summary** — aggregates from the external sensor's daily archive (published addresses, sessions, ATT&CK techniques, recognised tooling), collected by the Worker every 6 h; no IP address passes through this site | `/projetos/threat-intel/` | `/api/intel` |
| **Certificate Transparency watch** — certificates issued for the domain, checked against the expected CAs | `/este-site/provas/` | `/api/ct` |
| **Radar** — cybersecurity alerts (CNCS, CERT-EU, NCSC UK, CISA KEV) and news, aggregated from RSS by the Worker every 6 h | `/radar/` | `/api/radar` |
| **Cyberattacks in Portugal** — the confirmed 2026 cases, each with its status and sources; filters by month, type, sector and status, and a JSON download ([rules](docs/incidents.md)) | `/ciberataques-portugal/` | No |
| **Protection guide** — what to do on the phone, at the bank and at home for people living in Portugal, with a test for each measure, and steps for when it has already happened; progress stays in the browser | `/guia/` | No |
| **CV** — one A4 page, on the site and as a PDF (dark or light) rendered from that same page; the page stops offering a PDF that no longer matches its content (`static/scripts/gen-cv-pdf.mjs`) | `/cv/` | No |
| **MITRE ATT&CK heatmap** | `/attack/` | No |
| **Lab** — a terminal and four of the site's tools in windows | `/lab/` | No |

Every page also exists in English under `/en/`. The tools that use the
Worker carry a "requires server" badge, and Worker-backed panels show a
fallback note instead of breaking when it's unreachable. The Worker stores
no IP address anywhere — see its
[privacy section](dynamic/worker/README.md#privacy).

## Why so much for a personal site?

More than six hundred automated tests, more than a dozen CI workflows, and a
growing set of ADRs are disproportionate for what a personal site does —
unless the disproportion *is* the point. This repository exists to
demonstrate security-engineering practice at a scale where the controls
become meaningful, not to serve a blog efficiently. Every decision here is
meant to survive being asked about.

## Build pipeline and review

The build chain is treated as attack surface. Every PR goes through the
production build, type checking, tests in `static/` and `dynamic/worker/`,
Dependency Review, OSV-Scanner, gitleaks, CodeQL, Semgrep
(with custom `.astro` DOM-XSS rules), and zizmor + actionlint on the
workflows themselves. Every action is pinned to a commit SHA,
`permissions: {}` is the default, and CI installs with
`npm ci --ignore-scripts`. Production gets its headers and the Worker's
read routes checked after every deploy, plus scheduled checks of headers,
TLS, DNS and Mozilla Observatory grade. Stage-by-stage detail and
the external scanner reports are in [`docs/ci-cd.md`](docs/ci-cd.md).

Implementation is AI-assisted: Claude Code writes most changes, CodeRabbit
reviews them with per-folder instructions (`.coderabbit.yaml`), and every
PR is approved by hand before merge. Architecture, threat model and
security trade-offs are mine — the ADRs record what was rejected and why —
and the repository's conventions live in [`CLAUDE.md`](CLAUDE.md).

## Documentation

- [`docs/architecture.md`](docs/architecture.md) — how the site, the Worker, KV and the external APIs connect, and where the trust boundaries sit
- [`docs/incidents.md`](docs/incidents.md) — what gets into the register of cyberattacks in Portugal, and how to update it
- [`docs/threat-model.md`](docs/threat-model.md) — the living threat model, including "the site's own security claims" as a breakable asset (why every claim here is checked against the code)
- [`docs/adr/`](docs/adr/) — every architecture decision, with what was rejected and why
- [`docs/ci-cd.md`](docs/ci-cd.md) — CI/CD pipeline, stage by stage
- [`docs/assurance-case.md`](docs/assurance-case.md) — why the security requirements are met: threat model, trust boundaries, design principles, weaknesses countered
- [`docs/code-review.md`](docs/code-review.md) — what every pull request is reviewed against
- [`docs/roadmap.md`](docs/roadmap.md) — what the project intends (and does not intend) to do next
- [`docs/vulnerability-policy.md`](docs/vulnerability-policy.md) — what blocks a change or a release (SCA, SAST thresholds), exceptions and VEX
- [`docs/secrets.md`](docs/secrets.md) — secrets inventory, storage, access and rotation
- [`docs/releases.md`](docs/releases.md) — versioning, support window, and how to verify a release's signature
- [`docs/cloudflare-deploy.md`](docs/cloudflare-deploy.md) — how deploy works (Pages + Workers Builds on push to `main`), incidents included
- [`docs/security-headers.md`](docs/security-headers.md) — current header values, portable to nginx/Caddy
- [`docs/dns-tls.md`](docs/dns-tls.md) — CAA, HTTPS redirect, HSTS (preload deferred), DNSSEC
- [`docs/catalog-sync.md`](docs/catalog-sync.md) — how the links catalog arrives (bot PR)
- [`docs/intel-sync.md`](docs/intel-sync.md) — how the honeypot summary reaches the site (the Worker reads the sensor's `history.json`)
- [`dynamic/worker/README.md`](dynamic/worker/README.md) — Worker endpoints, privacy, KV budget, local development
- [`dynamic/PLAN.md`](dynamic/PLAN.md) — backend decision log and next tools

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for
running the site locally, the checks to run, and the conventions. The
repository is public, so its documentation (`docs/`, `dynamic/`, this
README, `CLAUDE.md`) is in English for anyone who reads it; the site itself
is bilingual PT/EN by construction, so `content/` stays in both languages.

## Security

To report a vulnerability, see [SECURITY.md](.github/SECURITY.md) or the
site's [`security.txt`](static/public/.well-known/security.txt)
([RFC 9116](https://www.rfc-editor.org/rfc/rfc9116)). Always report
privately, never in a public Issue.

## License

The **code** in this repository is [MIT](LICENSE) — reuse freely, keep the
copyright notice. **Editorial content** (blog posts and page copy in
`content/`, bio, and personal material) and brand elements are not covered
by the MIT license: all rights reserved.
