/**
 * What the moving world derives from the one city the native app ships, for the Swift port to check
 * itself against and to take its few paint values from (docs/native.md, slice 5).
 *
 *   node tools/worldstate.mjs [--seed 296] [--out native/RocketRides/Data/world.json]
 *
 * Modelled on tools/simstate.mjs. The Swift side ports the planning itself (the drawbridge's span and
 * lanes, the boats' river, `planLTrain`), since all of it needs only the grid and the network that
 * `sim.json` already carries; this file is the web's own answers to the same questions, so
 * `WorldState.verify()` (Game/WorldState.swift) can refuse to run against a city, a flag or a web
 * commit it no longer matches. The colours are the ones the web swaps on a material at run time,
 * which the kit can only bake one of.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { nativeLayout } from './nativelayout.mjs';
import * as grid from '../src/city/grid.js';
import * as river from '../src/city/river.js';
import { PALETTE } from '../src/palette.js';
import { createDrawbridge, OPEN_SECONDS } from '../src/game/drawbridge.js';
import { createLTrain, LTRAIN_DIMENSIONS } from '../src/game/ltrain.js';
import { EDGE_FADE } from '../src/city/ground.js';
import { EDGE_FOG } from '../src/game/edgefog.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { MAILBOX_HALF, CART_HALF, CAFE_HALF, SANDWICH_HALF, NEWSBOX_HALF, BENCH_HALF } from '../src/geometry/streetprops.js';
import { planSquareProps } from '../src/game/streetprops.js';
import { createProps } from '../src/city/props.js';
import { createBuildings } from '../src/city/buildings.js';
import { planFences } from '../src/city/fences.js';
import { STREET_KINDS, createPlacedProps, placedPlan } from '../src/city/placedprops.js';
import { placedPropsOf } from '../src/city/blockswaps.js';
import { readFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const out = arg('out', 'native/RocketRides/Data/world.json');

const layout = nativeLayout(seed);
const scene = new THREE.Scene();
const drawbridge = createDrawbridge(scene, makeRng(seed + 66), { stunt: true });
const ltrain = createLTrain(scene, makeRng(1), { lights: true, intro: false });
const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const drawLine = river.drawbridgeLine();


const readKit = (path) => {
  const b = readFileSync(path);
  return JSON.parse(b.subarray(12, 12 + b.readUInt32LE(8)).toString('utf8'));
};

/** Every kerb spot `planStreetProps` has to choose from, before the two tests that need the built city. */
function kerbSpots() {
  const SWIPE_S = 4.2; const PAVE_IN = 0.5; const MIN_LANE = 11.5;
  const spots = [];
  for (const lane of cityNetwork().lanes) {
    if (!lane.path || lane.path.kind !== 'line' || lane.edge.oneway || lane.length < MIN_LANE) continue;
    if (lane.path.tangentAt(0).z < 0.999) continue;
    const kerb = lane.edge.halfWidth - lane.edge.laneOffset;
    const p = lane.path.at(SWIPE_S);
    const x = p.x - (kerb + PAVE_IN);
    const block = [...layout].find((k) => k.bounds && x > k.bounds.x0 && x < k.bounds.x1 && p.z > k.bounds.z0 && p.z < k.bounds.z1);
    if (!block || (block.type !== 'built' && block.type !== 'park')) continue;
    if (Math.abs(block.bounds.x1 - (x + PAVE_IN)) > 0.05) continue;
    spots.push({ x, z: p.z, lane: lane.id, s: SWIPE_S, kerb, type: block.type, bounds: { x0: block.bounds.x0, x1: block.bounds.x1, z0: block.bounds.z0, z1: block.bounds.z1 } });
  }
  return spots;
}

