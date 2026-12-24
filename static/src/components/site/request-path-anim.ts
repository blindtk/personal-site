// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Animation of the "Your request, step by step" diagram (RequestPath.astro).
// Lazily imported (import()) and only on desktop, without reduced-motion and
// when the section nears the screen: whoever doesn't get there doesn't
// download this module. Everything that animates is an SVG attribute
// (stroke-dashoffset, cx/cy), which doesn't go through the style CSP — the
// tweens are those in src/scripts/tween.js (requestAnimationFrame), not CSS
// nor WAAPI.
//
// Nothing loops: each step change fires short tweens (≤ 0.6 s) and stops.
// Off screen or with the tab hidden nothing runs (requestAnimationFrame is
// suspended by the browser).
import { createTweens, easeOut } from '../../scripts/tween.js';

export interface PathAnimation {
  go(index: number): void;
}

const DRAW = { duration: 0.6, ease: easeOut(3) }; // strong ease-out, as the motion rules ask
const UNDRAW = { duration: 0.2, ease: easeOut(2) };

export function mountPathAnimation(svg: SVGSVGElement): PathAnimation {
  const beams = [...svg.querySelectorAll<SVGGeometryElement>('[data-beam]')].sort(
    (a, b) => Number(a.dataset.beam) - Number(b.dataset.beam),
  );
  const nodes = [...svg.querySelectorAll<SVGElement>('[data-lit-at]')];
  const packet = svg.querySelector<SVGCircleElement>('[data-packet]');
  const lengths = beams.map((b) => b.getTotalLength());
  // An undrawn trace is pushed past its start by more than its round cap: at
  // exactly its length, the cap still painted a dot at the end of the path.
  const CAP = 6;
  const hidden = lengths.map((l) => l + CAP);
  const tweens = createTweens();

  // Initial state: no step travelled. Without this step (module that didn't
  // load, reduced-motion), the CSS shows the full diagram.
  beams.forEach((b, i) => {
    b.setAttribute('stroke-dasharray', `${lengths[i]} ${lengths[i] + 2 * CAP}`);
    b.setAttribute('stroke-dashoffset', String(hidden[i]));
  });
  svg.classList.add('is-animated');

  let current = -1;

  const setOffset = (b: SVGGeometryElement, v: number) => b.setAttribute('stroke-dashoffset', String(v));
  const offsetOf = (b: SVGGeometryElement) => Number(b.getAttribute('stroke-dashoffset')) || 0;

  function light(k: number) {
    for (const n of nodes) n.classList.toggle('lit', Number(n.dataset.litAt) <= k);
  }

  function travel(k: number) {
    const beam = beams[k];
    if (!packet || !beam || beam.dataset.packet === 'none') return;
    packet.classList.add('on');
    tweens.start('packet', {
      from: 0,
      to: 1,
      ...DRAW,
      onUpdate: (t: number) => {
        const p = beam.getPointAtLength(t * lengths[k]);
        packet.setAttribute('cx', p.x.toFixed(1));
        packet.setAttribute('cy', p.y.toFixed(1));
      },
      onComplete: () => packet.classList.remove('on'),
    });
  }

  return {
    go(k: number) {
      if (k === current) return;
      beams.forEach((b, i) => {
        tweens.kill(b);
        const drawn = i <= k;
        if (i === k && k > current) {
          tweens.start(b, { from: hidden[i], to: 0, ...DRAW, onUpdate: (v: number) => setOffset(b, v) });
        } else if (!drawn && i <= current) {
          tweens.start(b, { from: offsetOf(b), to: hidden[i], ...UNDRAW, onUpdate: (v: number) => setOffset(b, v) });
        } else {
          setOffset(b, drawn ? 0 : hidden[i]);
        }
      });
      light(k);
      if (k > current) travel(k);
      current = k;
    },
  };
}
