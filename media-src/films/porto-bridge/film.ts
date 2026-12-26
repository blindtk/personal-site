// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The film of the home hero's scene: the same bridge and the same simulated
// attack (static/src/components/hero/), seen by a moving camera. One clock:
// the cuts only change the camera, never the action.
// scripts/render-bridge.mjs drives it frame by frame.
import { createBridgeScene, SHOTS, type BridgeScene, type Shot } from '../../../static/src/components/hero/bridge-scene';

type V3 = [number, number, number];
export const LENGTH = 28;
/** When the attack starts. */
const ATTACK = 9.6;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
// Starts and ends already moving: a camera on a crane, not on a spring.
const glide = (t: number) => t + (Math.sin(2 * Math.PI * (t - 0.5)) / (2 * Math.PI)) * 0.35;

/** `blur`: sub-frames averaged over a half-open shutter, for fast pans. */
interface Cut { from: number; to: number; blur?: number; at: (t: number, s: BridgeScene) => Shot }
const move = (e0: V3, e1: V3, l0: V3, l1: V3, f0: number, f1 = f0) => (t: number): Shot => ({
  eye: mix3(e0, e1, glide(t)), look: mix3(l0, l1, glide(t)), fov: mix(f0, f1, glide(t)), ref: 16 / 9, pos: [0.5, 0.5],
});

const CUTS: Cut[] = [
  // On the river, past the moored rabelos, towards the arch.
  { from: 0, to: 4.2, at: move([56, 4.2, 236], [40, 7, 196], [12, 25, 0], [0, 32, 0], 60, 58) },
  // Beside the metro, over the river, with the old town behind it.
  { from: 4.2, to: 9.2, blur: 6, at: (t, s) => {
    const x = s.sim.trains[0].x;
    return { eye: [x + mix(26, 4, t), 69, -37], look: [x - mix(24, 42, t), 61.5, 6], fov: 52, ref: 16 / 9, pos: [0.5, 0.5] };
  } },
  // The attack, wide: it comes in from Gaia and takes the bridge.
  { from: 9.2, to: 15.3, at: move([64, 24, 232], [46, 30, 222], [-6, 33, 0], [-12, 36, 0], 62, 60) },
  // Under the dark arch: the road stopped, the queue of tail lights.
  { from: 15.3, to: 18.6, at: move([58, 14, 60], [50, 15.5, 54], [-30, 25, -6], [-34, 28, -6], 66, 64) },
  // The power comes back, seen from above, and the camera leaves.
  { from: 18.6, to: LENGTH, at: move([96, 74, 190], [44, 52, 292], [-14, 34, -10], [-26, 30, 10], 58, 62) },
];

let scene: BridgeScene;
let t = 0;
let fired = false;
const sum = document.createElement('canvas').getContext('2d')!;
const canvas = document.getElementById('c') as HTMLCanvasElement;

const api = {
  LENGTH,
  async start(w: number, h: number) {
    // This machine only renders: the scene's refusal of slow GPUs is for visitors.
    const get = HTMLCanvasElement.prototype.getContext as (...a: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, o?: object) {
      return get.call(this, type, { ...o, failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: true });
    } as typeof HTMLCanvasElement.prototype.getContext;
    const s = await createBridgeScene(canvas);
    if (!s) throw new Error('no WebGL2');
    scene = s;
    scene.resize(w, h, 1);
  },
  /** The hero's posters: the scene's first frame in each framing. */
  poster(name: 'wide' | 'tall') {
    scene.shot(SHOTS[name]);
    scene.frame(0);
    return canvas.toDataURL('image/png');
  },
  /** Moves the clock to `to` in steps of `dt`, drawing only the last one. */
  frameAt(to: number, dt: number) {
    while (t + dt < to - 1e-6) { act(); scene.sim.step(dt); t += dt; }
    act();
    const cut = CUTS.find((c) => t >= c.from && t < c.to) ?? CUTS[CUTS.length - 1];
    const n = cut.blur ?? 1;
    if (n > 1) { scene.sim.step(dt / 2); t += dt / 2; }
    const sub = n > 1 ? dt / 2 / n : dt;
    for (let k = 0; k < n; k++) {
      scene.shot(cut.at((t - cut.from) / (cut.to - cut.from), scene));
      scene.frame(sub);
      t += sub;
      if (n === 1) break;
      if (!k) Object.assign(sum.canvas, { width: canvas.width, height: canvas.height });
      // A running average: the k-th picture weighs 1/k.
      sum.globalAlpha = 1 / (k + 1);
      sum.drawImage(canvas, 0, 0);
    }
    if (n > 1) return sum.canvas.toDataURL('image/png');
    return canvas.toDataURL('image/png');
  },
};
function act() {
  if (!fired && t >= ATTACK) { fired = true; scene.sim.attack(); }
}
Object.assign(window, { film: api });
