/**
 * What the opening vignette, the side errands and the in-world markers need to know about the
 * standing city, for the native port (docs/native.md). Modelled on tools/simstate.mjs, which bakes
 * the road network the same way: Swift reads these numbers instead of re-deriving them from mesh
 * builders it does not port.
 *
 *   node tools/openingstate.mjs [--seed 296] [--out native/RocketRides/Data/opening.json]
 *
 * Headless (node, no browser). What it writes:
 *
 * - `garage`: `garage.site` (city/garage.js `garageSite`), the door curtain's rest positions and its
 *   lintel (`setDoor` is a clamp over them), the exit lamp's and the neon sign's numbers.
 * - `burger`, `gas`: each lot's `site`, its drive-through path as the chain's own curves.
 * - `foodPickups`, `parkBlocks`: what `createParcelSystem` is handed and what its spot filter asks.
 * - `title`: where the title's words stand in this city (game/titlespots.js), for a wide and a tall screen.
 * - `letters`: the streets and bridges the letter hunt's letters may stand in (game/letterhunt.js), and its word's outlines.
 * - `consts`: the constants the ported modules import from geometry and camera files.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { planTrades } from '../src/city/blockswaps.js';
import { GRID_I, GRID_J, isParkBlock } from '../src/city/grid.js';
import { KERB_H } from '../src/city/ground.js';
import { createGarage, PAVEMENT_Y, APRON_Y as GARAGE_APRON_Y, CUT_SWAY_RATE, DEPOT_SPIN } from '../src/city/garage.js';
import { burgerSite, APRON_Y } from '../src/city/burgerjoint.js';
import { gasStationSite } from '../src/city/gasstation.js';
import { roadsideKind } from '../src/city/roadside.js';
import { createBuildings } from '../src/city/buildings.js';
import { TAXI_TAILPIPE_BACK, TAXI_DECK_Y } from '../src/geometry/taxi.js';
import { CARGO_CENTRE_Y, CARGO_DECK_SCALE, CARGO_SCALE, CARGO_KINDS } from '../src/geometry/cargo.js';
import { PAD_R } from '../src/geometry/parcelpad.js';
import { RING_Y } from '../src/geometry/targetring.js';
import { PIE_SLICES } from '../src/geometry/diamond.js';
import { RIGHT, UP, VIEW_DIR, VIEW_UP, MARKER_OUTLINE_PX } from '../src/game/camera.js';
import { PARCEL_COLOR } from '../src/game/urgency.js';
import { PALETTE } from '../src/palette.js';
import { planTitleWords } from '../src/game/titlespots.js';
import { titleCity } from './titlecity.mjs';
import { HUNT_WORD, letterBridges, letterStreets } from '../src/game/letterhunt.js';
import { LOGO_GLYPHS } from '../src/game/logoglyphs.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const out = arg('out', 'native/RocketRides/Data/opening.json');

const layout = planTrades(createLayout(makeRng(seed)), seed);

const curve = (c) => {
  switch (c.kind) {
    case 'line': { const p0 = c.at(0); const u = c.tangentAt(0); return { kind: 'line', p0, u, length: c.length }; }
    case 'arc': return { kind: 'arc', centre: c.centre, radius: c.radius, startAngle: c.startAngle, sweep: c.sweep };
    default: throw new Error(`curve kind ${c.kind}`);
  }
};
// A site, with its chained path written as the chain's curves (city/burgerjoint.js `chainCurves`).
const plainSite = (site) => {
  if (!site) return null;
  const o = {};
  for (const [k, v] of Object.entries(site)) {
    if (k === 'path') o.path = v ? { total: v.total, curves: v.curves.map(curve) } : null;
    // The gas station's lane the other way (`site.reverse`) is a path and its numbers, like the site.
    else if (k === 'reverse') o.reverse = plainSite(v);
    else if (typeof v !== 'function') o[k] = v;
  }
  return o;
};

// --- The garage: main.js L1335, the default options ------------------------------------------------
const garage = layout.garageBlock
  ? createGarage(layout.garageBlock, makeRng(seed + 99), {
    sign: 'cutout', trim: true, flames: true, driveway: 'paved', exitLamp: true,
  })
  : null;
let garageOut = null;
if (garage) {
  const rest = Array.from(garage.curtain.geometry.attributes.position.array);
  // The lintel the curtain winds away at: no vertex of a fully open door is above it.
  garage.setDoor(1);
  const head = Math.max(...Array.from(garage.curtain.geometry.attributes.position.array).filter((_, i) => i % 3 === 1));
  garage.setDoor(0);
  const neonGeo = garage.neon?.geometry ?? null;
  garageOut = {
    site: plainSite(garage.site),
    door: { rest, head, index: garage.curtain.geometry.index ? Array.from(garage.curtain.geometry.index.array) : null },
    // The sign as it stands before the first `update`: the sway's phase is `rand * 2π`.
    signYaw: garage.signPivot.rotation.y,
    rand: garage.entryObject.rand,
    neon: neonGeo
      ? { lap: Array.from(neonGeo.userData.lap), color: [...new (garage.neon.material.color.constructor)(PALETTE.depotNeon).toArray()] }
      : null,
    hub: garage.hub,
  };
}

const burger = layout.burgerBlock ? burgerSite(layout.burgerBlock) : null;
const gas = layout.roadsideBlock && roadsideKind(seed) === 'gas' ? gasStationSite(layout.roadsideBlock) : null;

// The donut shop's corner is the towers' to say (city/buildings.js); building them replaces nothing
// the sites above read, but `createLayout` is not pure, so the layout is rebuilt afterwards.
const city = createBuildings(makeRng(seed + 22), layout);
const donutPickup = city.donut?.pickup ?? null;
createLayout(makeRng(seed));

const parkBlocks = [];
for (let bi = 0; bi < GRID_I; bi++) for (let bj = 0; bj < GRID_J; bj++) if (isParkBlock(bi, bj)) parkBlocks.push([bi, bj]);

// The phone on its side, which the Apple TV shares, and the phone upright. The app has no ramp trucks.
const titleAt = titleCity(seed, { rampTrucks: false });
const title = Object.fromEntries([['wide', 874 / 402], ['tall', 402 / 874]].map(([shape, aspect]) => {
  const plan = planTitleWords({ ...titleAt, aspect });
  if (!plan) throw new Error(`no room for the title's words, ${shape}`);
  return [shape, { lanes: plan.lanes, words: plan.words.map(({ key, axis, x, z, cap, depth, length }) => ({ key, axis, x, z, cap, depth, length })) }];
}));
// The parked ramp truck counts here: the event is played in the street, and the title is not.
const huntAt = titleCity(seed);
const letters = { streets: letterStreets({ clear: huntAt.clearTrack, blocked: huntAt.blocked }), bridges: letterBridges(),
  glyphs: Object.fromEntries([...HUNT_WORD].map((ch) => [ch, LOGO_GLYPHS[ch]])) };
if (!letters.streets.length) throw new Error('no street for the letter hunt');
createLayout(makeRng(seed));

const v3 = (v) => [v.x, v.y, v.z];
const state = {
  seed,
  garage: garageOut,
  burger: plainSite(burger),
  gas: gas?.path ? plainSite(gas) : null,
  roadside: roadsideKind(seed),
  foodPickups: {
    food: burger ? { i: burger.bi + 1, j: burger.bj + 1 } : null,
    donut: donutPickup,
  },
  parkBlocks,
  title,
  letters,
  consts: {
    KERB_H, PAVEMENT_Y, GARAGE_APRON_Y, APRON_Y, CUT_SWAY_RATE, DEPOT_SPIN,
    TAXI_TAILPIPE_BACK, TAXI_DECK_Y,
    CARGO_CENTRE_Y, CARGO_DECK_SCALE, CARGO_SCALE, CARGO_KINDS,
    PAD_R, RING_Y, PIE_SLICES, MARKER_OUTLINE_PX,
    RIGHT: v3(RIGHT), UP: v3(UP), VIEW_DIR: v3(VIEW_DIR), VIEW_UP: v3(VIEW_UP),
  },
  palette: {
    parcel: PARCEL_COLOR, routeLine: PALETTE.routeLine, racerBody: PALETTE.racerBody,
    taxiBody: PALETTE.taxiBody, taxiTrim: PALETTE.taxiTrim, depotNeon: PALETTE.depotNeon,
  },
};

// Read it back: every number finite, the paths the lengths they claim.
const walk = (v, path) => {
  if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`non-finite at ${path}`);
  if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
};
walk(state, 'opening');
for (const lot of [state.burger, state.gas]) {
  if (!lot) continue;
  const total = lot.path.curves.reduce((sum, c) => sum + (c.kind === 'line' ? c.length : Math.abs(c.sweep) * c.radius), 0);
  if (Math.abs(total - lot.path.total) > 1e-9) throw new Error('a lot path does not add up to its total');
}
writeFileSync(out, JSON.stringify(state));
console.log(`${out}: garage ${garageOut ? `door ${garageOut.door.rest.length / 3} verts, neon ${garageOut.neon?.lap.length ?? 0}` : 'none'}, `
  + `burger ${burger ? 'yes' : 'no'}, ${state.roadside}${state.gas ? ' (pump lane)' : ''}, ${parkBlocks.length} park blocks`);
