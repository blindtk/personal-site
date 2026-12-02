# Contributing

This is a personal project with a single maintainer (Daniel Malaco), but
the repository is public and contributions are welcome — from a typo fix
to an architecture suggestion.

## Before touching code

Read [`CLAUDE.md`](CLAUDE.md): it defines the project's conventions (the
monorepo's three areas — `content/`, `static/`, `dynamic/` —, the PT/EN
bilingual rule, where UI strings live, etc.). A change that doesn't follow
those conventions won't be accepted as-is, even if the logic is correct.
Who maintains the project and how decisions are made:
[`GOVERNANCE.md`](GOVERNANCE.md).

## Running it locally

Requires [Node.js](https://nodejs.org) 22.12+ (CI uses Node 24).

```bash
cd static
npm install        # first time only
npm run dev        # http://localhost:4321, hot-reloads static/src/ and content/
npm run build      # → static/dist/
npm run preview    # serve dist/ locally
```

The Worker (`dynamic/worker/`) has its own instructions in
[`dynamic/worker/README.md`](dynamic/worker/README.md#development).
Content rules (PT/EN pairs with the same filename, personal data only in
`static/src/config.ts`) are in `CLAUDE.md`; a new blog post is just a new
file in `content/blog/pt/` and `content/blog/en/`, with `draft: true` until
it's ready.

## Good first issues

Small, self-contained tasks for new contributors are labelled
[`good first issue`](https://github.com/blindtk/personal-site/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).
Comment on the issue before starting so work isn't duplicated.

## Reporting a bug

Open an [Issue](https://github.com/blindtk/personal-site/issues) with:

- what you expected to happen vs. what happened;
- steps to reproduce;
- if it's visual, a screenshot helps more than a long description.

**Security vulnerabilities never go in a public Issue** — follow the
process in [`.github/SECURITY.md`](.github/SECURITY.md).

## Coding standards

- **JavaScript** (`static/src/scripts/`, `static/public/js/`,
  `dynamic/worker/`, tests): [ESLint's recommended rules](https://eslint.org/docs/latest/rules/)
  (`eslint.config.mjs` in `static/` and `dynamic/worker/`), run with
  `npm run lint`.
- **TypeScript and `.astro` components**: TypeScript **strict** mode
  (`static/tsconfig.json` extends `astro/tsconfigs/strict`), checked with
  `npm run check`.
- **Project conventions**: [`CLAUDE.md`](CLAUDE.md) — pure logic in
  DOM-free modules, thin PT/EN routes, all UI strings in `i18n/ui.ts`, CSS
  custom properties instead of literal colours.
- **Security rules**: Semgrep's JS/TS rules plus the custom DOM-XSS rules
  in `.semgrep/`; workflows must pass zizmor and actionlint.
- **License headers**: every source file starts with
  `SPDX-FileCopyrightText: Copyright the personal-site contributors` and
  `SPDX-License-Identifier: MIT` in a comment
  (`.github/scripts/check-spdx.mjs`).

All of these are enforced in CI as required checks (`lint` and `check` in
the `build`/`worker` jobs of `ci.yml`, Semgrep/zizmor in `security.yml`);
a pull request that breaks them cannot be merged.

## Tests are part of the change

Any change that adds or alters behaviour — a new tool, a new Worker
endpoint, a bug fix, a change to parsing, sanitizing, rate-limit or
aggregation logic — **must add or update tests** in the automated suites
(`node --test` in `static/` and `dynamic/worker/`), with known vectors as
the standard of proof (see `CLAUDE.md`, "Writing tests").
`npm test` also measures coverage and fails if the modules under test
drop below **90% of lines or 80% of branches**. A bug fix comes
with a test that fails without the fix. Pure content and copy changes need
no new tests. The suites run in CI on every pull request (`ci.yml`, see
[`docs/ci-cd.md`](docs/ci-cd.md)) and must pass before merge.

## Sign off every commit (DCO)

Every commit in a pull request must be signed off under the
[Developer Certificate of Origin 1.1](https://developercertificate.org):
by adding the line below, you certify that you wrote the change or
otherwise have the right to submit it under the project's license.

```
Signed-off-by: Your Name <your.email@example.com>
```

`git commit -s` adds it for you; the name and email must match the
commit's author. The `dco` check in `security.yml` verifies every commit
of the PR and blocks the merge if one is missing — fix it with
`git rebase --signoff origin/main` and force-push your branch. Commits
made in GitHub's web interface are signed off automatically. Commits from
GitHub Apps (Renovate, Dependabot, the catalog sync bot) are exempt: the
maintainer's review and merge stands in for them.

## Proposing a change

1. Fork the repository and create a branch from `main`.
2. Make the change following `CLAUDE.md`'s conventions, with tests (above)
   and signed-off commits (`git commit -s`).
3. Run `cd static && npm run build` — it has to pass with no errors or
   new warnings before you open the PR.
4. If you touched `dynamic/worker/` or the tools in `/ferramentas/`, also
   run `npm test` (in `static/` and/or `dynamic/worker/`) and validate the logic with known vectors. This works
   without a browser or the Cloudflare runtime because the rule is: DOM/network
   glue stays in `.astro` components and `src/index.js`, while anything with
   real logic (parsing, sanitizing, aggregating, rate-limit math) lives in a
   pure function in `src/scripts/` or `src/lib/` — testable in plain Node,
   with known vectors (RFC test vectors, real `/24`/`/31` networks, etc.) as
   the standard of proof. If the change was specifically in `dynamic/worker/`,
   also confirm it still packages with `cd dynamic/worker && npx wrangler
   deploy --dry-run` — production deploy itself is automatic (Cloudflare
   Workers Builds, on push to `main`), not something a PR triggers; see
   [`docs/cloudflare-deploy.md`](docs/cloudflare-deploy.md) §4.
5. If you touched `dynamic/worker/src/lib/sanitize.js`, also run the
   fuzzing harness locally (`.clusterfuzzlite/fuzz/`) for a few seconds,
   to confirm it still compiles and its contract checks still hold (same
   Jazzer.js version and dictionary as CI):
   ```bash
   npx --yes -p @jazzer.js/core@4.0.0 jazzer .clusterfuzzlite/fuzz/sanitize_fuzz.js --sync -- -max_total_time=30 -dict=.clusterfuzzlite/fuzz/sanitize_fuzz.dict
   ```
6. Check your change against the [code review standards](docs/code-review.md)
   — the same list the reviewer uses.
7. Open the Pull Request — the template
   (`.github/pull_request_template.md`) guides what to include. CI
   (build, tests, static analysis) runs automatically; it has to pass
   before any merge.

There's no CLA process or prior approval required to start working — but
for large changes or ones that shift architecture, open an Issue first to
propose the idea, so no work is wasted if the direction isn't the intended
one.

## License

By contributing, you agree that your contribution is distributed under
the project's own license ([MIT](LICENSE)).
