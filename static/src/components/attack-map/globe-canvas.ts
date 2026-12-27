// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Drawing of the attack globe on a 2D canvas — only the DOM wiring; the
// maths (projection, arcs, thickness) is in scripts/attack-globe.js.
// Turns by dragging and with the arrow keys. Lazily imported by AttackMapPage (import() when the canvas nears the
// screen), so this module and the geographic JSON sit in a chunk only this
// page downloads.
import geo from '../../data/attack-map-geo.json';
import {
  landDots, toVec, rotate, isHidden, arcPoints, sqrtScale, globeShapes, bubbleShapes,
} from '../../scripts/attack-globe.js';

type Vec = [number, number, number];
type Pair = [string, string, number];

/**
 * What to draw: `pairs` (Radar: origin → target arcs, world) or
 * `countries` (this site's firewall: bubbles on the origin countries).
 */
export interface GlobeData {
  pairs?: Pair[];
  countries?: { country: string; action: string; count: number; total?: number }[];
}

const DEG = Math.PI / 180;
const SPIN = 0.00012; // rad/ms — one turn in ~50 s
const ARC_SEGMENTS = 40;

export interface GlobeController {
  setPlaying(playing: boolean): void;
  destroy(): void;
}

export function mountGlobe(canvas: HTMLCanvasElement, data: GlobeData, { playing: initial }: { playing: boolean }): GlobeController | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Colours from the CSS variables (global.css), never literals.
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  const color = {
    sphere: v('--bg-raise'),
    rim: v('--border-strong'),
    land: v('--faint'),
    bg: v('--bg'),
    text: v('--text'),
    origin: v('--accent-2'),
    target: v('--accent'),
    // bubbles: the same colour reading as the Cloudflare page
    blocked: v('--danger'),
    challenged: v('--accent-2'),
    allowed: v('--accent'),
  };

  const land = landDots(geo).map(([lat, lon]: number[]) => toVec(lat, lon) as Vec);
  const pairs = data.pairs ?? [];
  const { arcs, rings } = globeShapes(pairs, geo.centroids);
  const maxPct = pairs.reduce((m, p) => Math.max(m, p[2]), 0);
  const lineWidth = (pct: number) => sqrtScale(pct, maxPct, { min: 0.75, max: 5 });
  const arcGeo = arcs
    .map((a) => ({
      pts: arcPoints(a.from, a.to, ARC_SEGMENTS) as Vec[],
      width: lineWidth(a.pct),
      // each arc's own phase, so the "comets" don't move in unison
      phase: (a.pct * 7.31) % 1,
    }))
    .filter((a) => a.pts.length > 0);
  const ringGeo = rings.map((r) => ({ at: toVec(r.at[0], r.at[1]) as Vec, width: lineWidth(r.pct) }));
  const bubbles = bubbleShapes(data.countries ?? [], geo.centroids);
  const maxCount = bubbles.reduce((m, b) => Math.max(m, b.count), 0);
  // Radius as a fraction of the globe's radius, to scale with the canvas.
  const bubbleGeo = bubbles.map((b) => ({
    at: toVec(b.at[0], b.at[1]) as Vec,
    r: sqrtScale(b.count, maxCount, { min: 0.015, max: 0.09 }),
    label: `${b.code} ${new Intl.NumberFormat(document.documentElement.lang).format(b.count)}`,
    fill: color[b.cls as 'blocked' | 'challenged' | 'allowed'] ?? color.allowed,
  }));

  const bubblesBySize = [...bubbleGeo].sort((a, b) => b.r - a.r);

  // Margin for the arcs that rise above the surface (up to ~1.4 radii);
  // bubbles stay on it, so that globe can be larger.
  const radius = () => size / (arcGeo.length > 0 ? 2.7 : 2.24);
  const mono = getComputedStyle(document.body).getPropertyValue('--mono') || 'monospace';

  // Initial view: North Atlantic at the centre (the Americas, Europe and Africa in view).
  let phi = 30 * DEG;
  let theta = 25 * DEG;
  let playing = initial;
  let size = 0;
  let last = 0;
  let clock = 0;
  let raf = 0;
  let onScreen = true;
  let drag: { x: number; y: number } | null = null;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    size = canvas.clientWidth;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    if (!size) return;
    const c = ctx!;
    const cx = size / 2;
    const cy = size / 2;
    const R = radius();
    const px = (p: Vec): [number, number] => [cx + p[0] * R, cy - p[1] * R];
    c.clearRect(0, 0, size, size);

    // The air around it: a thin light that fades outwards.
    const air = c.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.11);
    air.addColorStop(0, color.target);
    air.addColorStop(1, 'transparent');
    c.globalAlpha = 0.2;
    c.fillStyle = air;
    c.beginPath();
    c.arc(cx, cy, R * 1.11, 0, Math.PI * 2);
    c.fill();
    c.globalAlpha = 1;

    c.beginPath();
    c.arc(cx, cy, R, 0, Math.PI * 2);
    c.fillStyle = color.sphere;
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = color.rim;
    c.stroke();

    c.fillStyle = color.land;
    const dot = Math.max(1, R / 130);
    for (const d of land) {
      const p = rotate(d, phi, theta) as Vec;
      if (p[2] <= 0) continue;
      const [x, y] = px(p);
      c.globalAlpha = 0.35 + 0.65 * p[2];
      c.fillRect(x - dot / 2, y - dot / 2, dot, dot);
    }
    c.globalAlpha = 1;

    const marker = (p: Vec, fill: string, r: number) => {
      if (p[2] <= 0) return;
      const [x, y] = px(p);
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = fill;
      c.fill();
    };

    c.lineCap = 'round';
    for (const a of arcGeo) {
      const pts = a.pts.map((p) => rotate(p, phi, theta) as Vec);
      const [x0, y0] = px(pts[0]);
      const [x1, y1] = px(pts[pts.length - 1]);
      const grad = c.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, color.origin);
      grad.addColorStop(1, color.target);
      c.strokeStyle = grad;
      c.lineWidth = a.width;
      // The whole arc (faint while spinning, solid when stopped) and, while
      // spinning, a "comet" running along it from origin to target.
      c.globalAlpha = playing ? 0.45 : 0.85;
      strokePolyline(c, pts, 0, pts.length - 1, px);
      if (playing) {
        const head = ((clock / 2200 + a.phase) % 1.4) * (pts.length - 1);
        c.globalAlpha = 1;
        strokePolyline(c, pts, Math.max(0, Math.floor(head - 8)), Math.min(pts.length - 1, Math.floor(head)), px);
      }
      c.globalAlpha = 1;
      marker(pts[0], color.origin, 2.2);
      marker(pts[pts.length - 1], color.target, 2.6);
    }

    for (const b of bubbleGeo) {
      const p = rotate(b.at, phi, theta) as Vec;
      if (p[2] <= 0) continue;
      const [x, y] = px(p);
      c.beginPath();
      c.arc(x, y, b.r * R, 0, Math.PI * 2);
      c.fillStyle = b.fill;
      c.globalAlpha = 0.3;
      c.fill();
      c.globalAlpha = 0.95;
      c.lineWidth = 1.25;
      c.strokeStyle = b.fill;
      c.stroke();
      if (playing) {
        const k = (clock / 2600 + (b.at[0] + 1) * 3) % 1;
        c.globalAlpha = 0.6 * (1 - k);
        c.beginPath();
        c.arc(x, y, b.r * R * (1 + k * 1.1), 0, Math.PI * 2);
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    // The largest ones that face the reader say their name and number.
    c.font = `600 ${Math.max(11, R / 21)}px ${mono}`;
    c.textAlign = 'center';
    c.lineJoin = 'round';
    c.lineWidth = 4;
    c.strokeStyle = color.bg;
    const taken: number[][] = [];
    for (const b of bubblesBySize) {
      if (taken.length === 3) break;
      const p = rotate(b.at, phi, theta) as Vec;
      if (p[2] < 0.35) continue;
      const [bx, y] = px(p);
      const half = c.measureText(b.label).width / 2 + 4;
      // Never cut by the edge of the canvas.
      const ty = Math.max(y - b.r * R - 7, R / 21 + 8);
      const x = Math.min(Math.max(bx, half), size - half);
      if (taken.some(([tx, t, h]) => Math.abs(tx - x) < h + half && Math.abs(t - ty) < 16)) continue;
      taken.push([x, ty, half]);
      c.strokeText(b.label, x, ty);
      c.fillStyle = color.text;
      c.fillText(b.label, x, ty);
    }

    for (const r of ringGeo) {
      const p = rotate(r.at, phi, theta) as Vec;
      if (p[2] <= 0) continue;
      const [x, y] = px(p);
      c.beginPath();
      c.arc(x, y, 3 + r.width * 1.6, 0, Math.PI * 2);
      c.lineWidth = Math.max(1, r.width / 2);
      c.strokeStyle = color.origin;
      c.stroke();
      marker(p, color.target, 2.6);
    }
  }

  function frame(t: number) {
    raf = 0;
    const dt = last ? Math.min(t - last, 100) : 0;
    last = t;
    if (playing) {
      // Held by a finger or the mouse, the globe doesn't also spin on its own.
      if (!drag) phi += dt * SPIN;
      clock += dt;
    }
    draw();
    schedule();
  }

  function schedule() {
    if (playing && onScreen && !raf) raf = requestAnimationFrame(frame);
  }

  // Drag to rotate (mouse, touch, pen). theta is limited so the globe is
  // never upside down.
  function turn(dPhi: number, dTheta: number) {
    phi += dPhi;
    theta = Math.max(-60 * DEG, Math.min(60 * DEG, theta + dTheta));
    if (!playing) draw();
  }
  // The keyboard's equivalent of dragging: the arrow says where the globe turns.
  const KEYS: Record<string, [number, number]> = {
    ArrowLeft: [-12 * DEG, 0], ArrowRight: [12 * DEG, 0], ArrowUp: [0, -12 * DEG], ArrowDown: [0, 12 * DEG],
  };
  const onKey = (e: KeyboardEvent) => {
    const step = KEYS[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    turn(...step);
  };
  const onDown = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!drag) return;
    const R = radius() || 1;
    turn((e.clientX - drag.x) / R, (e.clientY - drag.y) / R);
    drag = { x: e.clientX, y: e.clientY };
  };
  const onUp = () => { drag = null; };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('keydown', onKey);

  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  // Off screen nothing animates — no CPU/battery spent spinning the invisible.
  const io = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    last = 0;
    schedule();
  });
  io.observe(canvas);

  resize();
  schedule();

  return {
    setPlaying(next: boolean) {
      playing = next;
      last = 0;
      if (!playing && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      draw();
      schedule();
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('keydown', onKey);
    },
  };
}

/** Strokes pts[from..to], breaking the line where the arc passes behind the globe. */
function strokePolyline(
  c: CanvasRenderingContext2D,
  pts: Vec[],
  from: number,
  to: number,
  px: (p: Vec) => [number, number],
) {
  if (to <= from) return;
  c.beginPath();
  let pen = false;
  for (let i = from; i <= to; i++) {
    if (isHidden(pts[i])) {
      pen = false;
      continue;
    }
    const [x, y] = px(pts[i]);
    if (pen) c.lineTo(x, y);
    else c.moveTo(x, y);
    pen = true;
  }
  c.stroke();
}
