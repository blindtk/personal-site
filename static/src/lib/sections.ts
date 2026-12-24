// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The site's sections and the pages of each one, in reading order. The nav
// menus, the tabs at the top of each page and the footer all read this list,
// so a page cannot be in one of them and missing from the others. Labels
// live in ui.ts (`sections`).
import { routes, type RouteKey } from '../i18n/routes';
import type { Lang } from '../config';

export const SECTIONS = {
  // Who I am: the credentials next to the story they belong to.
  about: ['about', 'cv', 'certifications', 'attack'],
  // For the visitor: what happened, what to do about it, what is coming.
  security: ['incidents', 'guide', 'radar'],
  // Things to use: mine, and other people's.
  tools: ['tools', 'links'],
  // This site as a system. What is happening live (Cloudflare, the attack
  // map) comes before the evidence: first what, then "verify it yourself".
  site: ['siteOverview', 'cloudflare', 'attackMap', 'evidence'],
} as const satisfies Record<string, readonly RouteKey[]>;

export type SectionKey = keyof typeof SECTIONS;

/** The section a path belongs to; undefined for the home, a tool, a project… */
export function sectionOf(path: string, lang: Lang): SectionKey | undefined {
  return (Object.keys(SECTIONS) as SectionKey[])
    .find((key) => SECTIONS[key].some((page) => routes[page][lang] === path));
}
