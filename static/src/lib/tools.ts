// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

/**
 * Lista de ferramentas: slug + kind (client/server), sem texto traduzido.
 * Fonte única para o índice de ferramentas e para os stats da Home — evita
 * que os dois divirjam quando se acrescenta ou remove uma ferramenta.
 * Glifos: os mesmos do Lab (LabDesktop.astro) onde a ferramenta lá existe —
 * símbolos, não texto, por isso não vão para ui.ts.
 *
 * Ordem: primeiro as ferramentas que distinguem o site (o espelho, a
 * análise de CSP e de cabeçalhos, os jogos de phishing), depois os
 * utilitários que se encontram em qualquer lado.
 *
 * game: os jogos de treino (também client-side). O índice agrupa por
 * toolGroup(): só no browser, com servidor, jogos.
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
