// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTrustedTarget, isProductionTarget, PAGES_PROJECT_HOST } from '../../.github/scripts/lib/target.mjs';

// These gates decide where ACCESS_CLIENT_* and CI_WAF_TOKEN go.

const trusted = (u) => isTrustedTarget(new URL(u));
const prod = (u) => isProductionTarget(new URL(u));

test('isProductionTarget: only https://danielmala.co on the default port', () => {
  assert.equal(prod('https://danielmala.co/'), true);
  assert.equal(prod('https://danielmala.co:443/x'), true); // 443 normalises to the default
  for (const bad of [
    'https://danielmala.co:8443/',
    'http://danielmala.co/',
    'https://www.danielmala.co/',
    'https://danielmala.co.evil.example/',
    'https://danielmala.co@evil.example/', // the real host is evil.example
    `https://abc.${PAGES_PROJECT_HOST}/`, // previews never get the WAF token
  ]) {
    assert.equal(prod(bad), false, bad);
  }
});

test('isTrustedTarget: production, the Pages project and ONE preview level', () => {
  assert.equal(trusted('https://danielmala.co/'), true);
  assert.equal(trusted(`https://${PAGES_PROJECT_HOST}/`), true);
  assert.equal(trusted(`https://bec0dd7f.${PAGES_PROJECT_HOST}/`), true); // preview por commit
  assert.equal(trusted(`https://claude-security-audit-fixes.${PAGES_PROJECT_HOST}/`), true); // branch alias
});

test('isTrustedTarget: two levels, glued suffix, other projects and ports/schemes do not pass', () => {
  for (const bad of [
    `https://a.b.${PAGES_PROJECT_HOST}/`, // two labels
    `https://.${PAGES_PROJECT_HOST}/`, // empty label (WHATWG URL refuses or normalises it)
    `https://x${PAGES_PROJECT_HOST}/`, // no dot: another domain
    `https://${PAGES_PROJECT_HOST}.evil.example/`,
    'https://other.pages.dev/',
    'https://pages.dev/',
    `https://abc.${PAGES_PROJECT_HOST}:8443/`,
    `http://abc.${PAGES_PROJECT_HOST}/`,
    `https://${PAGES_PROJECT_HOST}@evil.example/`,
  ]) {
    let ok;
    try { ok = trusted(bad); } catch { ok = false; } // an invalid URL is also "untrusted"
    assert.equal(ok, false, bad);
  }
});
