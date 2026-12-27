import * as THREE from 'three';
import { skipWhenEmpty } from '../util/emptypools.js';
import { CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W, knockCar } from '../sim/traffic.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { airbagBallGeometry, BALL_R } from '../geometry/airbagball.js';
import { addGhostOutline } from '../geometry/ghostoutline.js';
import { inkAs } from './inkclass.js';

/**
 * The airbag (shop part `airbag`): the hit that would have wrecked the taxi blows it up into a giant beach ball
 * instead. It bounces on down the street for a few seconds, over whatever is in the way, then pops, and the taxi
 * drops back onto its wheels with some HP in hand. One use: it is off the car from the moment it goes off, and
 * the garage can sell another. Tyler, 2026-12-27: "kinda like an extra life!"
 *
 * This is the bounce and the drawing. Who is saved, and when, is sim/collisions.js (`onSave`) for a car and
 * `smashGraveWall` in main.js for a wall. Where the ball goes is still the taxi's own driving, by the stick or
 * down its route: the bounce is only its height, as a ramp's or a bridge's is, so nothing in the sim leaves the
 * road. While it is up the car wears `taxi.ball`, and that is what the rest of the game asks:
 * - no contact is a hit, and no cop can bust it (sim/collisions.js, `bustByPolice`)
 * - it rolls on at `BALL_SPEED` at least, with no brakes, and comes back off walls (game/freedrive.js)
 */

/** The least speed it rolls at, u/s: over the cruise, under the gas, so it neither stops dead nor runs away. */
export const BALL_SPEED = 13;
/** How long it is up before it looks for somewhere to pop, s, and how long it will go on looking. */
export const BALL_TIME = 3.4;
const BALL_LONGEST = 6;
/** After the pop, how long nothing can be a hit, s: it may have come down beside something. */
export const BALL_GRACE = 1.2;

const G = 27;                // u/s²
const POP_UP = 13;           // u/s it goes up at as it inflates: 3.1 units, clear of a car's roof
const BOUNCE = 0.86;         // of the speed kept over a bounce...
const BOUNCE_MIN = 8.5;      // ...and never under this, or it would be a ball rolling
const OFF_CAR = 12;          // u/s off a car's roof
const OFF_TRUCK = 14.5;
const CAR_TOP = 1.75;
const TRUCK_TOP = 2.7;
const AGAIN = 0.45;          // s before the same car counts again
const KNOCK = 6.5;           // u/s a car it lands beside is pushed away at
const STUN = 1.3;            // s
const CLEAR = 3.6;           // units to the nearest car, to pop beside
const INFLATE = 0.24;        // s
const RETURN = 0.32;         // s the taxi takes to come back
const TINY = 0.02;           // the taxi's scale inside it. Not hidden: its lights are in every lit shader's count
const SQUASH = 0.34;         // how flat a hard landing gets it
const SHREDS = 42;
const SHRED_LIFE = 1.5;

const up = new THREE.Vector3(0, 1, 0);
const axis = new THREE.Vector3();
const turn = new THREE.Quaternion();
const smooth = (u) => { const t = Math.max(0, Math.min(1, u)); return t * t * (3 - 2 * t); };
/** Past 1 and back: how anything filled with air arrives. */
const swell = (u) => { const t = Math.min(1, u) - 1; return 1 + 3.2 * t * t * t + 2.2 * t * t; };

/**
 * The bounce on its own, for the tools as well as the game: height, landings, and the cars it lands on.
 * @param cars   the sim's car list
 * @param taxi   the car that is the ball
 */
