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
  const rough = (noise2(x * 0.03, z * 0.03) - 0.5) * 9 + (noise2(x * 0.11, z * 0.11) - 0.5) * 3;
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
  /** Metres along and up the wall; floor count; kind (0 wall, 1 roof, 2 palace, 3 plain stone, 4 monastery). */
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
  house(x: number, y: number, z: number, w: number, d: number, h: number, ang: number, col: number[], seed: number, o: { kind?: number; roof?: number; lamp?: number; roofCol?: number[]; base?: number } = {}) {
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

export function buildCity(): { group: Group; cars: { mesh: Mesh; update(t: number): void } } {
  const R = rng(1886);
  const b = new Builder();
  const lamps: Lamp[] = [];
  const pick = () => PAINT[Math.floor(R() * PAINT.length)];

  // ---- Ribeira: the first row on the quay, wall to wall.
  for (let z = 26; z < 470;) {
    const w = 5 + R() * 2.6;
    const h = 14 + R() * 6.5;
    if (z > 190 && z < 212) { z += 22; continue; } // Praça da Ribeira
    b.house(-122 - R() * 0.8, QUAY, z + w / 2, w, 13, h, 0, pick(), R(), { lamp: 0.55 + R() * 0.45, roof: 1.6 + R() });
    z += w;
  }
  // The arches and the wall under the houses near the bridge (Muro dos Bacalhoeiros).
  // ---- The old town, in terraces up the hill.
  for (let row = 0; row < 19; row++) {
    const d = 38 + row * 12.4;
    for (let z = 34 + R() * 8; z < 500;) {
      const w = 5 + R() * 4.6;
      const x = -92 - d - (R() - 0.5) * 7;
      const y = groundHeight(x + 5, z);
      if (R() > 0.1) b.house(x, y, z + w / 2, w * 0.98, 8 + R() * 4, 5 + R() * 6.5, (R() - 0.5) * 0.55, pick(), R(), { lamp: 0.08 + R() ** 2.2 * 0.95, roof: 1.5 + R() * 1.3 });
      if (R() < 0.22) lamps.push({ p: [x + 9, y + 4.6, z], c: [15, 8, 2.8], r: 0.2 });
      z += w + (R() < 0.2 ? 3 + R() * 9 : 0);
    }
  }
  // ---- Above the cliff and upstream on the north bank (Fontainhas).
  for (let z = 20; z > -900;) {
    const w = 7 + R() * 9;
    for (let row = 0; row < 4; row++) {
      const x = bend(z) - 92 - 66 - row * 17 - R() * 6;
      if (z > -14 && row < 1) continue;
      if (R() < 0.2) continue;
      const y = groundHeight(x + 5, z);
      b.house(x, y, z, w * 0.95, 11, 7 + R() * 8, face(z) + (R() - 0.5) * 0.4, pick(), R(), { lamp: 0.08 + R() ** 2 * 0.8, roof: 1.5 + R() });
      if (R() < 0.25) lamps.push({ p: [x + 9, y + 5, z], c: [14, 7.4, 2.6], r: 0.2 });
    }
    // A few houses at the foot of the cliff.
    if (z < -60 && R() < 0.5) {
      const x = bend(z) - 92 - 20 - R() * 4;
      b.house(x, QUAY, z, w * 0.8, 9, 6 + R() * 6, face(z), pick(), R(), { lamp: 0.5, roof: 1.6 });
    }
    z -= w + R() * 3;
  }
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
      b.house(x, level, z, 7.05, 8, 5 + R() * 6, ang, pick(), R(), { lamp: 0.18 + R() ** 2 * 0.6, roof: 1.6 });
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

  // ---- Landmarks.
  const stone = [0.60, 0.555, 0.46];
  // Bishop's Palace: the big pale block above the Ribeira.
  const py = groundHeight(-236, 108) - 1;
  b.house(-240, py, 108, 58, 40, 25, 0.06, [0.72, 0.69, 0.61], 0.37, { kind: 2, lamp: 1.06, roof: 5 });
  // The cathedral: two square towers with small domes, and the nave.
  for (const dz of [-8, 8]) {
    b.house(-286, py + 4, 74 + dz, 7.5, 7.5, 34, 0, stone, 0.2, { kind: 3, lamp: 1.1, roof: 0 });
    b.lathe(-286, py + 38, 74 + dz, [[3.6, 0], [3.5, 1.8], [2.6, 3.6], [0.9, 4.8], [0.5, 6.4], [0, 7]], 14, 3, stone, 0.3, 1.1);
  }
  b.house(-304, py + 4, 74, 23, 34, 22, 0, stone, 0.5, { kind: 3, lamp: 1.1, roof: 4 });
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
  for (let z = 26; z < 420; z += 19) lamps.push({ p: [96, QUAY + 5.6, z], c: [40, 23, 9.5], r: 0.26 });
  // The Infante bridge far behind: a slim deck with its own chain of lamps.
  const far = -560;
  const fx = bend(far);
  b.house(fx, 62, far, 6, 360, 3.4, 0, [0.5, 0.5, 0.5], 0.9, { kind: 3, lamp: 0.5, roof: 0 });
  for (let i = -8; i <= 8; i++) lamps.push({ p: [fx + i * 21, 71, far], c: [22, 15, 8], r: 0.24 });

  // ---- Trees: low dark crowns on the cliffs and around the monastery. They
  // are lit by nothing, so what is seen is their outline.
  for (let i = 0; i < 4200; i++) {
    const south = R() < 0.42;
    const z = 62 - R() ** 1.25 * 640;
    const x = bend(z) + (south ? 92 + 15 + R() * 90 : -92 - 17 - R() * 66);
    // In thickets, with bare rock between them.
    if (noise2(x * 0.055 + 40, z * 0.055) + noise2(x * 0.16, z * 0.16 + 9) * 0.5 < 0.84) continue;
    if (Math.abs(x) < 215 && Math.abs(z) < 9) continue;
    const y = groundHeight(x, z);
    if (y < QUAY + 3 || (south && Math.hypot(x - mx, z - mz) < 20)) continue;
    // Nothing grows out of a wall of rock, nor in the middle of the old town.
    if (z > 14 && !south) continue;
    if (Math.abs(groundHeight(x + 3, z) - groundHeight(x - 3, z)) > 9) continue;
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

  const group = new Group();
  group.add(terrain());
  group.add(b.mesh(facadeMaterial()));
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

function terrain(): Mesh {
  // Finer near the bridge: rows and columns are not evenly spaced.
  const xs: number[] = [];
  for (let u = -560; u <= 560;) { xs.push(u); u += Math.abs(Math.abs(u) - 120) < 60 ? 4 : 14; }
  const zs: number[] = [];
  for (let z = 520; z >= -1100;) { zs.push(z); z -= z > -160 && z < 120 ? 5 : 15; }
  const pos: number[] = [];
  const idx: number[] = [];
  for (const z of zs) for (const u of xs) {
    const x = u + bend(z);
    pos.push(x, groundHeight(x, z), z);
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
      void main() {
        ABOVE_WATER
        vec3 n = normalize(vN); if (n.y < 0.) n = -n;
        float d = length(vP - uEye), fine = exp(-d / 500.);
        // Granite where it is steep, scrub where it is not. The rock is read
        // from the side it faces, so it does not smear along the slope.
        float f = fbm(vP.xz * .09);
        float w = n.z * n.z / (n.x * n.x + n.z * n.z + 1e-4);
        const vec2 S = vec2(.22, .30);
        vec2 e = vec2(.22, 0.);
        vec2 za = vP.zy * S, xa = vP.xy * S + 31.;
        float g = mix(fbm(za), fbm(xa), w);
        float gu = mix(fbm(za + e), fbm(xa + e), w), gv = mix(fbm(za + e.yx), fbm(xa + e.yx), w);
        n = normalize(n + (vec3(w, 0., 1. - w) * (g - gu) + vec3(0., 1., 0.) * (g - gv)) * 4.5 * fine);
        float rock = smoothstep(.90, .62, n.y + (f - .5) * .5);
        float crack = smoothstep(.42, .50, g) * smoothstep(.62, .50, g);
        vec3 c = mix(vec3(.040, .050, .028) * (.25 + 1.5 * f * mix(1., 1.6 * noise(vP.xz * .9), fine)), vec3(.19, .16, .125) * (.45 + 1.0 * g) * (1. - .35 * crack * fine), rock);
        float quay = smoothstep(7.4, 6.4, vP.y) * step(.8, n.y);
        c = mix(c, vec3(.20, .185, .165), quay);
        if (vP.y < 6. && n.y < .9) {
          vec2 q = vec2(vP.z, vP.y) / vec2(1.8, .8); q.x += .5 * mod(floor(q.y), 2.);
          c = vec3(.25, .225, .19) * mix(.7, 1.1, mix(.5, hash21(floor(q)), fine)) * mix(.3, 1., smoothstep(.3, 1.8, vP.y));
        }
        // Lamps on the quay leave pools of light, 17 m apart.
        float k = vP.z > 8. ? 17. : 27.;
        float pool = exp(-pow((fract((vP.z - (k > 20. ? -30. : 12.)) / k + .5) - .5) * k / 5.2, 2.));
        vec3 l = ${AMBER} * (.09 + .14 * pool) * exp(-max(vP.y - 6., 0.) / 7.) * mix(.45, 1., smoothstep(2., 6., vP.y));
        // Floodlights at the foot of the monastery's rock and of the north cliff.
        for (int i = 0; i < 4; i++) {
          vec3 p = i == 0 ? vec3(128., 9., 22.) : i == 1 ? vec3(168., 40., 14.) : i == 2 ? vec3(-122., 9., 4.) : vec3(-128., 9., -46.);
          vec3 v = p - vP; float r = length(v);
          l += ${AMBER} * 2.6 * clamp(dot(n, v / r) * .8 + .2, 0., 1.) / (1. + r * r / 260.);
        }
        l += vec3(.020, .024, .032) + vec3(.022, .0125, .0055);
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
          float floorH = grand ? 6.2 : 3.05;
          float wide = grand ? 4.1 : 1.9;
          float n1 = max(1., floor(vDim.x / wide + .25));
          wide = vDim.x / n1;
          vec2 cell = vec2(floor(uv.x / wide), floor(uv.y / floorH));
          vec2 p = vec2(fract(uv.x / wide) - .5, fract(uv.y / floorH) - .5) * vec2(wide, floorH);
          float id = hash21(cell + floor(seed * 911.) * 1.7 + 3.);
          float inside = step(0., uv.y) * step(uv.y, vDim.y - .3);
          vec2 half_ = grand ? vec2(.85, 1.75) : vec2(.50, .98);
          bool shop = !grand && cell.y < .5 && vDim.w > .85;
          if (shop) half_ = vec2(min(wide * .36, .95), 1.22);
          vec2 aa = fw * .6 + .012;
          float detail = clamp(1.6 - max(fw.x, fw.y) * 1.7, 0., 1.);
          float frame = box(p, half_ + .17, aa) * inside;
          float glass = box(p, half_, aa) * inside;
          float bars = max(smoothstep(.045 + aa.x, .045 - aa.x, abs(p.x)), smoothstep(.045 + aa.y, .045 - aa.y, abs(p.y - .32)));
          // Who is at home, what lamp they have, and whether the shutters are closed.
          float home = hash11(seed * 531.); // some houses are full, some asleep
          float lit = step(grand ? .72 : shop ? .45 : mix(.68, .97, home), id);
          float h2 = fract(id * 57.3), h3 = fract(id * 311.7);
          vec3 lampC = h2 < .72 ? mix(vec3(1., .52, .17), vec3(1., .67, .34), h3) : h2 < .965 ? vec3(1., .82, .58) : vec3(.55, .74, 1.);
          float curtain = .55 + .45 * smoothstep(-half_.y, half_.y, p.y) * step(.4, h3) + .25 * (1. - step(.4, h3));
          float edge = 1. - .45 * smoothstep(.2, 1., abs(p.x) / half_.x);
          vec3 on = lampC * (shop ? .5 + 1.1 * h3 : .35 + 1.5 * h3 * h3) * curtain * edge;
          // Someone turns a light on or off every now and then, slowly.
          float beat = uTime / (24. + 40. * h2) + h3 * 9.;
          on *= mix(1., smoothstep(0., .02, fract(beat)) * step(.35, hash11(floor(beat) + id * 91.)), step(.90, h2));
          float area = (4. * half_.x * half_.y) / (wide * floorH) * inside;
          float g = mix(area, glass * (1. - .8 * bars), detail);
          col = mix(col, vec3(.62, .58, .50) * .85, frame * .65 * detail);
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
        } else if (kind > 5.5) {
          // Quay: granite courses, weed and damp below the tide line.
          vec2 q = vec2(uv.x / 1.7, vP.y / .62); q.x += .5 * mod(floor(q.y), 2.);
          vec2 w = fwidth(q), f = abs(fract(q) - .5);
          float thin = clamp(1.3 - max(w.x, w.y) * 1.6, 0., 1.);
          float joint = max(smoothstep(.47 - w.x, .5, f.x), smoothstep(.45 - w.y, .5, f.y));
          if (n.y < .5) col *= mix(1., mix(.82, 1.1, hash21(floor(q))) * (1. - .30 * joint), thin);
          col *= .8 + .4 * fbm(vec2(uv.x * .5, vP.y * .9));
          col = mix(vec3(.016, .021, .012), col, smoothstep(.5, 2.8, vP.y + .7 * fbm(vec2(uv.x * .35, vP.y * .8))));
        } else if (kind > 4.5) {
          // Leaves: an outline that is not a ball's, and light only on some.
          vec3 v = normalize(uEye - vP);
          float leaf = noise(vP.xz * 2.6 + vP.y * 3.1);
          if (abs(dot(n, v)) < .62 * leaf + .06) discard;
          col *= .35 + 1.5 * leaf * leaf;
        } else {
          col *= .66 + .6 * fbm(vec2(uv.x * .5, uv.y * .25) + seed * 9.);
          // Ashlar, while its blocks are large enough to be seen.
          vec2 m = vec2(uv.x / 1.15, uv.y / .55); m.x += .5 * mod(floor(m.y), 2.) + hash11(floor(m.y)) * .3;
          vec2 mw = fwidth(m), mf = abs(fract(m) - .5);
          float mj = max(smoothstep(.46 - mw.x, .5, mf.x), smoothstep(.43 - mw.y, .5, mf.y));
          col *= mix(1., mix(.72, 1.18, hash21(floor(m) + seed)) * (1. - .38 * mj), clamp(1.3 - max(mw.x, mw.y) * 1.7, 0., 1.) * step(abs(n.y), .5));
          vec2 q = vec2(fract(uv.x / 5.) - .5, fract(uv.y / 9.) - .5) * vec2(5., 9.);
          if (vDim.x < 40.) col *= 1. - .75 * box(q, vec2(.7, 1.9), fw + .02) * step(6., uv.y) * step(abs(n.y), .5);
        }
        // Where a house meets the ground there is dirt and shadow.
        if (kind < .5) col *= .55 + .45 * smoothstep(-.2, 1.6, uv.y);
        // Street lamps light the walls from below, in pools; roofs only get the sky.
        float street = vDim.w;
        float k = vP.x > -140. && vP.z > 8. ? 17. : 13.;
        float pool = .45 + .75 * exp(-pow((fract((vP.z - 12.) / k + .5) - .5) * k / 5.5, 2.));
        float reach = street > 1.05 ? 34. : 8.5;
        float wash = street * exp(-up / reach) * pool;
        if (street > 1.05) wash = street * (.30 + .70 * exp(-up / (reach * .6))) * .72;
        // Below the lane a retaining wall goes down into the dark, and ivy hangs on it.
        if (kind > 2.5 && kind < 3.5 && uv.y < 0.) {
          wash *= exp(uv.y / 2.6);
          col = mix(col, vec3(.028, .036, .018), smoothstep(.42, .62, fbm(vec2(uv.x * .45 + seed * 31. + vP.z * .11, uv.y * .28))) * .85);
        }
        if (kind > .5 && kind < 1.5) wash *= .10;
        if (kind > 4.5 && kind < 5.5) wash = .10;
        if (kind > 5.5) wash = (.13 + .10 * pool) * mix(.4, 1., smoothstep(1., 6., vP.y));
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
      in vec3 aTint; out vec3 vP; out vec3 vN; out vec3 vT; out float vL;
      void main() {
        vec3 p = position; float ph = modelMatrix[3].x;
        float roll = sin(uTime * .8 + ph) * .022, pitch = sin(uTime * .63 + ph * 2.) * .008;
        p.y += p.z * roll + p.x * pitch + sin(uTime * .7 + ph) * .06;
        p.z -= p.y * roll;
        vec4 w = modelMatrix * vec4(p, 1.); vP = w.xyz; vT = aTint; vL = position.x;
        vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; in vec3 vT; in float vL; uniform vec3 uEye;
      void main() {
        vec3 n = normalize(vN); vec3 v = normalize(uEye - vP); if (dot(n, v) < 0.) n = -n;
        vec3 l = vec3(.022, .026, .034) + ${AMBER} * .05;
        l += ${AMBER} * .34 * clamp(dot(n, normalize(vec3(.75, .5, .25))) * .8 + .2, 0., 1.);
        l += ${AMBER} * .16 * clamp(dot(n, normalize(vec3(-.4, .35, -.85))), 0., 1.) * bridgePower(0., 2.);
        float planks = .82 + .18 * smoothstep(.0, .12, abs(fract(vP.y * 3.2) - .5));
        vec3 c = vT * planks * (.75 + .4 * noise(vec2(vL * 1.5, vP.y * 6.)));
        c *= mix(.35, 1., smoothstep(.05, .5, vP.y));
        outColor = vec4(haze(c * l, uEye, vP), 1.);
      }`,
  });
  const hull = new BufferGeometry();
  const pos: number[] = [];
  const tint: number[] = [];
  const idx: number[] = [];
  const wood = [0.05, 0.036, 0.026];
  const red = [0.075, 0.028, 0.022];
  const plank = [0.085, 0.066, 0.046];
  const cream = [0.20, 0.155, 0.095];
  const L = 9.6;
  const NX = 40;
  const NR = 12;
  for (let i = 0; i <= NX; i++) {
    const t = (i / NX) * 2 - 1;
    const sheer = 1.0 + 0.95 * Math.abs(t) ** 3 + (t > 0 ? 0.55 * t ** 7 : 0);
    const beam = 2.1 * Math.pow(Math.max(0, 1 - Math.abs(t) ** 2.4), 0.95) + 0.04;
    const keel = -0.4 + 1.5 * Math.abs(t) ** 5;
    for (let j = 0; j <= NR; j++) {
      const a = (j / NR) * Math.PI;
      const s = -Math.cos(a);
      const depth = Math.pow(Math.sin(a), 0.55);
      pos.push(t * L, sheer + (keel - sheer) * depth, s * beam * (0.72 + 0.28 * (1 - depth) + 0.12));
      const rim = depth < 0.35 ? cream : depth < 0.6 ? red : wood;
      tint.push(...rim);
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
      tint.push(...c);
    }
    for (let k = 0; k < n; k++) { const m = (k + 1) % n; idx.push(o + k, o + m, o + n + k, o + m, o + n + m, o + n + k); }
    for (let k = 1; k < n - 1; k++) idx.push(o + n, o + n + k, o + n + k + 1, o, o + k + 1, o + k);
  };
  // Decked over at both ends; open in the middle, where the barrels go.
  for (const [a, b_] of [[-0.93, -0.56], [0.12, 0.93]]) {
    for (let i = 0; i < 12; i++) {
      const o = pos.length / 3;
      for (const t of [a + ((b_ - a) * i) / 12, a + ((b_ - a) * (i + 1)) / 12]) {
        const half = 1.9 * Math.pow(Math.max(0, 1 - Math.abs(t) ** 2.4), 0.95);
        const y = 0.82 + 0.95 * Math.abs(t) ** 3;
        pos.push(t * L, y, -half, t * L, y, half);
        tint.push(...plank, ...plank);
      }
      idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
    }
  }
  // Mast, furled sail on its yard, stays, steering oar, and the barrels.
  tube([1.2, 0, 0], [1.05, 11.2, 0], 0.13, 0.07, wood);
  tube([0.75, 1.3, 0.55], [-0.4, 8.6, 0.12], 0.17, 0.07, [0.30, 0.26, 0.19]);
  tube([1.05, 11, 0], [L * 0.96, 2.6, 0], 0.025, 0.025, wood, 4);
  tube([1.05, 11, 0], [-L * 0.8, 2.1, 0], 0.025, 0.025, wood, 4);
  tube([-L * 0.72, 2.5, 0.25], [-L * 1.42, 0.1, 0.7], 0.07, 0.12, wood);
  for (let i = 0; i < 6; i++) for (const z of [-0.66, 0.66]) tube([-4.9 + i * 0.98, 1.12, z], [-4.05 + i * 0.98, 1.12, z], 0.5, 0.5, [0.10, 0.066, 0.042], 12);
  hull.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  hull.setAttribute('aTint', new BufferAttribute(new Float32Array(tint), 3));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  for (const [x, z, a, s] of [[74, 176, 1.28, 1.05], [80, 150, 1.36, 1], [82.5, 128, 1.42, 1], [-84, 236, 1.6, 1], [-83, 262, 1.52, 1]]) {
    const m = new Mesh(hull, mat);
    m.position.set(x, 0.05, z);
    m.rotation.y = a;
    m.scale.setScalar(s);
    g.add(m);
    lamps.push({ p: [x - Math.cos(a) * 6 * s, 3.1, z + Math.sin(a) * 6 * s], c: [16, 9, 3.6], r: 0.12 });
  }
  return g;
}
