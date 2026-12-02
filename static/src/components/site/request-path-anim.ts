// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Animação do diagrama de "O teu pedido, etapa a etapa" (RequestPath.astro).
// Importado de forma lazy (import()) e só em desktop, sem reduced-motion e
// quando a secção se aproxima do ecrã: quem não chega lá não descarrega
// este módulo. Tudo o que anima são atributos SVG (stroke-dashoffset,
// cx/cy), que não passam pela CSP de estilos — os tweens são os de
// src/scripts/tween.js (requestAnimationFrame), não CSS nem WAAPI.
//
// Não há nada em ciclo: cada mudança de etapa dispara tweens curtos (≤ 0,6 s)
// e pára. Fora do ecrã ou com a aba escondida não corre nada
// (requestAnimationFrame é suspenso pelo browser).
import { createTweens, easeOut } from '../../scripts/tween.js';

export interface PathAnimation {
  go(index: number): void;
}

const DRAW = { duration: 0.6, ease: easeOut(3) }; // ease-out forte, como as regras de movimento pedem
const UNDRAW = { duration: 0.2, ease: easeOut(2) };

export function mountPathAnimation(svg: SVGSVGElement): PathAnimation {
  const beams = [...svg.querySelectorAll<SVGGeometryElement>('[data-beam]')].sort(
    (a, b) => Number(a.dataset.beam) - Number(b.dataset.beam),
  );
  const nodes = [...svg.querySelectorAll<SVGElement>('[data-lit-at]')];
  const packet = svg.querySelector<SVGCircleElement>('[data-packet]');
  const lengths = beams.map((b) => b.getTotalLength());
  const tweens = createTweens();

  // Estado inicial: nenhuma etapa percorrida. Sem este passo (módulo que não
  // carregou, reduced-motion), o CSS mostra o diagrama completo.
  beams.forEach((b, i) => {
    b.setAttribute('stroke-dasharray', `${lengths[i]} ${lengths[i]}`);
    b.setAttribute('stroke-dashoffset', String(lengths[i]));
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
          tweens.start(b, { from: lengths[i], to: 0, ...DRAW, onUpdate: (v: number) => setOffset(b, v) });
        } else if (!drawn && i <= current) {
          tweens.start(b, { from: offsetOf(b), to: lengths[i], ...UNDRAW, onUpdate: (v: number) => setOffset(b, v) });
        } else {
          setOffset(b, drawn ? 0 : lengths[i]);
        }
      });
      light(k);
      if (k > current) travel(k);
      current = k;
    },
  };
}
