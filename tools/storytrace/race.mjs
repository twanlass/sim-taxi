/**
 * The street race's parity scenarios (game/race.js + game/hydraulics.js), for tools/storytrace.mjs.
 * The Swift twin is native/RocketRides/tools/storytrace/RaceTrace.swift: a line changed here needs
 * changing there.
 *
 * The world is the traffic trace's (tools/tracescenario.mjs): the seeded layout, 24 cars, and the
 * taxi on rails under the traffic model. The sightline field is the buildings alone (the towers
 * and the bank's dome), built here by `setCityOccluders` and baked for the Swift side by
 * tools/storystate.mjs (`race.field`): the game's own field also has the props and the lots in it,
 * which do not build headless. Everything the harness itself decides draws from `makeRng(run + 1000)`.
 *
 * Frame order, as main.js: scripted inputs (the director's due actions, the wander, the pedals) →
 * `traffic.update` → `race.abandon()` on a run that is over → `race.update`. While the racer's
 * question is up (`raceAsking`, main.js L9210) the world is frozen: neither update runs.
 */
import { stubDom, num, pose, THREE } from './_common.mjs';

const DT = 1 / 60;
// The glue's delays, in frames after the event that starts each (main.js `onRaceEvent`).
const ASK_AFTER = 45;        // 'available' → the tap on the racer (`race.ask`)
const ANSWER_AFTER = 60;     // 'asked' → "Yep"/"Nope", the world frozen meanwhile
const STAGE_AFTER = 36;      // 'accepted' → RACE_CUT_DELAY (500 ms) + the wipe's close → `race.stage`
const LOOK_AFTER = 50;       // 'lined-up' → the camera lands on the finish (`race.revealFinish`)
const COUNT_AFTER = 170;     // 'lined-up' → the camera is home (`race.countIn`)
const ARRIVAL_AFTER = 6;     // 'arrival-cut' → the wipe's close (`race.stageArrival`)
const LOCO_AFTER = 10;       // a count → the thumb on the pill
const TAIL = 180;            // frames run on after the scenario's last beat

async function world(seed, run) {
  stubDom();
  const { makeRng } = await import('../../src/util/rng.js');
  const { createLayout } = await import('../../src/city/layout.js');
  const { createBuildings } = await import('../../src/city/buildings.js');
  const { cityNetwork } = await import('../../src/city/roadnet.js');
  const { GRID_I, GRID_J } = await import('../../src/city/grid.js');
  const T = await import('../../src/sim/traffic.js');
  const { findRoute, planOrigin } = await import('../../src/game/route.js');
  const { setCityOccluders } = await import('../../src/game/sightline.js');
  const R = await import('../../src/game/race.js');
  const layout = createLayout(makeRng(seed));
  const city = createBuildings(makeRng(seed + 22), layout);
  createLayout(makeRng(seed));   // the builders are no purer than createLayout: this city's network back
  setCityOccluders(city.mesh, ...(city.domeMesh ? [city.domeMesh] : []));
  T.setClosedLanes([], 'race');
  const scene = new THREE.Scene();
  const traffic = T.createTraffic(makeRng(run + 44), scene, 24, 24, T.TRUCK_CHANCE, 1, T.CLASSIC_CHANCE);
  return { makeRng, cityNetwork, GRID_I, GRID_J, T, findRoute, planOrigin, R, scene, traffic };
}

/**
 * One scripted run. `script` is what differs between scenarios:
 *   bass(frame)            the music's level, for the underglow and the pumps
 *   answer(offer)          'accept' | 'decline', by which asking this is (1-based)
 *   loco                   'rocket' (down on the "2"), 'fishtail' (down on the "3"), or null
 *   boost                  hold Loco through the race (the taxi wins)
 *   hold                   frames of brake after the green (the taxi loses)
 *   on(type, detail, ctl)  extra direction, off an event
 *   done(ctl)              is the scenario at its last beat?
 */
