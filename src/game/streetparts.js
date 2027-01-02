import * as THREE from 'three';
import { CAR_LEN, CAR_W, TRUCK_LEN, DRIFT_CHAIN, airborneHeight } from '../sim/traffic.js';
import { DRIFT_KICK } from './freedrive.js';
import { GLOVE } from '../geometry/boxingglove.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { createCarForces, createSpring } from './partsprings.js';
import { createTumble } from './tumble.js';

/**
 * The shop's parts on the street: what each one *does* once it is on the taxi, apart from the shop
 * that sells it (src/game/upgrades.js and src/garage/) and the meshes that draw it (geometry/taxi.js
 * `setParts`). Tyler, 2026-12-24: one-off parts that "really change the build", not upgrade levels,
 * so every part here is owned or not, and a level over 0 means owned.
 *
 * The ids are the shop's (agreed with the garage thread, 2026-12-24): `bar` ram bar, `engine` hot rod,
 * `jet` rocket engine, `tyres` chrome wheels, `monster` monster wheels (game/rollover.js), `cham` chameleon paint, and the new `glove`, `magnet`, `oil`, `eject`, `spoiler`, `goose`,
 * `disco`, `skis`, `siren`, the `paint` exhaust and the hats (`sombrero`, `beanie`, `cowboy`, `dog`, `mohawk`, `fez`, and the drive-through's `burger`). The ram bar, hot rod, rocket and wheels are numbers on the drive and live in `gearFor`
 * (game/upgrades.js); the extra `life` is game/extralife.js; the rest are behaviours, and live here.
 *
 * Pure of the DOM and the renderer, over the sim's own car objects, so tools/probe.mjs can run them.
 */

// `disco` and `skis` share the goose's spot on the roof, `jet` and `eject` and `spoiler` the magnet's on the trunk, and there is one hat at a time
// and one item (`spot`, game/upgrades.js), so `all` is the goose, the magnet, the sombrero and the oil.
const NOT_IN_ALL = ['monster', 'jet', 'eject', 'spoiler', 'disco', 'skis', 'siren', 'beanie', 'cowboy', 'dog', 'mohawk', 'fez', 'burger', 'life'];
export const PART_IDS = Object.freeze(['bar', 'engine', 'jet', 'tyres', 'monster', 'cham', 'glove', 'magnet', 'oil', 'eject', 'spoiler', 'goose', 'disco', 'skis', 'siren', 'paint', 'sombrero', 'beanie', 'cowboy', 'dog', 'mohawk', 'fez', 'burger', 'life']);

/**
 * What the spoiler gives a landing: `{ seconds, speed }` of the drift's own first kick, or null for one too slow
 * to be a jump. A hop off a barricade or a kerb gets a shorter one than Big Air, off a bridge or a ramp truck.
 * `top` is the taxi's Loco speed, and `cruise` its speed off the button.
 */
export function landingKick({ v, big }, top, cruise) {
  if (!big && v <= cruise) return null;
  return { seconds: big ? DRIFT_CHAIN.carry[0] : LAND_HOP, speed: Math.max(v, top * DRIFT_KICK) };
}
const LAND_HOP = 0.35;

/**
 * `?parts=glove,magnet` (or `all`) puts parts on the taxi without going to the shop, for testing.
 * Answers `{ id: 1 }` for each one named, or null when the param is absent. Unknown names are
 * dropped rather than refused: a typo should leave the rest working. Of two that share a spot, the last named wins.
 */
export function partsFromUrl(search) {
  const raw = new URLSearchParams(search).get('parts');
  if (raw === null) return null;
  const names = raw === 'all' ? PART_IDS.filter((id) => !NOT_IN_ALL.includes(id)) : raw.split(',').map((s) => s.trim()).filter((s) => PART_IDS.includes(s));
  return Object.fromEntries(names.map((id) => [id, 1]));
}

