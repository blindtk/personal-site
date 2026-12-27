// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// One answer to "may this move?" for every script: no when the system asks
// for reduced motion, and no when the visitor pressed "Stop animations" in
// the footer (public/js/motion.js, which owns the button). Shaped like the
// MediaQueryList it replaces, so a change in either reaches the listeners.
const system = window.matchMedia('(prefers-reduced-motion: reduce)');

// Component scripts can run before motion.js puts the class on <html>.
let chosen = false;
try { chosen = localStorage.getItem('still') === '1'; } catch { /* storage blocked: the default */ }
document.addEventListener('stillchange', () => { chosen = document.documentElement.classList.contains('still'); });

export const reducedMotion = {
  get matches() { return system.matches || chosen; },
  /** @param {'change'} _type @param {() => void} listener */
  addEventListener(_type, listener) {
    system.addEventListener('change', listener);
    document.addEventListener('stillchange', listener);
  },
};
