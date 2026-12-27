// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The first frame of the home's bridge scene (static/src/components/bridge/)
// in each of its framings, for scripts/render-bridge.mjs. It can also draw a
// moment of the simulated attack, to look at.
import { createBridgeScene, SHOTS, type BridgeScene } from '../../../static/src/components/bridge/bridge-scene';

const canvas = document.getElementById('c') as HTMLCanvasElement;
let scene: BridgeScene;

const api = {
  async start(name: 'wide' | 'tall', w: number, h: number) {
    // This machine only renders: the scene's refusal of slow GPUs is for visitors.
    const get = HTMLCanvasElement.prototype.getContext as (...a: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, o?: object) {
      return get.call(this, type, { ...o, failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: true });
    } as typeof HTMLCanvasElement.prototype.getContext;
    const s = await createBridgeScene(canvas);
    if (!s) throw new Error('no WebGL2');
    scene = s;
    scene.resize(w, h, 1);
    scene.shot(SHOTS[name]);
  },
  /** A PNG; `attack`: seconds into the simulated attack, or null for the first frame. */
  draw(attack: number | null) {
    if (attack !== null) {
      scene.sim.attack();
      // Whole frames, not only the simulation: the lights inside the trains fade frame by frame.
      for (let left = attack; left > 1e-6; left -= 0.1) scene.frame(Math.min(0.1, left));
    }
    scene.frame(0);
    return canvas.toDataURL('image/png');
  },
};
Object.assign(window, { posters: api });
