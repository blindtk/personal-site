# Code review standards

What every pull request is checked against before it is merged, by the
maintainer and by the automated reviewers. Contributors can use it as a
checklist before asking for review; [`CONTRIBUTING.md`](../CONTRIBUTING.md)
explains how to propose a change, and [`GOVERNANCE.md`](../GOVERNANCE.md)
who reviews.

## Gates (must all pass; not negotiable in review)

- Every required check is green: build, type check (TypeScript strict),
  ESLint, tests with the coverage threshold, OSV-Scanner, gitleaks,
  Semgrep, CodeQL, zizmor/actionlint, DCO, the SPDX header check
  ([`ci-cd.md`](ci-cd.md)). A red check is fixed, never bypassed.
- Every commit is signed off (DCO).
- New source files carry the SPDX copyright and license header.

## What the reviewer checks

**Correctness**
- The change does what the PR description says, and nothing else.
- Behaviour changes come with tests that would fail without the change;
  bug fixes come with a regression test. Logic is tested with known
  vectors (RFCs, real addresses), not by restating the implementation
  (`CLAUDE.md`, "Writing tests").
- Edge cases and failure paths are handled: empty input, upstream errors,
  timeouts, the exact boundary of every limit.

**Security** (the bar is the [assurance case](assurance-case.md))
- Untrusted input — request data, headers, upstream API responses, URL
  parameters — is validated against an allowlist or sanitized before use.
- No new HTML sinks (`innerHTML`, `insertAdjacentHTML`, `document.write`),
  no inline `<script>`/`<style>`, no change that would loosen the CSP.
- No secret, token or personal data in code, logs, fixtures or commits;
  no new storage of visitor data (zero-PII, ADR 0004/0022).
- Workflows: least-privilege `permissions`, actions pinned by SHA, no
  untrusted value interpolated into `run:`.
- New dependencies are justified, actively maintained, OSI-licensed and
  pass the SCA policy ([`vulnerability-policy.md`](vulnerability-policy.md)).

**Project conventions** (`CLAUDE.md`)
- Code lives in the right area (`content/`, `static/`, `dynamic/`); pure
  logic stays DOM-free and testable in Node.
- Every page exists in PT and EN, with the route pair in `routes.ts` and
  all UI strings in `i18n/ui.ts`; European Portuguese in `content/`.
- CSS uses the custom properties, not literal colours.

**Maintainability**
- Names, comments and docs explain *why*; documentation that the change
  makes stale is updated in the same PR.
- The PR is small enough to review in one sitting; unrelated changes go
  in their own PR.

## Outcome

The reviewer either approves, or leaves comments that say what must
change and why. Automated review comments (CodeRabbit, Copilot) are
weighed like any other comment: acted on when right, answered with a
reason when not. Review threads must be resolved before merge (ruleset).
