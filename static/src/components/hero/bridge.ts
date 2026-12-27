// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The Luís I bridge, bar by bar. Main dimensions from the real one: a 172 m
// arch that rises 44.6 m, deep at the springings and thin at the crown; the
// upper deck (metro) resting on the crown and on lattice piers; the lower
// deck (road) hanging from the arch; pairs of stone pylons at each end.
import { BoxGeometry, BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Vector3 } from 'three';
import { AMBER, material } from './glsl';
import { lampMesh, type Lamp } from './lights';

export const DECK_Y = 62;
export const ROAD_Y = 11.6;
const SPAN = 86;
const outerY = (x: number) => 25 + 30.4 * (1 - (x / SPAN) ** 2);
const innerY = (x: number) => 8 + 40 * (1 - (x / SPAN) ** 2);
/** The two ribs lean towards each other as they rise. */
const ribZ = (y: number) => 8 - 3.9 * Math.min(1, Math.max(0, (y - 8) / 47));

type V3 = [number, number, number];
interface Bar { a: V3; b: V3; w: number; h: number }

/** Built in slices: `breathe` gives the page its turn between them. */
export async function buildBridge(breathe: () => Promise<unknown>): Promise<Group> {
  const bars: Bar[] = [];
  const bar = (a: V3, b: V3, w: number, h = w) => { bars.push({ a, b, w, h }); };
  const cross = (a: V3, b: V3, c: V3, d: V3, w: number) => { bar(a, c, w); bar(b, d, w); };

  // ---- Arch: two ribs, each a lattice between two chords.
  const N = 24;
  const at = (i: number) => -SPAN + (2 * SPAN * i) / N;
  for (const s of [1, -1]) {
    for (let i = 0; i <= N; i++) {
      const x = at(i);
      const o: V3 = [x, outerY(x), s * ribZ(outerY(x))];
      const n: V3 = [x, innerY(x), s * ribZ(innerY(x))];
      bar(o, n, 0.55, 0.7);
      if (i === N) continue;
      const x2 = at(i + 1);
      const o2: V3 = [x2, outerY(x2), s * ribZ(outerY(x2))];
      const n2: V3 = [x2, innerY(x2), s * ribZ(innerY(x2))];
      bar(o, o2, 0.95, 1.15);
      bar(n, n2, 0.95, 1.15);
      cross(o, n, n2, o2, 0.42);
    }
  }
  // Bracing between the ribs, along both chords.
  for (const f of [outerY, innerY]) {
    for (let i = 0; i <= N; i++) {
      const x = at(i);
      const y = f(x);
      const z = ribZ(y);
      bar([x, y, z], [x, y, -z], 0.4);
      if (i === N) continue;
      const x2 = at(i + 1);
      const y2 = f(x2);
      const z2 = ribZ(y2);
      cross([x, y, z], [x, y, -z], [x2, y2, -z2], [x2, y2, z2], 0.28);
    }
  }

  // ---- Upper deck: a deep double lattice girder on each side.
  const P = 4.3;
  const from = -52;
  const to = 52;
  for (const z of [3.9, -3.9]) {
    bar([from * P, 60.6, z], [to * P, 60.6, z], 0.6, 0.8);
    bar([from * P, 55.2, z], [to * P, 55.2, z], 0.6, 0.8);
    for (let i = from; i < to; i++) {
      const x = i * P;
      cross([x, 60.6, z], [x, 55.2, z], [x + P, 55.2, z], [x + P, 60.6, z], 0.26);
      if (i % 2 === 0) bar([x, 60.6, z], [x, 55.2, z], 0.3);
    }
  }
  for (let i = from; i <= to; i += 2) {
    bar([i * P, 55.2, 3.9], [i * P, 55.2, -3.9], 0.3);
    // Brackets that carry the pavements.
    for (const s of [1, -1]) bar([i * P, 59.4, s * 3.9], [i * P, 61.4, s * 5.5], 0.24);
  }
  // Railing.
  for (const z of [5.6, -5.6]) {
    bar([from * P, 63.3, z], [to * P, 63.3, z], 0.13);
    bar([from * P, 62.6, z], [to * P, 62.6, z], 0.07);
    for (let i = from * 2; i <= to * 2; i++) bar([(i * P) / 2, 62, z], [(i * P) / 2, 63.3, z], 0.09);
  }
  // Lamp posts on the pavements.
  for (let x = -208; x <= 208; x += 8.6) for (const z of [5.5, -5.5]) bar([x, 62, z], [x, 65.9, z], 0.11);
  // Overhead line: a mast with an arm every seven panels, and the wires.
  for (let i = from + 3; i <= to; i += 7) {
    const x = i * P;
    bar([x, 62, 4.7], [x, 69.4, 4.7], 0.24);
    bar([x, 68.8, 4.7], [x, 68.3, -2.6], 0.14);
    bar([x, 67.2, 4.7], [x, 68.4, 0], 0.09);
  }
  for (const z of [1.9, -1.9]) bar([from * P, 67.6, z], [to * P, 67.6, z], 0.06);

  await breathe();
  // ---- Trestles: four tapered legs with X bracing.
  const trestle = (x: number, y0: number, y1: number, w0: number, w1: number, d0: number, d1: number, levels: number, leg = 0.5) => {
    const corner = (k: number, sx: number, sz: number): V3 => {
      const t = k / levels;
      return [x + (sx * (w0 + (w1 - w0) * t)) / 2, y0 + (y1 - y0) * t, (sz * (d0 + (d1 - d0) * t)) / 2];
    };
    for (let k = 0; k < levels; k++) {
      for (const [ax, az, bx, bz] of [[1, 1, -1, 1], [1, -1, -1, -1], [1, 1, 1, -1], [-1, 1, -1, -1]] as const) {
        cross(corner(k, ax, az), corner(k, bx, bz), corner(k + 1, bx, bz), corner(k + 1, ax, az), 0.2);
        bar(corner(k + 1, ax, az), corner(k + 1, bx, bz), 0.24);
      }
      for (const sx of [1, -1]) for (const sz of [1, -1]) bar(corner(k, sx, sz), corner(k + 1, sx, sz), leg);
    }
  };
  for (const s of [1, -1]) {
    trestle(s * 97, 20, 55, 6.5, 3, 11, 7.8, 6);
    // On the haunches of the arch, and hanging from it down to the road.
    trestle(s * 54, outerY(54), 55.2, 2.6, 2.6, 8.2, 7.8, 2, 0.4);
  }
  for (const x of [-54, -18, 18, 54]) {
    const top = innerY(x);
    for (const z of [ribZ(top), -ribZ(top)]) {
      const foot = z > 0 ? 5 : -5;
      for (const d of [-0.9, 0.9]) bar([x + d, top, z], [x + d, ROAD_Y, foot], 0.26);
      const L = 5;
      for (let k = 0; k < L; k++) {
        const p = (q: number, d: number): V3 => [x + d, top + ((ROAD_Y - top) * q) / L, z + ((foot - z) * q) / L];
        cross(p(k, -0.9), p(k, 0.9), p(k + 1, 0.9), p(k + 1, -0.9), 0.12);
      }
    }
    bar([x, 30, 5.6], [x, 30, -5.6], 0.3);
  }

  // ---- Lower deck: the lattice parapets are its girders.
  for (const z of [5, -5]) {
    bar([-SPAN, 13.4, z], [SPAN, 13.4, z], 0.34, 0.42);
    bar([-SPAN, 10.5, z], [SPAN, 10.5, z], 0.5, 0.6);
    for (let i = 0; i < 50; i++) {
      const x = -SPAN + (i * 2 * SPAN) / 50;
      const x2 = -SPAN + ((i + 1) * 2 * SPAN) / 50;
      cross([x, 13.4, z], [x, 10.5, z], [x2, 10.5, z], [x2, 13.4, z], 0.16);
      bar([x, 13.4, z], [x, 10.5, z], 0.16);
    }
  }

  await breathe();
  const group = new Group();
  const iron = new InstancedMesh(new BoxGeometry(1, 1, 1), ironMaterial(), bars.length);
  const m = new Matrix4();
  const X = new Vector3();
  const Y = new Vector3();
  const Z = new Vector3();
  const A = new Vector3();
  const B = new Vector3();
  const seeds = new Float32Array(bars.length);
  bars.forEach((b, i) => {
    A.set(...b.a);
    B.set(...b.b);
    X.subVectors(B, A);
    const len = X.length();
    X.normalize();
    Y.set(0, 1, 0);
    if (Math.abs(X.y) > 0.98) Y.set(0, 0, 1);
    Z.crossVectors(X, Y).normalize();
    Y.crossVectors(Z, X);
    m.makeBasis(X.multiplyScalar(len), Y.multiplyScalar(b.h), Z.multiplyScalar(b.w));
    m.setPosition(A.add(B).multiplyScalar(0.5));
    iron.setMatrixAt(i, m);
    seeds[i] = (i * 0.618) % 1;
  });
  iron.geometry.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 1));
  iron.frustumCulled = false;
  group.add(iron);

  await breathe();
  // ---- Decks (slabs) and masonry.
  const slab = new BoxGeometry(1, 1, 1);
  const ironSlab = ironMaterial(false);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, mat = ironSlab) => {
    const b = new Mesh(slab, mat);
    b.position.set(x, y, z);
    b.scale.set(w, h, d);
    group.add(b);
  };
  box(0, 61.65, 0, 2 * to * P, 0.7, 11.2);
  box(0, 10.95, 0, 2 * SPAN + 22, 0.7, 9.6);
  const stone = stoneMaterial();
  for (const s of [1, -1]) {
    // Where the upper deck meets the rock: a granite abutment with its
    // cornice, and wing walls that go into the hill.
    box(s * 149, 47, 0, 24, 29, 14.5, stone);
    box(s * 149, 60.6, 0, 25, 0.9, 15.5, stone);
    box(s * 136.4, 57.5, 0, 2.4, 1, 12, stone);
    // The abutment the arch springs from, with its cornice.
    box(s * 95, 4.5, 0, 17, 10, 22, stone);
    box(s * 95, 9.7, 0, 18, 0.9, 23, stone);
    // The base of the tall trestle, behind the pylons.
    box(s * 98.5, 14.5, 9.2, 8, 11, 5, stone);
    box(s * 98.5, 14.5, -9.2, 8, 11, 5, stone);
    box(s * 97.8, 20.2, 0, 11, 0.8, 24, stone);
    for (const z of [8.6, -8.6]) {
      box(s * 89.5, 12.5, z, 5.6, 5, 5.4, stone);
      box(s * 89.5, 21, z, 4.3, 13, 4.1, stone);
      box(s * 89.5, 27.8, z, 5.3, 0.9, 5.1, stone);
      box(s * 89.5, 28.8, z, 3.7, 1.2, 3.5, stone);
      const cap = new Mesh(pyramid(), stone);
      cap.position.set(s * 89.5, 29.4, z);
      cap.scale.set(3, 2, 3);
      group.add(cap);
    }
  }

  // ---- Lamps: a chain on the upper deck, posts on the road, floodlights.
  const lamps: Lamp[] = [];
  const amber: V3 = [30, 15.5, 5.2];
  for (let x = -208; x <= 208; x += 8.6) {
    for (const z of [5.5, -5.5]) lamps.push({ p: [x, 66.1, z], c: amber.map((v) => v * (0.8 + 0.4 * ((x * 0.731 + z) % 1 + 1) % 1)) as V3, r: 0.21, fed: 1 });
  }
  for (let i = -5; i <= 5; i++) {
    for (const z of [5.1, -5.1]) lamps.push({ p: [i * 15.6, 15.6, z], c: [58, 32, 12], r: 0.26, fed: 1 });
  }
  for (const s of [1, -1]) {
    for (const z of [6.5, -6.5]) {
      lamps.push({ p: [s * 84, 9.6, z], c: [90, 48, 17], r: 0.34, fed: 1 });
      lamps.push({ p: [s * 54, 54.2, z * 0.7], c: [44, 24, 9], r: 0.26, fed: 1 });
    }
  }
  group.add(lampMesh(lamps));

  // ---- The control network: the thing this story is about, drawn as light.
  await breathe();
  group.add(networkMesh());
  return group;
}