export function createBallBounce({ cars, taxi }) {
  let state = null;
  const last = new Map();
  const on = { start: [], bounce: [], car: [], pop: [] };
  const tell = (what, ...args) => { for (const cb of on[what]) cb(...args); };

  /** The nearest point of `other`'s body to the ball's middle, on the flat. */
  function gapTo(other) {
    const c = Math.cos(other.yaw);
    const s = -Math.sin(other.yaw);
    const dx = taxi.x - other.x;
    const dz = taxi.z - other.z;
    const along = dx * c + dz * s;
    const over = -dx * s + dz * c;
    const l = (other.isTruck ? TRUCK_LEN : CAR_LEN) / 2;
    const w = (other.isTruck ? TRUCK_W : CAR_W) / 2;
    return Math.hypot(Math.max(0, Math.abs(along) - l), Math.max(0, Math.abs(over) - w));
  }

  function start() {
    state = { t: 0, y: 0, v: POP_UP, squash: 0, squashV: 0, bounces: 0 };
    last.clear();
    taxi.ball = true;
    taxi.stalled = false;
    taxi.stun = 0;
    tell('start');
  }

  /** Down on something `top` high: back up off it, harder or softer. */
  function rebound(speed, hit) {
    state.v = speed;
    state.squashV -= Math.min(9, 3 + hit * 0.35);
    state.bounces += 1;
  }

  function step(dt) {
    if (!state) return;
    const s = state;
    s.t += dt;
    s.v -= G * dt;
    s.y += s.v * dt;
    // A stiff spring, so each landing rings for a wobble or two.
    s.squashV += (-420 * s.squash - 13 * s.squashV) * dt;
    s.squash += s.squashV * dt;

    for (const other of cars) {
      if (other === taxi || other.crashed || other.staged) continue;
      if (Math.abs(other.x - taxi.x) > 8 || Math.abs(other.z - taxi.z) > 8) continue;
      const top = other.isTruck ? TRUCK_TOP : CAR_TOP;
      if (s.y > top) continue;
      // How wide the ball is at the height of its roof.
      const rise = s.y + BALL_R - top;
      const reach = rise <= 0 ? BALL_R : Math.sqrt(Math.max(0, BALL_R * BALL_R - rise * rise));
      const gap = gapTo(other);
      if (gap >= reach || s.t - (last.get(other) ?? -1) < AGAIN) continue;
      last.set(other, s.t);
      const hit = Math.max(0, -s.v);
      const onRoof = s.v < 0 && gap < reach * 0.5;
      if (!onRoof) {
        const dx = other.x - taxi.x;
        const dz = other.z - taxi.z;
        const d = Math.hypot(dx, dz) || 1;
        const k = (KNOCK + Math.abs(taxi.v) * 0.12) / (other.isTruck ? 2 : 1);
        const side = Math.sign(Math.cos(other.yaw) * dz + Math.sin(other.yaw) * dx) || 1;
        knockCar(other, (dx / d) * k, (dz / d) * k, side * 1.4, STUN);
      } else other.stun = Math.max(other.stun ?? 0, STUN * 0.6);
      rebound(other.isTruck ? OFF_TRUCK : OFF_CAR, hit);
      tell('car', other, { hit, onRoof, y: s.y });
    }

    if (s.y > 0 || s.v > 0) return;
    const hit = -s.v;
    s.y = 0;
    const open = !cars.some((c) => c !== taxi && !c.crashed && Math.hypot(c.x - taxi.x, c.z - taxi.z) < CLEAR);
    if ((s.t >= BALL_TIME && open && taxi.hopFrom == null) || s.t >= BALL_LONGEST) { pop(); return; }
    rebound(Math.max(BOUNCE_MIN, hit * BOUNCE), hit);
    tell('bounce', hit);
  }

  function pop() {
    if (!state) return;
    state = null;
    taxi.ball = false;
    taxi.ballGrace = BALL_GRACE;
    tell('pop');
  }

  return {
    start,
    update(dt) {
      if (taxi.ballGrace > 0) taxi.ballGrace -= dt;
      // In small steps, so a slow frame does not carry it into the road or through a roof.
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      for (let k = 0; k < n && state; k++) step(dt / n);
    },
    pop,
    state: () => state,
    /** 'start', 'bounce' (u/s), 'car' (car, { hit, onRoof, y }), 'pop'. */
    listen: (what, cb) => { on[what].push(cb); },
    /** A new run: down, and no pop. */
    reset() { state = null; taxi.ball = false; taxi.ballGrace = 0; last.clear(); },
  };
}

/**
 * @param group  the drawn taxi, shrunk away inside the ball while it is up
 * @param roadY  the road
 */
