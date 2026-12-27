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
        float rbox(vec2 p, vec2 h, float r) { vec2 d = abs(p) - h + r; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r; }
        float limb(vec2 p, vec2 a, vec2 b, float r) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0., 1.)) - r; }
        float cover(float d, float aa) { return smoothstep(aa, -aa, d); }
        // Someone in the saloon; p in metres from the top of the head. Lit from
        // the ceiling: hair and shoulders catch the light, the rest falls off.
        void person(inout vec3 room, vec2 p, float h, bool up, float shade, float aa) {
          float a = fract(h * 17.3), c = fract(h * 43.1), t = fract(h * 91.7);
          p.x *= t < .5 ? 1. : -1.;
          float wide_ = up ? .205 : .175;
          float wd = mix(.055, wide_, smoothstep(-.235, -.36, p.y)) - .035 * smoothstep(-.45, -.85, p.y) + .03 * smoothstep(-.8, -1.0, p.y);
          float torso = max(abs(p.x) - wd, max(p.y + .20, -p.y - 1.05));
          float legs = up ? max(abs(abs(p.x) - .085) - .072, max(p.y + 1.0, -p.y - 1.75)) : 9.;
          vec3 coat = a < .32 ? vec3(.050, .052, .062) : a < .52 ? vec3(.075, .095, .140) : a < .64 ? vec3(.185, .065, .050) : a < .80 ? vec3(.215, .180, .135) : a < .9 ? vec3(.10, .125, .085) : vec3(.30, .29, .27);
          float lit = shade * mix(.50, 1.55, smoothstep(-.85, -.22, p.y)) * (1. - .45 * pow(min(abs(p.x) / .22, 1.), 2.));
          room = mix(room, vec3(.040, .045, .062) * shade, cover(legs, aa));
          room = mix(room, coat * lit, cover(torso, aa));
          // An open collar, a strap or a scarf; an arm up to the bar, or a phone.
          vec3 skin = mix(vec3(.40, .245, .165), vec3(.16, .085, .050), step(.82, c)) * shade;
          room = mix(room, skin * .62, cover(rbox(p - vec2(0., -.235), vec2(.042, .05), .02), aa));
          if (c < .35) room = mix(room, mix(coat.zyx, vec3(.16, .12, .09), .5) * 1.7 * lit, cover(rbox(p - vec2(0., -.262), vec2(.075, .030), .028), aa));
          else if (c < .6) room = mix(room, coat * .45 * lit, cover(limb(p, vec2(-.13, -.30), vec2(.12, -.85), .016), aa));
          if (up && t > .3 && t < .7) {
            room = mix(room, coat * lit * 1.25, cover(limb(p, vec2(.17, -.36), vec2(.245, -.10), .046), aa));
            room = mix(room, coat * lit * 1.35, cover(limb(p, vec2(.245, -.10), vec2(.20, .16), .036), aa));
            room = mix(room, skin, cover(length(p - vec2(.20, .20)) - .040, aa));
          } else if (a > .5) {
            room = mix(room, coat * lit * 1.3, cover(limb(p, vec2(.15, -.62), vec2(.03, -.50), .040), aa));
            room = mix(room, vec3(.55, .70, .95), cover(rbox(p - vec2(.02, -.44), vec2(.030, .055), .01), aa));
          }
          // Head in three-quarter view: face, ear, and hair short, long or under a cap.
          vec2 q = p - vec2(.012, -.125);
          float head = (length(q / vec2(.082, .112)) - 1.) * .09;
          vec3 hair = (c > .9 ? vec3(.30, .28, .26) : c > .62 ? vec3(.12, .070, .035) : vec3(.030, .023, .019)) * shade * (1. + 1.3 * smoothstep(-.09, -.01, p.y));
          if (a > .38 && a < .72) room = mix(room, hair, cover(rbox(q + vec2(.022, .055), vec2(.088, .165), .07), aa));
          room = mix(room, skin * (1.12 - 3.2 * abs(q.x - .02)) * mix(.72, 1.1, smoothstep(-.11, .05, q.y)), cover(head, aa));
          float crown = max((length((q + vec2(.018, -.012)) / vec2(.094, .114)) - 1.) * .1, min(-q.x + .0 - .3 * q.y - .012, .042 - q.y));
          room = mix(room, c > .28 && c < .40 ? mix(coat, vec3(.10), .5) * 1.2 * shade : hair, cover(crown, aa));
        }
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
            float aa3 = max(fy, .004);
            if (tc < tz) room = vec3(.62, .60, .56) * mix(.62, 3.6, smoothstep(.16 + fy, .10, abs(abs(hit.z) - .45)) * step(.12, fract(hit.x / 1.8)));
            else {
              float wq = abs(fract(hit.x / 2.7) - .5) * 2.7;
              float pane = cover(rbox(vec2(wq, hit.y - 2.03), vec2(1.24, .60), .09), aa3);
              room = mix(vec3(.60, .56, .49) * mix(.30, .95, smoothstep(.7, 2.8, hit.y)), vec3(.016, .020, .032) + vec3(.10, .085, .06) * smoothstep(2.1, 2.65, hit.y) + vec3(.30, .19, .08) * smoothstep(.84, .95, noise(hit.xy * vec2(3.1, 4.3) + vP.x * .05)), pane);
            }
            for (int i = 2; i >= 0; i--) {
              // Three rows, far to near: seats along the sides, people standing between.
              float dep = .45 + .72 * float(i);
              vec3 q3 = vL + rd * (dep / max(abs(rd.z), .08));
              bool mid = i == 1;
              float pit = mid ? .83 : .92, c3 = floor(q3.x / pit), px3 = (fract(q3.x / pit) - .5) * pit;
              float h3_ = hash21(vec2(c3, float(i) + 3. + floor(vP.z)));
              float shade = .95 - .12 * float(i);
              if (!mid) {
                // A seat from the side: its back leans, with a grab handle on top.
                vec2 sq = vec2(px3 + .27 + (q3.y - 1.2) * .10, q3.y);
                room = mix(room, vec3(.050, .085, .150) * shade * mix(.55, 1.5, smoothstep(1., 1.75, q3.y)), cover(min(rbox(sq - vec2(0., 1.26), vec2(.052, .47), .05), rbox(vec2(px3 + .04, q3.y - 1.02), vec2(.24, .06), .05)), aa3));
                room = mix(room, vec3(.80, .56, .07) * shade, cover(limb(sq, vec2(-.05, 1.755), vec2(.05, 1.755), .022), aa3));
              } else {
                float pole = abs(fract(q3.x / 2.49) - .5) * 2.49;
                room = mix(room, vec3(.85, .60, .08) * mix(.6, 1.2, smoothstep(1., 2.7, q3.y)), max(cover(pole - .017, aa3), cover(abs(q3.y - 2.50) - .015, aa3)));
              }
              if (h3_ < (mid ? .42 : .58)) {
                float h4 = fract(h3_ * 7.77 + c3 * .37);
                person(room, vec2(px3 - (h4 - .5) * .16 + (mid ? 0. : .10), q3.y - (mid ? 2.24 + (h4 - .5) * .22 : 1.88 + (h4 - .5) * .14)), h4, mid, shade, aa3);
              }
            }
            vec3 lamp = mix(vec3(1., .88, .70), vec3(.9, .16, .08) * .28, 1. - uLit);
            emit = lamp * win * mix(room * .86, vec3(.40, .37, .32) * (.55 + .9 * noise(vec2(x * 1.3 + floor(vP.z) * 7., .5))) * mix(.75, 1.15, smoothstep(1.4, 2.7, y)), far) * mix(.30, 1., uLit);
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
