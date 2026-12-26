// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Keeps the hero's scene within what the visitor's machine can draw — pure
// logic, no DOM. It looks at the time between frames in blocks and answers
// what to do: nothing, draw fewer pixels, or give up and leave the picture.

export const BLOCK = 45;
/** Slower than this (≈ 45 fps) is worth fewer pixels. */
export const SLOW_MS = 22;
/** Slower than this even with the fewest pixels is not worth showing. */
export const GIVE_UP_MS = 55;
export const SCALES = Object.freeze([1, 0.8, 0.64, 0.5]);

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/**
 * `tick(ms)` returns null, `{ scale }` or `{ stop: true }`. A step down that
 * does not make it at least 12 % faster is undone and is the last one: the
 * limit is then the screen (a 30 Hz power-saving mode) and not the pixels.
 */
export function createGovernor() {
  let times = [];
  let level = 0;
  let before = null;
  let settled = false;
  return {
    /** After a pause the next interval is not a frame's. */
    reset() { times = []; },
    tick(ms) {
      if (!(ms > 0) || ms > 1000) return null;
      times.push(ms);
      if (times.length < BLOCK) return null;
      const m = median(times);
      times = [];
      if (m > GIVE_UP_MS && (settled || level === SCALES.length - 1)) return { stop: true };
      if (settled) return null;
      if (before !== null && m > before * 0.88 && m <= GIVE_UP_MS) {
        settled = true;
        level -= 1;
        return { scale: SCALES[level] };
      }
      if (m > SLOW_MS && level < SCALES.length - 1) {
        before = m;
        level += 1;
        return { scale: SCALES[level] };
      }
      settled = m <= SLOW_MS;
      before = null;
      return null;
    },
  };
}
