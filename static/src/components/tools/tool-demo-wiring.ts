// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT
// Each tile runs its demo once: when it scrolls into view, one after the
// other, or straight away on hover or focus. The module with the tools' logic is only
// downloaded on the first demo.
import { reducedMotion } from '../../scripts/reduced-motion.js';
export function wireToolDemos(root: HTMLElement | null) {
  if (!root) return;
  const words = JSON.parse(root.dataset.words ?? '{}');
  const csp = root.dataset.csp ?? '';
  const still = reducedMotion;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const done = new Set<string>();
  async function run(tile: HTMLElement) {
    const out = tile.querySelector<HTMLElement>('[data-demo]');
    const slug = out?.dataset.demo;
    // No offsetParent: the demo is hidden (Home on a phone), so nothing to download.
    if (!out?.offsetParent || !slug || done.has(slug)) return;
    done.add(slug);
    try {
      const { demoLines } = await import('../../scripts/tool-demos.js');
      const lines = await demoLines(slug, { csp, languages: [...navigator.languages], words });
      if (!lines) return;
      const els = lines.map((l: { text: string; tone: string }) => {
        const e = document.createElement('span');
        e.className = `l ${l.tone}`;
        e.textContent = (l.tone === 'in' ? '$ ' : '→ ') + l.text;
        return e;
      });
      out.replaceChildren(...els);
      if (!still.matches) {
        els.forEach((e: HTMLElement, i: number) => e.animate(
          [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }],
          { duration: 200, delay: i * 140, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' },
        ));
      }
    } catch {
      done.delete(slug);
    }
  }
  const tiles = [...root.querySelectorAll<HTMLElement>('a')];
  if (fine.matches) {
    for (const tile of tiles) {
      let timer = 0;
      const start = () => { timer = window.setTimeout(() => run(tile), 120); };
      const stop = () => window.clearTimeout(timer);
      tile.addEventListener('mouseenter', start);
      tile.addEventListener('mouseleave', stop);
      tile.addEventListener('focusin', () => run(tile));
    }
  }
  let turn = 0;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      const tile = e.target as HTMLElement;
      const wait = still.matches ? 0 : 250 + 130 * (turn++ % tiles.length);
      window.setTimeout(() => run(tile), wait);
    }
  }, { threshold: 0.6 });
  for (const tile of tiles) io.observe(tile);
}
