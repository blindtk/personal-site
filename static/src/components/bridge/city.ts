// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Both banks of the Douro at night. Porto (x < 0): the Ribeira's tall narrow
// houses on the quay, the old town climbing behind them up to the Bishop's
// Palace and the cathedral, the cliff by the bridge. Gaia (x > 0): the quay
// and the Serra do Pilar monastery on its rock. Upstream the river bends and
// the hills close the view.
import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import { AMBER, material, rng } from './glsl';
import { lampMesh, type Lamp } from './lights';

const sstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const h2 = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise2(x: number, y: number) {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const f = x - i;
  const g = y - j;
  const u = f * f * (3 - 2 * f);
  const v = g * g * (3 - 2 * g);
  return (h2(i, j) * (1 - u) + h2(i + 1, j) * u) * (1 - v) + (h2(i, j + 1) * (1 - u) + h2(i + 1, j + 1) * u) * v;
}
/** The river bends to the south upstream (z < 0), so the north bank closes the view. */
export const bend = (z: number) => (z < -90 ? 150 * sstep(-90, -760, z) + 0.12 * (-90 - z) : 0);
/** Turns a house to face the river where it bends. */
const face = (z: number) => Math.atan((bend(z + 5) - bend(z - 5)) / 10);
export const QUAY = 6;

export function groundHeight(x: number, z: number): number {
  const u = x - bend(z);
  // Ledges and gullies: ridged, so the skyline of the rock has edges.
  const ridge = 1 - Math.abs(noise2(x * 0.075 + 7, z * 0.06) * 2 - 1);
  const rough = (noise2(x * 0.03, z * 0.03) - 0.5) * 9 + (noise2(x * 0.11, z * 0.11) - 0.5) * 3 + (z < 8 ? (ridge - 0.5) * 6 : 0);
  if (u < 0) {
    const d = -u - 92;
    if (d < 0) return -4;
    // The cliff right by the bridge and upstream; the gentler Ribeira downstream.
    const cliff = 1 - sstep(8, 70, z);
    const strip = 21;
    const slope = cliff * 62 * sstep(strip * 0.6, 62, d) + (1 - cliff) * (56 * sstep(strip, 150, d) + 10 * sstep(140, 330, d));
    // The mouth of the valley west of the Ribeira is lower.
    const west = 1 - 0.38 * sstep(230, 420, z);
    return QUAY + slope * west + rough * sstep(strip, 60, d) + 22 * sstep(-250, -900, z) * sstep(20, 120, d);
  }
  const d = u - 92;
  if (d < 0) return -4;
  const rock = (1 - sstep(34, 95, z)) * sstep(-330, -90, z);
  const slope = rock * 57 * sstep(16, 52, d) + (1 - rock) * 46 * sstep(34, 190, d);
  return QUAY + slope + rough * sstep(26, 70, d) + 20 * sstep(-250, -900, z) * sstep(20, 120, d);
}

/** Quads with everything the façade shader needs, merged in one buffer. */
class Builder {
  pos: number[] = [];
  nor: number[] = [];
  /** Metres along and up the wall; floor count; kind: 0 wall, 1 roof, 2 palace, 3 stone
   * (3.3 with no windows), 4 monastery, 5 leaves, 6 quay, 7 gable, 8 opening, 9 rose window. */
  uv: number[] = [];
  /** Colour and a seed for the windows. */
  col: number[] = [];
  /** Wall width, height, ground level, street light. */
  dim: number[] = [];
  idx: number[] = [];

  poly(p: number[][], uv: number[][], kind: number, col: number[], seed: number, dim: number[], normals?: number[][]) {
    const [a, b, c] = p;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const o = this.pos.length / 3;
    p.forEach((q, i) => {
      this.pos.push(...q);
      if (normals) this.nor.push(...normals[i]);
      else this.nor.push(nx, ny, nz);
      this.uv.push(uv[i][0], uv[i][1], kind);
      this.col.push(...col, seed);
      this.dim.push(...dim);
    });
    for (let i = 1; i < p.length - 1; i++) this.idx.push(o, o + i, o + i + 1);
  }

  /** A block with its front towards `ang`; hip or gable roof. */
  house(x: number, y: number, z: number, w: number, d: number, h: number, ang: number, col: number[], seed: number, o: { kind?: number; roof?: number; lamp?: number; roofCol?: number[]; base?: number; gable?: boolean } = {}) {
    const c = Math.cos(ang), s = Math.sin(ang);
    // Local: front is +X, width along Z.
    const P = (lx: number, ly: number, lz: number) => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const kind = o.kind ?? 0;
    const base = o.base ?? -5; // sunk into the slope, unless it stands on something
    const wall = (ax: number, az: number, bx: number, bz: number, len: number, k: number) => {
      this.poly([P(ax, base, az), P(bx, base, bz), P(bx, h, bz), P(ax, h, az)], [[0, base], [len, base], [len, h], [0, h]], kind, col, seed + k * 0.17, [len, h, y, o.lamp ?? 0.5]);
    };
    const X = d / 2, Z = w / 2;
    wall(X, Z, X, -Z, w, 0);
    wall(-X, -Z, -X, Z, w, 1);
    wall(X, -Z, -X, -Z, d, 2);
    wall(-X, Z, X, Z, d, 3);
    const r = o.roof ?? 2.2;
    if (r <= 0) {
      this.poly([P(X, h, Z), P(X, h, -Z), P(-X, h, -Z), P(-X, h, Z)], [[0, 0], [w, 0], [w, d], [0, d]], 3, [0.12, 0.12, 0.13], seed, [w, h, y, 0]);
      return;
    }
    const e = 0.45;
    const rc = o.roofCol ?? [0.34, 0.145, 0.085];
    if (o.gable) {
      // The ridge runs away from the street: a gable on the front.
      const F = P(X + 0.05, h + r * 1.25, 0), K = P(-X, h + r * 1.25, 0);
      const dimG = [w, h + r * 1.3, y, o.lamp ?? 0.5];
      this.poly([P(X, h, Z), P(X, h, -Z), F], [[0, h], [w, h], [w / 2, h + r * 1.25]], 7, col, seed, dimG);
      this.poly([P(-X, h, -Z), P(-X, h, Z), K], [[0, h], [w, h], [w / 2, h + r * 1.25]], 7, col, seed, dimG);
      const e2 = 0.35, dr = 0.35;
      const f2 = (p: number[][]) => this.poly(p, [[0, 0], [d, 0], [d, 3], [0, 3]], 1, rc, seed, dimG);
      const F2 = P(X + e2, h + r * 1.25 + 0.12, 0), K2 = P(-X - e2, h + r * 1.25 + 0.12, 0);
      f2([P(X + e2, h - dr, -Z - e2), P(-X - e2, h - dr, -Z - e2), K2, F2]);
      f2([P(-X - e2, h - dr, Z + e2), P(X + e2, h - dr, Z + e2), F2, K2]);
      return;
    }
    const long = d > w;
    const in1 = long ? Math.max(0, d / 2 - w / 2) : Math.max(0, w / 2 - d / 2);
    const A = P(X + e, h, Z + e), B = P(X + e, h, -Z - e), C = P(-X - e, h, -Z - e), D = P(-X - e, h, Z + e);
    const R1 = long ? P(in1, h + r, 0) : P(0, h + r, in1);
    const R2 = long ? P(-in1, h + r, 0) : P(0, h + r, -in1);
    const dim = [w, h, y, o.lamp ?? 0.5];
    const f = (p: number[][], len: number) => this.poly(p, p.map((_, i) => (i < 2 ? [i * len, 0] : [len / 2, 3])), 1, rc, seed, dim);
    if (long) { f([A, B, R1], w); f([B, C, R2, R1], d); f([C, D, R2], w); f([D, A, R1, R2], d); }
    else { f([A, B, R2, R1], w); f([B, C, R2], d); f([C, D, R1, R2], w); f([D, A, R1], d); }
  }

