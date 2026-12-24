// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Repository catalogue (/links/) — pure logic, no DOM. Decides which cards
// each category shows for a search, a category filter, a sort order and the
// set of categories opened with "see all". The page renders the initial view
// at build time with this same function; the browser runs it again on
// data/catalog.json, so both start from the same six cards.

/** Cards per category before "see all". */
export const CAP = 6;

/** Category name → stable id, used in the filter chips and the galaxy. */
export const catSlug = (name) =>
  name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');

const haystack = (r) => `${r.name} ${r.description ?? ''} ${r.language ?? ''} ${r.tags.join(' ')}`.toLowerCase();

const ORDER = {
  stars: (a, b) => b.stars - a.stars,
  alpha: (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
};

/**
 * @param {{ name: string, repos: object[] }[]} categories
 * @param {{ query?: string, cat?: string, sort?: 'stars' | 'alpha', expanded?: Set<string> }} [state]
 * @returns {{ total: number, sections: { slug: string, matched: number, remaining: number, shown: object[] }[] }}
 *   `remaining` is what "see all" would add. A search shows every match.
 */
export function viewCatalog(categories, { query = '', cat = '*', sort = 'stars', expanded = new Set() } = {}) {
  const q = query.trim().toLowerCase();
  let total = 0;
  const sections = categories.map((c) => {
    const slug = catSlug(c.name);
    const matches = cat === '*' || cat === slug
      ? c.repos.filter((r) => !q || haystack(r).includes(q)).sort(ORDER[sort])
      : [];
    total += matches.length;
    const shown = q || expanded.has(slug) ? matches : matches.slice(0, CAP);
    return { slug, matched: matches.length, remaining: matches.length - shown.length, shown };
  });
  return { total, sections };
}
