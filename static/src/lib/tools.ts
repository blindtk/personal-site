// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * List of tools: slug + kind (client/server), no translated text.
 * Single source for the tools index and the Home stats — keeps the two from
 * diverging when a tool is added or removed.
 * Glyphs: the same as the Lab's (LabDesktop.astro) where the tool exists
 * there — symbols, not text, so they don't go into ui.ts.
 *
 * Order: first the tools that set the site apart (the mirror, the CSP and
 * header analysis, the phishing games), then the utilities found
 * everywhere.
 *
 * game: the training games (also client-side). The index groups by
 * toolGroup(): browser only, with server, games.
 */
export const TOOLS = [
  { slug: 'mirror', glyph: '⇄', kind: 'server' },
  { slug: 'csp', glyph: '{}', kind: 'client' },
  { slug: 'email-headers', glyph: '@', kind: 'client' },
  { slug: 'phishing', glyph: '⚑', kind: 'client', game: true },
  { slug: 'link-game', glyph: '↗', kind: 'client', game: true },
  { slug: 'exif', glyph: '◎', kind: 'client' },
  { slug: 'pwned', glyph: '⊘', kind: 'server' },
  { slug: 'subnets', glyph: '⌗', kind: 'client' },
  { slug: 'hashes', glyph: '#', kind: 'client' },
  { slug: 'passwords', glyph: '⚿', kind: 'client' },
] as const;

export type ToolGroup = 'client' | 'server' | 'game';
export function toolGroup(tool: (typeof TOOLS)[number]): ToolGroup {
  return 'game' in tool && tool.game ? 'game' : tool.kind;
}

/**
 * Where each tool page leads: other tools, and the guide area on the same
 * subject when there is one.
 */
type Slug = (typeof TOOLS)[number]['slug'];
export const TOOL_NEXT: Record<Slug, { tools: Slug[]; guideArea?: string }> = {
  mirror: { tools: ['exif', 'csp'] },
  csp: { tools: ['mirror', 'email-headers'] },
  'email-headers': { tools: ['phishing', 'link-game'], guideArea: 'scams' },
  phishing: { tools: ['link-game', 'email-headers'], guideArea: 'scams' },
  'link-game': { tools: ['phishing', 'email-headers'], guideArea: 'scams' },
  exif: { tools: ['mirror', 'hashes'], guideArea: 'scams' },
  pwned: { tools: ['passwords'], guideArea: 'accounts' },
  subnets: { tools: ['mirror', 'csp'] },
  hashes: { tools: ['pwned', 'passwords'] },
  passwords: { tools: ['pwned'], guideArea: 'accounts' },
};