async function play({ seed, run, every, emit }, script) {
  const W = await world(seed, run);
  const { traffic, scene, R, T } = W;
  const taxi = traffic.taxi;
  const arng = W.makeRng(run + 1000);
  let frame = 0;
  let events = [];
  const actions = [];
  const at = (after, name, fn) => actions.push({ at: frame + after, name, fn });
  const ctl = {
    at, frame: () => frame, delivered: 0, deliveredEvery: 120, locoHeld: false, boost: false, brakeUntil: -1,
    blocked: false, interrupted: false, carrying: false, gameOver: false, went: false, asks: 0, stopAt: null, did: [],
  };
  const routeTo = (target) => {
    const route = W.findRoute(W.planOrigin(taxi), target);
    if (!route) return false;
    taxi.route = route;
    taxi.routeConsumed = false;
    taxi.pendingTarget = target;
    taxi.parked = false;
    return true;
  };
  const carIndex = (car) => (car ? traffic.cars.indexOf(car) : null);
  const who = (car) => (car == null ? null : car === taxi ? 'taxi' : car === race.state.car ? 'rival' : carIndex(car));
  const detailOf = (d) => {
    const out = {};
    for (const [k, v] of Object.entries(d ?? {})) {
      if (k === 'car' || k === 'loser') out[k] = who(v);
      else if (k === 'winner') out[k] = typeof v === 'string' ? v : who(v);
      else if (k === 'finish' || k === 'home') out[k] = v ? [v.i, v.j] : null;
      else out[k] = typeof v === 'number' ? num(v) : v;
    }
    return out;
  };
  const race = R.createRace({
    rng: W.makeRng(run + 743), scene, traffic, routeTo,
    soon: false, hydraulics: true, readyGate: false, lateReveal: true, snapCut: true, firstDue: null,
    loco: () => ctl.locoHeld, rocketStart: true, fishtail: true, midFlag: false,
    bass: () => script.bass(frame),
    blocked: () => ctl.blocked,
    interrupted: () => ctl.interrupted,
    canStart: () => !ctl.carrying,
    seen: (car, keep) => Math.hypot(car.x - taxi.x, car.z - taxi.z) < (keep ? 34 : 30),
    delivered: () => ctl.delivered,
    onEvent: (type, detail) => {
      events.push({ type, ...detailOf(detail) });
      if (type === 'available') at(ASK_AFTER, 'ask', () => { if (race.offering() && !race.state.asked) race.ask(); });
      else if (type === 'asked') {
        ctl.asks += 1;
        const answer = script.answer(ctl.asks);
        at(ANSWER_AFTER, answer, () => { if (answer === 'accept') race.accept(); else race.decline(); });
      } else if (type === 'accepted') at(STAGE_AFTER, 'stage', () => { if (race.state.phase === 'cut') race.stage(); });
      else if (type === 'lined-up') {
        at(LOOK_AFTER, 'revealFinish', () => race.revealFinish());
        at(COUNT_AFTER, 'countIn', () => race.countIn());
      } else if (type === 'count') {
        if ((script.loco === 'rocket' && detail.n === R.ROCKET_COUNT) || (script.loco === 'fishtail' && detail.n === R.EARLY_COUNT)) {
          at(LOCO_AFTER, 'loco', () => { ctl.locoHeld = true; });
        }
      } else if (type === 'go') {
        ctl.went = true;
        ctl.boost = Boolean(script.boost);
        if (!script.boost) at(20, 'release', () => { ctl.locoHeld = false; });
        if (script.hold) ctl.brakeUntil = frame + script.hold;
      } else if (type === 'home') { ctl.boost = false; ctl.locoHeld = false; }
      else if (type === 'arrival-cut') at(ARRIVAL_AFTER, 'stageArrival', () => race.stageArrival());
      script.on?.(type, detail, ctl, race, W);
    },
  });
  ctl.race = race;
  const named = (name) => scene.children.find((o) => o.name === name);
  const offer = named('race-offer');
  const flag = named('race-flag');
  const ring = race.finishRing.group;
  const rival = race.rival;

  const carOf = (c) => (c ? {
    index: carIndex(c), at: c.state === 'turn' ? c.turn.id : c.lane.id, state: c.state,
    x: num(c.x), z: num(c.z), yaw: num(c.yaw), v: num(c.v), s: num(c.s), u: num(c.turnT),
    d: c.d, i: c.i, j: c.j, dOut: c.dOut, travelled: num(c.travelled),
    route: [...(c.route ?? [])], routeConsumed: Boolean(c.routeConsumed),
    target: c.pendingTarget ? [c.pendingTarget.i, c.pendingTarget.j] : null,
    parked: Boolean(c.parked), braking: Boolean(c.braking), boost: Boolean(c.boost), crashed: Boolean(c.crashed),
    staged: Boolean(c.staged), guest: Boolean(c.guest), racer: Boolean(c.racer), chase: num(c.chase ?? 0),
    roadblock: num(c.roadblock ?? 0), holdsLine: Boolean(c.holdsLine), dragStart: Boolean(c.dragStart),
    racePass: Boolean(c.racePass), parkedOut: Boolean(c.parkedOut), pass: num(c.pass), passing: Boolean(c.passing),
    passTarget: who(c.passTarget), passFrom: num(c.passFrom ?? null), wheelAngle: num(c.wheelAngle),
    pitch: num(c.pitch), cornerRoll: num(c.cornerRoll), fishtail: c.fishtail ? num(c.fishtail.t) : null,
    brakeLevel: num(c.brakeLevel),
  } : null);
  const snapshot = () => {
    const s = race.state;
    const dot = ring.children[3];
    return {
      frame, events, did: ctl.did,
      state: {
        phase: s.phase, phaseT: num(s.phaseT), t: num(s.t), cooldown: num(s.cooldown), dueAt: s.dueAt,
        car: carIndex(s.car), startLanes: s.startLanes ?? null, finish: s.finish ? [s.finish.i, s.finish.j] : null,
        exit: s.exit ? [s.exit.i, s.exit.j] : null, fade: num(s.fade), fading: s.fading, count: s.count,
        locoWas: s.locoWas, rocketArmed: s.rocketArmed, rocketStarts: s.rocketStarts, early: s.early, fishtails: s.fishtails,
        offers: s.offers, asked: s.asked, available: s.available, rest: num(s.rest), races: s.races, wins: s.wins,
        losses: s.losses, voids: s.voids, lastResult: s.lastResult, taxiTime: num(s.taxiTime), rivalTime: num(s.rivalTime),
        home: s.home ? [s.home.i, s.home.j] : null, taxiBack: s.taxiBack, rivalBack: s.rivalBack, winner: s.winner,
        step: s.step, stepT: num(s.stepT),
        arrival: s.arrival ? { lane: s.arrival.lane.id, stopS: num(s.arrival.stopS), goal: [s.arrival.goal.i, s.arrival.goal.j], braking: s.arrival.braking } : null,
        brakeTaxi: s.brakeTaxi, shared: s.shared ? [...s.shared] : null, finishShown: s.finishShown ?? null,
        nagged: s.nagged ?? null, homeDir: s.homeDir ?? null,
      },
      api: {
        holdsBoard: race.holdsBoard(), brakesTaxi: race.brakesTaxi(), busy: race.busy(), active: race.active(),
        locked: race.locked(), offering: race.offering(), revealing: race.revealing(), burningOut: race.burningOut(),
        pickables: race.pickables().length, rivalAt: race.rivalAt() ? [num(race.rivalAt().x), num(race.rivalAt().z)] : null,
      },
      rival: carOf(s.car), taxi: carOf(taxi),
      cars: traffic.cars.length, carsSum: num(traffic.cars.reduce((sum, c) => sum + c.x + c.z + c.v, 0)),
      mesh: {
        group: pose(rival.group), shell: rival.shell.visible, lift: pose(rival.lift), rig: pose(rival.rig),
        wheels: rival.wheels.map(pose),
        glow: { s: rival.glow.scale.toArray().map(num), opacity: num(rival.glow.material.opacity), color: rival.glow.material.color.toArray().map(num) },
        fade: rival.faders.map((m) => num(m.opacity)),
        offer: pose(offer),
        ring: { p: ring.position.toArray().map(num), s: ring.scale.toArray().map(num), v: ring.visible, dotV: dot.visible, dotS: num(dot.scale.x), dotO: num(dot.material.opacity) },
        flag: pose(flag), cloth: pose(flag.children[1]),
      },
    };
  };

  const MAX = 60 * 400;
  for (; frame < MAX; frame++) {
    events = [];
    ctl.did = [];
    // Scripted inputs: whatever the glue has due, in the order it was asked for.
    for (let k = 0; k < actions.length;) {
      if (actions[k].at <= frame) { const a = actions.splice(k, 1)[0]; ctl.did.push(a.name); a.fn(); } else k++;
    }
    ctl.delivered = Math.floor(frame / ctl.deliveredEvery);
    const frozen = race.offering() && race.state.asked;
    if (!frozen) {
      // The wander: an empty cab with nowhere to be drives to a junction the harness picks.
      const phase = race.state.phase;
      if ((phase === 'waiting' || phase === 'offer' || phase === 'leaving') && !ctl.gameOver && !taxi.route.length && !taxi.crashed) {
        routeTo({ i: arng.int(1, W.GRID_I - 1), j: arng.int(1, W.GRID_J - 1) });
      }
      taxi.boost = ctl.boost && phase === 'racing';
      taxi.braking = frame < ctl.brakeUntil || race.brakesTaxi();
      traffic.update(DT);
      if (ctl.gameOver) race.abandon();
      race.update(DT);
    }
    if (ctl.stopAt == null && script.done(ctl, race)) ctl.stopAt = frame + TAIL;
    if (frame % every === 0 || events.length || ctl.did.length) emit(snapshot());
    if (ctl.stopAt != null && frame >= ctl.stopAt) break;
  }
}

