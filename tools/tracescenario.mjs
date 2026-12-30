/**
 * The scripted half of tools/trace.mjs: one scenario file, run through the web simulation here and
 * through the Swift port by native/RocketRides/tools/simtrace, then diffed value for value.
 *
 *   node tools/trace.mjs --scenario native/RocketRides/tools/simtrace/scenarios/chase.json --run 7 --out web.jsonl [--matrices web-m.json]
 *   node tools/trace.mjs --diff-deep web.jsonl native.jsonl
 *   node tools/trace.mjs --coverage web.jsonl
 *
 * A scenario is `{ seconds, every, collisions, hp, autopilot, matrices: [frames], events: [...] }`.
 * An event is `{ t, do, ... }`, or `{ t, every, until, do, ... }` to repeat. The commands are the
 * `COMMANDS` table below, and main.swift has the same table: a command added to one needs the other.
 * Everything the harness itself decides (the autopilot's routes) draws from its own mulberry32, so
 * the simulation's stream is spent only by the simulation.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { cityNetwork } from '../src/city/roadnet.js';
import * as T from '../src/sim/traffic.js';
import { createCollisions } from '../src/sim/collisions.js';
import { createPolice } from '../src/sim/police.js';

const num = (x) => (x == null ? null : Number.isFinite(x) ? x : Number.isNaN(x) ? 'nan' : x > 0 ? 'inf' : '-inf');

export function runScenario({ file, seed = NATIVE_CITY, run = seed, out, matricesOut = null, everyOverride = null, from = 0 }) {
  const sc = JSON.parse(readFileSync(file, 'utf8'));
  createLayout(makeRng(seed));
  const net = cityNetwork();
  const scene = new THREE.Scene();
  const count = sc.count ?? 24;
  const traffic = T.createTraffic(makeRng(run + 44), scene, count, sc.maxCars ?? count, T.TRUCK_CHANCE, 1, T.CLASSIC_CHANCE);
  const taxi = traffic.taxi;
  if (sc.hp != null) taxi.hp = sc.hp;
  taxi.armor = sc.armor ?? 0;
  const collisions = sc.collisions ? createCollisions(traffic.cars, taxi, sc.collisions) : null;
  const police = createPolice(scene, { lamps: true, patrolLights: true });
  const arng = makeRng(run + 1000);
  const auto = new Set();
  const autoBias = sc.autopilot?.straight ?? 0.5;
  const guests = [];
  const counts = {};
  const tally = (name, n = 1) => { counts[name] = (counts[name] ?? 0) + n; };
  const sums = { land: 0, impact: 0, bump: 0, crush: 0 };
  traffic.onTaxiLand((e) => { tally(e.big ? (e.kind === 'bridge' ? 'landBridge' : 'landBig') : 'land'); sums.land += e.x + e.z + e.v + e.deck; });
  collisions?.onImpact((e) => { tally('impact'); sums.impact += e.x + e.z + e.closing; traffic.wreckShell(e.other); traffic.wreckShell(taxi); });
  collisions?.onBump((e) => { tally(e.stalled ? 'bumpStall' : e.rearEnd ? 'bumpRear' : 'bump'); sums.bump += e.damage + e.closing + e.nx; });
  collisions?.onCrush((e) => { tally('crush'); tally('crushSplash', e.splash.length); sums.crush += e.x + e.z; traffic.wreckShell(e.other); for (const s of e.splash) traffic.wreckShell(s.car); });

  let bridge = null;
  let free = null;
  let frame = 0;
  const dt = 1 / 60;

  const ref = (r) => {
    if (r == null || r === 'taxi') return taxi;
    if (typeof r === 'number') return traffic.cars[r] ?? null;
    const [kind, k] = r.split(':');
    const n = Number(k);
    if (kind === 'cop') return traffic.policeCars[n] ?? null;
    if (kind === 'guest') return guests[n] ?? null;
    if (kind === 'amb') return traffic.ambient[n] ?? null;
    if (kind === 'truck') return traffic.trucks[n] ?? null;
    return null;
  };
  const laneAt = (g) => net.laneByGrid(g.d, g.i, g.j);
  const near = (e) => (e.near ? e.near : { x: taxi.x, z: taxi.z });

  const ABSENT = new Set(['stickLane', 'passArmed', 'passPending', 'passGrace']);
  const COMMANDS = {
    // `stickLane` and `passArmed` are a value or absent, and the model tells absent from null: null here takes the field away.
    set(e) { const car = ref(e.car); if (!car) return; if (e.value == null && ABSENT.has(e.field)) delete car[e.field]; else car[e.field] = e.value; },
    route(e) { const car = ref(e.car); if (car) car.route = [...e.dirs]; },
    auto(e) { const car = ref(e.car); if (!car) return; if (e.on === false) auto.delete(car); else auto.add(car); },
    autoCops() { for (const cop of traffic.policeCars) auto.add(cop); },
    stage(e) { const car = ref(e.car); if (car) T.stageCar(car, e.x, e.z, e.yaw); },
    place(e) { const car = ref(e.car); if (car) tally(T.placeCar(car, e.d, e.i, e.j, e.back) ? 'placed' : 'placeRefused'); },
    release(e) { const car = ref(e.car); if (car) tally(T.releaseCar(car, e.d, e.i, e.j, e.back) ? 'released' : 'releaseRefused'); },
    approachRoom(e) { sums.land += T.approachRoom(e.d, e.i, e.j); },
    carCount(e) { traffic.setCarCount(e.n); },
    fitCount(e) { traffic.fitCarCount(e.n); },
    enterPolice(e) { tally('copsEntered', traffic.enterPolice(e.n, near(e), { behind: e.behind ?? false })); },
    copMode(e) {
      for (const cop of traffic.policeCars) {
        if (e.chase != null) cop.chase = e.chase;
        if (e.pursuit != null) cop.pursuit = e.pursuit;
        if (e.ram != null) cop.ram = e.ram;
        if (e.siren != null) cop.siren = e.siren;
        if (e.patrol != null) cop.patrol = e.patrol;
        if (e.uturnWanted != null) cop.uturnWanted = e.uturnWanted;
      }
    },
    leavePolice() { tally(traffic.leavePolice(traffic.policeCars[traffic.policeCars.length - 1]) ? 'copLeft' : 'copStayed'); },
    retirePolice(e) { const cop = ref(e.car); if (cop) { auto.delete(cop); tally(traffic.retirePolice(cop) ? 'copRetired' : 'copStayed'); } },
    swapAmbient(e) { tally(traffic.swapAmbient(ref(e.a), ref(e.b)) ? 'swapped' : 'swapRefused'); },
    clearPolice() { for (const cop of traffic.policeCars) auto.delete(cop); traffic.clearPolice(); },
    enterGuest(e) {
      const car = traffic.enterGuest(near(e), { isTruck: e.isTruck ?? true, rings: e.rings ?? 12, minReach: e.minReach ?? 0, tries: e.tries ?? 1 });
      tally(car ? 'guestEntered' : 'guestRefused');
      if (!car) return;
      guests.push(car);
      if (e.racer) { car.racer = true; car.chase = 1; }
      if (e.chase != null) car.chase = e.chase;
      if (e.robo) { car.robo = true; car.roboPace = e.roboPace ?? 1; }
      if (e.auto !== false) auto.add(car);
    },
    retireGuest(e) { const car = ref(e.car); if (car) { auto.delete(car); tally(traffic.retireGuest(car) ? 'guestRetired' : 'guestStayed'); } },
    roadblock(e) { const car = ref(e.car); if (car) { car.roadblock = e.hold; car.blockAxis = e.axis ?? car.d; } },
    dragStart(e) { const car = ref(e.car); if (car) { car.dragStart = true; car.pass = 1; car.passing = true; car.passTarget = taxi; car.passFrom = car.travelled; } },
    parkOut(e) { const car = ref(e.car); if (car) { car.racePass = true; car.passing = true; car.pass = 1; car.passTarget = taxi; car.passFrom = car.travelled; car.parkedOut = true; } },
    knock(e) { const car = ref(e.car); if (car) T.knockCar(car, e.vx, e.vz, e.spin, e.stun ?? 0); },
    shove(e) { const car = ref(e.car); if (car) T.shoveCar(car, e.dx, e.dz); },
    close(e) { T.setClosedLanes(e.lanes.map((g) => laneAt(g)?.id).filter(Boolean), e.source ?? 'roadwork'); },
    seal(e) { traffic.sealJunction(e.i, e.j, e.on ?? true); },
    grip(e) { T.setGrip(e.value); },
    slip(e) { T.setSlip(e.value); },
    runningLights(e) { T.setRunningLights(e.value); },
    loco(e) { if (e.reset) T.resetLocoTuning(); else T.setLocoTuning(e.patch); },
    signals(e) { T.configureSignals(e.config); },
    spin(e) { const r = T.spinTaxi(ref(e.car)); tally(r == null ? 'spin' : `spinRefused:${r}`); },
    drift(e) { const r = T.driftTaxi(ref(e.car)); tally(r == null ? 'drift' : `driftRefused:${r}`); },
    kick(e) { tally(T.kickDrift(ref(e.car)) ? 'kick' : 'kickRefused'); },
    launchKick(e) { T.launchKick(ref(e.car)); },
    fishtail(e) { T.launchFishtail(ref(e.car)); },
    hop(e) {
      const car = ref(e.car);
      if (!car || car.hopFrom != null || car.crashed || car.staged) return tally('hopRefused');
      T.launchHop(car, e.big ?? false, { ...(e.v != null ? { v: e.v } : {}), dz: e.dz ?? null, spin: e.spin ?? 1 });
      tally(e.big ? 'hopBig' : 'hop');
    },
    lateTurn(e) { const car = ref(e.car); if (car && car.state === 'turn') { const late = [...e.route]; late.force = e.force ?? false; car.lateTurn = late; tally('lateTurn'); } },
    wear(e) {
      const car = ref(e.car);
      if (!car || car.isTaxi) return;
      car.wear = { lamps: new Map(Object.entries(e.lamps ?? {})), bumper: e.bumper ?? null, matrix: new THREE.Matrix4() };
    },
    wreck(e) { const car = ref(e.car); if (car && !car.crashed) { traffic.wreckShell(car); tally('wrecked'); } },
    revive() { tally('revived', traffic.reviveWrecks()); },
    reviveTaxi() { if (taxi.crashed) { taxi.crashed = false; taxi.stalled = false; if (sc.hp != null) taxi.hp = sc.hp; traffic.settleTaxiSign(); tally('taxiRevived'); } },
    trim() { for (const g of guests) auto.delete(g); traffic.trimToStart(); },
    strike(e) { const car = ref(e.car); if (car && collisions) tally(collisions.strike(car) ? 'strikeCrash' : 'strike'); },
    skin(e) {
      if (e.mode === 'wear') { const cop = ref(e.car); if (cop?.police) police.wear(cop, traffic, { fade: e.fade ?? true }); }
      else if (e.mode === 'shed') police.shed();
      else if (e.mode === 'release') police.release(e.d, e.edge);
      else if (e.mode === 'fadeOut') police.fadeOut();
      else police.setBar(e.mode);
    },
    bridge(e) {
      if (e.off) { T.setBridgeStunt(null); T.setClosedLanes([], 'drawbridge'); bridge = null; return; }
      const lanes = e.lanes.map(laneAt);
      const z0 = lanes[0].path.at(0).z;
      const z1 = lanes[0].path.at(lanes[0].length).z;
      bridge = { ids: lanes.map((l) => l.id), verdict: e.verdict ?? 'go', cycle: e.cycle ?? 1, from: frame * dt, rise: e.rise ?? 4, max: e.max ?? 0.5, knocks: 0 };
      const b = bridge;
      T.setClosedLanes(b.ids, 'drawbridge');
      T.setBridgeStunt({
        laneIds: new Set(b.ids),
        leafLen: Math.abs(z1 - z0) / 2,
        gate: () => b.verdict,
        angle: () => b.max * Math.min(1, Math.max(0, (traffic.stats.time - b.from) / b.rise)),
        hingeFor: (id) => { const end = b.ids.indexOf(id); return end < 0 ? null : { end, z: end === 0 ? z0 : z1, dir: end === 0 ? 1 : -1 }; },
        cycle: () => b.cycle,
        knock: () => { b.knocks += 1; tally('bridgeKnock'); },
      });
    },
    bridgeGate(e) { if (bridge) { if (e.verdict) bridge.verdict = e.verdict; if (e.cycle != null) bridge.cycle = e.cycle; } },
    free(e) {
      if (e.off) { endFree(); return; }
      if (taxi.crashed || taxi.staged || taxi.state !== 'drive' || taxi.uturn || taxi.hopFrom != null) return tally('freeRefused');
      taxi.free = true;
      taxi.route = [];
      free = { v: e.v ?? 12, wobble: e.wobble ?? 0.8, t: 0, kerb: e.kerb ?? 0 };
      tally('free');
    },
  };
  function endFree() {
    if (!free) return;
    const back = Math.max(0.5, taxi.lane.length - taxi.s);
    taxi.free = false;
    taxi.kerbLift = 0;
    taxi.freeContact = null;
    tally(T.releaseCar(taxi, taxi.d, taxi.i, taxi.j, back) ? 'freeEnded' : 'freeEndRefused');
    free = null;
  }
  // The stand-in for game/freedrive.js: the taxi off the model, driven down its own lane with a weave.
  function stepFree() {
    if (!free) return;
    if (taxi.crashed) { free = null; return; }
    free.t += dt;
    const lane = taxi.lane;
    taxi.s = Math.min(lane.length, taxi.s + free.v * dt);
    const p = lane.path.at(taxi.s);
    const tan = lane.path.tangentAt(taxi.s);
    const yaw = Math.atan2(-tan.z, tan.x);
    const lat = free.wobble * Math.sin(free.t * 2);
    taxi.x = p.x - Math.sin(yaw) * lat;
    taxi.z = p.z - Math.cos(yaw) * lat;
    taxi.yaw = yaw;
    taxi.v = free.v;
    taxi.speedFactor = free.v / T.SPEED;
    taxi.travelled += free.v * dt;
    taxi.kerbLift = free.kerb;
    taxi.freeContact = { x: taxi.x, z: taxi.z, nx: 0, nz: 1, kind: 'wall', along: free.v };
    if (taxi.s >= lane.length - 6) endFree();
  }
  function plan(car) {
    if (car.crashed || car.staged || car.free || car.state !== 'drive' || car.route.length > 0 || car.parked) return;
    let lane = car.lane;
    const route = [];
    for (let leg = 0; leg < 2; leg++) {
      const opts = lane.exits.map((id) => net.turnById.get(id)).filter((turn) => !T.isLaneClosed(turn.outLane));
      if (!opts.length) break;
      const straight = opts.find((turn) => turn.hand === 'straight');
      const roll = arng.next();
      const pick = straight && roll < autoBias ? straight : opts[arng.int(0, opts.length - 1)];
      lane = net.laneById.get(pick.outLane);
      route.push(net.dirOfLane(lane));
    }
    car.route = route;
  }

  const sample = () => ({
    frame,
    n: [traffic.cars.length, traffic.ambient.length, traffic.trucks.length, traffic.policeCars.length],
    cars: traffic.cars.map((c) => ({
      at: c.state === 'turn' ? c.turn.id : c.lane.id, state: c.state, d: c.d, i: c.i, j: c.j,
      truck: !!c.isTruck, police: !!c.police, guest: !!c.guest, ii: c.instanceIndex, color: c.colorIndex, model: c.model ?? null,
      s: num(c.s), u: num(c.turnT), v: num(c.v), x: num(c.x), z: num(c.z), yaw: num(c.yaw), travelled: num(c.travelled),
      passing: !!c.passing, pass: num(c.pass), passOffset: num(c.passOffset), lateral: num(c.lateral),
      scatter: num(c.scatter), pullover: num(c.pullover), aside: num(c.aside), stun: num(c.stun), roadblock: num(c.roadblock), slew: num(c.slew),
      crashed: !!c.crashed, staged: !!c.staged, free: !!c.free, braking: !!c.braking, parked: !!c.parked,
      hopFrom: num(c.hopFrom), hopBig: !!c.hopBig, hopKind: c.hopKind ?? null, bounceT: num(c.bounceT),
      chase: num(c.chase), brake: num(c.brakeLevel), tl: num(c.turnLeftLevel), tr: num(c.turnRightLevel),
      wheel: num(c.wheelAngle), route: [...c.route], uturn: c.uturn ? num(c.uturn.t) : null, knock: !!c.knock,
      lift: num(c.shownLift), pitch: num(c.shownPitch), roll: num(c.cornerRoll),
    })),
    taxi: {
      p: traffic.taxiGroup.position.toArray().map(num), q: traffic.taxiGroup.quaternion.toArray().map(num),
      boost: !!taxi.boost, hp: num(taxi.hp), swerve: num(taxi.swerve), steer: num(taxi.steer), nudge: num(taxi.nudge),
      barrel: num(taxi.shownBarrel), flip: num(taxi.shownFlip), driftAmt: num(taxi.driftAmt), driftTier: taxi.driftTier,
      drifts: taxi.drifts, overtakes: taxi.overtakes, dodges: taxi.dodges, peeks: taxi.peeks,
      passGap: num(taxi.passGap), dodgeGap: num(taxi.dodgeGap), truckRoom: num(taxi.truckRoom), canPass: !!taxi.canPass,
      stuntAir: num(taxi.stuntAir ?? 0), kerbLift: num(taxi.kerbLift), stalled: !!taxi.stalled,
    },
    skin: {
      active: police.state.active, lit: police.state.lit, chasing: police.state.chasing, fade: num(police.state.fade),
      p: police.group.position.toArray().map(num), done: police.state.loose?.done ?? null,
    },
    stats: Object.fromEntries(Object.entries(traffic.stats).map(([k, v]) => [k, num(v)])),
    counts: { ...counts },
    sums: Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, num(v)])),
  });
  const dumpMeshes = () => {
    const meshes = {};
    scene.traverse((o) => {
      if (!o.isInstancedMesh || !/^(car|truck|stopBars)/.test(o.name) || /Damage/.test(o.name)) return;
      meshes[o.name] = {
        count: o.count,
        matrices: Array.from(o.instanceMatrix.array.subarray(0, o.count * 16)),
        colors: o.instanceColor ? Array.from(o.instanceColor.array.subarray(0, o.count * 3)) : null,
      };
    });
    return meshes;
  };

  const events = (sc.events ?? []).map((e) => ({ ...e, next: Math.round(e.t * 60) }));
  const frames = Math.round(sc.seconds * 60);
  const every = everyOverride ?? sc.every ?? 30;
  const lines = [];
  const matrices = {};
  if (sc.autopilot?.taxi !== false) auto.add(taxi);
  for (frame = 0; frame <= frames; frame++) {
    for (const e of events) {
      if (e.next !== frame) continue;
      COMMANDS[e.do](e);
      tally(`do:${e.do}`);
      if (e.every && (e.until == null || frame + Math.round(e.every * 60) <= Math.round(e.until * 60))) e.next = frame + Math.round(e.every * 60);
    }
    for (const car of traffic.cars) if (auto.has(car)) plan(car);
    stepFree();
    // The fake siren (game/fakesiren.js) runs while Loco is held.
    if (sc.siren) taxi.fakeSiren = taxi.boost;
    traffic.update(dt);
    collisions?.update(dt);
    police.update(dt);
    if (frame % every === 0 && frame >= from) lines.push(JSON.stringify(sample()));
    if (sc.matrices?.includes(frame)) matrices[frame] = dumpMeshes();
  }
  writeFileSync(out, `${lines.join('\n')}\n`);
  if (matricesOut) writeFileSync(matricesOut, JSON.stringify(matrices));
  T.setBridgeStunt(null);
  console.log(`${out}: ${lines.length} samples, ${traffic.cars.length} cars at the end, ${sc.seconds}s`);
}

/** Value for value: the worst numeric error anywhere, and the first place the two disagree. */
export function diffDeep(fileA, fileB, tolerance = 1e-9) {
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(fileA);
  const b = read(fileB);
  let worst = 0;
  let worstAt = null;
  let first = null;
  let compared = 0;
  const walk = (p, q, path, frame) => {
    if (typeof p === 'number' && typeof q === 'number') {
      compared++;
      const err = Math.abs(p - q);
      if (err > worst) { worst = err; worstAt = { frame, path }; }
      if (err > tolerance) first ??= { frame, path, web: p, native: q };
      return;
    }
    if (p === null || q === null || typeof p !== 'object' || typeof q !== 'object') {
      if (p !== q) first ??= { frame, path, web: p, native: q };
      return;
    }
    const keys = Array.isArray(p) ? [...Array(Math.max(p.length, q.length)).keys()] : [...new Set([...Object.keys(p), ...Object.keys(q)])];
    for (const k of keys) {
      if (!(k in p) || !(k in q)) { first ??= { frame, path: `${path}.${k}`, web: p[k] ?? '(missing)', native: q[k] ?? '(missing)' }; continue; }
      walk(p[k], q[k], `${path}.${k}`, frame);
    }
  };
  if (a.length !== b.length) first = { frame: -1, path: 'samples', web: a.length, native: b.length };
  for (let f = 0; f < Math.min(a.length, b.length); f++) walk(a[f], b[f], '', a[f].frame);
  const report = { samples: a.length, compared, worst, worstAt, firstDivergence: first };
  console.log(JSON.stringify(report, null, 1));
  return first === null;
}

