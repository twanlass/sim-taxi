import * as THREE from 'three';
import { MAGNET, MAGNET_TIP, ZAP_SHAPES, zapGeometry } from '../geometry/magnet.js';
import { PERSON_HIP } from '../geometry/person.js';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { makeRng } from '../util/rng.js';

/**
 * The rider magnet (shop part `magnet`). Tyler, 2026-12-24: "a big red magnet mounted to the trunk;
 * riders fly off the curb and snap to it then flail about as the taxi drives around. then on drop off,
 * it's as if the magnet turns off and they fall to the ground and walk off like normal", with "a little
 * zapping energy effect between the prongs to show it's on / off".
 *
 * The figure is the fare's own, off its pooled slot, so nothing is created. game/fares.js still owns
 * the ride (who, when, what it pays) and calls in at four points: `reaches` widens the pickup, `grab`
 * takes the figure in place of the run to the door, `release` hands it back at the far end, and `fall`
 * plays the way out. Everything between is `update`, which main.js calls after the taxi's transform is
 * final for the frame, so the rider cannot trail a frame behind the thing they are stuck to.
 */

/** How far from the taxi a rider's kerb can be and still fly, in units. Half a block and a bit: the
 *  taxi has to be on the rider's own street, and no longer has to reach their corner. */
export const MAGNET_REACH = 13;
const FLY = 0.42;            // s from the kerb to the magnet
const FLY_ARC = 1.7;         // units of hop over the straight line there
const FULL_FLAIL_V = 16;     // u/s at which the legs are streaming flat out
const BACK = 0.3;            // the figure's back, behind its own axis
const SWING_K = 60;          // the hang's spring, 1/s²: about 1.2 swings a second
const SWING_DAMP = 3.2;
const SWING_PER_YAW = 0.3;   // rad of swing per rad/s the taxi turns
const SWING_MAX = 0.75;
const FIZZLE = 0.9;          // s the arc takes to die at a drop-off
const OFF = 0.5;             // s it then stays dead
const FLARE = 0.35;          // s
const BOLT_HZ = 16;
// The way out.
const GRAVITY = 30;
const CARRY = 0.3;           // share of the taxi's speed they keep, letting go
const LIE = 0.28;            // s flat on the road
const RISE = 0.36;           // s getting up
const RUN_V = 8.5;           // u/s to the kerb
const FADE = 0.35;           // s

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const smooth = (t) => t * t * (3 - 2 * t);

// The hang, in the taxi's frame: back to the prongs, face the way they point.
const hangFace = new THREE.Vector3(-Math.cos(MAGNET.lift), Math.sin(MAGNET.lift), 0);
const hangUp = new THREE.Vector3(Math.sin(MAGNET.lift), Math.cos(MAGNET.lift), 0);
const HANG = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(hangUp.clone().cross(hangFace), hangUp, hangFace));

/**
 * @param taxi    the taxi's car object (speed, yaw, staged, crashed)
 * @param group   the drawn taxi, whose transform the rider hangs off
 * @param mount   what the arc is parented to, or null for none (the headless tools)
 * @param fitted  () => whether the magnet is on the taxi
 */
