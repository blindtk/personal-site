// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Repository catalogue (/links/) — pure logic, no DOM. Decides which cards
// each category shows for a search, a category filter, a sort order and the
// set of categories opened with "see all". The page renders the initial view
// at build time with this same function; the browser runs it again on
// data/catalog.json, so both start from the same six cards.

import { foldText } from './incidents.js';

/** Cards per category before "see all". */
export const CAP = 6;

/** Characters of a search, in the box and in a link. */
export const QUERY_MAX = 80;

/** Category name → stable id, used in the filter chips and the galaxy. */
export const catSlug = (name) =>
  name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');

const haystack = (r) => foldText(`${r.name} ${r.description ?? ''} ${r.language ?? ''} ${r.tags.join(' ')}`);

const ORDER = {
  stars: (a, b) => b.stars - a.stars,
  alpha: (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
};

/** Does a repository answer a search? Every word has to be there, in any order and with or without accents. */
export function repoMatcher(query) {
  const words = foldText(query).split(/\s+/).filter(Boolean);
  return (repo) => { const text = haystack(repo); return words.every((w) => text.includes(w)); };
}

/**
 * @param {{ name: string, repos: object[] }[]} categories
 * @param {{ query?: string, cat?: string, sort?: 'stars' | 'alpha', expanded?: Set<string> }} [state]
 * @returns {{ total: number, sections: { slug: string, matched: number, remaining: number, shown: object[] }[] }}
 *   `remaining` is what "see all" would add. A search shows every match.
 */
export function viewCatalog(categories, { query = '', cat = '*', sort = 'stars', expanded = new Set() } = {}) {
  const answers = repoMatcher(query);
  const searching = query.trim() !== '';
  let total = 0;
  const sections = categories.map((c) => {
    const slug = catSlug(c.name);
    const matches = cat === '*' || cat === slug
      ? c.repos.filter(answers).sort(ORDER[sort])
      : [];
    total += matches.length;
    const shown = searching || expanded.has(slug) ? matches : matches.slice(0, CAP);
    return { slug, matched: matches.length, remaining: matches.length - shown.length, shown };
  });
  return { total, sections };
}

/**
 * The view a link asks for (?q=…&cat=…&sort=alpha). Anyone can write the
 * link, so an unknown category or sort falls back to the default.
 */
export function parseView(search, slugs) {
  const p = new URLSearchParams(search);
  const cat = p.get('cat') ?? '';
  return {
    query: (p.get('q') ?? '').slice(0, QUERY_MAX),
    cat: slugs.includes(cat) ? cat : '*',
    sort: p.get('sort') === 'alpha' ? 'alpha' : 'stars',
  };
}

/** The inverse of parseView: '' for the view the page opens with. */
export function viewQuery({ query, cat, sort }) {
  const p = new URLSearchParams();
  if (query.trim()) p.set('q', query.trim());
  if (cat !== '*') p.set('cat', cat);
  if (sort === 'alpha') p.set('sort', sort);
  const s = p.toString();
  return s ? `?${s}` : '';
}
