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
toggle?.addEventListener('click', () => {
  const open = links?.classList.toggle('open');
  toggle.setAttribute('aria-expanded', String(Boolean(open)));
  if (label) label.textContent = open ? toggle.dataset.labelClose : toggle.dataset.labelOpen;
  if (icon) icon.textContent = open ? '×' : '≡';
  // On a phone the menu opens showing the pages of the current section.
  const here = links?.querySelector('.nav-group summary[aria-current]')?.parentElement;
  if (open && here) here.open = true;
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