  /** A surface of revolution, for towers, domes and trees. */
  lathe(x: number, y: number, z: number, prof: number[][], n: number, kind: number, col: number[], seed: number, lamp = 0.5) {
    for (let k = 0; k < prof.length - 1; k++) {
      const [r0, y0] = prof[k], [r1, y1] = prof[k + 1];
      const dl = Math.hypot(y1 - y0, r1 - r0) || 1;
      const nr = (y1 - y0) / dl;
      const nu = -(r1 - r0) / dl;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, b = ((i + 1) / n) * Math.PI * 2;
        const p = (r: number, yy: number, t: number) => [x + Math.cos(t) * r, y + yy, z - Math.sin(t) * r];
        const c = 2 * Math.PI * Math.max(r0, r1);
        const pts = [p(r0, y0, a), p(r0, y0, b), p(r1, y1, b), p(r1, y1, a)];
        const uv = [[(i / n) * c, y0], [((i + 1) / n) * c, y0], [((i + 1) / n) * c, y1], [(i / n) * c, y1]];
        // Round things get round normals; an octagonal tower keeps its edges.
        const nv = (t: number) => [Math.cos(t) * nr, nu, -Math.sin(t) * nr];
        const nn = [nv(a), nv(b), nv(b), nv(a)];
        if (r1 < 0.01) { pts.pop(); uv.pop(); nn.pop(); }
        this.poly(pts, uv, kind, col, seed, [c, prof[prof.length - 1][1], y, lamp], n > 8 || kind === 5 ? nn : undefined);
      }
    }
  }

  mesh(mat: ReturnType<typeof material>): Mesh {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aUv', new BufferAttribute(new Float32Array(this.uv), 3));
    g.setAttribute('aCol', new BufferAttribute(new Float32Array(this.col), 4));
    g.setAttribute('aDim', new BufferAttribute(new Float32Array(this.dim), 4));
    g.setIndex(new BufferAttribute(new Uint32Array(this.idx), 1));
    const m = new Mesh(g, mat);
    m.frustumCulled = false;
    return m;
  }
}

// Plaster and tile colours of the Ribeira, muted by the night.
const PAINT = [
  [0.62, 0.55, 0.44], [0.66, 0.44, 0.22], [0.50, 0.20, 0.13], [0.62, 0.60, 0.55], [0.32, 0.40, 0.47],
  [0.64, 0.50, 0.26], [0.45, 0.47, 0.40], [0.58, 0.34, 0.24], [0.68, 0.66, 0.60], [0.40, 0.30, 0.24],
];