/** Riveted iron under golden floodlights: lit from the road and the springings. */
function ironMaterial(instanced = true) {
  return material({
    vertexShader: /* glsl */ `
      ${instanced ? 'in float aSeed;' : ''}
      out vec3 vP; out vec3 vN; out float vS; out vec3 vB; out vec3 vF; flat out vec3 vSize;
      void main() {
        mat4 M = modelMatrix ${instanced ? '* instanceMatrix' : ''};
        vec4 w = M * vec4(position, 1.);
        vP = w.xyz; vS = ${instanced ? 'aSeed' : '.5'};
        // The columns carry the bar's size: divide by its square for the normal.
        vec3 s = vec3(dot(M[0].xyz, M[0].xyz), dot(M[1].xyz, M[1].xyz), dot(M[2].xyz, M[2].xyz));
        vN = normalize(mat3(M) * (normal / s));
        // Metres along the bar and across it, for the plates and the rivets.
        vSize = sqrt(s); vB = position * vSize; vF = normal;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; in float vS; in vec3 vB; in vec3 vF; flat in vec3 vSize;
      uniform vec3 uEye;
      vec3 flood(vec3 L, vec3 n, float reach, float gain) {
        vec3 d = L - vP; float r = length(d);
        float w = clamp(dot(n, d / r) * .90 + .10, 0., 1.);
        return ${AMBER} * gain * w / (1. + (r * r) / (reach * reach));
      }
      void main() {
        vec3 n = normalize(vN);
        vec3 paint = vec3(.64, .57, .47) * mix(.72, 1.05, vS);
        float grime = .8 + .2 * noise(vP.xy * vec2(.7, .5) + vP.z);
        // Up close: plates bolted end to end, two rows of rivets on each, rust
        // under them. All of it fades before it gets thinner than a pixel.
        bool side = abs(vF.y) < .5;
        float across = side ? vB.y : vB.z, half_ = .5 * (side ? vSize.y : vSize.z);
        float px = max(fwidth(vB.x), fwidth(across));
        float close = clamp(1.5 - px * 22., 0., 1.);
        if (close > 0. && half_ > .14 && abs(vF.x) < .5) {
          float plate = floor(vB.x / 3.1 + vS * 7.);
          paint *= mix(1., .84 + .30 * hash11(plate + vS * 91.), close);
          vec2 q = vec2((fract(vB.x / .26) - .5) * .26, half_ - .10 - abs(across));
          float rr = length(q);
          float dome = smoothstep(.052 + px * .5, .035, rr);
          paint *= 1. - close * (.45 * smoothstep(.09, .045, rr) * (1. - dome));
          n = normalize(n + close * dome * 9. * (side ? vec3(0., -q.y, 0.) : vec3(q.x, 0., 0.)));
          float rust = smoothstep(.50, .78, fbm(vec2(vB.x * .8 + vS * 50., across * 2.6)));
          paint = mix(paint, vec3(.26, .135, .07), rust * .55 * close);
        }
        // The large members are not solid: angle irons at the edges and flat
        // bars laced between them, as Seyrig built it.
        float thin_ = min(vSize.y, vSize.z);
        if (thin_ > .38 && abs(vF.x) < .5) {
          float open2 = half_ - .11;
          float pitch = max(open2 * 2., .5);
          float u = vB.x / pitch, v2 = across / pitch;
          float d1 = abs(fract(u + v2) - .5), d2 = abs(fract(u - v2) - .5);
          float lace = min(d1, d2) * pitch;
          float hole = smoothstep(.055, .055 + px, lace) * smoothstep(open2 + px * .5, open2 - px * .5, abs(across));
          float near2 = clamp(1.6 - px * 13., 0., 1.);
          if (hole * near2 > .5) discard;
          paint *= mix(.86, 1., near2);
        }
        // The middle of the lattice gets less light than its faces.
        float open_ = mix(.55, 1., smoothstep(.5, 4.2, abs(vP.z)));
        vec3 l = vec3(0.);
        float ax = abs(vP.x), sx = vP.x < 0. ? -1. : 1.;
        // At the springings, looking up the arch, on each face.
        l += flood(vec3(sx * 82., 6., 13.), n, 20., 2.15);
        l += flood(vec3(sx * 82., 6., -13.), n, 20., 2.0);
        // On the road, looking up at the soffit.
        l += flood(vec3(clamp(vP.x, -70., 70.), 12., 0.), n, 13., .60);
        // From inside: what faces the axis of the bridge is the bright side.
        l += ${AMBER} * .42 * clamp(-n.z * sign(vP.z), 0., 1.) * smoothstep(1., 4., abs(vP.z)) * smoothstep(64., 40., vP.y);
        // Below the upper deck.
        l += flood(vec3(sx * 54., 50., 0.), n, 11., .9);
        l += flood(vec3(vP.x, 53., 12.), n, 6., .20);
        // The lamp chain on the upper deck, only felt close by.
        l += flood(vec3(vP.x, 65.8, 5.4 * sign(vP.z + .001)), n, 3.4, .5);
        // Land trestles have their own floodlight.
        l += flood(vec3(sx * max(ax, 97.), 22., 14.), n, 17., .5) * smoothstep(90., 96., ax);
        float on = bridgePower(vP.x, floor(vP.x / 9.));
        l *= on * open_ * 1.38;
        // With the floodlights off, the moon draws the iron: the bridge goes
        // dark, it does not go away.
        float sky_ = 1. - .85 * step(vP.y, 20.) * smoothstep(86., 88., ax);
        vec3 v_ = normalize(uEye - vP);
        l += vec3(.024, .036, .060) * (.10 + .55 * pow(clamp(dot(n, vec3(-.35, .70, .62)), 0., 1.), 2.) + 1.2 * pow(1. - abs(dot(n, v_)), 3.)) * (1. - on) * sky_;
        // Night sky and the city: enough for a silhouette in the blackout.
        l += vec3(.020, .023, .030) * (.6 + .4 * n.y) + vec3(.034, .019, .008) * (.5 - .5 * n.y);
        // During the simulation the intruder's light touches the iron.
        float taken = smoothstep(-4., 4., vP.x - (210. - uOff * 462.)) * step(.001, uOff);
        float near_ = exp(-min(abs(vP.y - 61.), abs(vP.y - 11.)) / 3.2);
        l += vec3(1., .055, .04) * uThreat * taken * sky_ * (.010 + .26 * near_ * (.55 + .45 * sin(uTime * 6. + vP.x * .13)));
        outColor = vec4(haze(paint * l * grime, uEye, vP), 1.);
      }`,
  });
}