// A beat the pumps can find: a kick every half second over a quiet floor.
const beat = (frame) => (frame % 30 < 4 ? 0.9 : 0.1);
const silent = () => 0;
const idleAgain = (n) => (ctl, race) => race.state.phase === 'waiting' && race.state.offers >= n;

// hydraulics.js driven directly: every kick, the rest poses, the hop and its rebound, the stroke's
// ends, a long frame's substeps, a kick it does not know, reset. [frame, action, args]
const HYD_PLAN = [
  [5, 'hop'], [6, 'hop'], [70, 'pump'], [90, 'bigPump'], [92, 'bigPump'], [94, 'bigPump'],
  [140, 'nose'], [150, 'tail'], [160, 'left'], [170, 'right'], [175, 'left'],
  [200, 'rest', ['LIFT_MIN', -0.08]], [205, 'tail'], [260, 'rest', [-0.5, 0.3, -0.3]],
  [300, 'rest', [0.6, -0.4, 0.4]], [302, 'pump'], [340, 'rest', []], [345, 'hop'], [360, 'hop'],
  [400, 'nope'], [420, 'reset'], [425, 'hop'], [430, 'long', [1 / 15]], [431, 'long', [0.2]],
  [432, 'long', [0.001]],
];
async function hydraulics({ every, emit }) {
  const { createHydraulics, LIFT_MIN } = await import('../../src/game/hydraulics.js');
  const hyd = createHydraulics();
  for (let frame = 0; frame < 520; frame++) {
    const did = [];
    let dt = 1 / 60;
    for (const [at, name, args = []] of HYD_PLAN) {
      if (at !== frame) continue;
      did.push(name);
      const a = args.map((x) => (x === 'LIFT_MIN' ? LIFT_MIN : x));
      if (name === 'rest') hyd.setRest(...a);
      else if (name === 'reset') hyd.reset();
      else if (name === 'long') dt = a[0];
      else hyd.kick(name);
    }
    hyd.update(dt);
    const s = hyd.state;
    if (frame % every === 0 || did.length || (s.hop > 0 && frame % 2 === 0)) {
      emit({
        frame, did, s: [s.lift, s.pitch, s.roll, s.hop, s.vLift, s.vPitch, s.vRoll, s.vHop].map(num),
        rest: [s.rest.lift, s.rest.pitch, s.rest.roll].map(num), busy: hyd.busy(),
      });
    }
  }
}

