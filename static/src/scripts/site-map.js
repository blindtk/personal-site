// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// "The live map" (This site) — the system's real components, as in
// docs/architecture.md, and where each one leads. Pure data, no DOM: the 3D
// scene (site-map-scene.ts) and the accessible list (SiteMap.astro) read
// from here.
//
// pos: [x, z] on the plane (the Cloudflare zone is centred on 0,0);
// size: [width, height, depth]; zone: inside the Cloudflare zone.
// link: { route, hash? } — route is a key in i18n/routes.ts.
export const SITE_MAP = {
  nodes: [
    { id: 'visitor', pos: [-7, 0], size: [1, 1.1, 1], link: { route: 'siteOverview', hash: 'h-path' } },
    { id: 'waf', pos: [-3.3, 0], size: [0.45, 1.3, 2.6], zone: true, link: { route: 'cloudflare' } },
    { id: 'pages', pos: [0.4, -1.4], size: [1.7, 1, 1.7], zone: true, link: { route: 'siteOverview', hash: 'h-path' } },
    { id: 'worker', pos: [0.4, 1.4], size: [1.7, 1, 1.7], zone: true, link: { route: 'tools', path: 'mirror' } },
    { id: 'kv', pos: [3.2, 1.4], size: [1, 0.7, 1], zone: true },
    { id: 'hibp', pos: [6.4, 4.4], size: [0.9, 0.5, 0.9], link: { route: 'tools', path: 'pwned' } },
    { id: 'crtsh', pos: [6.4, 2.4], size: [0.9, 0.5, 0.9], link: { route: 'evidence', hash: 'h-ct' } },
    { id: 'analytics', pos: [6.4, 0.4], size: [0.9, 0.5, 0.9], link: { route: 'cloudflare' } },
    { id: 'radar', pos: [6.4, -1.6], size: [0.9, 0.5, 0.9], link: { route: 'radar' } },
    { id: 'github', pos: [0.4, -6], size: [1.4, 0.6, 1.4], link: { route: 'evidence', hash: 'h-workflows' } },
    { id: 'honeypot', pos: [6.4, -4.4], size: [1.3, 0.8, 1.3], link: { route: 'projects', path: 'threat-intel' } },
  ],
  // kind: 'request' (a request's path), 'read' (the Worker only reads),
  // 'deploy' (push to main), 'remote' (separate system, read every 6 h).
  edges: [
    { from: 'visitor', to: 'waf', kind: 'request' },
    { from: 'waf', to: 'pages', kind: 'request' },
    { from: 'waf', to: 'worker', kind: 'request' },
    { from: 'worker', to: 'kv', kind: 'read' },
    { from: 'worker', to: 'hibp', kind: 'read' },
    { from: 'worker', to: 'crtsh', kind: 'read' },
    { from: 'worker', to: 'analytics', kind: 'read' },
    { from: 'worker', to: 'radar', kind: 'read' },
    { from: 'worker', to: 'honeypot', kind: 'remote' },
    { from: 'github', to: 'pages', kind: 'deploy' },
    { from: 'github', to: 'worker', kind: 'deploy' },
  ],
};

const KINDS = new Set(['request', 'read', 'deploy', 'remote']);

/**
 * Problems in the map (empty list = valid): repeated ids, edges to nodes
 * that don't exist, links to routes that don't exist in `routes`
 * (i18n/routes.ts) — so that changing a route breaks the build instead of
 * leaving a map object pointing to a 404.
 */
export function mapIssues(map, routes) {
  const issues = [];
  const ids = map.nodes.map((n) => n.id);
  if (new Set(ids).size !== ids.length) issues.push('duplicate node id');
  for (const e of map.edges) {
    if (!ids.includes(e.from) || !ids.includes(e.to)) issues.push(`edge ${e.from}->${e.to}: unknown node`);
    if (!KINDS.has(e.kind)) issues.push(`edge ${e.from}->${e.to}: unknown kind ${e.kind}`);
  }
  for (const n of map.nodes) {
    if (!n.link) continue;
    const r = routes?.[n.link.route];
    if (!r || typeof r.pt !== 'string' || typeof r.en !== 'string') issues.push(`${n.id}: unknown route ${n.link.route}`);
  }
  return issues;
}

/** A node's link → href in the requested language (or null, for nodes with no page). */
export function nodeHref(node, routes, lang) {
  if (!node.link) return null;
  const base = routes[node.link.route]?.[lang];
  if (!base) return null;
  const path = node.link.path ? `${base}${node.link.path}/` : base;
  return node.link.hash ? `${path}#${node.link.hash}` : path;
}
