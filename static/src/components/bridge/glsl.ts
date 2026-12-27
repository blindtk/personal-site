// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// GLSL shared by every material of the bridge scene (GLSL ES 3.00). Everything
// is linear HDR: lamps are tens of times brighter than walls, and the last
// pass (post.ts) brings it down to the screen.
import { GLSL3, ShaderMaterial, Vector3, type IUniform, type ShaderMaterialParameters } from 'three';

/** One object shared by all the materials, so a value is set once per frame. */
export const shared: Record<string, IUniform> = {
  uTime: { value: 0 },
  /** Fronts of the blackout and of the recovery along the bridge, 0–1. */
  uOff: { value: 0 },
  uOn: { value: 0 },
  uThreat: { value: 0 },
  uShield: { value: 0 },
  /** Where the camera really is, also while drawing the reflection. */
  uEye: { value: new Vector3() },
  /** Pixels per metre at one metre: turns a size in metres into pixels. */
  uFocal: { value: 1000 },
};

export const COMMON = /* glsl */ `
precision highp float;
uniform float uTime, uOff, uOn, uThreat, uShield, uFocal;

// While drawing the reflection the eye is under the river: what is below the
// surface would hide the rest.
#define ABOVE_WATER if (uEye.y < 0. && vP.y < 0.) discard;

float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return s; }

// The sky, also used as the colour of the haze: night blue overhead (the
// page's own background, so there is no seam) and the city's glow low down.
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.);
  vec3 zenith = vec3(.0062, .0078, .0104);
  vec3 low = vec3(.0135, .0185, .0290);
  vec3 c = mix(low, zenith, smoothstep(0., .42, h));
  c += vec3(.030, .0175, .0085) * exp(-h * 15.) * (.72 + .28 * d.x);
  return c;
}
vec3 haze(vec3 c, vec3 eye, vec3 p) {
  vec3 v = p - eye; float d = length(v);
  float k = 1. - exp(-max(d - 120., 0.) / 1500.);
  return mix(c, skyColor(normalize(vec3(v.x, abs(v.y) * .35, v.z))), k);
}
// Does a point at x along the bridge have power? The blackout eats the bridge
// from Gaia, the recovery returns from Porto. Each edge is some 18 m deep, so
// no bar is ever cut in two, and flickers.
float bridgePower(float x, float id) {
  float s = 1. - clamp((x + 210.) / 420., 0., 1.);
  float jitter = (hash11(id * 7.13) - .5) * .012;
  float off = smoothstep(0., .045, uOff * 1.1 - s - jitter - .04);
  float r = 1. - s;
  float on = smoothstep(0., .045, uOn * 1.1 - r - jitter - .04);
  float edge = off * (1. - smoothstep(0., .10, uOff * 1.1 - s - jitter - .04));
  float flick = step(.55, hash21(vec2(floor(uTime * 22.), id)));
  return clamp(max(1. - off + edge * flick, on), 0., 1.);
}
`;

export const AMBER = 'vec3(1., .56, .20)';

export function material(p: ShaderMaterialParameters & { vertexShader: string; fragmentShader: string }): ShaderMaterial {
  return new ShaderMaterial({
    ...p,
    glslVersion: GLSL3,
    uniforms: { ...shared, ...p.uniforms },
    vertexShader: COMMON + p.vertexShader,
    fragmentShader: `${COMMON}\nout vec4 outColor;\n${p.fragmentShader}`,
  });
}

/** Deterministic random numbers: the city is the same on every visit. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
