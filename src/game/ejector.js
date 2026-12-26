import * as THREE from 'three';
import { SEAT, TRAIL, blastGeometry, tongueGeometry, trailGeometry } from '../geometry/ejectorseat.js';
import { PERSON_HIP, PEOPLE_CLASSIC } from '../geometry/person.js';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { createCarForces, createSpring } from './partsprings.js';
import { landRider, putFigure, walkItOff } from './riderfall.js';

/**
 * The ejector seat (shop part `eject`). Riders ride on the trunk, in it, looking back the way they came
 * (Tyler, 2026-12-25: "put the seat on a trunk mount; maybe have passengers face backward too"). "Have them run, jump, and flip, then land on the seat on pickup.
 * Then dropoff make it more dramatic like a little flame explosion under the seat, big spring as the seat
 * pops up then a little air stream trail behind the rider as they fly away. Have them go higher too."
 *
 * The figure is the fare's own, off its pooled slot, and the fare board still owns the ride (game/fares.js).
 * `grab` takes it in place of the run to the door, `launch` hands it back at the far end as the way out for
 * the board to step, and `update` does everything between, once the taxi's transform is final for the frame.
 * The drop-off happens from further away than usual, since nobody has to walk the difference. They come down
 * through the roof of the building on their corner. Where the corner has no building, a park or a plaza,
 * they come down on the kerb instead and walk off (game/riderfall.js).
 */

/** How far from the drop-off's junction the seat fires, in units. The ordinary drop-off is 9.6. */
export const EJECT_REACH = 14;

// Getting on, 0.94 s of it against the 0.9 of the ordinary run to the door. The taxi drives on meanwhile,
// so both ends are read off where the seat is now.
const RUN = 0.34;            // s
const RUN_MOST = 4.5;        // units, so a rider the magnet's reach took from down the street still runs
const TAKE_OFF = 2.4;        // units short of the seat
const LEAP = 0.6;            // s in the air
const LEAP_UP = 2.6;         // units over the straight line there, at the top
const LAND_DIP = 3.4;        // units/s down the seat is knocked
const SETTLE = 0.3;          // s of the rider's own give, landing

const FLY_BASE = 1.25;       // s in the air...
const FLY_PER_UNIT = 0.02;   // ...and per unit of ground covered
const OVER = 11.5;           // units the arc clears the higher of its two ends by
const SINK = 3;              // units past the roof they carry on, which is out of sight
const INTO = 5;              // units in from the kerb corner on each axis: about the middle of the block
const MIN_ROOF = 2.5;        // anything lower than this is not a building to go into
const PUFF_EVERY = 0.035;    // s between puffs of smoke

const STOW = -1.3;           // rad the seat folds, face down over the trunk, to go in under the garage door

const POP = 1.5;             // units, car-local, the seat goes up on its spring
const POP_UP = 0.05;         // s
const POP_HOLD = 0.4;
const POP_DOWN = 1.05;
const BLAST = 0.42;          // s

const STREAM = 0.42;         // s of flight the air behind them is long
const STREAM_GAP = 0.05;     // s behind them it starts
const STREAM_R = 0.55;       // units off the line of flight each strand winds
const STREAM_THICK = 0.13;
const STREAM_TURN = 17;       // rad/s

const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
/** A seated figure in the seat's frame: its face, +z, the way the seat's is. */
const FACE = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI / 2);
const smooth = (t) => t * t * (3 - 2 * t);

/** The seat on its spring `t` seconds after it fired: units up, and radians it is wagging. */
export function seatPop(t) {
  if (!(t < POP_DOWN)) return { up: 0, wag: 0 };
  const held = t < POP_HOLD ? 1 : 1 - smooth((t - POP_HOLD) / (POP_DOWN - POP_HOLD));
  const boing = 0.3 * Math.exp(-3.5 * t) * Math.sin(t * 34);
  return { up: POP * Math.min(1, t / POP_UP) * (held + boing * held), wag: 0.4 * Math.exp(-2.2 * t) * Math.sin(t * 21) * held };
}
/** The bang `t` seconds in: how wide and how tall it is drawn, 0 when it is over. */
export function blastSize(t) {
  if (!(t < BLAST)) return { wide: 0, tall: 0 };
  const u = t / BLAST;
  const out = 1 - (1 - Math.min(1, u * 3.2)) ** 2;
  const left = 1 - smooth(Math.max(0, (u - 0.3) / 0.7));
  return { wide: (0.35 + 0.65 * out + 0.25 * u) * left, tall: (0.5 + 0.5 * out) * left };
}

