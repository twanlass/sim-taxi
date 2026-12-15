// game/skidmarks.js: both pools main.js builds (the rubber, and the wet tracks with their per-stamp
// colour), chained stamps down a slide, lone stamps, a tail closing, the pool wrapping, and
// `createTyreTrail` through a spin. `Math.random` is seeded after construction (three draws its
// uuids from it), as the Swift side seeds `mathRandom`.
import * as THREE from 'three';
import { createSkidMarks, createTyreTrail, TYRE_MARK_STEP, SPIN_TYRES } from '../../src/game/skidmarks.js';
import { color } from '../../src/palette.js';

export default function run(t) {
  const scene = new THREE.Scene();
  const skids = createSkidMarks(scene);
  const wet = createSkidMarks(scene, { tint: color('wetTrack'), max: 512, life: 2.8, alpha: 0.5, width: 0.55, name: 'wet-tracks' });
  const trail = createTyreTrail();
  const dark = color('wetTrack');
  const sheen = color('wetSheen');
  const hue = new THREE.Color();
  t.seedRandom(7);
  const arrays = (m) => ({ positions: m.mesh.geometry.attributes.position.array, colors: m.mesh.geometry.attributes.color.array });
  for (let frame = 0; frame <= 900; frame++) {
    const s = frame * 0.31;                      // distance down a slide
    const x = -30 + s;
    const z = 4 + (frame % 40) * 0.05;
    const yaw = 0.1 + frame * 0.004;
    // A slide: a pair of stamps every other frame for 2 s, then a gap (the tail closes), then again.
    if (frame % 240 < 120 && frame % 2 === 0) for (const side of [-1, 1]) skids.add(x, z + side * 1.04, yaw);
    // Lone stamps, strengths, and an explicit colour.
    if (frame % 97 === 5) skids.add(x - 9, z + 7, yaw, 0.65);
    if (frame === 300) skids.add(x, z - 6, yaw, 1, sheen);
    // The wet pool, repainted per stamp, fast enough to wrap its 512.
    if (frame > 200 && frame < 700) {
      hue.copy(dark).lerp(sheen, (frame % 50) / 50);
      for (const side of [-1, 1]) wet.add(x * 0.5, -z + side * 0.83, yaw, Math.min(1, (frame % 80) / 50), hue);
      if (frame % 3 === 0) wet.add(x * 0.5 + 0.2, -z - 3, yaw, 0.4);
    }
    // A spin: the trail lays marks along each tyre's own path.
    if (frame >= 720 && frame < 800) {
      const k = frame - 720;
      trail.update({ x: 10 + k * 0.12, z: -20 + k * 0.05, yaw: k * 0.08 }, (mx, mz, myaw, strength) => skids.add(mx, mz, myaw, strength));
    }
    if (frame === 800) trail.reset();
    const dt = frame % 150 > 130 ? t.DT * 0.4 : t.DT;
    skids.update(dt);
    wet.update(dt);
    if (frame % 15 === 0) {
      t.emit(frame, { live: skids.live(), wetLive: wet.live(), trail: trail.active, TYRE_MARK_STEP, SPIN_TYRES },
        { skids: arrays(skids), wet: arrays(wet) });
    }
  }
  t.emit(901, { index: Array.from(skids.mesh.geometry.index.array), wetIndexCount: wet.mesh.geometry.index.count });
}
