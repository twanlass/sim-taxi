// game/replay.js: the tape over a scene of its own and the crash replay that plays it back, with
// the real game/sightline.js height field (Data/fares.json) under the yaw picker. Two dynamic pools
// (one from the start with instance colours and aAlpha; one added mid-run with aAlpha and aFire and
// no colours, which only a rescan finds), a static pool and a `boat-wake` the tape must skip, and
// the taxi's group with two children (one spinning, one blinking, a third added late). Instances
// come and go (count), park at zero scale (the step) and jump more than SNAP_DIST (the snap).
// The taxi crashes at frame 150 (a forced sample, `wreckage.take`, `arm`); start() is refused
// before that and for a hit too near the start of the tape; the replay then plays all three cuts
// out on uneven wall steps, hands back, and a second crash is skipped mid-cut, then reset.
// Each sample: the controller's calls in order, the overlay's, the scrubs', onImpact, progress,
// the pools as drawn and the nodes as posed.
import * as THREE from 'three';
import fs from 'node:fs';
import { setHeightField } from '../../src/game/sightline.js';
import { createTape, createCrashReplay } from '../../src/game/replay.js';
import { createWreckage } from '../../src/game/wreckage.js';

export const CAP_A = 6;
export const CAP_B = 5;

// The raw matrix each pool slot holds on sim frame f: a yaw, a scale and a translation.
export function slotA(k, f) {
  if (k === 1 && Math.floor(f / 25) % 2 === 1) return null;          // parked at zero scale
  const jump = k === 2 ? Math.floor(f / 20) * 4 : 0;                 // a reused slot: jumps 4 units
  const yaw = 0.05 * f + k;
  return { yaw, s: 0.5 + 0.1 * k, x: -10 + 0.2 * f + k * 2 + jump, y: 0.3 + 0.01 * k, z: 4 - 0.1 * f - k };
}
export function slotB(k, f) {
  if ((f + k * 7) % 40 < 6) return null;
  return { yaw: -0.03 * f * (k + 1), s: 0.3 + 0.05 * k, x: 6 - 0.15 * f, y: 1 + Math.sin(0.1 * f + k), z: -3 + 0.12 * f + k };
}
export function countA(f) { return 3 + (Math.floor(f / 33) % 4); }

