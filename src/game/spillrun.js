import * as THREE from 'three';
import { PERSON_HIP } from '../geometry/person.js';

// The rider knocked out of a rammed robo-taxi (game/robotaxi.js `disable`): up through the roof, two
// somersaults in a ball, down on their feet, and the last of the way at a sprint (Tyler, 2026-12-28: "the
// rider should pop out in a fun somersault flip and run to the nearest corner for pickup").
//
// The old spill was the delivered rider's exit, whose run is a fixed 0.7 s whatever the distance. From
// the middle of a block that was 25 units a second, a slide more than a run.

const ROOF = 2.7;          // units up, about the roof they come out of
const APEX = 3.4;          // units over that at the top: clear of the tallest of them and its sign
const AIR = 1.05;          // s
const FLIPS = 2;
// Long, since they are thrown the way the taxi was driving (fares.js `robotSpill`): at the old 4.6 it
// was nearly all run, and read as a hop.
const LEAP = 16;           // units of ground the flight covers, at most...
const LEAP_SHARE = 0.85;   // ...and never more of the way than this
const GIVE = 0.14;         // s crouched on the landing
const RUN_SPEED = 11;      // units/s
const RUN_MOST = 1.5;      // s: someone with a long way to go sprints harder

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const yawQ = new THREE.Quaternion();
const flipQ = new THREE.Quaternion();
const hip = new THREE.Vector3();

const plan = (dx, dz) => {
  const far = Math.hypot(dx, dz);
  const leap = Math.min(LEAP, far * LEAP_SHARE);
  return { far, leap, run: Math.min(RUN_MOST, (far - leap) / RUN_SPEED) };
};

/** Seconds from the roof to the kerb, for a car (dx, dz) from the corner. */
export const spillSeconds = (dx, dz) => AIR + GIVE + plan(dx, dz).run;

/**
 * Pose `figure` `t` seconds after it left a car standing at (dx, dz) from the figure's own spot on the
 * kerb. Holds at the kerb once it is there.
 */
export function poseSpill(figure, t, dx, dz) {
  const { far, leap, run } = plan(dx, dz);
  const { group } = figure;
  const yaw = Math.atan2(-dx, -dz);
  // `left` 1 at the car, 0 on the kerb.
  const at = (gone) => 1 - gone / (far || 1);
  if (t < AIR) {
    const u = Math.max(0, t) / AIR;
    // Opens out for the take-off and the landing, a ball in between, and turns fastest in the ball.
    const tuck = Math.sin(Math.PI * u) ** 0.6;
    figure.perch(t, 1, tuck);
    const turn = u - Math.sin(2 * Math.PI * u) / (2 * Math.PI) * 0.6;
    yawQ.setFromAxisAngle(Y, yaw);
    flipQ.setFromAxisAngle(X, FLIPS * 2 * Math.PI * turn);
    group.quaternion.copy(yawQ).multiply(flipQ);
    // About the hips, or the feet stay put and the head draws the circle.
    const left = at(leap * u);
    const y = ROOF * (1 - u) + 4 * APEX * u * (1 - u);
    hip.set(0, PERSON_HIP, 0).applyQuaternion(group.quaternion);
    group.position.set(dx * left - hip.x, y + PERSON_HIP - hip.y, dz * left - hip.z);
    group.scale.setScalar(Math.min(1, 0.35 + u * 5));
    return;
  }
  const since = t - AIR;
  if (since < GIVE) {
    const k = Math.sin(Math.PI * Math.min(1, since / GIVE));
    figure.run(0);
    group.rotation.set(0, yaw, 0);
    group.position.set(dx * at(leap), 0, dz * at(leap));
    group.scale.set(1 + 0.16 * k, 1 - 0.28 * k, 1 + 0.16 * k);
    return;
  }
  const k = run > 0 ? Math.min(1, (since - GIVE) / run) : 1;
  const bob = figure.run((since - GIVE) * 24);
  group.rotation.y = yaw;
  const left = at(leap + (far - leap) * k);
  group.position.set(dx * left, bob, dz * left);
}
