// SPDX-FileCopyrightText: Copyright the personal-site contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAR_GAP, INCIDENT, ROAD_HALF, STOP_LINE, TRAIN_SPEED, WAITING_MAX, createBridgeSim, incidentAt, wrap,
} from '../src/scripts/bridge-sim.js';

const DT = 1 / 60;
const run = (sim, seconds, each = () => {}) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) { sim.step(DT); each(sim); }
};
/** Smallest distance between two cars of the same lane, round the ring. */
const minGap = (cars) => {
  let min = Infinity;
  for (const a of cars) for (const b of cars) {
    if (a === b || a.dir !== b.dir) continue;
    min = Math.min(min, wrap(b.x - a.x, ROAD_HALF) * a.dir > 0 ? Math.abs(wrap(b.x - a.x, ROAD_HALF)) : Infinity);
  }
  return min;
};

test('incidentAt: each phase starts exactly at its time, and the end is normal service', () => {
  const starts = [['breach', 0], ['spread', INCIDENT.spread], ['detect', INCIDENT.detect], ['isolate', INCIDENT.isolate], ['restore', INCIDENT.restore], ['recover', INCIDENT.lit], ['normal', INCIDENT.end]];
  starts.forEach(([phase, at], i) => {
    assert.equal(incidentAt(at).phase, phase);
    if (i > 0) assert.equal(incidentAt(at - 0.001).phase, starts[i - 1][0]);
  });
});

test('incidentAt: no incident, or a time that is not one, leaves the bridge on', () => {
  for (const t of [null, undefined, NaN, -0.001, Infinity, '3']) {
    assert.deepEqual(incidentAt(t), { phase: 'normal', off: 0, on: 0, threat: 0, shield: 0, halt: false, waiting: 0 }, String(t));
  }
});

test('incidentAt: the lights come back only after the segment is isolated and the red is gone', () => {
  for (let t = 0; t < INCIDENT.end; t += 0.01) {
    const s = incidentAt(t);
    if (s.on > 0) assert.equal(s.threat, 0, `red trace at ${t}`);
    if (s.on > 0) assert.equal(s.off, 1, `recovery before the blackout is over at ${t}`);
    assert.ok(s.waiting >= 0 && s.waiting <= WAITING_MAX);
  }
  assert.equal(incidentAt(INCIDENT.isolate).waiting, WAITING_MAX);
  assert.equal(incidentAt(INCIDENT.end - 0.001).waiting, 0, 'the counter must not jump to zero');
});

test('wrap: the far end is the near one', () => {
  assert.equal(wrap(10, 10), -10);
  assert.equal(wrap(-10, 10), -10);
  assert.equal(wrap(-10.5, 10), 9.5);
  assert.equal(wrap(45, 10), 5);
});

test('attack: everything stops, no car crosses a closed line or touches another, and all of it starts again', () => {
  const sim = createBridgeSim();
  run(sim, 20, (s) => assert.ok(minGap(s.cars) > 4.6, `cars overlap at ${s.time}`));
  assert.equal(sim.attack(), true);
  assert.equal(sim.attack(), false, 'a second click must not restart it');
  let before = sim.cars.map((c) => c.x * c.dir);
  run(sim, INCIDENT.restore, (s) => {
    assert.ok(minGap(s.cars) > 4.6, `cars overlap at ${s.time}`);
    const now = s.cars.map((c) => c.x * c.dir);
    // Cars too close to the line when it closes may still run it: 3 s.
    if (s.incident > 3) now.forEach((x, i) => assert.ok(!(before[i] <= STOP_LINE + 1 && x > STOP_LINE + 1), `car ${i} crossed at ${s.incident}`));
    before = now;
  });
  assert.ok(sim.trains.every((t) => t.v === 0));
  for (const dir of [1, -1]) {
    const first = Math.max(...sim.cars.filter((c) => c.dir === dir && c.x * dir < STOP_LINE + 1).map((c) => c.x * dir));
    const car = sim.cars.find((c) => c.dir === dir && c.x * dir === first);
    assert.ok(car.v < 0.1 && car.braking && first > STOP_LINE - CAR_GAP, `lane ${dir}: nobody stopped at the line`);
  }
  run(sim, 30, (s) => assert.ok(minGap(s.cars) > 4.6, `cars overlap at ${s.time}`));
  assert.equal(sim.incident, null);
  assert.ok(sim.trains.every((t) => t.v === TRAIN_SPEED));
  assert.ok(sim.cars.every((c) => c.v > 3), 'a car stayed stopped');
  assert.equal(sim.attack(), true, 'it can run again');
});

test('step: a long gap counts as 100 ms, and a bad interval as nothing', () => {
  const sim = createBridgeSim();
  sim.step(60);
  assert.equal(sim.time, 0.1);
  for (const bad of [NaN, -1, undefined, Infinity]) sim.step(bad);
  assert.equal(sim.time, 0.1);
  assert.ok(sim.cars.every((c) => Number.isFinite(c.x)));
});
