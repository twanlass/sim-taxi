import * as THREE from 'three';
import { HATCH, tongueGeometry } from '../geometry/ejectorseat.js';
import { PERSON_HIP } from '../geometry/person.js';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { landRider, putFigure, walkItOff } from './riderfall.js';

/**
 * The ejector seat (shop part `eject`). Tyler, 2026-12-24: "would be funnier if riders shoot out of the
 * roof of the taxi w/ a little flame under their butt and a nice arc into their building dropoff lol".
 *
 * It stands in for the ordinary way out at a drop-off (`beginExit`, game/fares.js), and it lets the
 * drop-off happen from further away, since nobody has to walk the difference. The figure is the fare's
 * own. They leave through the roof, or off the rider magnet if that is what they were riding, go over in
 * an arc and down through the roof of the building on their corner. Where the corner has no building, a
 * park or a plaza, they come down on the kerb instead and walk off (game/riderfall.js).
 */

/** How far from the drop-off's junction the seat fires, in units. The ordinary drop-off is 9.6. */
export const EJECT_REACH = 14;
const FLY_BASE = 0.95;       // s in the air...
const FLY_PER_UNIT = 0.022;  // ...and per unit of ground covered
const OVER = 7;              // units the arc clears the higher of its two ends by
const SINK = 3;              // units past the roof they carry on, which is out of sight
const INTO = 5;              // units in from the kerb corner on each axis: about the middle of the block
const MIN_ROOF = 2.5;        // anything lower than this is not a building to go into
const HATCH_OPEN = 1.9;      // rad
const HATCH_UP = 0.05;       // s
const HATCH_HOLD = 0.35;
const HATCH_SHUT = 0.25;
const PUFF_EVERY = 0.035;    // s between puffs of smoke
const Y = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);

/** How far open the hatch is, 0..1, `t` seconds after it fired. */
export function hatchSwing(t) {
  if (t < HATCH_UP) return Math.max(0, t / HATCH_UP);
  if (t < HATCH_UP + HATCH_HOLD) return 1;
  const u = (t - HATCH_UP - HATCH_HOLD) / HATCH_SHUT;
  return u >= 1 ? 0 : 1 - u * u;
}

/**
 * @param taxi      the taxi's car object
 * @param group     the drawn taxi
 * @param roofY     the roof's height, car-local
 * @param fitted    () => whether the seat is in
 * @param heightAt  (x, z) => how tall the city is there (game/sightline.js)
 * @param setHatch  (radians) => the drawn lid
 */
export function createEjector({ taxi, group, roofY = 2.1, fitted = () => false, heightAt = () => 0, setHatch = () => {} }) {
  const listeners = { launch: [], puff: [], land: [] };
  const tell = (what, ...args) => { for (const cb of listeners[what]) cb(...args); };
  let since = Infinity;
  let swung = 0;

  // One flame, handed to whoever was launched last. It hangs off the figure, under the seat of their
  // trousers, so the pose that turns them turns it.
  const flame = new THREE.Group();
  flame.name = 'eject-flame';
  const tongues = [['signFlameMid', 0.3, 1.5], ['signFlameCore', 0.17, 0.95]].map(([name, r, len], n) => {
    // The outer tongue is drawn by its far side only, so the core inside it is in front of it from
    // everywhere and the pair reads as two flat colours.
    const mesh = new THREE.Mesh(tongueGeometry(r, len),
      unlitMaterial({ color: color(name), side: n ? THREE.FrontSide : THREE.BackSide }));
    mesh.frustumCulled = false;
    flame.add(mesh);
    return mesh;
  });
  flame.position.set(0, PERSON_HIP * 0.95, -0.12);

  const q = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const at = new THREE.Vector3();

  const on = () => fitted() && !taxi.crashed && !taxi.staged;

  function fly(e, dt) {
    const { person } = e;
    e.t += dt;
    if (e.phase !== 'fly') return walkItOff(e, dt);
    const u = Math.min(1, e.t / e.secs);
    // Level across the ground, and a parabola over the straight line between the two ends.
    at.lerpVectors(e.from, e.to, u);
    at.y += 4 * e.peak * u * (1 - u);
    person.dangle(e.t * 1.2, 0);
    // Up feet first, over, and down head first: pitched along the arc, with the figure's face to it.
    const climb = (e.to.y - e.from.y + 4 * e.peak * (1 - 2 * u)) / e.secs;
    const along = Math.hypot(e.to.x - e.from.x, e.to.z - e.from.z) / e.secs;
    const pitch = Math.max(0, Math.PI / 2 - Math.atan2(climb, along));
    q.setFromAxisAngle(Y, e.yaw).multiply(turn.setFromAxisAngle(X, pitch));
    putFigure(person, e.home, at, q);
    const lick = 0.85 + 0.25 * Math.sin(e.t * 61) + 0.15 * Math.sin(e.t * 37);
    if (flame.parent === person.group) {
      // It burns out at the top: up is the rocket, down is only falling.
      const left = Math.max(0, Math.min(1, (0.62 - u) * 6));
      flame.visible = left > 0;
      flame.scale.set(0.6 + 0.4 * left, lick * left, 0.6 + 0.4 * left);
    }
    e.puff += dt;
    if (u < 0.55 && e.puff > PUFF_EVERY) { e.puff = 0; tell('puff', at); }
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

  return {
    on,
    flame: tongues,
    /**
     * Fire. Answers the way out for game/fares.js to step, as the magnet's `release` does. `home` is the
     * kerb the figure's slot has just been parked at, `inward` the way into the block from it, and
     * `start` where they are if that is not the seat: `{ at, turn }` off the magnet.
     */
    launch(person, home, inward, start = null) {
      const from = new THREE.Vector3();
      if (start) from.copy(start.at);
      else {
        group.updateMatrixWorld();
        group.localToWorld(from.set(HATCH.x, roofY - 1.2, 0));
        since = 0;
      }
      const to = new THREE.Vector3(home.x + inward.x * INTO, 0, home.z + inward.z * INTO);
      const roof = heightAt(to.x, to.z);
      const building = roof >= MIN_ROOF;
      if (!building) to.copy(home);
      else to.y = roof - SINK;
      const flat = Math.hypot(to.x - from.x, to.z - from.z);
      const e = {
        person, home: home.clone(), from, to, roof: building ? roof : home.y, building, at: from.clone(),
        yaw: Math.atan2(to.x - from.x, to.z - from.z), peak: 0, secs: FLY_BASE + flat * FLY_PER_UNIT,
        t: 0, phase: 'fly', cadence: 0, puff: 0, landed: false,
        step: (dt) => fly(e, dt),
      };
      // The parabola's own height over the line, near enough `OVER` clear of the higher end.
      e.peak = OVER + Math.abs(to.y - from.y) / 2;
      person.rest();
      person.group.add(flame);
      tell('launch', from);
      e.step(0);
      return e;
    },
    update(dt) {
      since += dt;
      const swing = hatchSwing(since);
      if (swing !== swung) { swung = swing; setHatch(swing * HATCH_OPEN); }
    },
    listen: (what, cb) => { listeners[what].push(cb); },
    reset() { since = Infinity; douse(null); },
  };
}
