// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// Lamps, headlights and beacons: one instanced billboard for all of them. A
// lamp far away would be smaller than a pixel and twinkle as the camera
// moves, so the billboard never gets smaller than a pixel and a half and
// loses in brightness what it gains in size.
import { AdditiveBlending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, BufferAttribute, Mesh } from 'three';
import { material } from './glsl';

export interface Lamp {
  p: [number, number, number];
  c: [number, number, number];
  /** Radius of the lamp in metres. */
  r: number;
  /** 0: always on; 1: fed by the bridge (goes off in the simulation). */
  fed?: number;
}

export function lampMesh(lamps: Lamp[], dynamic = false): Mesh {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const n = lamps.length;
  const pos = new Float32Array(n * 4);
  const col = new Float32Array(n * 4);
  lamps.forEach((l, i) => {
    pos.set([...l.p, l.r], i * 4);
    col.set([...l.c, l.fed ?? 0], i * 4);
  });
  const aPos = new InstancedBufferAttribute(pos, 4);
  const aCol = new InstancedBufferAttribute(col, 4);
  if (dynamic) { aPos.setUsage(DynamicDrawUsage); aCol.setUsage(DynamicDrawUsage); }
  g.setAttribute('aPos', aPos);
  g.setAttribute('aCol', aCol);
  g.instanceCount = n;
  const m = new Mesh(g, material({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      in vec4 aPos; in vec4 aCol; out vec2 vUv; out vec3 vCol; out float vStar;
      void main() {
        vec4 mv = viewMatrix * vec4(aPos.xyz, 1.);
        float d = max(-mv.z, 1.);
        float id = aPos.x * 3.1 + aPos.z;
        float px = aPos.w * 3.7 * uFocal / d;
        float want = max(px, 3.4);
        // Only a lamp that takes a few pixels has room for a glow of its own.
        vStar = smoothstep(2., 7., px);
        float keep = (px * px) / (want * want);
        vUv = position.xy;
        vCol = aCol.rgb * keep * exp(-d / 2600.);
        if (aCol.a > .5) vCol *= bridgePower(aPos.x, id);
        mv.xy += position.xy * want * d / uFocal;
        mv.z += aPos.w * 2.;
        gl_Position = projectionMatrix * mv;
        if (dot(vCol, vec3(1.)) < 1e-4) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: /* glsl */ `
      in vec2 vUv; in vec3 vCol; in float vStar;
      void main() {
        float r2 = dot(vUv, vUv);
        // A small hot core, a warm glow, and the faint star a lens draws.
        float core = exp(-r2 * 30.), glow = .07 * exp(-r2 * 5.);
        float an = atan(vUv.y, vUv.x);
        float star = pow(abs(cos(an * 3. + .5)), 26.) * .10 * exp(-sqrt(r2) * 4.2);
        float a = core * 1.35 + (glow + star) * vStar;
        outColor = vec4(vCol * a * smoothstep(1., .6, r2), 1.);
      }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 5;
  return m;
}