export const scenarios = {
  hydraulics,
  // Asked, taken, staged, the look at the finish, the count with the pill down on the "2" (the rocket
  // start), the race on Loco, the taxi home first, the rival driven in beside it, the pay, the rival off.
  'race-won': (ctx) => play(ctx, {
    bass: beat, answer: () => 'accept', loco: 'rocket', boost: true, done: idleAgain(1),
  }),
  // The same with no music, the pill down on the "3" (the fishtail) and let go, and the taxi held on
  // the brake off the line: the rival home first, the taxi driven in, the cost.
  'race-lost': (ctx) => play(ctx, {
    bass: silent, answer: () => 'accept', loco: 'fishtail', boost: false, hold: 300, done: idleAgain(1),
  }),
  // "Nope"; the rest; offered again, a rider aboard before the tap (`canStart`, 'unavailable') and
  // off again; asked and taken; something that owns the run turns up in the look at the finish
  // (`interrupted`): void, the racer back to offering; then the run ends (`abandon`) and it leaves.
  'race-declined': (ctx) => play(ctx, {
    bass: beat, answer: (n) => (n === 1 ? 'decline' : 'accept'), loco: null, boost: false,
    on: (type, detail, ctl) => {
      if (type === 'available' && ctl.asks === 1 && !ctl.flicked) {
        ctl.flicked = true;
        ctl.at(10, 'carry', () => { ctl.carrying = true; });
        ctl.at(30, 'drop', () => { ctl.carrying = false; });
      }
      if (type === 'lined-up') ctl.at(90, 'interrupt', () => { ctl.interrupted = true; });
      if (type === 'void') {
        ctl.at(30, 'uninterrupt', () => { ctl.interrupted = false; });
        ctl.at(600, 'gameOver', () => { ctl.gameOver = true; });
      }
    },
    done: (ctl, race) => ctl.gameOver && race.state.phase === 'waiting',
  }),
  // A plain start; the rival written off mid-race (its wreck handed over, `guestWreck`): void. The
  // next racer turns up on the run's count; the run ends in its countdown (`abandon`); a third is
  // raced and the page is played again mid-race (`reset`).
  'race-void': (ctx) => play(ctx, {
    bass: silent, answer: () => 'accept', loco: null, boost: true,
    on: (type, detail, ctl, race, W) => {
      const n = race.state.offers;
      if (type === 'go' && n === 1) ctl.at(240, 'wreck', () => { if (race.state.car) W.traffic.wreckShell(race.state.car); });
      if (type === 'count' && n === 2 && detail.n === 2) {
        ctl.at(20, 'gameOver', () => { ctl.gameOver = true; });
        ctl.at(21, 'rerun', () => { ctl.gameOver = false; });
      }
      if (type === 'go' && n === 3) ctl.at(300, 'reset', () => { race.reset(); ctl.reset = true; });
    },
    done: (ctl) => Boolean(ctl.reset),
  }),
};
