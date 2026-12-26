/**
 * The bridge jumps in free driving (`planJump` in sim/traffic.js): drives a taxi off the drawbridge's
 * leaf at a spread of speeds and leaf angles, and off an arch at a spread of kick speeds, and prints
 * how high it got, how far past the far bank it came down and what speed it had left.
 *
 *   node tools/bridgejump.mjs [classic]
 */
import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { createLayout } from '../src/city/layout.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { createTraffic, setBridgeStunt, setBridgeAir, boostCruise, airborneHeight } from '../src/sim/traffic.js';
import { createFreeDrive } from '../src/game/freedrive.js';
import { createDrawbridge, LIFT_ANGLE as BRIDGE_LIFT_ANGLE } from '../src/game/drawbridge.js';
import { deckHeightAt } from '../src/city/river.js';
import { GRID_I, lineX, riverBanks } from '../src/city/grid.js';

const STEP = 1 / 60;
const deg = (d) => (d * Math.PI) / 180;
setBridgeAir(process.argv[2]);
const seed = Number(process.env.SEED ?? 11);
createLayout(makeRng(10000 + seed * 1237));
const net = cityNetwork();
const traffic = createTraffic(makeRng(44), new THREE.Scene(), 1);
const taxi = traffic.taxi;
const db = createDrawbridge(new THREE.Scene(), makeRng(5));
setBridgeStunt(db?.stunt ?? null);
let land = null;
traffic.onTaxiLand((e) => { land = land ?? e; });
const toScreen = (x, z) => ({ x, y: z });
const drive = (setup) => {
  const fd = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => null, net,
    locoSpeed: () => boostCruise(), locoHeld: () => true, gasHeld: () => true, drawbridge: () => db });
  taxi.stalled = false; taxi.braking = false; taxi.parked = false; taxi.bounceT = null;
  fd.update(STEP);
  land = null;
  setup(fd);
  let top = 0, frames = 0, kind = null, lip = null;
  for (let t = 0; t < 5 && !land; t += STEP) {
    fd.update(STEP);
    traffic.update(STEP);
    if (taxi.hopFrom != null) { frames += 1; kind = taxi.hopKind ?? (taxi.hopBig ? 'big' : 'hop'); }
    lip = taxi.megaPlan ?? taxi.airPlan ?? lip;
    top = Math.max(top, airborneHeight(taxi));
  }
  return { top, kind, frames, lip, land };
};
const cell = (r, far) => (!r.kind ? 'arm holds'.padEnd(22)
  : `${r.top.toFixed(1)} up ${(r.land ? r.land.z - far : NaN).toFixed(1)} past ${r.land?.v.toFixed(0)}u/s${r.land?.big ? '' : ' hop'}`.padEnd(22));

const banks = riverBanks();
console.log(`drawbridge, leaf ${db.stunt.leafLen.toFixed(2)}, held at the angle; Loco's top ${boostCruise().toFixed(1)}`);
const ANGLES = [3, 8, 15, 25, 35, 44];
console.log('u/s'.padEnd(6) + ANGLES.map((a) => `${a}°`.padEnd(22)).join(''));
for (const v of [10, 14, 18, 22.1, 31, 34, 37.6, 45]) {
  console.log(String(v).padEnd(6) + ANGLES.map((a) => cell(drive((fd) => {
    Object.assign(db.state, { phase: 'lowering', lift: deg(a) / BRIDGE_LIFT_ANGLE, barrier: 1, knocked: [-1, -1], broken: [false, false] });
    fd.place(db.arms.cx + 2, db.arms.z0 - 3.5, -Math.PI / 2);
    fd.update(1e-6);
    taxi.v = v;
    if (v > boostCruise()) fd.kick(0.6, v);
  }), banks.z1)).join(''));
}
db.state.phase = 'open'; db.state.lift = 0; db.state.barrier = 0;
console.log('arches, with a drift kick');
for (let i = 0; i <= GRID_I; i++) {
  const mid = (banks.z0 + banks.z1) / 2;
  if (!Number.isFinite(deckHeightAt(lineX(i), mid).toCrest)) continue;
  console.log(`  line ${i}: ` + [31, 34.3, 37.6, 45].map((v) => `${v}: ${cell(drive((fd) => {
    fd.place(lineX(i) + 2, mid - 11, -Math.PI / 2);
    fd.update(1e-6);
    taxi.v = v;
    fd.kick(1.5, v);
  }), banks.z1)}`).join(' '));
}
