// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// 3D scene for "The live map" (SiteMap.astro): the Cloudflare zone (WAF,
// Pages, Worker, KV), the external APIs the Worker reads, the GitHub that
// deploys and the separate honeypot sensor — in isometric view, with
// requests arriving (green) and those stopped by the firewall (red) at the
// real rate.
//
// Lazily imported (import()). Same choices as the Homelab scene (ADR 0025):
// procedural geometry, no loaders, workers or WASM; colours from the CSS
// variables, no lights. The animation loop only runs with the section on
// screen, the tab visible and without prefers-reduced-motion; when stopped,
// it draws once and on each change.
import { reducedMotion } from '../../scripts/reduced-motion.js';
import {
  BoxGeometry, BufferGeometry, Color, EdgesGeometry, Group, Line, LineBasicMaterial,
  LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial, OrthographicCamera, Scene,
  SphereGeometry, Vector3, WebGLRenderer,
} from 'three';

type Kind = 'request' | 'read' | 'deploy' | 'remote';
interface MapNode { id: string; pos: [number, number]; size: [number, number, number]; zone?: boolean }
interface MapData { nodes: MapNode[]; edges: { from: string; to: string; kind: Kind }[] }
export interface Cadence { periodSec: number | null; speedup: number | null }

export interface SiteMapScene {
  setWorker(state: 'ok' | 'down' | 'pending'): void;
  setCadence(c: Cadence | null): void;
  rotate(step: 1 | -1): void;
}

interface Options {
  map: MapData;
  labels: Map<string, HTMLElement>;
  still: () => boolean;
}

