// A guest car's wreck and its place on the crash replay's tape (docs/native.md, "Guest cars'
// wrecks and the replay's other cars"): the web's half.
//
// The tape is handed a live roots Set, as main.js hands it `traffic.drawnRoots`: the taxi's group
// from the start, and a guest truck's group added at frame 40 as `wearSkin` adds it. The guest is
// built the way garbage.js, fire.js and plow.js build theirs: a group posed by the traffic's skin,
// a `shell` under it holding the paint, two steering wheels and a blinking beacon. At frame 150
// the taxi is wrecked into it as main.js's `onImpact` does: the taxi's own group to the wreckage,
// then the guest's `wreck()` (the shell cloned, its materials cloned at opacity 1, the beacon
// hidden on the clone, the clone at the group's world transform, the live shell hidden), the clone
// to the wreckage with `hideBefore` and a truck's footprint, the replay armed, and the impact
// frame's forced sample. The beat runs on to 170 and the replay plays its three cuts out on
// uneven wall steps. Each sample: the guest's group, shell, a wheel and the beacon as the tape
// posed them (Float32 on the tape, so `buf`), the clone's pose (`state`) and its two paints.
import * as THREE from 'three';
import fs from 'node:fs';
import { setHeightField } from '../../src/game/sightline.js';
import { createTape, createCrashReplay } from '../../src/game/replay.js';
import { createWreckage } from '../../src/game/wreckage.js';
import { TRUCK_LEN, TRUCK_W } from '../../src/sim/traffic.js';

export const WHEEL_AT = [1.6, 0.45, 0.9];
export const BEACON_AT = [-0.4, 2.3, 0];
export const PAINTS = ['#3f7d4a', '#d8d8d0'];

/** The guest's pose on sim frame f, as the traffic's skin would hand it. */
export function guestPose(f) {
  const tt = f / 60;
  return { x: 14 - 7 * tt, y: 0.04 + 0.02 * Math.sin(f * 0.21), z: -6 + 3 * tt, yaw: 2.6 - 0.006 * f, steer: 0.3 * Math.sin(f * 0.05) };
}

export default function run(t) {
  const baked = JSON.parse(fs.readFileSync(new URL('../../native/RocketRides/Data/fares.json', import.meta.url)));
  const raw = Buffer.from(baked.field.heights, 'base64');
  setHeightField({ ...baked.field, heights: new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4) });
  globalThis.document = { body: { classList: { add: () => {}, remove: () => {} } } };

  const scene = new THREE.Scene();
  const box = new THREE.BoxGeometry();
  const taxi = new THREE.Group();
  taxi.add(new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: '#f5c130' })));
  scene.add(taxi);

  // The guest's rig, as geometry/garbagetruck.js shapes it: group > shell > parts.
  const group = new THREE.Group();
  const shell = new THREE.Group();
  const body = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: PAINTS[0] }));
  const stack = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: PAINTS[1] }));
  const wheels = [0, 1].map((k) => {
    const w = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: '#2b2b30' }));
    w.position.set(WHEEL_AT[0], WHEEL_AT[1], k ? -WHEEL_AT[2] : WHEEL_AT[2]);
    return w;
  });
  const beacon = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: '#ffaa00' }));
  beacon.position.set(...BEACON_AT);
  shell.add(body, stack, ...wheels, beacon);
  shell.visible = false;
  group.add(shell);
  scene.add(group);

  const roots = new Set([taxi]);
  const tape = createTape(scene, { roots });
  const wreckage = createWreckage({});
  const controller = {
    state: { target: { x: 3, z: -2 }, zoom: 20, shake: 0 },
    cutTo: () => {}, kickShake: () => {}, updateShake: () => {},
  };
  const overlay = { querySelector: () => ({ getAnimations: () => [], animate: () => {} }), removeAttribute: () => {}, setAttribute: () => {} };
  const replay = createCrashReplay({ tape, controller, aspect: () => 0.6, wreckage, taxiGroup: taxi, overlay, lastHold: 1.1 });

  let clone = null;
  const write = (f) => {
    const tt = f / 60;
    taxi.position.set(-20 + 9 * tt, 0.04, 6 - 2 * tt);
    taxi.rotation.set(0, 0.3 + 0.004 * f, 0, 'YXZ');
    if (f < 40 || f > 150) return;            // not dressed yet; wrecked, so the skin is never called again
    const g = guestPose(f);
    group.position.set(g.x, g.y, g.z);
    group.rotation.set(0, g.yaw, 0);
    for (const w of wheels) w.rotation.y = g.steer;
    beacon.visible = Math.floor(f / 9) % 2 === 0;
  };
  const sample = (frame) => {
    t.emit(frame, {
      clone: clone ? t.node(clone) : null,
    }, {
      live: [group, shell, wheels[0], beacon].map((n) => t.node(n)),
      paints: clone ? [clone.children[0], clone.children[1]].map((m) => [m.material.color.r, m.material.color.g, m.material.color.b]) : null,
      taxi: t.node(taxi),
    });
  };

  t.input({ paints: [body, stack].map((m) => [m.material.color.r, m.material.color.g, m.material.color.b]) });
  for (let frame = 0; frame <= 170; frame++) {
    const tt = frame / 60;
    if (frame === 40) { roots.add(group); shell.visible = true; }   // wearSkin
    write(frame);
    if (frame === 150) {
      wreckage.take(taxi, { driftX: 6, driftZ: -2, spin: 2 });
      // The guest's `wreck()` (garbage.js L400).
      group.updateMatrixWorld(true);
      clone = shell.clone(true);
      clone.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.alphaHash = false; o.material.opacity = 1; } });
      clone.children[shell.children.indexOf(beacon)].visible = false;
      clone.visible = true;
      group.matrixWorld.decompose(clone.position, clone.quaternion, clone.scale);
      shell.visible = false;
      scene.add(clone);
      wreckage.take(clone, { hideBefore: true, driftX: -5, driftZ: 2.5, spin: 1.2, lean: 1, len: TRUCK_LEN, width: TRUCK_W });
      replay.arm({ t0: tt, x: taxi.position.x, z: taxi.position.z, yaw: taxi.rotation.y });
      tape.record(tt, true);
    } else {
      if (frame > 150) wreckage.update(1 / 60);
      tape.record(tt);
    }
    if (frame % 5 === 0) sample(frame);
  }
  t.emit(171, { started: replay.start() });
  let wall = 0;
  while (replay.active() && wall < 2000) {
    wall++;
    replay.update(wall % 7 === 0 ? 1 / 30 : wall % 11 === 0 ? 0.004 : 1 / 60);
    sample(1000 + wall);
  }
  sample(5000);
}
