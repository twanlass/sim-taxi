import * as THREE from 'three';
import { MAGNET, MAGNET_TIP, ZAP_SHAPES, beamGeometry, zapGeometry } from '../geometry/magnet.js';
import { PERSON_HIP } from '../geometry/person.js';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { makeRng } from '../util/rng.js';
import { landRider, putFigure, walkItOff } from './riderfall.js';
import { createCarForces, createSpring } from './partsprings.js';

/**
 * The rider magnet (shop part `magnet`). Tyler, 2026-12-24: "a big red magnet mounted to the trunk;
 * riders fly off the curb and snap to it then flail about as the taxi drives around. then on drop off,
 * it's as if the magnet turns off and they fall to the ground and walk off like normal", with "a little
 * zapping energy effect between the prongs to show it's on / off".
 *
 * The figure is the fare's own, off its pooled slot, so nothing is created. game/fares.js still owns
 * the ride (who, when, what it pays) and calls in at three points: `reaches` widens the pickup, `grab`
 * takes the figure in place of the run to the door, and `release` hands it back at the far end
 * with the way out for it to step. Everything between is `update`, which main.js calls after the taxi's transform is
 * final for the frame, so the rider cannot trail a frame behind the thing they are stuck to.
 */

/** How far from the taxi a rider's kerb can be and still fly, in units. Half a block and a bit: the
 *  taxi has to be on the rider's own street, and no longer has to reach their corner. */
export const MAGNET_REACH = 13;
// The pull ("should dramatically suck riders off the curb", Tyler 2026-12-24). A beat in which the bolt has
// them and they are dragged up off their feet, shaking, and then gone, back first.
const GRIP = 0.34;           // s
const GRIP_UP = 0.75;        // units off the ground by the end of it
const FLY = 0.34;            // s from there to the magnet
const FLY_ARC = 1.1;         // units of hop over the straight line there
const STRETCH = 0.55;        // how much longer they are drawn along the way they are going, mid-flight
// The hit: the magnet rocked back on its bolts, both of them squashed.
const HIT_ROCK = 7.5;        // rad/s
const HIT_SQUASH = 9;        // 1/s
const FULL_FLAIL_V = 16;     // u/s at which the legs are streaming flat out
const BACK = 0.3;            // the figure's back, behind its own axis
// Held off the tips by the arc rather than on them: at 0 the prongs came out through their ribs.
const OFF_TIPS = 0.36;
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

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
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
 * @param rock    (tilt, sway, squash) => the drawn magnet on its bolts, `mount` being the frame that moves
 */