export function stoneMaterial() {
  return material({
    vertexShader: /* glsl */ `
      out vec3 vP; out vec3 vN;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.);
        vec3 s = vec3(dot(modelMatrix[0].xyz, modelMatrix[0].xyz), dot(modelMatrix[1].xyz, modelMatrix[1].xyz), dot(modelMatrix[2].xyz, modelMatrix[2].xyz));
        vP = w.xyz; vN = normalize(mat3(modelMatrix) * (normal / s));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; uniform vec3 uEye;
      void main() {
        ABOVE_WATER
        vec3 n = normalize(vN);
        // Granite blocks: 0.7 m courses, joints that fade when they get thin.
        vec2 q = vec2(abs(n.x) > .5 ? vP.z : vP.x, vP.y) / vec2(1.5, .7);
        q.x += .5 * mod(floor(q.y), 2.);
        vec2 f = abs(fract(q) - .5), w = fwidth(q) * 1.2;
        float joint = max(smoothstep(.47 - w.x, .5, f.x), smoothstep(.45 - w.y, .5, f.y)) * clamp(.35 / max(w.x, w.y) - .3, 0., 1.);
        vec3 c = vec3(.38, .345, .30) * mix(.82, 1.08, hash21(floor(q))) * (1. - .26 * joint);
        c *= .75 + .4 * fbm(vP.xy * .5 + vP.z * .5);
        // Wet and dark at the tide line.
        c *= mix(.32, 1., smoothstep(.4, 2.6, vP.y + noise(vP.xz * .6)));
        float sx = vP.x < 0. ? -1. : 1.;
        vec3 d = vec3(sx * 82., 8., sign(vP.z) * 15.) - vP; float r = length(d);
        vec3 l = ${AMBER} * 1.3 * clamp(dot(n, d / r) * .7 + .3, 0., 1.) / (1. + r * r / 200.);
        // The upper abutments have theirs, on the ledge below the deck.
        vec3 d2 = vec3(sx * 131., 40., sign(vP.z) * 13.) - vP; float r2 = dot(d2, d2);
        l += ${AMBER} * .85 * clamp(dot(n, d2 / sqrt(r2)) * .7 + .3, 0., 1.) / (1. + r2 / 150.);
        // Shadow under the deck, on the abutments in the rock.
        if (abs(vP.x) > 125.) l *= mix(.45, 1., smoothstep(61., 52., vP.y));
        l *= bridgePower(vP.x, 3.);
        // The conduit's colour on the stone around it.
        l += vec3(1., .46, .07) * uShield * .5 * exp(-abs(abs(vP.x) - 97.) / 2.6) + vec3(1., .055, .045) * uThreat * smoothstep(.0, .3, uOff) * .10 * exp(-abs(vP.y - 10.6) / 3.);
        l += ${AMBER} * .07 * exp(-abs(vP.y - 9.) / 9.) + vec3(.018, .021, .028);
        outColor = vec4(haze(c * l, uEye, vP), 1.);
      }`,
  });
}