/** Matrices at each dumped frame: the worst element per frame, and which mesh it is in. */
export function diffFrames(fileA, fileB) {
  const a = JSON.parse(readFileSync(fileA, 'utf8'));
  const b = JSON.parse(readFileSync(fileB, 'utf8'));
  const report = {};
  for (const frame of Object.keys(a)) {
    let m = 0;
    let c = 0;
    let where = null;
    const bad = [];
    for (const name of Object.keys(a[frame])) {
      const p = a[frame][name];
      const q = b[frame]?.[name];
      if (!q || q.count !== p.count) { bad.push(`${name} ${p.count}/${q?.count}`); continue; }
      for (let k = 0; k < p.count * 16; k++) {
        const err = Math.abs(p.matrices[k] - (q.matrices[k] ?? NaN));
        if (!(err <= m)) { m = err; where = `${name}[${Math.floor(k / 16)}]`; }
      }
      if (p.colors) for (let k = 0; k < p.count * 3; k++) c = Math.max(c, Math.abs(p.colors[k] - (q.colors?.[k] ?? 1)));
    }
    report[frame] = { meshes: Object.keys(a[frame]).length, matrix: m, color: c, where: m > 0 ? where : null, countMismatch: bad };
  }
  console.log(JSON.stringify(report, null, 1));
}

