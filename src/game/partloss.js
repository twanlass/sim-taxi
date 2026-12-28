import * as THREE from 'three';
import { TRUNK_LOAD } from '../geometry/taxi.js';
import { CRITICAL } from './taxidamage.js';

/**
 * What is bolted to the trunk lid, the rider magnet, the ejector seat, the rocket engine or the spoiler, torn off by a hit.
 *
 * The lid springs at 80% of the HP with the part still on it (`setBoot`, geometry/taxi.js), and a hit that
 * leaves the taxi in its last third, where the dark plume starts, takes the part off (Tyler, 2026-12-26:
 * "the trunk / hood flapping are the biggest visual damage cues ... maybe you lose trunk mounted stuff if
 * you take too much damage"). It is gone from the taxi, not broken: the garage can sell it again.
 *
 * It takes a *hit* down there and not just the HP: a magnet bought by a player who skipped the repair would
 * otherwise fall off on the garage's own driveway. And it waits for a rider who is in it, or on their way
 * in: they are delivered first.
 *
 * What flies is the part's own meshes, moved in the taxi's frame to where they would be in the world. So the
 * crash replay's tape, which records everything under the taxi, has it, and nothing is built mid-run.
 */

const G = 30;             // u/s², the toy gravity a punched car falls at (game/tumble.js)
const UP = 13;            // u/s off the lid
const KEEP = 0.45;        // of the taxi's speed it leaves with, so it is left behind
const ASIDE = 3.5;        // u/s to one side
const SPIN = 9;           // rad/s
const BOUNCE = 0.42;
const DRAG = 0.55;        // of its flat speed and its spin kept over a bounce
const REST = 0.45;        // units, its middle off the road when it is lying on it
const LIFE = 2.2;         // s
const SHRINK = 0.3;       // s of that, going

/**
 * @param taxi    the taxi's car object
 * @param group   the drawn taxi
 * @param load    the group everything on the trunk lid hangs off (geometry/taxi.js `trunkLoad`)
 * @param setLoose (on) => the lid is rid of its load, though the load is still drawn
 * @param carried () => the id of the part on the trunk, or null
 * @param busy    () => whether a rider has hold of it
 * @param lose    (id) => it is off the taxi: stop it working, and leave it drawn
 * @param done    () => it has been and gone: stop drawing it
 */
export function createPartLoss({
  taxi, group, load, setLoose, carried, busy = () => false, lose, done, roadY = 0, maxHp = 100,
  onTear = () => {}, onLand = () => {}, rng = Math.random,
}) {
  let due = false;
  let body = null;
  const inverse = new THREE.Matrix4();
  const world = new THREE.Matrix4();
  const one = new THREE.Vector3(1, 1, 1);
  const size = new THREE.Vector3();
  const middle = new THREE.Vector3();
  const step = new THREE.Quaternion();
  const axis = new THREE.Vector3();

  function tear() {
    const id = carried();
    const at = new THREE.Vector3();
    const turn = new THREE.Quaternion();
    group.updateMatrixWorld(true);
    load.matrixWorld.decompose(middle, turn, size);
    load.localToWorld(at.copy(TRUNK_LOAD));
    const side = rng() < 0.5 ? -1 : 1;
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    body = {
      at, turn, scale: size.x, t: 0,
      v: new THREE.Vector3(fx * taxi.v * KEEP - fz * side * ASIDE, UP, fz * taxi.v * KEEP + fx * side * ASIDE),
      // End over end, off the back of the car, with a bit of everything else in it.
      spin: new THREE.Vector3(-fz, 0, fx).multiplyScalar(-SPIN).add(axis.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(4)),
    };
    lose(id);
    setLoose(true);
    onTear({ id, at });
  }

  function fly(dt) {
    const b = body;
    b.t += dt;
    b.v.y -= G * dt;
    b.at.addScaledVector(b.v, dt);
    const floor = roadY + REST;
    if (b.at.y < floor && b.v.y < 0) {
      if (b.v.y < -3) onLand({ at: b.at, speed: -b.v.y });
      b.at.y = floor;
      b.v.y = b.v.y < -2.5 ? -b.v.y * BOUNCE : 0;
      b.v.x *= DRAG; b.v.z *= DRAG;
      b.spin.multiplyScalar(DRAG);
    }
    const w = b.spin.length();
    if (w > 1e-4) b.turn.premultiply(step.setFromAxisAngle(axis.copy(b.spin).divideScalar(w), w * dt));
    if (b.t >= LIFE) { finish(); return; }
    // The load's own origin, put where its middle comes out at `at`; then all of that in the taxi's frame,
    // whose transform the sim has just written and the damage has just leaned.
    const k = b.scale * Math.min(1, (LIFE - b.t) / SHRINK);
    middle.copy(TRUNK_LOAD).multiplyScalar(-k).applyQuaternion(b.turn).add(b.at);
    world.compose(middle, b.turn, one).scale(size.setScalar(k));
    group.updateMatrixWorld();
    world.premultiply(inverse.copy(group.matrixWorld).invert());
    world.decompose(load.position, load.quaternion, load.scale);
  }

  function finish() {
    if (!body) return;
    body = null;
    setLoose(false);
    done();
  }

  return {
    /** The taxi has been hit, and its HP already says so. */
    hit() { if (carried() && !body && taxi.hp / maxHp <= CRITICAL) due = true; },
    /** Every frame, after the damage has leaned the taxi. */
    update(dt) {
      if (due && !carried()) due = false;
      if (due && !taxi.crashed && !taxi.staged && !busy()) { due = false; tear(); }
      if (body) fly(dt);
    },
    flying: () => body !== null,
    /** A repair, or a new run. */
    reset() { due = false; finish(); },
  };
}
