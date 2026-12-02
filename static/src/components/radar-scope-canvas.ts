// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Radar em varrimento (RadarPage): desenho em canvas 2D do que
// scripts/radar-scope.js posiciona. Importado com import() depois de os
// dados chegarem. Cores das variáveis CSS. O varrimento (uma volta em 6 s)
// só corre no ecrã, com a aba visível e sem prefers-reduced-motion; parado,
// os pontos ficam todos acesos. Passar por cima mostra o item; clicar abre-o.
import { scopeBlips, nearestBlip } from '../scripts/radar-scope.js';

type Item = { title: string; url: string; date: Date; source: string; type: 'alert' | 'news' };
type Source = { name: string; type: 'alert' | 'news' };

const TAU = Math.PI * 2;
const PERIOD = 6000;

export function mountScope(
  figure: HTMLElement,
  data: { items: Item[]; sources: Source[] },
  opts: { fmtDate: (d: Date) => string; still: () => boolean; ringLabels: string[] },
) {
  const canvas = figure.querySelector('canvas')!;
  const tip = figure.querySelector<HTMLElement>('.rs-tip')!;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const color = { bg: v('--bg'), ring: v('--border'), ringStrong: v('--border-strong'), label: v('--muted'), alert: v('--accent-2'), news: v('--accent'), sweep: v('--accent') };

  type Blip = { x: number; y: number; r: number; angle: number; ageDays: number; item: Item };
  const { sectors, blips } = scopeBlips(data.items, data.sources, Date.now(), { days: 30 }) as {
    sectors: { name: string; type: string; start: number; end: number }[];
    blips: Blip[];
  };
  let size = 0;
  let R = 0;
  const base = document.createElement('canvas');
  const bctx = base.getContext('2d')!;
  let dpr = 1;

  function drawBase() {
    base.width = canvas.width;
    base.height = canvas.height;
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    bctx.clearRect(0, 0, size, size);
    bctx.lineWidth = 1;
    // Anéis de idade: 7,5 / 15 / 22,5 / 30 dias (mais o centro, "agora").
    for (let k = 1; k <= 4; k++) {
      const r = R * (0.1 + 0.85 * (k / 4));
      bctx.beginPath();
      bctx.arc(c, c, r, 0, TAU);
      bctx.strokeStyle = k === 4 ? color.ringStrong : color.ring;
      bctx.stroke();
      bctx.fillStyle = color.label;
      bctx.font = '10px ui-monospace, monospace';
      bctx.fillText(opts.ringLabels[k - 1] ?? '', c + 4, c - r + 12);
    }
    // Setores (uma linha por fronteira) e o nome de cada fonte na borda.
    for (const s of sectors) {
      bctx.beginPath();
      bctx.moveTo(c, c);
      bctx.lineTo(c + R * Math.sin(s.start), c - R * Math.cos(s.start));
      bctx.strokeStyle = color.ring;
      bctx.stroke();
      // Nome da fonte fora do disco, centrado no meio do setor e sempre
      // dentro do canvas (os nomes longos nas laterais ficavam cortados).
      const mid = (s.start + s.end) / 2;
      bctx.fillStyle = s.type === 'alert' ? color.alert : color.news;
      bctx.font = '11px ui-monospace, monospace';
      bctx.textBaseline = 'middle';
      const w = bctx.measureText(s.name).width;
      const lx = c + (R + 16) * Math.sin(mid) - w / 2;
      const ly = c - (R + 16) * Math.cos(mid);
      bctx.fillText(s.name, Math.min(Math.max(2, lx), size - w - 2), Math.min(Math.max(8, ly), size - 8));
      bctx.textBaseline = 'alphabetic';
    }
  }

  const px = (b: { x: number; y: number }) => [size / 2 + b.x * R, size / 2 + b.y * R];
  let sweep = 0;
  let hover: Blip | null = null;

  function draw() {
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    ctx!.drawImage(base, 0, 0);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    const moving = !opts.still();
    if (moving && 'createConicGradient' in ctx!) {
      // Rasto do varrimento: um leque que esmorece atrás do braço.
      const g = ctx!.createConicGradient(sweep - Math.PI / 2 - 0.9, c, c);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.9 / TAU, `${color.sweep}33`);
      g.addColorStop(0.9 / TAU + 0.0001, 'rgba(0,0,0,0)');
      ctx!.fillStyle = g;
      ctx!.beginPath();
      ctx!.arc(c, c, R, 0, TAU);
      ctx!.fill();
      ctx!.beginPath();
      ctx!.moveTo(c, c);
      ctx!.lineTo(c + R * Math.sin(sweep), c - R * Math.cos(sweep));
      ctx!.strokeStyle = color.sweep;
      ctx!.lineWidth = 1.5;
      ctx!.stroke();
    }
    for (const b of blips) {
      // Aceso quando o braço passa, esmorece ao longo de ~70% da volta.
      const behind = (((sweep - b.angle) % TAU) + TAU) % TAU;
      const glow = moving ? Math.max(0, 1 - behind / (TAU * 0.7)) : 1;
      const [x, y] = px(b);
      ctx!.globalAlpha = 0.3 + 0.7 * glow;
      ctx!.fillStyle = b.item.type === 'alert' ? color.alert : color.news;
      ctx!.beginPath();
      ctx!.arc(x, y, b === hover ? 5.5 : 3.5, 0, TAU);
      ctx!.fill();
    }
    ctx!.globalAlpha = 1;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = Math.min(figure.clientWidth, 560);
    R = size / 2 - 46;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    drawBase();
    draw();
  }

  let raf = 0;
  let last = 0;
  let onScreen = false;
  const running = () => onScreen && !document.hidden && !opts.still();
  function frame(t: number) {
    raf = 0;
    const dt = last ? Math.min(100, t - last) : 0;
    last = t;
    sweep = (sweep + (dt / PERIOD) * TAU) % TAU;
    draw();
    schedule();
  }
  function schedule() {
    if (running() && !raf) raf = requestAnimationFrame(frame);
    if (!running()) { last = 0; draw(); }
  }
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; schedule(); }).observe(canvas);
  document.addEventListener('visibilitychange', schedule);
  new ResizeObserver(resize).observe(figure);

  // Passar por cima: o item mais perto (até 12 px) num balão; clicar abre-o.
  function pick(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - size / 2) / R;
    const y = (e.clientY - rect.top - size / 2) / R;
    return nearestBlip(blips, x, y, 12 / R) as Blip | null;
  }
  canvas.addEventListener('pointermove', (e) => {
    const b = pick(e);
    if (b !== hover) { hover = b; if (!running()) draw(); }
    canvas.style.cursor = b ? 'pointer' : 'default';
    if (!b) { tip.hidden = true; return; }
    tip.textContent = `${b.item.title} — ${b.item.source} · ${opts.fmtDate(b.item.date)}`;
    tip.hidden = false;
    const [x, y] = px(b);
    tip.style.left = `${Math.min(Math.max(8, x - 120), size - 248)}px`;
    tip.style.top = `${y + 12}px`;
  });
  canvas.addEventListener('pointerleave', () => { hover = null; tip.hidden = true; if (!running()) draw(); });
  canvas.addEventListener('click', (e) => {
    const b = pick(e as PointerEvent);
    if (b) window.open(b.item.url, '_blank', 'noopener,noreferrer');
  });

  resize();
  return { count: blips.length };
}
