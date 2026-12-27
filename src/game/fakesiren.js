import * as THREE from 'three';
import { BEACON } from '../geometry/beacon.js';
import { beamMaterial, coneGeometry } from '../geometry/lights.js';

/**
 * The fake siren (shop part `siren`). Tyler, 2026-12-27: "fake siren is great; clears traffic for you. Traffic
 * would pull off the road / stop moving / out of the way?"
 *
 * It runs only while Loco is held, and this module says when: it sets `taxi.fakeSiren`, which is the whole of
 * what the rest of the game hears about it. The cars pulling over are sim/traffic.js's (`sirenAsks`), and
 * the cops it makes furious are game/patrol.js's. Here is the light: a dome that flashes and two beams
 * sweeping round out of it, like the thing it is pretending to be.
 */
const TURN = 2 * Math.PI * 1.15;     // rad/s the beams go round
const FLASH_HZ = 4.6;                // one colour, and slower than a cop's six: nobody should mistake the two
const COAST = 0.35;                  // s the beams take to die once Loco is let go

/** Whether the lamp is in the lit half of its flash. */
export const beaconOn = (clock) => (clock * FLASH_HZ) % 1 < 0.6;

/**
 * @param taxi    the taxi's car object
 * @param fitted  () => whether the light is on the roof
 * @param held    () => whether Loco is held, this frame
 * @param rig     the group the light stands in (`partMesh('siren')`), for the beams; null in the headless checks
 * @param setLamp (level) => the drawn lamp, 0 out to 1 lit
 */
export function createFakeSiren({ taxi, fitted = () => false, held = () => false, rig = null, setLamp = () => {} }) {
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
  let level = 0;
  const out = () => { level = 0; clock = 0; taxi.fakeSiren = false; beams.visible = false; setLamp(0); };

  return {
    beams,
    /** Whether it is running, and whether the lamp is lit this frame: for the sound and the wash on the road. */
    running: () => Boolean(taxi.fakeSiren),
    lit: () => Boolean(taxi.fakeSiren) && beaconOn(clock),
    update(dt) {
      if (!fitted()) { if (level || taxi.fakeSiren) out(); return; }
      const on = held() && !taxi.crashed && !taxi.staged;
      // From the top of a flash every time, so a tap of Loco always shows a light.
      if (on && !taxi.fakeSiren) clock = 0;
      taxi.fakeSiren = on;
      clock += dt;
      level = on ? 1 : Math.max(0, level - dt / COAST);
      setLamp(on && beaconOn(clock) ? 1 : 0);
      beams.visible = level > 0;
      beams.rotation.y -= TURN * dt;
      beams.scale.setScalar(level);
    },
    reset: out,
  };
}
