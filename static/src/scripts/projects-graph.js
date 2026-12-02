// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Constelação de Projetos — lógica pura. Valida o grafo de
// content/projects-graph.json contra os projetos que existem, e calcula o
// traçado de cada ligação (uma curva suave entre dois nós).

/**
 * Problemas (lista vazia = válido): cada projeto do site aparece uma vez,
 * nenhum nó aponta para um projeto que não existe, as arestas ligam nós que
 * existem, e todos os textos têm pt e en.
 */
export function graphIssues(graph, projectSlugs) {
  const issues = [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const ids = nodes.map((n) => n?.id);
  if (new Set(ids).size !== ids.length) issues.push('duplicate node id');
  const projects = nodes.filter((n) => n?.project).map((n) => n.project);
  for (const slug of projectSlugs) if (!projects.includes(slug)) issues.push(`project missing from graph: ${slug}`);
  for (const p of projects) if (!projectSlugs.includes(p)) issues.push(`unknown project: ${p}`);
  for (const n of nodes) {
    if (!n?.project && !(n?.label?.pt && n?.label?.en)) issues.push(`${n?.id}: label needs pt and en`);
    if (!Number.isFinite(n?.x) || !Number.isFinite(n?.y)) issues.push(`${n?.id}: bad position`);
  }
  for (const e of Array.isArray(graph?.edges) ? graph.edges : []) {
    if (!ids.includes(e?.from) || !ids.includes(e?.to)) issues.push(`edge ${e?.from}->${e?.to}: unknown node`);
    if (!(e?.label?.pt && e?.label?.en)) issues.push(`edge ${e?.from}->${e?.to}: label needs pt and en`);
  }
  return issues;
}

/**
 * Curva entre dois pontos: um quadrático cujo controlo sai da perpendicular
 * ao meio, a `bend` do comprimento. Devolve o `d` do <path> e o ponto a meio
 * da curva (onde vai a etiqueta).
 */
export function edgePath(a, b, bend = 0.18) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = mx - dy * bend;
  const cy = my + dx * bend;
  const r = (v) => Math.round(v * 10) / 10;
  // Ponto da curva em t = 0.5: (a + 2c + b) / 4
  return { d: `M${r(a.x)} ${r(a.y)} Q${r(cx)} ${r(cy)} ${r(b.x)} ${r(b.y)}`, mid: { x: r((a.x + 2 * cx + b.x) / 4), y: r((a.y + 2 * cy + b.y) / 4) } };
}
