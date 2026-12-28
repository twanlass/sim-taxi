import * as THREE from 'three';
import { MONSTER } from '../geometry/streettaxi.js';
import { TAXI_SCALE } from '../geometry/taxi.js';

/**
 * The monster wheels wearing out (Tyler, 2026-12-27: "some parts should wear out. How do we com that to players?").
 *
 * A set is good for so many flattened cars (`lasts` in game/upgrades.js). Each car counts itself down over the taxi,
 * which main.js does, and there is no meter. This is what the *wheels* say about it: over the last WORN cars they go
 * soft one after another, wobble on their hubs, thump, smoke, and let the taxi down on its left side. The last car
 * bursts them: once the taxi is back on the road all four fly off, and it drops onto the wheels they went on over.
 *
 * They wait for the landing because a taxi that changes wheels on top of a car has nothing under it. Drawn only, like
 * the climb (game/rollover.js): worn wheels steer, grip and flatten as well as new ones, so there is no reason to
 * save the last few. What flies is under the taxi's own group, as a torn off magnet is (game/partloss.js), so the
 * crash replay and the highlights have it on tape.
 *
 * Pure of the DOM and the renderer, for tools/probe.mjs.
 */

export const WORN = 5;         // cars from the end that it starts to show
const DROP = 0.46;             // units a wheel gone right down lets its corner down
const THUMP = 0.09;            // and bounces it, once a turn
const WOBBLE = 0.4;            // rad off its axle
const BULGE = 0.28;            // of its width, wider
// Which goes first, and how far down each goes in the end: the left side's two, or the taxi would sink level and
// stop looking lame just as it gets worse.
const ORDER = [
  { front: false, side: -1, sink: 1 }, { front: true, side: 1, sink: 0.3 },
  { front: true, side: -1, sink: 0.85 }, { front: false, side: 1, sink: 0.2 },
];
const PUFF_EVERY = 1.7;        // units driven between puffs off a soft wheel
const WAIT = 1.2;              // s after the last car before they go without a landing
const G = 34;                  // u/s², the thrown cars' (game/tumble.js)
const HOP = 5;                 // u/s the taxi is kicked up by as they go
const BOUNCE = 0.3;
const LIFE = 1.9;              // s the wheels fly for
const SHRINK = 0.3;            // s of that, going
const R = MONSTER.r * TAXI_SCALE;
const ALONG = MONSTER.axle * TAXI_SCALE;
const ACROSS = MONSTER.z * TAXI_SCALE;

/** How soft the `k`th wheel to go is, 0 to 1, with `left` cars left in the set. */
export const softness = (left, k) => Math.max(0, Math.min(1, (WORN + 1 - left - k) / 2));

/**
 * @param taxi    its `limp` is written here, `{ lift, roll, pitch }`, and read by sim/traffic.js
 * @param group   the drawn taxi
 * @param wheels  its four monster wheels (`userData.front`, `userData.side`)
 * @param loose   (on) => the four that fly, shown or not
 * @param left    () => cars left in the set, 0 without one
 * @param onPuff  ({ x, z, soft }) => void, a soft wheel smoking
 * @param onBurst (at) => void, all four gone, `at` where each was. Take the part off here
 * @param onBounce (at) => void, one of them hitting the road
 */
