/**
 * The people who are only passing (game/neighbors.js): where they are put, and that the taxi never
 * goes through one. Real cities, headless.
 *
 *   node tools/neighbors.mjs [cities]
 */
import * as THREE from 'three';
import { createLayout } from '../src/city/layout.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { collectPanes, entrances, lampKeepOff } from '../src/game/citylights.js';
import { setCityOccluders, heightAt } from '../src/game/sightline.js';
import { createTaxiWatch } from '../src/game/scatter.js';
import { createNeighbors, planNeighbors, onPath } from '../src/game/neighbors.js';
import { makeRng } from '../src/util/rng.js';

const cities = Number(process.argv[2] ?? 3);
let passed = 0;
let total = 0;
const check = (name, ok, detail = '') => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const DT = 1 / 60;
const head = new THREE.Vector3();
const tally = { walk: 0, line: 0, sit: 0, chat: 0 };
let least = Infinity;
let inWall = 0;
let onRoad = 0;
let raised = 0;
let nan = 0;
let nearRider = 0;
let riderFrames = 0;
let hits = 0;
let stuck = 0;
let reacted = 0;
let passes = 0;
let sameTwice = 0;
let strange = 0;

for (let seed = 1; seed <= cities; seed++) {
  const layout = createLayout(makeRng(seed + 11));
  const stop = collectPanes();
  const city = createBuildings(makeRng(seed + 22), layout);
  const doors = entrances(stop());
  const props = createProps(makeRng(seed + 33), layout);
  setCityOccluders(city.mesh, props.mesh);
  const areas = lampKeepOff(props);
  const clear = (x, z, r) => {
    for (const a of areas) {
      if (a.r !== undefined ? Math.hypot(a.x - x, a.z - z) < a.r + r
        : x > a.x0 - r && x < a.x1 + r && z > a.z0 - r && z < a.z1 + r) return false;
    }
    for (let k = 0; k < 9; k++) {
      const d = k === 8 ? 0 : r;
      if (heightAt(x + Math.cos(k * Math.PI / 4) * d, z + Math.sin(k * Math.PI / 4) * d) > 0.9) return false;
    }
    return true;
  };
  const rng = makeRng(seed + 941);
  const watch = createTaxiWatch();
  const riders = [];
  const plan = planNeighbors(rng, { blocks: layout, benches: props.benches, doors, clear });
  const crew = createNeighbors(new THREE.Scene(), rng, plan, { watch, clear, ridersAt: () => riders });
  const { people } = crew;
  least = Math.min(least, people.length);
  strange += people.filter((p) => p.look.object).length;
  for (const p of people) tally[p.walk ? 'walk' : p.act] += 1;

  // A minute of an ordinary afternoon.
  const inBlock = (x, z) => layout.some(({ bounds: b, type }) => type !== 'river' && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1)
    || [...(layout.districts ?? [])].some(({ bounds: b }) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1);
  const rider = people.find((p) => p.walk && p.walk.length > 12);
  if (rider) riders.push(onPath(rider.walk, rider.walk.length / 2));
  const from = rider && Math.hypot(rider.x - riders[0].x, rider.z - riders[0].z);
  for (let f = 0; f < 60 * 60; f++) {
    crew.update(DT);
    if (rider && from > 3) {
      riderFrames += 1;
      if (Math.hypot(rider.x - riders[0].x, rider.z - riders[0].z) < 1.5) nearRider += 1;
    }
    if (f % 60) continue;
    for (const p of people) {
      if (!inBlock(p.x, p.z)) onRoad += 1;
      if (p.act !== 'sit' && heightAt(p.x, p.z) > 0.9) inWall += 1;
      // A raised arm is a rider: nobody's hand goes over their own head.
      const j = p.person.joints;
      const top = head.setFromMatrixPosition(j.head.matrixWorld).y + 0.7;
      for (const hand of [j.handL, j.handR]) if (head.setFromMatrixPosition(hand.matrixWorld).y > top) raised += 1;
      if (!Number.isFinite(j.head.matrixWorld.elements[12])) nan += 1;
    }
  }
  const looks = people.map((p) => p.look);
  sameTwice += looks.length - new Set(looks).size;

  // And a taxi straight at every one of them, from its own heading each.
  people.forEach((p, i) => {
    const a = i * 2.399;
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const speed = [6, 14, 22][i % 3];
    const target = { x: p.x, z: p.z };
    const before = watch.runs + watch.dives;
    passes += 1;
    let hit = false;
    for (let s = -20; s < 12; s += speed * DT) {
      watch.set({ x: target.x + dx * s, z: target.z + dz * s, yaw: -a, vx: dx * speed, vz: dz * speed, dt: DT });
      crew.update(DT);
      for (const q of people) {
        const along = (q.x - watch.x) * dx + (q.z - watch.z) * dz;
        const across = -(q.x - watch.x) * dz + (q.z - watch.z) * dx;
        if (Math.abs(along) < 2 && Math.abs(across) < 0.95) hit = true;
      }
    }
    if (hit) hits += 1;
    if (watch.runs + watch.dives > before) reacted += 1;
    watch.live = false;
    let busy = true;
    for (let f = 0; f < 15 * 60 && busy; f++) { crew.update(DT); busy = people.some((q) => q.dodge.active()); }
    if (busy) stuck += 1;
  });
}

