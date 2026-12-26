// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

// The home hero's bridge — pure logic, no DOM and no WebGL: where the trains
// and the cars are, and what a simulated attack does to them. The drawing
// (components/hero/) only reads this state, so the same steps give the same
// picture on the page, in the film (media-src/) and in the tests.
//
// Units: metres and seconds. x runs along the bridge, from Porto (negative)
// to Gaia (positive); 0 is the crown of the arch.

/** Half of the stretch the trains run on; past it they wrap to the other end. */
export const TRACK_HALF = 290;
/** Half of the lower road's ring, and where its cars stop when it closes. */
export const ROAD_HALF = 150;
export const STOP_LINE = 62;
export const TRAIN_SPEED = 12;
export const CAR_SPEED = 9;
const TRAIN_BRAKE = 2.8;
const TRAIN_ACCEL = 1.3;
/** Distance between the front bumpers of two stopped cars. */
export const CAR_GAP = 7.5;

/** The simulated attack, in seconds from the click. */
export const INCIDENT = Object.freeze({
  spread: 1.2, // the intruder starts moving along the network
  dark: 4.6, // the whole bridge is off
  detect: 6.2, // the alerts are put together
  isolate: 7.8, // the segment is cut off
  restore: 9.4, // power and signalling come back, end to end
  lit: 12.4, // the whole bridge is on again
  end: 16.5, // nobody is waiting any more
});
/** People held up at the worst moment: about three full trains. */
export const WAITING_MAX = 640;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
const smooth = (t) => t * t * (3 - 2 * t);

/**
 * The state of the incident `t` seconds after the click; null (or a time
 * outside the incident) is normal service.
 * - `off`, `on`: how far along the bridge (0–1) the blackout and then the
 *   recovery have got. A place has power if `off` has not reached it yet, or
 *   `on` already has.
 * - `threat`: strength of the red trace; `shield`: strength of the cut.
 * - `halt`: trains and cars have to stop.
 */
export function incidentAt(t) {
  const I = INCIDENT;
  if (typeof t !== 'number' || !(t >= 0) || t >= I.end) {
    return { phase: 'normal', off: 0, on: 0, threat: 0, shield: 0, halt: false, waiting: 0 };
  }
  const phase = t < I.spread ? 'breach'
    : t < I.detect ? 'spread'
      : t < I.isolate ? 'detect'
        : t < I.restore ? 'isolate'
          : t < I.lit ? 'restore' : 'recover';
  const up = smooth(ramp(t, 3, I.isolate));
  const down = 1 - smooth(ramp(t, I.lit - 1.5, I.end - 0.6));
  return {
    phase,
    off: ramp(t, I.spread, I.dark),
    on: smooth(ramp(t, I.restore, I.lit)),
    threat: ramp(t, 0, 0.5) * (1 - ramp(t, I.isolate, I.isolate + 0.9)),
    shield: ramp(t, I.isolate, I.isolate + 0.35) * (1 - ramp(t, I.lit, I.lit + 1.5)),
    halt: t >= I.spread + 0.4 && t < I.lit - 1.4,
    waiting: Math.round(WAITING_MAX * Math.min(up, down)),
  };
}

/** Wraps x into [-half, half). */
export const wrap = (x, half) => ((((x + half) % (2 * half)) + 2 * half) % (2 * half)) - half;

/** The simulation. `step(dt)` moves it; everything else is read-only state. */
export function createBridgeSim() {
  // Two trains towards Gaia and one towards Porto, spaced so that there is
  // always at least one on the arch when someone presses the button.
  const trains = [
    { dir: 1, x: -48, v: TRAIN_SPEED },
    { dir: 1, x: 242, v: TRAIN_SPEED },
    { dir: -1, x: 150, v: TRAIN_SPEED },
  ];
  const cars = [];
  for (const dir of [1, -1]) {
    const gaps = [0, 21, 58, 71, 118, 149, 163, 214, 251];
    for (const g of gaps) cars.push({ dir, x: wrap(-ROAD_HALF + g + (dir > 0 ? 0 : 33), ROAD_HALF), v: CAR_SPEED, braking: false });
  }
  const sim = {
    time: 0,
    /** Seconds since the click, or null in normal service. */
    incident: /** @type {number | null} */ (null),
    state: incidentAt(null),
    trains,
    cars,
    /** Starts the incident; ignored while one is running. */
    attack() {
      if (sim.incident !== null) return false;
      sim.incident = 0;
      sim.state = incidentAt(0);
      return true;
    },
    step(dt) {
      // A tab that comes back after a while must not jump: at most 100 ms.
      const h = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
      sim.time += h;
      if (sim.incident !== null) {
        sim.incident += h;
        if (sim.incident >= INCIDENT.end) sim.incident = null;
      }
      sim.state = incidentAt(sim.incident);
      const { halt } = sim.state;
      for (const t of trains) {
        t.v = halt ? Math.max(0, t.v - TRAIN_BRAKE * h) : Math.min(TRAIN_SPEED, t.v + TRAIN_ACCEL * h);
        t.x = wrap(t.x + t.dir * t.v * h, TRACK_HALF);
      }
      stepCars(cars, halt, h);
    },
  };
  return sim;
}

/** Car following (the Intelligent Driver Model), one lane each way. */
function stepCars(cars, halt, h) {
  const accel = cars.map((c) => {
    let gap = Infinity;
    let dv = 0;
    for (const o of cars) {
      if (o === c || o.dir !== c.dir) continue;
      const d = (((o.x - c.x) * c.dir) % (2 * ROAD_HALF) + 2 * ROAD_HALF) % (2 * ROAD_HALF);
      if (d < gap) { gap = d; dv = c.v - o.v; }
    }
    gap -= CAR_GAP - 2;
    if (halt) {
      // A closed road is a stopped car at the line, for those still before it.
      const line = STOP_LINE - c.x * c.dir;
      if (line > -1 && line < gap) { gap = line; dv = c.v; }
    }
    const a = 2.2;
    const b = 3;
    const wanted = 2 + Math.max(0, c.v * 0.9 + (c.v * dv) / (2 * Math.sqrt(a * b)));
    return a * (1 - (c.v / CAR_SPEED) ** 4 - (wanted / Math.max(0.3, gap)) ** 2);
  });
  cars.forEach((c, i) => {
    const v = Math.max(0, c.v + Math.max(-7, accel[i]) * h);
    c.braking = accel[i] < -0.6 || v < 0.25;
    c.v = v;
    c.x = wrap(c.x + c.dir * v * h, ROAD_HALF);
  });
}
