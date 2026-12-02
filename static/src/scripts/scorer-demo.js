// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Classificador do star-organizer (página do projeto) — lógica pura, sem DOM.
// Reproduz, para os exemplos de content/star-organizer-demo.json, o que
// Category.score() e categorize() fazem em star_organizer.py: tópico = 3,
// palavra-chave = 2, linguagem = 1; só conta a partir do limiar; desempate
// pela ordem do YAML (a mais acima ganha). O teste confirma que o resultado
// coincide com o que o Python gravou.

/**
 * A mesma regex que Category._compile: separa por espaços e hífenes, junta
 * com \W*, aceita um "s" de plural e exige fronteira de palavra dos dois
 * lados. "self-hosted" ≈ "self hosted" ≈ "selfhosted"; "llm" apanha "LLMs".
 */
export function keywordPattern(keyword) {
  const parts = String(keyword).split(/[\s-]+/).filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<!\\w)${parts.join('\\W*')}s?(?!\\w)`, 'gi');
}

/**
 * Os passos da pontuação, pela ordem de Category.score(): tópicos, linguagem,
 * palavras-chave, categoria a categoria (ordem do YAML).
 * @returns {{ slug: string, kind: 'topic'|'language'|'keyword', term: string, points: number, total: number }[]}
 */
export function scoreSteps(repo, weights) {
  const steps = [];
  const cats = [...(repo?.categories ?? [])].sort((a, b) => a.order - b.order);
  const kinds = [
    ['topic', (c) => c.topics, weights.topic],
    ['language', (c) => (c.language ? [repo.language] : []), weights.language],
    ['keyword', (c) => c.keywords, weights.keyword],
  ];
  const total = new Map();
  for (const [kind, terms, points] of kinds) {
    for (const c of cats) {
      for (const term of terms(c)) {
        const t = (total.get(c.slug) ?? 0) + points;
        total.set(c.slug, t);
        steps.push({ slug: c.slug, kind, term, points, total: t });
      }
    }
  }
  return steps;
}

/**
 * Veredito: a primária é a de maior pontuação a partir do limiar (empate: a
 * mais acima no YAML); as outras que passam o limiar ficam como etiquetas.
 * Sem nenhuma, null (o star-organizer manda-a para a categoria de recurso).
 */
export function verdict(categories, threshold) {
  const scored = categories
    .map((c) => ({ slug: c.slug, order: c.order, score: c.score }))
    .filter((c) => c.score >= threshold)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  return { primary: scored[0]?.slug ?? null, tags: scored.slice(1).map((c) => c.slug) };
}

/**
 * Parte `text` em segmentos com a lista dos termos que o apanham, para
 * realçar onde cada palavra-chave bateu. Os segmentos juntos dão o texto.
 * @param {string} text
 * @param {string[]} keywords
 * @returns {{ text: string, hits: number[] }[]}
 */
export function markTerms(text, keywords) {
  const cuts = new Set([0, text.length]);
  const spans = [];
  keywords.forEach((kw, i) => {
    for (const m of text.matchAll(keywordPattern(kw))) {
      spans.push([m.index, m.index + m[0].length, i]);
      cuts.add(m.index);
      cuts.add(m.index + m[0].length);
    }
  });
  const pts = [...cuts].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    if (a === b) continue;
    out.push({ text: text.slice(a, b), hits: spans.filter(([s, e]) => s <= a && b <= e).map(([, , k]) => k) });
  }
  return out;
}
