/**
 * The core set of tools/storytrace.mjs: the patrol cruiser's life and the capture pin
 * (game/patrol.js), and the bank robbery (game/robbery.js). The Swift twin is
 * native/RocketRides/tools/storytrace/CoreTrace.swift; every script below is written there again
 * line for line.
 *
 * The world is the traffic trace's (tools/tracescenario.mjs): the seeded layout, 24 cars on the run
 * seed, the taxi on rails under the traffic model, driven by the harness (`routeTo`, as
 * tools/storytrace/race.mjs does). The sightline field and the tap sites are the live game's, from
 * Data/fares.json, as tools/faretrace.mjs installs them. The fare loop (robbery scenarios only) is
 * main.js's construction with the bank stop it sets (bank junction, `bankJob.home`, the frontage's
 * `along`), read from Data/story.json. Everything the harness itself decides draws from
 * `makeRng(run + 1000)`.
 *
 * game/arrest.js is swapped for `_arreststub.mjs` (a node resolve hook, asserted), whose Swift twin
 * is `StubArrest`: see that file for exactly what it does.
 *
 * `inShot` is the harness's, not the camera's: within 30 units of the taxi in x and 18 in z.
 *
 * Frame order, as main.js's loop: the harness's inputs → `traffic.update` (L9533) →
 * `patrol.update(dt, { boosting })` (L9654) → the getaway pin (L9658-9668) → `police.update`
 * (L9671) → `robbery.update` (L9889) → `fares.update` and its events (L9941-).
 */
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { stubDom, num, THREE } from './_common.mjs';

