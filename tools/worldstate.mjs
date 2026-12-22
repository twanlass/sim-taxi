/**
 * What the moving world derives from the one city the native app ships, for the Swift port to check
 * itself against and to take its few paint values from (docs/native.md, slice 5).
 *
 *   node tools/worldstate.mjs [--seed 71624] [--out native/RocketRides/Data/world.json]
 *
 * Modelled on tools/simstate.mjs. The Swift side ports the planning itself (the drawbridge's span and
 * lanes, the boats' river, `planLTrain`), since all of it needs only the grid and the network that
 * `sim.json` already carries; this file is the web's own answers to the same questions, so
 * `WorldState.verify()` (Game/WorldState.swift) can refuse to run against a city, a flag or a web
 * commit it no longer matches. The colours are the ones the web swaps on a material at run time,
 * which the kit can only bake one of.
 */
import './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import * as grid from '../src/city/grid.js';
import * as river from '../src/city/river.js';
import { PALETTE } from '../src/palette.js';
import { createDrawbridge, OPEN_SECONDS } from '../src/game/drawbridge.js';
import { createLTrain, LTRAIN_DIMENSIONS } from '../src/game/ltrain.js';
import { EDGE_FADE } from '../src/city/ground.js';
import { EDGE_FOG } from '../src/game/edgefog.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { MAILBOX_HALF, CART_HALF } from '../src/geometry/streetprops.js';
import { readFileSync } from 'node:fs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', '71624'));
const out = arg('out', 'native/RocketRides/Data/world.json');

const layout = createLayout(makeRng(seed));
const scene = new THREE.Scene();
const drawbridge = createDrawbridge(scene, makeRng(seed + 66), { stunt: true });
const ltrain = createLTrain(scene, makeRng(1), { lights: true, intro: false });
const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const drawLine = river.drawbridgeLine();


// The street props (game/streetprops.js). Where they stand is `planStreetProps`, which only puts one
// where the camera can see the kerb (the sightline field, built from the city's meshes) and clear of
// the rain's lamps and the donut shop's cars: none of which exists headless. So the plan is read back
// off the real game's bake instead: the kit holds each prop's holder where the browser planned it,
// carts first then mailboxes (the planner's own order), and each is matched here to the kerb spot it
// came from, which gives its exact coordinates, its lane and its block. The spots are the planner's
// candidates before the two tests that need the built city (the same geometry tests, restated).
function streetPropPlan(kitPath) {
  const SWIPE_S = 4.2; const PAVE_IN = 0.5; const MIN_LANE = 11.5;
  const b = readFileSync(kitPath);
  const kit = JSON.parse(b.subarray(12, 12 + b.readUInt32LE(8)).toString('utf8'));
  const root = kit.nodes.findIndex((n) => n.name === 'streetProps');
  if (root < 0) throw new Error('worldstate: the kit has no streetProps group');
  const holders = kit.nodes.filter((n) => n.parent === root && n.type === 'Group');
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
  const COUNTS = { cart: 1, mailbox: 2 };
  const kinds = [...Array(COUNTS.cart).fill('cart'), ...Array(COUNTS.mailbox).fill('mailbox')];
  return holders.map((h, k) => {
    const spot = spots.find((s) => Math.abs(s.x - h.position[0]) < 1e-3 && Math.abs(s.z - h.position[2]) < 1e-3);
    if (!spot) throw new Error(`worldstate: no kerb spot under the kit's street prop at ${h.position}`);
    return { kind: kinds[k], ...spot };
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
  streetProps: { plan: streetPropPlan(kitPath), halves: { mailbox: MAILBOX_HALF, cart: CART_HALF } },
  ltrain: {
    route: ltrain.plan.route, line: ltrain.plan.line, x: ltrain.plan.x, z: ltrain.plan.z,
    from: ltrain.plan.from, to: ltrain.plan.to, columns: ltrain.plan.columns, laneOff: ltrain.plan.laneOff,
    runTime: ltrain.runTime, fadeLift: LTRAIN_DIMENSIONS.FADE_LIFT, railTop: LTRAIN_DIMENSIONS.RAIL_TOP,
  },
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: drawbridge on line ${drawLine} (${state.drawbridge.laneIds.join(', ')}), `
  + `${state.river.spans.length} bridges, the L on ${state.ltrain.route} line ${state.ltrain.line} with ${state.ltrain.columns.length} bents`);
