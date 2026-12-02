// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// tween.js replaced GSAP in the request-path animation. The bugs that would
// show on screen: a beam left a hair short of fully drawn (last value not
// exactly `to`), a stale tween overwriting a newer one on the same beam
// (killTweensOf), onComplete running after a cancel (the packet dot
// disappearing mid-flight), and the wrong easing curve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easeOut, tween, createTweens } from '../src/scripts/tween.js';

// A manual clock and frame queue: the edge (requestAnimationFrame, the
// clock) is mocked, nothing of this repo is.
function fakeFrames() {
  let t = 0;
  let next = 1;
  const queue = new Map();
  return {
    env: {
      now: () => t,
      raf: (cb) => {
        const id = next++;
        queue.set(id, cb);
        return id;
      },
      caf: (id) => queue.delete(id),
    },
    /** Advance the clock by ms, then run the frames that were queued. */
    step(ms) {
      t += ms;
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb();
    },
    pending: () => queue.size,
  };
}

test('easeOut: GSAP power2.out / power3.out curves at known points', () => {
  assert.equal(easeOut(2)(0), 0);
  assert.equal(easeOut(2)(1), 1);
  assert.equal(easeOut(2)(0.5), 0.75); // 1 - 0.5²
  assert.equal(easeOut(3)(0.5), 0.875); // 1 - 0.5³
  assert.ok(easeOut(3)(0.25) > easeOut(2)(0.25)); // power3 front-loads more
});

test('tween: starts at `from` immediately and ends exactly at `to`', () => {
  const f = fakeFrames();
  const seen = [];
  let completed = 0;
  // 0.7 → 0.1: plain interpolation at t=1 gives 0.09999999999999998
  tween({ from: 0.7, to: 0.1, duration: 0.6, ease: easeOut(3), onUpdate: (v) => seen.push(v), onComplete: () => completed++, ...f.env });
  assert.deepEqual(seen, [0.7]); // immediate render, before any frame
  f.step(300); // halfway in time
  assert.ok(seen.at(-1) > 0.1 && seen.at(-1) < 0.4); // ease-out: past half the distance
  f.step(299); // 1 ms before the end: not done yet
  assert.notEqual(seen.at(-1), 0.1);
  assert.equal(completed, 0);
  f.step(1); // the exact ms the 0.6 s window ends
  assert.equal(seen.at(-1), 0.1); // exactly `to`, not 0.09999999999999998
  assert.equal(completed, 1);
  assert.equal(f.pending(), 0); // no frame keeps running afterwards
});

test('tween: duration 0 completes on the first frame', () => {
  const f = fakeFrames();
  const seen = [];
  let completed = 0;
  tween({ from: 5, to: 9, duration: 0, onUpdate: (v) => seen.push(v), onComplete: () => completed++, ...f.env });
  f.step(0);
  assert.deepEqual(seen, [5, 9]);
  assert.equal(completed, 1);
});

test('tween: cancel stops updates and never calls onComplete', () => {
  const f = fakeFrames();
  const seen = [];
  let completed = 0;
  const cancel = tween({ from: 0, to: 1, duration: 0.2, onUpdate: (v) => seen.push(v), onComplete: () => completed++, ...f.env });
  f.step(50);
  cancel();
  const count = seen.length;
  f.step(500);
  assert.equal(seen.length, count);
  assert.equal(completed, 0);
  assert.equal(f.pending(), 0);
});

test('createTweens: a new tween on the same key replaces the old one', () => {
  const f = fakeFrames();
  const tweens = createTweens(f.env);
  const a = [];
  const b = [];
  let aDone = 0;
  tweens.start('beam', { from: 0, to: 100, duration: 0.6, onUpdate: (v) => a.push(v), onComplete: () => aDone++ });
  f.step(100);
  tweens.start('beam', { from: 50, to: 0, duration: 0.2, onUpdate: (v) => b.push(v) });
  const aCount = a.length;
  f.step(1000);
  assert.equal(a.length, aCount); // the old tween never wrote again
  assert.equal(aDone, 0);
  assert.equal(b.at(-1), 0);
  assert.equal(tweens.size(), 0); // finished tweens leave the registry
});

test('createTweens: kill on an idle key is a no-op, other keys keep running', () => {
  const f = fakeFrames();
  const tweens = createTweens(f.env);
  const seen = [];
  tweens.kill('nothing');
  tweens.start('packet', { from: 0, to: 1, duration: 0.1, onUpdate: (v) => seen.push(v) });
  tweens.kill('other');
  f.step(100);
  assert.equal(seen.at(-1), 1);
});