// --- The boxing glove -----------------------------------------------------------------------------
//
// Tyler, 2026-12-24: "something that lets you actually ram cars out of the way (like a big red
// boxing glove on a spring that attached to your front bumper!!!)". So a car about to be hit nose
// first is punched clear of the taxi's line instead, and the taxi pays nothing and keeps its speed.
// Front only: a cop ramming the boot, a car turning into the flank, a T-bone the taxi drives into
// side on are all still hits. What it buys is the tailgate and the car stopped in the lane, which is
// most of what a clumsy Loco run hits.
//
// Fired off the gap that will be left *when the glove lands*, not the gap now, so it reaches out
// further the faster the two are closing.
//
// The punched car is a loose body from then on (game/tumble.js): it goes up and over, lands on whatever
// corner is lowest, bounces, skids, comes back off walls and bowls over the cars behind it. The bump's
// own knock (`knockCar`) was tried first and carried a car 2.1 units against an envelope of 2.31, so at
// Loco the taxi clipped what it had just punched. While it is loose it is `gloved`: collisions.js still
// keeps the bodies apart, but neither charges the taxi nor slows it.
//
// It swings, too. Straight ahead only felt like a ram bar on a stick (Tyler, 2026-12-24), so the glove
// turns up to AIM_MAX to either side for a car it can touch: the next lane over, one nosing out of a
// side street. And each punch costs a wind-up: the glove snaps back up over the bumper and sits there
// cocked for the rest of GLOVE_REARM. A car on its way into the nose is worth saving that for, so
// nothing off to the side is punched while one is coming.

/** How far ahead of the nose the glove reaches at full stretch, in world units. */
export const GLOVE_REACH = (GLOVE.mountX + GLOVE.reach + GLOVE.depth) * TAXI_SCALE - CAR_LEN / 2;
const GLOVE_OUT = 0.07;      // s from rest to full stretch
const GLOVE_HOLD = 0.06;     // s held out
const GLOVE_BACK = 0.14;     // s snapping back past rest
const GLOVE_LOOSE = 0.4;     // s springing out of the cock to rest, once it is ready
const GLOVE_REARM = 0.8;    // s from one punch to the next can fire: the cool down
const GLOVE_MIN_V = 2.5;     // u/s the taxi has to be going: a parked taxi does not punch the kerb
const GLOVE_LEAD = 0.12;     // s ahead the gap is judged at, on top of GLOVE_OUT
const GLOVE_SIDE = CAR_W * 1.15; // how far off the taxi's line a car still counts as in front of it
const AIM_MAX = 0.82;        // rad either side of the nose, 47 degrees: the next lane over is 4 units off
const AIM_FAT = 1.4;         // half the fist and half a car: how much nearer than its middle it is touched
// The throw, in u/s and rad/s, for a car; a truck is heavier and takes less (`TRUCK`).
const THROW_SIDE = 12.5;     // out of the taxi's line
const THROW_ON = 6;          // and down the road, plus a share of the closing speed
const THROW_ON_SHARE = 0.36;
const THROW_ON_MAX = 14;
const THROW_UP = 11.5;
const THROW_ROLL = 7.5;      // over, the way it is going: once round in the air, and whatever is left on landing
const THROW_TWIST = 4;       // round, by how far off its middle it was hit
const SKITTLE = 9;           // units on that a car behind the punched one is worth throwing it at
const TRUCK = { side: 1.1, on: 0.6, up: 0.42, roll: 0.2 };
const PUNCH_STUN = 2;        // s

/** The glove's stretch, 0..1, `t` seconds after it fired: out fast, held, and snapped back to rest. */
export function gloveStretch(t) {
  if (t < 0) return 0;
  if (t < GLOVE_OUT) return Math.sin((t / GLOVE_OUT) * Math.PI / 2);
  if (t < GLOVE_OUT + GLOVE_HOLD) return 1;
  const u = (t - GLOVE_OUT - GLOVE_HOLD) / GLOVE_BACK;
  return u >= 1 ? 0 : Math.cos(u * Math.PI / 2);
}

/** How far back it is cocked, 1 all the way and 0 ready, `t` seconds after it fired. Springs past 0 once. */
export function gloveCock(t) {
  const back = GLOVE_OUT + GLOVE_HOLD + GLOVE_BACK * 0.5;
  if (t < back || t >= GLOVE_REARM + GLOVE_LOOSE) return 0;
  if (t < GLOVE_REARM) {
    const u = Math.min(1, (t - back) / 0.2);
    return u * u * (3 - 2 * u);
  }
  const u = (t - GLOVE_REARM) / GLOVE_LOOSE;
  return Math.cos(u * 9.5) * (1 - u) * (1 - u);
}

/**
 * @param cars   the sim's car list (taxi included, skipped)
 * @param taxi   the taxi's car object
 * @param fitted () => whether the glove is on
 * @param group  the drawn taxi, for the kerbs and landings it bounces over
 * @param room   (x, z) => whether a thrown car could be here: not in a shop front, or the river
 * @param ground (x, z) => height of what it would come down on
 */
