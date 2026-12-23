// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Which commit is a page of the site built from? BootSequence.astro writes
// it on the home page as data-commit (build-info.ts, `git rev-parse
// --short`). check-headers.mjs uses it after a push to main, to wait until
// production serves that push instead of checking the previous deploy.

/** The abbreviated commit in the page's data-commit, or null. */
export function servedCommit(html) {
  return /\sdata-commit="?([0-9a-f]{7,40})(?=["\s>])/.exec(html)?.[1] ?? null;
}

/** Does the page come from the build of `sha` (the full 40 hex)? */
export function servesCommit(html, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) return false;
  const served = servedCommit(html);
  return served !== null && sha.startsWith(served);
}
