# ADR 0014 — `astro check` and `node --test` as required CI gates, not a human-confirmed checklist item

**Status:** accepted and in production (`.github/workflows/ci.yml`).

## Context

Two checks existed for a long time without ever running in CI:

- `astro check` — Astro's type checker. `npm run build` transpiles but
  deliberately doesn't fail on type errors (a fast-build/type-check split
  that's opt-in by design in Astro, the same distinction as `tsc build`
  vs. `tsc --noEmit`).
- `node --test` — the pure-logic test suite for the Worker and the tools
  in `static/src/scripts/`/`src/lib/`.

Both had test/check content written and available. Neither ran
automatically. The only thing asking anyone to run them was a line in
`.github/pull_request_template.md`, asking the human opening the PR to
tick a box confirming they'd run it by hand.

## Decision

Add both as required steps in `ci.yml`, gating every PR and every push to
`main`, instead of continuing to rely on the PR template's checklist.

## Consequences

- The first time `astro check` actually ran, it caught **37 real type
  errors** — including missing i18n strings that silently rendered as
  the literal text `"undefined"` in production HTML (`ToolPage.astro`,
  self-scan) and correct i18n keys read from the wrong dictionary object
  (`dict.security` instead of `dict.evidence`). None of these were
  hypothetical; they were live in production, invisible to a build that
  succeeds without type-checking.
- Discovered during a security review (2026-07): **a control that
  depends on discipline is not a control.** A human-checked box in a PR
  template is not a gate — it's a suggestion, and this repository had
  been running on that suggestion for its entire history up to that
  point.
- Both are now unconditional steps in `ci.yml` — a PR cannot merge with a
  type error or a failing pure-logic test, regardless of what the author
  remembered to run locally.

## Update (2026-12-23): `astro check` replaced by `tsc`

The gate stays; the command behind `npm run check` changed. `astro check`
does not support TypeScript 7 and upstream plans to deprecate it, so the
script is now `astro sync && tsc --noEmit --runExternalCode`, with
`@astrojs/ts-content-mapper` registered in `static/tsconfig.json`
([issue #211](https://github.com/blindtk/personal-site/issues/211)).

- `--runExternalCode` lets `tsc` run the mapper from `node_modules`. It is
  TypeScript's opt-in for that, not a new exposure: `astro build` already
  runs code from the same lockfile.
- The mapper is still 0.x. A broken release fails the check on every
  `.astro` file instead of passing silently.
- `package.json` overrides `@emnapi/runtime` to `2.0.0-beta.3` under
  `@astrojs/astro2tsx`. Without it npm pairs that package with the 1.x
  runtime hoisted for `sharp`, and every `.astro` file fails with
  "convertToTsx is not a function". Drop the override when a plain
  `npm install` passes the check without it.
- Unused imports and variables, which `astro check` printed as hints and
  never failed on, are no longer reported.
