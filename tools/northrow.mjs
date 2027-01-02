/**
 * The row of lots past the north ring road (`northRow`, city/grid.js): its streets are in the network, traffic runs on all
 * of them without cars passing through each other in the junctions, and the taxi can be sent there and back.
 *
 *   node tools/northrow.mjs [runs] [seconds]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createTraffic } from '../src/sim/traffic.js';
import { NATIVE_CITY } from './nativecity.mjs';
import { nativeLayout } from './nativelayout.mjs';
import { GRID_I, GRID_J, edgeLots, halfRoadX, halfRoadZ, isCityConnected, lineX, lineZ, nearestJunction, northRow } from '../src/city/grid.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { findRoute } from '../src/game/route.js';
import { planLTrain } from '../src/game/ltrain.js';
import { streetAt } from '../src/game/streettap.js';

const runs = Number(process.argv[2] ?? 4);
const seconds = Number(process.argv[3] ?? 180);
let passed = 0;
let total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

nativeLayout(NATIVE_CITY);
const net = cityNetwork();
const row = net.lanes.filter((l) => l.edge.bare);
const north = (n) => n.gj < 0;
check('the row is in the network', northRow() === -1 && row.length === (GRID_I + GRID_I + 1) * 2 && row.every((l) => !l.degenerate),
  `${row.length} lanes`);
check('every junction reaches every other', isCityConnected());
const controlled = net.nodes.filter((n) => n.gj <= 0 && n.signal);
check('no lights or stop signs on it, or on the ring road it joins', controlled.length === 0, controlled.map((n) => n.id).join(' '));
const corners = [0, GRID_I].map((i) => net.nodeByGrid(i, 0));
check('the old corners give way to the road running through', corners.every((n) => n.streets[n.priorityStreet].arms.length === 2));

// Lanes on the asphalt between the lots, never over a kerb.
let over = 0;
for (const lane of row) {
  for (let s = 0; s <= lane.length; s += 0.5) {
    const p = lane.path.at(s);
    if (edgeLots().some((l) => p.x > l.x0 - 1 && p.x < l.x1 + 1 && p.z > l.z0 - 1 && p.z < l.z1 + 1)) over += 1;
  }
}
check('the lanes keep clear of the lots', over === 0, `${over} samples over one`);

let lost = 0;
for (let i = 0; i <= GRID_I; i++) {
  for (let k = 0; k <= GRID_I; k++) {
    for (let d = 0; d < 4; d++) {
      if (net.laneByGrid(d, i, 3) && !findRoute({ i, j: 3, d }, { i: k, j: -1 })) lost += 1;
      if (net.laneByGrid(d, i, -1) && !findRoute({ i, j: -1, d }, { i: k, j: GRID_J })) lost += 1;
    }
  }
}
check('the taxi can be routed there and back', lost === 0, `${lost} with no route`);
const back = streetAt(0, lineZ(-1));
const side = streetAt(lineX(1), (lineZ(0) + lineZ(-1)) / 2);
check('a tap on its streets is that street', back?.a.j === -1 && back?.b.j === -1 && side?.a.j === -1 && side?.b.j === 0
  && nearestJunction(lineX(2), lineZ(-1)).j === -1);

// The L's columns (game/ltrain.js) against the line down the middle of every lane and turn: half a car, and half a footing.
let nearest = Infinity;
const plan = planLTrain();
for (const a of plan?.columns ?? []) {
  const c = plan.world(a);
  for (const p of [...row, ...net.turns.filter((t) => t.legal && net.nodeById.get(t.node).gj <= 0)].map((o) => o.path)) {
    for (let s = 0; s <= p.length; s += 0.25) { const q = p.at(s); nearest = Math.min(nearest, Math.hypot(q.x - c.x, q.z - c.z)); }
  }
}
check('the L stands clear of the traffic', nearest > 1.5, `${nearest.toFixed(2)} from a lane's centre`);

// Two cars on one patch of road in a junction. Nothing but the taxi is collision-tested (sim/collisions.js), so a bad
// right of way is not a crash, it is one car driving through another. The ring road's other junctions are the yardstick.
const DT = 1 / 60;
const used = new Set();
const tally = { row: { hits: 0, turns: 0 }, rest: { hits: 0, turns: 0 } };
let stuck = 0;
let worst = 0;
let off = 0;
let visits = 0;
for (let r = 0; r < runs; r++) {
  nativeLayout(NATIVE_CITY);
  const traffic = createTraffic(makeRng(NATIVE_CITY + 44 + r * 101), new THREE.Scene(), 30);
  const still = new Map();
  const touching = new Set();
  const turning = new Set();
  for (let t = 0; t < seconds; t += DT) {
    traffic.update(DT, t);
    for (const car of traffic.cars) {
      if (car.lane.edge.bare) { used.add(car.lane.id); visits += DT; }
      if (Math.abs(car.x) > lineX(GRID_I) + halfRoadZ(GRID_I) || car.z < lineZ(-1) - halfRoadX(-1)) off += 1;
      const wait = car.v < 0.1 && car.j <= 0 ? (still.get(car) ?? 0) + DT : 0;
      still.set(car, wait);
      worst = Math.max(worst, wait);
      if (wait > 45) stuck += 1;
    }
    for (let a = 0; a < traffic.cars.length; a++) {
      const p = traffic.cars[a];
      const key = `${a}`;
      if (p.state !== 'turn') { turning.delete(key); continue; }
      const ring = p.j <= 0 || p.j === GRID_J || p.i === 0 || p.i === GRID_I;
      if (!ring) continue;
      const group = p.j <= 0 ? tally.row : tally.rest;
      if (!turning.has(key)) { turning.add(key); group.turns += 1; }
      for (let b = 0; b < traffic.cars.length; b++) {
        const q = traffic.cars[b];
        if (a === b || q.i !== p.i || q.j !== p.j || q.state !== 'turn' || b < a) continue;
        const pair = `${a}|${b}`;
        if (Math.hypot(p.x - q.x, p.z - q.z) < 1.5) {
          if (!touching.has(pair)) { touching.add(pair); group.hits += 1; }
        } else touching.delete(pair);
      }
    }
  }
}
const rate = (g) => (1000 * g.hits) / Math.max(1, g.turns);
check('cars drive every street of it', used.size === row.length, `${used.size} of ${row.length} lanes, ${(visits / (runs * seconds)).toFixed(1)} cars on it at a time`);
check('nobody leaves the road', off === 0, `${off} frames`);
check('nobody is stuck at its junctions', stuck === 0, `longest wait ${worst.toFixed(0)}s`);
check('no more cars through each other there than round the rest of the ring', rate(tally.row) <= rate(tally.rest) + 2,
  `${tally.row.hits} in ${tally.row.turns} crossings, against ${tally.rest.hits} in ${tally.rest.turns}`);

console.log(`\n${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