export function createMagnet({ taxi, group, mount = null, fitted = () => false }) {
  let rider = null;          // { person, home, from, turn, t }
  let clock = 0;
  let swing = 0;
  let swingV = 0;
  let lastYaw = taxi.yaw;
  let sinceDrop = Infinity;
  let sinceSnap = Infinity;
  const listeners = [];

  let zap = null;
  if (mount) {
    const rng = makeRng(4107);
    zap = new THREE.Mesh(zapGeometry(() => rng.next()), unlitMaterial({ color: color('magnetZap') }));
    zap.name = 'taxi-magnet-zap';
    zap.position.set(MAGNET_TIP.x, MAGNET_TIP.y, 0);
    zap.frustumCulled = false;
    zap.userData.pickable = 'taxi';
    zap.visible = false;
    mount.add(zap);
  }

  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const spot = new THREE.Vector3();

  const on = () => fitted() && !taxi.crashed && !taxi.staged;

  /** Where a hanging figure's own origin (its feet) is this frame, in the world, and how it is turned. */
  function hangPose(position, quaternion) {
    group.updateMatrixWorld();
    quaternion.copy(group.quaternion).multiply(HANG).multiply(roll.setFromAxisAngle(Z, swing));
    // Held by the small of the back, a little over the hips, so the legs have something to swing from.
    v.set(0, PERSON_HIP * 1.15, -BACK).applyQuaternion(quaternion);
    position.set(MAGNET_TIP.x, MAGNET_TIP.y, 0);
    group.localToWorld(position).sub(v);
  }

  /** The figure to a world pose, through the kerb point its slot is parked at. */
  function put(person, home, position, quaternion) {
    person.group.position.copy(position).sub(home);
    person.group.quaternion.copy(quaternion);
  }

  function carry(dt) {
    const { person } = rider;
    rider.t += dt;
    hangPose(spot, q);
    const u = Math.min(1, rider.t / FLY);
    person.dangle(clock, Math.min(1, Math.abs(taxi.v) / FULL_FLAIL_V));
    if (u < 1) {
      // Off the kerb slowly and onto the magnet fast, the way a paperclip goes, turning over once.
      const pull = u * u * (0.4 + 0.6 * u);
      spot.lerpVectors(rider.from, spot, pull);
      spot.y += Math.sin(u * Math.PI) * FLY_ARC;
      q.slerpQuaternions(rider.turn, q, smooth(u));
      q.multiply(roll.setFromAxisAngle(Z, (1 - smooth(u)) * Math.PI * 2));
    } else if (!rider.stuck) {
      rider.stuck = true;
      sinceSnap = 0;
      swingV += 5;
      for (const cb of listeners) cb();
    }
    put(person, rider.home, spot, q);
  }

  function drawZap() {
    const live = on();
    let size = 0;
    if (live) {
      if (sinceDrop < FIZZLE) {
        // Dying: thinner, and out for more of each stutter as it goes.
        const left = 1 - sinceDrop / FIZZLE;
        size = Math.sin(sinceDrop * 55) + Math.sin(sinceDrop * 23) < 2 * left - 0.9 ? 0.45 + 0.55 * left : 0;
      } else if (sinceDrop > FIZZLE + OFF) size = 1;
      if (rider) size = 1;
      if (sinceSnap < FLARE) size = 1 + 0.9 * (1 - sinceSnap / FLARE);
    }
    zap.visible = size > 0;
    if (!zap.visible) return;
    zap.scale.set(size, size, 1);
    // A step of 3 round 8 shapes visits them all and never shows two neighbours running.
    const n = (Math.floor(clock * BOLT_HZ) * 3) % ZAP_SHAPES;
    const { boltLength } = zap.geometry.userData;
    zap.geometry.setDrawRange(n * boltLength, boltLength);
  }

  return {
    on,
    zap,
    /** Whether a rider at `kerb` is close enough to be pulled off it. */
    reaches: (car, kerb) => on() && Math.hypot(car.x - kerb.x, car.z - kerb.z) < MAGNET_REACH,
    /** Take a rider's figure off their kerb. `home` is the world point their slot is parked at. */
    grab(person, home) {
      const at = person.group.position.clone().add(home);
      rider = { person, home: home.clone(), from: at, turn: person.group.quaternion.clone(), t: 0, stuck: false };
      sinceDrop = Infinity;
    },
    holding: (person) => rider !== null && rider.person === person,
    /**
     * Let go, and answer the fall for `fall` to play: from where they are to `home`, the point the
     * slot has just been parked at. With no `home` they are simply off it: a wreck, a cleared board.
     */
    release(person, home = null) {
      if (!rider || rider.person !== person) return null;
      rider = null;
      sinceDrop = 0;
      sinceSnap = Infinity;
      if (!home) return null;
      const from = new THREE.Vector3();
      const turn = new THREE.Quaternion();
      hangPose(from, turn);
      const fx = Math.cos(taxi.yaw);
      const fz = -Math.sin(taxi.yaw);
      const push = taxi.v * CARRY - 1.2;
      return {
        person, home: home.clone(), at: from, turn, t: 0, phase: 'fall', vy: 1.5, vx: fx * push, vz: fz * push,
        // Face down pointing at the kerb, so getting up is the first step of walking there.
        yaw: Math.atan2(home.x - from.x, home.z - from.z), cadence: 0,
      };
    },
    /** One frame of the way out. True once the rider is gone. */
    fall(d, dt) {
      const { person } = d;
      d.t += dt;
      if (d.phase === 'fall') {
        d.vy -= GRAVITY * dt;
        d.at.x += d.vx * dt;
        d.at.z += d.vz * dt;
        d.at.y = Math.max(d.home.y, d.at.y + d.vy * dt);
        person.dangle(clock, 0.5);
        // Turning over onto their front as they come down: what they land in is `dive`'s own lie.
        q.setFromAxisAngle(Y, d.yaw).multiply(roll.setFromAxisAngle(v.set(1, 0, 0), 1.4));
        q.slerpQuaternions(d.turn, q, Math.min(1, d.t / 0.35));
        put(person, d.home, d.at, q);
        if (d.at.y <= d.home.y) {
          d.phase = 'down'; d.t = 0;
          d.yaw = Math.atan2(d.home.x - d.at.x, d.home.z - d.at.z);
        }
        return false;
      }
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
        const step = Math.min(left, RUN_V * dt);
        if (left > 0.05) {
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
    },
    /** Every frame, once the taxi is where it will be drawn. */
    update(dt) {
      clock += dt;
      sinceDrop += dt;
      sinceSnap += dt;
      if (dt > 0) {
        const turn = Math.atan2(Math.sin(taxi.yaw - lastYaw), Math.cos(taxi.yaw - lastYaw)) / dt;
        lastYaw = taxi.yaw;
        const to = Math.max(-SWING_MAX, Math.min(SWING_MAX, turn * SWING_PER_YAW));
        swingV += ((to - swing) * SWING_K - swingV * SWING_DAMP) * dt;
        swing = Math.max(-1.1, Math.min(1.1, swing + swingV * dt));
      }
      if (rider) carry(dt);
      if (zap) drawZap();
    },
    /** A rider has just hit the magnet: main.js's shake and buzz. */
    onSnap: (cb) => { listeners.push(cb); },
    reset() { rider = null; sinceDrop = sinceSnap = Infinity; swing = swingV = 0; lastYaw = taxi.yaw; },
  };
}
