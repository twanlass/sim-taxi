import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { ROAD_Y } from '../sim/traffic.js';
import { heightAt } from './sightline.js';

/**
 * The disco ball (shop part `disco`): a mirror ball leaning off the back of the roof. It turns, it throws spots of
 * light round the taxi, and everybody it passes dances: riders on the kerb (game/fares.js) and whoever is
 * playing on the courts (game/hoopers.js), both of whom ask `dancingAt`.
 */
export const DANCE_REACH = 15;
const SPIN = 1.5;                 // rad/s
const SPOTS = 14;
const COLORS = ['discoPink', 'discoBlue', 'discoGold', 'discoGreen'];

let floor = null;                 // { x, z } of the ball while it is on, for everyone who might dance
/** Is this spot within sight of the music? */
export const dancingAt = (x, z) => floor !== null && Math.hypot(x - floor.x, z - floor.z) < DANCE_REACH;

/**
 * @param scene   where the spots go
 * @param taxi    the taxi's car object
 * @param fitted  () => whether the ball is on
 * @param setSpin (radians) => the drawn ball
 * @param back    how far behind the taxi's middle the ball is, which is where its light comes from
 */
export function createDisco({ scene, taxi, fitted = () => false, setSpin = () => {}, back = 0 }) {
  // Discs lying on the road. Additive, so they are light on whatever is there rather than paint over it.
  const mesh = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2),
    unlitMaterial({ color: '#FFFFFF', transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false }),
    SPOTS,
  );
  mesh.name = 'disco-spots';
  mesh.frustumCulled = false;     // it moves, and three only measures an instanced mesh once (CLAUDE.md)
  mesh.visible = false;
  for (let k = 0; k < SPOTS; k++) mesh.setColorAt(k, color(COLORS[k % COLORS.length]));
  scene.add(mesh);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  let clock = 0;

  return {
    mesh,
    update(dt) {
      clock += dt;
      const on = fitted() && !taxi.crashed && !taxi.staged;
      floor = on ? { x: taxi.x - Math.cos(taxi.yaw) * back, z: taxi.z + Math.sin(taxi.yaw) * back } : null;
      mesh.visible = on;
      if (!on) return;
      setSpin(clock * SPIN);
      for (let k = 0; k < SPOTS; k++) {
        // Two rings turning opposite ways, breathing in and out, each spot stretched along its beam.
        const outer = k % 2;
        const a = (k / SPOTS) * Math.PI * 2 + clock * (outer ? 0.9 : -1.25);
        const r = (outer ? 7.2 : 4) + Math.sin(clock * 1.7 + k * 2.1) * 0.9;
        p.set(floor.x + Math.cos(a) * r, 0, floor.z - Math.sin(a) * r);
        const h = heightAt(p.x, p.z);
        // Not on a roof or up a wall: a spot there would be a disc hanging in the air beside it.
        const size = h > 0.6 ? 0 : (outer ? 0.85 : 0.6);
        p.y = Math.max(ROAD_Y, h) + 0.07 + k * 0.002;
        q.setFromAxisAngle(Y, a);
        s.set(size * (outer ? 1.5 : 1.25), 1, size);
        mesh.setMatrixAt(k, m.compose(p, q, s));
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
    reset() { floor = null; },
  };
}
