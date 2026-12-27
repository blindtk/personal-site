// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// A static file served as is (outside the Astro/Vite pipeline): it is part
// of every page, so it lives in /js/ instead of being hoisted in a component
// — that avoids it being merged with each page's specific script into a
// single inline block (that is what made script-src grow per page).
const toggle = document.querySelector('.nav-toggle');
const links = document.getElementById('nav-links');
const label = toggle?.querySelector('.nav-toggle-label');
const icon = toggle?.querySelector('.nav-toggle-icon');
function setMenu(open) {
  links?.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
  if (label) label.textContent = open ? toggle.dataset.labelClose : toggle.dataset.labelOpen;
  if (icon) icon.textContent = open ? '×' : '≡';
}
toggle?.addEventListener('click', () => {
  const open = !links?.classList.contains('open');
  setMenu(open);
  // On a phone the menu opens showing the pages of the current section.
  const here = links?.querySelector('.nav-group summary[aria-current]')?.parentElement;
  if (open && here) here.open = true;
});
// Escape closes the phone menu; inside an open section it closes the section
// first (the handler below marks the event as used).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !links?.classList.contains('open')) return;
  setMenu(false);
  toggle.focus();
});

// Back must not bring the page with its menu still open.
window.addEventListener('pagehide', () => {
  if (toggle) setMenu(false);
  document.querySelectorAll('.nav-group details').forEach((d) => { d.open = false; });
});

// The language switch keeps the place on the page: a link to one incident or
// one guide entry opens the same entry in the other language. An id that the
// other page does not have is harmless (it opens at the top).
document.querySelector('.lang-switch')?.addEventListener('click', (e) => {
  // Filters travel too: their values are the same in both languages.
  e.currentTarget.search = location.search;
  e.currentTarget.hash = location.hash;
});

// Closes a section's menu on an outside click (the native <details>
// only closes on another click on the <summary>) or with Escape from inside
// it — the native <details> doesn't handle Escape on its own either, and
// without this a keyboard user can only close it by tabbing back to the
// summary.
document.querySelectorAll('.nav-group details').forEach((d) => {
  document.addEventListener('click', (e) => {
    if (d.open && !d.contains(e.target) && !toggle?.contains(e.target)) d.open = false;
  });
  d.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && d.open) {
      e.preventDefault();
      d.open = false;
      d.querySelector('summary')?.focus();
    }
  });
});

// Horizontal scrolling with the arrow keys in the .table-scroll containers
// (CSP Lint, CT watch, Cloudflare, email header delivery chain/summary): they
// have tabindex="0" to be reachable by tab, but the keyboard arrows don't
// scroll overflow:auto by default in every browser — without this, they'd be
// focusable but useless.
document.querySelectorAll('.table-scroll[tabindex]').forEach((el) => {
  el.addEventListener('keydown', (e) => {
    const step = 80;
    if (e.key === 'ArrowRight') { el.scrollLeft += step; e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { el.scrollLeft -= step; e.preventDefault(); }
    else if (e.key === 'Home') { el.scrollLeft = 0; e.preventDefault(); }
    else if (e.key === 'End') { el.scrollLeft = el.scrollWidth; e.preventDefault(); }
  });
});
