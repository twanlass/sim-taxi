import * as THREE from 'three';
import { BODY_EULER_ORDER } from '../util/geo.js';
import { CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W, knockCar } from '../sim/traffic.js';

/**
 * Cars thrown through the air: a small rigid body for each one the boxing glove punches
 * (game/streetparts.js), after Tyler found the first throw "pretty stiff / static" (2026-12-24). That
 * one was a curve: the same flip, the same height, down flat on its wheels every time. Here a car is a
 * box with a mass and a spin. It is thrown, comes down on whichever corner is lowest, bounces and
 * tumbles off that, skids on its roof or its side, comes back off a wall, and bowls over the cars it
 * lands on. Then, since it has to drive off again, one left on its back hops upright.
 *
 * The lane model never hears about any of it. The car stays stunned at its own place on its own lane
 * and the body's place is its `knock` offset, which it steers out of when it pulls away as after any
 * bump (sim/traffic.js `applyKnock`); how it lies is `car.toss`, drawn only.
 */

const G = 30;                 // u/s², toy gravity: a real 9.8 at this scale hangs
const AIR_DRAG = 2.4;         // 1/s on the flat, so a throw lands near instead of a block away
const SPIN_DRAG = 0.35;       // 1/s
const BOUNCE = 0.34;
const BOUNCE_MIN = 2.2;       // u/s under which a corner just stays down
const GRIP = 0.5;             // friction, bodywork on road
const STEP = 1 / 240;
const WALL_BOUNCE = 0.45;
const REACH = 1.3;            // from the middle to where a wall is felt
const BOWL = 2.35;            // between two middles, near enough to hit
const BOWL_MIN = 4;           // u/s closing, under which it is only a nudge
const BOWL_BOUNCE = 0.4;
const FAN = 8.5;              // u/s sideways it gets as well, which clears it out of a lane
const MAX_CHAIN = 2;          // a car hit by a car hit by the punched car, and no further
const STILL = 0.22;           // s nearly still before it counts as down
const LONGEST = 3;            // s, whatever it is doing
const HOP_T = 0.5;            // s, back onto its wheels
const HOP_UP = 1.7;
const CLEAR = 4.2;            // units off the taxi before a car that has come down can be hit again
const CLEAR_MAX = 1.5;        // s, for a taxi that has stopped beside it
const SQUARE = 0.6;           // rad off its lane it may be left at

const UP = new THREE.Vector3(0, 1, 0);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const r = new THREE.Vector3();
const u = new THREE.Vector3();
const j = new THREE.Vector3();
const c = new THREE.Vector3();
const local = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const turn = new THREE.Quaternion();
const euler = new THREE.Euler();

/**
 * Half length, height and width, and how much heavier than a car. The sim's size, not `CAR_SCALE`'s: the
 * throw is tuned on it, and 9% more box stopped a punched car bowling over the next one in the queue.
 */
const SHAPES = {
  car: { l: CAR_LEN / 2, h: 0.72, w: CAR_W / 2, mass: 1 },
  truck: { l: TRUCK_LEN / 2, h: 1.35, w: TRUCK_W / 2, mass: 2.4 },
};

/**
 * @param cars    the sim's car list
 * @param taxi    never bowled over
 * @param ground  (x, z) => height of whatever a car would land on
 * @param room    (x, z) => false where there is a wall, or a river
 */
