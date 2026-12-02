// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { SITE_MAP, mapIssues, nodeHref } from '../src/scripts/site-map.js';

// As rotas reais (i18n/routes.ts é TypeScript; os valores relevantes são
// estes pares — se routes.ts mudar, o teste de dist abaixo apanha-o).
const routes = {
  siteOverview: { pt: '/este-site/', en: '/en/this-site/' },
  cloudflare: { pt: '/este-site/cloudflare/', en: '/en/this-site/cloudflare/' },
  evidence: { pt: '/este-site/provas/', en: '/en/this-site/evidence/' },
  tools: { pt: '/ferramentas/', en: '/en/tools/' },
  radar: { pt: '/radar/', en: '/en/radar/' },
  projects: { pt: '/projetos/', en: '/en/projects/' },
};

test('mapIssues: o mapa publicado é coerente com as rotas', () => {
  assert.deepEqual(mapIssues(SITE_MAP, routes), []);
});

test('mapIssues: aresta para nó inexistente, tipo desconhecido e rota desconhecida', () => {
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

test('nodeHref: rota, sub-caminho e âncora nos dois idiomas; nós sem página → null', () => {
  const byId = Object.fromEntries(SITE_MAP.nodes.map((n) => [n.id, n]));
  assert.equal(nodeHref(byId.worker, routes, 'pt'), '/ferramentas/mirror/');
  assert.equal(nodeHref(byId.github, routes, 'en'), '/en/this-site/evidence/#h-workflows');
  assert.equal(nodeHref(byId.honeypot, routes, 'pt'), '/projetos/threat-intel/');
  assert.equal(nodeHref(byId.kv, routes, 'pt'), null);
});

// Requer `npm run build` antes (o ci.yml corre build antes de test).
test('nodeHref: cada ligação do mapa aponta para uma página que o build gerou', () => {
  const dist = new URL('../dist/', import.meta.url);
  assert.ok(existsSync(dist), 'sem dist/: corre npm run build antes');
  for (const lang of ['pt', 'en']) {
    for (const n of SITE_MAP.nodes) {
      const href = nodeHref(n, routes, lang);
      if (!href) continue;
      const file = new URL(`.${href.split('#')[0]}index.html`, dist);
      assert.ok(existsSync(file), `${n.id} (${lang}) → ${href}`);
    }
  }
});
