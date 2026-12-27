// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The home hero's scene: Porto's Luís I bridge at night. Everything is
// geometry and shaders made here — no model, texture or font is downloaded —
// so the CSP stays as it is (docs/adr/0025, docs/adr/0027).
//
// Lazily imported by HeroScene.astro. The page drives it with frame(dt);
// media-src/ drives the same scene, with its own camera, to make the film.
import { HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, PerspectiveCamera, RGBAFormat, Scene, SphereGeometry, Vector3, WebGLRenderer, WebGLRenderTarget } from 'three';
import { createBridgeSim } from '../../scripts/bridge-sim.js';
import { buildBridge, netUniforms } from './bridge';
import { buildCity } from './city';
import { material, shared } from './glsl';
import { createPost } from './post';
import { buildVehicles } from './vehicles';
import { buildWater } from './water';

export interface Shot {
  eye: [number, number, number];
  look: [number, number, number];
  /** Horizontal field of view of the whole frame, in degrees. */
  fov: number;
  /** Lens shift, in fractions of the frame: moves the picture without turning the camera. */
  shift?: [number, number];
  /** Aspect of the whole frame, and what a different canvas keeps of it: the
      same as `object-fit: cover` with this `object-position` (0–1). */
  ref: number;
  pos: [number, number];
}

/** The hero's two framings. The posters in public/img/ are these at t = 0. */
export const SHOTS: Record<'wide' | 'tall', Shot> = {
  wide: { eye: [70, 11, 292], look: [-20, 24, 0], fov: 60, shift: [0.10, -0.20], ref: 16 / 9, pos: [1, 1] },
  tall: { eye: [40, 11, 300], look: [-2, 24, 0], fov: 46, shift: [0, -0.05], ref: 1, pos: [0.5, 0.5] },
};

export interface BridgeScene {
  sim: ReturnType<typeof createBridgeSim>;
  frame(dt: number): void;
  resize(w: number, h: number, dpr: number): void;
  /** −1…1 on both axes: a small move of the camera, for the pointer. */
  lean(x: number, y: number): void;
  shot(s: Shot): void;
  /** Seconds between two passes of the amber light; null: none. */
  probe(period: number | null): void;
  /** Where a point of the scene falls on the canvas, in CSS pixels. */
  project(x: number, y: number, z: number): { x: number; y: number };
  dispose(): void;
}

/** Gives the page a turn between the heavy steps, so nothing it does waits long. */
const breathe = () => new Promise<void>((r) => { setTimeout(r); });

