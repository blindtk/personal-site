// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Sweeping radar (RadarPage): 2D canvas drawing of what
// scripts/radar-scope.js positions. Imported with import() after the data
// arrives. Colours from the CSS variables. The sweep (one turn in 6 s) only
// runs on screen, with the tab visible and without prefers-reduced-motion;
// when stopped, all the dots stay lit. Hovering shows the item and a click
// opens it; a finger reads with the first tap and opens with the second.
import { reducedMotion } from '../scripts/reduced-motion.js';
import { scopeBlips, nearestBlip, ageRadius } from '../scripts/radar-scope.js';

type Item = { title: string; url: string; date: Date; source: string; type: 'alert' | 'news' };
type Source = { name: string; type: 'alert' | 'news'; ok?: boolean };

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
    // Age rings (plus the centre, "now"); ringLabels names the same days.
    for (const [k, days] of [1, 7, 14, 30].entries()) {
      const r = R * ageRadius(days);
      bctx.beginPath();
      bctx.arc(c, c, r, 0, TAU);
      bctx.strokeStyle = days === 30 ? color.ringStrong : color.ring;
      bctx.stroke();
      bctx.fillStyle = color.label;
      bctx.font = '11px ui-monospace, monospace';
      bctx.fillText(opts.ringLabels[k] ?? '', c + 4, c - r + 12);
    }
    // Sectors (one line per boundary) and each source's name on the edge.
    for (const s of sectors) {
      bctx.beginPath();
      bctx.moveTo(c, c);
      bctx.lineTo(c + R * Math.sin(s.start), c - R * Math.cos(s.start));
      bctx.strokeStyle = color.ring;
      bctx.stroke();
      // Source name outside the disc, centred on the middle of the sector
      // and always inside the canvas (long names on the sides got cut off).
      // A source that is down looks like a quiet one: its name says which.
      const down = data.sources.some((x) => x.name === s.name && x.ok === false);
      const name = down ? `▲ ${s.name}` : s.name;
      const mid = (s.start + s.end) / 2;
      bctx.fillStyle = down ? color.label : s.type === 'alert' ? color.alert : color.news;
      bctx.font = '12px ui-monospace, monospace';
      bctx.textBaseline = 'middle';
      const w = bctx.measureText(name).width;
      const lx = c + (R + 16) * Math.sin(mid) - w / 2;
      const ly = c - (R + 16) * Math.cos(mid);
      const tx = Math.min(Math.max(2, lx), size - w - 2);
      const ty = Math.min(Math.max(8, ly), size - 8);
      // Outlined in the background: on a phone the side names cross the rim.
      bctx.lineWidth = 4;
      bctx.strokeStyle = color.bg;
      bctx.strokeText(name, tx, ty);
      bctx.fillText(name, tx, ty);
      bctx.lineWidth = 1;
      bctx.textBaseline = 'alphabetic';
    }
  }

  const px = (b: { x: number; y: number }) => [size / 2 + b.x * R, size / 2 + b.y * R];
  let sweep = 0;
  let hover: Blip | null = null;
  let only = 'all'; // the tab open below: the other dots step back

  function draw() {
    ctx!.setTransform(1, 0, 0, 1, 0, 0);
    ctx!.clearRect(0, 0, canvas.width, canvas.height);
    ctx!.drawImage(base, 0, 0);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = size / 2;
    const moving = !opts.still();
    if (moving && 'createConicGradient' in ctx!) {
      // Sweep trail: a fan that fades behind the arm.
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
      // Lit when the arm passes, fades over ~70% of the turn.
      const behind = (((sweep - b.angle) % TAU) + TAU) % TAU;
      const glow = moving ? Math.max(0, 1 - behind / (TAU * 0.7)) : 1;
      const [x, y] = px(b);
      const out = only !== 'all' && b.item.type !== only;
      ctx!.globalAlpha = out ? 0.08 : b === hover ? 1 : 0.3 + 0.7 * glow;
      ctx!.fillStyle = b.item.type === 'alert' ? color.alert : color.news;
      ctx!.beginPath();
      ctx!.arc(x, y, b === hover ? 5.5 : 3.5, 0, TAU);
      ctx!.fill();
      if (b === hover) {
        ctx!.beginPath();
        ctx!.arc(x, y, 13, 0, TAU);
        ctx!.strokeStyle = ctx!.fillStyle;
        ctx!.lineWidth = 2;
        ctx!.stroke();
      }
    }
    ctx!.globalAlpha = 1;
  }

  function resize() {
    if (figure.clientWidth < 120) return; // not laid out yet: no room for a radius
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
  reducedMotion.addEventListener('change', schedule);
  new ResizeObserver(resize).observe(figure);

  // The nearest item in a tooltip: within 12 px of a mouse, 22 of a finger.
  function pick(e: MouseEvent, max = 12) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - size / 2) / R;
    const y = (e.clientY - rect.top - size / 2) / R;
    return nearestBlip(only === 'all' ? blips : blips.filter((b) => b.item.type === only), x, y, max / R) as Blip | null;
  }
  function read(b: Blip | null) {
    if (b !== hover) { hover = b; if (!running()) draw(); }
    if (!b) { tip.hidden = true; return; }
    tip.textContent = `${b.item.title} — ${b.item.source} · ${opts.fmtDate(b.item.date)}`;
    tip.hidden = false;
    const [x, y] = px(b);
    // The canvas is centred in a wider figure, which is what the tip measures from.
    tip.style.left = `${canvas.offsetLeft + Math.min(Math.max(8, x - 120), size - 248)}px`;
    tip.style.top = `${canvas.offsetTop + (y > size / 2 ? y - tip.offsetHeight - 16 : y + 16)}px`;
  }
  let touch = false;
  let tapped: Blip | null = null;
  canvas.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const b = pick(e);
    canvas.style.cursor = b ? 'pointer' : 'default';
    read(b);
  });
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType !== 'touch') read(null); });
  canvas.addEventListener('click', (e) => {
    const b = pick(e, touch ? 22 : 12);
    if (touch) {
      const again = b !== null && b === tapped;
      tapped = b;
      read(b);
      if (!again) return;
    }
    if (b) window.open(b.item.url, '_blank', 'noopener,noreferrer');
  });

  resize();
  return {
    count: blips.length,
    setType(type: string) { only = type; read(null); if (!running()) draw(); },
    /** Rings the dot of a headline of the list; null clears it. */
    highlight(url: string | null) {
      tip.hidden = true; // it speaks of the dot under the pointer, not of this one
      tapped = null;
      hover = url === null ? null : (blips.find((b) => b.item.url === url) ?? null);
      if (!running()) draw();
    },
  };
}
