// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Projects constellation — pure logic. Validates the graph in
// content/projects-graph.json against the projects that exist, and computes
// the path of each link (a smooth curve between two nodes).

/**
 * Problems (empty list = valid): every site project appears once, no node
 * points to a project that doesn't exist, edges connect nodes that exist,
 * and every text has pt and en.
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
 * Curve between two points: a quadratic whose control point leaves the
 * perpendicular at the midpoint, at `bend` of the length. Returns the <path>
 * `d` and the curve's midpoint (where the label goes).
 */
export function edgePath(a, b, bend = 0.18) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const cx = mx - dy * bend;
  const cy = my + dx * bend;
  const r = (v) => Math.round(v * 10) / 10;
  // Point on the curve at t = 0.5: (a + 2c + b) / 4
  return { d: `M${r(a.x)} ${r(a.y)} Q${r(cx)} ${r(cy)} ${r(b.x)} ${r(b.y)}`, mid: { x: r((a.x + 2 * cx + b.x) / 4), y: r((a.y + 2 * cy + b.y) / 4) } };
}
