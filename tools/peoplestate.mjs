/**
 * Where the park's people play, for the native port (docs/native.md).
 *
 *   node tools/peoplestate.mjs [--seed 296] [--out native/RocketRides/Data/people.json]
 *
 * Builds the city headless as tools/scatter.mjs does and writes what the Swift side of
 * game/hoopers.js, game/boombox.js, game/skaters.js and game/ducks.js reads instead of planning it
 * again: the court, the boom box's spot, the skatepark and the pond, as plain numbers. The plans
 * come out of `createProps`, which needs the built city (the statue, the benches, the pond), so
 * they are baked like the road network rather than ported. The heights the Swift constants repeat
 * are written too, so its loader can check it still agrees with the web.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { planTrades } from '../src/city/blockswaps.js';
import { createGround } from '../src/city/ground.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { COURT_TOP_Y, RIM_R, RIM_Y, BOOMBOX_D, BOOMBOX_W } from '../src/city/blacktop.js';
import * as skatepark from '../src/city/skatepark.js';
import { POND_WATER_Y } from '../src/city/pond.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

/** The city's props, built headless the way main.js builds them (the same seed offsets). */
export function buildProps(seed) {
  const layout = planTrades(createLayout(makeRng(seed)), seed);
  createGround(makeRng(seed + 11), layout);
  createBuildings(makeRng(seed + 22), layout);
  return { layout, props: createProps(makeRng(seed + 33), layout) };
}

/** A plan with its functions and its back-references dropped. */
const plain = (v, depth = 0) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'function' || depth > 4) return undefined;
  if (Array.isArray(v)) return v.map((x) => plain(x, depth + 1));
  const o = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'plot' || k === 'court' || k === 'mesh') continue;
    const p = plain(x, depth + 1);
    if (p !== undefined) o[k] = p;
  }
  return o;
};

export function peopleState(seed) {
  const { props } = buildProps(seed);
  const { court, boombox, pond } = props;
  const park = props.skatepark;
  return {
    seed,
    constants: {
      COURT_TOP_Y, RIM_R, RIM_Y, BOOMBOX_D, BOOMBOX_W, POND_WATER_Y,
      SKATE_TOP_Y: skatepark.SKATE_TOP_Y, LIP_H: skatepark.LIP_H, TRANS_RUN: skatepark.TRANS_RUN,
      TRANS_R: skatepark.TRANS_R, RAIL_H: skatepark.RAIL_H, RAIL_R: skatepark.RAIL_R,
      RAIL_HALF: skatepark.RAIL_HALF, BOX_H: skatepark.BOX_H, BOX_TOP_HALF: skatepark.BOX_TOP_HALF,
      BOX_KICK: skatepark.BOX_KICK,
    },
    court: court ? plain(court) : null,
    boombox: boombox ? { ...plain(boombox), court: { x: boombox.court.x, z: boombox.court.z } } : null,
    skatepark: park ? plain(park) : null,
    pond: pond ? plain(pond) : null,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const seed = Number(arg('seed', NATIVE_CITY));
  const out = arg('out', 'native/RocketRides/Data/people.json');
  const state = peopleState(seed);
  // What the neighbors keep off comes from the running game (tools/neighborsstate.mjs): kept as it was.
  if (existsSync(out)) state.neighbors = JSON.parse(readFileSync(out, 'utf8')).neighbors;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(state));
  console.log(`${out}: court ${state.court ? `${state.court.len}x${state.court.wid} at ${state.court.x},${state.court.z}` : 'none'}, ` +
    `skatepark ${state.skatepark ? `${state.skatepark.len}x${state.skatepark.wid} at ${state.skatepark.x},${state.skatepark.z}` : 'none'}, ` +
    `boombox ${state.boombox ? 'yes' : 'none'}, pond ${state.pond ? state.pond.shape ?? 'yes' : 'none'}`);
}
