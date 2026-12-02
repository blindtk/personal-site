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

// Um projeto ou ferramenta nova sem regra não parte nada: só perde a
// transição, em silêncio. Este teste é o que dá por isso.
test('global.css: cada projeto, cada ferramenta e o mapa têm a sua transição com continuidade', () => {
  assert.ok(projects.length > 0 && tools.length > 0);
  for (const name of [...projects.map((p) => `proj-${p}`), ...tools.map((t) => `tool-${t}`), 'site-map']) {
    assert.ok(
      css.includes(`[data-vt="${name}"] { view-transition-name: ${name}; }`),
      `falta a regra de view-transition para ${name}`,
    );
  }
});

test('global.css: os nomes de transição só existem sem prefers-reduced-motion', () => {
  const block = css.slice(css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  const outside = css.slice(0, css.indexOf('@media (prefers-reduced-motion: no-preference)'));
  assert.ok(block.includes('[data-vt="site-map"]'));
  assert.ok(!/\[data-vt=/.test(outside), 'há uma regra data-vt fora do bloco no-preference');
});
