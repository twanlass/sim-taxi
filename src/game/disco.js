import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { KERB_H } from '../city/ground.js';
import { blockBounds, GRID_I, GRID_J, halfRoadZ, lineX, riverBanks } from '../city/grid.js';
import { bridgeLines, deckHeightAt } from '../city/river.js';
import { ROAD_Y, CABIN_TOP, CABIN_X, CAR_LEN, CAR_W } from '../sim/traffic.js';
import { DISCO_R } from '../geometry/rooftoys.js';
import { MIRROR_LIGHT } from '../geometry/mirrorball.js';
import { BODY_TOP } from '../geometry/damage.js';
import { BILLBOARD } from './camera.js';
import { buildWallPlanes, heightAt, wallHit } from './sightline.js';
import { createSparkles } from './sparkles.js';

/**
 * The disco ball (shop part `disco`): a mirror ball leaning off the back of the roof. It turns, its tiles
 * flash (geometry/mirrorball.js) and throw stars (game/sparkles.js), it throws spots of light over the road,
 * the walls and the traffic, and everybody it passes dances: riders on the kerb (game/fares.js) and whoever
 * is playing on the courts (game/hoopers.js), both of whom ask `dancingAt`.
 *
 * Every spot is the end of a beam from the ball: some thrown down at the road, which bend up a wall that
 * stands in their way, and some thrown level or higher, which land on a wall or nowhere. There is no beam
 * drawn between the two (Tyler ruled out rays through the air).
 */
export const DANCE_REACH = 15;
const SPIN = 1.5;                 // rad/s
const FLOOR = 14;                 // beams at the road
const HIGH = 16;                  // and at the walls
const SPOTS = FLOOR + HIGH;
const HIGH_REACH = 13;            // a street and its sidewalks
const COLORS = ['discoPink', 'discoBlue', 'discoGold', 'discoGreen'];
// How strong the light is, in full sun and after dark or under a storm.
const DAY = 0.55;
const NIGHT = 0.8;
// Clear of the surface it lies on.
const PROUD = 0.07;
const STAR = 2.1;                 // the long arms of a big star, world units: ~30 px across at play zoom, faded ends and all

let floor = null;                 // { x, z } of the ball while it is on, for everyone who might dance
/** Is this spot within sight of the music? */
export const dancingAt = (x, z) => floor !== null && Math.hypot(x - floor.x, z - floor.z) < DANCE_REACH;

/**
 * What a spot lies on at (x, z): the road, a block's own top (paving, lawns and courts are within 0.06 of each
 * other), a bridge's deck, or null over open water. Blocks reach `LIP` past their kerb, since a spot half on the
 * kerb has to lie on the higher half or be cut off by it.
 */
const LIP = 0.4;
function groundUnder(x, z) {
  const banks = riverBanks();
  if (banks && z > banks.z0 && z < banks.z1) {
    if (!bridgeLines().some((i) => Math.abs(x - lineX(i)) < halfRoadZ(i))) return null;
    return deckHeightAt(x, z).y + ROAD_Y;
  }
  for (let i = 0; i < GRID_I; i++) {
    for (let j = 0; j < GRID_J; j++) {
      const b = blockBounds(i, j);
      if (x > b.x0 - LIP && x < b.x1 + LIP && z > b.z0 - LIP && z < b.z1 + LIP) return KERB_H + 0.06;
    }
  }
  return ROAD_Y;
}

/** The car standing over (x, z), and whether it is the cabin that is: `{ y }` of the metal there, or null. */
function carOver(cars, x, z) {
  for (const car of cars) {
    if (car.isTaxi || car.isTruck || car.crashed) continue;
    const dx = x - car.x; const dz = z - car.z;
    if (dx * dx + dz * dz > 4) continue;
    const cos = Math.cos(car.yaw); const sin = Math.sin(car.yaw);
    const along = dx * cos - dz * sin;
    if (Math.abs(along) > CAR_LEN / 2 || Math.abs(dx * sin + dz * cos) > CAR_W / 2) continue;
    return Math.abs(along - CABIN_X) < CAR_LEN / 4 ? CABIN_TOP : BODY_TOP;
  }
  return null;
}

/**
 * @param scene   where the spots go
 * @param taxi    the taxi's car object
 * @param fitted  () => whether the ball is on
 * @param setSpin (radians) => the drawn ball
 * @param back    how far behind the taxi's middle the ball is
 * @param ballAt  (out) => the drawn ball's middle, in the world
 * @param walls   () => the meshes whose walls catch the light
 * @param cars    () => the traffic
 * @param sun     the way to the sun, any length
 * @param dark    () => 0 in full sun to 1 at night or under a storm
 */