export function createGlove({ cars, taxi, fitted = () => false, group = null, room = () => true, ground = () => 0 }) {
  const tumble = createTumble({ cars, taxi, room, ground });
  let since = Infinity;
  let posed = null;
  // Where it is swung to, + the right, and where it is being drawn.
  let aim = 0;
  let aimed = 0;
  const listeners = [];
  const throwV = new THREE.Vector3();
  const throwW = new THREE.Vector3();
  let rolls = 0;
  // The glove on its spring as the taxi drives: swung out of turns, thrown about by the gas and brake,
  // nodding over every bump, and never quite still while the car is moving.
  const forces = createCarForces(taxi, group);
  const sway = createSpring({ k: 130, c: 4.2, min: -0.6, max: 0.6 });
  const nod = createSpring({ k: 170, c: 4.5, min: -0.32, max: 0.5 });
  const push = createSpring({ k: 210, c: 5, min: -0.24, max: 0.5 });
  let clock = 0;
  const shown = { sway: 0, nod: 0, push: 0, aim: 0, cock: 0 };
  function wobble(dt) {
    clock += dt;
    const { along, side, jolt } = forces.update(dt);
    const going = Math.min(1, Math.abs(taxi.v) / 12);
    nod.v -= jolt * 0.9;
    push.v -= jolt * 0.25;
    shown.sway = sway.step(-side * 0.021 + going * 0.05 * Math.sin(clock * 7.3), dt);
    shown.nod = nod.step(along * 0.007 + going * 0.07 * Math.sin(clock * 11.7), dt);
    shown.push = push.step(-along * 0.011 + going * 0.04 * Math.sin(clock * 9.1 + 1), dt);
    // On the car while it is out, and home with it.
    const out = since < GLOVE_OUT + GLOVE_HOLD;
    aimed += ((out ? aim : 0) - aimed) * (1 - Math.exp(-dt * (out ? 60 : 12)));
    shown.aim = aimed;
    const cock = gloveCock(since);
    // Straining at it: a tremble that builds as it comes ready.
    shown.cock = cock > 0.95 ? cock - 0.07 * (since / GLOVE_REARM) * (0.5 + 0.5 * Math.sin(clock * 70)) : cock;
  }

  const punchable = (other) => other !== taxi && !other.crashed && !other.staged && !other.gloved;

  function update(dt) {
    since += dt;
    wobble(dt);
    tumble.update(dt);
    if (!fitted() || taxi.crashed || taxi.staged) return null;
    if (since < GLOVE_REARM || taxi.v < GLOVE_MIN_V || airborneHeight(taxi) > 0.4) return null;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    let best = null;
    let bestGap = Infinity;
    // Off to the side, for when nothing is coming; and whether something is.
    let wide = null;
    let wideFar = Infinity;
    let coming = false;
    for (const other of cars) {
      if (!punchable(other)) continue;
      const dx = other.x - taxi.x;
      const dz = other.z - taxi.z;
      if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
      const ahead = dx * fx + dz * fz;
      const side = dx * -fz + dz * fx;
      const on = Math.cos(other.yaw) * fx - Math.sin(other.yaw) * fz;
      const over = Math.cos(other.yaw) * -fz - Math.sin(other.yaw) * fx;
      if (ahead <= 0) continue;
      if (Math.abs(side) > GLOVE_SIDE) {
        // Where it will be when the glove gets there, from the glove's own bolts.
        const out = ahead + (other.v * on - taxi.v) * GLOVE_OUT - CAR_LEN / 2;
        const off = side + other.v * over * GLOVE_OUT;
        const far = Math.hypot(out, off) - AIM_FAT;
        if (out > 0.2 && Math.abs(Math.atan2(off, out)) < AIM_MAX && far < GLOVE_REACH && far < wideFar) {
          wideFar = far;
          wide = { other, side, closing: Math.max(6, taxi.v - other.v * on), angle: Math.atan2(off, out) };
        }
        continue;
      }
      // Nose to the near end of the other car, roughly: its length along the taxi's line.
      const otherHalf = (other.len ?? (other.isTruck ? TRUCK_LEN : CAR_LEN)) / 2;
      const along = Math.abs(on);
      const reach = CAR_LEN / 2 + otherHalf * along + (CAR_W / 2) * (1 - along);
      const gap = ahead - reach;
      // How fast the gap is closing: the taxi's speed less the other car's along the same line.
      const closing = taxi.v - other.v * on;
      if (closing <= 0) continue;
      if (gap > -0.6 && gap < closing * GLOVE_REARM * 1.1) coming = true;
      const landsAt = gap - closing * (GLOVE_OUT + GLOVE_LEAD);
      if (landsAt > GLOVE_REACH * 0.5 || gap < -0.6) continue;
      if (gap < bestGap) { bestGap = gap; best = { other, side, closing, angle: Math.atan2(side, ahead - CAR_LEN / 2 + 0.6) }; }
    }
    if (!best && !coming) best = wide;
    if (!best) return null;
    const { other, side, closing } = best;
    since = 0;
    aim = Math.max(-AIM_MAX, Math.min(AIM_MAX, best.angle));
    // Crossing traffic is thrown on the way it was going, and a car off to one side goes further that
    // way. Anything square in front goes right, to the kerb: left is the oncoming lane.
    const across = other.v * (Math.cos(other.yaw) * -fz - Math.sin(other.yaw) * fx);
    const dir = Math.abs(across) > 2 ? Math.sign(across) : Math.abs(side) > 0.6 ? Math.sign(side) : 1;
    const rx = -fz * dir;
    const rz = fx * dir;
    const k = other.isTruck ? TRUCK : { side: 1, on: 1, up: 1, roll: 1 };
    // No two the same: a car is hit where it happens to be, and a little of it is luck.
    const luck = () => 0.82 + 0.36 * Math.abs(Math.sin((clock * 91.7 + other.x * 12.9 + (rolls += 1)) * 43.7));
    // With another car queued in front of it, it goes into the back of that one rather than round it: the
    // glove will not be ready again in time for the next in line, and a row of them going over is the fun.
    const queued = cars.some((c) => c !== other && punchable(c)
      && Math.abs((c.x - other.x) * -fz + (c.z - other.z) * fx) < 1.4
      && (c.x - other.x) * fx + (c.z - other.z) * fz > 0 && (c.x - other.x) * fx + (c.z - other.z) * fz < SKITTLE);
    const out = THROW_SIDE * k.side * (queued ? 0.3 : 1);
    const onward = Math.min(THROW_ON_MAX, THROW_ON + closing * THROW_ON_SHARE) * k.on * (queued ? 1.7 : luck());
    throwV.set(rx * out + fx * onward, THROW_UP * k.up * (queued ? 0.6 : luck()), rz * out + fz * onward);
    // Turning over about the line across the way it is thrown, and round by where the fist met it.
    const flat = Math.hypot(throwV.x, throwV.z);
    const roll = THROW_ROLL * k.roll * luck() / flat;
    const hitAt = Math.max(-1, Math.min(1, -side * 0.5)) + (luck() - 1);
    throwW.set(throwV.z * roll, (hitAt * THROW_TWIST - dir * 1.5) * Math.sqrt(k.roll), -throwV.x * roll);
    tumble.launch(other, throwV, throwW, { stun: PUNCH_STUN });
    // The fist jars on it, and comes home swinging.
    nod.v += 5;
    sway.v -= dir * 7;
    const reach = CAR_LEN / 2 + (best === wide ? Math.max(0, wideFar) : Math.max(0, bestGap));
    const ax = fx * Math.cos(aim) - fz * Math.sin(aim);
    const az = fz * Math.cos(aim) + fx * Math.sin(aim);
    const punch = { other, closing, x: taxi.x + ax * reach, z: taxi.z + az * reach, nx: rx, nz: rz };
    for (const cb of listeners) cb(punch);
    return punch;
  }

  return {
    update,
    /** How far out the glove is right now, for the mesh (`setTaxiGlove` in sim/traffic.js). */
    stretch: () => posed ?? gloveStretch(since),
    /** How it hangs off its spring this frame: `{ sway, nod, push, aim, cock }`, the mesh's second half. */
    hang: () => shown,
    /** Hold the glove at a stretch for a still, or `null` to let it go (the tools). */
    pose(stretch) { posed = stretch; },
    onPunch: (cb) => { listeners.push(cb); },
    /** What becomes of the cars it throws: 'land', 'scrape', 'wall', 'bowl' (game/tumble.js). */
    listen: tumble.listen,
    tumble,
    reset() {
      for (const s of [sway, nod, push, forces]) s.reset();
      tumble.reset();
      since = Infinity;
      aim = aimed = 0;
    },
  };
}
