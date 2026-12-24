// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import type { Lang } from '../config';

/** Map of equivalent routes between languages (used in the nav and the PT/EN switcher). */
export const routes = {
  home: { pt: '/', en: '/en/' },
  about: { pt: '/sobre/', en: '/en/about/' },
  blog: { pt: '/blog/', en: '/en/blog/' },
  projects: { pt: '/projetos/', en: '/en/projects/' },
  tools: { pt: '/ferramentas/', en: '/en/tools/' },
  radar: { pt: '/radar/', en: '/en/radar/' },
  // Register of attacks on Portuguese organisations. The slug says both
  // "cyber" and "Portugal" to stay apart from /attack/ (the ATT&CK matrix)
  // and from the attack map, which is about this zone.
  incidents: { pt: '/ciberataques-portugal/', en: '/en/cyberattacks-portugal/' },
  guide: { pt: '/guia/', en: '/en/guide/' },
  links: { pt: '/links/', en: '/en/links/' },
  contact: { pt: '/contactos/', en: '/en/contact/' },
  lab: { pt: '/lab/', en: '/en/lab/' },
  siteOverview: { pt: '/este-site/', en: '/en/this-site/' },
  cloudflare: { pt: '/este-site/cloudflare/', en: '/en/this-site/cloudflare/' },
  attack: { pt: '/attack/', en: '/en/attack/' },
  // Attack map (this zone's firewall + Cloudflare Radar), in the This site
  // section since 2026-10-30 — the main tab is about the site. Slugs kept
  // away from /attack/ (the ATT&CK matrix) on purpose: /ataques/ and
  // /attacks/ were easy to confuse. The old URLs (/mapa-de-ataques/,
  // /en/attack-map/) redirect in public/_redirects.
  attackMap: { pt: '/este-site/mapa-de-ataques/', en: '/en/this-site/attack-map/' },
  evidence: { pt: '/este-site/provas/', en: '/en/this-site/evidence/' },
  cv: { pt: '/cv/', en: '/en/cv/' },
  certifications: { pt: '/certificacoes/', en: '/en/certifications/' },
} as const;

export type RouteKey = keyof typeof routes;

/** Tool sub-routes (same slug in both languages). */
export function toolUrl(lang: Lang, slug: string): string {
  return `${routes.tools[lang]}${slug}/`;
}

export function blogPostUrl(lang: Lang, slug: string): string {
  return `${routes.blog[lang]}${slug}/`;
}

// The «Este site» project has no page of its own under /projetos/: the This
// site section (Overview) already tells what it is and why it was built this
// way, and two pages about the same thing were the main source of confusion.
// The card in Projects links straight to the section; the old URL redirects
// (301).
export const SITE_PROJECT_SLUG = 'este-site';

export function projectUrl(lang: Lang, slug: string): string {
  if (slug === SITE_PROJECT_SLUG) return routes.siteOverview[lang];
  return `${routes.projects[lang]}${slug}/`;
}