const STUB = new URL('./_arreststub.mjs', import.meta.url).href;
let hooked = 0;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './arrest.js' && /\/src\/game\/robbery\.js$/.test(context.parentURL ?? '')) {
      hooked += 1;
      return { url: STUB, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const DT = 1 / 60;
const SHOT_X = 30;
const SHOT_Z = 18;

async function world(seed, run, { robbery: withRobbery = false } = {}) {
  stubDom();
  const { makeRng } = await import('../../src/util/rng.js');
  const { createLayout } = await import('../../src/city/layout.js');
  const G = await import('../../src/city/grid.js');
  const T = await import('../../src/sim/traffic.js');
  const Rt = await import('../../src/game/route.js');
  const { setHeightField } = await import('../../src/game/sightline.js');
  const F = await import('../../src/game/fares.js');
  const P = await import('../../src/game/patrol.js');
  const { createPolice } = await import('../../src/sim/police.js');
  const { touching } = await import('../../src/sim/collisions.js');
  const R = await import('../../src/game/robbery.js');
  const { arrestLog } = await import('./_arreststub.mjs');
  if (hooked !== 1) throw new Error(`core trace: the arrest stub was hooked ${hooked} times, not once`);
  arrestLog.length = 0;
  createLayout(makeRng(seed));
  const baked = JSON.parse(readFileSync(new URL('../../native/RocketRides/Data/fares.json', import.meta.url), 'utf8'));
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  F.setTapSites(...baked.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
  F.setFareSeconds(null);
  T.setClosedLanes([], 'roadwork');
  const story = JSON.parse(readFileSync(new URL('../../native/RocketRides/Data/story.json', import.meta.url), 'utf8'));
  const scene = new THREE.Scene();
  const traffic = T.createTraffic(makeRng(run + 44), scene, 24, 24, T.TRUCK_CHANCE, 1, T.CLASSIC_CHANCE);
  const police = createPolice(scene, { patrolLights: false });
  return { makeRng, G, T, Rt, F, P, R, touching, arrestLog, story, scene, traffic, police, taxi: traffic.taxi, withRobbery };
}

/**
 * One scripted run. `script` is what differs between scenarios:
 *   robbery               build the fare loop and the robbery too
 *   heat                  the getaway is the heat chase; without it, the four checkpoints
 *   spook                 the getaway's pill as well (game/spook.js): its pools, what it throws, the taxi's nose
 *   slip                  how fast the heat falls out of sight (the chameleon paint's 2)
 *   frames                how many frames at most
 *   setup(W, ctl)         once, before the first frame
 *   input(W, ctl)         each frame, before the traffic update: the pedals, Loco, a tap
 *   after(W, ctl)         each frame, after the updates
 *   done(W, ctl)          is the scenario over?
 */
export async function play({ seed, run, every, emit }, script) {
  run += script.runOffset ?? 0;
  const W = await world(seed, run, { robbery: Boolean(script.robbery) });
  const { G, T, Rt, F, P, R, traffic, police, taxi, makeRng } = W;
  F.setGetawayMode(script.heat ? 'heat' : 'classic');
  const arng = makeRng(run + 1000);
  let frame = 0;
  let events = [];
  const ev = (type, detail = {}) => events.push({ type, ...detail });
  const actions = [];
  const ctl = {
    frame: () => frame, arng, ev, loco: false, brake: false, wander: true, target: null, routed: null, gameOver: false, block: false, locoUntil: null,
    at: (after, name, fn) => actions.push({ at: frame + after, name, fn }), did: [],
  };
  W.ctl = ctl;
  const carIndex = (car) => (car ? traffic.cars.indexOf(car) : null);
  W.carIndex = carIndex;

  // The harness's player: a route to a junction (or onto a lane), the way race.mjs drives. What it
  // last routed at is `ctl.routed`, compared by value (the traffic model never reads `pendingTarget`).
  const routeTo = (target) => {
    const from = Rt.planOrigin(taxi);
    const route = target.onto != null ? Rt.findRouteOnto(from, target, target.onto) : Rt.findRoute(from, target);
    if (!route) return false;
    taxi.route = route;
    taxi.routeConsumed = false;
    ctl.routed = { i: target.i, j: target.j, onto: target.onto ?? null };
    taxi.parked = false;
    return true;
  };
  const sameGoal = (a, b) => Boolean(a && b) && a.i === b.i && a.j === b.j && a.onto === (b.onto ?? null);
  W.routeTo = routeTo;
  const inShot = (x, z) => Math.abs(x - taxi.x) < SHOT_X && Math.abs(z - taxi.z) < SHOT_Z;

  // --- the patrol (main.js L2125-2158), one cruiser ---------------------------------------------
  let robbery = null;
  const patrol = P.createPatrol({
    rng: makeRng(run + 66),
    police,
    traffic,
    taxi,
    blocked: () => Boolean(robbery?.state.active) || traffic.policeCars.some((cop) => !cop.patrol) || Boolean(ctl.block),
    onSpotted: (cop) => ev('spotted', { cop: carIndex(cop) }),
    onCaught: (cop, ram) => {
      ev('caught', { cop: carIndex(cop), ram: [num(ram.x), num(ram.z), num(ram.nx), num(ram.nz), num(ram.closing)] });
      bust();
    },
    capture: true,
    resume: true,
    onRammed: (cop) => ev('rammed', { cop: carIndex(cop) }),
    onLost: (cop) => ev('lost', { cop: carIndex(cop) }),
    onHid: (cop) => ev('hid', { cop: carIndex(cop) }),
  });
  W.patrol = patrol;
  const getawayPin = P.createPin(taxi);
  W.getawayPin = getawayPin;
  // `copRubber` (main.js L8324), late in the frame: a sliding police car's pair of marks every 0.42
  // units, off its back wheels (`COP_REAR`). The marks are recorded, not drawn.
  const COP_REAR = { x: -W.T.CAR_LEN * 0.3, z: W.T.CAR_W / 2 + 0.11 - 0.52 / 2 };
  const copSkidAt = new WeakMap();
  const copLaid = [];
  function copRubber() {
    for (const car of traffic.policeCars) {
      const sliding = W.T.copLaysRubber(car);
      if (!sliding) { copSkidAt.set(car, car.travelled); continue; }
      if (car.travelled - (copSkidAt.get(car) ?? -Infinity) < 0.42) continue;
      copSkidAt.set(car, car.travelled);
      const fx = Math.cos(car.yaw); const fz = -Math.sin(car.yaw); const rx = Math.sin(car.yaw); const rz = Math.cos(car.yaw);
      for (const side of [-1, 1]) {
        copLaid.push([carIndex(car), car.x + fx * COP_REAR.x + rx * side * COP_REAR.z, car.z + fz * COP_REAR.x + rz * side * COP_REAR.z, car.yaw].map(num));
      }
    }
  }
  // `bustByPolice` (main.js L4416), the parts the logic reads: the taxi is out and the run is over.
  function bust() {
    if (ctl.gameOver || taxi.crashed) return;
    taxi.crashed = true;
    taxi.v = 0;
    ctl.loco = false;
    ctl.gameOver = true;
    fares?.crash("The fuzz caught you slippin'.", 'Busted!');
    ev('busted');
  }

  // --- the fare loop and the robbery (main.js L1625, L1946, L2999) ------------------------------
  let fares = null;
  if (W.withRobbery) {
    const site = { door: W.story.bank.door };
    fares = F.createFareSystem(makeRng(run + 55), new THREE.Scene(), {
      rating: true,
      beatRng: makeRng(run + 57),
      luggageRng: makeRng(run + 58),
      bankOpen: () => true,
      forceRob: () => true,
      forceBank: () => true,
      quest: () => script.quest ?? true,
    });
    robbery = R.createRobbery({
      site,
      taxi,
      fares,
      traffic,
      scripted: true,
      trigger: 'fare',
      holdAlarm: true,
      busy: () => patrol.busy() || Boolean(ctl.busy),
      forced: () => false,
      slip: () => script.slip ?? 1,
      onCooled: (fare) => { ev('cooled', { at: [fare.target.i, fare.target.j] }); taxi.route = []; ctl.routed = null; fares.markDirected(fare); },
      onRespotted: () => { ev('respotted'); taxi.route = []; ctl.routed = null; },
      inShot,
      handOff: (cops) => {
        const cop = patrol.pursueNearest(cops);
        ev('handOff', { cops: cops.map(carIndex), cop: carIndex(cop) });
        return cop;
      },
      // `onBoard` (main.js L1971): the seat is full, the getaway dispatches itself, and the bank
      // job's cut runs (BOARD_AFTER), the robber's line after it (LINE_AFTER) raises the alarm.
      onBoard: (fare) => {
        ev('board', { slot: fare.slot.index });
        taxi.route = [];
        ctl.routed = null;
        traffic.setTaxiOccupied(true);
        if (fare.hot || routeTo(fare.target)) fares.markDirected(fare);
        else taxi.parked = true;
        ctl.at(BOARD_AFTER, 'boardScripted', () => {
          fares.boardScripted(fare, taxi.x, taxi.z);
          ctl.at(LINE_AFTER, 'raiseAlarm', () => robbery.raiseAlarm());
        });
      },
    });
    const home = W.story.bankjob.home;
    fares.setBankStop({
      junction: robbery.junction,
      x: home.x,
      z: home.z,
      away: W.story.bankFrontage.along,
      swapReady: (fare) => robbery.swapReady({ promised: Boolean(fare?.quest) }),
      canOffer: () => robbery.canOffer(),
      tight: true,
    });
  }
  W.robbery = robbery;
  W.fares = fares;
  let spook = null;
  if (script.spook) {
    const { createSpook } = await import('../../src/game/spook.js');
    spook = createSpook({ scene: W.scene, taxi, traffic, robbery, rng: makeRng(run + 947), fxRng: makeRng(run + 948), inShot });
    spook.listen('take', ({ x, z }) => ev('take', { at: [num(x), num(z)] }));
    spook.listen('catch', ({ pay }) => { ev('catch', { pay }); fares.credit(pay); });
    spook.listen('shut', ({ x, z }) => ev('shut', { at: [num(x), num(z)] }));
    spook.listen('pop', ({ x, z }) => ev('pop', { at: [num(x), num(z)] }));
  }
  W.spook = spook;

  const sumCars = () => num(traffic.cars.reduce((s, c) => s + c.x + c.z + c.v, 0));
  const carOf = (c) => ({
    idx: carIndex(c), at: c.state === 'turn' ? c.turn.id : c.lane.id, state: c.state,
    x: num(c.x), z: num(c.z), yaw: num(c.yaw), v: num(c.v), d: c.d, i: c.i, j: c.j, dOut: c.dOut,
    route: [...(c.route ?? [])], crashed: Boolean(c.crashed), staged: Boolean(c.staged),
  });
  const copOf = (c) => ({
    ...carOf(c), patrol: Boolean(c.patrol), siren: Boolean(c.siren), chase: num(c.chase ?? 0), pursuit: num(c.pursuit ?? 0),
    ram: Boolean(c.ram), roadblock: num(c.roadblock ?? 0), blockAxis: c.blockAxis ?? null, uturnWanted: Boolean(c.uturnWanted),
    uturn: Boolean(c.uturn), pass: num(c.pass), slewTarget: num(c.slewTarget ?? null), joinBlock: c.joinBlock ?? null,
    holdAt: c.holdAt ?? null, summoned: c.summoned ?? null, blocking: c.blocking ?? null, blockSpent: c.blockSpent ?? null,
    partnerOf: c.partnerOf ? carIndex(c.partnerOf) : null, partnerStop: num(c.partnerStop ?? null), partnerYaw: num(c.partnerYaw ?? null),
    arrest: Boolean(c.arrest),
  });
  const spotOf = (s) => (s ? [s.i, s.j] : null);
  const snapshot = () => {
    const s = patrol.state;
    const ps = police.state;
    const out = {
      frame, events, did: ctl.did, arrest: W.arrestLog.splice(0), copLaid: copLaid.splice(0),
      patrol: {
        phase: s.phase, cooldown: num(s.cooldown), range: s.cooldownRange, legTime: num(s.legTime), leg: s.leg,
        entry: spotOf(s.entry), exit: spotOf(s.exit), exitD: s.exitD, cop: carIndex(s.cop), elapsed: num(s.elapsed),
        grace: num(s.grace), rammedGrace: num(s.rammedGrace), clear: num(s.clear), unseen: num(s.unseen),
        searchAt: spotOf(s.searchAt), standingDown: num(s.standingDown),
        tally: [s.patrols, s.spotted, s.caught, s.lost, s.hid, s.rams], busy: patrol.busy(),
      },
      pin: num(getawayPin.held),
      police: {
        active: ps.active, cop: carIndex(ps.cop), lit: ps.lit, chasing: ps.chasing, bar: ps.bar, fade: num(ps.fade), fading: ps.fading,
        loose: ps.loose ? [num(ps.loose.v), ps.loose.done] : null, p: police.group.position.toArray().map(num),
      },
      taxi: { ...carOf(taxi), boost: Boolean(taxi.boost), braking: Boolean(taxi.braking) },
      cops: traffic.policeCars.map(copOf),
      cars: traffic.cars.length, carsSum: sumCars(),
    };
    if (spook) {
      const s = spook.state;
      const { group } = spook;
      // An empty pool on the web is one instance of no size (`skipWhenEmpty`).
      const poolOf = (name) => {
        const mesh = W.scene.getObjectByName(name);
        const n = mesh.count === 1 && mesh.instanceMatrix.array[0] === 0 && mesh.instanceMatrix.array[5] === 0 ? 0 : mesh.count;
        return [n, { f32: [...mesh.instanceMatrix.array.slice(0, n * 16), ...(mesh.instanceColor && name !== 'spook-gulp' ? mesh.instanceColor.array.slice(0, n * 3) : [])] }];
      };
      out.spook = {
        orb: s.orb ? [num(s.orb.x), num(s.orb.z)] : null, taken: s.taken, caught: s.caught,
        grown: s.orb ? num(group.scale.x) : null, y: s.orb ? num(group.children[0].position.y) : null,
        chomp: num(taxi.chompT ?? null), pitch: num(taxi.shownPitch ?? 0),
        cops: traffic.policeCars.map((c) => [Boolean(c.spooked), Boolean(c.scared), Boolean(c.beaten), num(c.instanceIndex)]),
        on: robbery.state.spook, cleared: robbery.state.cleared,
        pools: ['spook-shells', 'spook-faces', 'spook-gulp', 'spook-waves', 'spook-motes', 'spook-souls'].map(poolOf),
      };
    }
    if (robbery) {
      const r = robbery.state;
      out.robbery = {
        active: r.active, alarmed: r.alarmed, since: num(r.since), sinceEntry: num(r.sinceEntry), standingDown: num(r.standingDown),
        count: r.count, roadblocks: r.roadblocks, sinceBlock: num(r.sinceBlock), pairs: r.pairs, range: num(robbery.range()),
        canOffer: robbery.canOffer(), arrest: robbery.arrest.active(),
        heat: [r.heatChase, num(r.heat), r.seen, r.spotted, num(r.sinceAlarm), r.lost, r.respotted], lastSeen: spotOf(r.lastSeen),
      };
      const fs = fares.state;
      out.fares = {
        delivered: fs.delivered, gameOver: fs.gameOver, money: num(fs.money), robbing: fares.robbing(),
        list: fs.fares.map((f) => ({
          slot: f.slot.index, stage: f.stage, robber: Boolean(f.robber), bank: Boolean(f.bank), target: spotOf(f.target),
          checkpoints: f.checkpoints ? f.checkpoints.map(spotOf) : null, directed: Boolean(f.directed),
          scripted: Boolean(f.scripted), boarding: num(f.boarding ?? null), hot: Boolean(f.hot), heat: num(f.heat ?? 0),
          ring: f.slot.destination.group.visible, blocks: f.blocks,
        })),
      };
    }
    return out;
  };

  script.setup?.(W, ctl);
  const MAX = script.frames ?? 60 * 120;
  let stopAt = null;
  for (; frame < MAX; frame++) {
    events = [];
    ctl.did = [];
    for (let k = 0; k < actions.length;) {
      if (actions[k].at <= frame) { const a = actions.splice(k, 1)[0]; ctl.did.push(a.name); a.fn(); } else k++;
    }
    script.input?.(W, ctl);
    // The player: on a job, at its target; otherwise wherever the script points, or a wander.
    if (!taxi.crashed && !ctl.gameOver) {
      const job = fares ? fares.carrying() ?? fares.directed() : null;
      if (fares && !job && !robbery.state.active) {
        const next = fares.waitingAll()[0];
        if (next) { fares.markDirected(next); routeTo(next.target); }
      }
      // A robber still hot has nowhere to go: the harness wanders.
      const goal = job && !job.hot ? job.target : ctl.target;
      if (goal && (!taxi.route.length || !sameGoal(ctl.routed, goal))) routeTo(goal);
      else if (!goal && ctl.wander && !taxi.route.length) routeTo({ i: arng.int(1, G.GRID_I - 1), j: arng.int(1, G.GRID_J - 1) });
    }
    taxi.boost = ctl.loco && !taxi.staged && !taxi.crashed;
    taxi.braking = ctl.brake;
    traffic.update(DT);
    spook?.update(DT);
    patrol.update(DT, { boosting: ctl.loco && !ctl.gameOver });
    if (robbery && robbery.state.active && robbery.state.alarmed && !ctl.gameOver) {
      const cop = getawayPin.update(DT, traffic.policeCars.filter((c) => !c.patrol && !c.arrest && !c.staged && !c.spooked && !c.beaten && !c.spunOut));
      if (cop) {
        const ram = P.ramOf(cop, taxi);
        P.holdArrest(cop);
        getawayPin.reset();
        ev('pinned', { cop: carIndex(cop), ram: [num(ram.x), num(ram.z), num(ram.nx), num(ram.nz), num(ram.closing)] });
        bust();
      }
    } else {
      getawayPin.reset();
    }
    police.update(DT);
    if (robbery) {
      robbery.update(DT);
      for (const { type, fare } of fares.update(DT, taxi)) {
        ev(type, { slot: fare?.slot?.index ?? null, figure: fare?.figure ? [num(fare.figure.x), num(fare.figure.z)] : null });
        if (type === 'swapped') robbery.swap();
        else if (type === 'pickup') {
          taxi.route = [];
          ctl.routed = null;
          traffic.setTaxiOccupied(true);
          if (routeTo(fare.target)) fares.markDirected(fare);
        } else if (type === 'delivered') {
          taxi.route = [];
          ctl.routed = null;
          traffic.setTaxiOccupied(false);
        }
      }
    }
    copRubber();
    script.after?.(W, ctl);
    if (stopAt == null && script.done(W, ctl)) stopAt = frame + (script.tail ?? 120);
    if (frame % every === 0 || events.length || ctl.did.length) emit(snapshot());
    if (stopAt != null && frame >= stopAt) break;
  }
  emit({ end: frame, patrol: patrol.state.phase, robbery: robbery ? robbery.state.count : null });
}

/** A run whose getaway loses a drop-off (`robbery-heat-respot`). */
const HEAT_RESPOT_RUN = 10;
const BOARD_AFTER = 60;   // the bank job's cut: the robber's run to the cab
const LINE_AFTER = 90;    // the robber's line, then the alarm (`robberIn`, main.js L2019)

const gap = (W) => (W.patrol.state.cop ? Math.hypot(W.patrol.state.cop.x - W.taxi.x, W.patrol.state.cop.z - W.taxi.z) : Infinity);
/** Loco Mode, pressed the frame the cruiser is within `reach` and held for `hold` frames. */
function locoNear(W, ctl, reach = 18, hold = 30) {
  if (W.patrol.state.phase === 'patrol' && gap(W) < reach && ctl.locoUntil == null) ctl.locoUntil = ctl.frame() + hold;
  ctl.loco = ctl.locoUntil != null && ctl.frame() < ctl.locoUntil;
}

/**
 * The pin on its own (`createPin`): no traffic update, the cars posed by hand each frame. The taxi
 * stopped with a cop's nose on its tail (held to PIN_HOLD, then caught every frame after); moving
 * at PIN_SPEED (it bleeds away); a crashed cop ignored and a second one on its flank caught; the cop
 * backed off; the taxi staged; `reset`; the taxi crashed.
 */
async function pinAlone({ seed, run, every, emit }) {
  const W = await world(seed, run);
  const { traffic, taxi, P } = W;
  const pin = P.createPin(taxi);
  const a = traffic.cars[1];
  const b = traffic.cars[2];
  const carIndex = (c) => (c ? traffic.cars.indexOf(c) : null);
  for (let frame = 0; frame < 270; frame++) {
    taxi.x = 0; taxi.z = 0; taxi.yaw = 0;
    taxi.v = frame >= 60 && frame < 90 ? 4 : frame >= 240 ? 1 : 0;
    taxi.staged = frame >= 180 && frame < 210;
    taxi.crashed = frame >= 240;
    a.x = -3.6; a.z = 0; a.yaw = 0; a.crashed = frame >= 90;
    b.x = frame >= 120 && frame < 150 ? 8 : 0.4; b.z = 2.3; b.yaw = Math.PI / 2; b.crashed = false;
    if (frame === 210) pin.reset();
    const on = pin.update(DT, frame < 90 ? [a] : [a, b]);
    if (frame % every === 0 || on || frame % 30 === 0) emit({ frame, held: num(pin.held), on: carIndex(on), touchA: W.touching(taxi, a, P.TOUCH_SLACK), touchB: W.touching(taxi, b, P.TOUCH_SLACK) });
  }
}

/**
 * The traffic count ramp (main.js `applyWorldPressure`, L6413; native Game/WorldPressure.swift): a
 * run of the fare loop under real traffic built the way main.js builds it — `carCount(0)` cars in
 * pools sized for `carCount(Infinity)` (L1507-1523), the day's floor set only after (L1586) — with
 * the ramp applied every frame before `traffic.update` (L9461): `traffic.setCarCount(carCount(
 * delivered))` and the patrol's cooldown range. The harness's player takes the oldest rider, as
 * `play` does, so the deliveries are the fare loop's own. One patrol (no capture) keeps the police
 * block at the tail of `ambient` occupied for part of the run, so the growth's rotation of it is
 * exercised. `rerunAt`: Play again at that frame, in main.js's `rerun` order (L8797-8835: patrols
 * reset, `clearPolice`, `fares.reset`, `trimToStart`), and the ramp grows the fleet back.
 *
 * A line every `every` frames, and on every frame the fleet's size changes or a fare event fires:
 * the curve's numbers, the pools, every car (cars order), and the car and truck meshes as drawn.
 */
async function ramp({ seed, run, every, emit }, { floor = 0, mode = 'easy', seconds = 300, rerunAt = null }) {
  stubDom();
  const { makeRng } = await import('../../src/util/rng.js');
  const { createLayout } = await import('../../src/city/layout.js');
  const G = await import('../../src/city/grid.js');
  const T = await import('../../src/sim/traffic.js');
  const Rt = await import('../../src/game/route.js');
  const { setHeightField } = await import('../../src/game/sightline.js');
  const F = await import('../../src/game/fares.js');
  const P = await import('../../src/game/patrol.js');
  const D = await import('../../src/game/difficulty.js');
  const { createPolice } = await import('../../src/sim/police.js');
  const { instances } = await import('./_common.mjs');
  createLayout(makeRng(seed));
  const baked = JSON.parse(readFileSync(new URL('../../native/RocketRides/Data/fares.json', import.meta.url), 'utf8'));
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  F.setTapSites(...baked.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
  F.setFareSeconds(null);
  T.setClosedLanes([], 'roadwork');
  D.setMode(mode);
  D.pinDifficulty(null);
  D.setFloor(0);
  const scene = new THREE.Scene();
  const traffic = T.createTraffic(makeRng(run + 44), scene, D.carCount(0), D.carCount(Infinity), T.TRUCK_CHANCE, 1, T.CLASSIC_CHANCE);
  D.setFloor(floor);
  const taxi = traffic.taxi;
  const police = createPolice(scene, { patrolLights: false });
  const patrol = P.createPatrol({ rng: makeRng(run + 66), police, traffic, taxi, blocked: () => traffic.policeCars.some((c) => !c.patrol) });
  const fares = F.createFareSystem(makeRng(run + 55), new THREE.Scene(), {
    rating: true, beatRng: makeRng(run + 57), luggageRng: makeRng(run + 58), quest: () => true,
  });
  const arng = makeRng(run + 1000);
  const carIndex = (car) => (car ? traffic.cars.indexOf(car) : null);
  let routed = null;
  const routeTo = (target) => {
    const from = Rt.planOrigin(taxi);
    const route = target.onto != null ? Rt.findRouteOnto(from, target, target.onto) : Rt.findRoute(from, target);
    if (!route) return false;
    taxi.route = route;
    taxi.routeConsumed = false;
    routed = { i: target.i, j: target.j, onto: target.onto ?? null };
    taxi.parked = false;
    return true;
  };
  const sameGoal = (a, b) => Boolean(a && b) && a.i === b.i && a.j === b.j && a.onto === (b.onto ?? null);
  const carOf = (c) => [
    carIndex(c), c.instanceIndex ?? null, Boolean(c.isTaxi), Boolean(c.isTruck), c.colorIndex, c.model ?? null, Boolean(c.police),
    c.state === 'turn' ? c.turn.id : c.lane.id, c.state, num(c.x), num(c.z), num(c.yaw), num(c.v), num(c.s),
  ];
  let lastCount = traffic.cars.length;
  const frames = Math.round(seconds * 60);
  for (let frame = 0; frame < frames; frame++) {
    const events = [];
    if (frame === rerunAt) {
      patrol.reset();
      traffic.clearPolice();
      fares.reset();
      traffic.trimToStart();
      taxi.route = [];
      routed = null;
      traffic.setTaxiOccupied(false);
      events.push(['rerun', null]);
    }
    const job = fares.carrying() ?? fares.directed();
    if (!job && !fares.state.gameOver) {
      const next = fares.waitingAll()[0];
      if (next) { fares.markDirected(next); routeTo(next.target); }
    }
    const goal = job ? job.target : null;
    if (goal && (!taxi.route.length || !sameGoal(routed, goal))) routeTo(goal);
    else if (!goal && !taxi.route.length) routeTo({ i: arng.int(1, G.GRID_I - 1), j: arng.int(1, G.GRID_J - 1) });
    // main.js `applyWorldPressure`.
    const delivered = fares.state.delivered;
    traffic.setCarCount(D.carCount(delivered));
    patrol.setCooldownRange(D.policeCooldown(delivered));
    taxi.boost = false;
    taxi.braking = false;
    traffic.update(DT);
    // The meshes as the render pass inside `update` just wrote them: a cop the patrol enlists below
    // has no matrix until the next pass (three's buffer reads identity there, the port's nothing).
    const meshes = { mesh: instances(traffic.mesh), trucks: instances(traffic.truckMesh) };
    patrol.update(DT, { boosting: false });
    police.update(DT);
    for (const { type, fare } of fares.update(DT, taxi)) {
      events.push([type, fare?.slot?.index ?? null]);
      if (type === 'pickup') {
        taxi.route = [];
        routed = null;
        traffic.setTaxiOccupied(true);
        if (routeTo(fare.target)) fares.markDirected(fare);
      } else if (type === 'delivered') {
        taxi.route = [];
        routed = null;
        traffic.setTaxiOccupied(false);
      }
    }
    const grew = traffic.cars.length !== lastCount;
    lastCount = traffic.cars.length;
    if (frame % every !== 0 && !grew && !events.length) continue;
    const s = fares.state;
    emit({
      frame, events, grew,
      fares: [s.delivered, s.strikes, num(s.money), s.gameOver],
      curve: [num(D.difficulty(s.delivered)), D.carCount(s.delivered), D.policeCooldown(s.delivered).map(num)],
      patrol: [patrol.state.phase, carIndex(patrol.state.cop), patrol.state.cooldownRange.map(num)],
      pools: [traffic.cars.length, traffic.ambient.length, traffic.trucks.length, traffic.policeCars.length],
      cars: traffic.cars.map(carOf),
      ...meshes,
    });
  }
  emit({ end: frames, delivered: fares.state.delivered, cars: traffic.cars.length });
  D.setMode('easy');
  D.setFloor(0);
}

export const scenarios = {
  'pin-alone': (ctx) => pinAlone(ctx),
  // The default trigger end to end: a bank rider on the board (two delivered already, Story
  // Monday's forced bank), the taxi down the bank's street to them, the coin comes up tails
  // ('swapped' → `robbery.swap`), the robber boards (`onBoard`, the cut, `boardScripted`), the line
  // and the alarm (`raiseAlarm`: the fleet in at the door), the getaway on Loco through the
  // checkpoints (the fleet grows by one a checkpoint), the drop-off: the hand-off to the patrol
  // (`pursueNearest`), the arrest crew (`arrest.begin`), the rest stood down and driven off.
  'robbery-fare': (ctx) => play(ctx, {
    robbery: true,
    frames: 60 * 240,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = W.robbery.state.alarmed; },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // The purple "!" off (`?questmark=classic`): the bank rider's arrival asks the full set of gates
  // (`eligible` unpromised: the cooldown, the count, no VIP, no rider about to walk). The first runs;
  // after it the cooldown (COOLDOWN) holds the next bank rider back (`canOffer`) until it is served.
  'robbery-noquest': (ctx) => play(ctx, {
    robbery: true,
    quest: false,
    frames: 60 * 300,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = W.robbery.state.alarmed; },
    done: (W) => W.robbery.state.count >= 2,
    tail: 600,
  }),
  // Loco in bursts (five seconds on, five off): the fleet gets close, so roadblocks go up across the
  // taxi's path and partners are summoned to them (`summonPartner`), stop beside the lead
  // (`partnerStop`, `joinBlock`) and hold as a pair; cops left behind past LOST_RANGE are recycled.
  'robbery-pairs': (ctx) => play(ctx, {
    robbery: true,
    runOffset: 14,
    frames: 60 * 240,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = W.robbery.state.alarmed && (ctl.frame() % 600) < 300; },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // No Loco at all: the fleet catches the taxi and pins it (the getaway pin, main.js L9658):
  // busted, the board cleared (`fares.crash`), the robbery stopped with nobody delivered. The run's
  // end calls it off (`abandon`: the fleet off the road at once), and the page plays again (`reset`).
  'robbery-bust': (ctx) => play(ctx, {
    robbery: true,
    runOffset: 1,
    frames: 60 * 200,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => {
      ctl.loco = false;
      if (ctl.gameOver && ctl.bustAt == null) {
        ctl.bustAt = ctl.frame();
        ctl.at(60, 'abandon', () => W.robbery.abandon());
        ctl.at(120, 'reset', () => W.robbery.reset());
      }
    },
    done: (W, ctl) => ctl.bustAt != null && ctl.frame() > ctl.bustAt + 130,
    tail: 30,
  }),
  // No Loco on another run: the taxi is not caught, but it crawls; the fleet keeps losing it and is
  // recycled from behind (LOST_RANGE out of shot → one in behind), roadblocks and a pair on the way.
  'robbery-crawl': (ctx) => play(ctx, {
    robbery: true,
    runOffset: 6,
    frames: 60 * 150,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = false; },
    done: () => false,
  }),
  // Something else owns the run at first (`busy`: a patrol chase, or Arcade's `storyOnlyEvents`), so
  // the bank rider is not offered (`canOffer`) and ordinary riders come and go; let go, the next
  // spawn is the bank rider and the robbery runs (Loco on), its fleet thinned out by the harness
  // just short of the drop-off: no cop in reach to hand the chase to, and the arrest crew short of
  // ARREST_MIN, so the rest are called in at the corner.
  'robbery-thin': (ctx) => play(ctx, {
    robbery: true,
    frames: 60 * 240,
    input: (W, ctl) => {
      ctl.busy = ctl.frame() < 60 * 40;
      ctl.loco = W.robbery.state.alarmed;
      const robber = W.fares.state.fares.find((f) => f.robber);
      if (robber && robber.checkpoints.length === 0 && !ctl.thinned
        && Math.hypot(W.G.lineX(robber.target.i) - W.taxi.x, W.G.lineZ(robber.target.j) - W.taxi.z) < 25) {
        ctl.thinned = true;
        for (const c of W.traffic.policeCars.filter((x) => !x.patrol)) W.traffic.retirePolice(c);
        ctl.ev('thinned');
      }
    },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // The tools' start (`force`, past the cooldown and the count) with a rider waiting, and the run
  // ending mid-getaway: the board cleared (`fares.crash`) and the robbery called off (`abandon`:
  // stopped with nobody delivered, the fleet taken off at once). `force` again is refused over a
  // wreck; the page played again (`reset`); a robbery forced on the fresh board runs.
  'robbery-abandon': (ctx) => play(ctx, {
    robbery: true,
    frames: 60 * 120,
    input: (W, ctl) => {
      ctl.loco = W.robbery.state.alarmed;
      const f = ctl.frame();
      if (f === 120) ctl.ev('force', { active: W.robbery.force() });
      if (W.robbery.state.alarmed && ctl.cut == null && W.fares.state.fares.some((x) => x.robber && x.checkpoints.length < x.checkpointsTotal)) {
        ctl.cut = f;
        ctl.at(60, 'runOver', () => {
          ctl.gameOver = true;
          W.fares.crash();
          W.robbery.abandon();
          ctl.ev('force', { active: W.robbery.force() });
        });
        ctl.at(120, 'rerun', () => {
          W.robbery.reset();
          W.fares.reset();
          ctl.gameOver = false;
          ctl.ev('force', { active: W.robbery.force() });
        });
      }
    },
    done: (W, ctl) => ctl.cut != null && ctl.frame() > ctl.cut + 600,
  }),
  // The heat chase: the taxi wanders on Loco until the police lose it, the drop-off is drawn and driven
  // to, the fleet searching round it.
  'robbery-heat': (ctx) => play(ctx, {
    robbery: true, heat: true,
    frames: 60 * 200,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = W.robbery.state.alarmed; },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // The same with the chameleon paint, on Loco in bursts, from another run: spotted on the way, the
  // drop-off taken back and lost again.
  'robbery-heat-respot': (ctx) => play(ctx, {
    robbery: true, heat: true, slip: 2,
    runOffset: HEAT_RESPOT_RUN,
    frames: 60 * 200,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = W.robbery.state.alarmed && (ctl.frame() % 600) < 400; },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // The pill: where it turns up, then put in front of the taxi (three times over), and the cops hunted on
  // Loco until there are none left. One of them the glove gets to first.
  'robbery-spook': (ctx) => play(ctx, {
    robbery: true, heat: true, spook: true,
    frames: 60 * 200,
    setup: (W, ctl) => { W.fares.state.delivered = 2; ctl.pills = 0; },
    input: (W, ctl) => {
      const { robbery, spook, taxi, traffic } = W;
      ctl.loco = robbery.state.alarmed;
      ctl.target = null;
      if (robbery.state.spook) {
        ctl.scaredFor = (ctl.scaredFor ?? 0) + 1;
        const near = traffic.policeCars.filter((c) => c.spooked && !c.crashed)
          .sort((a, b) => Math.hypot(a.x - taxi.x, a.z - taxi.z) - Math.hypot(b.x - taxi.x, b.z - taxi.z))[0];
        if (near) {
          ctl.target = { i: near.i, j: near.j };
          if (!ctl.gloved && ctl.scaredFor > 120) { ctl.gloved = true; near.gloved = true; ctl.ev('glove', { cop: W.carIndex(near) }); }
        }
        ctl.pillAt = ctl.frame() + 120;
      } else if (robbery.state.alarmed && (spook.state.orb || spook.state.taken) && ctl.pills < 3) {
        ctl.pillAt ??= ctl.frame() + 120;
        if (ctl.frame() >= ctl.pillAt) {
          ctl.pills += 1;
          ctl.pillAt = ctl.frame() + 240;
          spook.put({ x: taxi.x + Math.cos(taxi.yaw) * 12, z: taxi.z - Math.sin(taxi.yaw) * 12 });
          ctl.ev('put');
        }
      }
    },
    done: (W) => W.robbery.state.count >= 1 && !W.robbery.state.active && W.traffic.policeCars.every((c) => c.patrol),
  }),
  // No Loco: the heat hardly falls. Two and a half minutes of the blind fleet, sightings and roadblocks.
  'robbery-heat-crawl': (ctx) => play(ctx, {
    robbery: true, heat: true,
    runOffset: 6,
    frames: 60 * 150,
    setup: (W) => { W.fares.state.delivered = 2; },
    input: (W, ctl) => { ctl.loco = false; },
    done: () => false,
  }),
  // Off → the opening cooldown → in from an edge near the taxi → the lap of the corners round it →
  // PATROL_TIME → out by the far edge → the skin driven off alone (`exiting`) → retired → the next.
  'patrol-cross': (ctx) => play(ctx, {
    frames: 60 * 150,
    done: (W) => W.patrol.state.patrols >= 2 && W.patrol.state.phase === 'off',
  }),
  // Loco Mode within reach of the cruiser: spotted, the chase. The taxi pulls up and stays put; the
  // cop drives into it and holds it (PIN_HOLD under PIN_SPEED): caught, busted, the arrest. Then
  // the page plays again (`reset`, the taxi back on the road) and the next patrol is spotted too.
  'patrol-catch': (ctx) => play(ctx, {
    frames: 60 * 150,
    input: (W, ctl) => {
      locoNear(W, ctl);
      if (W.patrol.state.phase === 'chase' && gap(W) < 7) ctl.brake = true;
      if (W.patrol.state.phase !== 'chase') ctl.brake = false;
      if (W.patrol.state.phase === 'arrest' && ctl.caughtAt == null) ctl.caughtAt = ctl.frame();
      if (ctl.caughtAt != null && ctl.frame() === ctl.caughtAt + 120) {
        W.patrol.reset();
        W.getawayPin.reset();
        W.taxi.crashed = false;
        ctl.gameOver = false;
        ctl.wander = true;
        ctl.locoUntil = null;
        ctl.reset = true;
      }
    },
    done: (W, ctl) => Boolean(ctl.reset) && W.patrol.state.spotted >= 1 && W.patrol.state.phase === 'chase',
  }),  // Spotted, and the taxi stops dead where it is, out of the cop's reach behind the traffic it
  // has queued up: the chase runs to CHASE_MAX, lost, and the cop goes back on patrol (`resume`).
  'patrol-chasemax': (ctx) => play(ctx, {
    frames: 60 * 120,
    input: (W, ctl) => {
      locoNear(W, ctl);
      if (W.patrol.state.phase === 'chase' && W.patrol.state.elapsed > 0.5) { ctl.brake = true; ctl.wander = false; W.taxi.route = []; }
      if (W.patrol.state.lost > 0) { ctl.brake = false; ctl.wander = true; }
    },
    done: (W) => W.patrol.state.lost >= 1,
    tail: 300,
  }),
  // Spotted, and Loco held, the taxi sent for the far corner of the map: ESCAPE_BLOCKS clear (or
  // out of sight) long enough, lost, back on patrol and out by the edge on the far side.
  'patrol-escape': (ctx) => play(ctx, {
    frames: 60 * 120,
    input: (W, ctl) => {
      if (W.patrol.state.spotted === 0) { locoNear(W, ctl); return; }
      if (W.patrol.state.phase === 'chase') {
        ctl.loco = true;
        if (!ctl.target) ctl.target = { i: W.taxi.i > W.G.GRID_I / 2 ? 0 : W.G.GRID_I, j: W.taxi.j > W.G.GRID_J / 2 ? 0 : W.G.GRID_J };
      } else { ctl.loco = false; ctl.target = null; }
    },
    done: (W) => W.patrol.state.lost >= 1 && W.patrol.state.phase === 'off',
  }),  // Spotted, Loco held for 2.5 s and let go, the taxi wandering on round the corners: out of the
  // cop's sight for SIGHT_HOLD (the search: where it was last seen), lost; the taxi's rams at speed
  // on the way (`capture`: a hit, RAM_BACKOFF, not a catch).
  'patrol-unseen': (ctx) => play(ctx, {
    runOffset: 2,
    frames: 60 * 90,
    input: (W, ctl) => {
      if (W.patrol.state.spotted === 0) { locoNear(W, ctl); return; }
      ctl.loco = W.patrol.state.phase === 'chase' && W.patrol.state.elapsed < 2.5;
    },
    done: (W) => W.patrol.state.lost >= 1,
    tail: 600,
  }),
  // The same opening with Loco let go at 1.5 s: the cop catches up and the taxi keeps running into
  // it at speed — ram after ram (RAM_BACKOFF between), none of them a catch — until it gets clear.
  'patrol-rams': (ctx) => play(ctx, {
    frames: 60 * 90,
    input: (W, ctl) => {
      if (W.patrol.state.spotted === 0) { locoNear(W, ctl); return; }
      ctl.loco = W.patrol.state.phase === 'chase' && W.patrol.state.elapsed < 1.5;
    },
    done: (W) => W.patrol.state.lost >= 1,
    tail: 300,
  }),
  // The collision pass's half of a ram (main.js L4143, `patrol.rammed(other)`), scripted: the frame
  // the cruiser is within reach the taxi is "rammed into it" on Loco, so the spot starts under
  // RAMMED_GRACE (no ram back until it runs out); mid-chase, another (the grace topped up) and one
  // on a cop that is not the patrol's (ignored). Then the taxi pulls up and is caught.
  'patrol-rammed': (ctx) => play(ctx, {
    frames: 60 * 120,
    input: (W, ctl) => {
      const s = W.patrol.state;
      if (s.phase === 'patrol' && s.spotted === 0 && gap(W) < 18) { W.patrol.rammed(s.cop); ctl.loco = true; ctl.ev('ram-scripted'); return; }
      if (s.phase === 'chase' && ctl.rams == null && s.elapsed > 3) {
        ctl.rams = 1;
        W.patrol.rammed(s.cop);
        W.patrol.rammed(W.taxi);
        ctl.ev('ram-scripted');
      }
      ctl.loco = s.phase === 'chase' && s.elapsed < 1;
      if (s.phase === 'chase' && s.elapsed > 5 && gap(W) < 7) ctl.brake = true;
    },
    done: (W) => W.patrol.state.caught >= 1,
  }),
  // Spotted, then the taxi pulls into the depot (main.js L1853, `patrol.hideout()`): called off as
  // if it had got clear, back on patrol and out. Asked before there is a chase it answers false.
  'patrol-hideout': (ctx) => play(ctx, {
    frames: 60 * 90,
    input: (W, ctl) => {
      if (ctl.frame() === 10) ctl.ev('hideout', { called: W.patrol.hideout() });
      if (W.patrol.state.spotted === 0) { locoNear(W, ctl); return; }
      ctl.loco = false;
      if (W.patrol.state.phase === 'chase' && W.patrol.state.elapsed > 2 && !ctl.hid) {
        ctl.hid = true;
        ctl.ev('hideout', { called: W.patrol.hideout() });
      }
    },
    done: (W) => W.patrol.state.hid >= 1 && W.patrol.state.phase === 'off',
  }),
  // Something owns the streets (`blocked`: a robbery, or its cars still about): the opening
  // cooldown stands still; let go, the patrol comes in; blocked again mid-lap, the cruiser goes dark
  // and drives off (STAND_DOWN_RANGE, or SPAWN_CLEARANCE after STAND_DOWN_TIMEOUT), retired, and the
  // next one is drawn from the range main.js pushed (`setCooldownRange`).
  'patrol-blocked': (ctx) => play(ctx, {
    frames: 60 * 150,
    setup: (W) => W.patrol.setCooldownRange([3, 4]),
    input: (W, ctl) => {
      const f = ctl.frame();
      ctl.block = f < 300 || (W.patrol.state.phase !== 'off' && W.patrol.state.legTime > 6) || (ctl.blockFrom != null && W.patrol.state.phase !== 'off');
      if (ctl.block && f >= 300 && ctl.blockFrom == null) ctl.blockFrom = f;
      if (W.patrol.state.phase === 'off' && ctl.blockFrom != null) { ctl.blockFrom = null; ctl.released = (ctl.released ?? 0) + 1; }
      // The taxi trails the leaving cruiser, so it is not let go on range alone.
      ctl.target = W.patrol.state.phase === 'leaving' && (ctl.released ?? 0) === 1 ? { i: W.patrol.state.cop.i, j: W.patrol.state.cop.j } : null;
    },
    done: (W, ctl) => (ctl.released ?? 0) >= 2,
  }),
  // A robbery's fleet on the map (`enterPolice`, not patrols) and the getaway over: the nearest
  // inside ESCAPE_RANGE is taken as a chase (`pursueNearest`), the crossing patrol's own car retired
  // to make room, HANDOFF_GRACE before it may ram. One asked with none in range answers null.
  'patrol-pursue': (ctx) => play(ctx, {
    frames: 60 * 120,
    input: (W, ctl) => {
      const s = W.patrol.state;
      if (s.phase === 'patrol' && s.legTime > 3 && ctl.entered == null) {
        ctl.entered = W.traffic.enterPolice(3, W.taxi);
        ctl.ev('entered', { n: ctl.entered });
      }
      if (ctl.entered != null && ctl.handed == null && ctl.frame() > 0) {
        const fleet = W.traffic.policeCars.filter((c) => !c.patrol);
        if (ctl.asked == null) { ctl.asked = true; ctl.ev('pursue', { cop: W.carIndex(W.patrol.pursueNearest(fleet.filter((c) => Math.hypot(c.x - W.taxi.x, c.z - W.taxi.z) > 60))) }); }
        ctl.handed = W.carIndex(W.patrol.pursueNearest(fleet));
        ctl.ev('pursue', { cop: ctl.handed });
        for (const c of W.traffic.policeCars.filter((x) => !x.patrol)) W.traffic.retirePolice(c);
      }
    },
    done: (W) => W.patrol.state.lost + W.patrol.state.caught >= 1,
    tail: 300,
  }),
  // The traffic count ramp (`ramp` above): Friday's curve from 12 cars over a run of deliveries;
  // Monday's floor (0.4), which has the fleet growing from the first frame; Hard's shorter ramp
  // (7 fares) with Play again partway, which trims the fleet back to its start and regrows it.
  'ramp-fri': (ctx) => ramp(ctx, { floor: 0, seconds: 420 }),
  'ramp-mon': (ctx) => ramp(ctx, { floor: 0.4, seconds: 300 }),
  'ramp-hard': (ctx) => ramp(ctx, { floor: 0.15, mode: 'hard', seconds: 360, rerunAt: 60 * 200 }),
};
