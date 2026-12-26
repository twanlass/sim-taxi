// game/locoflame.js: the taxi's plume (`createLocoFlame(scene)`) and the racer's
// (`{ back: CAR_LEN / 2 + 0.05 }`) through a scripted car: boost on and off, the drift kick's
// surge at each chain tier (`DRIFT_CHAIN.flame[tier]`, `tier`), a barrel roll, a flip, lift and
// pitch in the air, a crash, slow-motion frames, and the hot rod's side pipes for a stretch of each. The car's timeline is handed to the Swift side.
import * as THREE from 'three';
import { createLocoFlame, FLAME_FRAMES, FLAME_LEN, FLAME_FRAME_TIME, FLAME_LAYER_SCALES } from '../../src/game/locoflame.js';
import { TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_ROLL_PIVOT, TAXI_SIDE_PIPES } from '../../src/geometry/taxi.js';
import { CAR_LEN, DRIFT_CHAIN } from '../../src/sim/traffic.js';

const NO_CAR = { x: 0, z: 0, yaw: 0, crashed: false };

export default function run(t) {
  const scene = new THREE.Scene();
  const locoFlame = createLocoFlame(scene);
  const racerFlame = createLocoFlame(scene, { back: CAR_LEN / 2 + 0.05, name: 'racer-flame' });
  const frames = [];
  for (let frame = 0; frame <= 900; frame++) {
    const s = frame / 60;
    const driftTier = frame < 300 ? 0 : frame < 420 ? 1 : frame < 520 ? 2 : frame < 640 ? 3 : 1;
    const air = frame >= 660 && frame < 760 ? (frame - 660) / 100 : 0;
    frames.push({
      dt: frame % 90 < 12 ? t.DT * 0.4 : t.DT,
      x: 20 * Math.cos(s * 0.7), z: 14 * Math.sin(s * 0.9), yaw: s * 1.3 - 2,
      crashed: frame >= 800 && frame < 840,
      shownBarrel: air ? air * Math.PI * 2 : 0,
      shownFlip: frame >= 700 && frame < 740 ? (frame - 700) / 40 * Math.PI * 2 : 0,
      shownLift: 4 * air * (1 - air) * 10,
      shownPitch: air ? 0.5 * Math.cos(air * Math.PI) : 0.02 * Math.sin(s * 5),
      on: (frame >= 20 && frame < 120) || (frame >= 180 && frame < 600) || frame >= 650,
      surge: (frame >= 220 && frame < 260) || (frame >= 330 && frame < 400) || (frame >= 430 && frame < 500)
        || (frame >= 540 && frame < 620) || (frame >= 780 && frame < 860),
      size: DRIFT_CHAIN.flame[Math.max(0, driftTier - 1)],
      tier: Math.max(0, driftTier - 1),
      racer: frame >= 100 && frame < 500 ? { x: -s * 3, z: s * 2, yaw: 0.4 + s * 0.2, crashed: false } : null,
      sidePipes: (frame >= 60 && frame < 240) || (frame >= 560 && frame < 860) ? TAXI_SIDE_PIPES : null,
      racerOn: frame >= 150 && frame < 450 && frame % 200 > 20,
    });
  }
  t.input({ frames });
  const view = (flame) => ({
    state: { ...flame.state },
    group: t.node(flame.group),
    barrels: flame.group.children.map((b) => t.node(b)),
    frames: flame.group.children[0].children.map((f) => f.visible),
    twinFrames: flame.group.children[1].children.map((f) => f.visible),
    opacity: flame.materials[0].opacity,
    colors: flame.materials.map((m) => [m.color.r, m.color.g, m.color.b]),
  });
  frames.forEach((f, frame) => {
    locoFlame.update(f.dt, f, f.on, f.surge, f.size, f.tier);
    racerFlame.update(f.dt, f.racer ?? NO_CAR, f.racerOn);
    if (frame % 2 === 0) {
      t.emit(frame, {
        consts: { TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_HEIGHT, TAXI_ROLL_PIVOT, FLAME_FRAMES, FLAME_LEN, FLAME_FRAME_TIME, FLAME_LAYER_SCALES, TAXI_SIDE_PIPES },
        taxi: view(locoFlame), racer: view(racerFlame),
      });
    }
  });
}
