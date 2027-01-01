/**
 * The fare loop's trace, for diffing the native port against (docs/native.md). The web half of
 * `native/RocketRides/tools/faretrace`, which writes the same lines from Game/*.swift.
 *
 *   node tools/farestate.mjs                                  # once: Data/fares.json
 *   node tools/faretrace.mjs [--out faretrace-web.jsonl]
 *   native/RocketRides/tools/faretrace/build.sh && native/RocketRides/build/fares/faretrace \
 *       native/RocketRides/Data/sim.json native/RocketRides/Data/fares.json > faretrace-native.jsonl
 *   node tools/faretrace.mjs --diff faretrace-web.jsonl faretrace-native.jsonl
 *
 * City 296 throughout. Sections, one JSON line per sample, each tagged `sec`:
 *
 *   difficulty  the curve's every reader, over modes, floors and a pin
 *   combo       a scripted run of lands, damage, walk-outs and verdicts
 *   waves       the wave tables, then a scripted run of clocks, drop-offs and strikes
 *   boostmeter  the gauge's level, glow and throb through seeded top-ups
 *   sight       `sightlineClear` / `heightAt` / `groundLineClear` at seeded points, and every
 *               junction's `cornerSeen` and `onTapSite`
 *   routes      seeded origin/target pairs through every find* function, under changing sets of
 *               closed, worked-on, burning and stunt lanes
 *   path        real cars out of a stepped traffic run: `planOrigin`, `crossingOrigin`,
 *               `junctionAhead`, `turnsRound`, `routePath`, `nearestOnPath`, `pointAlongPath`,
 *               and main.js's `trimPathFrom` (private there, so copied below); `line` is the painted
 *               line's points and the deck's height under each
 *   fares       the fare system under a scripted driver, per scenario (see SCENARIOS): every
 *               event, the board, the economy, and each live slot's meshes as the game poses them
 *
 * The driver is a timetable, not the traffic model: the taxi is `placeCar`d down the lane toward
 * the junction `findRoute` says is next, a hop at a time, so both sides need only agree on the
 * arithmetic. `--diff` compares strings and booleans exactly and numbers to 1e-9.
 */
import './classicpeople.mjs';
import { NATIVE_CITY } from './nativecity.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { nativeLayout } from './nativelayout.mjs';
import { cityNetwork } from '../src/city/roadnet.js';
import { GRID_I, GRID_J, nextIntersection, entryPoint, isXAxis, dirSign, dirYaw } from '../src/city/grid.js';
import { createTraffic, placeCar, TRUCK_CHANCE, CLASSIC_CHANCE } from '../src/sim/traffic.js';
import * as route from '../src/game/route.js';
import { RING_R } from '../src/geometry/targetring.js';
import { routePath, nearestOnPath, pointAlongPath, bandTriangles, BAND_HALF_WIDTHS, wigglePath, bendTo, deckFacetAt } from '../src/game/routeline.js';
import * as diff from '../src/game/difficulty.js';
import { createComboMeter, COMBO_STEPS, comboValue, formatMult } from '../src/game/combometer.js';
import * as wavesMod from '../src/game/waves.js';
import { createBoostMeter } from '../src/game/boostmeter.js';
import { setHeightField, sightlineClear, heightAt, groundLineClear } from '../src/game/sightline.js';
import {
  createFareSystem, cornerSeen, onTapSite, setTapSites, cornerFor, intersectionCentre, ratingFor, gasPriceFor, setFareSeconds,
} from '../src/game/fares.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