export function createAirbag({ scene, cars, taxi, group, roadY = 0 }) {
  const bounce = createBallBounce({ cars, taxi });
  const full = group.scale.x;

  // The ball on a frame of its own rather than the taxi's: the taxi leans, and is shrunk to nothing.
  const root = new THREE.Group();
  root.name = 'airbag';
  const ball = new THREE.Mesh(airbagBallGeometry(), propMaterial({ smooth: true }));
  ball.name = 'airbag-ball';
  ball.castShadow = true;
  ball.receiveShadow = true;
  ball.userData.pickable = 'taxi';
  addGhostOutline(ball);
  root.add(ball);
  root.visible = false;
  scene.add(inkAs(root, 'taxi'));

  // What is left of it: scraps of the skin, fluttering down.
  const shreds = skipWhenEmpty(new THREE.InstancedMesh(
    bakeColor(new THREE.BoxGeometry(0.62, 0.035, 0.36).toNonIndexed(), new THREE.Color(0xffffff)), propMaterial(), SHREDS));
  shreds.name = 'airbag-shreds';
  shreds.frustumCulled = false;
  shreds.castShadow = true;
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const paints = ['taxiBody', 'ballWhite', 'ballRed', 'ballBlue'].map((name) => color(name));
  const bits = Array.from({ length: SHREDS }, (_, i) => {
    shreds.setMatrixAt(i, zero);
    shreds.setColorAt(i, paints[i % paints.length]);
    return { age: Infinity, at: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), axis: new THREE.Vector3(), spin: 0, size: 1 };
  });
  scene.add(shreds);

  let back = Infinity;          // s since the pop, while the taxi comes back
  let lastX = 0;
  let lastZ = 0;
  let resting = true;
  const matrix = new THREE.Matrix4();
  const size = new THREE.Vector3();

  function burst() {
    for (const b of bits) {
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 1.5 - 0.25;
      b.axis.set(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
      b.at.set(taxi.x, roadY + (taxi.shownLift ?? 0) + BALL_R, taxi.z).addScaledVector(b.axis, BALL_R * 0.9);
      b.v.copy(b.axis).multiplyScalar(6 + Math.random() * 7);
      b.v.x += Math.cos(taxi.yaw) * taxi.v * 0.5;
      b.v.z -= Math.sin(taxi.yaw) * taxi.v * 0.5;
      b.v.y += 4;
      b.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      b.spin = 6 + Math.random() * 10;
      b.size = 0.6 + Math.random() * 0.8;
      b.age = -Math.random() * 0.03;
    }
    resting = false;
  }
  function flutter(dt) {
    if (resting) return;
    resting = true;
    bits.forEach((b, i) => {
      b.age += dt;
      if (b.age >= SHRED_LIFE) { shreds.setMatrixAt(i, zero); return; }
      resting = false;
      // Thrown hard, then it is a scrap of vinyl in the air.
      b.v.multiplyScalar(Math.exp(-dt * 2.6));
      b.v.y -= 11 * dt;
      b.at.addScaledVector(b.v, dt);
      if (b.at.y < roadY + 0.05) { b.at.y = roadY + 0.05; b.v.set(0, 0, 0); b.spin = 0; }
      b.q.premultiply(turn.setFromAxisAngle(b.axis, b.spin * dt));
      const k = b.size * Math.min(1, (SHRED_LIFE - b.age) / 0.3);
      shreds.setMatrixAt(i, matrix.compose(b.at, b.q, size.setScalar(k)));
    });
    shreds.instanceMatrix.needsUpdate = true;
  }

  bounce.listen('start', () => {
    root.visible = true;
    back = Infinity;
    ball.quaternion.identity();
    // Lying across the way it is going, so the panels turn over as it rolls.
    ball.quaternion.setFromAxisAngle(up, taxi.yaw);
    lastX = taxi.x;
    lastZ = taxi.z;
  });
  bounce.listen('pop', () => {
    root.visible = false;
    back = 0;
    // Onto its springs, as off any drop.
    taxi.bounceT = 0;
    taxi.bounceGain = 1.5;
    burst();
  });

  return {
    ...bounce,
    root,
    active: () => bounce.state() !== null,
    /** How far over the taxi's roof what floats above it has to go, world units. */
    headroom: () => (bounce.state() ? bounce.state().y + BALL_R * 2 - 1.6 : 0),
    /** Every frame, after the sim has written the taxi's transform. */
    update(dt) {
      const was = bounce.state();
      bounce.update(dt);
      flutter(dt);
      const s = bounce.state();
      if (s) {
        const deck = roadY + (taxi.shownLift ?? 0) + (taxi.kerbLift ?? 0);
        const grown = swell(s.t / INFLATE);
        // Flatter and wider on the road, longer in the air, and its foot always where the bounce says.
        const flat = 1 + Math.max(-SQUASH, Math.min(SQUASH * 0.6, s.squash));
        const wide = 1 / Math.sqrt(flat);
        root.scale.set(grown * wide, grown * flat, grown * wide);
        const middle = deck + s.y + BALL_R * grown * flat;
        root.position.set(taxi.x, middle, taxi.z);
        const dx = taxi.x - lastX;
        const dz = taxi.z - lastZ;
        const d = Math.hypot(dx, dz);
        if (d > 1e-5) ball.quaternion.premultiply(turn.setFromAxisAngle(axis.set(dz / d, 0, -dx / d), d / BALL_R));
        lastX = taxi.x;
        lastZ = taxi.z;
        group.scale.setScalar(full * Math.max(TINY, 1 - smooth(s.t / (INFLATE * 0.7))));
        group.position.y = deck + (middle - deck) * smooth(s.t / INFLATE);
      } else if (back < RETURN || was) {
        back = Math.min(RETURN, back + dt);
        group.scale.setScalar(full * Math.max(TINY, swell(back / RETURN)));
      }
    },
    /** Put it down where it is, whole, for a new run. */
    reset() {
      bounce.reset();
      root.visible = false;
      back = Infinity;
      for (const b of bits) b.age = SHRED_LIFE;
      flutter(0);
      resting = false;
      flutter(0);
      group.scale.setScalar(full);
    },
  };
}
