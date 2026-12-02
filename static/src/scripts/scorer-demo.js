// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// star-organizer's classifier (project page) — pure logic, no DOM.
// Reproduces, for the examples in content/star-organizer-demo.json, what
// Category.score() and categorize() do in star_organizer.py: topic = 3,
// keyword = 2, language = 1; it only counts from the threshold up; ties are
// broken by YAML order (the one higher up wins). The test confirms the
// result matches what the Python recorded.

/**
 * The same regex as Category._compile: splits on spaces and hyphens, joins
 * with \W*, accepts a plural "s" and requires a word boundary on both
 * sides. "self-hosted" ≈ "self hosted" ≈ "selfhosted"; "llm" catches "LLMs".
 */
export function keywordPattern(keyword) {
  const parts = String(keyword).split(/[\s-]+/).filter(Boolean).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(?<!\\w)${parts.join('\\W*')}s?(?!\\w)`, 'gi');
}

/**
 * The scoring steps, in Category.score() order: topics, language, keywords,
 * category by category (YAML order).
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
 * Verdict: the primary is the highest score from the threshold up (tie: the
 * one higher up in the YAML); the others that pass the threshold become
 * labels. With none, null (star-organizer sends it to the fallback category).
 */
export function verdict(categories, threshold) {
  const scored = categories
    .map((c) => ({ slug: c.slug, order: c.order, score: c.score }))
    .filter((c) => c.score >= threshold)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  return { primary: scored[0]?.slug ?? null, tags: scored.slice(1).map((c) => c.slug) };
}

/**
 * Splits `text` into segments with the list of terms that catch them, to
 * highlight where each keyword hit. The segments joined give the text.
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