if (process.argv.includes('--diff')) {
  const i = process.argv.indexOf('--diff');
  const read = (p) => readFileSync(p, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const a = read(process.argv[i + 1]);
  const b = read(process.argv[i + 2]);
  const TOL = 1e-9;
  const sections = {};
  let first = null;
  const walk = (p, q, path, sec) => {
    if (typeof p === 'number' && typeof q === 'number') {
      const e = Math.abs(p - q);
      if (e > sec.worst) sec.worst = e;
      // Both sides round to 1e-9 before writing, so a pair either side of a rounding edge can read
      // one unit apart: half a unit of slack on top of the tolerance.
      if (e > TOL * 1.5) return path;
      return null;
    }
    if (Array.isArray(p) && Array.isArray(q)) {
      if (p.length !== q.length) return `${path}.length`;
      for (let k = 0; k < p.length; k++) {
        const bad = walk(p[k], q[k], `${path}[${k}]`, sec);
        if (bad) return bad;
      }
      return null;
    }
    if (p && q && typeof p === 'object' && typeof q === 'object') {
      const keys = new Set([...Object.keys(p), ...Object.keys(q)]);
      for (const k of keys) {
        if (!(k in p) || !(k in q)) return `${path}.${k} (missing)`;
        const bad = walk(p[k], q[k], `${path}.${k}`, sec);
        if (bad) return bad;
      }
      return null;
    }
    return p === q ? null : path;
  };
  // Section by section, so one that runs long on one side does not misalign the rest.
  const nameOf = (l) => l.sec + (l.name ? `:${l.name}` : '');
  const group = (list) => {
    const m = new Map();
    for (const l of list) {
      if (!m.has(nameOf(l))) m.set(nameOf(l), []);
      m.get(nameOf(l)).push(l);
    }
    return m;
  };
  const ga = group(a);
  const gb = group(b);
  const firsts = [];
  for (const name of new Set([...ga.keys(), ...gb.keys()])) {
    const pa = ga.get(name) ?? [];
    const pb = gb.get(name) ?? [];
    const sec = sections[name] = { lines: `${pa.length}/${pb.length}`, events: 0, worst: 0, mismatched: 0 };
    for (let n = 0; n < Math.max(pa.length, pb.length); n++) {
      const p = pa[n];
      const q = pb[n];
      if (p?.ev) sec.events += p.ev.length;
      const bad = !p || !q ? 'line missing' : walk(p, q, '', sec);
      if (!bad) continue;
      sec.mismatched += 1;
      if (sec.mismatched === 1) {
        const pick = (row) => {
          const at = bad.match(/^\.(\w+)/)?.[1];
          return JSON.stringify(at && row ? { n: row.n ?? row.c ?? row.step, [at]: row[at] } : row)?.slice(0, 1500);
        };
        firsts.push({ section: name, index: n, at: bad, web: pick(p), native: pick(q) });
      }
    }
  }
  first = firsts.length ? firsts.slice(0, Number(arg('show', '3'))) : null;
  console.log(JSON.stringify({ lines: [a.length, b.length], sections, firstDivergence: first }, null, 1));
  process.exit(first ? 1 : 0);
}

const seed = NATIVE_CITY;
const out = arg('out', 'faretrace-web.jsonl');
const baked = JSON.parse(readFileSync(arg('fares', 'native/RocketRides/Data/fares.json'), 'utf8'));
const lines = [];
const emit = (row) => lines.push(JSON.stringify(row));
const r = (x) => {
  if (x === null || x === undefined) return null;
  if (!Number.isFinite(x)) return String(x);
  const v = Math.round(x * 1e9) / 1e9;
  return v === 0 ? 0 : v;
};

nativeLayout(seed);
const net = cityNetwork();
// The sightline field and the tap sites as the live game has them, from tools/farestate.mjs: node
// builds no city meshes to rasterise.
{
  const raw = Buffer.from(baked.field.heights, 'base64');
  const heights = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  setHeightField({ ...baked.field, heights });
  setTapSites(...baked.tapBoxes.map((b) => new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max))));
}

// --- difficulty ------------------------------------------------------------------------------
for (const mode of ['easy', 'regular', 'hard']) {
  diff.setMode(mode);
  for (const floor of [0, 0.15, 0.3, 0.4]) {
    diff.setFloor(floor);
    for (let n = 0; n <= 40; n += 1) {
      emit({
        sec: 'difficulty', mode, floor, n,
        d: r(diff.difficulty(n)), pace: r(diff.pace(n)), pressure: r(diff.pressure(n)),
        limits: [8, 14.3, 22, 37.5, 61, 90].map((w) => r(diff.fareLimit(w, n))),
        max: diff.maxFares(n), gap: r(diff.spawnGap(n)), cars: diff.carCount(n), patrols: diff.patrolCount(),
        cool: diff.policeCooldown(n).map(r), shift: diff.shiftFor(n).index,
      });
    }
  }
}
diff.setMode('regular');
diff.setFloor(0);
for (const pin of [0, 0.5, 1, null]) {
  diff.pinDifficulty(pin);
  emit({ sec: 'difficulty', pin, d: r(diff.difficulty(7)), limit: r(diff.fareLimit(30, 7)), gap: r(diff.spawnGap(7)) });
}

// --- combo -----------------------------------------------------------------------------------
const COMBO_KEYS = Object.keys(COMBO_STEPS).sort();
{
  const rng = makeRng(901);
  for (const scope of ['meter', 'run']) {
    const combo = createComboMeter({ scope });
    for (let n = 0; n < 300; n++) {
      const roll = rng.int(0, 9);
      const row = { sec: 'combo', scope, n, roll };
      if (roll <= 5) {
        const key = rng.pick(COMBO_KEYS);
        const tier = rng.int(1, 4);
        const v = comboValue(key, tier);
        const got = combo.land(key, tier);
        Object.assign(row, { key, tier, label: v.label, step: r(v.step), mult: r(got.mult), added: r(got.added), text: formatMult(got.mult) });
      } else if (roll === 6) row.damage = combo.damage();
      else if (roll === 7) row.walkout = combo.walkout({ stage: rng.chance(0.5) ? 'riding' : 'waiting', directed: rng.chance(0.5) });
      else if (roll === 8) {
        const v = combo.judge();
        row.judge = { mult: r(v.mult), runs: v.runs.map((x) => [x.key, x.label, r(x.mult)]) };
      } else if (n % 50 === 49) combo.reset();
      row.state = [r(combo.state.mult), combo.state.landed, r(combo.state.best)];
      emit(row);
    }
  }
}

