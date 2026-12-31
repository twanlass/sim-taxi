/**
 * What a smash pays, traced (tools/streettrace.mjs): main.js's glue round the street's smashes —
 * `roadwork.onSmash` (L3376-3392: the Stuntman's combo step and its sixth of a tank, once per street,
 * not after the run is over), `streetProps.onSmash` (L3405-3410: a post box's or a hot dog cart's
 * half step), the flatbed's `onSmash`/`onLand` and the box spill's `onLand`/`onPunt` (L3521-3541:
 * shake and dust only) — copied below line for line, against `Game/SmashPay.swift`, the app's copy.
 *
 * The modules under it are the web's own: game/roadwork.js and game/streetprops.js driven by a
 * scripted taxi, game/combometer.js, game/boost.js with Joystick mode's bottomless tank (main.js
 * L9318-9325), and `landCombo` (L5946). What is stubbed: the fare board (a `job` and a `gameOver`
 * flag, and a drop-off that pays as game/fares.js L2614-2617 does), the browser's timers (one queue,
 * advanced at the top of each step, the same rules as Game/Timers.swift), `flyEnergyToBoost` on its
 * bottomless path (game/energybits.js: no bits, `onArrive` after `delay`), and the camera and the
 * dust, which record what they were asked (`kickShake`, `dust.burst`). The flatbed's and the box
 * spill's events are fired by the script rather than by their modules: those modules are traced by
 * their own traces, and what is under test here is what main.js does with the event.
 *
 * The script, at 1/60: three props driven through (on a job, on a job, off it), a drop-off, the
 * square's furniture twice, the
 * flatbed's and the box spill's six events, then the roadworks three times — through a closed lane
 * end to end on a job (the near trestle pays, the far one from behind does not), the same off the
 * job (the fuel without the combo), and the same with the run over (neither) — with a prop knocked
 * over after the run has ended, and a drop-off after the first street.
 *
 * Lines: `E` a module's event, `C` a combo landed (label, mult, added, and the pop's text), `F` a
 * fuel flight set off, `A` one arriving, `K` a shake, `D` a dust burst, `$` a drop-off, `S` the
 * state every `every` steps (the meter, the tank, the till, the board's flags, the zone, the props).
 */
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { makeRng } from '../../src/util/rng.js';
import { cityNetwork } from '../../src/city/roadnet.js';
import { createRoadwork } from '../../src/game/roadwork.js';
import { createStreetProps, planSquareProps, SQUARE_KINDS } from '../../src/game/streetprops.js';
import { cityBends } from '../../src/city/yjunction.js';
import { bankFloor } from '../../src/city/riverwalk.js';
import { pondDist } from '../../src/city/pond.js';
import { createComboMeter, formatMult } from '../../src/game/combometer.js';
import { createBoost, BOOST_DURATION } from '../../src/game/boost.js';
import { DRIFT_CHAIN } from '../../src/sim/traffic.js';
import { DT, buildWorld, writeScenario } from './common.mjs';

/** The browser's `setTimeout`, as Game/Timers.swift has it: due order, ties in the order set. */
class Timers {
  constructor() { this.now = 0; this.queue = []; }
  setTimeout(fn, ms = 0) { this.queue.push({ at: this.now + Math.max(0, ms), fn }); }
  advance(to) {
    for (;;) {
      let pick = -1;
      for (let k = 0; k < this.queue.length; k++) {
        if (this.queue[k].at <= to && (pick === -1 || this.queue[k].at < this.queue[pick].at)) pick = k;
      }
      if (pick === -1) break;
      const item = this.queue.splice(pick, 1)[0];
      this.now = Math.max(this.now, item.at);
      item.fn();
    }
    this.now = Math.max(this.now, to);
  }
}

