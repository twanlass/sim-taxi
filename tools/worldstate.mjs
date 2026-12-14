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

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', '71624'));
const out = arg('out', 'native/RocketRides/Data/world.json');

createLayout(makeRng(seed));
const scene = new THREE.Scene();
const drawbridge = createDrawbridge(scene, makeRng(seed + 66), { stunt: true });
const ltrain = createLTrain(scene, makeRng(1), { lights: true, intro: false });
const linear = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const drawLine = river.drawbridgeLine();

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
  ltrain: {
    route: ltrain.plan.route, line: ltrain.plan.line, x: ltrain.plan.x, z: ltrain.plan.z,
    from: ltrain.plan.from, to: ltrain.plan.to, columns: ltrain.plan.columns, laneOff: ltrain.plan.laneOff,
    runTime: ltrain.runTime, fadeLift: LTRAIN_DIMENSIONS.FADE_LIFT, railTop: LTRAIN_DIMENSIONS.RAIL_TOP,
  },
};
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: drawbridge on line ${drawLine} (${state.drawbridge.laneIds.join(', ')}), `
  + `${state.river.spans.length} bridges, the L on ${state.ltrain.route} line ${state.ltrain.line} with ${state.ltrain.columns.length} bents`);
