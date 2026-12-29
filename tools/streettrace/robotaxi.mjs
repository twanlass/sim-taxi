/**
 * game/robotaxi.js traced (tools/streettrace.mjs): the robo-taxis in the real traffic (24 vehicles)
 * against the real fare board, as Arcade's shifts bring them (game/robotaxi.js `shiftRobos`). The
 * shift goes up as the run does, from 3 (none out) to 8 (four, at their quickest), then back to 5,
 * so the surplus fades out and leaves; some stretches are off duty, when nobody is theirs to take.
 * Every so often one is rammed (`disable`), picked as it is riding, boarding, hunting or already
 * down, so riders pop out onto the kerb (`robotSpill`); three times one is written off, twice with
 * a rider aboard. Decided here as the run goes and written into the scenario.
 *
 * Lines: `R k` one robo-taxi, `T k` its car, `S` the counts, `F n` a fare on the board, `E` the
 * events (sparks, the board's own, rams and wrecks), `C` a checksum of the traffic, then the nodes.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../../src/sim/traffic.js';
import { createFareSystem, setTapSites } from '../../src/game/fares.js';
import { createRoboTaxis, shiftRobos } from '../../src/game/robotaxi.js';
import { DT, buildWorld, kitTree, writeScenario } from './common.mjs';

const SHIFT_SECONDS = 55;
const SHIFTS = [3, 4, 5, 6, 7, 8, 5];
/** Off duty for the last ten seconds of every shift. */
const OFF_FROM = 45;

export function run({ seed, run, seconds = SHIFT_SECONDS * SHIFTS.length, every = 4, street, trace, scenarioPath }) {
  buildWorld(seed, street);
  const baked = JSON.parse(readFileSync('native/RocketRides/Data/fares.json', 'utf8'));
  setTapSites(...baked.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
  const steps = Math.round(seconds * 60);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  let step = 0;
  const at = () => step / 60;
  const shift = () => SHIFTS[Math.min(SHIFTS.length - 1, Math.floor(at() / SHIFT_SECONDS))];
  const offDuty = () => at() % SHIFT_SECONDS >= OFF_FROM;
  const events = [];
  let robotaxis = null;
  const fares = createFareSystem(makeRng(run + 55), scene, {
    rating: true, race: () => true, quest: () => true, bankOpen: () => false,
    clockHeld: (fare) => Boolean(robotaxis?.claimOf(fare)),
    beatRng: makeRng(run + 57), luggageRng: makeRng(run + 58),
  });
  fares.setSteered(true);
  robotaxis = createRoboTaxis({
    rng: makeRng(run + 761), scene, traffic, fares, race: () => true,
    // The native app still drives the silver pod, a car's length: `?robolook=classic` until it is ported.
    looks: null,
    fleetSize: () => 2, spawnGap: () => 6, shiftFleet: () => shiftRobos(shift()), spill: true, offDuty,
    onDelivered: (robo) => events.push(['delivered', robo.k]),
    onSpark: (car, robo, big) => events.push(['spark', robo.k, big]),
  });
  const { robos } = robotaxis.state;
  const roots = robos.flatMap((r) => [r.rig.group, r.ring, r.pie.mesh]);
  const nodes = kitTree(roots);
  fares.state.delivered = 1;   // they hold off until the first drop-off

  // [step, k, 'ram' | 'wreck']. A ram every nine seconds, wanting each phase in turn; a wreck three times.
  const hits = [];
  const RAM_WANTS = ['ride', 'board', 'hunt', 'ride', 'down', 'drop'];
  const WRECKS = [{ from: 0.4, want: 'ride' }, { from: 0.6, want: 'hunt' }, { from: 0.75, want: 'board' }];
  let rams = 0;
  let nextRam = 70 * 60;
  let wrecks = 0;
  let retire = null;
  const phases = {};
  for (step = 0; step < steps; step++) {
    if (retire) { traffic.retireGuest(retire); retire = null; }
    traffic.update(DT);
    const is = (phase) => robos.find((r) => r.phase === phase && r.car);
    const wreck = WRECKS[wrecks];
    const doomed = wreck && step >= wreck.from * steps ? is(wreck.want) : null;
    const rammed = step >= nextRam ? is(RAM_WANTS[rams % RAM_WANTS.length]) : null;
    if (doomed) {
      hits.push([step, doomed.k, 'wreck']);
      wrecks += 1;
      doomed.car.crashed = true;
      retire = doomed.car;
      const shell = doomed.car.guestWreck();
      events.push(['wreck', doomed.k, shell.position.toArray(), shell.quaternion.toArray(), doomed.rig.shell.visible]);
    } else if (rammed) {
      hits.push([step, rammed.k, 'ram']);
      events.push(['ram', rammed.k, rammed.phase, robotaxis.disable(rammed.car)]);
      rams += 1;
      nextRam = step + (RAM_WANTS[rams % RAM_WANTS.length] === 'down' ? 120 : 540);
    }
    robotaxis.update(DT);
    for (const e of fares.update(DT, traffic.taxi)) events.push([`fare-${e.type}`, e.fare?.slot.index]);
    for (const r of robos) phases[r.phase] = (phases[r.phase] ?? 0) + 1;
    for (const e of events) trace.line(step, 'E', ...e);
    events.length = 0;
    if (step % every) continue;
    const s = robotaxis.state;
    trace.line(step, 'S', shift(), s.stolen, s.delivered, s.spilled, s.clock, fares.state.fares.length, fares.state.strikes, fares.state.gameOver);
    for (const r of robos) {
      trace.line(step, 'R', r.k, r.phase, r.t, r.wait, r.fade, r.down ?? 0, r.lurch, r.target ? r.target.slot.index : null, Boolean(r.ride),
        r.rig.shell.visible, r.pie.mesh.visible, r.rig.glow.material.color.toArray(), r.rig.band.material.color.toArray(), r.rig.faders[0].opacity);
      const c = r.car;
      if (c) trace.line(step, 'T', r.k, c.state === 'turn' ? c.turn.id : c.lane.id, c.s, c.v, c.x, c.z, c.yaw, c.roadblock, c.roboPace, c.roboDwell, c.route.length, c.route);
    }
    fares.state.fares.forEach((f, n) => trace.line(step, 'F', n, f.slot.index, f.stage, f.pickup.i, f.pickup.j, f.dropoff.i, f.dropoff.j,
      f.timeLeft, f.limit, Boolean(f.spilled), f.slot.passenger.standing.group.position.toArray()));
    let sx = 0;
    let sz = 0;
    for (const c of traffic.cars) { sx += c.x; sz += c.z; }
    trace.line(step, 'C', 'traffic', traffic.cars.length, sx, sz);
    trace.nodes(step, roots);
  }
  writeScenario(scenarioPath, { seed, run, steps, every, dt: DT, shifts: SHIFTS, shiftSeconds: SHIFT_SECONDS, offFrom: OFF_FROM, hits, nodes });
  const s = robotaxis.state;
  return `${s.stolen} stolen, ${s.delivered} delivered, ${s.spilled} spilled, ${rams} rams, ${wrecks} wrecks; robo-seconds by phase ${JSON.stringify(Object.fromEntries(Object.entries(phases).map(([k, v]) => [k, Math.round(v / 60)])))}`;
}
