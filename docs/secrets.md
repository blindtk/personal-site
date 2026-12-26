# Secrets and credentials policy

What secrets this project has, where they live, who can read them, and
when they are rotated. Who holds which account is in
[`GOVERNANCE.md`](../GOVERNANCE.md).

## Rules

1. **Never in git.** No secret, token or private key is ever committed —
   not even temporarily, not in a branch. This is enforced, not just
   asked: GitHub secret scanning with **push protection** rejects the push,
   the `gitleaks` pre-commit hook (`.pre-commit-config.yaml`) stops it
   locally, and the `gitleaks` job in `security.yml` (a required check)
   scans every PR's full history.
2. **Stored only in the platform's secret store.** GitHub Actions
   secrets for CI, Cloudflare Worker secrets (`wrangler secret put`) for
   the Worker. Non-secret configuration (account/zone IDs, origins) goes in
   `wrangler.toml` `[vars]`, which is public on purpose.
3. **Least privilege.** Every token has the narrowest scope that works
   (the Cloudflare API token is read-only). No deploy credential exists on
   the GitHub side at all — deploys are Cloudflare-native
   ([ADR 0011](adr/0011-no-cloudflare-token-in-github-actions.md)).
4. **Only trusted code can read them.** Workflows that use secrets run
   only on `schedule`, `workflow_dispatch`, `check_run` or `push` to
   `main` — never on `pull_request` code from a fork. Every workflow starts
   from `permissions: {}`.
5. **Access is the maintainer's alone** (see `GOVERNANCE.md`), behind MFA
   on both GitHub and Cloudflare.

## Inventory and rotation

| Secret | Where it is stored | Who/what reads it | Rotation |
| --- | --- | --- | --- |
| `RATE_SALT` | Worker secret | The Worker (rate-limit hash) | Weekly, manually; the derived key also changes daily |
| `CF_API_TOKEN` (Analytics, Firewall and Account → Radar, all **read**) | Worker secret | The Worker (`/api/cf-stats` and the attack-map cron) | At least every 12 months |
| `ACCESS_CLIENT_ID` / `ACCESS_CLIENT_SECRET` (Cloudflare Access service token) | GitHub Actions secret | `verify-headers.yml`, `verify-worker.yml` | Before the service token's expiry, and at least every 12 months |
| `CI_WAF_TOKEN` | GitHub Actions secret + the WAF rule | `verify-headers.yml`, `verify-tls.yml`, `verify-worker.yml` | At least every 12 months — in GitHub and the WAF rule at the same time |
| Deploy key `radar-relay` (SSH, **write**, this repo only) | Public half: this repo's deploy keys. Private half: an Actions secret (`RADAR_RELAY_DEPLOY_KEY`) of the owner's private homelab repo | That repo's `ops-radar-relay` workflow, on its self-hosted runner: pushes the trimmed feed to the `radar-relay` branch (the ruleset keeps `main` out of its reach) | At least every 12 months — new key pair, swap both halves at once |
| `GITHUB_TOKEN` | Issued per run by GitHub | Individual jobs, with per-job scopes | Automatic (expires at the end of each job) |

**Rotate immediately**, regardless of schedule, when a secret may have been
exposed (a gitleaks or secret-scanning alert, a leaked log, a compromised
device), and when anyone who could read it loses access.

## If a secret leaks

1. Revoke it at the source (Cloudflare dashboard / GitHub settings) first,
   then issue a replacement — revoking beats deleting the commit.
2. If it reached git history, treat it as public forever, even after a
   history rewrite.
3. Check the provider's audit logs for use of the leaked credential.
4. Record the incident as a security advisory if it affected users (see
   `.github/SECURITY.md`).
