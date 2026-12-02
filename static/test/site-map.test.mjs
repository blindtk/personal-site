// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { SITE_MAP, mapIssues, nodeHref } from '../src/scripts/site-map.js';

// The real routes (i18n/routes.ts is TypeScript; the relevant values are
// these pairs — if routes.ts changes, the dist test below catches it).
const routes = {
  siteOverview: { pt: '/este-site/', en: '/en/this-site/' },
  cloudflare: { pt: '/este-site/cloudflare/', en: '/en/this-site/cloudflare/' },
  evidence: { pt: '/este-site/provas/', en: '/en/this-site/evidence/' },
  tools: { pt: '/ferramentas/', en: '/en/tools/' },
  radar: { pt: '/radar/', en: '/en/radar/' },
  projects: { pt: '/projetos/', en: '/en/projects/' },
};

test('mapIssues: the published map is consistent with the routes', () => {
  assert.deepEqual(mapIssues(SITE_MAP, routes), []);
});

test('mapIssues: edge to a missing node, unknown kind and unknown route', () => {
  const bad = {
    nodes: [{ id: 'a', link: { route: 'nope' } }, { id: 'a' }],
    edges: [{ from: 'a', to: 'b', kind: 'request' }, { from: 'a', to: 'a', kind: 'teleport' }],
  };
  assert.deepEqual(mapIssues(bad, routes), [
    'duplicate node id',
    'edge a->b: unknown node',
    'edge a->a: unknown kind teleport',
    'a: unknown route nope',
  ]);
});

test('nodeHref: route, sub-path and anchor in both languages; nodes with no page → null', () => {
  const byId = Object.fromEntries(SITE_MAP.nodes.map((n) => [n.id, n]));
  assert.equal(nodeHref(byId.worker, routes, 'pt'), '/ferramentas/mirror/');
  assert.equal(nodeHref(byId.github, routes, 'en'), '/en/this-site/evidence/#h-workflows');
  assert.equal(nodeHref(byId.honeypot, routes, 'pt'), '/projetos/threat-intel/');
  assert.equal(nodeHref(byId.kv, routes, 'pt'), null);
});

// Needs `npm run build` first (ci.yml runs build before test).
test('nodeHref: every map link points to a page the build generated', () => {
  const dist = new URL('../dist/', import.meta.url);
  assert.ok(existsSync(dist), 'no dist/: run npm run build first');
  for (const lang of ['pt', 'en']) {
    for (const n of SITE_MAP.nodes) {
      const href = nodeHref(n, routes, lang);
      if (!href) continue;
      const file = new URL(`.${href.split('#')[0]}index.html`, dist);
      assert.ok(existsSync(file), `${n.id} (${lang}) → ${href}`);
    }
  }
});
