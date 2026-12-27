// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// From the HDR picture to the screen: a bloom made of a chain of half-size
// blurs (what a lens does around a lamp), the tone curve, a trace of grain
// against banding in the dark sky.
import { BufferAttribute, BufferGeometry, Camera, GLSL3, HalfFloatType, LinearFilter, Mesh, NoBlending, RGBAFormat, Scene, ShaderMaterial, WebGLRenderTarget, type Texture, type WebGLRenderer } from 'three';

const VERT = 'out vec2 vUv; void main() { vUv = position.xy * .5 + .5; gl_Position = vec4(position.xy, 0., 1.); }';
const LEVELS = 6;

export function createPost(renderer: WebGLRenderer) {
  const scene = new Scene();
  const camera = new Camera();
  const tri = new BufferGeometry();
  tri.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new Mesh(tri);
  quad.frustumCulled = false;
  scene.add(quad);
  const pass = (uniforms: Record<string, { value: unknown }>, body: string) => new ShaderMaterial({
    glslVersion: GLSL3, uniforms, depthTest: false, depthWrite: false, blending: NoBlending,
    vertexShader: VERT,
    fragmentShader: `precision highp float; in vec2 vUv; out vec4 o;\n${body}`,
  });
  const down = pass({ t: { value: null }, px: { value: [1, 1] }, first: { value: 0 } }, /* glsl */ `
    uniform sampler2D t; uniform vec2 px; uniform float first;
    vec3 s(vec2 d) { return min(texture(t, vUv + d * px).rgb, vec3(90.)); }
    float k(vec3 c) { return first > .5 ? 1. / (1. + max(c.r, max(c.g, c.b)) * .06) : 1.; }
    void main() {
      vec3 a = s(vec2(-1, -1)), b = s(vec2(1, -1)), c = s(vec2(-1, 1)), d = s(vec2(1, 1));
      vec3 e = (s(vec2(-2, -2)) + s(vec2(0, -2)) + s(vec2(-2, 0)) + s(vec2(0))) * .25;
      vec3 f = (s(vec2(2, -2)) + s(vec2(0, -2)) + s(vec2(2, 0)) + s(vec2(0))) * .25;
      vec3 g = (s(vec2(-2, 2)) + s(vec2(0, 2)) + s(vec2(-2, 0)) + s(vec2(0))) * .25;
      vec3 h = (s(vec2(2, 2)) + s(vec2(0, 2)) + s(vec2(2, 0)) + s(vec2(0))) * .25;
      vec3 m = (a + b + c + d) * .25;
      float wm = .5 * k(m), we = .125 * k(e), wf = .125 * k(f), wg = .125 * k(g), wh = .125 * k(h);
      o = vec4((m * wm + e * we + f * wf + g * wg + h * wh) / (wm + we + wf + wg + wh), 1.);
    }`);
  const up = pass({ t: { value: null }, base: { value: null }, px: { value: [1, 1] } }, /* glsl */ `
    uniform sampler2D t, base; uniform vec2 px;
    vec3 s(vec2 d) { return texture(t, vUv + d * px).rgb; }
    void main() {
      vec3 c = s(vec2(0)) * 4. + (s(vec2(1, 0)) + s(vec2(-1, 0)) + s(vec2(0, 1)) + s(vec2(0, -1))) * 2.
        + s(vec2(1, 1)) + s(vec2(-1, 1)) + s(vec2(1, -1)) + s(vec2(-1, -1));
      o = vec4(texture(base, vUv).rgb + c / 16. * .92, 1.);
    }`);
  const uFinal = { t: { value: null as Texture | null }, bloom: { value: null as Texture | null }, time: { value: 0 }, exposure: { value: 1 }, out_: { value: [1, 1] } };
  const final = pass(uFinal, /* glsl */ `
    uniform sampler2D t, bloom; uniform float time, exposure; uniform vec2 out_;
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    vec3 curve(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
    void main() {
      vec3 c = texture(t, vUv).rgb + texture(bloom, vUv).rgb * .034;
      c *= exposure;
      // Hot lamps go towards white instead of a flat orange.
      float l = max(c.r, max(c.g, c.b));
      c = mix(c, vec3(l), smoothstep(4., 34., l) * .55);
      c = curve(c * 1.25);
      c = mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
      c += (hash(vUv * out_ + fract(time) * 61.) - .5) * .014;
      o = vec4(c, 1.);
    }`);

  const opts = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false } as const;
  const downs = Array.from({ length: LEVELS }, () => new WebGLRenderTarget(1, 1, opts));
  const ups = Array.from({ length: LEVELS - 1 }, () => new WebGLRenderTarget(1, 1, opts));
  const draw = (mat: ShaderMaterial, to: WebGLRenderTarget | null) => {
    quad.material = mat;
    renderer.setRenderTarget(to);
    renderer.render(scene, camera);
  };
  return {
    exposure: uFinal.exposure,
    resize(w: number, h: number) {
      downs.forEach((r, i) => r.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
      ups.forEach((r, i) => r.setSize(downs[i].width, downs[i].height));
      uFinal.out_.value = [w, h];
    },
    render(hdr: WebGLRenderTarget, time: number) {
      let src = hdr;
      downs.forEach((r, i) => {
        down.uniforms.t.value = src.texture;
        down.uniforms.px.value = [1 / src.width, 1 / src.height];
        down.uniforms.first.value = i === 0 ? 1 : 0;
        draw(down, r);
        src = r;
      });
      for (let i = LEVELS - 2; i >= 0; i--) {
        up.uniforms.t.value = src.texture;
        up.uniforms.base.value = downs[i].texture;
        up.uniforms.px.value = [1 / src.width, 1 / src.height];
        draw(up, ups[i]);
        src = ups[i];
      }
      uFinal.t.value = hdr.texture;
      uFinal.bloom.value = src.texture;
      uFinal.time.value = time;
      draw(final, null);
    },
    dispose() {
      [...downs, ...ups].forEach((r) => r.dispose());
      [down, up, final].forEach((x) => x.dispose());
      tri.dispose();
    },
  };
}
