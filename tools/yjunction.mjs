/**
 * The Y intersection (src/city/yjunction.js), headless: that a city has one, that it is a Y, and that
 * everything which drives, stands or taps on it agrees about where it is.
 *
 *   node tools/yjunction.mjs [cities]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { yJunction, YJ_RADIUS, YJ_SHIFT } from '../src/city/yjunction.js';
import {
  GRID_I, GRID_J, HALF_ROAD, PITCH, isCityConnected, isYJunction, legalExits, nextIntersection,
} from '../src/city/grid.js';
import { createTraffic, placeCar } from '../src/sim/traffic.js';
import { cornerSeen, createFareSystem } from '../src/game/fares.js';
import { streetAt } from '../src/game/streettap.js';
import { createRobbery } from '../src/game/robbery.js';
import { findRoute, planOrigin } from '../src/game/route.js';
import { createFreeDrive, FREE_TUNING } from '../src/game/freedrive.js';
import { RIGHT, UP, VIEW_DIR } from '../src/game/camera.js';

const CITIES = Number(process.argv[2] ?? 120);
const STEP = 1 / 60;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (process.env.Y_V) console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name} — ${detail}`);
  if (ok) passed += 1;
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};
const deg = (r) => (r * 180) / Math.PI;

// --- How often, and never at the city's expense -------------------------------------------------
const kinds = { park: null, plaza: null };
let found = 0;
let cutOff = 0;
for (let seed = 1; seed <= CITIES; seed++) {
  const layout = createLayout(makeRng(seed));
  const y = layout.yJunction;
  if (!y) continue;
  found += 1;
  if (!isCityConnected()) cutOff += 1;
  kinds[y.plaza ? 'plaza' : 'park'] ??= seed;
}
// 73% over 400 seeds. An unpinned game rerolls until it gets one (main.js), so this only has to be often.
check('most cities have a Y', found > CITIES * 0.6, `${found} of ${CITIES}`);
check('and none of them is cut off by it', cutOff === 0, `${cutOff}`);
check('both kinds turn up: against a park, and with a plaza', kinds.park && kinds.plaza, JSON.stringify(kinds));

// --- One of each kind, driven --------------------------------------------------------------------
for (const [kind, seed] of Object.entries(kinds)) {
  const layout = createLayout(makeRng(seed));
  const buildings = createBuildings(makeRng(seed + 22), layout);
  const y = yJunction();
  const net = cityNetwork();
  const is = (name) => `${kind} Y (seed ${seed}): ${name}`;
  const node = [...net.nodeById.values()].find((n) => isYJunction(n.gi, n.gj));
  const into = net.lanes.filter((l) => l.to === node.id && !l.degenerate);
  const outOf = net.lanes.filter((l) => l.from === node.id && !l.degenerate);

  // Three arms, evenly spread.
  // Read at the junction's own centre: the lanes stop short of it, with the last of the bend to go.
  const headings = net.edges.filter((e) => e.a === node.id || e.b === node.id).map((e) => {
    const t = e.curve.tangentAt(e.a === node.id ? 0 : e.curve.length);
    return e.a === node.id ? Math.atan2(t.z, t.x) : Math.atan2(-t.z, -t.x);
  }).sort((a, b) => a - b);
  const gaps = headings.map((h, k) => deg(((headings[(k + 1) % 3] - h) + 2 * Math.PI) % (2 * Math.PI)));
  check(is('three arms, 120° apart'), into.length === 3 && gaps.every((g) => Math.abs(g - 120) < 0.1),
    gaps.map((g) => g.toFixed(1)).join(' / '));
  check(is('a light with a phase per arm'), node.signal?.phases.length === 3, `${node.signal?.phases.length}`);

  // Every way through it, driven by the traffic model, waiting out its red.
  let ran = 0;
  let stuck = 0;
  let reds = 0;
  let widest = 0;
  for (const lane of into) {
    const d = net.dirOfLane(lane);
    for (const out of legalExits(d, y.i, y.j)) {
      const traffic = createTraffic(makeRng(seed + 5), new THREE.Scene(), 1);
      const { taxi } = traffic;
      placeCar(taxi, d, y.i, y.j, lane.length - 0.5);
      taxi.route = [out]; taxi.parked = false; taxi.v = 0;
      const to = nextIntersection(out, y.i, y.j);
      const turn = lane.exits.map((id) => net.turnById.get(id)).find((t) => net.dirOfLane(net.laneById.get(t.outLane)) === out);
      const path = [lane.path, turn.path, net.laneById.get(turn.outLane).path];
      const dense = path.flatMap((p) => Array.from({ length: Math.ceil(p.length / 0.1) + 1 }, (_, k) => p.at(Math.min(p.length, k * 0.1))));
      let there = false;
      for (let t = 0; t < 40 && !there; t += STEP) {
        traffic.update(STEP);
        there = taxi.i === to.i && taxi.j === to.j && taxi.state === 'drive' && taxi.d === out;
        let off = Infinity;
        for (const p of dense) off = Math.min(off, Math.hypot(p.x - taxi.x, p.z - taxi.z));
        widest = Math.max(widest, off);
      }
      ran += 1;
      if (!there) stuck += 1;
      reds += traffic.stats.violations + traffic.stats.routeDesync;
    }
  }
  check(is('all six ways through are driven'), ran === 6 && stuck === 0, `${ran - stuck} of ${ran}`);
  check(is('with no red run and no route lost'), reds === 0, `${reds}`);
  check(is('along the lanes it is drawn with'), widest < 0.3, `worst ${widest.toFixed(2)} off`);

  // Nothing stands in the road. Walls below head height, against the arms and the stem.
  const centre = (x, z) => {
    const { u, v } = y.toLocal(x, z);
    if (Math.abs(u) > PITCH - HALF_ROAD || v > PITCH || v < -PITCH) return Infinity;
    return Math.min(Math.abs(Math.hypot(PITCH - Math.abs(u), v - y.curve(0) - (YJ_RADIUS - YJ_SHIFT)) - YJ_RADIUS),
      v > YJ_SHIFT ? Math.abs(u) : Infinity);
  };
  const pos = buildings.mesh.geometry.attributes.position;
  let inRoad = 0;
  let near = Infinity;
  for (let k = 0; k < pos.count; k++) {
    if (pos.getY(k) > 2) continue;
    const c = centre(pos.getX(k), pos.getZ(k));
    near = Math.min(near, c);
    if (c < HALF_ROAD) inRoad += 1;
  }
  check(is('no building stands over the kerb'), inRoad === 0 && near < HALF_ROAD + 3,
    `${inRoad} vertices in the road, nearest wall ${near.toFixed(2)} off the centreline`);

  // Nobody waits at it, and a tap on any of its arms names that arm.
  check(is('no rider is ever sent to it'), !cornerSeen(y.i, y.j) || !boardUses(y, seed), '');
  let misnamed = 0;
  let taps = 0;
  for (const lane of [...into, ...outOf]) {
    const a = net.nodeById.get(lane.from);
    const b = net.nodeById.get(lane.to);
    for (const t of [0.35, 0.5, 0.65]) {
      const p = lane.path.at(lane.length * t);
      const n = lane.path.tangentAt(lane.length * t);
      for (const off of [-HALF_ROAD / 2, 0, HALF_ROAD / 2]) {
        const st = streetAt(p.x - n.z * off, p.z + n.x * off);
        const ends = [[a, b], [b, a]].some(([p0, p1]) => st && st.a.i === p0.gi && st.a.j === p0.gj && st.b.i === p1.gi && st.b.j === p1.gj);
        taps += 1;
        if (!ends) misnamed += 1;
      }
    }
  }
  check(is('a tap on an arm names that arm'), misnamed === 0, `${misnamed} of ${taps}`);

  // A getaway driven back and forth through it: the police throw roadblocks there like anywhere else,
  // in the box that is drawn and not the one the grid had, and nobody is left stuck behind one.
  let blocked = 0;
  let farthest = 0;
  let longestStop = 0;
  let crossings = 0;
  const bank = buildings.bank;
  for (let k = 0; bank && k < 10; k++) {
    const scene = new THREE.Scene();
    const chase = createTraffic(makeRng(seed + 300 + k * 17), scene, 18, 30);
    const fares = createFareSystem(makeRng(seed + 55), scene);
    chase.warmup(3);
    fares.state.delivered = 5;
    const robbery = createRobbery({ site: bank, taxi: chase.taxi, fares, traffic: chase });
    const car = chase.taxi;
    car.x = bank.door.x;
    car.z = bank.door.z;
    for (let f = 0; f < 3; f++) robbery.update(STEP);
    const ends = [y.ends.neg, y.ends.pos, y.ends.foot];
    let leg = 0;
    let still = 0;
    let inside = false;
    const held = new Set();
    for (let f = 0; f < 60 * 40 && robbery.state.active; f++) {
      if (!car.route?.length) {
        leg += 1;
        car.route = [...(findRoute(planOrigin(car), ends[leg % 3]) ?? [])];
        car.routeConsumed = false;
      }
      chase.update(STEP);
      robbery.update(STEP);
      still = car.v < 0.1 ? still + STEP : 0;
      longestStop = Math.max(longestStop, still);
      const near = Math.hypot(car.x - node.x, car.z - node.z) < HALF_ROAD;
      if (near && !inside) crossings += 1;
      inside = near;
      for (const cop of chase.policeCars) {
        if (cop.crashed || cop.partnerOf || !(cop.roadblock > 0) || !cop.blocking || !isYJunction(cop.i, cop.j)) continue;
        if (cop.v > 0.05) continue;
        held.add(cop);
        farthest = Math.max(farthest, Math.hypot(cop.x - node.x, cop.z - node.z));
      }
    }
    blocked += held.size;
  }
  // Each arm has 3.7s of green in the 16s cycle and a roadblock holds for 4, so one can cost a whole
  // green: a wait of two reds, 24s at the worst seen. Past two cycles it is stuck and not waiting. The
  // share of a getaway spent stopped is the plain grid's (42% against 43, 33 against 36).
  check(is('a getaway gets through it'), crossings > 0 && longestStop < 2 * node.signal.cycle,
    `${crossings} crossings in 10 getaways, longest stop ${longestStop.toFixed(1)}s`);
  check(is('a roadblock thrown there stands in the drawn junction'), farthest < HALF_ROAD + 2,
    `${blocked} held there, worst ${farthest.toFixed(2)} from its centre`);

  // Joystick driving: the corridor is the drawn kerb, and with the thumb off the stick the car goes
  // round the bend in its lane instead of into the kerb.
  const toScreen = (dx, dz) => {
    const v = new THREE.Vector3(dx, 0, dz);
    return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y };
  };
  const traffic = createTraffic(makeRng(seed + 6), new THREE.Scene(), 1);
  const { taxi } = traffic;
  const free = createFreeDrive({
    tune: { ...FREE_TUNING, gasPedal: 0 }, taxi, toScreen, live: () => true, stick: () => null, net,
  });
  free.update(STEP);
  let wrongSide = 0;
  let edgePoints = 0;
  for (const n of [0, 1]) {
    for (const p of y.lowerOutline(n)) {
      const { u, v } = y.toLocal(p.x, p.z);
      if (Math.abs(Math.abs(u) - PITCH / 2) > 3 || v > y.curve(u, -HALF_ROAD) + 0.5) continue;
      const road = y.toWorld(u, v - 0.05);
      const kerb = y.toWorld(u, v + 0.05);
      edgePoints += 1;
      if (!free.collider.onRoad(road.x, road.z) || free.collider.onRoad(kerb.x, kerb.z)) wrongSide += 1;
    }
  }
  check(is('the corridor\'s edge is the drawn kerb'), edgePoints > 8 && wrongSide === 0, `${wrongSide} of ${edgePoints} points out by more than 0.05`);
  let astray = 0;
  for (const lane of net.lanes.filter((l) => l.path.kind !== 'line' && !l.degenerate && [l.from, l.to].includes(node.id))) {
    const p = lane.path.at(0.2);
    const t = lane.path.tangentAt(0.2);
    free.place(p.x, p.z, Math.atan2(-t.z, t.x));
    taxi.v = 7;
    for (let s = 0; s < lane.length - 2; s += Math.max(0.01, taxi.v * STEP)) {
      free.update(STEP);
      let off = Infinity;
      for (let q = 0; q <= lane.length; q += 0.1) {
        const r = lane.path.at(q);
        off = Math.min(off, Math.hypot(r.x - taxi.x, r.z - taxi.z));
      }
      astray = Math.max(astray, off);
    }
  }
  check(is('hands off the stick, the car follows the bend'), astray < 0.8, `worst ${astray.toFixed(2)} off its lane`);
}

/** Does a minute of a live board ever put a rider or a drop-off at the Y? */
function boardUses(y, seed) {
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 7), scene, 1);
  const fares = createFareSystem(makeRng(seed + 8), scene, {});
  for (let k = 0; k < 60 * 240; k++) {
    fares.update(STEP, traffic.taxi);
    for (const f of fares.state.fares) {
      if ([f.pickup, f.dropoff].some((at) => at && at.i === y.i && at.j === y.j)) return true;
    }
  }
  return false;
}

console.log(`${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
