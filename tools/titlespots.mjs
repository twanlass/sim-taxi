/**
 * Where the title's words stand (game/titlespots.js), over many cities. For each city and shape of
 * screen: did it find room, how much of the ink the camera sees, how wide a frame the three take, and,
 * with traffic running for a minute round them, whether anything ever drove through a letter.
 *
 *     node tools/titlespots.mjs [--from 1] [--count 12] [--quiet]
 *
 * `npm run check` runs a few cities of it. Exits 1 if a car goes through a word, or if more than one
 * city in ten gets the flat menu.
 */
import { makeRng } from '../src/util/rng.js';
import * as THREE from 'three';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createGround } from '../src/city/ground.js';
import { bikeLines } from '../src/city/markings.js';
import { createProps } from '../src/city/props.js';
import { createGarage } from '../src/city/garage.js';
import { createBurgerJoint } from '../src/city/burgerjoint.js';
import { createGraveyard } from '../src/city/graveyard.js';
import { createCarWash } from '../src/city/carwash.js';
import { createGasStation } from '../src/city/gasstation.js';
import { roadsideKind } from '../src/city/roadside.js';
import { viaductOpen } from '../src/city/graffiti.js';
import { LTRAIN_DIMENSIONS, planLTrain } from '../src/game/ltrain.js';
import { planRampTrucks } from '../src/game/ramptruck.js';
import { setCityOccluders, sightlineClear } from '../src/game/sightline.js';
import { createTraffic, setClosedLanes } from '../src/sim/traffic.js';
import { MIN_ZOOM, carOnWord, frameOf, kerbTraffic, planTitleWords } from '../src/game/titlespots.js';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? or : Number(process.argv[i + 1]); };
const quiet = process.argv.includes('--quiet');
const from = arg('from', 1);
const count = arg('count', 12);
const SHAPES = { phone: 844 / 390, desktop: 1.6, portrait: 390 / 844 };
const DRIVE = 60;

let through = 0;
let ms = 0;
const none = Object.fromEntries(Object.keys(SHAPES).map((k) => [k, []]));
for (let seed = from; seed < from + count; seed++) {
  const layout = createLayout(makeRng(seed));
  createGround(makeRng(seed + 11), layout);
  const city = createBuildings(makeRng(seed + 22), layout);
  const props = createProps(makeRng(seed + 33), layout);
  const garage = layout.garageBlock && createGarage(layout.garageBlock, makeRng(seed + 99), {});
  const burger = layout.burgerBlock && createBurgerJoint(layout.burgerBlock, makeRng(seed + 111));
  const grave = layout.graveyardBlock && createGraveyard(layout.graveyardBlock, makeRng(seed + 131));
  const roadside = layout.roadsideBlock
    && (roadsideKind(seed) === 'gas' ? createGasStation : createCarWash)(layout.roadsideBlock, makeRng(seed + 141));
  setCityOccluders(city.mesh, city.domeMesh, props.mesh, ...(garage?.meshes ?? []), ...(burger?.meshes ?? []),
    ...(grave?.meshes ?? []), ...(roadside?.meshes ?? []));
  const plan = planLTrain();
  const under = viaductOpen(plan, { under: LTRAIN_DIMENSIONS.DECK_UNDERSIDE - 0.3,
    top: LTRAIN_DIMENSIONS.DECK_TOP + 3.6, half: LTRAIN_DIMENSIONS.DECK_HALF_W + 0.4 });
  const blocked = [
    ...(plan ? plan.columns.map((a) => ({ ...plan.world(a), r: 1.2 })) : []),
    ...planRampTrucks(makeRng(seed + 811), layout).flatMap(({ capsule: c }) => [0, 0.33, 0.67, 1].map((u) => (
      { x: c.ax + (c.bx - c.ax) * u, z: c.az + (c.bz - c.az) * u, r: 3.6 }))),
    ...kerbTraffic({ burger: burger?.site, donut: city.donut }),
  ];
  for (const [shape, aspect] of Object.entries(SHAPES)) {
    const t0 = performance.now();
    const best = planTitleWords({ aspect, blocked, bikes: bikeLines(), near: garage?.site.focus,
      clear: (x, y, z) => sightlineClear(x, y, z) && under(x, y, z) });
    ms = Math.max(ms, performance.now() - t0);
    if (!best) { none[shape].push(seed); if (!quiet) console.log(seed, shape, 'NO ROOM'); continue; }
    const f = frameOf(best.words, aspect);
    const [play] = best.words;
    let hits = 0;
    if (shape === 'phone') {
      setClosedLanes(best.lanes, 'title');
      const traffic = createTraffic(makeRng(seed + 44), new THREE.Scene(), 30, 30, 0.12, 1, 0);
      for (const car of traffic.cars) if (best.lanes.includes(car.lane.id)) traffic.reviveCar(car);
      for (let t = 0; t < DRIVE; t += 1 / 30) {
        traffic.update(1 / 30);
        for (const car of traffic.cars) if (!car.isTaxi && best.words.some((s) => carOnWord(s, car.x, car.z))) hits += 1;
      }
      setClosedLanes([], 'title');
      through += hits;
    }
    if (!quiet) {
      console.log(seed, shape.padEnd(8), `zoom ${(f.zoom / MIN_ZOOM).toFixed(2)}x`, `play ${play.axis} cap ${play.cap}`,
        `door ${garage ? Math.hypot(play.x - garage.site.focus.x, play.z - garage.site.focus.z).toFixed(0) : '-'}`,
        `credits ${best.words[2].bonus ? (best.words[2].bonus > 1 ? 'river kerb' : 'kerb') : 'middle'}${best.words[2].lanes ? ' past the bikes' : ''}`,
        `off by ${best.off.map((o) => o.toFixed(0)).join('/')}`,
        `score ${best.score.toFixed(2)}`, hits ? `CARS THROUGH ${hits}` : '');
    }
  }
}
const worst = Math.max(...Object.values(none).map((l) => l.length));
console.log(`${count} cities: no room ${Object.entries(none).map(([k, l]) => `${k} ${l.length}`).join(', ')}; `
  + `car frames inside a word ${through}; slowest plan ${ms.toFixed(0)} ms`);
if (through || worst > Math.max(1, count / 10)) process.exit(1);