// The street props (game/streetprops.js). Where they stand is `planStreetProps`, which only puts one
// where the camera can see the kerb (the sightline field, built from the city's meshes) and clear of
// the rain's lamps and the donut shop's cars: none of which exists headless. So the plan is read back
// off the real game's bake instead: the kit holds each prop's holder where the browser planned it,
// carts first then mailboxes (the planner's own order), and each is matched here to the kerb spot it
// came from, which gives its exact coordinates, its lane and its block. The spots are the planner's
// candidates before the two tests that need the built city (the same geometry tests, restated).
function streetPropPlan(kitPath) {
  const kit = readKit(kitPath);
  const root = kit.nodes.findIndex((n) => n.name === 'streetProps');
  if (root < 0) throw new Error('worldstate: the kit has no streetProps group');
  // The square's (`planSquareProps`) stand after the kerb's and need no built city: straight off the plan,
  // with the ground under what they spray as the arc of kerb it stops at.
  const square = layout.bends.flatMap((b) => (b.furniture ?? []).map((p) => ({
    kind: p.kind, x: p.x, z: p.z,
    paved: { alongX: b.alongX, x: grid.lineX(b.i), z: grid.lineZ(b.j), f: grid.dirSign(b.stem),
      r: b.radius + grid.HALF_ROAD, slideW: b.slideW, slideV: b.slideV },
  })));
  if (square.length !== planSquareProps(layout).length) throw new Error('worldstate: the square is not the plan');
  const all = kit.nodes.filter((n) => n.parent === root && n.type === 'Group');
  const spots = kerbSpots();
  // A hand may have taken some of them away (`PLACED_PROPS`, city/blockswaps.js), and then they are not in the kit.
  const placed = createPlacedProps(seed);
  const { gone } = placedPropsOf(seed);
  const KERBSIDE = 3 - gone.filter(([kind, x, z]) => (kind === 'cart' || kind === 'mailbox')
    && spots.some((s) => Math.hypot(s.x - x, s.z - z) < 0.05)).length;   // `COUNTS` in game/streetprops.js, all of them
  const holders = all.slice(0, KERBSIDE);
  const squareNow = square.filter((p) => !placed.took(p.kind, p.x, p.z));
  squareNow.forEach((p, k) => {
    const h = all[KERBSIDE + k];
    if (h?.name !== `streetprop-${p.kind}` || Math.abs(h.position[0] - p.x) > 1e-3 || Math.abs(h.position[2] - p.z) > 1e-3) {
      throw new Error(`worldstate: the kit's ${h?.name} is not the square's ${p.kind} ${k}`);
    }
  });
  // Then the riverwalk's (city/riverwalk.js), which needs the sightline field too, and last the parks' benches
  // (`planParkBenches`), which stand where the parks put them. What each is told of the ground is what its
  // `floor` asks: the bank, or its own park and the pond in it.
  const parks = createProps(makeRng(seed + 33), layout);
  if (parks.pond?.shape !== 'rink') throw new Error('worldstate: the pond is not the rounded rectangle the app knows');
  const pond = Object.fromEntries(['x', 'z', 'hx', 'hz', 'rc'].map((k) => [k, parks.pond[k]]));
  let benches = 0;
  // What a hand put down comes after all of them, in its own order: off the rows, and the kit has to agree.
  const rows = placed.add.filter(([kind]) => STREET_KINDS.includes(kind));
  const ends = all.length - rows.length;
  const rest = all.slice(KERBSIDE + squareNow.length, ends).map((h) => {
    const [x, , z] = h.position;
    const [, qy, , qw] = kit.nodes.find((n) => n.parent === kit.nodes.indexOf(h)).quaternion;
    const kind = h.name.replace('streetprop-', '');
    const bench = kind === 'bench' ? parks.benches.find((o) => Math.abs(o.x - x) < 1e-3 && Math.abs(o.z - z) < 1e-3) : null;
    if (bench) benches += 1;
    const b = bench?.area.bounds;
    return { kind, x: bench?.x ?? x, z: bench?.z ?? z, turn: bench?.yaw ?? 2 * Math.atan2(qy, qw),
      floor: b ? { park: { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 }, pond } : {} };
  });
  const standing = parks.benches.filter((b) => !placed.took('bench', b.x, b.z)).length;
  if (benches !== standing) throw new Error(`worldstate: the kit stands ${benches} of the parks' ${standing} benches`);
  const put = rows.map((row, k) => {
    const { kind, x, z, turn } = placedPlan(row);
    const h = all[ends + k];
    if (h?.name !== `streetprop-${kind}` || Math.hypot(h.position[0] - x, h.position[2] - z) > 1e-3) {
      throw new Error(`worldstate: the kit's ${h?.name} is not the ${kind} put down at ${x}, ${z}`);
    }
    // The ground round it: its own block's pavement, the square's, or the riverwalk's (`{}`).
    const b = [...layout].find((o) => o.bounds && x > o.bounds.x0 && x < o.bounds.x1 && z > o.bounds.z0 && z < o.bounds.z1)?.bounds;
    const on = b ? -1 : planSquareProps(layout).findIndex((p) => p.paved(x, z));
    if (on >= 0) return { kind, x, z, turn, paved: square[on].paved };
    return { kind, x, z, turn, floor: b ? { park: { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 }, pond } : {} };
  });
  return [...holders.map((h) => {
    const spot = spots.find((s) => Math.abs(s.x - h.position[0]) < 1e-3 && Math.abs(s.z - h.position[2]) < 1e-3);
    if (!spot) throw new Error(`worldstate: no kerb spot under the kit's street prop at ${h.position}`);
    return { kind: h.name.replace('streetprop-', ''), ...spot };
  }), ...squareNow, ...rest, ...put];
}

