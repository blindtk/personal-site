# Governance

This is a personal project with a single maintainer. This file states who
can do what, who holds access to the project's sensitive resources, and
how that access could ever be extended to someone else.

## Members and roles

| Role | Who | Responsibilities |
| --- | --- | --- |
| **Maintainer** (owner) | Daniel Malaco ([@blindtk](https://github.com/blindtk)) | Sets direction and conventions (`CLAUDE.md`, ADRs in `docs/adr/`); reviews and merges every pull request (sole entry in `.github/CODEOWNERS`); cuts releases (`release.yml`); triages and fixes vulnerability reports ([`SECURITY.md`](.github/SECURITY.md)); manages every secret and every account listed below. |
| **Contributor** | Anyone, through a pull request from a fork | Proposes changes following [`CONTRIBUTING.md`](CONTRIBUTING.md), signs off every commit (DCO). No write access to the repository and no access to any secret. |
| **Automation** (GitHub Apps) | Renovate, Dependabot (security updates only), `stars-catalog-sync[bot]`, CodeRabbit, Copilot code review | Open pull requests or post review comments. None can merge, push to `main`, read repository secrets, or approve a pull request in a way the ruleset counts. Each is installed by the maintainer, scoped to this repository only. |

There are no other members, and no outside collaborators with write
access.

## Access to sensitive resources

Every sensitive resource is held by the maintainer alone, behind
multi-factor authentication:

| Resource | What it controls | Who has access |
| --- | --- | --- |
| GitHub repository (`blindtk/personal-site`) — admin | Rulesets, Actions settings, secrets, releases, security advisories | Maintainer only |
| GitHub Actions secrets (`ACCESS_CLIENT_ID`, `ACCESS_CLIENT_SECRET`, `CI_WAF_TOKEN`) | Production checks past Cloudflare Access and the WAF | Maintainer only (write); read only by the `verify-*` workflows on the default branch |
| Cloudflare account (`danielmala.co` zone, Pages, Workers, Access, WAF) | DNS, TLS, deploys, Worker secrets | Maintainer only |
| Worker secrets (`RATE_SALT`, `CF_API_TOKEN`) | Rate limiting, the Cloudflare panels | Maintainer only, via `wrangler secret put` |
| Domain registrar | The domain itself | Maintainer only |

How each secret is stored, accessed and rotated: [`docs/secrets.md`](docs/secrets.md).

## Granting elevated access

Nobody else holds elevated permissions today. If that ever changes, the
policy is:

1. **Track record first.** Write access (or any role above *read*) is only
   offered to someone with a history of reviewed, merged contributions to
   this repository, and an identity the maintainer can verify outside
   GitHub.
2. **Review before granting.** The maintainer reviews the person's
   contribution history and their GitHub account's security (2FA enforced,
   signed commits preferred) before sending the invitation. GitHub
   invitations are manual and never automatic.
3. **Least privilege.** Grant the lowest role that does the job
   (*triage* before *write*; *admin* is never delegated), and never share
   Cloudflare or registrar credentials — scoped, separate tokens only.
4. **Recorded.** Every grant, change and removal is recorded in this file
   (table above) in the same pull request, so the history of who had
   access when is in git.
5. **Revoked when unused.** Access is removed when it is no longer needed,
   and any secret the person could read is rotated (`docs/secrets.md`).

The same review applies to installing a new GitHub App or third-party
integration with write access to the repository.

## Continuity

If the maintainer is unavailable for an extended period or permanently,
the project should be able to continue — or, at minimum, be archived or
handed over cleanly — without anyone having to break into accounts.

In place today:

- **Code and history** are public and mirrored by every clone; anyone can
  fork and continue the MIT-licensed code.
- **Credential escrow.** The credentials for every account the project
  depends on — GitHub (including its 2FA recovery codes), the Cloudflare
  account and the domain — are kept in a secured password vault to which
  a trusted family member has access. With them, that person can keep the site
  and repository running, hand them to a successor, or archive the
  project — closing issues, accepting changes and cutting a release
  within a week does not require anyone to break into an account.
- **How everything is wired** is documented here and in `docs/`
  (`cloudflare-deploy.md`, `secrets.md`, `releases.md`), so a successor
  does not depend on unwritten knowledge.

Optional next step: designating a GitHub **account successor**
(Settings → Account → Successor) as a second, GitHub-native path.

The project's bus factor is **1**: there is one person who can review
and merge.

## Review of changes

Every change reaches `main` through a pull request that passes the
required checks (`docs/ci-cd.md`) and is reviewed against the
[code review standards](docs/code-review.md). As a single-maintainer project, the
maintainer's own pull requests have no second human reviewer: the
ruleset lets the admin role bypass the approval for pull requests only
(never a direct push). The automated reviewers (CodeRabbit, Copilot)
and the blocking checks are the compensating controls, not a substitute
for independent human review.

## Decisions

Architecture and process decisions are recorded as ADRs in `docs/adr/`;
the Worker's tool decisions in `dynamic/PLAN.md`.