export function createTumble({ cars, taxi, ground = () => 0, room = () => true }) {
  let bodies = [];
  const on = { land: [], scrape: [], bowl: [], wall: [] };
  const tell = (what, ...args) => { for (const cb of on[what]) cb(...args); };
  const bodyOf = (car) => bodies.find((b) => b.car === car && b.phase !== 'home');

  /** The world inverse inertia of `b` on `v`, in place. */
  function spinFrom(b, v) {
    inverse.copy(b.q).invert();
    v.applyQuaternion(inverse);
    v.set(v.x * b.inv.x, v.y * b.inv.y, v.z * b.inv.z);
    return v.applyQuaternion(b.q);
  }
  /** A push of `j` at `r` from the middle. */
  function push(b, at, impulse) {
    b.v.addScaledVector(impulse, 1 / b.shape.mass);
    b.w.add(spinFrom(b, c.crossVectors(at, impulse)));
  }

  /**
   * Throw `car` at `v` u/s, turning at `w` rad/s about the world axes, and hold it for `stun` seconds.
   * A car already in the air is hit again where it is.
   */
  function launch(car, v, w, { stun = 2, chain = 0 } = {}) {
    let b = bodyOf(car);
    if (!b) {
      bodies = bodies.filter((o) => o.car !== car);
      const shape = car.isTruck ? SHAPES.truck : SHAPES.car;
      const { l, h, w: half, mass } = shape;
      b = {
        car, shape,
        p: new THREE.Vector3(car.x, ground(car.x, car.z) + h, car.z),
        q: new THREE.Quaternion().setFromEuler(euler.set(0, car.yaw, 0, BODY_EULER_ORDER)),
        v: new THREE.Vector3(), w: new THREE.Vector3(),
        inv: new THREE.Vector3(3 / (mass * (h * h + half * half)), 3 / (mass * (l * l + half * half)), 3 / (mass * (l * l + h * h))),
        phase: 'loose', t: 0, still: 0, thud: 0, scrape: 0, chain, peak: 0,
      };
      bodies.push(b);
    }
    b.phase = 'loose';
    b.t = b.still = 0;
    b.chain = Math.min(b.chain, chain);
    b.v.copy(v);
    b.w.copy(w);
    knockCar(car, 0, 0, 0, stun);
    car.v = 0;
    car.gloved = true;
    return b;
  }

  function corners(b, dt) {
    const { l, h, w } = b.shape;
    let touching = 0;
    for (let k = 0; k < 8; k++) {
      r.set(k & 1 ? l : -l, k & 2 ? h : -h, k & 4 ? w : -w).applyQuaternion(b.q);
      const under = b.floor - (b.p.y + r.y);
      if (under < 0) continue;
      touching += 1;
      u.crossVectors(b.w, r).add(b.v);
      // Out of the road a little at a time: all at once is a kick of its own.
      b.p.y += under * 0.25;
      if (u.y >= 0) continue;
      const hit = -u.y;
      if (hit > 3.5 && b.thud <= 0) { b.thud = 0.16; tell('land', b.car, hit); }
      // How hard this corner is to turn aside, up and along.
      local.crossVectors(r, UP);
      const give = 1 / b.shape.mass + spinFrom(b, local).cross(r).y;
      const n = (hit * (1 + (hit > BOUNCE_MIN ? BOUNCE : 0))) / give;
      const slide = Math.hypot(u.x, u.z);
      const rub = slide > 1e-4 ? Math.min(GRIP * n, slide / give) / slide : 0;
      push(b, r, j.set(-u.x * rub, n, -u.z * rub));
    }
    if (touching) {
      // What is left of a roll or a skid once it is on the ground.
      b.w.multiplyScalar(Math.exp(-dt * 1.6));
      const skid = Math.hypot(b.v.x, b.v.z);
      if (skid > 3 && b.scrape <= 0) { b.scrape = 0.05; tell('scrape', b.car, b.v); }
    } else {
      const slow = Math.exp(-dt * AIR_DRAG);
      b.v.x *= slow;
      b.v.z *= slow;
    }
    return touching;
  }

  /** Back off a wall. The two axes are tried apart, since the city's walls all run along one. */
  function walls(b) {
    if (!room(b.p.x, b.p.z)) return;
    for (const axis of ['x', 'z']) {
      const way = Math.sign(b.v[axis]);
      if (!way) continue;
      const x = b.p.x + (axis === 'x' ? way * REACH : 0);
      const z = b.p.z + (axis === 'z' ? way * REACH : 0);
      if (room(x, z)) continue;
      const hit = Math.abs(b.v[axis]);
      b.v[axis] *= -WALL_BOUNCE;
      // Its top keeps going when its middle stops, so it rolls back off what it hit.
      b.w[axis === 'x' ? 'z' : 'x'] *= -0.6;
      b.w.y += (axis === 'x' ? 1 : -1) * way * hit * 0.12;
      if (hit > 3) tell('wall', b.car, hit, { x, z });
    }
  }

  /** Into another car: it takes most of the speed and goes flying too, for a couple of links. */
  function bowl(b) {
    for (const other of cars) {
      if (other === b.car || other === taxi || other.crashed || other.staged || b.met?.has(other)) continue;
      const dx = other.x - b.p.x;
      const dz = other.z - b.p.z;
      const d = Math.hypot(dx, dz);
      if (d > BOWL || d < 1e-3 || b.p.y - b.shape.h - b.floor > 1.4) continue;
      const nx = dx / d;
      const nz = dz / d;
      const them = bodyOf(other);
      const theirs = them ? them.v.x * nx + them.v.z * nz
        : other.v * (Math.cos(other.yaw) * nx - Math.sin(other.yaw) * nz);
      const closing = b.v.x * nx + b.v.z * nz - theirs;
      if (closing < BOWL_MIN) continue;
      const heavy = other.isTruck ? SHAPES.truck.mass : 1;
      const blow = (1 + BOWL_BOUNCE) * closing / (1 / b.shape.mass + 1 / heavy);
      const share = blow / heavy;
      b.v.x -= nx * blow / b.shape.mass;
      b.v.z -= nz * blow / b.shape.mass;
      (b.met ??= new Set()).add(other);
      if (b.chain >= MAX_CHAIN) { knockCar(other, nx * share, nz * share, 1.5, 1); continue; }
      const up = Math.min(8, 2 + share * 0.45) / heavy;
      const roll = Math.min(5, share * 0.5) / heavy;
      // Out to whichever side it was caught on, so a row of them fans out instead of stacking up.
      const off = Math.sign(-nz * b.v.x + nx * b.v.z) || 1;
      const wide = Math.max(FAN, share * 0.6) / heavy;
      const o = launch(other, u.set(nx * share - nz * off * wide, up, nz * share + nx * off * wide).clone(),
        r.set(nz * roll, Math.sign(nx * Math.sin(other.yaw) + nz * Math.cos(other.yaw) || 1) * 1.6 / heavy, -nx * roll).clone(),
        { stun: 1.6, chain: b.chain + 1 });
      (o.met ??= new Set()).add(b.car);
      tell('bowl', other, share, { x: b.p.x + nx * d / 2, z: b.p.z + nz * d / 2, nx, nz });
    }
  }

  const upright = (b) => local.copy(UP).applyQuaternion(b.q).y;
  const headingOf = (q) => { local.set(1, 0, 0).applyQuaternion(q); return Math.atan2(-local.z, local.x); };
  const flat = (yaw) => new THREE.Quaternion().setFromEuler(euler.set(0, yaw, 0, BODY_EULER_ORDER));

  function loose(b, dt) {
    const n = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / n;
    let touching = 0;
    for (let k = 0; k < n; k++) {
      b.v.y -= G * h;
      b.p.addScaledVector(b.v, h);
      const spin = b.w.length();
      if (spin > 1e-5) b.q.premultiply(turn.setFromAxisAngle(local.copy(b.w).divideScalar(spin), spin * h)).normalize();
      b.w.multiplyScalar(Math.exp(-h * SPIN_DRAG));
      touching = corners(b, h);
    }
    walls(b);
    bowl(b);
    b.peak = Math.max(b.peak, b.p.y - b.shape.h - b.floor);
    b.still = touching && b.v.lengthSq() < 1.4 && b.w.lengthSq() < 1.6 ? b.still + dt : 0;
    if (b.still < STILL && b.t < LONGEST) return;
    // Down. On its wheels and near enough straight it can drive from here; else it hops round.
    b.from = b.q.clone();
    const off = wrap(headingOf(b.q) - b.lane);
    const level = upright(b) > 0.9;
    b.to = flat(b.lane + (level && Math.abs(off) < SQUARE ? off : Math.max(-0.35, Math.min(0.35, off))));
    b.lift = level && Math.abs(off) < SQUARE ? 0 : HOP_UP * (b.car.isTruck ? 0.6 : 1);
    b.y0 = b.p.y;
    b.phase = 'hop';
    b.t = 0;
  }

  function hop(b, dt) {
    const k = Math.min(1, b.t / (b.lift ? HOP_T : 0.15));
    const e = k * k * (3 - 2 * k);
    b.q.slerpQuaternions(b.from, b.to, e);
    b.p.y = b.y0 + (b.floor + b.shape.h - b.y0) * e + b.lift * 4 * k * (1 - k);
    if (k < 1) return;
    if (b.lift) tell('land', b.car, 3.6);
    b.phase = 'home';
    b.t = 0;
    b.high = b.floor;
    b.car.stun = Math.max(b.car.stun, 0.35);
  }

  function update(dt) {
    if (!(dt > 0)) return;
    // By index: a car bowled over joins the list as it is walked, and moves from the next frame.
    const count = bodies.length;
    for (let i = 0; i < count; i++) {
      const b = bodies[i];
      const { car } = b;
      if (car.crashed || car.staged || !car.knock) {
        if (car.toss) car.toss = null;
        car.gloved = false;
        b.gone = true;
        continue;
      }
      b.t += dt;
      b.thud -= dt;
      b.scrape -= dt;
      const base = ground(car.x, car.z);
      if (b.phase === 'home') {
        // Down with the taxi still on top of it: that was the punch's doing, and not a crash.
        if (car.gloved && (b.t > CLEAR_MAX || Math.hypot(car.x - taxi.x, car.z - taxi.z) > CLEAR)) car.gloved = false;
        // Driving back to its lane, off the pavement it came down on.
        b.high += (base - b.high) * (1 - Math.exp(-dt * 14));
        car.toss = b.high > 0.01 ? { y: b.high } : null;
        continue;
      }
      // `collisions.js` may have nudged it since, and that nudge is in the car's place already.
      const k = car.knock;
      const x0 = car.x - k.x;
      const z0 = car.z - k.z;
      b.p.x = car.x;
      b.p.z = car.z;
      b.lane = car.yaw - k.yaw;
      b.floor = base;
      if (b.phase === 'loose') loose(b, dt);
      else hop(b, dt);
      k.x = b.p.x - x0;
      k.z = b.p.z - z0;
      // Its heading for the hit test, unless it is stood on its nose and has none.
      if (Math.hypot(local.set(1, 0, 0).applyQuaternion(b.q).x, local.z) > 0.35) k.yaw = wrap(headingOf(b.q) - b.lane);
      k.vx = k.vz = k.spin = k.t = 0;
      car.v = 0;
      if (b.phase !== 'home') car.stun = Math.max(car.stun, 0.3);
      // The mesh hangs off the road under the car's middle, the body off the middle itself.
      r.set(0, -b.shape.h, 0).applyQuaternion(b.q);
      car.toss = { x: r.x, y: b.p.y + r.y, z: r.z, q: b.q };
    }
    bodies = bodies.filter((b) => !b.gone);
  }

  return {
    launch,
    update,
    /** Is this car off its wheels, or on its way back to them? */
    loose: (car) => Boolean(bodyOf(car)),
    /** 'land' (car, u/s), 'scrape' (car, velocity), 'wall' (car, u/s, at), 'bowl' (car, u/s, at). */
    listen: (what, cb) => { on[what].push(cb); },
    bodies: () => bodies,
    reset() {
      for (const b of bodies) { b.car.toss = null; b.car.gloved = false; }
      bodies = [];
    },
  };
}
