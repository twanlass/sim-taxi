import * as THREE from 'three';

/**
 * A rider getting down off the taxi the hard way: flat on the road, up, and on foot to the kerb. The
 * end of both the rider magnet's drop (game/magnet.js) and an ejection over open ground
 * (game/ejector.js).
 *
 * `d` is the way out both of them build: `{ person, home, at, yaw, t, phase, cadence }`, where `home` is
 * the world point the figure's slot is parked at (their kerb) and `at` is where the figure is.
 */

const LIE = 0.28;            // s flat on the road
const RISE = 0.36;           // s getting up
const RUN_V = 8.5;           // u/s to the kerb
const FADE = 0.35;           // s
const Y = new THREE.Vector3(0, 1, 0);
const q = new THREE.Quaternion();
const v = new THREE.Vector3();

/** The figure to a world pose, through the kerb point its slot is parked at. */
export function putFigure(person, home, position, quaternion) {
  person.group.position.copy(position).sub(home);
  person.group.quaternion.copy(quaternion);
}

/** They have just hit the ground at `d.at`. Pointing at the kerb, so getting up is the first step there. */
export function landRider(d) {
  d.phase = 'down';
  d.t = 0;
  d.cadence = 0;
  d.at.y = d.home.y;
  d.yaw = Math.atan2(d.home.x - d.at.x, d.home.z - d.at.z);
}

/** One frame from the landing on. True once they are gone. */
export function walkItOff(d, dt) {
  const { person } = d;
  if (d.phase === 'down' || d.phase === 'rise') {
    const rising = d.phase === 'rise';
    person.dive(d.phase, rising ? Math.min(1, d.t / RISE) : d.t);
    // `dive` poses along the figure's own +z; turn that to the kerb and stand it where they fell.
    person.group.quaternion.premultiply(q.setFromAxisAngle(Y, d.yaw));
    v.copy(person.group.position).applyAxisAngle(Y, d.yaw);
    person.group.position.copy(d.at).sub(d.home).add(v);
    if (!rising && d.t >= LIE) { d.phase = 'rise'; d.t = 0; } else if (rising && d.t >= RISE) {
      d.at.copy(person.group.position).add(d.home);
      d.phase = 'run'; d.t = 0;
    }
    return false;
  }
  if (d.phase === 'run') {
    const dx = d.home.x - d.at.x;
    const dz = d.home.z - d.at.z;
    const left = Math.hypot(dx, dz);
    if (left > 0.05) {
      const step = Math.min(left, RUN_V * dt);
      d.at.x += dx / left * step;
      d.at.z += dz / left * step;
      d.cadence += dt * 20;
      person.group.rotation.set(0, Math.atan2(dx, dz), 0);
      person.group.position.copy(d.at).sub(d.home);
      person.group.position.y = person.run(d.cadence);
      return false;
    }
    const { y } = person.group.rotation;
    person.rest();
    person.group.rotation.y = y;
    d.phase = 'fade'; d.t = 0;
  }
  person.setOpacity(Math.max(0, 1 - d.t / FADE));
  return d.t >= FADE;
}
