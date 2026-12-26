/**
 * Fare Thieves (src/thieves/) played headless: robots in every seat, whole rounds, two to four cabs.
 *
 *   node tools/thieves.mjs            the checks, in `npm run check`
 *   node tools/thieves.mjs --rounds 6 more of them, one line a round
 */
import { makeRng } from '../src/util/rng.js';
import * as THREE from 'three';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { cityNetwork } from '../src/city/roadnet.js';
import { createTraffic } from '../src/sim/traffic.js';
import { buildHeightField } from '../src/game/sightline.js';
import { buildingBoxes } from '../src/game/freedrive.js';
import { createMatch, ROUND_SECONDS, STEAL_V } from '../src/thieves/match.js';
import { createBot, createWays } from '../src/thieves/bots.js';
import { createFraming, framePoints, frameFor, inFrame, ZOOM_NEAR, ZOOM_FAR } from '../src/thieves/framing.js';
import { goalSpots } from '../src/thieves/spots.js';

const at = process.argv.indexOf('--rounds');
const ROUNDS = at === -1 ? 1 : Number(process.argv[at + 1]);
const STEP = 1 / 60;
const ASPECT = 16 / 9;
const results = [];
const check = (name, pass, detail = '') => {
  results.push(pass);
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

function build(seed, count, seats = null) {
  const layout = createLayout(makeRng(seed));
  const net = cityNetwork();
  const city = createBuildings(makeRng(seed + 22), layout);
  const boxes = buildingBoxes(buildHeightField(city.mesh), { minH: 1.2 });
  const traffic = createTraffic(makeRng(seed + 44), new THREE.Scene(), 10, 10, 0.1, 0, 0);
  const way = createWays(net);
  let match = null;
  const bots = Array.from({ length: count }, (_, k) => createBot({ match: () => match, way, rng: makeRng(seed + 700 + k) }));
  match = createMatch({ traffic, net, rng: makeRng(seed + 90), seats: seats ?? bots, spots: goalSpots(net), drive: { boxes } });
  match.reset();
  return { match, net };
}

function round(seed, count) {
  const { match } = build(seed, count);
  const framing = createFraming();
  const tally = { call: 0, pickup: 0, steal: 0, deliver: 0, ram: 0, bump: 0 };
  let lost = 0;
  let inWall = 0;
  let widest = 0;
  let tightest = Infinity;
  let bad = 0;
  let paid = 0;
  const cabPoints = () => match.cabs.map((c) => ({ car: c.car, velocity: c.drive.velocity() }));
  framing.snap(framePoints(cabPoints(), match.goals()), ASPECT);
  for (let k = 0; k < (ROUND_SECONDS + 4) / STEP && match.state.phase !== 'over'; k++) {
    match.update(STEP);
    for (const e of match.drain()) {
      if (e.type in tally) tally[e.type] += 1;
      if (e.type === 'deliver') paid += e.fare;
    }
    framing.update(STEP, framePoints(cabPoints(), match.goals()), ASPECT);
    widest = Math.max(widest, framing.view.zoom);
    tightest = Math.min(tightest, framing.view.zoom);
    for (const cab of match.cabs) {
      if (!Number.isFinite(cab.car.x + cab.car.z + cab.car.v)) bad += 1;
      if (!inFrame(framing.view, cab.car, ASPECT)) lost += 1;
      if (cab.drive.collider.distance(cab.car.x, cab.car.z) < 0) inWall += 1;
      if (cab.rider && cab.rider.holder !== cab) bad += 1;
    }
  }
  return { match, tally, lost, inWall, widest, tightest, bad, paid };
}

for (const count of [2, 3, 4]) {
  for (let n = 0; n < ROUNDS; n++) {
    const r = round([11, 23, 7, 29, 1, 16][n % 6], count);
    const cash = r.match.cabs.map((c) => `$${c.cash}`).join(' ');
    const { tally: t } = r;
    check(`${count} cabs play a whole round`, r.match.state.phase === 'over' && r.bad === 0 && t.deliver >= 3 && t.pickup > t.deliver - 1,
      `${t.deliver} delivered, ${t.steal} stolen, ${t.ram} rams, ${t.bump} bumps; ${cash}`);
    check(`${count} cabs: every fare paid is on somebody's card`, r.paid === r.match.cabs.reduce((s, c) => s + c.cash, 0));
    check(`${count} cabs: no cab ever leaves the frame or goes under the cards`, r.lost === 0, `${r.lost} frames, zoom ${r.tightest.toFixed(0)}–${r.widest.toFixed(0)}`);
    check(`${count} cabs: no cab ends up inside a wall`, r.inWall === 0, `${r.inWall} frames`);
  }
}

// The steal's own rule, staged: a cab driven into a carrier's side.
{
  const still = () => ({ stick: null, gas: false, loco: false, brake: false });
  const hit = (vThief, vOwn) => {
    const { match } = build(11, 2, [still, still]);
    while (match.state.phase !== 'play') match.update(STEP);
    const [victim, thief] = match.cabs;
    const rider = match.riders[0];
    Object.assign(rider, { state: 'ride', holder: victim });
    victim.rider = rider;
    const yaw = victim.car.yaw;
    // Nose to tail in the carrier's own lane, the thief behind.
    thief.drive.place(victim.car.x - Math.cos(yaw) * 4.2, victim.car.z + Math.sin(yaw) * 4.2, yaw);
    thief.car.x = victim.car.x - Math.cos(yaw) * 4.2;
    thief.car.z = victim.car.z + Math.sin(yaw) * 4.2;
    thief.car.v = vThief;
    victim.car.v = vOwn;
    match.drain();
    for (let k = 0; k < 40; k++) match.update(STEP);
    return { stolen: match.drain().some((e) => e.type === 'steal'), rider, victim, thief };
  };
  const hard = hit(STEAL_V + 8, 0);
  check('a hard ram pops the rider out, worth more', hard.stolen && hard.rider.fare === 30 && hard.victim.rider === null, `$${hard.rider.fare}`);
  check('a nudge does not', !hit(4, 0).stolen);
  check('nor does backing hard into somebody: the carrier who hits first keeps the rider', !hit(0, -18).stolen);
}

// The camera: tight when they are together, wide when they are not.
{
  const near = frameFor([{ x: 0, z: 0 }, { x: 8, z: 0 }], ASPECT);
  const far = frameFor([{ x: -56, z: 60 }, { x: 56, z: -60 }], ASPECT);
  check('two cabs side by side get the closest view', near.zoom === ZOOM_NEAR, `${near.zoom}`);
  check('opposite corners of the island fit on one screen', far.zoom < ZOOM_FAR
    && inFrame(far, { x: -56, z: 60 }, ASPECT) && inFrame(far, { x: 56, z: -60 }, ASPECT), `${far.zoom.toFixed(1)}`);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