export function run({ seed, run, seconds = 330, every = 6, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const net = cityNetwork();
  const steps = Math.round(seconds * 60);
  let step = 0;

  // --- What main.js builds (L3357, L2817, L1546, L4460) ---------------------------------------
  const camera = new THREE.OrthographicCamera(-40, 40, 20, -20, 0.1, 1000);
  camera.position.set(50, 65, 50);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  // The zone is placed where the camera sees it: one fixed camera, its matrix handed to the Swift side.
  const pv = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray();
  const scene = new THREE.Scene();
  const roadwork = createRoadwork(makeRng(run + 177), scene, camera, { keepClear: [] });
  const dust = { burst: (x, z, yaw, count = 26, power = 1) => trace.line(step, 'D', 'dust', x, z, yaw, count, power) };
  const baked = JSON.parse(readFileSync('native/RocketRides/Data/world.json', 'utf8'));
  // The ground a riverwalk prop or a park's bench stands on, as tools/worldtrace.mjs has it.
  const floorOf = ({ park: b, pond }) => (x, z) => {
    if (!b) { const y = bankFloor(x, z) ?? 0; return y < 0 ? y - 0.6 : y; }
    if (pond && pondDist({ shape: 'rink', ...pond }, x, z) < 0) return -0.6;
    return x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 ? 0.35 + 0.01 : 0;
  };
  const streetProps = createStreetProps(scene, [...baked.streetProps.plan.filter((p) => p.lane).map((p) => ({
    ...p, lane: net.lanes.find((l) => l.id === p.lane), block: { type: p.type, bounds: p.bounds },
  })), ...planSquareProps({ bends: cityBends() }), ...baked.streetProps.plan.filter((p) => p.floor).map((p) => ({ ...p, paved: true, floor: floorOf(p.floor) }))], { dust, rng: makeRng(run + 212) });
  const combo = createComboMeter({ scope: 'meter' });
  const boost = createBoost();
  const timers = new Timers();
  const controller = { kickShake: (amp) => trace.line(step, 'K', 'shake', amp) };
  // The board: only what the glue reads, and the drop-off's pay (game/fares.js L2614-2617).
  const fares = {
    state: { gameOver: false, money: 0, delivered: 0, elapsed: 0 },
    onJob: true,
    job() { return this.onJob ? {} : null; },
  };
  const dropOff = (price) => {
    const verdict = combo.judge();
    const value = Math.round(price * verdict.mult);
    fares.state.money += value;
    fares.state.delivered += 1;
    trace.line(step, '$', 'dropoff', price, verdict.mult, verdict.runs.length, value, fares.state.money);
  };
  const taxi = {
    x: 0, z: 0, yaw: 0, v: 0, s: 0, lane: null, crashed: false, hopFrom: null, jolt: 0, joltRoll: 0, joltPitch: 0,
    free: true, staged: false, passOffset: 0,
  };
  // game/energybits.js on its bottomless path: nothing drawn, `onArrive` once `delay` is out.
  const flyEnergyToBoost = ({ onArrive, delay = 1000 }) => timers.setTimeout(() => onArrive?.(), delay);

  // --- main.js's glue, copied --------------------------------------------------------------------
  // L5946
  function landCombo(key, tier) {
    if (!fares.job()) return;
    const landed = combo.land(key, tier);
    if (landed?.added > 0) trace.line(step, 'C', key, landed.label, landed.mult, landed.added, `${landed.label} ${formatMult(landed.mult)}`);
  }
  // L3369-3392
  const stuntman = true;
  const STUNTMAN_FUEL = DRIFT_CHAIN.fuel[0];
  roadwork.onSmash(({ x, z, exit }) => {
    if (stuntman && !exit && !fares.state.gameOver) {
      trace.line(step, 'F', 'stuntman', STUNTMAN_FUEL);
      flyEnergyToBoost({
        delay: 0,
        onArrive: () => { trace.line(step, 'A', 'stuntman', STUNTMAN_FUEL); boost.topUp(STUNTMAN_FUEL); },
      });
      landCombo('stuntman');
    }
    controller.kickShake(1.1);
    dust.burst(x, z, taxi.yaw, 34, 1.15);
  });
  // L3485-3497
  const SQUARE_COMBO_GAP = 4;
  let squareComboAt = -Infinity;
  streetProps.onSmash(({ kind }) => {
    const square = SQUARE_KINDS.includes(kind);
    const again = square && fares.state.elapsed - squareComboAt < SQUARE_COMBO_GAP;
    if (square && !again) squareComboAt = fares.state.elapsed;
    if (!fares.state.gameOver && !again && kind !== 'bench') landCombo(square ? 'square' : kind === 'cart' ? 'hotdog' : 'mailbox');
    controller.kickShake(1);
  });
  // L3521-3535, fired by the script below.
  const flatbedSmash = ({ x, z, yaw, byTaxi }) => {
    if (byTaxi) {
      controller.kickShake(0.45);
      dust.burst(x, z, yaw, 12, 0.6);
    } else {
      dust.burst(x, z, yaw, 6, 0.4);
    }
  };
  const flatbedLand = ({ x, z }) => { dust.burst(x, z, 0, 5, 0.3); };
  // L3537-3541
  const boxLand = ({ x, z, v }) => { if (v > 1.5) dust.burst(x, z, 0, 4, 0.3); };
  const boxPunt = ({ x, z, yaw, byTaxi }) => { dust.burst(x, z, yaw, byTaxi ? 6 : 3, 0.35); };

  const events = [];
  roadwork.onSmash((e) => events.push(['smash', e.x, e.z, e.v, e.exit]));
  roadwork.onPlaced((e) => events.push(['placed', e.edge.id]));
  streetProps.onSmash((e) => events.push(['prop', e.kind, e.x, e.z]));

  // --- The script ------------------------------------------------------------------------------
  const laneOf = (id) => net.lanes.find((l) => l.id === id);
  let park = null;
  let bestD = -1;
  for (const l of net.lanes) {
    if (l.degenerate) continue;
    const p = l.path.at(l.length / 2);
    const d = Math.hypot(p.x - 60, p.z - 60);
    if (d > bestD) { bestD = d; park = l; }
  }
  const sit = (lane, s, v = 0) => {
    const p = lane.path.at(s);
    const q = lane.path.at(Math.min(lane.length, s + 0.01));
    const r = lane.path.at(Math.max(0, s - 0.01));
    Object.assign(taxi, { x: p.x, z: p.z, s, v, lane, yaw: Math.atan2(-(q.z - r.z), q.x - r.x) });
  };
  sit(park, park.length / 2);
  const P = streetProps.props;
  // Through prop `p`, heading `yaw` at `v`, `dx` off its line, for `n` steps, arriving at step n/3.
  const pass = function* (p, v, yaw, dx, n = 360) {
    for (let k = 0; k < n; k++) {
      const t = (k - n / 3) * DT;
      Object.assign(taxi, { x: p.x + dx + Math.cos(yaw) * v * t, z: p.z - Math.sin(yaw) * v * t, yaw, v, lane: park, s: park.length / 2 });
      yield;
    }
    sit(park, park.length / 2);
  };
  const wait = function* (n) { for (let k = 0; k < n; k++) yield; };
  // The flatbed's and the box spill's events this step.
  let fired = [];
  function* script() {
    yield* wait(30);
    yield* pass(P[0], 12, -Math.PI / 2, 0.4);
    yield* pass(P[1], 12, -Math.PI / 2 + 0.2, 0.3);
    yield* wait(20);
    dropOff(18);
    yield;
    fares.onJob = false;
    yield* pass(P[2], 12, -Math.PI / 2, 0.2);
    fares.onJob = true;
    // Across the square by the V: whatever goes in one line is one combo, and the board after it another.
    const on = (kind) => P.find((p) => p.kind === kind);
    yield* pass(on('cafe'), 11, 0.6, 0.2);
    yield* pass(on('newsbox'), 14, -2.2, 0.1);
    // The flatbed's crates and the box spill's load (their modules' events, scripted).
    fired = [['flatbedSmash', { x: 3.5, z: -12.25, yaw: 0.7, byTaxi: true }]];
    yield;
    fired = [['flatbedSmash', { x: -20.5, z: 8, yaw: 2.1, byTaxi: false }], ['flatbedLand', { x: -20, z: 8.5, v: 3 }]];
    yield;
    fired = [['boxLand', { x: 11, z: 30, v: 1.2 }], ['boxLand', { x: 11.5, z: 30.5, v: 2.4 }]];
    yield;
    fired = [['boxPunt', { x: 12, z: 31, yaw: -1.3, byTaxi: true }], ['boxPunt', { x: 12.5, z: 31.5, yaw: 0.4, byTaxi: false }]];
    yield;
    fired = [];
    for (const kind of ['job', 'idle', 'over']) {
      fares.onJob = kind !== 'idle';
      while (roadwork.state.phase === 'waiting') yield;
      yield* wait(90);
      const lanes = roadwork.state.closedLaneIds.map(laneOf);
      const lane = lanes[0];
      if (kind === 'over') {
        fares.state.gameOver = true;
        // A prop knocked over after the run is over: no step on the meter.
        yield* pass(P[0], 12, -Math.PI / 2, -0.3);
        yield* wait(600);
      }
      // Started a little way in, so no frame lands exactly on a trestle's arc length: a tie there
      // is decided by the last bit of a parsed double, which is the JSON reader's and not the game's.
      for (let s = 0.05; s < lane.length; s += 14 * DT) {
        sit(lane, Math.min(s, lane.length), 14);
        yield;
      }
      sit(park, park.length / 2);
      if (kind === 'job') { yield* wait(30); dropOff(24); }
      let guard = 0;
      while (roadwork.state.phase !== 'gone' && guard++ < 1500) yield;
      yield* wait(60);
      roadwork.reset();
      events.push(['reset']);
      yield;
    }
    for (;;) yield;
  }

  // --- Run it, in main.js's order (timers between frames; props L9515; the pedals L9318; the
  // roadworks after traffic L9699) ----------------------------------------------------------------
  const path = [];
  const play = script();
  for (step = 0; step < steps; step++) {
    timers.advance((step + 1) * DT * 1000);
    fares.state.elapsed = step * DT;
    play.next();
    path.push({
      t: [taxi.x, taxi.z, taxi.yaw, taxi.v, taxi.s, taxi.lane?.id ?? null],
      job: fares.onJob,
      over: fares.state.gameOver,
      fired,
      reset: events.some((e) => e[0] === 'reset'),
    });
    streetProps.update(DT, taxi);
    boost.update(DT);
    boost.state.fuel = BOOST_DURATION;
    roadwork.update(DT, taxi, [], []);
    for (const [kind, e] of fired) {
      trace.line(step, 'E', kind, e.x, e.z, e.yaw ?? null, e.v ?? null, e.byTaxi ?? null);
      ({ flatbedSmash, flatbedLand, boxLand, boxPunt })[kind](e);
    }
    for (const e of events) trace.line(step, 'E', ...e);
    events.length = 0;
    if (step % every) continue;
    const s = roadwork.state;
    trace.line(step, 'S', 'state', combo.state.mult, combo.state.landed, combo.state.best, boost.state.fuel, boost.state.pending,
      boost.state.mode, fares.state.money, fares.state.delivered, fares.onJob, fares.state.gameOver, s.phase, s.smashed,
      P.map((p) => p.state));
  }
  // The dropoffs and the board's flags ride the path; the script's own `dropOff` calls are replayed
  // from the `$` steps.
  const drops = trace.lines.filter((l) => l.split(' ')[1] === '$').map((l) => [Number(l.split(' ')[0]), Number(l.split(' ')[3])]);
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, path, drops, pv });
  const count = (tag) => trace.lines.filter((l) => l.split(' ')[1] === tag).length;
  return `${count('C')} combos, ${count('F')} fuel flights, ${count('A')} arrivals, ${count('$')} drop-offs, ${count('K')} shakes, ${count('D')} dust bursts`;
}