check('every city has a crowd in it', least >= 24, `fewest ${least}; ${Object.entries(tally).map(([k, n]) => `${(n / cities).toFixed(1)} ${k}`).join(', ')} a city`);
check('of all four kinds', Object.values(tally).every((n) => n > 0));
check('nobody the same as anybody else', sameTwice === 0, `${sameTwice} repeats`);
check('and one of them a city with something else for a head', strange === cities, `${strange} in ${cities}`);
check('nobody is in a wall', inWall === 0, `${inWall} sightings`);
check('nobody is in the road', onRoad === 0, `${onRoad} sightings`);
check('nobody raises a hand over their head, which is a rider\'s to do', raised === 0, `${raised} sightings`);
check('a walker turns back before a waiting rider', nearRider === 0 && riderFrames > 0, `${nearRider} of ${riderFrames} frames`);
check('every pose is finite', nan === 0);
check('the taxi never goes through one', hits === 0, `${hits} of ${passes} passes`);
check('they saw it coming', reacted > passes * 0.9, `${reacted} of ${passes}`);
check('and all go back to what they were doing', stuck === 0, `${stuck} stuck`);

// The control: with nobody watching the taxi, it does go through them.
{
  const still = createNeighbors(new THREE.Scene(), makeRng(3), { walkers: [], spots: [{ x: 0, z: 0, yaw: 0, act: 'chat', turn: 0 }] });
  still.update(DT);
  check('with no watch they stand their ground', still.people[0].x === 0 && !still.people[0].dodge);
  check('a batch is one mesh with a skeleton for six', still.batches.length === 1 && still.batches[0].mesh.skeleton.bones.length % 6 === 0);
}

// Somebody whose bench the taxi has had: up and off it, standing by, and sat down again with the new one.
{
  let up = true;
  const bench = { x: 0, z: 0, yaw: 0 };
  const crew = createNeighbors(new THREE.Scene(), makeRng(3), { walkers: [], spots: [{ x: 0.47, z: 0, yaw: 0, act: 'sit', bench, kind: 0 }] },
    { watch: createTaxiWatch(), benchUp: () => up });
  const [p] = crew.people;
  const run = (seconds) => { for (let f = 0; f < seconds * 60; f++) crew.update(DT); };
  run(1);
  up = false;
  run(12);
  const off = Math.abs(p.z);
  const stood = off > 1 && !p.dodge.active();
  up = true;
  run(1);
  const inView = p.unseated !== null;
  p.seen = false;
  run(1);
  check('nobody goes on sitting on a bench that is gone', stood, `${off.toFixed(2)} from it`);
  check('and they sit down again only while nobody is looking', inView && !p.unseated && p.x === 0.47 && p.z === 0);
}

console.log(`\n${passed}/${total} checks passed`);
process.exit(passed === total ? 0 : 1);
