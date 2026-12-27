// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
import { reducedMotion } from '../../scripts/reduced-motion.js';

// Motion shared by the two games. Everything here is decoration on top of a
// result already written on the page: with reduced motion nothing runs, and
// no caller waits for an animation to finish.

const calm = reducedMotion;

/**
 * The screen just changed under the pointer: the second half of a double
 * click must not press whatever took the button's place. Only the same spot is
 * covered, and only inside the game: a click elsewhere, or from the keyboard (detail 0), is deliberate.
 */
export function ignoreDoubleClick(area: HTMLElement, first: MouseEvent, ms = 400) {
  const stop = (e: MouseEvent) => {
    if (e.detail === 0 || Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > 24) return;
    e.preventDefault();
    e.stopPropagation();
  };
  area.addEventListener('click', stop, true);
  setTimeout(() => area.removeEventListener('click', stop, true), ms);
}

export const still = () => calm.matches;

export function fx(node: Element | null | undefined, frames: Keyframe[], opts: KeyframeAnimationOptions) {
  if (!node || calm.matches) return null;
  return node.animate(frames, { easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'backwards', ...opts });
}

export const shake = (node: Element, delay = 0) =>
  fx(
    node,
    [0, -9, 8, -6, 4, 0].map((x) => ({ transform: `translateX(${x}px)` })),
    { duration: 380, delay, easing: 'linear', composite: 'add' },
  );

export const pop = (node: Element, delay = 0) =>
  fx(node, [{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1.18)', opacity: 1, offset: 0.6 }, { transform: 'none' }], {
    duration: 340,
    delay,
  });

/** Counts up to `to`; the final text is what `write` gets last, always. */
export function countUp(to: number, write: (n: number) => void) {
  if (calm.matches || to <= 0) {
    write(to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const p = calm.matches ? 1 : Math.min(1, (now - start) / 900);
    write(Math.round(to * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  write(0);
  requestAnimationFrame(step);
}