export function createTireWear({ taxi, group, wheels, loose, left, roadY = 0, onPuff = () => {}, onBurst = () => {}, onBounce = () => {}, rng = Math.random }) {
  taxi.limp = { lift: 0, roll: 0, pitch: 0 };
  let due = 0;                 // s left to wait for a landing, once the last car is under
  let fall = null;             // the taxi coming down onto its old wheels
  let bodies = [];
  let gone = 0;                // units driven since the last puff
  const inverse = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const unit = new THREE.Vector3(1, 1, 1);
  const wheelAt = ({ front, side }) => wheels.find((w) => Boolean(w.userData.front) === front && w.userData.side === side);

  function sag(dt) {
    const n = left();
    const sinks = { l: 0, r: 0, f: 0, b: 0 };
    let sum = 0;
    ORDER.forEach((o, k) => {
      const w = wheelAt(o);
      // Right down between the last car and the burst.
      const soft = n > 0 || due ? softness(n, k) : 0;
      if (!w?.visible) return;
      // `rotation.z` is the wheel's own roll (geometry/taxi.js), so a tilt that goes round with it is a bent hub.
      const turn = w.rotation.z;
      w.rotation.x = WOBBLE * soft * Math.cos(turn);
      w.rotation.y = WOBBLE * soft * Math.sin(turn);
      w.scale.set(1, 1, 1 + BULGE * soft);
      const down = soft * (DROP * o.sink - THUMP * Math.abs(Math.sin(turn / 2 + k)));
      sum += down;
      sinks[o.side < 0 ? 'l' : 'r'] += down;
      sinks[o.front ? 'f' : 'b'] += down;
    });
    taxi.limp.lift = -sum / 4;
    taxi.limp.roll = Math.atan2(sinks.r - sinks.l, 4 * ACROSS);
    taxi.limp.pitch = Math.atan2(sinks.b - sinks.f, 4 * ALONG);
    if (!(softness(n, 0) >= 1) || n <= 0 || taxi.staged) return;
    gone += taxi.v * dt;
    if (gone < PUFF_EVERY) return;
    gone = 0;
    const o = ORDER[rng() < 0.65 || softness(n, 2) < 0.5 ? 0 : 2];
    const c = Math.cos(taxi.yaw);
    const s = -Math.sin(taxi.yaw);
    const a = o.front ? ALONG : -ALONG;
    onPuff({ x: taxi.x + c * a - s * o.side * ACROSS, z: taxi.z + s * a + c * o.side * ACROSS, soft: softness(n, 1) });
  }

  function burst() {
    group.updateMatrixWorld(true);
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    bodies = ORDER.map((o) => {
      const from = wheelAt(o);
      const at = new THREE.Vector3();
      const turn = new THREE.Quaternion();
      const size = new THREE.Vector3();
      from.matrixWorld.decompose(at, turn, size);
      // Off its own side, the front pair on ahead and the back pair left behind.
      const out = o.side * (5.5 + 2.5 * rng());
      const on = taxi.v * (o.front ? 0.95 : 0.45) + (o.front ? 3 : -2);
      return {
        o, at, turn, t: 0, v: new THREE.Vector3(fx * on - fz * out, 9 + 5 * rng(), fz * on + fx * out),
        spin: new THREE.Vector3(fz * o.side * 5 - fx * 2, 3 * o.side, -fx * o.side * 5 - fz * 2).add(axis.set(fz, 0, -fx).multiplyScalar(8)),
      };
    });
    const rise = MONSTER.lift * TAXI_SCALE + taxi.limp.lift;
    fall = { y: rise, v: HOP };
    onBurst(bodies.map((b) => b.at.clone()));
    // The part is off now, and `rideHeight` with it: held up by this instead, from the same height.
    Object.assign(taxi.limp, { lift: rise, roll: 0, pitch: 0 });
    const drawn = loose(true);
    for (const b of bodies) b.mesh = drawn.find((m) => Boolean(m.userData.front) === b.o.front && m.userData.side === b.o.side);
    place();
  }

  /** Each wheel where it is in the world, in the frame of a taxi the sim has already moved. */
  function place() {
    group.updateMatrixWorld();
    inverse.copy(group.matrixWorld).invert();
    for (const b of bodies) {
      const k = TAXI_SCALE * Math.min(1, Math.max(0.001, (LIFE - b.t) / SHRINK));
      world.compose(b.at, b.turn, unit.setScalar(k)).premultiply(inverse);
      world.decompose(b.mesh.position, b.mesh.quaternion, b.mesh.scale);
    }
  }

  function fly(dt) {
    for (const b of bodies) {
      b.t += dt;
      b.v.y -= G * dt;
      b.at.addScaledVector(b.v, dt);
      // Low enough that one lying down is not left hanging.
      const floor = roadY + R * 0.7;
      if (b.at.y < floor && b.v.y < 0) {
        if (b.v.y < -4) onBounce(b.at);
        b.at.y = floor;
        b.v.y = b.v.y < -3 ? -b.v.y * 0.55 : 0;
        b.v.x *= 0.8; b.v.z *= 0.8;
        b.spin.multiplyScalar(0.8);
      }
      const w = b.spin.length();
      if (w > 1e-4) b.turn.premultiply(spin.setFromAxisAngle(axis.copy(b.spin).divideScalar(w), w * dt));
    }
    if (bodies[0].t >= LIFE) { bodies = []; loose(false); return; }
    place();
  }

  function settle(dt) {
    fall.v -= G * dt;
    fall.y += fall.v * dt;
    if (fall.y <= 0) {
      fall.y = 0;
      if (fall.v > -3) fall = null; else fall.v *= -BOUNCE;
    }
    taxi.limp.lift = fall?.y ?? 0;
  }

  return {
    /** The last car in the set is under the wheels. */
    spent() { if (!due) due = WAIT; },
    /** Back on the road with all four, off a car (game/rollover.js `onLand`). */
    landed() { if (due) due = Math.min(due, 1e-3); },
    /** Every frame, after the sim has placed the taxi. */
    update(dt) {
      if (due && !taxi.crashed && !taxi.staged && (due -= dt) <= 0) {
        due = 0;
        // Something else may have taken them off meanwhile.
        if (wheels.some((w) => w.visible)) burst();
      }
      if (fall) settle(dt); else sag(dt);
      if (bodies.length) fly(dt);
    },
    flying: () => bodies.length > 0,
    /** A new run, or a new taxi. */
    reset() {
      due = 0;
      gone = 0;
      fall = null;
      if (bodies.length) { bodies = []; loose(false); }
      Object.assign(taxi.limp, { lift: 0, roll: 0, pitch: 0 });
    },
  };
}
