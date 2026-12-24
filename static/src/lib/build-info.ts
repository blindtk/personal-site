// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Build/deploy metadata — resolved ONCE at build time (SSG), from git and
 * package.json. Feeds the Overview's "Status" panel (version, commit, branch,
 * when the deploy happened). Everything degrades to safe values: if git
 * isn't available in the build environment (e.g. a tarball without .git), it
 * falls back to 'unknown' instead of breaking the build.
 *
 * Only runs on the server/at build time — git logic is NEVER sent to the
 * client; the result is a static object embedded in the HTML.
 */
import { execSync } from 'node:child_process';
// Vite resolves the JSON import at build time (same pattern as the
// content/*.json imports on other pages) — robust to the bundling context,
// unlike reading the file via import.meta.url.
import pkg from '../../package.json';

function git(args: string, fallback = 'unknown'): string {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim() || fallback;
  } catch {
    return fallback;
  }
}

export interface BuildInfo {
  version: string;
  commit: string;
  branch: string;
  /** ISO 8601 of the last commit (a proxy for the deploy's source). */
  commitDate: string;
  /** ISO 8601 of the build moment (a proxy for the deploy). */
  builtAt: string;
}

// The version is the latest `v*` tag (releases are manual tags, see
// release.yml); package.json is the fallback for builds without git or
// without access to the tags. The leading `v` is added on the page. Tags are
// listed in version order instead of `git describe`: the deploy's clone is
// shallow and doesn't reach the tag through history, nor even fetch it —
// hence the fetch.
function latestTag(): string {
  const list = () => git(`tag -l "v*" --sort=-v:refname`, '').split('\n')[0];
  let tag = list();
  if (!tag) {
    git('fetch --tags --depth=1 --quiet origin', '');
    tag = list();
  }
  return tag.replace(/^v/, '');
}

// SOURCE_DATE_EPOCH (https://reproducible-builds.org/specs/source-date-epoch/):
// when set (release.yml uses the commit date), the build uses that date
// instead of the clock — two builds of the same commit give the same dist/,
// byte for byte. Without it (dev, the Cloudflare deploy) it stays the real
// build time.
function buildDate(): Date {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  return epoch && /^\d+$/.test(epoch) ? new Date(Number(epoch) * 1000) : new Date();
}

export const BUILD_INFO: BuildInfo = {
  version: latestTag() || (pkg as { version?: string }).version || '0.0.0',
  commit: git('rev-parse --short HEAD'),
  // Cloudflare Pages may build a detached HEAD, where git only says "HEAD".
  branch: process.env.CF_PAGES_BRANCH || git('rev-parse --abbrev-ref HEAD'),
  commitDate: git('log -1 --format=%cI', ''),
  builtAt: buildDate().toISOString(),
};