let pyr: BufferGeometry | undefined;
function pyramid(): BufferGeometry {
  if (pyr) return pyr;
  const p = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 0, -0.5], [-0.5, 0, -0.5]];
  const v: number[] = [];
  for (let i = 0; i < 4; i++) v.push(...p[i], ...p[(i + 1) % 4], 0, 1, 0);
  pyr = new BufferGeometry();
  pyr.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
  pyr.computeVertexNormals();
  return pyr;
}

/**
 * The network as a thin line of light on the edge of both decks and down the
 * trestles. `aS` is the position along the bridge (−1…1), so pulses, the
 * intruder and the cut all travel in the same measure.
 */
function networkMesh(): Mesh {
  const segs: [V3, V3][] = [
    [[-212, 61.7, 5.75], [212, 61.7, 5.75]],
    [[-86, 11.2, 5.15], [86, 11.2, 5.15]],
  ];
  for (const x of [-97, 97]) {
    // A conduit: down a leg of the trestle, over the cornice, down the front of
    // the masonry and along it to the road. Square bends, like a fitter's.
    const s = Math.sign(x);
    const path: V3[] = [[x, 61.7, 5.75], [x, 55.2, 4.4], [s * 98, 20.9, 5.9], [s * 98, 20.9, 12.2], [s * 98, 10.4, 12.2], [s * 86.2, 10.4, 12.2], [s * 86.2, 11.2, 5.15]];
    for (let i = 1; i < path.length; i++) segs.push([path[i - 1], path[i]]);
  }
  const pos: number[] = [];
  const other: number[] = [];
  const side: number[] = [];
  const idx: number[] = [];
  for (const [a, b] of segs) {
    const n = Math.max(1, Math.round(Math.abs(b[0] - a[0]) / 12));
    for (let i = 0; i < n; i++) {
      const p = a.map((v, k) => v + ((b[k] - v) * i) / n);
      const q = a.map((v, k) => v + ((b[k] - v) * (i + 1)) / n);
      const o = pos.length / 3;
      for (const [u, w, s] of [[p, q, 1], [p, q, -1], [q, p, -1], [q, p, 1]] as const) {
        pos.push(...u);
        other.push(...w);
        side.push(s);
      }
      idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('aOther', new BufferAttribute(new Float32Array(other), 3));
  g.setAttribute('aSide', new BufferAttribute(new Float32Array(side), 1));
  g.setIndex(idx);
  const m = new Mesh(g, material({
    transparent: true,
    depthWrite: false,
    // The end of a segment is drawn from the other side: both faces count.
    side: 2,
    uniforms: { uAspect: netUniforms.uAspect, uProbe: netUniforms.uProbe },
    vertexShader: /* glsl */ `
      in vec3 aOther; in float aSide; out vec3 vP; out float vAcross; uniform float uAspect;
      void main() {
        vec4 a = projectionMatrix * viewMatrix * vec4(position, 1.);
        vec4 b = projectionMatrix * viewMatrix * vec4(aOther, 1.);
        vec2 d = normalize((b.xy / b.w - a.xy / a.w) * vec2(uAspect, 1.));
        vec2 n = vec2(-d.y, d.x) * aSide;
        // A cable: a hot core in a soft glow, never a thick band near the camera.
        float px = clamp(.62 * uFocal / a.w, 2.6, max(2.6, uFocal * .0075));
        a.xy += n / vec2(uAspect, 1.) * px * a.w / uFocal * projectionMatrix[1][1] * 1.;
        a.z -= .0004 * a.w;
        // aSide is relative to the direction, which turns round at the far end.
        vP = position; vAcross = 1. - 2. * float(gl_VertexID % 2);
        gl_Position = a;
      }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in float vAcross; uniform vec4 uProbe;
      float comet(float d, float len) { return d > 0. ? exp(-d / len) : exp(d / .8); }
      void main() {
        float x = vP.x, up = step(20., vP.y);
        float power = bridgePower(x, floor(x / 12.));
        vec3 green = vec3(.035, 1., .15), red = vec3(1., .055, .045), amber = vec3(1., .46, .07);
        // Everyday traffic: polling, both ways, on both decks.
        float p = 0.;
        for (int i = 0; i < 3; i++) {
          float fi = float(i), dir = mod(fi + up, 2.) * 2. - 1.;
          float head = mod(uTime * (30. + 9. * fi) + fi * 173. + up * 90., 560.) - 280.;
          p += comet((head - x * dir), 11.);
        }
        vec3 c = green * (.14 + 3.4 * p) * power;
        // The intruder: from Gaia, at the front of the blackout.
        float front = 210. - uOff * 1.1 * 420.;
        float taken = smoothstep(front - 2., front + 2., x);
        // The equipment it goes through, one cabinet every 21 m.
        float node = exp(-pow((fract(x / 21.) - .5) * 21. / .8, 2.));
        float crawl = .45 + .55 * pow(.5 + .5 * sin(x * .13 + uTime * 9.), 3.);
        c = mix(c, red * (.22 + 1.5 * crawl * crawl + 2.6 * node * (.5 + .5 * sin(uTime * 5. + floor(x / 21.) * 2.1)) + 9. * exp(-abs(x - front) / 4.) * step(.001, uOff) * step(uOff, .97)), uThreat * taken * step(.001, uOff));
        c += red * uThreat * 7. * exp(-abs(x - 208.) / 3.) * (1. - step(.001, uOff)) * up;
        // The recovery runs behind its own bright edge.
        float heal = -210. + uOn * 1.1 * 420.;
        c += green * 9. * exp(-abs(x - heal) / 5.) * step(.001, uOn) * step(uOn, .96);
        // The cut: two amber gates that close the segment.
        c += amber * uShield * 5. * (exp(-abs(x - 97.) / 2.2) + exp(-abs(x + 97.) / 2.2));
        // One pass = the firewall's real rhythm (uProbe: x, on/off).
        c += amber * uProbe.y * 9. * up * comet(x - uProbe.x, 9.) * (1. - uThreat);
        float t2 = vAcross * vAcross;
        c *= exp(-t2 * 11.) * 1.25 + .16 * exp(-t2 * 2.6) * (1. - t2);
        float a = clamp(max(c.r, max(c.g, c.b)) * 2., 0., 1.);
        outColor = vec4(c, a);
      }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

export const netUniforms = { uAspect: { value: 1 }, uProbe: { value: [0, 0, 0, 0] } };
