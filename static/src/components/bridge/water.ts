// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The Douro. What makes water at night look like water is how it stretches
// each light into a broken vertical streak, so that is what is computed: the
// scene is drawn mirrored into a texture, and each pixel of the river
// gathers it along the spread of its waves' slopes. The slope map stores the
// slopes and their squares; its mipmaps then say how rough the water is
// inside a distant pixel, which is what keeps the far river from sparkling.
import { DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, PlaneGeometry, RepeatWrapping, RGBAFormat, type Texture, type WebGLRenderer } from 'three';
import { material, rng } from './glsl';

const SIZE = 256;

/** A tile of small waves: many sines that fit it exactly, mostly along the wind. */
function slopeMap(): DataTexture {
  const R = rng(172);
  const sx = new Float32Array(SIZE * SIZE);
  const sz = new Float32Array(SIZE * SIZE);
  const ca = new Float32Array(SIZE);
  const sa = new Float32Array(SIZE);
  for (let w = 0; w < 64; w++) {
    const k = 2 + Math.floor(34 * (w / 64) ** 1.5 + R() * 3);
    const dir = (R() - 0.5) * 2.5 + 0.5;
    const kx = Math.round(k * Math.cos(dir));
    const kz = Math.round(k * Math.sin(dir));
    const len = Math.hypot(kx, kz) || 1;
    const amp = len ** -0.42 * (0.4 + R());
    const ph = R() * 6.283;
    for (let i = 0; i < SIZE; i++) {
      ca[i] = Math.cos((6.28318 * kx * i) / SIZE + ph);
      sa[i] = Math.sin((6.28318 * kx * i) / SIZE + ph);
    }
    for (let j = 0; j < SIZE; j++) {
      const cb = Math.cos((6.28318 * kz * j) / SIZE);
      const sb = Math.sin((6.28318 * kz * j) / SIZE);
      for (let i = 0; i < SIZE; i++) {
        const c = (ca[i] * cb - sa[i] * sb) * amp;
        sx[j * SIZE + i] += (c * kx) / len;
        sz[j * SIZE + i] += (c * kz) / len;
      }
    }
  }
  let v = 0;
  for (let i = 0; i < sx.length; i++) v += sx[i] ** 2 + sz[i] ** 2;
  const norm = 1 / Math.sqrt(v / sx.length);
  const data = new Uint16Array(SIZE * SIZE * 4);
  for (let i = 0; i < sx.length; i++) {
    const a = sx[i] * norm;
    const b = sz[i] * norm;
    data[i * 4] = DataUtils.toHalfFloat(a);
    data[i * 4 + 1] = DataUtils.toHalfFloat(b);
    data[i * 4 + 2] = DataUtils.toHalfFloat(a * a);
    data[i * 4 + 3] = DataUtils.toHalfFloat(b * b);
  }
  const t = new DataTexture(data, SIZE, SIZE, RGBAFormat, HalfFloatType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

export function buildWater(renderer: WebGLRenderer, reflection: Texture, mirror: Matrix4) {
  const slopes = slopeMap();
  slopes.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const uniforms = {
    tSlope: { value: slopes },
    tMirror: { value: reflection },
    uMirror: { value: mirror },
    uProj: { value: [1, 1] },
    uMirrorH: { value: 512 },
  };
  const mesh = new Mesh(new PlaneGeometry(3000, 2400).rotateX(-Math.PI / 2), material({
    uniforms,
    vertexShader: /* glsl */ `
      out vec3 vP;
      void main() { vec4 w = modelMatrix * vec4(position, 1.); vP = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      in vec3 vP;
      uniform vec3 uEye; uniform sampler2D tSlope, tMirror; uniform mat4 uMirror; uniform vec2 uProj; uniform float uMirrorH;
      // Adds one layer of waves: size in metres, drift in m/s, steepness.
      void layer(inout vec2 s, inout vec2 v, float size, vec2 drift, mat2 r, float amp) {
        vec4 t = texture(tSlope, r * (vP.xz + drift * uTime) / size);
        vec2 m = t.xy * r;
        s += m * amp;
        v += max(t.zw - t.xy * t.xy, 0.) * amp * amp;
      }
      void main() {
        vec3 V = uEye - vP; float dist = length(V); V /= dist;
        float g = max(V.y, .004);
        vec2 s = vec2(0.), var = vec2(0.);
        mat2 r1 = mat2(.80, .60, -.60, .80), r2 = mat2(.45, -.893, .893, .45), r3 = mat2(-.2, .98, -.98, -.2);
        // Patches of breeze: the river is never evenly rough.
        float gust = .62 + .75 * smoothstep(.28, .72, fbm(vP.xz * vec2(.011, .006) + uTime * vec2(.012, .02)));
        layer(s, var, 118., vec2(.9, 1.7), r1, .010);
        layer(s, var, 47., vec2(-.8, 1.3), r2, .015 * gust);
        layer(s, var, 19., vec2(.55, .95), r3, .023 * gust);
        layer(s, var, 8.3, vec2(-.35, .75), r1, .030 * gust);
        layer(s, var, 3.1, vec2(.30, .35), r2, .027 * gust);
        // Split along the line of sight and across it.
        vec2 dir = normalize(V.xz + 1e-5), side = vec2(-dir.y, dir.x);
        float along = dot(s, dir), across = dot(s, side);
        float rough = sqrt(dot(var, vec2(.5)) + .00012);
        vec4 m = uMirror * vec4(vP, 1.);
        vec2 uv0 = m.xy / m.w;
        float elev = asin(g);
        // Seven slopes of the ones hidden inside the pixel (a normal's quantiles).
        vec3 sum = vec3(0.); float wsum = 0.;
        for (int i = 0; i < 9; i++) {
          float q = (float(i) - 4.) * .5;
          float w = exp(-.5 * q * q);
          float a = along + rough * q;
          float e = abs(elev + 2. * a);
          vec2 uv = uv0 + vec2(2. * g * across * 1.2, e - elev) * uProj * .5;
          // Each sample stands for a stretch of the mirrored image: read it blurred.
          float span = max(rough * uProj.y * .5 * uMirrorH, 1.);
          uv.y = clamp(uv.y, .002, .998); uv.x = clamp(uv.x, .002, .998);
          float cosT = clamp(sin(clamp((e + elev) * .5, 0., 1.5)), 0., 1.);
          float F = .02 + .98 * pow(1. - cosT, 5.);
          sum += min(textureLod(tMirror, uv, log2(span) * .82).rgb, vec3(40.)) * F * w;
          wsum += w;
        }
        vec3 c = sum / wsum;
        // The little light that comes back from inside the river.
        c += vec3(.0011, .0022, .0026) * (1. + 1.5 * g);
        outColor = vec4(haze(c, uEye, vP), 1.);
      }`,
  }));
  mesh.position.set(0, 0, -300);
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
