/**
 * Where the title's words stand (game/titlespots.js), over many cities. For each city and shape of
 * screen: did it find room, how much of the ink the camera sees, how wide a frame they take, and,
 * with traffic running for a minute round them, whether anything ever drove through a letter.
 *
 *     node tools/titlespots.mjs [--from 1] [--count 12] [--quiet]
 *
 * `npm run check` runs a few cities of it. Exits 1 if a car goes through a word, or if more than one
 * city in ten gets the flat menu, or if a letter's entrance (game/titleanim.js) does not end at rest or its exit out of sight.
 */
import { makeRng } from '../src/util/rng.js';
import * as THREE from 'three';
import { createTraffic, setClosedLanes } from '../src/sim/traffic.js';
import { MIN_ZOOM, carOnWord, frameOf, planTitleWords } from '../src/game/titlespots.js';
import { ANIMS, REST } from '../src/game/titleanim.js';
import { titleCity } from './titlecity.mjs';

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i === -1 ? or : Number(process.argv[i + 1]); };
const quiet = process.argv.includes('--quiet');
const from = arg('from', 1);
const count = arg('count', 12);
const SHAPES = { phone: 844 / 390, desktop: 1.6, portrait: 390 / 844 };
const DRIVE = 60;

let unsettled = 0;
for (const [name, a] of Object.entries(ANIMS)) {
  // The entrance is cut to `REST` at twice its length, so by then it has to be there.
  const end = a.in(a.length * 2);
  const off = Math.max(...Object.keys(REST).map((k) => Math.abs(end[k] - REST[k])));
  const last = a.out(a.leave.length);
  if (off < 0.01 && last.y <= -1) continue;
  unsettled += 1;
  console.log(`${name}: ends ${off.toFixed(3)} off its rest, leaves at y ${last.y.toFixed(2)}`);
}

let through = 0;
let ms = 0;
const none = Object.fromEntries(Object.keys(SHAPES).map((k) => [k, []]));
for (let seed = from; seed < from + count; seed++) {
  const city = titleCity(seed);
  for (const [shape, aspect] of Object.entries(SHAPES)) {
    const t0 = performance.now();
    const best = planTitleWords({ ...city, aspect });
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
        `door ${city.near ? Math.hypot(play.x - city.near.x, play.z - city.near.z).toFixed(0) : '-'}`,
        `credits ${best.words[2].bonus ? (best.words[2].bonus > 1 ? 'river kerb' : 'kerb') : 'middle'}${best.words[2].lanes ? ' past the bikes' : ''}`,
        `${best.words.length > 3 ? 'scores' : 'no scores'}`,
        `off by ${best.off.map((o) => o.toFixed(0)).join('/')}`,
        `score ${best.score.toFixed(2)}`, hits ? `CARS THROUGH ${hits}` : '');
    }
  }
}
const worst = Math.max(...Object.values(none).map((l) => l.length));
console.log(`${count} cities: no room ${Object.entries(none).map(([k, l]) => `${k} ${l.length}`).join(', ')}; `
  + `car frames inside a word ${through}; slowest plan ${ms.toFixed(0)} ms`);
if (through || unsettled || worst > Math.max(1, count / 10)) process.exit(1);
