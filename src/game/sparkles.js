import * as THREE from 'three';
import { createStarMaterial, GLINT_CORE } from './glint.js';

/**
 * Four-point stars popping off something shiny: the mirror ball's, on the street (game/disco.js) and in
 * the garage. The ball is about eight pixels across at play zoom, so its tiles flash without anybody
 * seeing which one. The star is what carries it: the one the taxi flashes as it leaves the garage
 * (glint.js), on the same slow fade and small turn, and several times the size of the ball.
 *
 * **Few and slow beats many and quick.** The first cut popped six a second, a third of them big, each gone
 * in 0.42 s. Nobody saw a star, only a fizz on the ball (Tyler, 2026-12-25). Now one flashes about every half
 * second and lingers, a big one and a small one in turn, so there is nearly always exactly one to look at.
 *
 * One instanced mesh. A star's life is its **size**, up fast and down slower, and not its strength:
 * `instanceColor` has no alpha and a strength a star would be a material a star.
 */
const LIFE = 0.7;
const PEAK = 0.14;
const SPIN = 0.45;                // the turn across a life, as the glint's

export function createSparkles({ count = 4, every = 0.45 }) {
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), createStarMaterial('glint', GLINT_CORE, 1), count);
  mesh.name = 'disco-stars';
  mesh.frustumCulled = false;     // it moves (CLAUDE.md)
  mesh.renderOrder = 6;           // with the glint: light, drawn over what it lands on
  const stars = Array.from({ length: count }, () => ({ t: Infinity, x: 0, y: 0, size: 1, tilt: 0 }));
  const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const p = new THREE.Vector3(); const s = new THREE.Vector3();
  const right = new THREE.Vector3(); const up = new THREE.Vector3();
  const Z = new THREE.Vector3(0, 0, 1);
  let next = 0; let turn = 0; let seed = 1;
  // Its own stream: a sparkle is not a reason to reshuffle a run.
  const roll = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  return {
    mesh,
    stars,
    /**
     * @param at     the ball's middle, in the mesh's parent's space
     * @param radius the ball's
     * @param face   the quaternion that turns +Z to the camera
     * @param size   the long arms of a full-size star
     */
    update(dt, { at, radius, face, size, standoff = radius * 1.2 }) {
      next -= dt;
      if (next <= 0) {
        next = every * (0.75 + 0.5 * roll());
        const star = stars[turn % count];
        // Anywhere on the half of the ball that faces the camera, thinning toward the rim.
        const a = roll() * Math.PI * 2; const r = Math.sqrt(roll()) * 0.75;
        star.t = 0; star.x = Math.cos(a) * r; star.y = Math.sin(a) * r;
        star.size = turn++ % 2 ? 0.55 : 1;
        star.tilt = 0.3 + (roll() - 0.5) * 0.5;
      }
      right.set(1, 0, 0).applyQuaternion(face); up.set(0, 1, 0).applyQuaternion(face);
      stars.forEach((star, k) => {
        star.t += dt;
        const level = star.t >= LIFE ? 0 : star.t < PEAK ? 1 - (1 - star.t / PEAK) ** 2 : (1 - (star.t - PEAK) / (LIFE - PEAK)) ** 1.6;
        p.copy(at).addScaledVector(right, star.x * radius).addScaledVector(up, star.y * radius)
          .addScaledVector(s.set(0, 0, 1).applyQuaternion(face), standoff);
        q.setFromAxisAngle(Z, star.tilt + SPIN * (star.t / LIFE)).premultiply(face);
        mesh.setMatrixAt(k, m.compose(p, q, s.setScalar(size * star.size * level)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