export function mountSiteMap(stage: HTMLElement, canvas: HTMLCanvasElement, opts: Options): SiteMapScene | null {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  const css = getComputedStyle(document.documentElement);
  const c = (name: string) => new Color(css.getPropertyValue(name).trim() || '#888');
  const color = {
    // A step lighter than the page's own surfaces: unlit boxes on a dark
    // background otherwise leave only their labels to see.
    box: c('--bg-raise-2').lerp(c('--text'), 0.12),
    edge: c('--border-strong').lerp(c('--text'), 0.3),
    zone: c('--bg-raise'),
    zoneEdge: c('--border'),
    accent: c('--accent'),
    amber: c('--accent-2'),
    danger: c('--danger'),
    muted: c('--muted'),
  };

  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  let azimuth = Math.PI / 4;
  const placeCamera = () => {
    const r = 30;
    camera.position.set(Math.sin(azimuth) * r, r * 0.8, Math.cos(azimuth) * r);
    camera.lookAt(0.6, 0, -0.6);
  };

  const outlined = (w: number, h: number, d: number, fill: Color, edge: Color) => {
    const geo = new BoxGeometry(w, h, d);
    const g = new Group();
    g.add(new Mesh(geo, new MeshBasicMaterial({ color: fill })));
    const lines = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color: edge }));
    g.add(lines);
    return { group: g, edges: lines.material as LineBasicMaterial };
  };

  // The Cloudflare zone: a slab under what's inside it.
  const zone = outlined(10.4, 0.24, 7.6, color.zone, color.zoneEdge);
  zone.group.position.set(-0.4, -0.12, 0);
  scene.add(zone.group);

  const top = new Map<string, Vector3>();
  const ground = new Map<string, Vector3>();
  const edgeMat = new Map<string, LineBasicMaterial>();
  for (const n of opts.map.nodes) {
    const [w, h, d] = n.size;
    const o = outlined(w, h, d, color.box, n.id === 'waf' ? color.amber : color.edge);
    o.group.position.set(n.pos[0], h / 2, n.pos[1]);
    scene.add(o.group);
    edgeMat.set(n.id, o.edges);
    top.set(n.id, new Vector3(n.pos[0], h + 0.35, n.pos[1]));
    ground.set(n.id, new Vector3(n.pos[0], 0.05, n.pos[1]));
  }
  // The zone's label.
  top.set('__zone', new Vector3(-4.6, 0.2, -3.4));

  // The Worker's status LED, on top of it.
  const ledMat = new MeshBasicMaterial({ color: color.amber });
  const led = new Mesh(new SphereGeometry(0.16, 16, 12), ledMat);
  const w = opts.map.nodes.find((n) => n.id === 'worker');
  if (w) led.position.set(w.pos[0] + 0.55, w.size[1] + 0.18, w.pos[1] + 0.55);
  scene.add(led);

  // Links: request (faint green), read and remote system (dashed), deploy
  // (dashed amber).
  for (const e of opts.map.edges) {
    const a = ground.get(e.from);
    const b = ground.get(e.to);
    if (!a || !b) continue;
    const geo = new BufferGeometry().setFromPoints([a, b]);
    const line = e.kind === 'request'
      ? new Line(geo, new LineBasicMaterial({ color: color.accent, transparent: true, opacity: 0.45 }))
      : new Line(geo, new LineDashedMaterial({ color: e.kind === 'deploy' ? color.amber : color.muted, dashSize: 0.25, gapSize: 0.18 }));
    if (e.kind !== 'request') line.computeLineDistances();
    scene.add(line);
  }

  // Packets: a small pool, reused.
  interface Packet { mesh: Mesh; mat: MeshBasicMaterial; path: Vector3[]; t: number; dur: number; stopAtWaf: boolean }
  const packets: Packet[] = [];
  const pool: Packet[] = [];
  const geoPacket = new SphereGeometry(0.17, 12, 10);
  function spawn(path: Vector3[], dur: number, red: boolean) {
    const p = pool.pop() ?? (() => {
      const mat = new MeshBasicMaterial({ color: color.accent, transparent: true });
      const mesh = new Mesh(geoPacket, mat);
      scene.add(mesh);
      return { mesh, mat, path: [], t: 0, dur: 1, stopAtWaf: false };
    })();
    p.path = path;
    p.t = 0;
    p.dur = dur;
    p.stopAtWaf = red;
    p.mat.color.copy(red ? color.danger : color.accent);
    p.mat.opacity = 1;
    p.mesh.visible = true;
    p.mesh.position.copy(path[0]);
    packets.push(p);
  }
  const lift = (v: Vector3 | undefined) => (v ? v.clone().setY(0.3) : new Vector3());
  const toPages = [lift(ground.get('visitor')), lift(ground.get('waf')), lift(ground.get('pages'))];
  const toWorker = [lift(ground.get('visitor')), lift(ground.get('waf')), lift(ground.get('worker'))];
  const blocked = [lift(ground.get('visitor')), lift(ground.get('waf'))];

  // Labels (the list's own links) over each object.
  let width = 0;
  let height = 0;
  const v = new Vector3();
  function placeLabels() {
    const placed: { el: HTMLElement; x: number; y: number; w: number; h: number }[] = [];
    for (const [id, el] of opts.labels) {
      const p = top.get(id);
      if (!p) continue;
      v.copy(p).project(camera);
      // Kept inside the stage: on a phone the outer labels were cut in half.
      const half = el.offsetWidth / 2 + 2;
      const x = Math.min(width - half, Math.max(half, ((v.x + 1) / 2) * width));
      placed.push({ el, x, y: ((1 - v.y) / 2) * height, w: half * 2, h: el.offsetHeight + 3 });
    }
    // Two names on the same spot: the higher one moves up, clear of the other.
    placed.sort((a, b) => b.y - a.y);
    placed.forEach((l, i) => {
      for (let moved = true; moved;) {
        moved = false;
        for (const o of placed.slice(0, i)) {
          if (Math.abs(o.x - l.x) < (o.w + l.w) / 2 && l.y > o.y - o.h && l.y - l.h < o.y) { l.y = o.y - o.h; moved = true; }
        }
      }
      l.el.style.transform = `translate(${l.x}px, ${Math.max(l.h, l.y)}px) translate(-50%, -100%)`;
    });
  }
  function render() {
    renderer.render(scene, camera);
    placeLabels();
  }
  function resize() {
    // Hidden (the reader went back to the list): nothing to measure.
    if (canvas.hidden) return;
    width = stage.clientWidth;
    height = Math.round(Math.min(Math.max(width * 0.62, 380), 560));
    renderer.setSize(width, height, false);
    canvas.style.height = `${height}px`;
    const aspect = width / height;
    // Half-height of what's in view; on a narrow stage the width decides, or
    // the outermost objects (visitor, honeypot) fall outside it.
    const view = Math.max(6.6, (width < 640 ? 8.2 : 9.4) / aspect);
    camera.left = -view * aspect;
    camera.right = view * aspect;
    camera.top = view;
    camera.bottom = -view;
    camera.updateProjectionMatrix();
    render();
  }

  // Simulation clock. Green requests: one every 1.6 s (illustrative: the
  // path, not a count). Red ones: one per period of the real cadence.
  let cadence: Cadence | null = null;
  let clock = 0;
  let nextGreen = 0;
  let nextRed = 0;
  let greens = 0;
  let wafFlash = 0;
  const easeOut = (t: number) => 1 - (1 - t) ** 3;

  function step(dt: number) {
    clock += dt;
    if (clock >= nextGreen) {
      spawn(greens++ % 3 === 2 ? toWorker : toPages, 1.5, false);
      nextGreen = clock + 1.6;
    }
    if (cadence?.periodSec && clock >= nextRed) {
      spawn(blocked, 1.0, true);
      nextRed = clock + cadence.periodSec;
    }
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.t += dt / p.dur;
      const legs = p.path.length - 1;
      const e = Math.min(1, p.t) * legs;
      const k = Math.min(legs - 1, Math.floor(e));
      p.mesh.position.lerpVectors(p.path[k], p.path[k + 1], e - k);
      if (p.t >= 1) {
        // Arrived: the red one stops at the firewall, which lights up briefly.
        if (p.stopAtWaf && p.mat.opacity === 1) wafFlash = 0.35;
        p.mat.opacity = Math.max(0, 1 - (p.t - 1) * 4);
        if (p.mat.opacity <= 0) {
          p.mesh.visible = false;
          packets.splice(i, 1);
          pool.push(p);
        }
      }
    }
    const waf = edgeMat.get('waf');
    if (waf) {
      wafFlash = Math.max(0, wafFlash - dt);
      waf.color.copy(wafFlash > 0 ? color.danger : color.amber);
    }
  }

  let raf = 0;
  let last = 0;
  let onScreen = false;
  const running = () => onScreen && !canvas.hidden && !document.hidden && !opts.still();
  function frame(t: number) {
    raf = 0;
    const dt = last ? Math.min(0.1, Math.max(0, (t - last) / 1000)) : 0;
    last = t;
    step(dt);
    render();
    schedule();
  }
  function schedule() {
    if (running() && !raf) raf = requestAnimationFrame(frame);
    if (!running()) last = 0;
  }
  const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; schedule(); });
  io.observe(stage);
  document.addEventListener('visibilitychange', schedule);
  reducedMotion.addEventListener('change', schedule);

  placeCamera();
  new ResizeObserver(resize).observe(stage);
  resize();

  let rotating = 0;
  return {
    setWorker(state) {
      ledMat.color.copy(state === 'ok' ? color.accent : state === 'down' ? color.danger : color.amber);
      render();
    },
    setCadence(next) {
      cadence = next;
      nextRed = clock;
      schedule();
    },
    rotate(dir) {
      const from = azimuth;
      const to = azimuth + (dir * Math.PI) / 2;
      cancelAnimationFrame(rotating);
      if (opts.still()) {
        azimuth = to;
        placeCamera();
        render();
        return;
      }
      const start = performance.now();
      const tick = (now: number) => {
        const t = opts.still() ? 1 : Math.max(0, Math.min(1, (now - start) / 320));
        azimuth = from + (to - from) * easeOut(t);
        placeCamera();
        render();
        if (t < 1) rotating = requestAnimationFrame(tick);
      };
      rotating = requestAnimationFrame(tick);
    },
  };
}
