// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// What moves on the bridge: the metro on the upper deck and the cars on the
// lower one. Positions come from scripts/bridge-sim.js.
import { ExtrudeGeometry, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, Shape } from 'three';
import { AMBER, material } from './glsl';
import { DECK_Y, ROAD_Y } from './bridge';
import { lampMesh, type Lamp } from './lights';

interface Sim {
  trains: { dir: number; x: number; v: number }[];
  cars: { dir: number; x: number; v: number; braking: boolean }[];
  state: { off: number; on: number; halt: boolean };
}

/** Length of a train: two coupled units. */
const TRAIN = 66;

function extrudeSide(pts: [number, number][], width: number) {
  const s = new Shape();
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
  g.translate(0, 0, -width / 2);
  return g;
}

export function buildVehicles(sim: Sim) {
  const group = new Group();

  // ---- Trains: one side profile per unit, with raked cabs at both ends.
  const U = TRAIN / 2 - 0.6;
  const unit = extrudeSide([[0.2, 0.35], [U - 0.2, 0.35], [U, 1.1], [U - 0.35, 2.0], [U - 1.7, 3.35], [1.7, 3.35], [0.35, 2.0], [0, 1.1]], 2.65);
  const trains = sim.trains.map(() => {
    const uniforms = { uLit: { value: 1 } };
    const mat = material({
      uniforms: { ...uniforms },
      vertexShader: /* glsl */ `
        out vec3 vP; out vec3 vN; out vec3 vL; out vec3 vE; uniform vec3 uEye;
        void main() { vec4 w = modelMatrix * vec4(position, 1.); vE = (inverse(modelMatrix) * vec4(uEye, 1.)).xyz; vP = w.xyz; vL = position; vN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */ `
        in vec3 vP; in vec3 vN; in vec3 vL; in vec3 vE; uniform vec3 uEye; uniform float uLit;
        const float U = ${U.toFixed(2)};
        void main() {
          vec3 n = normalize(vN);
          float fx = fwidth(vL.x), fy = fwidth(vL.y);
          float x = vL.x, y = vL.y;
          vec3 body = mix(vec3(.62, .62, .60), vec3(.78, .52, .05), smoothstep(1.30 + fy, 1.30 - fy, y));
          body = mix(body, vec3(.05), clamp(smoothstep(.62 + fy, .62 - fy, y) + smoothstep(3.1 - fy, 3.1 + fy, y), 0., 1.));
          vec3 emit = vec3(0.);
          vec3 v = normalize(uEye - vP);
          if (abs(n.z) > .5) {
            // One dark band of glass from cab to cab, as on Porto's trams.
            body = mix(body, vec3(.022), smoothstep(1.34 - fy, 1.34 + fy, y) * smoothstep(2.84 + fy, 2.84 - fy, y) * step(.9, x) * step(x, U - .9));
            // Seven sections joined by bellows; a door pair in every other one.
            float sec = U / 7., k = floor(x / sec), p = fract(x / sec) * sec;
            float bellows = smoothstep(.24 + fx, .24 - fx, min(p, sec - p)) * step(1., x) * step(x, U - 1.);
            float win = smoothstep(1.42 - fy, 1.42 + fy, y) * smoothstep(2.72 + fy, 2.72 - fy, y);
            float door = step(mod(k, 2.), .5) * smoothstep(.85 + fx, .85 - fx, abs(p - sec * .5));
            win = max(win, door * smoothstep(.75 - fy, .75 + fy, y) * smoothstep(2.8 + fy, 2.8 - fy, y));
            float q = abs(fract((p - .3) / 1.35) - .5) * 1.35;
            float post = mix(smoothstep(.60 - fx, .60 + fx, q) * (1. - door), .12, clamp(fx * 3. - .4, 0., 1.));
            win *= (1. - post) * (1. - bellows) * step(1.5, x) * step(x, U - 1.5);
            float far = smoothstep(.02, .10, fy);
            // Inside, seen through the glass: a ray from the eye goes on to the
            // ceiling, the far side with its own windows, the seats and the people.
            vec3 rd = normalize(vL - vE);
            float s_ = sign(vL.z), tz = 2.5 / max(abs(rd.z), .08);
            float tc = rd.y > .001 ? (2.86 - y) / rd.y : 1e3;
            vec3 hit = vL + rd * min(tz, tc);
            vec3 room;
            if (tc < tz) room = vec3(1.) * mix(.55, 2.6, smoothstep(.16, .10, abs(abs(hit.z) - .45)) * step(.12, fract(hit.x / 1.8)));
            else {
              float wq = abs(fract(hit.x / 1.35) - .5) * 1.35;
              float pane = smoothstep(.58, .55, wq) * smoothstep(1.45, 1.49, hit.y) * smoothstep(2.62, 2.58, hit.y);
              room = mix(vec3(.80, .76, .68) * mix(.42, 1., smoothstep(.7, 2.7, hit.y)), vec3(.012, .016, .026), pane);
            }
            for (int i = 2; i >= 0; i--) {
              // Three rows, far to near: seats at the sides, people between.
              float dep = .45 + .72 * float(i);
              vec3 q3 = vL + rd * (dep / max(abs(rd.z), .08));
              float pit = i == 1 ? .74 : .98, c3 = floor(q3.x / pit), px3 = (fract(q3.x / pit) - .5) * pit;
              float h3_ = hash21(vec2(c3, float(i) + 3. + floor(vP.z)));
              float shade = .55 + .25 * float(i);
              if (i != 1) {
                float seat = smoothstep(.02, -.02, max(abs(px3 + .12) - .24, abs(q3.y - 1.18) - .52));
                room = mix(room, vec3(.040, .055, .090) * shade * (.7 + .5 * q3.y), seat);
              }
              if (h3_ < (i == 1 ? .30 : .52)) {
                float top = (i == 1 ? 2.18 : 1.86) + (h3_ - .25) * .3;
                vec2 hd = vec2(px3 * 1.12, q3.y - top + .13);
                float body3 = max(abs(px3) - mix(.24, .15, smoothstep(top - .75, top - .27, q3.y)), q3.y - top + .30);
                float who = max(smoothstep(.135, .115, length(hd)), smoothstep(.015, -.015, body3));
                float c_ = fract(h3_ * 23.7);
                vec3 coat = c_ < .4 ? vec3(.045, .045, .052) : c_ < .6 ? vec3(.075, .085, .115) : c_ < .75 ? vec3(.16, .055, .045) : c_ < .9 ? vec3(.19, .165, .13) : vec3(.10, .115, .085);
                vec3 skin = vec3(.27, .165, .11);
                room = mix(room, (q3.y > top - .27 ? (hd.y > .02 ? vec3(.05, .035, .025) : skin) : coat) * shade, who);
              }
            }
            vec3 lamp = mix(vec3(1., .88, .70), vec3(.9, .16, .08) * .28, 1. - uLit);
            emit = lamp * win * mix(room * .78, vec3(.95), far) * mix(1., 1.6, far) * mix(.30, 1., uLit);
            body *= 1. - bellows * .8;
            body = mix(body, vec3(.02), win);
            // Door leaves: a dark frame and the gap between the two.
            float dx = abs(p - sec * .5), dn = step(mod(k, 2.), .5) * step(y, 2.95) * step(.5, y) * (1. - far);
            body *= 1. - .8 * dn * max(smoothstep(.05 + fx, .02, abs(dx - .92)), smoothstep(.03 + fx, .01, dx));
            emit *= 1. - .85 * dn * smoothstep(.035 + fx, .012, dx);
            // The glass gives back the sky and the lamps that go past.
            float fres = .05 + .6 * pow(1. - abs(dot(n, v)), 4.);
            vec3 r = reflect(-v, n);
            float lampsBy = pow(.5 + .5 * sin((vP.x + r.x * 5.) * .7306), 40.) * exp(-pow((r.y - .10) * 6., 2.));
            emit += win * fres * (vec3(.05, .07, .11) * (.5 + r.y) + ${AMBER} * 2.4 * lampsBy * uLit) * (1. - far);
          } else if (abs(n.x) > .3) {
            float glass = smoothstep(1.55, 1.62, y) * smoothstep(3.1, 3.0, y) * smoothstep(1.2, 1.1, abs(vL.z));
            body = mix(body, vec3(.015), glass);
            // The windscreen is dark; the saloon behind the driver shows faintly.
            emit = vec3(1., .8, .5) * glass * .035 * uLit * smoothstep(3., 2., y);
            // The line's sign, lit.
            emit += vec3(1., .62, .15) * 1.6 * uLit * step(abs(vL.z), .55) * step(3.10, y) * step(y, 3.27) * step(.35, fract(vL.z * 7.));
          }
          vec3 l = ${AMBER} * .30 * bridgePower(vP.x, floor(vP.x / 9.)) * (.5 + .5 * abs(n.z)) + vec3(.022, .026, .034);
          outColor = vec4(haze(body * l + emit, uEye, vP), 1.);
        }`,
    });
    const g = new Group();
    for (const k of [0, 1]) {
      const m = new Mesh(unit, mat);
      m.position.x = -TRAIN + k * (TRAIN / 2) + 0.3;
      m.frustumCulled = false;
      g.add(m);
    }
    group.add(g);
    return { g, lit: uniforms.uLit };
  });

  // ---- Cars: a small three-box silhouette; every fifth one is a bus.
  const saloon = extrudeSide([[-2.1, 0.3], [2.1, 0.3], [2.15, 0.75], [1.2, 0.92], [0.55, 1.45], [-1.15, 1.45], [-1.8, 0.95], [-2.15, 0.85]], 1.75);
  const cars = new InstancedMesh(saloon, material({
    vertexShader: /* glsl */ `
      in float aKind; out vec3 vP; out vec3 vN; flat out float vK; out float vY;
      void main() { vec4 w = instanceMatrix * vec4(position, 1.); vP = w.xyz; vK = aKind; vY = position.y; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      in vec3 vP; in vec3 vN; flat in float vK; in float vY; uniform vec3 uEye;
      void main() {
        vec3 c = vK < .3 ? vec3(.5, .5, .48) : vK < .5 ? vec3(.05) : vK < .7 ? vec3(.20, .21, .23) : vK < .85 ? vec3(.22, .03, .03) : vec3(.05, .09, .18);
        c = mix(c, vec3(.02), step(.95, vY) * step(vY, 1.4) * step(.3, abs(vN.z)));
        vec3 l = ${AMBER} * .95 * (.4 + .6 * clamp(vN.y, 0., 1.)) * bridgePower(vP.x, floor(vP.x / 9.)) + vec3(.02, .024, .03);
        outColor = vec4(haze(c * l, uEye, vP), 1.);
      }`,
  }), sim.cars.length);
  cars.geometry.setAttribute('aKind', new InstancedBufferAttribute(new Float32Array(sim.cars.map((_, i) => (i * 0.618 + 0.13) % 1)), 1));
  cars.frustumCulled = false;
  group.add(cars);

  // ---- Their lights: 4 per car, 4 per train.
  const lamps: Lamp[] = Array.from({ length: sim.cars.length * 4 + trains.length * 4 }, () => ({ p: [0, 0, 0], c: [0, 0, 0], r: 0.1 }));
  const lights = lampMesh(lamps, true);
  group.add(lights);
  const pos = lights.geometry.attributes.aPos;
  const col = lights.geometry.attributes.aCol;
  const m = new Matrix4();
  const lit = trains.map(() => 1);

  function update(dt: number, eye: { x: number }, power: (x: number) => boolean) {
    sim.trains.forEach((t, i) => {
      const { g, lit: uLit } = trains[i];
      g.position.set(t.x, DECK_Y, t.dir * 1.9);
      // Local +x is the way it runs.
      g.rotation.y = t.dir > 0 ? 0 : Math.PI;
      // Inside, the lights drop to the emergency ones and come back.
      const want = power(t.x - t.dir * TRAIN * 0.5) ? 1 : 0;
      lit[i] += (want - lit[i]) * Math.min(1, dt * (want ? 2.2 : 9));
      uLit.value = lit[i];
      const facing = (eye.x - t.x) * t.dir > 0 ? 1 : 0.25;
      const back = (eye.x - (t.x - t.dir * TRAIN)) * t.dir < 0 ? 1 : 0.25;
      for (const k of [0, 1]) {
        const o = sim.cars.length * 4 + i * 4;
        const z = t.dir * 1.9 + (k ? 0.85 : -0.85);
        pos.setXYZW(o + k, t.x + t.dir * 0.05, DECK_Y + 1.05, z, 0.17);
        col.setXYZW(o + k, 46 * facing, 42 * facing, 34 * facing, 0);
        pos.setXYZW(o + 2 + k, t.x - t.dir * (TRAIN + 0.05), DECK_Y + 1.05, z, 0.12);
        col.setXYZW(o + 2 + k, 16 * back, 0.8 * back, 0.5 * back, 0);
      }
    });
    sim.cars.forEach((c, i) => {
      const z = c.dir * 2.2;
      m.makeRotationY(c.dir > 0 ? 0 : Math.PI);
      m.setPosition(c.x, ROAD_Y - 0.2, z);
      // Past the pylons the road goes into the town: the car is gone.
      const seen = Math.abs(c.x) < 92 ? 1 : 0;
      if (!seen) m.scale({ x: 0, y: 0, z: 0 } as never);
      cars.setMatrixAt(i, m);
      const f = seen * ((eye.x - c.x) * c.dir > 0 ? 1 : 0.18);
      const b = seen * ((eye.x - c.x) * c.dir < 0 ? 1 : 0.18) * (c.braking ? 3.4 : 1);
      for (const k of [0, 1]) {
        const dz = z + (k ? 0.68 : -0.68);
        pos.setXYZW(i * 4 + k, c.x + c.dir * 2.2, ROAD_Y + 0.5, dz, 0.15);
        col.setXYZW(i * 4 + k, 36 * f, 33 * f, 27 * f, 0);
        pos.setXYZW(i * 4 + 2 + k, c.x - c.dir * 2.2, ROAD_Y + 0.62, dz, 0.12);
        col.setXYZW(i * 4 + 2 + k, 13 * b, 0.7 * b, 0.4 * b, 0);
      }
    });
    cars.instanceMatrix.needsUpdate = true;
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }
  return { group, update };
}
