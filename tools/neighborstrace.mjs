// The native app's neighbors against the web's (docs/native.md): the same plan off the same run seed,
// and forty seconds of everybody walking, standing in line and getting out from under a taxi driven
// at them. Build the native half with native/RocketRides/tools/neighborstrace/build.sh, then
//
//   node tools/neighborstrace.mjs native/RocketRides/build/neighbors/neighborstrace
//
// Both halves read the app's own data: people.json's `neighbors` and fares.json's height field.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createNeighbors, planNeighbors } from '../src/game/neighbors.js';
import { peopleGeometry } from '../src/geometry/people.js';
import { createTaxiWatch } from '../src/game/scatter.js';
import { KERB_H } from '../src/city/ground.js';
import { makeRng } from '../src/util/rng.js';

const RUNS = [296, 1, 2, 3, 4, 5];
const DT = 1 / 60;
const FRAMES = 2400;
const data = resolve(fileURLToPath(import.meta.url), '../../native/RocketRides/Data');
const city = JSON.parse(readFileSync(join(data, 'people.json'), 'utf8')).neighbors;
const { field } = JSON.parse(readFileSync(join(data, 'fares.json'), 'utf8'));
const { ROAD_Y } = await import('../src/sim/traffic.js');
const bytes = Buffer.from(field.heights, 'base64');
const heights = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
const heightAt = (x, z) => {
  const i = Math.floor((x - field.x0) / field.cell);
  const j = Math.floor((z - field.z0) / field.cell);
  return i < 0 || j < 0 || i >= field.nx || j >= field.nz ? 0 : heights[i * field.nz + j];
};
/** main.js `neighborClear`. */
const clear = (x, z, r) => {
  for (const p of city.points) if (Math.hypot(p.x - x, p.z - z) < p.r + r) return false;
  for (const a of city.areas) if (x > a.x0 - r && x < a.x1 + r && z > a.z0 - r && z < a.z1 + r) return false;
  if (heightAt(x, z) > 0.9) return false;
  for (let k = 0; k < 8; k++) if (heightAt(x + Math.cos(k * Math.PI / 4) * r, z + Math.sin(k * Math.PI / 4) * r) > 0.9) return false;
  return true;
};
const onBlock = (x, z) => city.blocks.some((b) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
// The layout `planNeighbors` reads, put back together from the bake.
const rect = ({ x0, x1, z0, z1 }) => ({ x0, x1, z0, z1 });
const blocks = city.blocks.map((b) => ({ type: b.built ? 'built' : 'other', bounds: rect(b) }));
const central = city.plots.findIndex((p) => p.central);
blocks.districts = city.plots.slice(0, central < 0 ? undefined : central).map((p) => ({ bounds: rect(p) }));
blocks.centralPark = { halves: city.plots.filter((p) => p.central).map(rect) };
for (const p of central < 0 ? [] : city.plots.slice(central).filter((q) => !q.central)) blocks.push({ type: 'park', bounds: rect(p) });

let now = 0;
globalThis.performance.now = () => now * 1000;
const out = [];
let dives = 0;
let crowd = 0;
const v = new THREE.Vector3();
for (const run of RUNS) {
  const rng = makeRng(run + 941);
  const places = planNeighbors(rng, { blocks, benches: city.benches, doors: city.doors, clear });
  const watch = createTaxiWatch();
  const riders = city.blocks.filter((b) => b.built).map((b) => ({ x: b.x1 - 0.6, z: b.z1 - 0.6 }));
  now = 0;
  const neighbors = createNeighbors(new THREE.Scene(), rng, places, {
    watch, clear, ridersAt: () => riders, dancingAt: (x, z) => Math.hypot(x - 10, z - 10) < 9,
    groundAt: (x, z) => (onBlock(x, z) ? KERB_H + 0.01 : ROAD_Y),
  });
  const { people } = neighbors;
  const start = people.map((p) => ({ x: p.x, z: p.z }));
  out.push(people.length);
  crowd += people.length;
  for (let f = 0; f < FRAMES; f++) {
    now = f * DT;
    // Two seconds at each of them in turn, from 12 units off, a new side each time.
    const k = Math.floor(f / 120);
    const at = start[(k * 7) % start.length];
    const along = -12 + (f % 120) * 0.2;
    const a = k * 1.3;
    watch.update(DT, { x: at.x + Math.cos(a) * along, z: at.z - Math.sin(a) * along, yaw: a }, 0);
    neighbors.update(DT);
    for (const p of people) out.push(p.x, p.z, p.yaw);
    if (f % 40) continue;
    let n = 0;
    for (const p of people) {
      const g = peopleGeometry(p.look);
      const skin = g.attributes.skinIndex ?? g.attributes.aBone;
      for (let i = 0; i < g.attributes.position.count; i++, n++) {
        if (n % 97) continue;
        v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(p.person.bones[skin.getX(i)].matrixWorld);
        out.push(v.x, v.y, v.z);
      }
    }
  }
  dives += watch.dives + watch.runs;
}

const dir = mkdtempSync(join(tmpdir(), 'neighbors-'));
const file = join(dir, 'native.f64');
execFileSync(process.argv[2], [data, file, RUNS.join(',')], { stdio: 'inherit' });
const raw = readFileSync(file);
rmSync(dir, { recursive: true });
const mine = new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
let worst = 0;
let first = -1;
let bad = 0;
for (let k = 0; k < Math.min(out.length, mine.length); k++) {
  const d = Math.abs(out[k] - mine[k]);
  if (!(d <= 1e-3)) { bad++; if (first < 0) first = k; }
  if (!(d <= worst)) worst = d;
}
console.log(`${crowd} neighbors over ${RUNS.length} runs, ${dives} dodges, ${out.length} numbers (native ${mine.length}): worst ${worst.toExponential(2)}, ${bad} over 1e-3`);
if (bad || out.length !== mine.length) { console.log('first apart at', first, out.slice(first, first + 6), [...mine.slice(first, first + 6)]); process.exit(1); }
