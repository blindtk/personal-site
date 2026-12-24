// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// What the pages made of <details> (register and guide) share: links that
// open their target, and paper, where nothing can be opened.

/** The <details> the URL's hash points to, if there is one. */
export function hashDetails(): HTMLDetailsElement | null {
  const target = document.getElementById(location.hash.slice(1));
  return target instanceof HTMLDetailsElement ? target : null;
}

/**
 * Runs `open` when the hash changes, and also when a link to the current hash
 * is pressed again: the browser fires no hashchange then, so a target closed
 * in the meantime would stay closed.
 */
export function onHashLink(open: () => void): void {
  window.addEventListener('hashchange', open);
  document.addEventListener('click', (e) => {
    const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    if (link && link.hash === location.hash) open();
  });
}

/** Opens a <details> and every one around it, and brings it into view. */
export function reveal(target: HTMLDetailsElement): void {
  for (let d: HTMLDetailsElement | null = target; d; d = d.parentElement!.closest('details')) d.open = true;
  target.scrollIntoView();
}

/** On paper every <details> is open; afterwards each goes back to how it was. */
export function openForPrint(): void {
  let closed: HTMLDetailsElement[] = [];
  window.addEventListener('beforeprint', () => {
    closed = [...document.querySelectorAll<HTMLDetailsElement>('main details:not([open])')];
    closed.forEach((d) => { d.open = true; });
  });
  window.addEventListener('afterprint', () => { closed.forEach((d) => { d.open = false; }); });
}
