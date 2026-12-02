// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Developer Certificate of Origin (https://developercertificate.org) check:
// every commit a pull request adds must carry a `Signed-off-by:` trailer
// for the commit's own author — the contributor's per-commit assertion that
// they have the right to submit it (OSPS-LE-01.01). `git commit -s` adds it.
//
// Commits authored by GitHub Apps (`<name>[bot]@users.noreply.github.com`:
// Renovate, Dependabot, stars-catalog-sync) are exempt — a bot cannot make a
// legal assertion; the maintainer who reviews and merges the PR does (see
// GOVERNANCE.md). Merge commits are skipped (they add no authored content).
//
// Inputs (env, never interpolated into the shell): BASE_SHA and HEAD_SHA of
// the pull request. Needs a checkout with full history (fetch-depth: 0).
import { execFileSync } from 'node:child_process';

const { BASE_SHA, HEAD_SHA } = process.env;
const SHA = /^[0-9a-f]{40}$/;
if (!SHA.test(BASE_SHA ?? '') || !SHA.test(HEAD_SHA ?? '')) {
  console.error('::error::check-dco: BASE_SHA and HEAD_SHA must be full commit SHAs.');
  process.exit(1);
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// One record per commit: sha, author email, parent count, full message.
// \x1e between records, \x1f between fields — neither can appear in a
// commit message git accepts from normal tooling.
const log = git('log', '--format=%H%x1f%ae%x1f%P%x1f%B%x1e', `${BASE_SHA}..${HEAD_SHA}`);
const commits = log.split('\x1e').map((r) => r.replace(/^\n/, '')).filter(Boolean).map((r) => {
  const [sha, email, parents, body] = r.split('\x1f');
  return { sha, email: email.toLowerCase(), merge: parents.trim().split(/\s+/).length > 1, body };
});

if (commits.length === 0) {
  console.error(`::error::check-dco: no commits between ${BASE_SHA} and ${HEAD_SHA}.`);
  process.exit(1);
}

const isBot = (email) => /\[bot\]@users\.noreply\.github\.com$/.test(email);

const failures = [];
let checked = 0;
for (const c of commits) {
  if (c.merge || isBot(c.email)) continue;
  checked += 1;
  const signers = [...c.body.matchAll(/^Signed-off-by:\s*.+<([^<>\s]+)>\s*$/gim)].map((m) => m[1].toLowerCase());
  if (!signers.includes(c.email)) {
    failures.push(c);
  }
}

if (failures.length > 0) {
  for (const c of failures) {
    console.error(`::error::check-dco: commit ${c.sha.slice(0, 12)} has no "Signed-off-by:" for its author <${c.email}>.`);
  }
  console.error('Fix: `git rebase --signoff origin/main` (or `git commit --amend -s` for the last commit), then force-push the PR branch. See CONTRIBUTING.md.');
  process.exit(1);
}
console.log(`check-dco: ${checked} commit(s) signed off by their author; ${commits.length - checked} exempt (bot or merge).`);
