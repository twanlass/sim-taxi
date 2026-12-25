import * as THREE from 'three';
import { DISCO_R } from '../geometry/rooftoys.js';
import { MIRROR_LIGHT } from '../geometry/mirrorball.js';
import { BILLBOARD } from './camera.js';
import { createSparkles } from './sparkles.js';

/**
 * The disco ball (shop part `disco`): a mirror ball leaning off the back of the roof. It turns, its tiles
 * flash (geometry/mirrorball.js) and throw stars (game/sparkles.js), and everybody it passes dances: riders
 * on the kerb (game/fares.js) and whoever is playing on the courts (game/hoopers.js), both of whom ask
 * `dancingAt`.
 *
 * It throws no light on the street. It used to, as coloured discs on the road and then on walls and cars
 * too, and they never read as light (Tyler, 2026-12-25): docs/gameplay-history.md.
 */
export const DANCE_REACH = 15;
const SPIN = 1.5;                 // rad/s
const STAR = 2.1;                 // the long arms of a big star, world units: ~30 px across at play zoom, faded ends and all

let floor = null;                 // { x, z } of the ball while it is on, for everyone who might dance
/** Is this spot within sight of the music? */
export const dancingAt = (x, z) => floor !== null && Math.hypot(x - floor.x, z - floor.z) < DANCE_REACH;

/**
 * @param scene   where the stars go
 * @param taxi    the taxi's car object
 * @param fitted  () => whether the ball is on
 * @param setSpin (radians) => the drawn ball
 * @param back    how far behind the taxi's middle the ball is
 * @param ballAt  (out) => the drawn ball's middle, in the world
 * @param sun     the way to the sun, any length
 * @param dark    () => 0 in full sun to 1 at night or under a storm
 */
export function createDisco({
  scene, taxi, fitted = () => false, setSpin = () => {}, back = 0, ballAt = () => null, sun = null, dark = () => 0,
}) {
  const stars = createSparkles({ count: 6 });
  stars.mesh.visible = false;
  scene.add(stars.mesh);
  const ball = new THREE.Vector3();
  let clock = 0;

  return {
    stars,
    update(dt) {
      clock += dt;
      const on = fitted() && !taxi.crashed && !taxi.staged;
      floor = on ? { x: taxi.x - Math.cos(taxi.yaw) * back, z: taxi.z + Math.sin(taxi.yaw) * back } : null;
      stars.mesh.visible = on;
      if (!on) return;
      setSpin(clock * SPIN);
      MIRROR_LIGHT.uDark.value = dark();
      if (sun) MIRROR_LIGHT.uSun.value.copy(sun).normalize();
      if (!ballAt(ball)) ball.set(floor.x, 2.9, floor.z);
      stars.update(dt, { at: ball, radius: DISCO_R * 1.18, face: BILLBOARD, size: STAR });
    },
    reset() { floor = null; },
  };
}