// --- waves -----------------------------------------------------------------------------------
for (let n = 1; n <= 14; n++) {
  emit({
    sec: 'waves', n, quota: wavesMod.quotaFor(n), kerb: wavesMod.kerbSize(n), pressure: r(wavesMod.pressureFor(n)),
    gap: r(wavesMod.gapFor(n)), pace: r(wavesMod.paceFor(n)), patience: wavesMod.patienceFor(n).map(r),
  });
}
{
  const rng = makeRng(902);
  const waves = wavesMod.createWaves();
  let elapsed = 0;
  for (let n = 0; n < 400; n++) {
    elapsed += rng.range(0.5, 9);
    const hp = rng.next();
    const roll = rng.int(0, 9);
    const row = { sec: 'waves', step: n, roll };
    if (roll <= 4) {
      const got = waves.limitFor(rng.range(6, 80), { rng, reaction: 3, floor: 12, ceiling: 75, hp });
      row.limit = [r(got.patience), got.limit];
    } else if (roll <= 7) row.next = waves.delivered({ margin: rng.range(-0.2, 1.1), mult: rng.pick([1, 1.5, 2, 3.5]), elapsed });
    else if (roll === 8) waves.struck();
    else if (n % 100 === 99) waves.reset();
    const s = waves.state;
    row.state = [s.wave, s.cleared, r(s.heat), r(s.holdUntil), s.best];
    row.read = [waves.kerb(), r(waves.gap(hp)), waves.holding(elapsed), r(waves.breakLeft(elapsed)), waves.clocksHeld(elapsed), r(waves.heat(hp)), waves.street()?.gap ?? 0];
    emit(row);
  }
}

// --- boost meter -----------------------------------------------------------------------------
{
  const rng = makeRng(906);
  const meter = createBoostMeter();
  let pouring = false;
  let level = 0.4;
  for (let n = 0; n < 1500; n++) {
    if (rng.chance(0.02)) pouring = !pouring;
    level = Math.max(0, Math.min(1, level + (pouring ? 0.01 : -0.002)));
    meter.update(rng.pick([1 / 60, 1 / 30, 1 / 120]), level, pouring);
    emit({ sec: 'boostmeter', n, state: [r(meter.state.pct), r(meter.state.fill), r(meter.state.pulse)] });
  }
}

// --- sight -----------------------------------------------------------------------------------
{
  const rng = makeRng(903);
  for (let n = 0; n < 800; n++) {
    const x = rng.range(-60, 60);
    const z = rng.range(-72, 72);
    const y = rng.pick([0, 0.55, 2, 6, 14, 25]);
    const bx = x + rng.range(-30, 30);
    const bz = z + rng.range(-30, 30);
    emit({ sec: 'sight', n, clear: sightlineClear(x, y, z), h: r(heightAt(x, z)), ground: groundLineClear(x, z, bx, bz, y) });
  }
  for (let i = 0; i <= GRID_I; i++) {
    for (let j = 0; j <= GRID_J; j++) {
      const c = cornerFor(i, j);
      const m = intersectionCentre(i, j);
      emit({ sec: 'sight', i, j, seen: cornerSeen(i, j), tap: onTapSite(i, j), corner: [r(c.x), r(c.z)], centre: [r(m.x), r(m.z)] });
    }
  }
  emit({ sec: 'sight', rating: [0, 1, 2, 3].map(ratingFor), gas: [0, 0.01, 0.3, 0.5, 1].map(gasPriceFor) });
}

// --- routes ----------------------------------------------------------------------------------
const LANE_IDS = net.lanes.map((l) => l.id).sort();
{
  const rng = makeRng(904);
  const some = (n) => Array.from({ length: n }, () => rng.pick(LANE_IDS));
  const junction = () => ({ i: rng.int(0, GRID_I), j: rng.int(0, GRID_J) });
  for (let c = 0; c < 480; c++) {
    if (c % 40 === 0) {
      const k = c / 40;
      route.setRoadworkLanes(k % 2 === 1 ? some(3) : []);
      route.setBlockedLanes(k % 4 >= 2 ? some(2) : []);
      route.setHazardLanes(k >= 4 ? some(3) : []);
      route.setStuntLanes(k % 3 === 2 ? some(2) : []);
      route.setBigAirRoute(k >= 8 ? 'classic' : null);
    }
    const from = { ...junction(), d: rng.int(0, 3) };
    const target = junction();
    const via = junction();
    const t2 = junction();
    const d2 = rng.int(0, 3);
    const a = junction();
    const alongX = rng.chance(0.5);
    const b = alongX ? { i: a.i < GRID_I ? a.i + 1 : a.i - 1, j: a.j } : { i: a.i, j: a.j < GRID_J ? a.j + 1 : a.j - 1 };
    const street = alongX ? { a: a.i < b.i ? a : b, b: a.i < b.i ? b : a } : { a: a.j < b.j ? a : b, b: a.j < b.j ? b : a };
    const found = route.findRoute(from, target);
    const carried = found ? route.carryOn(found, target, t2, from.d) : null;
    emit({
      sec: 'routes', c,
      // No search runs for a trip to the junction the car is already at, so that array has no cost.
      route: found, cost: r(found ? found.cost ?? 0 : null),
      service: route.findRoute(from, target, route.serviceLaneCost),
      onto: route.findRouteOnto(from, target, d2),
      via: route.findRouteVia(from, via, target),
      viaOnto: route.findRouteVia(from, via, target, { maxDetour: 2, onto: d2 }),
      along: route.findRouteAlong(from, street, target),
      chain: r(route.chainSeconds(from, [target, { ...via, onto: d2 }, t2])),
      carry: carried ? [...carried] : null, carryOnward: carried?.onward ?? null,
      secs: found ? r(route.estimateSeconds(found, from.d, from.j)) : null, turns: found ? route.countTurns(found, from.d) : null,
    });
  }
  route.setRoadworkLanes([]);
  route.setBlockedLanes([]);
  route.setHazardLanes([]);
  route.setStuntLanes([]);
  route.setBigAirRoute(null);
  emit({ sec: 'routes', all: route.allIntersections().map((p) => [p.i, p.j]), arched: LANE_IDS.filter((id) => route.isArchedDeck(net.laneById.get(id))) });
}

