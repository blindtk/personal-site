// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Tweens mínimos sobre requestAnimationFrame — o pouco que a animação do
// caminho do pedido (request-path-anim.ts) usava do GSAP, sem a dependência
// (licença "no charge" da GSAP, não OSI — docs/vulnerability-policy.md).
// Anima números, não CSS: quem chama aplica o valor a atributos SVG, que não
// passam pela CSP de estilos. Sem DOM aqui: raf/caf/now são injetáveis para
// testar em Node.

/** Ease-out de potência n: power2.out = easeOut(2), power3.out = easeOut(3). */
export const easeOut = (power) => (t) => 1 - (1 - t) ** power;

/**
 * Interpola de `from` a `to` em `duration` segundos. `onUpdate(v)` corre já
 * com `from` (como o immediateRender do GSAP) e depois a cada frame; o
 * último valor é exatamente `to`. Devolve cancel(): pára sem chamar
 * onComplete.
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
 * Um tween vivo por chave (o killTweensOf do GSAP): começar outro na mesma
 * chave cancela o anterior.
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