/** Built in slices: `breathe` gives the page its turn between them. */
export async function buildCity(breathe: () => Promise<unknown>): Promise<{ group: Group; cars: { mesh: Mesh; update(t: number): void } }> {
  const R = rng(1886);
  const b = new Builder();
  const lamps: Lamp[] = [];
  const pick = () => PAINT[Math.floor(R() * PAINT.length)];

  // ---- Ribeira: the first row on the quay, wall to wall.
  for (let z = 26; z < 470;) {
    const w = 4.2 + R() ** 1.4 * 4.4;
    const h = 10.5 + R() * 10;
    if (z > 190 && z < 212) { z += 22; continue; } // Praça da Ribeira
    const x = -122 - R() * 1.7;
    const roof = 1.3 + R() * 1.5;
    b.house(x, QUAY, z + w / 2, w, 13, h, 0, pick(), R(), { lamp: 0.5 + R() * 0.5, roof, gable: R() < 0.4 });
    const top = QUAY + h;
    // What grows on the roofs: a dormer or a glazed attic, and chimneys.
    const extra = R();
    if (extra < 0.38) b.house(x + 3.7, top, z + w / 2, Math.min(2.1, w * 0.4), 3, 2.1, 0, pick(), R(), { lamp: 0.12, roof: 0.6, base: -0.2 });
    else if (extra < 0.6) b.house(x + 0.6, top, z + w / 2, w * 0.86, 8.6, 2.7, 0, pick(), R(), { lamp: 0.12, roof: 0.9, base: -0.2 });
    for (let k = 0; k < 1 + R() * 2; k++) b.house(x - 2 + R() * 3, top + roof * 0.45, z + w * (0.15 + 0.7 * R()), 0.62, 1, 1.5 + R() * 0.8, 0, [0.42, 0.33, 0.26], R(), { kind: 3, lamp: 0.08, roof: 0, base: -0.8 });
    z += w;
  }
  // The arches and the wall under the houses near the bridge (Muro dos Bacalhoeiros).
  // ---- The old town, in terraces up the hill.
  for (let row = 0; row < 19; row++) {
    if (row % 5 === 0) await breathe();
    const d = 38 + row * 12.4;
    for (let z = 34 + R() * 8; z < 500;) {
      const w = 5 + R() * 4.6;
      const x = -92 - d - (R() - 0.5) * 7;
      const y = groundHeight(x + 5, z);
      if (R() > 0.1) {
        const h = 4.5 + R() * 8;
        b.house(x, y, z + w / 2, w * 0.98, 7 + R() * 6, h, (R() - 0.5) * 0.7, pick(), R(), { lamp: 0.08 + R() ** 2.2 * 0.95, roof: 1.2 + R() * 1.7, gable: R() < 0.5 });
        if (R() < 0.45) b.house(x - 1 + R() * 2, y + h + 0.6, z + w * (0.25 + 0.5 * R()), 0.6, 0.9, 1.5 + R(), 0, [0.40, 0.32, 0.25], R(), { kind: 3, lamp: 0.06, roof: 0, base: -0.8 });
      }
      if (R() < 0.22) lamps.push({ p: [x + 9, y + 4.6, z], c: [15, 8, 2.8], r: 0.2 });
      z += w + (R() < 0.2 ? 3 + R() * 9 : 0);
    }
  }
  await breathe();
  // ---- Above the cliff and upstream on the north bank (Fontainhas).
  for (let z = 20; z > -900;) {
    const w = 7 + R() * 9;
    for (let row = 0; row < 4; row++) {
      const x = bend(z) - 92 - 66 - row * 17 - R() * 6;
      if (z > -14 && row < 1) continue;
      if (R() < 0.2) continue;
      const y = groundHeight(x + 5, z);
      b.house(x, y, z, w * 0.95, 11, 7 + R() * 8, face(z) + (R() - 0.5) * 0.4, pick(), R(), { lamp: 0.08 + R() ** 2 * 0.8, roof: 1.5 + R(), gable: R() < 0.45 });
      if (R() < 0.25) lamps.push({ p: [x + 9, y + 5, z], c: [14, 7.4, 2.6], r: 0.2 });
    }
    // A few houses at the foot of the cliff.
    if (z < -60 && R() < 0.5) {
      const x = bend(z) - 92 - 20 - R() * 4;
      b.house(x, QUAY, z, w * 0.8, 9, 6 + R() * 6, face(z), pick(), R(), { lamp: 0.5, roof: 1.6 });
    }
    z -= w + R() * 3;
  }
  await breathe();
  // ---- Gaia: warehouses by the quay, then up the hill, and upstream.
  for (let z = 90; z < 420; z += 17) {
    b.house(92 + 46, QUAY, z, 15.5, 26, 6.5 + R() * 2, Math.PI, [0.6, 0.57, 0.5], R(), { lamp: 0.9, roof: 3.4 });
  }
  for (let i = 0; i < 260; i++) {
    const z = R() < 0.5 ? -110 - R() * 760 : 100 + R() * 330;
    const x = bend(z) + 92 + 62 + R() * 170;
    const y = groundHeight(x - 5, z);
    b.house(x, y, z, 7 + R() * 9, 11, 6 + R() * 8, Math.PI + face(z) + (R() - 0.5) * 0.6, pick(), R(), { lamp: 0.08 + R() ** 2 * 0.8, roof: 1.6 + R() });
    if (R() < 0.3) lamps.push({ p: [x - 9, y + 5, z], c: [14, 7.4, 2.6], r: 0.2 });
  }

  await breathe();
  // ---- Houses on the slopes upstream, in rows, each on its terrace: a
  // retaining wall under it and a lit lane in front.
  for (let i = 0; i < 74; i++) {
    const north = i % 3 > 0;
    const z0 = -48 - (i / 74) * 640;
    const d0 = 30 + R() * 34;
    const n = 3 + Math.floor(R() * 6);
    let level = NaN;
    for (let k = 0; k < n; k++) {
      const z = z0 - k * 7;
      const x = bend(z) + (north ? -1 : 1) * (92 + d0 + (R() - 0.5) * 2);
      if (!north && z > -90) continue;
      const ang = face(z) + (north ? 0 : Math.PI);
      const y = groundHeight(x + (north ? 1 : -1), z);
      // The terrace steps with the hill only when it has to.
      if (!(Math.abs(y - level) < 2.4)) level = y;
      b.house(x, level, z, 7.05, 8, 5 + R() * 6, ang, pick(), R(), { lamp: 0.18 + R() ** 2 * 0.6, roof: 1.6, gable: R() < 0.5 });
      b.house(x + (north ? 2.6 : -2.6), level, z, 7.3, 9, 0.15, ang, [0.21, 0.185, 0.145], 0.4, { kind: 3, lamp: 0.4, roof: 0, base: -11 });
    }
    if (R() < 0.6) {
      const x = bend(z0) + (north ? -1 : 1) * (92 + d0 - 8);
      lamps.push({ p: [x, groundHeight(x, z0) + 4.5, z0], c: [13, 7, 2.5], r: 0.2 });
    }
  }
  // The Fernandine wall: what is left of the medieval one, floodlit, going
  // down the cliff beside the bridge.
  for (let i = 0; i < 21; i++) {
    const x = -186 + i * 3.1;
    const z = 17 + i * 0.45;
    const y = groundHeight(x, z);
    const tower = i % 7 === 0;
    const h = tower ? 10.5 : 6;
    b.house(x, y, z, tower ? 6 : 2, tower ? 6 : 3.3, h, 0, [0.40, 0.34, 0.26], 0.8, { kind: 3, lamp: 0.62, roof: 0, base: -9 });
    for (let k = 0; k < (tower ? 4 : 2); k++) b.house(x - (tower ? 2.4 : 0.8) + k * 1.6, y + h, z + (tower ? 2.6 : 0.7), 0.6, 0.9, 1, 0, [0.40, 0.34, 0.26], 0.8, { kind: 3, lamp: 0.3, roof: 0, base: 0 });
  }

  await breathe();
  // ---- Landmarks.
  const stone = [0.60, 0.555, 0.46];
  // Bishop's Palace: the big pale block above the Ribeira.
  const py = groundHeight(-236, 108) - 1;
  b.house(-240, py, 108, 58, 40, 25, 0.06, [0.72, 0.69, 0.61], 0.37, { kind: 2, lamp: 1.06, roof: 4.2 });
  // Its middle stands forward, with the portal and a pediment; stone quoins
  // at the corners and a balustrade along the eaves.
  const pal = [0.66, 0.61, 0.51];
  const front = -219.6;
  b.house(front, py, 108 - 1.2, 11, 2.2, 26.6, 0.06, [0.70, 0.66, 0.57], 0.21, { kind: 2, lamp: 1.12, roof: 3.4 });
  for (const dz of [-28.4, 28.4]) b.house(front - 0.3 + dz * 0.06, py, 108 + dz, 1.7, 1.6, 25.6, 0.06, pal, 0.4, { kind: 3, lamp: 1.06, roof: 0 });
  b.house(-240, py + 24.7, 108, 60, 42, 0.8, 0.06, pal, 0.5, { kind: 3, lamp: 0.75, roof: 0, base: 0 });
  for (let k = -9; k <= 9; k++) b.house(front - 0.1 + k * 3 * 0.06, py + 25.5, 108 + k * 3, 0.7, 0.7, k % 3 ? 1 : 2.1, 0.06, pal, 0.5, { kind: 3, lamp: 0.55, roof: 0, base: 0 });
  // The cathedral: a front of granite between two square towers with domes,
  // the rose window and the portal in it, battlements, and a lantern behind.
  const dark = [0.020, 0.022, 0.028];
  const pale = [0.68, 0.63, 0.53];
  /** A flat arched shape on a wall that faces +x (0), +z (1) or −z (2). */
  const panel = (x: number, y: number, z: number, side: number, w: number, h: number, kind: number, col: number[], round = false, lamp = 1.1) => {
    const pts: number[][] = round ? [] : [[-w / 2, 0], [w / 2, 0]];
    for (let k = 0; k < (round ? 24 : 9); k++) {
      const a = round ? (k / 24) * Math.PI * 2 : (k / 8) * Math.PI;
      pts.push([(Math.cos(a) * w) / 2, h - w / 2 + (Math.sin(a) * w) / 2]);
    }
    const q = pts.map(([a, v]) => (side === 0 ? [x, y + v, z - a] : side === 1 ? [x + a, y + v, z] : [x - a, y + v, z]));
    b.poly(q, pts.map(([a, v]) => (round ? [a / (w / 2), (v - h + w / 2) / (w / 2)] : [a + 20, v])), kind, col, 0.3, [90, h, y, lamp]);
  };
  const sy = py + 4;
  const plain = { kind: 3.3, lamp: 1.1, roof: 0 };
  for (const dz of [-8, 8]) {
    const tz = 74 + dz;
    b.house(-286, sy, tz, 7, 7, 33, 0, stone, 0.2, plain);
    for (const ax of [-1, 1]) for (const az of [-1, 1]) {
      b.house(-286 + ax * 3.3, sy, tz + az * 3.3, 1.3, 1.3, 32.6, 0, pale, 0.4, plain);
      b.lathe(-286 + ax * 3.3, sy + 34.2, tz + az * 3.3, [[0.55, 0], [0.55, 1.3], [0.8, 1.5], [0.25, 2.4], [0, 3.6]], 6, 3.3, pale, 0.4, 0.9);
    }
    for (const at of [11.5, 22.5, 33]) b.house(-286, sy + at, tz, 8.7, 8.7, at > 30 ? 1.2 : 0.6, 0, pale, 0.5, { ...plain, base: 0 });
    b.lathe(-286, sy + 34.2, tz, [[3.1, 0], [3.1, 1.4], [3.4, 1.6], [3.0, 2.6], [2.1, 4.3], [0.9, 5.4], [0.8, 6.9], [1.0, 7.1], [0.3, 8.0], [0, 10]], 16, 3.3, stone, 0.3, 1.1);
    for (const [side, px, pz] of [[0, 3.56, 0], [1, 0, 3.56], [2, 0, -3.56]]) {
      panel(-286 + px, sy + 24.6, tz + pz, side, 3.1, 6.7, 3.3, pale);
      panel(-286 + px * 1.012, sy + 24.6, tz + pz * 1.012, side, 2.1, 6.0, 8, dark);
      panel(-286 + px * 1.012, sy + 15, tz + pz * 1.012, side, 0.9, 3.6, 8, dark);
      panel(-286 + px * 1.012, sy + 5, tz + pz * 1.012, side, 0.7, 2.8, 8, dark);
    }
  }
  b.house(-286.5, sy, 74, 9.6, 5, 24, 0, stone, 0.6, plain);
  b.house(-286.5, sy + 24, 74, 9.6, 5.6, 0.6, 0, pale, 0.5, { ...plain, base: 0 });
  for (let k = -2; k <= 2; k++) b.house(-284.2, sy + 24.6, 74 + k * 1.95, 1.05, 0.7, 1.5, 0, stone, 0.5, { ...plain, base: 0 });
  const fr = -283.95;
  panel(fr, sy + 11.6, 74, 0, 7.0, 7.0, 3.3, pale, true, 1.5);
  panel(fr + 0.06, sy + 12.3, 74, 0, 5.6, 5.6, 9, [1, 0.60, 0.26], true);
  panel(fr + 0.05, sy, 74, 0, 5.4, 9.6, 3.3, pale, false, 1.5);
  panel(fr + 0.12, sy, 74, 0, 3.0, 6.6, 8, dark);
  for (const s of [-1, 1]) for (const o of [1.9, 2.5]) b.house(fr + 0.4, sy, 74 + s * o, 0.36, 0.5, 6.4, 0, pale, 0.4, plain);
  // The nave, lower aisles and battlements all the way round.
  b.house(-307, sy, 74, 15, 38, 21, 0, stone, 0.5, { kind: 3.3, lamp: 1.0, roof: 0 });
  b.house(-307, sy, 74, 26, 34, 12, 0, stone, 0.5, { kind: 3.3, lamp: 1.0, roof: 0 });
  for (const s of [-1, 1]) for (let k = 0; k < 12; k++) {
    b.house(-291 - k * 3, sy + 21, 74 + s * 7.2, 0.6, 1.6, 1.4, 0, stone, 0.5, { ...plain, base: 0 });
    b.house(-292 - k * 2.8, sy + 12, 74 + s * 12.7, 0.6, 1.5, 1.4, 0, stone, 0.5, { ...plain, base: 0 });
    if (k % 3 === 1) panel(-291 - k * 3, sy + 14, 74 + s * 7.56, s > 0 ? 1 : 2, 1.2, 4.6, 8, dark);
    if (k % 3 === 2) b.house(-292 - k * 2.8, sy, 74 + s * 13.4, 1.6, 1.4, 11, 0, pale, 0.5, plain);
  }
  b.lathe(-318, sy + 21, 74, [[5.2, 0], [5.2, 5], [5.7, 5.4], [4.9, 7.4], [3, 9.4], [1, 10.4], [0.9, 12.2], [0, 14]], 8, 3.3, stone, 0.3, 0.9);

  // Clérigos, the thin baroque tower on the skyline.
  const cy = groundHeight(-430, 262);
  b.lathe(-430, cy, 262, [[4.6, 0], [4.6, 34], [5.2, 34.6], [4.2, 36], [4.1, 50], [4.7, 50.7], [3.4, 52], [3.1, 62], [3.6, 62.6], [2.2, 64], [1.7, 69], [0.4, 73], [0, 76]], 8, 3, stone, 0.6, 1.5);

  // Serra do Pilar: a round church with a dome on its rock, and its long wing.
  const mx = 176, mz = -34;
  const my = groundHeight(mx, mz) - 1;
  b.lathe(mx, my, mz, [[15.5, 0], [15.5, 19], [16.4, 19.5], [16.2, 20.6], [15.2, 21], [15.2, 22.2]], 40, 4, [0.70, 0.66, 0.57], 0.4, 1.6);
  b.lathe(mx, my + 22.2, mz, [[14.6, 0], [13.6, 3.4], [11, 6.8], [7, 9.4], [2.4, 10.8], [2.2, 10.9], [2.2, 14.6], [2.6, 14.9], [1.3, 16.4], [0.3, 18], [0, 20.4]], 36, 3, [0.33, 0.20, 0.15], 0.4, 0.75);
  b.house(mx + 38, my, mz + 4, 24, 52, 15, 0.02, [0.70, 0.66, 0.57], 0.72, { kind: 2, lamp: 1.4, roof: 3.6 });
  b.house(mx - 8, my - 9, mz + 30, 16, 74, 10, -Math.PI / 2 - 0.03, stone, 0.1, { kind: 3, lamp: 1.2, roof: 0 });

  // ---- Lamps along the water, which draw the long streaks on it.
  const warm: [number, number, number] = [46, 25, 9];
  for (let z = 12; z < 470; z += 17) {
    lamps.push({ p: [-95.5, QUAY + 5.6, z], c: warm, r: 0.26 });
    if (R() < 0.6) lamps.push({ p: [-112, QUAY + 3.2, z + 6], c: R() < 0.2 ? [22, 21, 19] : [26, 14, 5], r: 0.24 });
  }
  for (let z = -30; z > -880; z -= 27) {
    lamps.push({ p: [bend(z) - 95, QUAY + 6, z], c: [40, 21.5, 7.6], r: 0.26 });
    lamps.push({ p: [bend(z) + 95, QUAY + 6, z - 11], c: [34, 19, 7.2], r: 0.24 });
  }
  for (let z = 29; z < 420; z += 17) lamps.push({ p: [96, QUAY + 5.6, z], c: [40, 23, 9.5], r: 0.26 });
  // Each on its post, and no two quite as bright.
  for (const l of lamps) {
    const [x, y, z] = l.p;
    const q = 0.72 + 0.5 * h2(x, z);
    l.c = [l.c[0] * q, l.c[1] * q * (0.94 + 0.1 * h2(z, x)), l.c[2] * q];
    if (Math.abs(z) < 480 && y > QUAY && y < QUAY + 6.5 && z > -260) b.house(x, QUAY, z, 0.16, 0.16, y - QUAY - 0.25, 0, [0.05, 0.055, 0.05], 0.3, { kind: 3, lamp: 0.8, roof: 0, base: 0 });
  }
  // The Infante bridge far behind: a slim deck with its own chain of lamps.
  const far = -560;
  const fx = bend(far);
  b.house(fx, 62, far, 6, 360, 3.4, 0, [0.5, 0.5, 0.5], 0.9, { kind: 3, lamp: 0.5, roof: 0 });
  for (let i = -8; i <= 8; i++) lamps.push({ p: [fx + i * 21, 71, far], c: [22, 15, 8], r: 0.24 });

  // ---- Trees: low dark crowns on the cliffs and around the monastery. They
  // are lit by nothing, so what is seen is their outline.
  for (let i = 0; i < 4200; i++) {
    if (i % 500 === 0) await breathe();
    const south = R() < 0.42;
    const z = 62 - R() ** 1.25 * 640;
    const x = bend(z) + (south ? 92 + 15 + R() * 90 : -92 - 17 - R() * 66);
    // In thickets, with bare rock between them.
    if (noise2(x * 0.055 + 40, z * 0.055) + noise2(x * 0.16, z * 0.16 + 9) * 0.5 < 0.74) continue;
    if (Math.abs(x) < 215 && Math.abs(z) < 9) continue;
    const y = groundHeight(x, z);
    if (y < QUAY + 3 || (south && Math.hypot(x - mx, z - mz) < 20)) continue;
    // Nothing grows out of a wall of rock, nor in the middle of the old town.
    if (z > 14 && !south) continue;
    if (Math.abs(groundHeight(x + 3, z) - groundHeight(x - 3, z)) > 12) continue;
    const r = 1.5 + R() * 2.1;
    for (let k = 0; k < 4; k++) {
      const s = r * (0.55 + R() * 0.6);
      b.lathe(x + (R() - 0.5) * r * 2.1, y - 1 + R() * r * 0.9, z + (R() - 0.5) * r * 2.1, [[s * 0.7, 0], [s, s * 0.6], [s * 0.72, s * 1.3], [0, s * 1.65]], 6, 5, [0.050 + R() * 0.03, 0.068, 0.034], R(), 0.4);
    }
  }

  // ---- The quay walls, vertical and in granite, along both banks.
  for (const side of [-1, 1]) {
    for (let z = 480; z > -900; z -= 12) {
      const xa = bend(z) + side * 91.6;
      const xb = bend(z - 12) + side * 91.6;
      const p = [[xa, -1, z], [xb, -1, z - 12], [xb, QUAY + 0.25, z - 12], [xa, QUAY + 0.25, z]];
      const uv = [[-z, -1], [12 - z, -1], [12 - z, QUAY + 0.25], [-z, QUAY + 0.25]];
      if (side > 0) { p.reverse(); uv.reverse(); }
      b.poly(p, uv, 6, [0.33, 0.30, 0.25], 0.3, [12, QUAY, 0, 0.4]);
      const top = [[xa, QUAY + 0.25, z], [xb, QUAY + 0.25, z - 12], [xb - side * -6, QUAY + 0.2, z - 12], [xa - side * -6, QUAY + 0.2, z]];
      if (side > 0) top.reverse();
      b.poly(top, uv, 6, [0.36, 0.33, 0.28], 0.3, [12, QUAY, 0, 0.4]);
    }
  }

  await breathe();
  const group = new Group();
  group.add(terrain());
  await breathe();
  group.add(b.mesh(facadeMaterial()));
  await breathe();
  group.add(boats(lamps));
  group.add(lampMesh(lamps));

  // ---- Cars on the Ribeira's street and under the cliff: lights only, the
  // rest of them is dark from this side of the river.
  const carLamps: Lamp[] = [];
  const cars = Array.from({ length: 15 }, (_, i) => ({ z0: i * 74 + R() * 40, dir: i % 2 ? 1 : -1, v: 7 + R() * 4 }));
  for (let i = 0; i < cars.length * 2; i++) carLamps.push({ p: [0, 0, 0], c: [1, 1, 1], r: 0.2 });
  const mesh = lampMesh(carLamps, true);
  const update = (t: number) => {
    const pos = mesh.geometry.attributes.aPos;
    const col = mesh.geometry.attributes.aCol;
    cars.forEach((c, i) => {
      const L = 1050;
      const z = 470 - ((((c.z0 + c.dir * c.v * t) % L) + L) % L);
      const x = bend(z) - (c.dir > 0 ? 101 : 104.5);
      // Towards the camera (+z) one sees headlights; away from it, tail lights.
      const front = c.dir < 0;
      for (const k of [0, 1]) {
        pos.setXYZW(i * 2 + k, x + (k ? 0.75 : -0.75), QUAY + 0.75, z, front ? 0.17 : 0.13);
        if (front) col.setXYZW(i * 2 + k, 30, 28, 23, 0);
        else col.setXYZW(i * 2 + k, 11, 0.7, 0.4, 0);
      }
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
  };
  update(0);
  group.add(mesh);
  return { group, cars: { mesh, update } };
}

/**
 * The ground as it is drawn. Where it is steep, near the bridge, the rock is
 * broken into beds with ledges between them, and each block of a bed stands
 * out more or less than its neighbours.
 */
function rockAt(x: number, z: number, u: number): number[] {
  const y = groundHeight(x, z);
  const steep = sstep(0.55, 1.1, Math.abs(groundHeight(x + 2, z) - groundHeight(x - 2, z)) / 4) * (1 - sstep(20, 60, z)) * sstep(-330, -200, z) * sstep(QUAY + 1, QUAY + 5, y);
  if (steep <= 0) return [x, y, z];
  // The beds dip a little, and their height varies along the bank.
  const bed = 5.2;
  const v = (y + z * 0.09 + noise2(z * 0.05, x * 0.05) * 5) / bed;
  const k = Math.floor(v);
  const block = Math.floor(z / 6.5 + h2(k, 3) * 5);
  const ledge = (sstep(0.12, 0.62, v - k) - (v - k)) * bed;
  const out = (h2(k, block) - 0.35) * 3.2 + (noise2(z * 0.35, y * 0.35) - 0.5) * 1.4;
  return [x - Math.sign(u) * out * steep, y + ledge * 0.75 * steep, z + (h2(block, k) - 0.5) * 1.2 * steep];
}

function terrain(): Mesh {
  // Finer near the bridge: rows and columns are not evenly spaced.
  const xs: number[] = [];
  for (let u = -560; u <= 560;) { xs.push(u); u += Math.abs(Math.abs(u) - 130) < 36 ? 2 : Math.abs(Math.abs(u) - 120) < 60 ? 4 : 14; }
  const zs: number[] = [];
  for (let z = 520; z >= -1100;) { zs.push(z); z -= z > -130 && z < 62 ? 2.6 : z > -160 && z < 120 ? 5 : 15; }
  const pos: number[] = [];
  const idx: number[] = [];
  for (const z of zs) for (const u of xs) {
    const x = u + bend(z);
    pos.push(...rockAt(x, z, u));
  }
  const W = xs.length;
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < W - 1; i++) {
    const o = j * W + i;
    idx.push(o, o + 1, o + W, o + 1, o + W + 1, o + W);
  }
  // The quay walls: vertical, so they are not left to the height grid.
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(new BufferAttribute(new Uint32Array(idx), 1));
  g.computeVertexNormals();
  const m = new Mesh(g, material({
    side: 2,
    vertexShader: /* glsl */ `
      out vec3 vP; out vec3 vN;
      void main() { vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; uniform vec3 uEye;
      // Granite splits in blocks: which one (its tilt and its shade), and how
      // far the nearest joint is. Between a square and a round cell.
      vec4 blocks(vec2 p) {
        vec2 i = floor(p), f = p - i, c = i; float a = 9., b = 9.;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(x, y), q = i + g;
          vec2 r = abs(g + .5 + (vec2(hash21(q), hash21(q + 71.3)) - .5) * .9 - f);
          float d = mix(length(r), max(r.x, r.y), .6);
          if (d < a) { b = a; a = d; c = q; } else if (d < b) b = d;
        }
        return vec4(hash21(c + 3.) - .5, hash21(c + 9.) - .5, b - a, hash21(c + 27.));
      }
      void main() {
        ABOVE_WATER
        vec3 n = normalize(vN); if (n.y < 0.) n = -n;
        float d = length(vP - uEye), fine = exp(-d / 500.);
        // Granite where it is steep, scrub where it is not. The rock is read
        // from the side it faces, so it does not smear along the slope.
        float f = fbm(vP.xz * .09);
        float w = n.z * n.z / (n.x * n.x + n.z * n.z + 1e-4);
        vec3 side = normalize(vec3(-n.z, 0., n.x) + 1e-4), n0 = n;
        float along = mix(vP.z, vP.x, smoothstep(.35, .65, w));
        // Up the wall, or out along the slope where it leans: either way the
        // pattern is never stretched.
        vec2 q0 = vec2(along, vP.y * .85 + abs(vP.x) * .5 * (1. - smoothstep(.35, .65, w)) + along * .09);
        q0 += (vec2(noise(q0 * .9), noise(q0 * .9 + 40.)) - .5) * .45;
        float pxm = length(fwidth(vP));
        vec4 big = blocks(q0 / vec2(4.6, 2.5)), sml = blocks(q0 / vec2(1.25, .72) + 13.);
        float fb = clamp(1.5 - pxm / 1.6, 0., 1.), fs = clamp(1.5 - pxm / .5, 0., 1.);
        float cliff = 1. - smoothstep(.72, .92, n0.y);
        n = normalize(n + cliff * ((side * big.x + vec3(0., 1., 0.) * big.y) * .62 * fb + (side * sml.x + vec3(0., 1., 0.) * sml.y) * .42 * fs));
        // The broken surface of each face.
        float g0 = fbm(q0 * 1.9), g1 = fbm(q0 * 1.9 + vec2(.16, 0.)), g2 = fbm(q0 * 1.9 + vec2(0., .16));
        n = normalize(n + cliff * fs * (side * (g0 - g1) + vec3(0., 1., 0.) * (g0 - g2)) * 2.6);
        float rock = smoothstep(.90, .62, n0.y + (f - .5) * .5);
        float joint = (1. - smoothstep(.0, .015 + .15 * smoothstep(.35, .65, g0), big.z)) * .42 * fb * smoothstep(.36, .56, g0);
        joint = max(joint, (1. - smoothstep(.0, .02 + .12 * smoothstep(.4, .7, g1), sml.z)) * .22 * fs * smoothstep(.40, .58, g1));
        vec3 stone_ = mix(vec3(.205, .176, .136), vec3(.170, .160, .142), big.w) * (.62 + .22 * mix(.5, big.w, fb) + .16 * mix(.5, sml.w, fs) + .55 * mix(.45, g0, fs));
        // Water runs down it and leaves lichen; soil and grass stay on the ledges.
        stone_ *= .62 + .5 * smoothstep(.25, .65, noise(vec2(along * .55, vP.y * .09)));
        stone_ *= 1. - joint;
        float scrub = noise(vP.xz * .9);
        vec3 grass = vec3(.044, .047, .029) * (.3 + 1.5 * f * mix(1., 1.6 * scrub, fine));
        float green = smoothstep(.50, .72, n0.y * .45 + n.y * .30 + .55 * fbm(q0 * .16 + 7.) + .12 * (g0 - .5)) * cliff;
        vec3 c = mix(grass, mix(stone_, grass * .9, green), rock);
        float quay = smoothstep(7.4, 6.4, vP.y) * step(.8, n.y);
        vec2 sq = vP.xz / 1.1, sw = fwidth(sq);
        float slab = mix(1., .82 + .3 * hash21(floor(sq)) - .25 * max(smoothstep(.44 - sw.x, .5, abs(fract(sq.x) - .5)), smoothstep(.44 - sw.y, .5, abs(fract(sq.y) - .5))), clamp(1.3 - max(sw.x, sw.y) * 1.6, 0., 1.));
        c = mix(c, vec3(.20, .185, .165) * slab * (.75 + .5 * fbm(vP.xz * .22)), quay);
        if (vP.y < 6. && n.y < .9) {
          vec2 q = vec2(vP.z, vP.y) / vec2(1.8, .8); q.x += .5 * mod(floor(q.y), 2.);
          c = vec3(.25, .225, .19) * mix(.7, 1.1, mix(.5, hash21(floor(q)), fine)) * mix(.3, 1., smoothstep(.3, 1.8, vP.y));
        }
        // Lamps on the quay leave pools of light, 17 m apart.
        float k = vP.z > 8. ? 17. : 27.;
        float pool = exp(-pow((fract((vP.z - (k > 20. ? -30. : 12.)) / k + .5) - .5) * k / 5.2, 2.));
        vec3 l = ${AMBER} * (.09 + .14 * pool) * exp(-max(vP.y - 6., 0.) / 7.) * mix(.45, 1., smoothstep(2., 6., vP.y));
        // Floodlights along both cliffs, each at the foot of the rock, raking it from below.
        float bank = sign(vP.x);
        if (vP.y > 5.) for (int i = 0; i < 4; i++) {
          vec3 v = vec3(bank * 101., 7.5, 20. - 33. * float(i)) - vP; float r = length(v);
          l += ${AMBER} * (i == 1 ? 1.15 : .85) * clamp(dot(n, v / r) * .72 + .24, 0., 1.) / (1. + r * r / 520.) * smoothstep(-280., -120., vP.z);
        }
        l += vec3(.020, .024, .032) + vec3(.022, .0125, .0055);
        // Between the houses of the old town: lanes, steps and yards, lit from them.
        float town = smoothstep(26., 40., vP.z) * smoothstep(-122., -130., vP.x) * smoothstep(-340., -300., vP.x);
        vec2 st2 = vP.xz / vec2(.42, 2.4), sw2 = fwidth(st2);
        float steps_ = mix(.8, .6 + .5 * step(.25, fract(st2.x)), clamp(1.2 - sw2.x * 2., 0., 1.));
        c = mix(c, vec3(.19, .165, .13) * steps_, town * .8);
        l += ${AMBER} * town * (.05 + .30 * pow(noise(vP.xz * .10 + 5.), 3.));
        outColor = vec4(haze(c * l, uEye, vP), 1.);
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

/**
 * Façades. Windows are computed in metres on the wall; where a window gets
 * smaller than a couple of pixels it turns into its average, so the distant
 * town does not twinkle when the camera moves.
 */
function facadeMaterial() {
  return material({
    vertexShader: /* glsl */ `
      in vec3 aUv; in vec4 aCol; in vec4 aDim;
      out vec3 vP; out vec3 vN; out vec3 vUv; flat out vec4 vCol; flat out vec4 vDim;
      void main() { vP = position; vN = normal; vUv = aUv; vCol = aCol; vDim = aDim; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; in vec3 vUv; flat in vec4 vCol; flat in vec4 vDim;
      uniform vec3 uEye;
      float box(vec2 p, vec2 h, vec2 aa) { vec2 d = smoothstep(h + aa, h - aa, abs(p)); return d.x * d.y; }
      void main() {
        ABOVE_WATER
        vec3 n = normalize(vN);
        float kind = vUv.z;
        vec2 uv = vUv.xy;
        vec3 col = vCol.rgb, emit = vec3(0.);
        float seed = vCol.a;
        vec2 fw = fwidth(uv);
        float up = max(uv.y, 0.);
        if (kind < .5 || (kind > 1.5 && kind < 2.5) || kind > 3.5 && kind < 4.5) {
          bool grand = kind > 1.5;
          // No two houses share the same storeys, bays or windows.
          float s1 = hash11(seed * 173.3), s2 = hash11(seed * 419.7), s3 = hash11(seed * 757.1);
          float floorH = grand ? 6.2 : mix(2.65, 3.55, s1);
          float wide = grand ? 4.6 : mix(1.45, 2.65, s2);
          float n1 = max(1., floor(vDim.x / wide + .25));
          wide = vDim.x / n1;
          vec2 cell = vec2(floor(uv.x / wide), floor(uv.y / floorH));
          vec2 p = vec2(fract(uv.x / wide) - .5, fract(uv.y / floorH) - .5) * vec2(wide, floorH);
          float id = hash21(cell + floor(seed * 911.) * 1.7 + 3.);
          float inside = step(0., uv.y) * step(uv.y, vDim.y - .3);
          // The palace: a low ground floor, a tall main one, small windows on top.
          float level = cell.y;
          vec2 half_ = grand ? (level < .5 ? vec2(.72, 1.25) : level < 1.5 ? vec2(.86, 2.15) : level < 2.5 ? vec2(.80, 1.65) : vec2(.70, .85))
            : vec2(mix(.40, .62, s3), mix(.74, 1.18, fract(s3 * 7.3)));
          bool shop = !grand && cell.y < .5 && vDim.w > .85;
          if (shop) half_ = vec2(min(wide * .36, .95), 1.22);
          vec2 aa = fw * .6 + .012;
          float detail = clamp(1.6 - max(fw.x, fw.y) * 1.7, 0., 1.);
          float frame = box(p, half_ + .17, aa) * inside;
          float glass = box(p, half_, aa) * inside;
          // Some houses have arched heads; so has the palace's main floor.
          if ((!grand && s2 > .72) || (grand && level > .5 && level < 1.5)) {
            vec2 a = vec2(p.x, p.y - half_.y + half_.x);
            if (a.y > 0.) { float ra = length(a); glass *= smoothstep(half_.x + aa.x, half_.x - aa.x, ra); frame *= smoothstep(half_.x + .17 + aa.x, half_.x + .17 - aa.x, ra); }
          }
          float bars = max(smoothstep(.045 + aa.x, .045 - aa.x, abs(p.x)), smoothstep(.045 + aa.y, .045 - aa.y, abs(p.y - .32)));
          // Who is at home, what lamp they have, and whether the shutters are closed.
          float home = hash11(seed * 531.); // some houses are full, some asleep
          float lit = step(grand ? .86 : shop ? .45 : mix(.68, .97, home), id);
          float h2 = fract(id * 57.3), h3 = fract(id * 311.7);
          vec3 lampC = h2 < .72 ? mix(vec3(1., .52, .17), vec3(1., .67, .34), h3) : h2 < .965 ? vec3(1., .82, .58) : vec3(.55, .74, 1.);
          float curtain = .55 + .45 * smoothstep(-half_.y, half_.y, p.y) * step(.4, h3) + .25 * (1. - step(.4, h3));
          float edge = 1. - .45 * smoothstep(.2, 1., abs(p.x) / half_.x);
          vec3 on = lampC * (shop ? .5 + 1.1 * h3 : .35 + 1.5 * h3 * h3) * curtain * edge;
          // Someone turns a light on or off every now and then, slowly.
          float beat = uTime / (24. + 40. * h2) + h3 * 9.;
          on *= mix(1., smoothstep(0., .02, fract(beat)) * step(.35, hash11(floor(beat) + id * 91.)), step(.90, h2));
          float area = (4. * half_.x * half_.y) / (wide * floorH) * inside;
          if (grand) {
            // Pilasters between groups of bays, string courses, pediments.
            float bay = abs(fract(uv.x / (wide * 3.)) - .5) * wide * 3.;
            float pil = smoothstep(wide * 1.5 - .42 - aa.x, wide * 1.5 - .42 + aa.x, bay);
            float ped = level > .5 && level < 1.5 ? step(abs(p.x), 1.35) * smoothstep(aa.y + .05, -aa.y, abs(p.y - 2.62 + abs(p.x) * .42) - .14) : 0.;
            col *= 1. + (.22 * pil + .30 * ped) * detail * (1. - glass);
            col *= 1. - .38 * detail * smoothstep(.16, .0, abs(p.y + floorH * .5 - .32) - .05);
          } else if (s1 > .80) {
            // Tiled fronts, blue or green on white.
            vec2 tq = fract(uv / .28) - .5;
            float tile = smoothstep(.34, .26, length(tq));
            vec3 glaze = mix(vec3(.60, .62, .60), s2 > .5 ? vec3(.12, .22, .42) : vec3(.16, .32, .24), mix(.42, tile, clamp(1.4 - max(fw.x, fw.y) * 9., 0., 1.)));
            col = mix(col, glaze, .8);
          }
          col = mix(col, vec3(.62, .58, .50) * .85, frame * .65 * detail);
          // Shutters: painted, some closed.
          if (!grand && s3 > .55 && cell.y > .5) {
            vec3 paintS = s2 > .5 ? vec3(.05, .13, .08) : vec3(.20, .05, .035);
            float leaf = step(half_.x + .06, abs(p.x)) * step(abs(p.x), half_.x * 2. + .02) * step(abs(p.y), half_.y);
            float shut = step(.80, fract(id * 91.7));
            col = mix(col, paintS * (.8 + .4 * step(.5, fract(p.y * 9.))), max(leaf * (1. - shut), 0.) * .85 * detail);
            if (shut > .5) { col = mix(col, paintS, glass * detail); glass *= 1. - detail; }
          }
          float g = mix(area, glass * (1. - .8 * bars), detail);
          col = mix(col, vec3(.018, .021, .027), g);
          emit = on * lit * g;
          // Stone courses between floors, and stains that run down.
          float course = smoothstep(.13 + aa.y, .13 - aa.y, abs(p.y + floorH * .5 - .1));
          col *= 1. + .25 * course * detail * (1. - g);
          col *= .78 + .3 * noise(uv * vec2(1.6, .35) + seed * 40.);
          // Wrought-iron balconies on some floors of the old houses.
          if (!grand && !shop && hash11(cell.y + seed * 77.) > .52 && cell.y > .5) {
            float bal = step(abs(p.y + 1.02), .46) * step(abs(p.x), half_.x + .28);
            float rail = max(smoothstep(.05 + aa.y, .05 - aa.y, abs(p.y + .60)), .55 * step(.5, fract(p.x * 5.5)));
            rail = mix(.5, rail, clamp(1.4 - fw.x * 9., 0., 1.));
            col *= 1. - bal * rail * .7 * detail;
            emit *= 1. - bal * rail * .7 * detail;
          }
        } else if (kind < 1.5) {
          float rows = mix(.5, fract(uv.x * 2.4), clamp(1.5 - fw.x * 5., 0., 1.));
          col *= (.62 + .55 * rows) * (.7 + .5 * noise(vP.xz * .7));
        } else if (kind > 8.5) {
          // The rose window: twelve petals of glass, lit from the nave.
          float r = length(uv), a = atan(uv.y, uv.x);
          float petal = smoothstep(.06, .12, abs(sin(a * 6.)) * r) * step(.30, r) * step(r, .80) + step(r, .22) + step(.86, r) * step(r, .97) * step(.25, abs(sin(a * 12.)));
          emit = col * mix(vec3(.9, .8, .9), vec3(1.1, .9, .6), hash11(floor(a * 1.91) + 9.)) * clamp(petal, 0., 1.) * 1.1;
          col = vec3(.35, .32, .27);
        } else if (kind > 7.5) {
          col *= .7 + .3 * uv.y / 6.;
        } else if (kind > 6.5) {
          col *= .78 + .3 * noise(uv * vec2(1.6, .9) + seed * 40.);
          col *= 1. - .85 * smoothstep(.34 + fw.x, .34 - fw.x, length(vec2(uv.x - vDim.x * .5, uv.y - vDim.y + 1.6)));
        } else if (kind > 5.5) {
          // Quay: granite courses, weed and damp below the tide line.
          vec2 q = vec2(uv.x / 1.7, vP.y / .62); q.x += .5 * mod(floor(q.y), 2.);
          vec2 w = fwidth(q), f = abs(fract(q) - .5);
          float thin = clamp(1.3 - max(w.x, w.y) * 1.6, 0., 1.);
          float joint = max(smoothstep(.47 - w.x, .5, f.x), smoothstep(.45 - w.y, .5, f.y));
          if (n.y < .5) col *= mix(1., mix(.82, 1.1, hash21(floor(q))) * (1. - .30 * joint), thin);
          col *= .8 + .4 * (n.y > .5 ? fbm(vP.xz * .4) : fbm(vec2(uv.x * .5, vP.y * .9)));
          col = mix(vec3(.016, .021, .012), col, smoothstep(.5, 2.8, vP.y + .7 * fbm(vec2(uv.x * .35, vP.y * .8))));
        } else if (kind > 4.5) {
          // Leaves: an outline that is not a ball's, and light only on some.
          vec3 v = normalize(uEye - vP);
          vec3 b3 = abs(n); b3 /= b3.x + b3.y + b3.z;
          #define LEAF(s) (noise(vP.zy * s) * b3.x + noise(vP.xz * s + 7.) * b3.y + noise(vP.xy * s + 3.) * b3.z)
          float leaf = LEAF(2.1), twig = mix(.5, LEAF(6.3), clamp(1.4 - length(fwidth(vP)) * 4., 0., 1.));
          if (abs(dot(n, v)) < .50 * leaf + .42 * twig - .02) discard;
          // Dark inside the crown, lighter on top and at the tips.
          col *= (.25 + 1.3 * leaf * leaf) * (.45 + 1.1 * twig) * (.7 + .6 * clamp(n.y, 0., 1.));
        } else {
          col *= .66 + .6 * fbm(vec2(uv.x * .5, uv.y * .25) + seed * 9.);
          // Ashlar, while its blocks are large enough to be seen.
          vec2 m = vec2(uv.x / 1.15, uv.y / .55) * (vDim.w > 1. ? 1.7 : 1.); m.x += .5 * mod(floor(m.y), 2.) + hash11(floor(m.y)) * .3;
          vec2 mw = fwidth(m), mf = abs(fract(m) - .5);
          float mj = max(smoothstep(.46 - mw.x, .5, mf.x), smoothstep(.43 - mw.y, .5, mf.y));
          col *= mix(1., mix(.72, 1.18, hash21(floor(m) + seed)) * (1. - .38 * mj), clamp(1.3 - max(mw.x, mw.y) * 1.7, 0., 1.) * step(abs(n.y), .5));
          vec2 q = vec2(fract(uv.x / 5.) - .5, fract(uv.y / 9.) - .5) * vec2(5., 9.);
          if (vDim.x < 40. && kind < 3.1) col *= 1. - .75 * box(q, vec2(.7, 1.9), fw + .02) * step(6., uv.y) * step(abs(n.y), .5);
        }
        // Where a house meets the ground there is dirt and shadow.
        if (kind < .5) {
          col *= .55 + .45 * smoothstep(-.2, 1.6, uv.y);
          // Below its floor a house stands on a wall of rubble granite.
          if (uv.y < 0.) {
            vec2 m = vec2(uv.x / .95, uv.y / .5); m.x += .5 * mod(floor(m.y), 2.) + hash11(floor(m.y)) * .4;
            vec2 mw = fwidth(m), mf = abs(fract(m) - .5);
            float mj = max(smoothstep(.45 - mw.x, .5, mf.x), smoothstep(.40 - mw.y, .5, mf.y));
            col = vec3(.24, .21, .165) * mix(.85, mix(.65, 1.2, hash21(floor(m) + seed)) * (1. - .5 * mj), clamp(1.3 - max(mw.x, mw.y) * 1.7, 0., 1.));
            col = mix(col, vec3(.030, .040, .020), smoothstep(.48, .64, fbm(uv * vec2(.5, .3) + seed * 31.)) * .85);
          }
        }
        // Street lamps light the walls from below, in pools; roofs only get the sky.
        float street = vDim.w;
        float k = vP.x > -140. && vP.z > 8. ? 17. : 13.;
        float pool = .45 + .75 * exp(-pow((fract((vP.z - 12.) / k + .5) - .5) * k / 5.5, 2.));
        float reach = street > 1.05 ? 34. : 8.5;
        float wash = street * exp(-up / reach) * pool;
        if (street > 1.05) {
          // Monuments have projectors at their feet: a fan of light from each.
          float fan = abs(fract(uv.x / 7.2) - .5) * 7.2;
          float beam = exp(-pow(fan / (1.1 + up * .17), 2.)) * exp(-up / 13.);
          wash = street * (.20 + .30 * exp(-up / 20.) + .75 * beam) * .78;
        }
        // Below the lane a retaining wall goes down into the dark, and ivy hangs on it.
        if (kind > 2.5 && kind < 3.5 && uv.y < 0.) {
          wash *= exp(uv.y / 2.6);
          col = mix(col, vec3(.028, .036, .018), smoothstep(.42, .62, fbm(vec2(uv.x * .45 + seed * 31. + vP.z * .11, uv.y * .28))) * .85);
        }
        if (kind > .5 && kind < 1.5) wash *= .10;
        if (kind > 4.5 && kind < 5.5) wash = .10;
        if (kind > 5.5 && kind < 6.5) wash = (.13 + .10 * pool) * mix(.4, 1., smoothstep(1., 6., vP.y));
        vec3 l = ${AMBER} * wash * .78 * (.55 + .45 * clamp(n.x * -sign(vP.x) + .35, 0., 1.));
        l += vec3(.020, .024, .033) * (.55 + .45 * n.y) + vec3(.026, .0145, .006);
        // The bridge's own floodlights reach the first houses.
        float bl = 1. / (1. + dot(vP - vec3(sign(vP.x) * 88., 24., 0.), vP - vec3(sign(vP.x) * 88., 24., 0.)) / 1500.);
        l += ${AMBER} * .30 * bl * bridgePower(sign(vP.x) * 88., 5.);
        outColor = vec4(haze(col * l + emit, uEye, vP), 1.);
      }`,
  });
}

/**
 * Rabelos, the flat-bottomed boats that carried the port wine, moored off
 * Gaia: a shallow hull with raised ends, the mast, barrels, a lantern.
 */
function boats(lamps: Lamp[]): Group {
  const g = new Group();
  const mat = material({
    side: 2,
    vertexShader: /* glsl */ `
      in vec4 aTint; out vec3 vP; out vec3 vN; out vec4 vT; out float vL;
      void main() {
        vec3 p = position; float ph = modelMatrix[3].x;
        float roll = sin(uTime * .8 + ph) * .022, pitch = sin(uTime * .63 + ph * 2.) * .008;
        p.y += p.z * roll + p.x * pitch + sin(uTime * .7 + ph) * .06;
        p.z -= p.y * roll;
        vec4 w = modelMatrix * vec4(p, 1.); vP = w.xyz; vT = aTint; vL = position.x;
        vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; in vec4 vT; in float vL; uniform vec3 uEye;
      void main() {
        vec3 n = normalize(vN); vec3 v = normalize(uEye - vP); if (dot(n, v) < 0.) n = -n;
        vec3 l = vec3(.022, .026, .034) + ${AMBER} * .05;
        l += ${AMBER} * .34 * clamp(dot(n, normalize(vec3(.75, .5, .25))) * .8 + .2, 0., 1.);
        l += ${AMBER} * .16 * clamp(dot(n, normalize(vec3(-.4, .35, -.85))), 0., 1.) * bridgePower(0., 2.);
        // Strakes follow the sheer; each overlaps the next and throws a shadow.
        float st = vT.a * 7., line_ = fract(st), wl = fwidth(st);
        float lan = 1.1 / (1. + pow(vL + 5.2, 2.) * .22 + pow(vP.y - 3.5, 2.) * .35);
        l += vec3(1., .60, .26) * lan * .55 * step(-.2, vP.y);
        float planks = vT.a < 0. ? 1. : mix(1., .55 + .5 * smoothstep(0., .28 + wl, line_), clamp(1.4 - wl * 2., 0., 1.));
        vec3 c = vT.rgb * planks * (.75 + .4 * noise(vec2(vL * 1.5, vP.y * 6.)));
        c *= mix(.35, 1., smoothstep(.05, .5, vP.y));
        outColor = vec4(haze(c * l, uEye, vP), 1.);
      }`,
  });
  const hull = new BufferGeometry();
  const pos: number[] = [];
  /** Colour, and the place across the planking (−1: not planked). */
  const tint: number[] = [];
  const idx: number[] = [];
  const wood = [0.060, 0.043, 0.030];
  const red = [0.085, 0.030, 0.022];
  const plank = [0.075, 0.057, 0.040];
  const cream = [0.21, 0.165, 0.10];
  const L = 10.6;
  const NX = 48;
  const NR = 14;
  // Long, low and flat-bottomed, both ends sharp, the bow a little higher.
  const sheer = (t: number) => 0.92 + 0.62 * t * t + (t > 0 ? 0.75 * t ** 5 : 0.30 * t ** 6);
  const beam = (t: number) => 2.25 * Math.max(0, 1 - Math.abs(t) ** 2.7) ** 0.8;
  const keel = (t: number) => -0.45 + (sheer(t) + 0.1) * Math.abs(t) ** 7;
  for (let i = 0; i <= NX; i++) {
    const t = (i / NX) * 2 - 1;
    const y1 = sheer(t);
    const y0 = keel(t);
    for (let j = 0; j <= NR; j++) {
      // Down the side, round the bilge, along the flat bottom and up again.
      const u = (j / NR) * 2 - 1;
      const side = Math.min(1, Math.abs(u) / 0.42);
      const down = Math.max(0, (Math.abs(u) - 0.42) / 0.58);
      const half = beam(t) * (0.70 * side ** 0.8 + 0.30 * down) + 0.03;
      pos.push(t * L, y0 + (y1 - y0) * down ** 1.25, Math.sign(u) * half);
      const c = down > 0.86 ? cream : down > 0.62 ? red : wood;
      tint.push(...c, down);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NR; j++) {
    const o = i * (NR + 1) + j;
    idx.push(o, o + 1, o + NR + 1, o + 1, o + NR + 2, o + NR + 1);
  }
  const tube = (a: number[], b: number[], r0: number, r1: number, c: number[], n = 7) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const l = Math.hypot(...d);
    const w = d.map((v) => v / l);
    const h = Math.abs(w[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = [w[1] * h[2] - w[2] * h[1], w[2] * h[0] - w[0] * h[2], w[0] * h[1] - w[1] * h[0]];
    const ul = Math.hypot(...u);
    u.forEach((v, k) => { u[k] = v / ul; });
    const q = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
    const o = pos.length / 3;
    for (const [p, r] of [[a, r0], [b, r1]] as [number[], number][]) for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2;
      pos.push(...p.map((v, m) => v + r * (Math.cos(t) * u[m] + Math.sin(t) * q[m])));
      tint.push(...c, -1);
    }
    for (let k = 0; k < n; k++) { const m = (k + 1) % n; idx.push(o + k, o + m, o + n + k, o + m, o + n + m, o + n + k); }
    for (let k = 1; k < n - 1; k++) idx.push(o + n, o + n + k, o + n + k + 1, o, o + k + 1, o + k);
  };
  const flat = (p: number[][], c: number[]) => {
    const o = pos.length / 3;
    for (const v of p) { pos.push(...v); tint.push(...c, -1); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  // The deck, well below the gunwale; open in the middle, over the bilge.
  for (let i = 0; i < NX; i++) {
    const t0 = (i / NX) * 2 - 1;
    const t1 = ((i + 1) / NX) * 2 - 1;
    const hold = t0 > -0.42 && t1 < 0.2;
    const y = (t: number) => (hold ? 0.05 : sheer(t) - 0.42);
    const w = (t: number) => beam(t) * (hold ? 0.72 : 0.93);
    flat([[t0 * L, y(t0), -w(t0)], [t1 * L, y(t1), -w(t1)], [t1 * L, y(t1), w(t1)], [t0 * L, y(t0), w(t0)]], hold ? wood : plank);
    // Gunwale and rubbing strake.
    for (const z of [-1, 1]) {
      tube([t0 * L, sheer(t0), z * (beam(t0) + 0.03)], [t1 * L, sheer(t1), z * (beam(t1) + 0.03)], 0.075, 0.075, cream, 5);
      tube([t0 * L, sheer(t0) - 0.30, z * (beam(t0) * 0.985 + 0.03)], [t1 * L, sheer(t1) - 0.30, z * (beam(t1) * 0.985 + 0.03)], 0.045, 0.045, wood, 4);
    }
  }
  tube([L, sheer(1) - 0.5, 0], [L + 0.35, sheer(1) + 0.55, 0], 0.13, 0.09, wood);
  tube([-L, sheer(-1) - 0.5, 0], [-L - 0.2, sheer(-1) + 0.35, 0], 0.13, 0.09, wood);
  for (const t of [-0.44, -0.12, 0.21]) tube([t * L, sheer(t) - 0.12, -beam(t)], [t * L, sheer(t) - 0.12, beam(t)], 0.10, 0.10, plank, 5);
  // Mast, the yard lowered and slung fore and aft with the sail furled on it.
  tube([1.6, 0, 0], [1.45, 11.8, 0], 0.14, 0.07, wood);
  for (let k = 0; k < 8; k++) {
    const at = (q: number) => [-3.6 + q * 1.25, 3.0 + q * 0.42, 0.42];
    const fat = (q: number) => 0.10 + 0.17 * Math.sin((Math.PI * (q + 0.6)) / 9.2) + (q % 2 ? 0.035 : 0);
    tube(at(k), at(k + 1), fat(k), fat(k + 1), [0.30, 0.265, 0.20], 8);
  }
  for (const z of [-1, 1]) for (const x of [0.1, 2.9]) tube([1.46, 10.6, 0], [x, 1.0, z * 2.1], 0.022, 0.022, wood, 4);
  tube([1.45, 11.6, 0], [L * 0.98, sheer(1), 0], 0.022, 0.022, wood, 4);
  tube([1.45, 11.6, 0], [-L * 0.97, sheer(-1), 0], 0.022, 0.022, wood, 4);
  // The apegadas: the high platform the helmsman stands on, and his long oar.
  const hx = -L * 0.62;
  for (const x of [hx - 1.1, hx + 1.1]) for (const z of [-1.05, 1.05]) tube([x, 0.8, z], [x, 2.75, z], 0.07, 0.07, wood, 5);
  for (let k = 0; k < 6; k++) tube([hx - 1.25 + k * 0.5, 2.82, -1.25], [hx - 1.25 + k * 0.5, 2.82, 1.25], 0.13, 0.13, plank, 4);
  tube([hx + 1.4, 3.75, 0.1], [-L * 1.12, 1.35, 0.25], 0.07, 0.10, plank);
  tube([-L * 1.12, 1.35, 0.25], [-L * 1.62, -0.35, 0.36], 0.10, 0.30, plank, 5);
  // Barrels of port in two tiers, with their hoops.
  const cask = (x: number, y: number, z: number) => {
    const oak = [0.115, 0.074, 0.044];
    const q = [0, 0.16, 0.42, 0.68, 0.84];
    const rad = [0.36, 0.42, 0.46, 0.42, 0.36];
    for (let k = 0; k < 4; k++) tube([x + q[k], y, z], [x + q[k + 1], y, z], rad[k], rad[k + 1], oak, 12);
    for (const h of [0.14, 0.66]) tube([x + h, y, z], [x + h + 0.06, y, z], 0.445, 0.445, [0.03, 0.03, 0.03], 12);
  };
  for (let i = 0; i < 6; i++) {
    for (const z of [-0.98, 0, 0.98]) cask(-4.35 + i * 0.95, 0.52, z);
    if (i < 5) for (const z of [-0.49, 0.49]) cask(-3.9 + i * 0.95, 1.34, z);
  }
  hull.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  hull.setAttribute('aTint', new BufferAttribute(new Float32Array(tint), 4));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  for (const [x, z, a, s] of [[74, 176, 1.28, 1.05], [80, 150, 1.36, 1], [82.5, 128, 1.42, 1], [-84, 236, 1.6, 1], [-83, 262, 1.52, 1]]) {
    const m = new Mesh(hull, mat);
    m.position.set(x, 0.05, z);
    m.rotation.y = a;
    m.scale.setScalar(s);
    g.add(m);
    lamps.push({ p: [x - Math.cos(a) * 5.2 * s, 3.5, z + Math.sin(a) * 5.2 * s], c: [16, 9, 3.6], r: 0.12 });
  }
  return g;
}