// --- path ------------------------------------------------------------------------------------
// main.js L2594, private there.
const TRIM_LOOK = 60;
function trimPathFrom(path, x, z, from) {
  let best = { d: Infinity, k: from, t: 0 };
  for (let k = from; k < Math.min(path.length - 1, from + TRIM_LOOK); k++) {
    const a = path[k];
    const b = path[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    const d = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
    if (d < best.d) best = { d, k, t };
  }
  const a = path[best.k];
  const b = path[best.k + 1] ?? a;
  const head = { x: a.x + (b.x - a.x) * best.t, z: a.z + (b.z - a.z) * best.t };
  return { at: best.k, path: [head, ...path.slice(best.k + 1)] };
}
const scene = new THREE.Scene();
const traffic = createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
{
  const rng = makeRng(905);
  const from3 = (f) => (f ? [f.i, f.j, f.d] : null);
  for (let frame = 0; frame <= 60 * 40; frame++) {
    if (frame % 40 === 0) {
      traffic.cars.forEach((car, c) => {
        const target = { i: rng.int(0, GRID_I), j: rng.int(0, GRID_J) };
        const t2 = { i: rng.int(0, GRID_I), j: rng.int(0, GRID_J) };
        const fraction = rng.next();
        const px = car.x + rng.range(-6, 6);
        const pz = car.z + rng.range(-6, 6);
        const origin = route.planOrigin(car);
        const found = route.findRoute(origin, target);
        const carried = found ? route.carryOn(found, target, t2, origin.d) : null;
        const ahead = [0, 1, 2, 3].map((k) => { const p = route.junctionAhead(car, k); return [p.i, p.j]; });
        const row = {
          sec: 'path', frame, c, origin: from3(origin), crossing: from3(route.crossingOrigin(car)), ahead,
          round: route.turnsRound(car, target), route: found,
        };
        for (const [tag, rt, onward] of [['band', carried, true], ['bare', found, false]]) {
          const path = routePath(car, rt, { onward });
          const pts = [...path];
          const near = nearestOnPath(pts, px, pz);
          const at = pointAlongPath(pts, fraction);
          const cut = pts.length ? trimPathFrom(pts, px, pz, Math.min(2, Math.max(0, pts.length - 2))) : null;
          row[tag] = {
            pts: pts.map((p) => [r(p.x), r(p.z), Boolean(p.stop)]), onward: Boolean(path.onward), stopAlong: r(path.stopAlong),
            near: near ? [r(near.dist), r(near.along), r(near.x), r(near.z), r(near.total)] : null,
            at: [r(at.x), r(at.z), r(at.along), r(at.total)],
            cut: cut ? [cut.at, cut.path.length, r(cut.path[0].x), r(cut.path[0].z)] : null,
            // The band's triangles at both widths (resting and grabbed): each vertex's point index,
            // its offset and its side.
            tris: BAND_HALF_WIDTHS.map((w) => bandTriangles(pts, w).flat().map((v) => [v.k, r(v.o.x), r(v.o.z), r(v.side), r(v.pinch)])),
          };
        }
        // The painted line down the same trip, bent to the corner its disc stands on.
        const bare = found ? routePath(car, found, { onward: false }) : [];
        const to = cornerFor(target.i, target.j);
        row.line = bare.length < 2 ? null : wigglePath(bendTo(bare, to, RING_R)).map((p) => [r(p.x), r(p.z), r(deckFacetAt(p.x, p.z))]);
        emit(row);
      });
    }
    traffic.update(1 / 60);
  }
}

// --- fares -----------------------------------------------------------------------------------
const DT = 1 / 30;
/**
 * Each scenario is a run of the fare system from scratch. `hop` is the seconds the scripted taxi
 * takes per block (0 parks it for good), `pick` which waiting rider it goes for (0 the oldest,
 * 1 the most urgent, 2 the newest), `bank` what the synthetic bank stop does ('off' none, 'ride'
 * the rider is only ever a rider, 'swap' the robbery takes their seat and the trace boards the
 * robber, 'force' the same with Story Monday's forced bank), `extras` the scripted pauses, credits,
 * charges, refusals, combos, holds, reserved corners and aimed drop-offs.
 */
const SCENARIOS = [
  { name: 'fri', run: 11, mode: 'story', shift: 150, target: 150, floor: 0, bank: 'off', hop: 0.9, pick: 0, seconds: 190 },
  { name: 'sat', run: 12, mode: 'story', shift: 150, target: 250, floor: 0.15, bank: 'ride', hop: 0.7, pick: 1, seconds: 190, extras: true },
  { name: 'sun', run: 13, mode: 'story', shift: 150, target: 300, floor: 0.3, bank: 'swap', santa: true, hop: 0.6, pick: 0, seconds: 190 },
  { name: 'mon', run: 14, mode: 'story', shift: 150, target: 400, floor: 0.4, bank: 'force', hop: 0.5, pick: 2, seconds: 190, extras: true },
  { name: 'mon-slow', run: 15, mode: 'story', shift: 150, target: 400, floor: 0.4, bank: 'force', hop: 2.2, pick: 0, seconds: 190 },
  { name: 'arcade', run: 21, mode: 'arcade', bank: 'off', hop: 0.6, pick: 1, seconds: 420, reset: true },
  { name: 'arcade-fast', run: 22, mode: 'arcade', bank: 'off', hop: 0.35, pick: 0, seconds: 420, extras: true },
  { name: 'arcade-slow', run: 23, mode: 'arcade', bank: 'off', hop: 1.8, pick: 2, seconds: 420, reset: true },
  { name: 'arcade-classic', run: 24, mode: 'race', bank: 'off', hop: 0.8, pick: 0, seconds: 300 },
  { name: 'idle', run: 31, mode: 'plain', bank: 'off', hop: 0, pick: 0, seconds: 260, reset: true },
  { name: 'endless', run: 32, mode: 'plain', bank: 'swap', hop: 0.7, pick: 1, seconds: 420, extras: true },
  { name: 'endless-slow', run: 33, mode: 'plain', bank: 'ride', hop: 1.6, pick: 0, seconds: 420, reset: true },
  { name: 'tapped', run: 34, mode: 'plain', bank: 'off', hop: 0.8, pick: 2, seconds: 240, unsteered: true },
  { name: 'shift-only', run: 35, mode: 'plain', shiftOption: 45, bank: 'off', hop: 0.8, pick: 0, seconds: 120, reset: true },
  { name: 'wrecked', run: 36, mode: 'plain', bank: 'off', hop: 0.8, pick: 0, seconds: 120, crashAt: 61, reset: true },
  { name: 'pinned', run: 37, mode: 'plain', bank: 'off', hop: 1.1, pick: 1, seconds: 200, fareSeconds: 22 },
  // The driver who dozes: `nap` is [period, awake] in seconds, and the taxi sits still for the rest
  // of each period. Clocks run out on the kerb and in the back seat, strikes accrue, runs end.
  { name: 'fri-nap', run: 41, mode: 'story', shift: 150, target: 150, floor: 0, bank: 'off', hop: 0.7, pick: 0, seconds: 190, nap: [50, 22] },
  { name: 'sat-nap', run: 42, mode: 'story', shift: 150, target: 250, floor: 0.15, bank: 'ride', hop: 0.7, pick: 2, seconds: 190, nap: [45, 20], extras: true },
  { name: 'arcade-nap', run: 43, mode: 'arcade', bank: 'off', hop: 0.5, pick: 1, seconds: 420, nap: [70, 30], reset: true },
  { name: 'arcade-nap2', run: 44, mode: 'arcade', bank: 'off', hop: 0.6, pick: 0, seconds: 420, nap: [40, 26], extras: true, reset: true },
  { name: 'classic-nap', run: 45, mode: 'race', bank: 'off', hop: 0.6, pick: 0, seconds: 420, nap: [60, 28], reset: true },
  { name: 'endless-nap', run: 46, mode: 'plain', bank: 'swap', hop: 0.6, pick: 0, seconds: 420, nap: [55, 25], reset: true },
  { name: 'bank-nap', run: 47, mode: 'plain', bank: 'ride', hop: 0.6, pick: 2, seconds: 420, nap: [80, 30], reset: true },
  { name: 'tapped-nap', run: 48, mode: 'plain', bank: 'off', hop: 0.6, pick: 1, seconds: 420, nap: [60, 26], unsteered: true, extras: true, reset: true },
  // Timed shifts, the default Arcade: `start` opens on that shift, and the garage has the taxi for two
  // seconds in every forty (`errand`).
  { name: 'timed', run: 51, mode: 'timed', bank: 'off', hop: 0.6, pick: 1, seconds: 420, reset: true },
  { name: 'timed-fast', run: 52, mode: 'timed', bank: 'off', hop: 0.3, pick: 0, seconds: 700, extras: true },
  { name: 'timed-slow', run: 53, mode: 'timed', bank: 'off', hop: 5.5, pick: 2, seconds: 420, reset: true },
  { name: 'timed-late', run: 54, mode: 'timed', start: 4, bank: 'off', hop: 2.4, pick: 0, seconds: 420, reset: true },
  { name: 'timed-nap', run: 55, mode: 'timed', bank: 'off', hop: 0.9, pick: 1, seconds: 420, nap: [40, 17], reset: true },
  // Special riders (game/specialriders.js): dealt off their own stream, then each kind forced. `move`:
  // every so many seconds a combo move lands (`moveLanded`) or the rider aboard is tipped (`tipAboard`).
  { name: 'special', run: 61, mode: 'timed', start: 6, bank: 'off', hop: 0.4, pick: 0, seconds: 700, move: 11, reset: true },
  { name: 'special-group', run: 62, mode: 'timed', special: 'group', bank: 'off', hop: 0.5, pick: 1, seconds: 420, reset: true },
  { name: 'special-thrill', run: 63, mode: 'timed', special: 'thrill', chromies: true, bank: 'off', hop: 0.6, pick: 0, seconds: 420, move: 13, reset: true },
  { name: 'special-smash', run: 66, mode: 'timed', special: 'thrill', bank: 'off', hop: 0.6, pick: 0, seconds: 420, move: 4, reset: true },
  { name: 'special-bored', run: 64, mode: 'timed', special: 'thrill', bank: 'off', hop: 0.9, pick: 2, seconds: 420, nap: [70, 60], reset: true },
  { name: 'special-celeb', run: 65, mode: 'timed', special: 'celeb', bank: 'off', hop: 0.8, pick: 0, seconds: 420, move: 9, reset: true },
  { name: 'special-crash', run: 66, mode: 'timed', special: 'group', bank: 'off', hop: 0.7, pick: 0, seconds: 120, crashAt: 47, reset: true },
  // The first shift on from the first frame (`begin`), its clock held full now and then (`rewind`).
  { name: 'timed-begin', run: 56, mode: 'timed', bank: 'off', hop: 0.7, pick: 0, seconds: 420, reset: true, begin: true },
  { name: 'crawl', run: 49, mode: 'plain', bank: 'force', hop: 4.5, pick: 0, seconds: 420, reset: true },
];
const BANK_JUNCTION = { i: 2, j: 1 };
const v3 = (p) => [r(p.x), r(p.y), r(p.z)];
const rot = (o) => [r(o.rotation.x), r(o.rotation.y), r(o.rotation.z)];
function slotView(slot) {
  const p = slot.passenger;
  const st = p.standing;
  const m = st.meshes;
  const d = slot.destination;
  const mk = slot.marker;
  return {
    index: slot.index, root: slot.root.visible,
    pass: { vis: p.group.visible, pos: v3(p.group.position), post: v3(p.postGroup.position), postScale: r(p.postGroup.scale.x) },
    fig: {
      pos: v3(st.group.position), rot: rot(st.group), scale: r(st.group.scale.x), chest: rot(m[0].parent),
      legL: rot(m[1]), legR: rot(m[2]), armL: rot(m[3]), armR: rot(m[4]), shinL: rot(m[5]), shinR: rot(m[6]), foreL: rot(m[7]), foreR: rot(m[8]),
      opacity: r(m[0].material.opacity), emissive: r(m[0].material.emissive.r), robber: m[9].visible, santa: m[14].visible,
      bag: m[24].visible ? 'suitcase' : m[25].visible ? 'duffel' : null, bagPivot: r(m[24].parent.rotation.x),
    },
    dest: {
      vis: d.group.visible, pos: v3(d.group.position), post: v3(d.postGroup.position),
      ringVis: d.ring.group.visible, ringScale: r(d.ring.group.scale.x), waypoint: d.ring.isWaypoint(),
    },
    marker: {
      vis: mk.group.visible, pos: v3(mk.group.position), meshVis: mk.mesh.visible, meshPos: v3(mk.mesh.position), meshScale: r(mk.mesh.scale.x),
      ringVis: mk.ring.visible, ringPos: v3(mk.ring.position), ringScale: r(mk.ring.scale.x),
      fill: r(mk.getFill()), kicking: mk.isKicking(), knocking: mk.isKnocking(), popping: mk.isPopping(), moving: mk.isTransferring(),
      bg: r(mk.getBackgrounded()), slices: mk.slicesLeft(), knocks: mk.knockCount(), vip: mk.isVip(), leaving: mk.ringLeaving(),
    },
    curse: { vis: slot.curse.group.visible, scale: r(slot.curse.group.scale.x), pos: v3(slot.curse.group.position) },
    ...specialView(slot),
  };
}
// The group's friends and the glyph, on a slot that has shown either (absent otherwise).
function specialView(slot) {
  const mk = slot.marker;
  const out = {};
  const friends = slot.passenger.postGroup.children.filter((o) => o.name === 'partyFriend');
  if (friends.length) {
    out.friends = friends.map((h) => {
      // The holder's place stays where the last party left it, so it only counts while shown.
      const g = h.children[0];
      const [chest, legL, legR, armL, armR] = ['chest', 'legL', 'legR', 'armL', 'armR'].map((n) => rot(g.getObjectByName(n)));
      return [h.visible, h.visible ? v3(h.position) : null, v3(g.position), rot(g), r(g.scale.x), chest, legL, legR, armL, armR];
    });
  }
  const g = mk.glyphMesh();
  if (g) out.glyph = [g.name.slice(6), v3(g.position), r(g.scale.x), [g.quaternion.x, g.quaternion.y, g.quaternion.z, g.quaternion.w].map(r), hex(g.material.color), r(g.material.emissiveIntensity)];
  return out;
}
const shown = (v) => v.pass.vis || v.dest.vis || v.marker.vis || v.marker.ringVis || v.curse.vis;
const spot = (s) => (s ? [s.i, s.j, s.onto ?? null] : null);
// A colour is a THREE.Color on the web and '#RRGGBB' in the port.
const hex = (c) => `#${new THREE.Color(c).getHexString().toUpperCase()}`;

const taxi = traffic.taxi;
// `placeCar` names the lane and how far along it; the pose is the traffic model's to derive on its
// next update, which this trace never runs. So the scripted taxi is posed here: `back` short of the
// junction's entry point, on the lane's own line, facing down it.
function poseTaxi(d, i, j, back) {
  // A lane shorter than `back` hands the car to the lane before it, and the driver would then take the
  // same hop for ever: it is the junction asked for that counts.
  placeCar(taxi, d, i, j, back);
  Object.assign(taxi, { d, i, j });
  const e = entryPoint(d, i, j);
  taxi.x = e.x - (isXAxis(d) ? dirSign(d) * back : 0);
  taxi.z = e.z - (isXAxis(d) ? 0 : dirSign(d) * back);
  taxi.yaw = dirYaw(d);
}
for (const sc of SCENARIOS) {
  diff.setMode('regular');
  diff.pinDifficulty(null);
  diff.setFloor(sc.floor ?? 0);
  const timed = sc.mode === 'timed';
  const arcade = sc.mode === 'arcade' || timed;
  const race = arcade || sc.mode === 'race';
  const waves = arcade ? wavesMod.createWaves({ timed, start: sc.start ?? 1 }) : null;
  let frame = 0;
  const combo = createComboMeter();
  let hp = 1;
  let swapReady = sc.bank === 'swap' || sc.bank === 'force';
  const reservedSpots = sc.extras ? [{ i: 1, j: 4 }, { i: 4, j: 5 }] : [];
  const fScene = new THREE.Scene();
  const fares = createFareSystem(makeRng(sc.run + 55), fScene, {
    reserved: () => reservedSpots,
    judgeRun: () => combo.judge(),
    rating: true,
    santaOn: () => Boolean(sc.santa),
    // The purple "!": on in the browser, and `questMark()` reads `window`, which node has not got.
    quest: () => true,
    shift: sc.shiftOption ?? null,
    bankOpen: () => sc.bank !== 'off',
    forceRob: () => sc.bank === 'force',
    forceBank: () => sc.bank === 'force',
    race: () => race,
    waves: () => waves,
    errand: () => timed && frame % 1200 < 60,
    taxiHealth: () => hp,
    beatRng: makeRng(sc.run + 57),
    luggageRng: makeRng(sc.run + 58),
    specialRng: makeRng(sc.run + 59),
    forceSpecial: sc.special ?? null,
    chromies: () => Boolean(sc.chromies),
  });
  if (sc.mode === 'story') fares.setShift(sc.shift, sc.target);
  fares.setSteered(!sc.unsteered);
  setFareSeconds(sc.fareSeconds ?? null);
  if (sc.bank !== 'off') {
    const c = intersectionCentre(BANK_JUNCTION.i, BANK_JUNCTION.j);
    fares.setBankStop({
      junction: BANK_JUNCTION, x: c.x - 8, z: c.z + 6, away: { x: 1, z: 0 },
      swapReady: () => swapReady, canOffer: () => true, tight: true,
    });
  }
  const seen = new Map();
  let hopT = 0;
  let held = null;
  let over = 0;
  let resets = 0;
  poseTaxi(0, 1, 1, 6);
  taxi.v = 0;
  const frames = Math.round(sc.seconds / DT);
  for (let n = 0; n < frames; n++) {
    const notes = [];
    frame = n;
    hp = 1 - 0.6 * ((n % 600) / 600);
    if (sc.begin) { waves.begin(); if (n % 3000 < 30) waves.rewind(); }
    if (sc.extras) {
      if (n % 200 === 50) {
        const got = combo.land(COMBO_KEYS[Math.floor(n / 200) % COMBO_KEYS.length], 1 + (Math.floor(n / 200) % 3));
        notes.push(['land', r(got.mult)]);
      }
      if (n % 900 === 450) notes.push(['damage', combo.damage()]);
      if (n === 300) fares.setPaused(true);
      if (n === 360) fares.setPaused(false);
      if (n === 500) fares.credit(40);
      if (n === 700) notes.push(['charge', r(fares.charge(25))]);
      if (n === 2500) notes.push(['charge', r(fares.charge(1e6))]);
      if (n % 250 === 125) notes.push(['refuse', fares.refuse(fares.waitingAll()[0])]);
      if (n === 400 || n === 2000) fares.aimNextDropoff([{ i: 0, j: 0 }, { i: GRID_I, j: GRID_J }]);
      if (n === 1000) fares.setHold(() => true);
      if (n === 1100) fares.setHold(null);
      if (n === 800) fares.undirect();
    }
    if (sc.move && n > 0 && n % Math.round(sc.move / DT) === 0) {
      const k = n / Math.round(sc.move / DT);
      const keys = sc.name === 'special-smash' ? ['drift', 'launch', 'smash', 'megaair', 'smash', 'smash']
        : ['drift', 'launch', 'uturn', 'megaair', 'smash'];
      const key = keys[k % keys.length];
      notes.push(['move', key, fares.moveLanded(key)]);
      if (k % 3 === 0) notes.push(['tip', r(fares.tipAboard(1.5))]);
    }
    if (sc.crashAt && n === Math.round(sc.crashAt / DT)) fares.crash();
    // The driver: which fare, then one step of the timetable toward its junction.
    let job = fares.carrying() ?? fares.directed();
    if (!job) {
      const all = fares.waitingAll();
      job = sc.pick === 1 ? fares.waiting() : sc.pick === 2 ? all.at(-1) : all[0];
      if (job && fares.concealed()) job = null;
    }
    if (job && !job.directed) notes.push(['direct', fares.markDirected(job, { pop: n % 2 === 0 })]);
    const asleep = sc.nap ? (n * DT) % sc.nap[0] >= sc.nap[1] : false;
    if (sc.hop > 0 && !asleep) {
      hopT += DT;
      let d = taxi.d;
      let at = { i: taxi.i, j: taxi.j };
      if (hopT >= sc.hop) {
        hopT -= sc.hop;
        const target = job?.target;
        if (target) {
          const from = route.planOrigin(taxi);
          const way = target.onto != null ? route.findRouteOnto(from, target, target.onto) : route.findRoute(from, target);
          if (way?.length) {
            const next = nextIntersection(way[0], taxi.i, taxi.j);
            if (next) {
              d = way[0];
              at = next;
            }
          }
        }
      }
      poseTaxi(d, at.i, at.j, Math.max(1, 14 - 13 * (hopT / sc.hop)));
      taxi.v = 13 / sc.hop;
    }
    const events = fares.update(DT, taxi);
    for (const e of events) {
      if (e.type === 'swapped') {
        const c = intersectionCentre(BANK_JUNCTION.i, BANK_JUNCTION.j);
        const robber = fares.spawnRobber(taxi, BANK_JUNCTION, { x: c.x - 8, z: c.z + 6 });
        notes.push(['robber', robber ? robber.slot.index : null]);
        // The next bank rider is only a rider, then the robbery is ready again: both branches.
        swapReady = false;
      }
      if (e.type === 'delivered' && e.fare.figure) held = e.fare.figure;
      if (e.type === 'delivered' && !e.fare.robber && (sc.bank === 'swap' || sc.bank === 'force')) swapReady = true;
    }
    if (held?.settled()) {
      notes.push(['released', r(held.x), r(held.z)]);
      held.release({ fade: n % 2 === 0 });
      held = null;
    }
    for (const f of fares.state.fares) seen.set(f.slot.index, f.slot);
    const s = fares.state;
    const full = events.length > 0 || notes.length > 0 || n % 5 === 0 || n < 240;
    const row = {
      sec: 'fares', name: sc.name, n,
      // A 'wave' event carries `{ wave }`, the new wave's number, where the others carry a fare.
      ev: events.map((e) => (e.type === 'wave' ? [e.type, null, e.fare.wave, null, null]
        : [e.type, e.fare ? e.fare.slot.index : null, null, e.fare ? r(e.fare.value) : null, e.fare?.basePay ?? null])),
      notes,
      state: [
        r(s.elapsed), r(s.money), s.delivered, s.strikes, r(s.shiftLeft), r(s.target), s.cleared ?? null, s.closing, r(s.lastSpawnAt),
        r(s.refillHold), s.gameOver, s.failTitle, s.failReason ?? null, s.failSpot ? [r(s.failSpot.x), r(s.failSpot.z)] : null, s.paused, s.bankRides,
      ],
      taxi: [r(taxi.x), r(taxi.z), taxi.i, taxi.j, taxi.d, r(taxi.yaw), r(taxi.v)],
    };
    if (full) {
      const idx = (f) => (f ? f.slot.index : null);
      row.fares = s.fares.map((f) => ({
        slot: f.slot.index, stage: f.stage, vip: Boolean(f.vip), bank: Boolean(f.bank), quest: Boolean(f.quest), santa: Boolean(f.santa),
        robber: Boolean(f.robber), clockless: Boolean(f.clockless), robberRoll: Boolean(f.robberRoll),
        target: spot(f.target), pickup: spot(f.pickup), dropoff: spot(f.dropoff), blocks: f.blocks,
        limit: r(f.limit), timeLeft: r(f.timeLeft), work: r(f.work), directed: Boolean(f.directed), value: r(f.value), mult: f.vipMultiplier,
        patience: r(f.patience), luggage: f.luggage ?? null, checkpoints: f.checkpoints ? f.checkpoints.map(spot) : null,
        beat: f.beat ? [f.beat.kind, r(f.beat.secs)] : null, beatSpent: Boolean(f.beatSpent), boarding: r(f.boarding),
        ridingFor: r(f.ridingFor ?? 0), side: f.boardingSide ?? null, color: hex(fares.colorOf(f)),
        special: f.special ? [f.special, f.party, f.thrill?.key ?? null, f.veiled, f.thrillDone, r(f.thrillLeft ?? 0), r(f.tip ?? 0)] : null,
      }));
      row.api = {
        carrying: idx(fares.carrying()), waiting: idx(fares.waiting()), all: fares.waitingAll().map(idx), concealed: fares.concealed(),
        robbing: fares.robbing(), directed: idx(fares.directed()), job: idx(fares.job()), focus: idx(fares.focus()),
        spots: fares.occupiedSpots().map(spot), odds: r(fares.robberOdds()),
        picks: [...new Set(fares.pickables().map((o) => `${o.userData.fareSlot}:${/^(fareD|d)estination$/.test(o.name) ? 'destination' : 'passenger'}`))],
      };
      row.combo = [r(combo.state.mult), combo.state.landed, r(combo.state.best)];
      row.waves = waves ? [waves.state.wave, waves.state.cleared, r(waves.state.heat), r(waves.state.holdUntil), waves.state.best, r(waves.state.shiftLeft), waves.state.last] : null;
      row.slots = [...seen.keys()].sort((p, q) => p - q).map((k) => slotView(seen.get(k))).filter(shown);
    }
    emit(row);
    if (s.gameOver) {
      over += 1;
      // Three seconds of the run-end (the bail plays out), then the next run on the same board.
      if (over === 90) {
        if (!sc.reset || resets >= 1) break;
        resets += 1;
        over = 0;
        held = null;
        fares.reset();
        combo.reset();
        poseTaxi(1, 3, 4, 6);
      }
    }
  }
}

writeFileSync(out, `${lines.join('\n')}\n`);
console.log(`${out}: ${lines.length} lines`);
