// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Motion shared by every page (a static file, like nav.js): blocks rise as
// they come into view, a light runs along each section's rule, and cards
// light up under the pointer. WAAPI and CSSOM only, so the CSP stays as it is.
//
// Nothing depends on it to be seen: without this script, with reduced motion
// or on paper, the page is complete. A block is only hidden in the moment
// between being just below the screen and entering it.
(() => {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (still.matches || !('IntersectionObserver' in window) || !Element.prototype.animate) return;

  const BLOCKS = [
    'main > section > .section-title', 'main .prose-section', 'main .scene-lead', 'main .scene-box',
    'main .grid > *', 'main .proj-index > li', 'main .tool-tiles > a', 'main .also > li',
    'main .proof-cell', 'main .stats > *', 'main .journey > .stop > span', 'main .facts > *',
    'main table tbody > tr', 'main .widget',
  ].join(',');
  const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';
  const all = [...document.querySelectorAll(BLOCKS)].filter((el) => !el.closest('[hidden], .site-nav, .boot, [data-no-motion]'));
  // Outermost only: a card inside an animated block moves with it. Long
  // tables stay still: data is for reading.
  const set = new Set(all);
  const blocks = all.filter((el) => {
    for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
    return !(el.tagName === 'TR' && el.parentElement.children.length > 14);
  });

  const reveals = new WeakMap();
  const show = (el, delay) => {
    near.unobserve(el);
    enter.unobserve(el);
    // Reached in one jump, it was never hidden: hiding it now would be a flash.
    if (!el.classList.contains('rv')) return;
    el.classList.remove('rv');
    reveals.set(el, el.animate(
      [{ opacity: 0, translate: '0 26px' }, { opacity: 1, translate: '0 0' }],
      { duration: 760, delay, easing: EASE, fill: 'backwards' },
    ));
    if (el.classList.contains('section-title')) {
      el.classList.add('sweep');
      el.addEventListener('animationend', () => el.classList.remove('sweep'), { once: true });
    }
  };
  // Hidden only when it is about to come in…
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting && e.boundingClientRect.top > window.innerHeight && !e.target.contains(document.activeElement)) e.target.classList.add('rv');
  }, { rootMargin: '0px 0px 45% 0px' });
  // …and shown as it does; the ones that come in together follow each other.
  const enter = new IntersectionObserver((entries) => {
    let i = 0;
    for (const e of entries.sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top || a.boundingClientRect.left - b.boundingClientRect.left)) {
      if (!e.isIntersecting) continue;
      show(e.target, Math.min(i, 7) * 65);
      i += 1;
    }
  }, { rootMargin: '0px 0px -7% 0px' });
  const start = () => {
    for (const el of blocks) {
      // What is on screen when the page opens stays as it is.
      if (el.getBoundingClientRect().top < window.innerHeight) continue;
      near.observe(el);
      enter.observe(el);
    }
  };
  requestAnimationFrame(start);

  const all_ = () => document.querySelectorAll('.rv').forEach((el) => el.classList.remove('rv'));
  window.addEventListener('beforeprint', () => { near.disconnect(); enter.disconnect(); all_(); });
  still.addEventListener('change', () => { near.disconnect(); enter.disconnect(); all_(); });
  // Keyboard focus never lands on something that cannot be seen.
  document.addEventListener('focusin', (e) => {
    const el = blocks.find((b) => b.contains(e.target));
    if (!el) return;
    near.unobserve(el);
    enter.unobserve(el);
    el.classList.remove('rv');
    reveals.get(el)?.cancel(); // still waiting for its turn, it would be invisible
  });

  // ---- The light under the pointer.
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest?.('.card, .tool-tiles > a, .proof-cell');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    }, { passive: true });
  }
})();
