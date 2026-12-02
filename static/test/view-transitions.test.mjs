// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');
const projects = readdirSync(new URL('../../content/projects/pt/', import.meta.url))
  .filter((f) => f.endsWith('.md'))
  .map((f) => f.slice(0, -3));
const tools = [...readFileSync(new URL('../src/lib/tools.ts', import.meta.url), 'utf8').matchAll(/slug: '([a-z-]+)'/g)]
  .map((m) => m[1]);

// A new project or tool without a rule breaks nothing: it just loses the
// transition, silently. This test is what notices.
test('global.css: every project, every tool and the map have their continuity transition', () => {
  assert.ok(projects.length > 0 && tools.length > 0);
  for (const name of [...projects.map((p) => `proj-${p}`), ...tools.map((t) => `tool-${t}`), 'site-map']) {
    assert.ok(
      css.includes(`[data-vt="${name}"] { view-transition-name: ${name}; }`),
      `missing view-transition rule for ${name}`,
    );
  }
});

test('global.css: transition names only exist without prefers-reduced-motion', () => {
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  const outside = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.ok(block.includes('[data-vt="site-map"]'));
  assert.ok(!/\[data-vt=/.test(outside), 'there is a data-vt rule outside the no-preference block');
});
