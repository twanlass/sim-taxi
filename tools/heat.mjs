/**
 * The robbery's heat chase, measured: how long it takes to lose the police (game/robbery.js,
 * HEAT_COOL / HEAT_RISE / SIGHT_RANGE), over staged getaways with the city standing.
 *
 *   node tools/heat.mjs [chases per row, default 8] [across|zigzag|circle]
 *
 * Three ways to drive it. "across" follows one route over town; "zigzag" turns at nearly every
 * junction; "circle" laps one block, which must not be a way out. Each off the pill and with a full
 * tank burned from the start and the pill's regen after it (BOOST_FLOOR_FRACTION, game/boost.js),
 * or on the pill throughout ("all"), which is Joystick mode's bottomless tank.
 * About a minute a drive; run the three side by side.
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createTraffic, placeCar } from '../src/sim/traffic.js';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { GRID_I, GRID_J, isCityConnected } from '../src/city/grid.js';
import { setCityOccluders } from '../src/game/sightline.js';
import { createFareSystem } from '../src/game/fares.js';
import { createRobbery } from '../src/game/robbery.js';
import { findRoute, planOrigin } from '../src/game/route.js';
import { BOOST_DURATION } from '../src/game/boost.js';

const DT = 1 / 60;
const LIMIT = 60;
const clamp = (v, max) => Math.max(0, Math.min(max, v));

const go = (taxi, target) => {
  const route = findRoute(planOrigin(taxi), target);
  if (route?.length) { taxi.route = route; taxi.routeConsumed = false; }
};
const DRIVES = {
  across: () => (taxi) => {
    if (!taxi.route?.length) go(taxi, { i: taxi.i > GRID_I / 2 ? 0 : GRID_I, j: taxi.j > GRID_J / 2 ? 0 : GRID_J });
  },
  zigzag: (rng) => (taxi) => {
    if (!taxi.route?.length) {
      go(taxi, { i: clamp(taxi.i + rng.pick([-1, 1]), GRID_I), j: clamp(taxi.j + rng.pick([-1, 1]), GRID_J) });
    }
  },
  circle: () => {
    let corners = null;
    let k = 0;
    return (taxi) => {
      if (taxi.route?.length) return;
      corners ??= (() => {
        const i = Math.min(taxi.i, GRID_I - 1);
        const j = Math.min(taxi.j, GRID_J - 1);
        return [{ i, j }, { i: i + 1, j }, { i: i + 1, j: j + 1 }, { i, j: j + 1 }];
      })();
      go(taxi, corners[k++ % 4]);
    };
  },
};

/** One staged getaway. Null on a city with no bank, or one the taxi could not be placed on. */
export function heatRun(seed, drive, tank, limit = LIMIT) {
  const layout = createLayout(makeRng(seed));
  if (!isCityConnected()) return null;
  const city = createBuildings(makeRng(seed + 22), layout);
  if (!city.bank) return null;
  setCityOccluders(city.mesh, createProps(makeRng(seed + 33), layout).mesh);
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(seed + 44), scene, 10, 18);
  const fares = createFareSystem(makeRng(seed + 55), scene);
  traffic.warmup(3);
  const { taxi } = traffic;
  const robbery = createRobbery({ site: city.bank, taxi, fares, traffic, trigger: 'fare' });
  const J = robbery.junction;
  if (![0, 1, 2, 3].some((d) => placeCar(taxi, d, J.i, J.j, 8))) return null;
  taxi.route = [];
  if (!robbery.force()) return null;
  const steer = DRIVES[drive](makeRng(seed + 7));
  const robber = fares.carrying();
  let seen = 0;
  let t = 0;
  let peak = 1;
  let low = 1;
  for (; t < limit && robber.hot; t += DT) {
    steer(taxi);
    taxi.boost = t < tank || (tank === BOOST_DURATION && (t % 9) < 3.75);
    traffic.update(DT);
    robbery.update(DT);
    fares.update(DT, taxi);
    if (robbery.state.seen) seen += DT;
    low = Math.min(low, robber.heat);
    peak = Math.max(peak, robber.heat);
  }
  return { lost: !robber.hot, t, seen: seen / t, low, peak, robber, taxi, fares };
}

if (process.argv[1]?.endsWith('heat.mjs')) {
  const n = Number(process.argv[2] ?? 8);
  console.log('drive   tank   lost    median  p90   in sight');
  for (const drive of process.argv[3] ? [process.argv[3]] : Object.keys(DRIVES)) {
    for (const tank of [0, BOOST_DURATION, Infinity]) {
      const runs = [];
      for (let s = 1; runs.length < n && s < n * 6; s++) {
        const r = heatRun(s * 71, drive, tank);
        if (r) runs.push(r);
      }
      const ts = runs.map((r) => (r.lost ? r.t : Infinity)).sort((a, b) => a - b);
      const at = (q) => { const v = ts[Math.floor(q * (ts.length - 1))]; return v === Infinity ? '  >60' : v.toFixed(1).padStart(5); };
      const sight = runs.reduce((a, r) => a + r.seen, 0) / runs.length;
      console.log(`${drive.padEnd(7)} ${(tank === Infinity ? 'all' : `${tank}s`).padStart(4)}  ${runs.filter((r) => r.lost).length}/${runs.length}   ${at(0.5)}  ${at(0.9)}   ${(sight * 100).toFixed(0)}%`);
    }
  }
}
