// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Minimal tweens over requestAnimationFrame — the little the request path
// animation (request-path-anim.ts) used from GSAP, without the dependency
// (GSAP's "no charge" licence, not OSI — docs/vulnerability-policy.md).
// Animates numbers, not CSS: the caller applies the value to SVG
// attributes, which don't go through the style CSP. No DOM here:
// raf/caf/now are injectable for testing in Node.

/** Power-n ease-out: power2.out = easeOut(2), power3.out = easeOut(3). */
export const easeOut = (power) => (t) => 1 - (1 - t) ** power;

/**
 * Interpolates from `from` to `to` over `duration` seconds. `onUpdate(v)`
 * runs immediately with `from` (like GSAP's immediateRender) and then every
 * frame; the last value is exactly `to`. Returns cancel(): stops without
 * calling onComplete.
 */
export function tween({
  from,
  to,
  duration,
  ease = (t) => t,
  onUpdate,
  onComplete,
  raf = (cb) => globalThis.requestAnimationFrame(cb),
  caf = (id) => globalThis.cancelAnimationFrame(id),
  now = () => globalThis.performance.now(),
}) {
  const start = now();
  const ms = Math.max(0, duration * 1000);
  let id = 0;
  let done = false;
  onUpdate(from);
  const frame = () => {
    if (done) return;
    const t = ms === 0 ? 1 : Math.min(1, (now() - start) / ms);
    onUpdate(t === 1 ? to : from + (to - from) * ease(t));
    if (t < 1) {
      id = raf(frame);
    } else {
      done = true;
      onComplete?.();
    }
  };
  id = raf(frame);
  return () => {
    if (done) return;
    done = true;
    caf(id);
  };
}

/**
 * One live tween per key (GSAP's killTweensOf): starting another on the same
 * key cancels the previous one.
 */
export function createTweens(env = {}) {
  const live = new Map();
  const kill = (key) => {
    live.get(key)?.();
    live.delete(key);
  };
  return {
    kill,
    start(key, opts) {
      kill(key);
      const cancel = tween({
        ...env,
        ...opts,
        onComplete: () => {
          live.delete(key);
          opts.onComplete?.();
        },
      });
      live.set(key, cancel);
    },
    size: () => live.size,
  };
}