export function createDisco({
  scene, taxi, fitted = () => false, setSpin = () => {}, back = 0, ballAt = () => null,
  walls = () => [], cars = () => [], sun = null, dark = () => 0,
}) {
  // Additive, so they are light on whatever is there rather than paint over it.
  const mesh = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2),
    unlitMaterial({ color: '#FFFFFF', transparent: true, opacity: DAY, blending: THREE.AdditiveBlending, depthWrite: false }),
    SPOTS,
  );
  mesh.name = 'disco-spots';
  mesh.frustumCulled = false;     // it moves, and three only measures an instanced mesh once (CLAUDE.md)
  mesh.visible = false;
  // Each colour times itself: deeper, so that it is still pink where it lands on a pale wall or a wet road.
  for (let k = 0; k < SPOTS; k++) { const c = color(COLORS[k % COLORS.length]).clone(); mesh.setColorAt(k, c.multiply(c)); }
  const stars = createSparkles({ count: 6 });
  stars.mesh.visible = false;
  scene.add(mesh, stars.mesh);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const ball = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  // The disc lies face up. These stand it against a wall facing +X (its own x runs down) and +Z.
  const FACING = { x: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2), z: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2) };
  const hit = { t: 0, wall: null };
  let planes = null;
  let clock = 0;

  /** The widest spot, up to `size`, that stays on the wall it is centred on at height `y`. */
  const fits = (wall, x, y, z, size) => {
    const solid = (off) => (wall === 'x' ? heightAt(x - 0.3, z + off) : heightAt(x + off, z - 0.3)) > y + 0.3;
    for (const share of [1, 0.6, 0.3]) if (solid(size * share) && solid(-size * share)) return size * share;
    return 0;
  };

  return {
    mesh,
    stars,
    update(dt) {
      clock += dt;
      const on = fitted() && !taxi.crashed && !taxi.staged;
      floor = on ? { x: taxi.x - Math.cos(taxi.yaw) * back, z: taxi.z + Math.sin(taxi.yaw) * back } : null;
      mesh.visible = stars.mesh.visible = on;
      if (!on) return;
      setSpin(clock * SPIN);
      const night = dark();
      MIRROR_LIGHT.uDark.value = night;
      if (sun) MIRROR_LIGHT.uSun.value.copy(sun).normalize();
      mesh.material.opacity = THREE.MathUtils.lerp(DAY, NIGHT, night);
      planes ??= buildWallPlanes(...walls());
      if (!ballAt(ball)) ball.set(floor.x, 2.9, floor.z);
      stars.update(dt, { at: ball, radius: DISCO_R * 1.18, face: BILLBOARD, size: STAR });
      const traffic = cars();
      const tall = ball.y - ROAD_Y;
      for (let k = 0; k < SPOTS; k++) {
        // Two rings turning opposite ways, breathing in and out, each spot stretched along its beam.
        const high = k >= FLOOR;
        const outer = k % 2;
        const a = (k / (high ? HIGH : FLOOR)) * Math.PI * 2 + clock * (outer ? 0.9 : -1.25);
        const dx = Math.cos(a); const dz = -Math.sin(a);
        const swell = Math.sin(clock * 1.7 + k * 2.1);
        const reach = high ? HIGH_REACH : (outer ? 7.2 : 4) + swell * 0.9;
        const slope = high ? 0.12 + 0.2 * swell : -tall / reach;
        wallHit(planes, ball.x, ball.y, ball.z, dx, dz, slope, reach, hit);
        p.set(ball.x + dx * hit.t, ball.y + slope * hit.t, ball.z + dz * hit.t);
        let size = outer ? 0.85 : 0.6;
        if (hit.wall) {
          size = fits(hit.wall, p.x, p.y, p.z, size);
          p[hit.wall] += PROUD + k * 0.002;
          q.copy(FACING[hit.wall]);
          // Drawn out along the wall by a beam that meets it at a slant.
          const slant = Math.min(1.8, 1 / Math.max(0.4, Math.abs(hit.wall === 'x' ? dx : dz)));
          s.set(size * (hit.wall === 'x' ? 1 : slant), 1, size * (hit.wall === 'x' ? slant : 1));
        } else if (high || hit.t < reach) {
          s.setScalar(0);
        } else {
          const h = heightAt(p.x, p.z);
          const ground = groundUnder(p.x, p.z);
          // Across the roof of a car that is in the way, no wider than the roof.
          const metal = carOver(traffic, p.x, p.z);
          if (metal !== null) size = Math.min(size, 0.55);
          // Not on top of anything else: a spot there would be a disc hanging in the air beside it.
          else if (h > 0.6 || ground === null) size = 0;
          p.y = (metal ?? Math.max(ground ?? 0, h)) + PROUD + k * 0.002;
          q.setFromAxisAngle(Y, a);
          s.set(size * (metal !== null ? 1 : outer ? 1.5 : 1.25), 1, size);
        }
        mesh.setMatrixAt(k, m.compose(p, q, s));
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    reset() { floor = null; },
  };
}