export default function run(t) {
  const baked = JSON.parse(fs.readFileSync(new URL('../../native/RocketRides/Data/fares.json', import.meta.url)));
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });

  const events = [];
  const replaying = new Set();
  globalThis.document = { body: { classList: { add: (c) => replaying.add(c), remove: (c) => replaying.delete(c) } } };

  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const mat = new THREE.MeshBasicMaterial();
  const poolA = new THREE.InstancedMesh(box.clone(), mat, CAP_A);
  poolA.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  poolA.setColorAt(0, new THREE.Color(1, 1, 1));
  poolA.geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(CAP_A), 1));
  const fixed = new THREE.InstancedMesh(box.clone(), mat, 3);
  const wake = new THREE.InstancedMesh(box.clone(), mat, 3);
  wake.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wake.name = 'boat-wake';
  scene.add(poolA, fixed, wake);
  const poolB = new THREE.InstancedMesh(box.clone(), mat, CAP_B);
  poolB.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  poolB.geometry.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(CAP_B), 1));
  poolB.geometry.setAttribute('aFire', new THREE.InstancedBufferAttribute(new Float32Array(CAP_B * 3), 3));

  const taxi = new THREE.Group();
  const body = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: '#f5c130' }));
  const wheel = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: '#2b2b30' }));
  wheel.position.set(1, 0.3, 0.8);
  taxi.add(body, wheel);
  const late = new THREE.Object3D();
  late.position.set(0, 1.2, 0);
  scene.add(taxi);
  const clouds = new THREE.Group();
  scene.add(clouds);

  const tape = createTape(scene, { roots: [taxi], exclude: (o) => o.name === 'boat-wake' });
  const wreckage = createWreckage({});
  const shake = { v: 0 };
  const controller = {
    state: {
      target: { x: 3, z: -2 }, zoom: 20,
      get shake() { return shake.v; },
      set shake(v) { shake.v = v; events.push(['shake=', v]); },
    },
    cutTo: (x, z, zoom, yaw, ratio) => events.push(['cutTo', x, z, zoom, yaw, ratio]),
    kickShake: (a) => events.push(['kick', a]),
    updateShake: (dt, ratio) => events.push(['updateShake', dt, ratio]),
  };
  const flash = { getAnimations: () => [], animate: (frames, o) => events.push(['flash', o.duration]) };
  const overlay = {
    querySelector: () => flash,
    removeAttribute: (a) => events.push(['show', a]),
    setAttribute: (a) => events.push(['hide', a]),
  };
  const scrub = { seek: (u) => events.push(['scrub', u ?? null]) };
  const replay = createCrashReplay({
    tape, controller, aspect: () => 0.6, wreckage, taxiGroup: taxi, overlay,
    onImpact: (k) => events.push(['impact', k]), hide: [clouds], scrub: [scrub], lastHold: 1.1,
  });

  const write = (f) => {
    poolA.count = countA(f);
    for (let k = 0; k < CAP_A; k++) {
      const m = slotA(k, f);
      const a = poolA.instanceMatrix.array;
      const o = k * 16;
      if (!m) { for (let e = 0; e < 16; e++) a[o + e] = 0; } else {
        const c = Math.cos(m.yaw) * m.s;
        const s = Math.sin(m.yaw) * m.s;
        a.set([c, 0, -s, 0, 0, m.s, 0, 0, s, 0, c, 0, m.x, m.y, m.z, 1], o);
      }
      poolA.instanceColor.array.set([0.5 + 0.01 * k, (f % 50) / 50, 1 - 0.1 * k], k * 3);
      poolA.geometry.attributes.aAlpha.array[k] = ((f + k * 9) % 60) / 60;
    }
    for (let k = 0; k < CAP_B; k++) {
      const m = slotB(k, f);
      const a = poolB.instanceMatrix.array;
      const o = k * 16;
      if (!m) { for (let e = 0; e < 16; e++) a[o + e] = 0; } else {
        const c = Math.cos(m.yaw) * m.s;
        const s = Math.sin(m.yaw) * m.s;
        a.set([c, 0, -s, 0, 0, m.s, 0, 0, s, 0, c, 0, m.x, m.y, m.z, 1], o);
      }
      poolB.geometry.attributes.aAlpha.array[k] = 1 - ((f + k * 13) % 45) / 45;
      poolB.geometry.attributes.aFire.array.set([k % 2, (f % 30) / 30, 0.2 * k], k * 3);
    }
    const tt = f / 60;
    taxi.position.set(-20 + 9 * tt, 0.04 * Math.sin(f * 0.3), 6 - 2 * tt);
    taxi.rotation.set(0.02 * Math.sin(f * 0.2), 0.3 + 0.004 * f, 0, 'YXZ');
    wheel.rotation.x = -0.4 * f;
    body.visible = f % 17 !== 0;
  };

  const sample = (frame, extra = {}) => {
    const p = replay.progress();
    t.emit(frame, {
      events: events.splice(0), armed: replay.armed(), active: replay.active(),
      progress: p ? [p.shot, p.u, p.yaw, p.from, p.to] : null, replaying: replaying.has('replaying'),
      clouds: clouds.visible, stats: tape.stats(), span: tape.span(), ...extra,
    }, {
      a: { count: poolA.count, m: Array.from(poolA.instanceMatrix.array), c: Array.from(poolA.instanceColor.array), al: Array.from(poolA.geometry.attributes.aAlpha.array) },
      b: { count: poolB.count, m: Array.from(poolB.instanceMatrix.array), al: Array.from(poolB.geometry.attributes.aAlpha.array), fire: Array.from(poolB.geometry.attributes.aFire.array) },
      nodes: [taxi, body, wheel, late].map((n) => t.node(n)),
    });
  };

  t.input({ colors: [body, wheel].map((m) => [m.material.color.r, m.material.color.g, m.material.color.b]) });
  t.seedRandom(57);
  let frame = 0;
  const startEarly = replay.start();
  replay.arm({ t0: 0.05, x: 0, z: 0, yaw: 0 });
  for (; frame <= 150; frame++) {
    const tt = frame / 60;
    if (frame === 50) scene.add(poolB);
    if (frame === 70) taxi.add(late);
    write(frame);
    if (frame === 10) sample(frame, { refused: [startEarly, replay.start()] });
    if (frame === 150) {
      tape.record(tt, true);
      wreckage.take(taxi, { driftX: 6, driftZ: -2, spin: 2 });
      replay.arm({ t0: tt, x: taxi.position.x, z: taxi.position.z, yaw: taxi.rotation.y });
    } else tape.record(tt);
    if (frame % 5 === 0) sample(frame);
  }
  for (; frame <= 170; frame++) {
    write(frame);
    wreckage.update(1 / 60);
    tape.record(frame / 60);
  }
  sample(frame, { started: replay.start() });
  let wall = 0;
  while (replay.active() && wall < 2000) {
    wall++;
    const more = replay.update(wall % 7 === 0 ? 1 / 30 : wall % 11 === 0 ? 0.004 : 1 / 60);
    sample(1000 + wall, { more });
  }
  // A second crash, skipped in the second cut, then reset with nothing playing.
  tape.reset();
  for (let k = 0; k <= 60; k++, frame++) { write(frame); tape.record(frame / 60, k === 60); }
  replay.arm({ t0: (frame - 1) / 60, x: taxi.position.x, z: taxi.position.z, yaw: taxi.rotation.y });
  for (let k = 0; k < 10; k++, frame++) { write(frame); tape.record(frame / 60); }
  sample(3000, { started: replay.start() });
  for (let k = 1; replay.active() && k < 400; k++) {
    replay.update(1 / 60);
    if (replay.progress()?.shot === 1 && replay.progress().u > -0.1) { replay.skip(); sample(3000 + k, { skipped: true }); break; }
    if (k % 4 === 0) sample(3000 + k);
  }
  replay.reset();
  sample(4000, { armedAfterReset: replay.armed() });
}
