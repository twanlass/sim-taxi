import * as THREE from 'three';
import { tongueGeometry } from '../geometry/ejectorseat.js';
import { ROAD_Y } from '../sim/traffic.js';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';

/**
 * What a power slide on the chrome wheels has charged (`DRIFT_CHARGE`, game/freedrive.js), off both rear
 * wheels: nothing at first, then orange, blue and pink sparks, thicker each time, with a pop as each step
 * lands (the order is Tyler's, 2027-01-02, and so is the plain drift showing none).
 * The colour is the whole read-out, so it is said twice. The sparks alone were not enough: they are
 * additive and bloomed, and filmed at play zoom the blue and the orange both came out near white. So a
 * flat flare in the plain colour stands at each wheel as well, outside the bloom.
 */
const TINTS = [null, 'slideCharge1', 'slideCharge2', 'slideCharge3'].map((name) => name && color(name));
const PER_S = [0, 60, 80, 110];      // sparks, both wheels together
const BACK = 1.15;                   // the rear wheels, world units off the taxi's middle
const SIDE = 0.95;
const FLARE = [0, 0.8, 1.05, 1.35];  // the flare's size at each step

export function createSlideSparks({ sparks, group, onStep = () => {} }) {
  const shape = tongueGeometry(0.34, 1.25).rotateZ(-Math.PI / 2);
  const flares = [-1, 1].map((side) => {
    const mesh = new THREE.Mesh(shape, unlitMaterial({ color: '#FFFFFF' }));
    mesh.name = `taxi-slide-flare-${side > 0 ? 'right' : 'left'}`;
    // Car-local: the wheel's ground contact, before the group's own scale.
    mesh.position.set(-1.25, 0.3, side * 0.86);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.userData.pickable = 'taxi';
    group.add(mesh);
    return mesh;
  });
  let owed = 0;
  let was = 0;
  let clock = 0;
  let pop = 0;

  const throwAt = (car, side, count, reach, level) => {
    const fx = Math.cos(car.yaw);
    const fz = -Math.sin(car.yaw);
    const y = ROAD_Y + (car.kerbLift ?? 0);
    sparks.burst(car.x - fx * BACK - fz * side * SIDE, y + 0.1, car.z - fz * BACK + fx * side * SIDE,
      car.yaw, count, car.v, { floor: y, reach, lift: 1.2 + 0.25 * level, tint: TINTS[level] });
  };

  return {
    flares,
    update(car, dt, live) {
      const on = live && Boolean(car.slideCharging);
      const level = on ? car.slideLevel : 0;
      clock += dt;
      pop = Math.max(0, pop - dt * 5);
      if (on) {
        if (level > was) {
          for (const side of [-1, 1]) throwAt(car, side, 8, 1.2, level);
          pop = 1;
          onStep(level);
        }
        owed += PER_S[level] * dt;
        for (; owed >= 1; owed--) throwAt(car, Math.random() < 0.5 ? -1 : 1, 1, 0.8, level);
      } else owed = 0;
      was = level;
      flares.forEach((mesh, n) => {
        mesh.visible = level > 0;
        if (!mesh.visible) return;
        mesh.material.color.copy(TINTS[level]);
        const lick = 1 + 0.22 * Math.sin(clock * 53 + n * 2) + 0.12 * Math.sin(clock * 31 + n);
        const size = FLARE[level] * (1 + 0.6 * pop);
        mesh.scale.set(size * lick, size, size);
      });
    },
    /** The kick: a charged slide goes off in the colour it had reached. */
    fire(car) {
      if (!car.kickCharge) return;
      for (const side of [-1, 1]) throwAt(car, side, 5 + 4 * car.kickCharge, 1.5, car.kickCharge);
    },
  };
}
