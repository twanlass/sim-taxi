/**
 * The city as the simulation sees it, for the native port (docs/native.md, slice 2).
 *
 *   node tools/simstate.mjs [--seed 296] [--out native/RocketRides/Data/sim.json]
 *
 * Builds the layout headless (`createLayout`, as tools/signals.mjs does) and writes what the Swift
 * simulation reads instead of regenerating it: the grid's state (closed segments, arterial lines,
 * the river row and its crossings) and the baked road network, every node, edge, lane and turn with
 * its references written as ids and its curve as the curve's own parameters. The network stands
 * still for the whole run, so it is baked like the city's meshes (the playbook's first rule).
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import { makeRng } from '../src/util/rng.js';
import { nativeLayout } from './nativelayout.mjs';
import { cityNetwork } from '../src/city/roadnet.js';
import {
  GRID_I, GRID_J, isSegmentClosed, isArterialX, isArterialZ, riverRow, PITCH, ROAD_W, LANE,
  isYJunction, isParkwayMid, isCornerBent, isBentSegment, bendNode, nodeX, nodeZ, layBy, northRow, northReach,
} from '../src/city/grid.js';
import { planShore } from '../src/city/sandbar.js';
import { fogLineOf } from '../src/city/blockswaps.js';
import * as river from '../src/city/river.js';
import * as THREE from 'three';
import {
  createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W, CABIN_X, CABIN_TOP,
} from '../src/sim/traffic.js';
import { wheelAnchors } from '../src/geometry/wheels.js';
import { bumperAt } from '../src/geometry/bumpers.js';
import { sirenBaseAnchor } from '../src/geometry/lights.js';
import { PALETTE } from '../src/palette.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const out = arg('out', 'native/RocketRides/Data/sim.json');

nativeLayout(seed);
const net = cityNetwork();

// References become ids; curves become their parameters.
const refs = new Map();
for (const kind of ['nodes', 'edges', 'lanes', 'turns']) for (const o of net[kind]) refs.set(o, o.id);
const curve = (c) => {
  switch (c.kind) {
    case 'line': { const p0 = c.at(0); const u = c.tangentAt(0); return { kind: 'line', p0, u, length: c.length }; }
    case 'arc': return { kind: 'arc', centre: c.centre, radius: c.radius, startAngle: c.startAngle, sweep: c.sweep };
    case 'bezier': return { kind: 'bezier', p0: c.p0, p1: c.p1, p2: c.p2 };
    case 'cubic': return { kind: 'cubic', p0: c.p0, p1: c.p1, p2: c.p2, p3: c.p3 };
    default: throw new Error(`curve kind ${c.kind}`);
  }
};
const plain = (v, depth = 0) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : (v > 0 ? 1e308 : -1e308);
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'function') return undefined;
  if (refs.has(v)) return refs.get(v);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, plain(x, depth + 1)]));
  if (v instanceof Set) return [...v].map((x) => plain(x, depth + 1));
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  if (typeof v === 'object') {
    if (typeof v.at === 'function' && v.kind) return curve(v);
    if (depth > 6) return undefined;
    const o = {};
    for (const [k, x] of Object.entries(v)) { const p = plain(x, depth + 1); if (p !== undefined) o[k] = p; }
    return o;
  }
  return undefined;
};
const own = (o) => {
  const r = {};
  for (const [k, v] of Object.entries(o)) { const p = plain(v); if (p !== undefined) r[k] = p; }
  return r;
};

const closed = [];
for (let i = 0; i <= GRID_I; i++) for (let j = northRow(); j <= GRID_J; j++) for (let d = 0; d < 4; d++) {
  if (isSegmentClosed(i, j, d)) closed.push([i, j, d]);
}
const arterialX = []; const arterialZ = [];
for (let j = 0; j <= GRID_J; j++) if (isArterialX(j)) arterialX.push(j);
for (let i = 0; i <= GRID_I; i++) if (isArterialZ(i)) arterialZ.push(i);

// The vehicles' rig: where each instanced part sits on its car (sim/traffic.js `writeAmbient`,
// `writeLight`), read off the meshes a headless createTraffic builds, and the paint they wear.
const scene = new THREE.Scene();
createTraffic(makeRng(seed + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
const v3 = (v) => [v.x, v.y, v.z];
const pods = {};
scene.traverse((o) => {
  if (!o.isInstancedMesh || !o.userData.podAnchors) return;
  pods[o.name] = {
    anchors: o.userData.podAnchors.map(v3),
    shapes: o.userData.podShapes?.map(v3) ?? null,
    quats: o.userData.podQuats?.map((q) => [q.x, q.y, q.z, q.w]) ?? null,
  };
});
const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const rig = {
  roadY: 0.04,
  front: wheelAnchors(CAR_LEN, CAR_W).filter((a) => a.front).map((a) => [a.x, a.y, a.z]),
  truckFront: wheelAnchors(TRUCK_LEN, TRUCK_W).filter((a) => a.front).map((a) => [a.x, a.y, a.z]),
  bumpers: [1, -1].map((end) => v3(bumperAt(CAR_LEN, end, new THREE.Vector3()))),
  truckBumpers: [1, -1].map((end) => v3(bumperAt(TRUCK_LEN, end, new THREE.Vector3()))),
  sirenHousing: v3(sirenBaseAnchor(CABIN_X, CABIN_TOP)),
  pods,
  carBody: PALETTE.carBody.map(linear),
  policeBody: linear(PALETTE.policeBody),
  // The stop bars' paint (sim/traffic.js `barMesh`): green, yellow, red.
  barColors: [PALETTE.lightGreen, PALETTE.lightYellow, PALETTE.lightRed].map(linear),
};
const layout = nativeLayout(seed);   // createTraffic is no more pure than createLayout: put this city's network back

// The Y and the V (city/yjunction.js, `setBends` in city/grid.js): the junctions that stand off their
// lattice points, the streets that are arcs, and what each asks of the code that thinks in squares.
const bends = { nodes: [], arms: [], pinless: [], forks: [], tight: [], mouths: layout.bends.flatMap((b) => b.mouths) };
for (let i = 0; i <= GRID_I; i++) for (let j = 0; j <= GRID_J; j++) {
  if (isYJunction(i, j)) bends.nodes.push({ i, j, x: nodeX(i, j), z: nodeZ(i, j), mid: isParkwayMid(i, j) });
  if (isCornerBent(i, j)) bends.pinless.push([i, j]);
  if (bendNode(i, j)?.fork) bends.forks.push([i, j]);
  if (bendNode(i, j)?.tight) bends.tight.push([i, j, ...bendNode(i, j).tight]);
  for (let d = 0; d < 4; d++) if (isBentSegment(i, j, d)) bends.arms.push([i, j, d]);
}

const state = {
  seed, GRID_I, GRID_J, PITCH, ROAD_W, LANE,
  rig,
  closed, arterialX, arterialZ, bends, riverRow: riverRow(), northRow: northRow(), northReach: northReach(),
  // What a hand put at the edge of the map (city/blockswaps.js): the river's bend as city/sandbar.js worked it out,
  // the loading bay, and the loop of points the fog of war and the wall behind it keep to.
  riverBend: planShore()?.bend ? { ...own(planShore().bend), tables: undefined } : null,
  layBy: layBy(), fogLine: fogLineOf(seed) ?? null,
  crossings: Array.from({ length: GRID_I + 1 }, (_, i) => river.riverCrossing(i)),
  net: {
    signal: plain(net.signal),
    nodes: net.nodes.map(own), edges: net.edges.map(own), lanes: net.lanes.map(own), turns: net.turns.map(own),
    chains: plain(net.chains),
  },
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${state.net.nodes.length} nodes, ${state.net.lanes.length} lanes, ${state.net.turns.length} turns, ` +
  `${closed.length} closed segment ends, ${(JSON.stringify(state).length / 1024).toFixed(0)} KB`);