/** The hydrants (game/hydrants.js), off the kit's holders for the same reason: `yaw` is the way out to the road. */
function hydrantPlan(kitPath) {
  const kit = readKit(kitPath);
  const root = kit.nodes.findIndex((n) => n.name === 'hydrants');
  if (root < 0) throw new Error('worldstate: the kit has no hydrants');
  return kit.nodes.flatMap((n, k) => {
    if (n.parent !== root || n.name !== 'hydrant') return [];
    const [, qy, , qw] = kit.nodes.find((c) => c.parent === k).quaternion;
    const yaw = 2 * Math.atan2(qy, qw);
    return [{ x: n.position[0], z: n.position[2], nx: Math.round(Math.cos(yaw)), nz: -Math.round(Math.sin(yaw)) }];
  });
}
const kitPath = arg('kit', 'native/RocketRides/Data/kit.bin');

const state = {
  seed,
  // The flags the port assumes (Game/WorldGrid.swift): the small city's defaults.
  flags: {
    bigCity: grid.BIG_CITY, harbor: grid.HARBOR, westEdge: grid.WEST_EDGE, ltrainNS: grid.LTRAIN_NS, ltrainWest: grid.LTRAIN_WEST,
    edgeFog: EDGE_FOG,
  },
  river: {
    drawLine,
    span: river.bridgeSpan(drawLine),
    edges: river.waterEdges(),
    spans: river.bridgeLines().map(river.bridgeSpan).map((s) => [s.cx - s.outer, s.cx + s.outer]),
    coast: [grid.coastWest(), grid.coastEast(), grid.coastNorth(), grid.coastSouth()],
    edgeFade: EDGE_FADE,
    waterY: [-80, 0, 80].map((x) => river.waterHeightAt(x)),
    medianRuns: grid.medianRuns().map((r) => ({ axis: r.axis, line: r.line, k: r.k, from: r.from, to: r.to })),
  },
  drawbridge: {
    laneIds: drawbridge.laneIds,
    arms: drawbridge.arms,
    leafLen: drawbridge.stunt.leafLen,
    openSeconds: OPEN_SECONDS,
    lampOn: linear(PALETTE.lightYellow),
    lampOff: linear(PALETTE.gateLampOff),
  },
  boats: { wake: linear(PALETTE.wake) },
  streetProps: { plan: streetPropPlan(kitPath), halves: {
    mailbox: MAILBOX_HALF, cart: CART_HALF, cafe: CAFE_HALF, sandwich: SANDWICH_HALF, newsbox: NEWSBOX_HALF, bench: BENCH_HALF } },
  hydrants: hydrantPlan(kitPath),
  // The wooden fences (city/fences.js) need nothing a headless city lacks.
  fences: createPlacedProps(seed).settle(['fence'], planFences(layout, createProps(makeRng(seed + 33), layout), createBuildings(makeRng(seed + 22), layout).mesh))
    .map(({ row, ...f }) => f),
  ltrain: {
    route: ltrain.plan.route, line: ltrain.plan.line, x: ltrain.plan.x, z: ltrain.plan.z,
    from: ltrain.plan.from, to: ltrain.plan.to, columns: ltrain.plan.columns, laneOff: ltrain.plan.laneOff,
    runTime: ltrain.runTime, fadeLift: LTRAIN_DIMENSIONS.FADE_LIFT, railTop: LTRAIN_DIMENSIONS.RAIL_TOP,
  },
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: drawbridge on line ${drawLine} (${state.drawbridge.laneIds.join(', ')}), `
  + `${state.river.spans.length} bridges, the L on ${state.ltrain.route} line ${state.ltrain.line} with ${state.ltrain.columns.length} bents`);