/**
 * @param taxi      the taxi's car object
 * @param group     the drawn taxi
 * @param frame     the seat, which a rider sits in the frame of (geometry/taxi.js `seatFrame`)
 * @param fitted    () => whether the seat is on
 * @param heightAt  (x, z) => how tall the city is there (game/sightline.js)
 * @param setSeat   ({ up, lean, sway, hat }) => the drawn seat on its spring
 */
export function createEjector({ taxi, group, frame = group, fitted = () => false, heightAt = () => 0, setSeat = () => {} }) {
  const listeners = { sit: [], launch: [], puff: [], land: [] };
  const tell = (what, ...args) => { for (const cb of listeners[what]) cb(...args); };
  let rider = null;          // { person, home, from, at, yaw, t, sat }
  let slotted = null;        // whoever is sitting there, and the parent to give the figure back to
  let since = Infinity;
  let clock = 0;
  let wind = 0;
  let stow = 0;
  let hat = 0;
  const forces = createCarForces(taxi, group);
  const bob = createSpring({ k: 260, c: 9, min: -0.1, max: 0.3 });
  // Hardly at all toward its own back, which has the edge of the roof behind it.
  const lean = createSpring({ k: 110, c: 5, min: -0.26, max: 0.04 });
  const sway = createSpring({ k: 110, c: 5, min: -0.22, max: 0.22 });

  const twoTone = (name, shapes) => {
    const holder = new THREE.Group();
    holder.name = name;
    // The flames bloom, which takes each a shade up: these come out red and yellow, as in a comic.
    const parts = ['signFlameOuter', 'signFlameMid'].map((c, n) => {
      // The outside is drawn by its far side only, so the core inside it is in front of it from everywhere
      // and the pair reads as two flat colours.
      const mesh = new THREE.Mesh(shapes[n], unlitMaterial({ color: color(c), side: n ? THREE.FrontSide : THREE.BackSide }));
      mesh.frustumCulled = false;
      holder.add(mesh);
      return mesh;
    });
    return { holder, parts };
  };
  // One flame, handed to whoever was launched last. It hangs off the figure, under the seat of their
  // trousers, so the pose that turns them turns it.
  const { holder: flame, parts: tongues } = twoTone('eject-flame', [tongueGeometry(0.42, 2.1), tongueGeometry(0.24, 1.3)]);
  flame.position.set(0, PERSON_HIP * 0.95, -0.12);
  const { holder: blast, parts: bangs } = twoTone('eject-blast', [blastGeometry(1), blastGeometry(0.62)]);
  blast.position.set(SEAT.x, SEAT.y, 0);
  blast.visible = false;
  for (const m of bangs) m.userData.pickable = 'taxi';
  group.add(blast);
  const stream = new THREE.Mesh(trailGeometry(), unlitMaterial({ color: color('airStream') }));
  stream.name = 'eject-stream';
  stream.frustumCulled = false;
  stream.visible = false;
  let air = null;            // the flight it is behind: { from, to, peak, secs, t }

  const q = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const facing = new THREE.Quaternion();
  const at = new THREE.Vector3();
  const v = new THREE.Vector3();
  const spot = new THREE.Vector3();
  const seated = new THREE.Quaternion();

  const on = () => fitted() && !taxi.crashed && !taxi.staged;

  /** Where a rider's hips are in the seat this frame, in the world, and how they are turned. */
  function seatPose(hips, quaternion) {
    group.updateMatrixWorld();
    frame.getWorldQuaternion(quaternion).multiply(FACE);
    frame.localToWorld(hips.set(SEAT.hipX, SEAT.hipY, 0));
  }
  /** The figure by its hips, since that is what it flips about and what lands on the cushion. */
  function putHips(person, home, hips, quaternion) {
    v.set(0, PERSON_HIP, 0).applyQuaternion(quaternion);
    putFigure(person, home, v.subVectors(hips, v), quaternion);
  }

  /**
   * Sat down, the figure hangs off the seat itself, so the crash replay's tape has it with the rest of the
   * taxi (game/replay.js) and nothing has to pose it over a jump or a roll.
   */
  function strapIn(person) {
    slotted = { person, parent: person.group.parent };
    const size = 1 / group.scale.x;
    frame.add(person.group);
    person.group.scale.setScalar(size);
    person.group.position.set(SEAT.hipX, SEAT.hipY - PERSON_HIP * size, 0);
    person.group.quaternion.copy(FACE);
  }
  function unstrap() {
    if (!slotted) return;
    const { person, parent } = slotted;
    slotted = null;
    parent?.add(person.group);
    person.group.visible = true;
    person.rest();
  }

  function carry(dt) {
    const { person, from } = rider;
    rider.t += dt;
    seatPose(spot, seated);
    if (rider.t < RUN) {
      const dx = spot.x - from.x;
      const dz = spot.z - from.z;
      const d = Math.hypot(dx, dz) || 1;
      const go = Math.min(RUN_MOST, Math.max(0, d - TAKE_OFF)) * (rider.t / RUN);
      const bounce = person.run(rider.t * 24);
      rider.at.set(from.x + dx / d * go, from.y, from.z + dz / d * go);
      rider.yaw = Math.atan2(dx, dz);
      // The old figure leaned back into its run; the block people carry their own lean.
      const { order } = person.group.rotation;
      person.group.rotation.set(PEOPLE_CLASSIC ? -0.22 : 0, rider.yaw, 0, 'YXZ');
      q.copy(person.group.quaternion);
      person.group.rotation.order = order;
      putFigure(person, rider.home, at.copy(rider.at).setY(from.y + bounce), q);
      return;
    }
    const u = (rider.t - RUN) / LEAP;
    if (u < 1) {
      // One somersault, tucked, between leaving the road and sitting down.
      at.copy(rider.at);
      at.y += PERSON_HIP;
      at.lerp(spot, u);
      at.y += 4 * LEAP_UP * u * (1 - u);
      const flip = smooth(Math.min(1, Math.max(0, (u - 0.08) / 0.8)));
      person.perch(clock, 0.6 * (1 - u), Math.sin(Math.PI * flip));
      facing.setFromAxisAngle(Y, rider.yaw).slerp(seated, smooth(Math.max(0, (u - 0.35) / 0.65)));
      q.copy(facing).multiply(turn.setFromAxisAngle(X, Math.PI * 2 * flip));
      putHips(person, rider.home, at, q);
      return;
    }
    if (!rider.sat) {
      rider.sat = true;
      bob.v -= LAND_DIP;
      strapIn(person);
      tell('sit', spot);
    }
    const give = Math.max(0, 1 - (rider.t - RUN - LEAP) / SETTLE);
    person.perch(clock, Math.max(wind, give * 0.7), 0.35 * Math.sin(Math.PI * give));
    person.group.scale.setScalar(1 / group.scale.x);
  }

  /** The flight's own line, `u` of the way along it. */
  const along = (out, e, u) => { out.lerpVectors(e.from, e.to, u); out.y += 4 * e.peak * u * (1 - u); return out; };

  function fly(e, dt) {
    const { person } = e;
    e.t += dt;
    if (e.phase !== 'fly') return walkItOff(e, dt);
    const u = Math.min(1, e.t / e.secs);
    along(at, e, u);
    person.dangle(e.t * 1.2, 0);
    // Up feet first, over, and down head first: pitched along the arc, with the figure's face to it.
    const climb = (e.to.y - e.from.y + 4 * e.peak * (1 - 2 * u)) / e.secs;
    const level = Math.hypot(e.to.x - e.from.x, e.to.z - e.from.z) / e.secs;
    const pitch = Math.max(0, Math.PI / 2 - Math.atan2(climb, level));
    q.setFromAxisAngle(Y, e.yaw).multiply(turn.setFromAxisAngle(X, pitch));
    // Out of the seat facing the way they sat in it.
    if (e.t < 0.2) q.slerp(e.turn, 1 - e.t / 0.2);
    putFigure(person, e.home, at, q);
    const lick = 0.85 + 0.25 * Math.sin(e.t * 61) + 0.15 * Math.sin(e.t * 37);
    if (flame.parent === person.group) {
      // It burns out at the top: up is the rocket, down is only falling.
      const left = Math.max(0, Math.min(1, (0.55 - u) * 6));
      flame.visible = left > 0;
      flame.scale.set(0.6 + 0.4 * left, lick * left, 0.6 + 0.4 * left);
    }
    e.puff += dt;
    if (u < 0.2 && e.puff > PUFF_EVERY) { e.puff = 0; tell('puff', at); }
    // `u` too: down on a kerb the last frame is the ground give or take a rounding, which half the time
    // is above it.
    if (!e.landed && ((at.y <= e.roof && climb < 0) || u >= 1)) {
      e.landed = true;
      at.y = e.roof;
      tell('land', at, e.building);
    }
    if (u < 1) return false;
    douse(person);
    if (e.building) return true;
    e.at.copy(e.to);
    landRider(e);
    return false;
  }

  function douse(person) {
    if (flame.parent && (!person || flame.parent === person.group)) flame.parent.remove(flame);
  }

  /** Lay the three strands along the last of the flight, winding round it, a point at both ends. */
  function drawStream(dt) {
    if (air) {
      air.t += dt;
      // Gone once its tail is where they came down.
      if (air.t - STREAM_GAP - STREAM >= air.end) air = null;
    }
    stream.visible = Boolean(air) && air.t > STREAM_GAP;
    if (!stream.visible) return;
    const { strands, rings, sides } = TRAIL;
    const { position } = stream.geometry.attributes;
    const n = v.set(air.to.z - air.from.z, 0, air.from.x - air.to.x);
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1);
    n.normalize();
    const [nx, nz] = [n.x, n.z];
    let i = 0;
    for (let s = 0; s < strands; s++) {
      for (let k = 0; k < rings; k++) {
        const back = k / (rings - 1);
        const t = Math.min(air.end, Math.max(0, air.t - STREAM_GAP - back * STREAM));
        along(at, air, t / air.secs);
        const phase = (s / strands) * Math.PI * 2 + t * STREAM_TURN;
        // Tight behind them and opening out, about the line their middle flies.
        const r = STREAM_R * (0.5 + 0.8 * back);
        const cx = at.x + nx * Math.cos(phase) * r;
        const cy = at.y + PERSON_HIP + Math.sin(phase) * r;
        const cz = at.z + nz * Math.cos(phase) * r;
        const thick = STREAM_THICK * Math.sin(Math.PI * Math.sqrt(back));
        for (let j = 0; j < sides; j++, i++) {
          const a = (j / sides) * Math.PI * 2;
          const c = Math.cos(a) * thick;
          position.setXYZ(i, cx + nx * c, cy + Math.sin(a) * thick * 0.7, cz + nz * c);
        }
      }
    }
    position.needsUpdate = true;
  }

  return {
    on,
    flame: tongues,
    blast: bangs,
    /** The air behind whoever is flying. In the world, so it is main.js's to add to the scene. */
    stream,
    /** Take a rider's figure off their kerb. `home` is the world point their slot is parked at. */
    grab(person, home) {
      const from = person.group.position.clone().add(home);
      person.rest();
      rider = { person, home: home.clone(), from, at: from.clone(), yaw: 0, t: 0, sat: false };
    },
    /** Whether anybody is in it or on their way, or it is still up on its spring from the last one. */
    busy: () => rider !== null || since < POP_DOWN,
    holding: (person) => rider !== null && rider.person === person,
    /** They are simply off it: a wreck, a cleared board, a rider who gave up. */
    release(person) {
      if (!rider || rider.person !== person) return;
      rider = null;
      // In a wreck they stay with the car, out of sight in the bang: the replay still wants them in the
      // seat up to it. `reset` hands the figure back.
      if (slotted && taxi.crashed) person.group.visible = false;
      else if (slotted) unstrap();
      else person.rest();
    },
    /**
     * Fire. Answers the way out for game/fares.js to step, as the magnet's `release` does. `home` is the
     * kerb the figure's slot has just been parked at, and `inward` the way into the block from it.
     */
    launch(person, home, inward) {
      rider = null;
      unstrap();
      const from = new THREE.Vector3();
      const facingOut = new THREE.Quaternion();
      seatPose(from, facingOut);
      from.sub(v.set(0, PERSON_HIP, 0).applyQuaternion(facingOut));
      since = 0;
      const to = new THREE.Vector3(home.x + inward.x * INTO, 0, home.z + inward.z * INTO);
      const roof = heightAt(to.x, to.z);
      const building = roof >= MIN_ROOF;
      if (!building) to.copy(home);
      else to.y = roof - SINK;
      const flat = Math.hypot(to.x - from.x, to.z - from.z);
      const e = {
        person, home: home.clone(), from, to, turn: facingOut, roof: building ? roof : home.y, building, at: from.clone(),
        yaw: Math.atan2(to.x - from.x, to.z - from.z), peak: 0, secs: FLY_BASE + flat * FLY_PER_UNIT,
        t: 0, phase: 'fly', cadence: 0, puff: 0, landed: false,
        step: (dt) => fly(e, dt),
      };
      // The parabola's own height over the line, near enough `OVER` clear of the higher end.
      e.peak = OVER + Math.abs(to.y - from.y) / 2;
      air = { from, to, peak: e.peak, secs: e.secs, t: 0, end: e.secs };
      person.rest();
      person.group.add(flame);
      tell('launch', from);
      e.step(0);
      return e;
    },
    /** Every frame, once the taxi is where it will be drawn. */
    update(dt) {
      clock += dt;
      since += dt;
      const { along: push, side, jolt } = forces.update(dt);
      if (fitted()) {
        const going = Math.min(1, Math.abs(taxi.v) / 12);
        bob.v -= jolt * 0.3;
        bob.step(going * 0.012 * Math.sin(clock * 17), dt);
        // The other way round to everything else on the car, since the seat is.
        lean.step(-push * 0.006, dt);
        sway.step(-side * 0.008, dt);
        const { up, wag } = seatPop(since);
        stow += ((taxi.staged ? 1 : 0) - stow) * (1 - Math.exp(-dt * 4));
        hat += ((rider?.sat ? 1 : 0) - hat) * (1 - Math.exp(-dt * 14));
        setSeat({ up: up + bob.x, lean: lean.x + wag * 0.6 + STOW * stow, sway: sway.x + wag, hat });
      }
      // Hands down on the seat round town, up in the air flat out.
      const fast = Math.min(1, Math.max(0, (Math.abs(taxi.v) - 14) / 5));
      wind += (smooth(fast) - wind) * (1 - Math.exp(-dt * 5));
      if (rider) carry(dt);
      const { wide, tall } = blastSize(since);
      blast.visible = wide > 0;
      if (blast.visible) blast.scale.set(wide, tall, wide);
      drawStream(dt);
    },
    listen: (what, cb) => { listeners[what].push(cb); },
    reset() {
      for (const s of [bob, lean, sway, forces]) s.reset();
      since = Infinity; rider = null; air = null; wind = stow = hat = 0;
      blast.visible = stream.visible = false;
      setSeat({ up: 0, lean: 0, sway: 0, hat: 0 });
      douse(null);
      unstrap();
    },
  };
}