/** What a run actually reached: the last sample's stats and event counts. */
export function coverage(file) {
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  const last = JSON.parse(lines[lines.length - 1]);
  const seen = { crashed: 0, hopBig: 0, hopBridge: 0, uturn: 0, passing: 0, pullover: 0, scatter: 0, slew: 0, roadblock: 0, staged: 0, free: 0, knock: 0, bounce: 0 };
  for (const line of lines) {
    const s = JSON.parse(line);
    for (const c of s.cars) {
      if (c.crashed) seen.crashed++;
      if (c.hopBig) seen.hopBig++;
      if (c.hopKind === 'bridge') seen.hopBridge++;
      if (c.uturn != null) seen.uturn++;
      if (c.passing) seen.passing++;
      if (c.pullover > 0.01) seen.pullover++;
      if (c.scatter > 0.01) seen.scatter++;
      if (c.slew > 0) seen.slew++;
      if (c.roadblock > 0) seen.roadblock++;
      if (c.staged) seen.staged++;
      if (c.free) seen.free++;
      if (c.knock) seen.knock++;
      if (c.bounceT != null) seen.bounce++;
    }
  }
  console.log(JSON.stringify({ stats: last.stats, counts: last.counts, taxi: { drifts: last.taxi.drifts, overtakes: last.taxi.overtakes, dodges: last.taxi.dodges, peeks: last.taxi.peeks, hp: last.taxi.hp }, carSamples: seen }, null, 1));
}