export function createMagnet({ taxi, group, mount = null, fitted = () => false, rock = null }) {
  let rider = null;          // { person, home, from, turn, t }
  let clock = 0;
  let swing = 0;
  let swingV = 0;
  let lastYaw = taxi.yaw;
  let sinceDrop = Infinity;
  let sinceSnap = Infinity;
  const listeners = [];
  // On its bolts: tilted back by the gas and forward by the brake, leaning out of turns, knocked by kerbs.
  const forces = createCarForces(taxi, group);
  const tilt = createSpring({ k: 75, c: 3.4, min: -0.5, max: 0.34 });
  const lean = createSpring({ k: 75, c: 3.4, min: -0.5, max: 0.5 });
  const squash = createSpring({ k: 420, c: 13, min: -0.35, max: 0.3 });
  const frame = mount ?? group;

  let zap = null;
  let beam = null;
  if (mount) {
    const rng = makeRng(4107);
    zap = new THREE.Mesh(zapGeometry(() => rng.next()), unlitMaterial({ color: color('magnetZap') }));
    zap.name = 'taxi-magnet-zap';
    zap.position.set(MAGNET_TIP.x, MAGNET_TIP.y, 0);
    zap.frustumCulled = false;
    zap.userData.pickable = 'taxi';
    zap.visible = false;
    mount.add(zap);
    beam = new THREE.Mesh(beamGeometry(() => rng.next()), unlitMaterial({ color: color('magnetZap') }));
    beam.name = 'taxi-magnet-beam';
    beam.frustumCulled = false;
    beam.visible = false;
  }

  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const way = new THREE.Vector3(1, 0, 0);
  const backFirst = new THREE.Quaternion();
  const flown = new THREE.Quaternion();
  const basis = new THREE.Matrix4();
  const right = new THREE.Vector3();
  const face = new THREE.Vector3();
  const head = new THREE.Vector3();
  /** Turned so a figure's back leads along `dir`, head up. */
  function faceAway(out, dir) {
    face.copy(dir).negate();
    right.crossVectors(Y, face);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    head.crossVectors(face, right);
    out.setFromRotationMatrix(basis.makeBasis(right, head, face));
  }

  const on = () => fitted() && !taxi.crashed && !taxi.staged;

  /** Where a hanging figure's own origin (its feet) is this frame, in the world, and how it is turned. */
  function hangPose(position, quaternion) {
    group.updateMatrixWorld();
    frame.getWorldQuaternion(quaternion).multiply(HANG).multiply(roll.setFromAxisAngle(Z, swing));
    // Held by the small of the back, a little over the hips, so the legs have something to swing from.
    v.set(0, PERSON_HIP * 1.15, -BACK - OFF_TIPS).applyQuaternion(quaternion);
    position.set(MAGNET_TIP.x, MAGNET_TIP.y, 0);
    frame.localToWorld(position).sub(v);
  }

  function carry(dt) {
    const { person } = rider;
    rider.t += dt;
    hangPose(spot, q);
    const u = Math.min(1, (rider.t - GRIP) / FLY);
    person.dangle(clock * (u < 1 ? 1.5 : 1), u < 1 ? 0.6 : Math.min(1, Math.abs(taxi.v) / FULL_FLAIL_V));
    let long = 0;
    if (u < 1) {
      // Back first, so the arms and legs are left behind reaching for the kerb.
      way.subVectors(spot, rider.from).normalize();
      faceAway(backFirst, way);
      const g = Math.min(1, rider.t / GRIP);
      if (u <= 0) {
        spot.copy(rider.from).addScaledVector(way, 0.7 * g * g);
        spot.y = rider.from.y + GRIP_UP * smooth(g);
        const shake = 0.09 * g;
        spot.x += Math.sin(clock * 71) * shake;
        spot.z += Math.cos(clock * 59) * shake;
        q.slerpQuaternions(rider.turn, backFirst, smooth(g) * 0.7);
      } else {
        v.copy(rider.from).addScaledVector(way, 0.7);
        v.y = rider.from.y + GRIP_UP;
        spot.lerpVectors(v, spot, u * u * (0.5 + 0.5 * u));
        spot.y += Math.sin(u * Math.PI) * FLY_ARC;
        const s = smooth(Math.max(0, (u - 0.6) / 0.4));
        flown.slerpQuaternions(rider.turn, backFirst, 0.7 + 0.3 * Math.min(1, u * 3));
        // From the hang back towards the flight: `slerpQuaternions` copies its first argument in before it
        // reads the second, so `q` cannot be both the answer and the far end.
        q.slerp(flown, 1 - s);
        long = STRETCH * Math.sin(u * Math.PI);
      }
    } else if (!rider.stuck) {
      rider.stuck = true;
      sinceSnap = 0;
      swingV += 7;
      // The way they came in, in the taxi's own frame, is the way the magnet is knocked.
      const fx = Math.cos(taxi.yaw);
      const fz = -Math.sin(taxi.yaw);
      tilt.v -= (way.x * fx + way.z * fz) * HIT_ROCK;
      lean.v += (way.x * -fz + way.z * fx) * HIT_ROCK;
      squash.v -= HIT_SQUASH;
      for (const cb of listeners) cb({ x: spot.x, y: spot.y + PERSON_HIP, z: spot.z });
    }
    putFigure(person, rider.home, spot, q);
    // Drawn out along their own back on the way in, flattened against it on the hit.
    const deep = 1 + long + squash.x;
    person.group.scale.set(1 - long * 0.35 - squash.x * 0.5, 1 - long * 0.35 - squash.x * 0.5, deep);
    if (beam) drawBeam(u < 1);
  }

  /** The bolt that has hold of them, from between the tips to the small of their back. */
  function drawBeam(live) {
    beam.visible = live;
    if (!live) return;
    beam.position.set(MAGNET_TIP.x, MAGNET_TIP.y, 0);
    frame.localToWorld(beam.position);
    v.set(0, PERSON_HIP, 0).applyQuaternion(q).add(spot).sub(beam.position);
    const far = v.length();
    beam.quaternion.setFromUnitVectors(X, v.divideScalar(far || 1));
    const wide = 0.7 + 0.5 * Math.min(1, rider.t / GRIP);
    beam.scale.set(far, wide, wide);
    const n = (Math.floor(clock * BOLT_HZ * 1.6) * 3) % ZAP_SHAPES;
    const { boltLength } = beam.geometry.userData;
    beam.geometry.setDrawRange(n * boltLength, boltLength);
  }

  /** How the magnet stands this frame: the drive's push on it, and a rider it is straining after. */
  function standUp(dt) {
    const { along, side, jolt } = forces.update(dt);
    const going = Math.min(1, Math.abs(taxi.v) / 12);
    let back = along * 0.0095 + going * 0.035 * Math.sin(clock * 8.3);
    let right = side * 0.013 + going * 0.03 * Math.sin(clock * 6.1);
    if (rider && !rider.stuck) {
      const dx = rider.from.x - taxi.x;
      const dz = rider.from.z - taxi.z;
      const d = Math.hypot(dx, dz) || 1;
      const fx = Math.cos(taxi.yaw);
      const fz = -Math.sin(taxi.yaw);
      const strain = 0.42 + 0.08 * Math.sin(clock * 47);
      back -= (dx * fx + dz * fz) / d * strain;
      right += (dx * -fz + dz * fx) / d * strain;
    }
    // Slower with somebody hanging off the end of it.
    tilt.k = lean.k = rider?.stuck ? 48 : 75;
    tilt.v += jolt * 0.35;
    tilt.step(back, dt);
    lean.step(right, dt);
    squash.step(0, dt);
    rock?.(tilt.x, lean.x, 1 + squash.x);
  }

  /** One frame of the way out. True once the rider is gone. */
  function fall(d, dt) {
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
      q.slerp(d.turn, 1 - Math.min(1, d.t / 0.35));
      putFigure(person, d.home, d.at, q);
      if (d.at.y <= d.home.y) {
        landRider(d);
      }
      return false;
    }
    return walkItOff(d, dt);
  }

  function drawZap(size = zapSize()) {
    zap.visible = size > 0;
    if (!zap.visible) return;
    zap.scale.set(size, size, 1);
    // A step of 3 round 8 shapes visits them all and never shows two neighbours running.
    const n = (Math.floor(clock * BOLT_HZ) * 3) % ZAP_SHAPES;
    const { boltLength } = zap.geometry.userData;
    zap.geometry.setDrawRange(n * boltLength, boltLength);
  }
  /** Dying, `s` seconds in: thinner, and out for more of each stutter as it goes. */
  const fizzle = (s) => {
    const left = 1 - s / FIZZLE;
    return Math.sin(s * 55) + Math.sin(s * 23) < 2 * left - 0.9 ? 0.45 + 0.55 * left : 0;
  };
  function zapSize() {
    const live = on();
    let size = 0;
    if (live) {
      if (sinceDrop < FIZZLE) size = fizzle(sinceDrop);
      else if (sinceDrop > FIZZLE + OFF) size = 1;
      if (rider) size = 1;
      if (sinceSnap < FLARE) size = 1 + 0.9 * (1 - sinceSnap / FLARE);
    }
    return size;
  }

  return {
    /** In the garage, `s` seconds after it was switched on there: a flare between the tips that dies away. */
    test(dt, s) {
      clock += dt;
      if (zap) drawZap(s < 0 || s > FLARE + FIZZLE ? 0 : s < FLARE ? 1 + 0.9 * (1 - s / FLARE) : fizzle(s - FLARE));
    },
    on,
    zap,
    /** The bolt that pulls a rider in. In the world, so it is main.js's to add to the scene. */
    beam,
    /** Whether a rider at `kerb` is close enough to be pulled off it. */
    reaches: (car, kerb) => on() && Math.hypot(car.x - kerb.x, car.z - kerb.z) < MAGNET_REACH,
    /** Take a rider's figure off their kerb. `home` is the world point their slot is parked at. */
    grab(person, home) {
      const at = person.group.position.clone().add(home);
      rider = { person, home: home.clone(), from: at, turn: person.group.quaternion.clone(), t: 0, stuck: false };
      sinceDrop = Infinity;
    },
    /** Whether anybody is on it, or on their way. */
    busy: () => rider !== null,
    holding: (person) => rider !== null && rider.person === person,
    /**
     * Let go, and answer the fall, for the caller to `step`: from where they are to `home`, the point the
     * slot has just been parked at. With no `home` they are simply off it: a wreck, a cleared board.
     */
    release(person, home = null) {
      if (!rider || rider.person !== person) return null;
      rider = null;
      if (beam) beam.visible = false;
      person.group.scale.setScalar(1);
      // Rid of the weight, it springs up.
      tilt.v -= 3;
      sinceDrop = 0;
      sinceSnap = Infinity;
      if (!home) return null;
      const from = new THREE.Vector3();
      const turn = new THREE.Quaternion();
      hangPose(from, turn);
      const fx = Math.cos(taxi.yaw);
      const fz = -Math.sin(taxi.yaw);
      const push = taxi.v * CARRY - 1.2;
      const d = {
        person, home: home.clone(), at: from, turn, t: 0, phase: 'fall', vy: 1.5, vx: fx * push, vz: fz * push,
        // Face down pointing at the kerb, so getting up is the first step of walking there.
        yaw: Math.atan2(home.x - from.x, home.z - from.z), cadence: 0,
        step: (dt) => fall(d, dt),
      };
      return d;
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
      if (fitted()) standUp(dt);
      if (rider) carry(dt);
      if (zap) drawZap();
    },
    /** A rider has just hit the magnet: main.js's shake and buzz. */
    onSnap: (cb) => { listeners.push(cb); },
    reset() {
      for (const s of [tilt, lean, squash, forces]) s.reset();
      rock?.(0, 0, 1);
      if (beam) beam.visible = false;
      rider = null; sinceDrop = sinceSnap = Infinity; swing = swingV = 0; lastYaw = taxi.yaw;
    },
  };
}
