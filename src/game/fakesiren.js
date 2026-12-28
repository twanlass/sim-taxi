import * as THREE from 'three';
import { BEACON, beaconGeometry } from '../geometry/beacon.js';
import { beamMaterial, coneGeometry } from '../geometry/lights.js';
import { ROAD_Y } from '../sim/traffic.js';
import { propMaterial } from '../util/geo.js';

/**
 * The fake siren (shop item `siren`). Tyler, 2026-12-27: "fake siren is great; clears traffic for you. Traffic
 * would pull off the road / stop moving / out of the way?" and, of every item: "one time use", "auto used".
 *
 * **It goes off by itself, once**: the first time Loco is held with a car in the way that would move (`sirenHelps`,
 * sim/traffic.js). Then it runs for RUN seconds, thumb down or not, and falls off the roof. Ending it when Loco is let
 * go would spend the whole thing on a tap. RUN is a full tank of Loco.
 *
 * This module says when: it sets `taxi.fakeSiren`, which is the whole of what the rest of the game hears about it. The
 * cars pulling over are sim/traffic.js's (`sirenAsks`), and the cops it makes furious are game/patrol.js's. Here is
 * the light: a dome that flashes and two beams sweeping round out of it, like the thing it is pretending to be.
 */
export const RUN = 15;               // s
const TURN = 2 * Math.PI * 1.15;     // rad/s the beams go round
const FLASH_HZ = 4.6;                // one colour, and slower than a cop's six: nobody should mistake the two
const RISE = 0.25;                   // s the beams take to come out, and to die at the end


/** Whether the lamp is in the lit half of its flash. */
export const beaconOn = (clock) => (clock * FLASH_HZ) % 1 < 0.6;

/**
 * @param taxi    the taxi's car object
 * @param fitted  () => whether the light is on the roof
 * @param held    () => whether Loco is held, this frame
 * @param helps   () => whether there is a car in the way for it to move
 * @param rig     the group the light stands in (`partMesh('siren')`), for the beams; null in the headless checks
 * @param setLamp (level) => the drawn lamp, 0 out to 1 lit
 * @param onStart () => it has just gone off
 * @param onRun   (left) => it is running, with 1 down to 0 of it left
 * @param onSpent () => it is over, and the light is off the roof
 */
export function createFakeSiren({
  taxi, fitted = () => false, held = () => false, helps = () => true, rig = null, setLamp = () => {},
  onStart = () => {}, onRun = () => {}, onSpent = () => {},
}) {
  const beams = new THREE.Group();
  beams.name = 'fake-siren-beams';
  beams.position.y = BEACON.lampY;
  beams.visible = false;
  if (rig) {
    const geometry = coneGeometry();
    const material = beamMaterial('lightRed');
    for (const way of [0, Math.PI]) {
      const beam = new THREE.Mesh(geometry, material);
      beam.rotation.y = way;
      beam.renderOrder = 1;
      beams.add(beam);
    }
    rig.add(beams);
  }
  let clock = 0;
  let left = 0;
  const out = () => { left = 0; clock = 0; taxi.fakeSiren = false; beams.visible = false; setLamp(0); };

  return {
    beams,
    /** Whether it is running, and whether the lamp is lit this frame: for the sound and the wash on the road. */
    running: () => Boolean(taxi.fakeSiren),
    lit: () => Boolean(taxi.fakeSiren) && beaconOn(clock),
    update(dt) {
      if (!fitted() || taxi.crashed) { if (left > 0 || taxi.fakeSiren) out(); return; }
      // In the garage, or being driven by somebody else: it waits, and keeps what is left of it.
      if (taxi.staged) { taxi.fakeSiren = false; beams.visible = false; setLamp(0); return; }
      if (left <= 0) {
        if (!held() || !helps()) return;
        left = RUN;
        clock = 0;
        onStart();
      }
      taxi.fakeSiren = true;
      clock += dt;
      left -= dt;
      if (left <= 0) { out(); onSpent(); return; }
      onRun(left / RUN);
      setLamp(beaconOn(clock) ? 1 : 0);
      beams.visible = true;
      beams.rotation.y -= TURN * dt;
      beams.scale.setScalar(Math.min(1, clock / RISE, left / RISE));
    },
    reset: out,
  };
}

const G = 30;             // u/s^2, the toy gravity everything off the taxi falls at (game/partloss.js)
const LIFE = 1.8;         // s from the roof to gone
const SHRINK = 0.25;      // s of that, going
const FLOOR = ROAD_Y + 0.3; // its middle off the road when it is lying there

/** The light after it is spent: off the back of the roof, a couple of bounces, and gone. */
export function createSirenDrop(scene) {
  const mesh = new THREE.Mesh(beaconGeometry(), propMaterial({ smooth: true }));
  mesh.name = 'fake-siren-spent';
  mesh.castShadow = true;
  mesh.visible = false;
  scene.add(mesh);
  const v = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const step = new THREE.Quaternion();
  let age = LIFE;
  let size = 1;
  let spin = 0;
  return {
    mesh,
    /** Off `rig`, the light on the roof, as it stands: call before it is taken off the taxi. */
    drop(rig, { yaw, v: speed }) {
      rig.updateWorldMatrix(true, false);
      rig.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
      size = mesh.scale.x;
      const [fx, fz] = [Math.cos(yaw), -Math.sin(yaw)];
      // Left behind, and over the driver's side: +z is their right.
      v.set(fx * speed * 0.4 + fz * 3, 9, fz * speed * 0.4 - fx * 3);
      axis.set(-fz, 0, fx);
      spin = 10;
      age = 0;
      mesh.visible = true;
    },
    update(dt) {
      if (age >= LIFE) return;
      age += dt;
      if (age >= LIFE) { mesh.visible = false; return; }
      v.y -= G * dt;
      mesh.position.addScaledVector(v, dt);
      if (mesh.position.y < FLOOR && v.y < 0) {
        mesh.position.y = FLOOR;
        v.y = v.y < -2.5 ? -v.y * 0.42 : 0;
        v.x *= 0.55; v.z *= 0.55; spin *= 0.55;
      }
      mesh.quaternion.premultiply(step.setFromAxisAngle(axis, spin * dt));
      mesh.scale.setScalar(size * Math.min(1, (LIFE - age) / SHRINK));
    },
    reset() { age = LIFE; mesh.visible = false; },
  };
}
