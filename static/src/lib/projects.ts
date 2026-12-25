// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * The mark each project carries on the Home index and on the Projects
 * cards, keyed by the content slug (the same filename in
 * content/projects/pt/ and en/). Symbols, not text, so they don't go into
 * ui.ts.
 *
 * Where the project has its own logo, the mark is that logo's outline,
 * inlined and drawn in currentColor (ProjectMark.astro paints it in the
 * accent): no asset, no request, nothing the CSP has to allow.
 *   - este-site: the shield of static/public/favicon.svg.
 *   - threat-intel: the honeycomb cell and sensor dot of the
 *     intel.danielmala.co logo (honeypot-vps-infra,
 *     feed/lib/report_builder.py, _LOGO_PATHS).
 * Projects without a logo (star-organizer and homelab are plain repos)
 * get a glyph instead, none of them repeating a tool's or the ones in the
 * Home's AlsoLinks rows.
 */
export type ProjectMark =
  | { kind: 'logo'; viewBox: string; paths: string }
  | { kind: 'glyph'; glyph: string };

const MARKS: Record<string, ProjectMark> = {
  'este-site': {
    kind: 'logo',
    viewBox: '10 10 44 44',
    paths:
      '<path d="M32 13 L47 19 L47 32 C47 43 40 49 32 52 C24 49 17 43 17 32 L17 19 Z" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/>',
  },
  'threat-intel': {
    kind: 'logo',
    viewBox: '0 0 32 32',
    paths:
      '<path d="M16 2.5 27.7 9.25v13.5L16 29.5 4.3 22.75V9.25Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>' +
      '<path d="M16 9.5 21.6 12.75v6.5L16 22.5 10.4 19.25v-6.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" opacity="0.55"/>' +
      '<circle cx="16" cy="16" r="2.3" fill="currentColor"/>',
  },
  'star-organizer': { kind: 'glyph', glyph: '✦' },
  homelab: { kind: 'glyph', glyph: '⌂' },
};

/** A project added without an entry here still gets a neutral mark. */
export const projectMark = (slug: string): ProjectMark => MARKS[slug] ?? { kind: 'glyph', glyph: '◆' };
