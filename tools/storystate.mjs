/**
 * What the story events need to know about the standing city, for the native port (docs/native.md,
 * slice 5). Modelled on tools/simstate.mjs.
 *
 *   node tools/storystate.mjs [--seed 296] [--out native/RocketRides/Data/story.json]
 *
 * Builds the layout and the buildings headless and writes what the Swift modules read instead of
 * re-deriving it from mesh builders they do not port: where the bank stands and where its door is
 * (city/bank.js), and the constants each module takes from geometry. One key per module.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { writeFileSync } from 'node:fs';
import { stubDom } from './storytrace/_common.mjs';

stubDom();
const { makeRng } = await import('../src/util/rng.js');
const { createLayout } = await import('../src/city/layout.js');
const { planTrades } = await import('../src/city/blockswaps.js');
const { createBuildings } = await import('../src/city/buildings.js');
const { bankFrontage } = await import('../src/city/bank.js');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const seed = Number(arg('seed', NATIVE_CITY));
const out = arg('out', 'native/RocketRides/Data/story.json');

const layout = planTrades(createLayout(makeRng(seed)), seed);
const city = createBuildings(makeRng(seed + 22), layout);   // main.js L1175
createLayout(makeRng(seed));   // the builders are no purer than createLayout: put this city's network back

const state = { seed };

// --- the bank (game/robbery.js, game/bankjob.js): `city.bank`, without its dome's geometry ---------
{
  const { domeGeometry, ...site } = city.bank ?? {};
  state.bank = city.bank ? site : null;
  state.bankFrontage = city.bank ? bankFrontage(city.bank) : null;
}

// --- game/bankjob.js, game/policeheli.js (the scene set adds its keys here) -------------------------
{
  const THREE = await import('three');
  const grid = await import('../src/city/grid.js');
  const bankMod = await import('../src/city/bank.js');
  const taxiGeo = await import('../src/geometry/taxi.js');
  const { PALETTE } = await import('../src/palette.js');
  const { WEST_CLEAR_X } = await import('../src/city/westedge.js');
  const { planRun } = await import('../src/game/bankjob.js');
  const lin = (hex) => new THREE.Color(hex).toArray();
  // game/policeheli.js: the one constant it reads off the city (null: no west edge on this city).
  state.policeheli = { WEST_CLEAR_X: Number.isFinite(WEST_CLEAR_X) ? WEST_CLEAR_X : null };
  if (city.bank) {
    const site = city.bank;
    // game/robbery.js `nearestJunction(site.door)`: the junction the bank's door belongs to.
    let junction = { i: 0, j: 0 };
    let bestD = Infinity;
    for (let i = 0; i <= grid.GRID_I; i++) {
      for (let j = 0; j <= grid.GRID_J; j++) {
        const d = Math.abs(grid.lineX(i) - site.door.x) + Math.abs(grid.lineZ(j) - site.door.z);
        if (d < bestD) { bestD = d; junction = { i, j }; }
      }
    }
    const { home } = planRun(site, { x: 0, z: 0, yaw: 0 });
    // Where the trace stops the cab (tools/storytrace/scene.mjs): on the bank's street, level with
    // the bank rider (`atBankSteps` in game/fares.js), in the lane that runs to the junction
    // (`bankApproach`) and in the one that runs away from it; and round the corner on the cross
    // street, which only the drive-past trigger can reach. A lane's heading is `(cos yaw, -sin yaw)`
    // and traffic keeps right.
    const f = bankMod.bankFrontage(site);
    const lane = (px, pz, hx, hz, off) => ({ x: px - hz * off, z: pz + hx * off, yaw: Math.atan2(-hz, hx) });
    const cx = site.axis === 'x' ? grid.lineX(junction.i) : home.x;
    const cz = site.axis === 'x' ? home.z : grid.lineZ(junction.j);
    const offStreet = site.axis === 'x' ? grid.laneOffZ(junction.i) : grid.laneOffX(junction.j);
    const offCross = site.axis === 'x' ? grid.laneOffX(junction.j) : grid.laneOffZ(junction.i);
    const toJ = Math.sign((grid.lineX(junction.i) - home.x) * f.along.x + (grid.lineZ(junction.j) - home.z) * f.along.z) || 1;
    const hx = f.along.x * toJ;
    const hz = f.along.z * toJ;
    const jx = grid.lineX(junction.i);
    const jz = grid.lineZ(junction.j);
    state.bankjob = {
      ALARM_W: bankMod.ALARM_W, ALARM_H: bankMod.ALARM_H, ALARM_DEPTH: bankMod.ALARM_DEPTH,
      TAXI_TAILPIPE_HEIGHT: taxiGeo.TAXI_TAILPIPE_HEIGHT,
      // `taxiDoorPoint`'s car-local x of the rear door's middle (its flank is CAR_W / 2 * TAXI_SCALE).
      doorLocalX: taxiGeo.taxiDoorPoint({ x: 0, z: 0, yaw: 0 }, 1, 0).x,
      lampOn: lin(PALETTE.lightRed), lampOff: lin(PALETTE.sirenRedOff),
      junction,
      home,
      stops: {
        toward: lane(cx + hx * 1.5, cz + hz * 1.5, hx, hz, offStreet),
        away: lane(cx - hx * 2.5, cz - hz * 2.5, -hx, -hz, offStreet),
        round: lane(jx - f.out.x * 12, jz - f.out.z * 12, f.out.x, f.out.z, offCross),
      },
    };
  }
}

// --- game/race.js (the race set adds its keys here) -------------------------------------------------
{
  // The palette the racer's paint is animated from (the underglow's colour is scaled per frame), and
  // the sightline field of the buildings alone: what tools/storytrace/race.mjs builds headless with
  // `setCityOccluders(city.mesh, city.domeMesh)`, for the Swift trace to stand on the same one. The
  // game's own field (Data/fares.json, tools/farestate.mjs) has the props and the lots in it too.
  const { PALETTE } = await import('../src/palette.js');
  const { buildHeightField } = await import('../src/game/sightline.js');
  const { SKYLINE_CEILING } = await import('../src/city/buildings.js');
  const f = buildHeightField(city.mesh, ...(city.domeMesh ? [city.domeMesh] : []));
  state.race = {
    racerGlow: PALETTE.racerGlow, waypoint: PALETTE.waypoint, ceiling: SKYLINE_CEILING,
    field: { x0: f.x0, z0: f.z0, nx: f.nx, nz: f.nz, cell: f.cell, heights: Buffer.from(f.heights.buffer, f.heights.byteOffset, f.heights.byteLength).toString('base64') },
  };
}

// --- game/cashtrail.js and the other effects (the effects set adds its keys here) -------------------

writeFileSync(out, JSON.stringify(state));
console.log(`${out}: ${Object.keys(state).join(', ')}, ${(JSON.stringify(state).length / 1024).toFixed(1)} KB`);