export async function createBridgeScene(canvas: HTMLCanvasElement): Promise<BridgeScene | null> {
  let renderer: WebGLRenderer;
  try {
    // A software renderer would make the page slow: that visitor keeps the picture.
    renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
  } catch {
    return null;
  }
  if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) {
    renderer.dispose();
    return null;
  }
  renderer.autoClear = false;
  renderer.info.autoReset = false;

  const sim = createBridgeSim();
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, 2, 2600);
  const mirrorCam = new PerspectiveCamera(30, 1, 2, 2600);
  const mirrorM = new Matrix4();

  const hdr = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, samples: 4, minFilter: LinearFilter, magFilter: LinearFilter });
  const mirror = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });

  const sky = new Mesh(new SphereGeometry(2300, 32, 16), material({
    side: 1,
    depthWrite: false,
    vertexShader: 'out vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.); }',
    fragmentShader: /* glsl */ `
      in vec3 vD;
      void main() {
        vec3 d = normalize(vD); d.y = abs(d.y);
        vec3 c = skyColor(d);
        // Thin cloud, lit from below by the town.
        vec2 q = d.xz / (d.y + .16);
        float f = fbm(q * 1.15 + vec2(uTime * .004, 3.)) * .62 + fbm(q * 3.1 - uTime * .003) * .38;
        float cloud = smoothstep(.40, .78, f) * smoothstep(.02, .14, d.y);
        c += vec3(.0125, .0105, .0105) * cloud * exp(-d.y * 3.8);
        // A few stars, in the gaps, high up.
        vec2 grid = vec2(atan(d.z, d.x), d.y) * 340.;
        vec2 cell = floor(grid), p = fract(grid) - .5;
        float s = hash21(cell);
        c += vec3(.5, .55, .6) * step(.9965, s) * exp(-dot(p, p) * 34.) * .55 * (1. - cloud) * smoothstep(.12, .3, d.y) * (.35 + .65 * hash21(cell + 9.));
        outColor = vec4(c, 1.);
      }`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);

  scene.add(await buildBridge(breathe));
  await breathe();
  const city = await buildCity(breathe);
  scene.add(city.group);
  await breathe();
  const vehicles = buildVehicles(sim);
  scene.add(vehicles.group);
  const water = buildWater(renderer, mirror.texture, mirrorM);
  scene.add(water.mesh);
  scene.traverse((o) => { o.matrixAutoUpdate = o.matrixAutoUpdate && o.type === 'Group'; o.updateMatrix(); });

  const post = createPost(renderer);
  await breathe();
  // Compiles off the main thread where the browser can.
  renderer.setRenderTarget(hdr);
  // One material at a time, for the browsers that cannot.
  const seen = new Set<unknown>();
  const parts: Mesh[] = [];
  scene.traverse((o) => { if (o instanceof Mesh && !seen.has(o.material)) { seen.add(o.material); parts.push(o); } });
  for (const part of parts) {
    await renderer.compileAsync(part, camera, scene);
    await breathe();
  }

  let current = SHOTS.wide;
  const eye = new Vector3();
  const look = new Vector3();
  let leanX = 0, leanY = 0, wantX = 0, wantY = 0;
  let cssW = 1, cssH = 1, width = 1, height = 1;
  let period: number | null = null;
  let probeT = 0;

  function place() {
    eye.set(...current.eye);
    look.set(...current.look);
    // The camera breathes a little, like one held on a boat.
    const t = sim.time;
    eye.x += leanX * 7 + Math.sin(t * 0.11) * 1.6;
    eye.y = Math.max(2.5, eye.y + leanY * 3.4 + Math.sin(t * 0.17) * 0.35);
    const aspect = width / height;
    const fw = Math.min(1, aspect / current.ref);
    const fh = Math.min(1, current.ref / aspect);
    const f = 1 / Math.tan((current.fov * Math.PI) / 360);
    camera.updateProjectionMatrix();
    const [sx, sy] = current.shift ?? [0, 0];
    const e = camera.projectionMatrix.elements;
    e[0] = f / fw;
    e[5] = (f * current.ref) / fh;
    e[8] = -(sx * 2 - (2 * current.pos[0] - 1) * (1 - fw)) / fw;
    e[9] = -(sy * 2 + (2 * current.pos[1] - 1) * (1 - fh)) / fh;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.position.copy(eye);
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
    camera.updateMatrixWorld();

    mirrorCam.position.set(eye.x, -eye.y, eye.z);
    mirrorCam.up.set(0, 1, 0);
    mirrorCam.lookAt(look.x, -look.y, look.z);
    mirrorCam.updateMatrixWorld();
    mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCam.projectionMatrix.elements[9] = -e[9];
    mirrorCam.projectionMatrixInverse.copy(mirrorCam.projectionMatrix).invert();
    mirrorM.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirrorCam.projectionMatrix).multiply(mirrorCam.matrixWorldInverse);
    water.uniforms.uProj.value = [e[0], e[5]];
    netUniforms.uAspect.value = aspect;
  }

  const has = (x: number) => {
    const { off, on } = sim.state;
    const s = 1 - (x + 210) / 420;
    return off * 1.1 < s + 0.04 || on * 1.1 > 1 - s + 0.04;
  };

  function frame(dt: number) {
    const h = Math.min(0.1, Math.max(0, dt));
    sim.step(h);
    const ease = 1 - Math.exp(-h * 2.6);
    leanX += (wantX - leanX) * ease;
    leanY += (wantY - leanY) * ease;
    const { off, on, threat, shield } = sim.state;
    shared.uTime.value = sim.time;
    shared.uOff.value = off;
    shared.uOn.value = on;
    shared.uThreat.value = threat;
    shared.uShield.value = shield;
    if (period !== null) {
      probeT = (probeT + h) % period;
      netUniforms.uProbe.value = [212 - probeT * 60, probeT * 60 < 440 ? 1 : 0, 0, 0];
    } else netUniforms.uProbe.value = [0, 0, 0, 0];
    place();
    vehicles.update(h, eye, has);
    city.cars.update(sim.time);

    renderer.info.reset();
    shared.uEye.value.copy(mirrorCam.position);
    shared.uFocal.value = (mirrorCam.projectionMatrix.elements[5] * mirror.height) / 2;
    water.mesh.visible = false;
    renderer.setRenderTarget(mirror);
    renderer.clear();
    renderer.render(scene, mirrorCam);
    water.mesh.visible = true;
    shared.uEye.value.copy(eye);
    shared.uFocal.value = (camera.projectionMatrix.elements[5] * height) / 2;
    renderer.setRenderTarget(hdr);
    renderer.clear();
    renderer.render(scene, camera);
    post.render(hdr, sim.time);
  }

  const v = new Vector3();
  return {
    sim,
    frame,
    resize(w, h, dpr) {
      cssW = Math.max(1, w);
      cssH = Math.max(1, h);
      renderer.setPixelRatio(dpr);
      renderer.setSize(cssW, cssH, false);
      width = Math.max(1, Math.round(cssW * dpr));
      height = Math.max(1, Math.round(cssH * dpr));
      hdr.setSize(width, height);
      const s = Math.min(1, 900 / width);
      mirror.setSize(Math.max(1, Math.round(width * Math.max(0.5, s * 0.75))), Math.max(1, Math.round(height * Math.max(0.5, s * 0.75))));
      water.uniforms.uMirrorH.value = mirror.height;
      post.resize(width, height);
    },
    lean(x, y) { wantX = x; wantY = y; },
    shot(s) { current = s; },
    probe(p) { if (p !== period) { period = p; probeT = 0; } },
    project(x, y, z) {
      v.set(x, y, z).project(camera);
      return { x: (v.x * 0.5 + 0.5) * cssW, y: (0.5 - v.y * 0.5) * cssH };
    },
    dispose() {
      scene.traverse((o) => {
        const m = o as Mesh;
        m.geometry?.dispose();
        (m.material as { dispose?: () => void } | undefined)?.dispose?.();
      });
      hdr.dispose();
      mirror.dispose();
      post.dispose();
      renderer.dispose();
    },
  };
}
