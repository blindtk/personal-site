// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { graphIssues, edgePath } from '../src/scripts/projects-graph.js';

const graph = JSON.parse(readFileSync(new URL('../../content/projects-graph.json', import.meta.url), 'utf8'));
const slugs = (lang) => readdirSync(new URL(`../../content/projects/${lang}/`, import.meta.url)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3));

test('graphIssues: the published graph covers exactly the projects, in both languages', () => {
  assert.deepEqual(graphIssues(graph, slugs('pt')), []);
  assert.deepEqual(graphIssues(graph, slugs('en')), []);
});

test('graphIssues: new project without a node, node for a deleted project, dangling edge, text without en', () => {
  const bad = {
    nodes: [{ id: 'a', project: 'gone', x: 0, y: 0 }, { id: 'b', label: { pt: 'só pt' }, x: 1, y: 1 }],
    edges: [{ from: 'a', to: 'z', label: { pt: 'x', en: 'x' } }],
  };
  assert.deepEqual(graphIssues(bad, ['new']), [
    'project missing from graph: new',
    'unknown project: gone',
    'b: label needs pt and en',
    'edge a->z: unknown node',
  ]);
});

test('edgePath: quadratic curve with the right midpoint', () => {
  // From (0,0) to (100,0), bend 0.2 → control at (50, 20); curve midpoint (50, 10)
  assert.deepEqual(edgePath({ x: 0, y: 0 }, { x: 100, y: 0 }, 0.2), { d: 'M0 0 Q50 20 100 0', mid: { x: 50, y: 10 } });
  // bend 0 is a straight line
  assert.deepEqual(edgePath({ x: 0, y: 0 }, { x: 10, y: 10 }, 0).mid, { x: 5, y: 5 });
});
