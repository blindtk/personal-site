// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Regression test for the site's most fragile security control: the CSP in
// public/_headers against the HTML ACTUALLY built in dist/.
//
// Why this test exists (2026-07, security review — round 4): `_headers`
// carries a SHA-256 hash of the site's only inline <script> (BaseLayout's
// JSON-LD block). That hash is written BY HAND and the block's content comes
// from src/config.ts — so any change to SITE.name/role/url/socials silently
// invalidates it. That's exactly what happened: commit 3461d70 ("Drop
// 'Assis' from displayed name") changed SITE.name and nobody recomputed the
// hash — the CSP started blocking the JSON-LD on EVERY page, in production,
// for days, without anything failing.
//
// No existing control caught this:
//   · check-headers.mjs compares substrings ("script-src" is there, the wrong
//     hash passes) and, besides, never actually ran against production;
//   · csp-lint.test.mjs tests the CSP analysis TOOL (/ferramentas/), not the
//     site's own policy;
//   · `npm run check`/build know nothing about CSP.
//
// It also covers the architecture's second lever (astro.config.mjs): "zero
// executable inline <script>". If an Astro update goes back to inlining
// hoisted scripts, an inline block without `type="application/ld+json"`
// shows up here and the test fails — instead of the panels silently breaking
// in production.
//
// Needs `npm run build` first (ci.yml runs build before test).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');

/** Every .html in dist/, recursively. */
function htmlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...htmlFiles(full));
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

/**
 * Inline <script> blocks (no src) of an HTML document. HTML comments are
 * removed first: BaseLayout has a comment that CONTAINS a sample
 * `<script src=…>`, and without this it would be read as an inline block.
 */
function inlineScripts(html) {
  // Repeat the removal until it stabilises (not in a single pass):
  // nested/overlapping comments could leave a residual "<!--" that a single
  // pass misses (CodeQL finding, js/incomplete-multi-character-
  // sanitization). No practical impact here — the HTML comes from dist/, not
  // from external input — but it's fixed anyway, it's free.
  let withoutComments = html;
  let previous;
  do {
    previous = withoutComments;
    withoutComments = withoutComments.replace(/<!--[\s\S]*?-->/g, '');
  } while (withoutComments !== previous);
  // `i` on the closing tag: without it, an uppercase <SCRIPT> didn't match.
  // The closing tag uses the same `[^>]*` as the opening one instead of a
  // literal `>`: for browsers, `</script anything>` is still a closing tag
  // (all that matters is reaching a `>`) — the regex had to accept the same
  // span (CodeQL findings, js/bad-tag-filter, three rounds) — dist/ would
  // never have any of these cases, but the test should be correct
  // regardless of the source.
  return [...withoutComments.matchAll(/<script([^>]*)>([\s\S]*?)<\/script[^>]*>/gi)]
    .filter((m) => !/\ssrc=/i.test(m[1]))
    .map((m) => ({ attrs: m[1].trim(), body: m[2] }));
}

const cspHash = (body) => `sha256-${createHash('sha256').update(body, 'utf8').digest('base64')}`;

const headers = readFileSync(join(root, 'public', '_headers'), 'utf8');
const csp = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/m)?.[1] ?? '';

test('dist/ exists (this test runs after the build)', () => {
  assert.ok(
    existsSync(distDir),
    'dist/ does not exist — run `npm run build` before `npm test` (the ci.yml order).',
  );
});

test('the _headers CSP allows EVERY built inline script', () => {
  const files = htmlFiles(distDir);
  assert.ok(files.length > 0, 'no .html in dist/');

  const missing = new Map(); // hash -> { attrs, sample, fileCount }
  for (const f of files) {
    for (const { attrs, body } of inlineScripts(readFileSync(f, 'utf8'))) {
      const hash = cspHash(body);
      if (csp.includes(hash)) continue;
      const entry = missing.get(hash) ?? { attrs, sample: body.slice(0, 120), fileCount: 0 };
      entry.fileCount += 1;
      missing.set(hash, entry);
    }
  }

  assert.deepEqual(
    [...missing.keys()],
    [],
    `Inline script(s) without an allowed hash in the CSP — they would be BLOCKED in production:\n${[...missing]
      .map(([h, r]) => `  ${h}  (${r.fileCount} pages, attrs=[${r.attrs}])\n    start: ${r.sample}`)
      .join('\n')}\nFix the hash in static/public/_headers (and in docs/security-headers.md).`,
  );
});

test('the "zero executable inline" lever still holds: only JSON-LD is inline', () => {
  const executable = [];
  for (const f of htmlFiles(distDir)) {
    for (const { attrs } of inlineScripts(readFileSync(f, 'utf8'))) {
      if (!/type\s*=\s*["']application\/ld\+json["']/i.test(attrs)) {
        executable.push(`${f.replace(root, '.')}  attrs=[${attrs}]`);
      }
    }
  }
  assert.deepEqual(
    executable,
    [],
    `Executable inline <script> in the build — the astro.config.mjs levers\n(build.inlineStylesheets:'never' + vite.build.assetsInlineLimit:0) no longer\nguarantee "zero inline":\n${executable.join('\n')}`,
  );
});

test('the CSP has not regressed to unsafe-inline/unsafe-eval in script-src', () => {
  const scriptSrc = csp.match(/script-src([^;]*)/)?.[1] ?? '';
  assert.ok(!scriptSrc.includes("'unsafe-inline'"), "script-src gained 'unsafe-inline'");
  assert.ok(!scriptSrc.includes("'unsafe-eval'"), "script-src gained 'unsafe-eval'");
});
