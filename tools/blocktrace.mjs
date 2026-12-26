// The block people of the native app against the web's (docs/native.md): the cast, fifty dealt
// strangers and the figures the game dresses itself, each put through every pose, every vertex and
// bag compared. Build the native half with native/RocketRides/tools/blocktrace/build.sh, then
//
//   node tools/blocktrace.mjs native/RocketRides/build/blocks/blocktrace
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as THREE from 'three';
import { createPerson } from '../src/geometry/person.js';
import { CAST, OBJECT_HEADS, ROBBER, SANTA, createLookDeck, peopleGeometry, standardLook } from '../src/geometry/people.js';
import { makeRng } from '../src/util/rng.js';

let now = 0;
globalThis.performance.now = () => now * 1000;

const deck = createLookDeck(makeRng(60), 50);
const looks = [
  ...Object.values(CAST), ...Object.values(OBJECT_HEADS), ROBBER, SANTA,
  standardLook({ body: '#E4E0D6', legs: '#33363F', hair: '#2E2520', tone: 1, shorts: true }),
  standardLook({ body: '#4F7BC0', legs: '#3C3A45', hair: '#4A3A2E', hat: '#33333C', hatKind: 'cap' }),
  standardLook({ body: '#E4E0D6', legs: '#33363F', hair: '#2E2520', tone: 2, hairdo: 'ponytail', skirt: true, earmuffs: '#FFFFFF' }),
  ...Array.from({ length: 60 }, () => deck.next()),
];
// Each pose as [name, ...arguments]: the native half plays the same list (tools/blocktrace/main.swift).
const poses = [];
for (let i = 0; i < 6; i++) {
  const t = 0.37 + i * 0.61;
  const k = (i + 0.5) / 6;
  poses.push(
    ['wave', t], ['wave', t, 0.6], ['wave', t, 1], ['idle', t, 1.1], ['board', k, 3, 2, 3.5, 1.2], ['run', t * 9, 0], ['run', t * 9, 0.7],
    ['hopIn', k, 1, 2, 2, 2.5], ['exit', k, -2, 3], ['bail', k, 4, -3], ['flee', k, 2, -5], ['surrender', t, 1, 1],
    ['dribble', k], ['jog', k, t * 7], ['shoot', k], ['chase', t * 8], ['watch', t], ['skate', 0.1 * i, k, 0.3],
    ['ride', 0.14, 0.2, 0.1, 0.3, k], ['iceSkate', t * 3, 0.2], ['iceTrick', 'spiral', k], ['iceTrick', 'spin', k], ['iceTrick', 'jump', k],
    ['walk', t * 5, k, i % 2 ? 1 : -1], ['stand', t, k], ['tumble', t, k], ['dance', t], ['dive', 'fly', k], ['dive', 'down', k], ['dive', 'rise', k],
    ['dangle', t, k], ['perch', t, k, 1 - k], ['loiter', 'idle', t], ['loiter', 'phone', t], ['loiter', 'chat', t], ['loiter', 'tapping', t],
    ['stroll', t * 1.7, t], ['sit', t, 0.79, i % 3], ['rest'],
  );
}
const play = (p, [name, ...a]) => {
  if (name === 'jog') p.dribble(a[0], a[1]);
  else if (name === 'ride') p.ride({ drop: a[0], lean: a[1], bow: a[2], hinge: a[3], grab: a[4] });
  else if (name === 'stand') p.stand(a[0], { hold: a[1], cheer: a[1] * 0.5 });
  else p[name](...a);
};

const out = [];
const people = looks.map((look) => createPerson({ look, pickable: null }));
const v = new THREE.Vector3();
const n = new THREE.Vector3();
const m3 = new THREE.Matrix3();
const counts = [];
people.forEach((p, i) => {
  p.setLuggage(i % 3 === 1 ? 'suitcase' : null, '#AA3322');
  const g = peopleGeometry(looks[i]);
  const pos = g.attributes.position;
  const nrm = g.attributes.normal;
  const skin = g.attributes.skinIndex ?? g.attributes.aBone;
  counts.push(pos.count);
  out.push(pos.count, g.index.count);
  for (let k = 0; k < pos.count; k++) out.push(g.attributes.color.getX(k), g.attributes.color.getY(k), g.attributes.color.getZ(k));
  let sum = 0;
  for (let k = 0; k < g.index.count; k++) sum = (sum * 31 + g.index.getX(k)) % 1000003;
  out.push(sum);
  poses.forEach((pose, j) => {
    now = i * 0.7 + j * 0.13;
    play(p, pose);
    p.group.updateMatrixWorld(true);
    const near = i < 25 ? 1 : 7;   // every vertex of the named ones, a seventh of the strangers'
    for (let k = 0; k < pos.count; k += near) {
      const bone = p.bones[skin.getX(k)].matrixWorld;
      v.fromBufferAttribute(pos, k).applyMatrix4(bone);
      n.fromBufferAttribute(nrm, k).applyMatrix3(m3.setFromMatrix4(bone)).normalize();
      out.push(v.x, v.y, v.z, n.x, n.y, n.z);
    }
    const b = p.joints.bagPivot.matrixWorld.elements;
    out.push(b[0], b[1], b[2], b[4], b[5], b[6], b[8], b[9], b[10], b[12], b[13], b[14]);
  });
});

const dir = mkdtempSync(join(tmpdir(), 'blocks-'));
const file = join(dir, 'native.f32');
execFileSync(process.argv[2], [file], { stdio: 'inherit' });
const raw = readFileSync(file);
rmSync(dir, { recursive: true });
const mine = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
let worst = 0;
let at = -1;
let bad = 0;
for (let k = 0; k < Math.min(out.length, mine.length); k++) {
  const d = Math.abs(out[k] - mine[k]);
  if (!(d <= 1e-3)) bad++;
  if (!(d <= worst)) { worst = d; at = k; }
}
console.log(`${looks.length} people, ${poses.length} poses, ${out.length} numbers (native ${mine.length}): worst ${worst.toExponential(2)}, ${bad} over 1e-3`);
if (bad || out.length !== mine.length) {
  // Whose, and in which pose.
  let base = 0;
  const seen = new Map();
  for (let i = 0; i < looks.length; i++) {
    const head = 3 + counts[i] * 3;
    const per = Math.ceil(counts[i] / (i < 25 ? 1 : 7)) * 6 + 12;
    for (let k = base; k < base + head; k++) if (!(Math.abs(out[k] - mine[k]) <= 1e-3)) { seen.set(`person ${i} geometry`, 1); break; }
    poses.forEach((pose, j) => {
      const from = base + head + j * per;
      let w = 0;
      for (let k = from; k < from + per; k++) w = Math.max(w, Math.abs(out[k] - (mine[k] ?? NaN)) || (Number.isNaN(mine[k]) ? 9 : 0));
      if (w > 1e-3) seen.set(pose[0], Math.max(w, seen.get(pose[0]) ?? 0));
    });
    base += head + per * poses.length;
  }
  console.log([...seen].slice(0, 40), 'first worst at', at);
  process.exit(1);
}
