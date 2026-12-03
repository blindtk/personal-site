// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// URL policy for data that comes from outside the code (bot-generated
// catalogue, frontmatter, links/certificates JSON) and ends up in `href`. Pure
// and DOM-free, so it can be tested in Node with real vectors.
//
// Why: `z.url()` accepts any scheme (including `javascript:`), and what stops
// that from executing today is the CSP (`script-src 'self'` + Trusted Types) —
// a header that, at one point, stopped being served in production (see the
// history of static/public/_headers). The policy has to hold at build time,
// not only in the browser.

/** true if `value` is an https URL with no embedded credentials (`https://a@b`). */
export function isHttpsUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.username === '' && u.password === '';
  } catch {
    return false;
  }
}

/** true if `value` is exactly https://github.com/<owner>/<repo> (no path, query or fragment). */
export function isGithubRepoUrl(value) {
  return typeof value === 'string' && /^https:\/\/github\.com\/[^/\s?#@]+\/[^/\s?#@]+$/.test(value);
}

/** Throws, with the source and the URL, if any of the `urls` isn't https. */
export function assertHttpsUrls(urls, source) {
  for (const url of urls) {
    if (!isHttpsUrl(url)) throw new Error(`${source}: non-https or invalid URL: ${JSON.stringify(url)}`);
  }
}
