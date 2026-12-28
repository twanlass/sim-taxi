import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { LIGHT_EMISSIVE } from './lights.js';

// The shop's fake siren (game/fakesiren.js): the stick-on red light a TV detective leans out of the window and slaps on
// the roof. It is the 🚨 the HUD used to show in a chase (`sirenParts`, which game/chasesiren.js draws too): Tyler,
// 2026-12-28, "it was pretty good. It looked a lot like the siren emoji". And the lead runs off to the driver's window,
// because it is plugged into the cigarette lighter. Car-local, before TAXI_SCALE, about the middle of the underside of the
// foot, so it can stand on the roof or on top of a hat.

/** The 🚨's own size: a drum, the lip round its top, and the lens standing on that. */
export const SIREN = Object.freeze({ base: 0.62, baseH: 0.26, lip: 0.66, lipH: 0.07, lens: 0.46, lensH: 0.6, chamfer: 0.1 });
const LENS_Y = SIREN.baseH + SIREN.lipH;
/** The size it is on the roof, against that, and how high the middle of its lens is there. */
const ON_ROOF = 0.75;
export const BEACON = Object.freeze({ size: ON_ROOF, lampY: (LENS_Y + (SIREN.lensH + SIREN.chamfer) / 2) * ON_ROOF });
/** Where it goes with a goose, a mirror ball or the shark's fin on the roof: over the driver's door, and smaller. */
export const BEACON_BESIDE = Object.freeze({ x: -0.1, z: -0.56, size: 0.68 });
/**
 * With the mohawk on: a smaller light again, on the shaved side of the head over the driver's door. Its crown is hair,
 * which would grow through the light and bend. `y` is from the roof, a little into the scalp (`HEAD`, geometry/mohawk.js).
 */
export const BEACON_ON_MOHAWK = Object.freeze({ y: 0.52, z: -0.36, size: 0.62 });
/** On the shark's nose, small enough to balance there and pushed down over the tip (`TIP`, geometry/sharkhat.js). `y` is from the roof. */
export const BEACON_ON_SHARK = Object.freeze({ x: 0.06, y: 2.17, size: 0.6 });

const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 40);
const drum = (top, bottom, h, y) => new THREE.CylinderGeometry(top, bottom, h, 8).translate(0, y + h / 2, 0);

/**
 * The 🚨, eight-sided and flat-faced on purpose: a round dome read as a blob, and Tyler asked for it "more square like
 * the emoji". `lens` is the lens's own radius, so that a lit one can stand a hair outside a dark one.
 */
export function sirenParts(lens = SIREN.lens) {
  const { base, baseH, lip, lipH, lensH, chamfer } = SIREN;
  return {
    base: drum(base * 0.92, base, baseH, 0),
    lip: drum(lip, lip, lipH, baseH),
    lens: mergeGeometries([drum(lens, lens, lensH, LENS_Y), drum(lens - chamfer, lens, chamfer + lens - SIREN.lens, LENS_Y + lensH)]),
  };
}

/** The light with nothing lit: the drum, the lip and a dark red lens. */
export function beaconGeometry() {
  const { base, lip, lens } = sirenParts();
  const parts = [paint(base, 'chaseSirenBase', FINISH.PAINT), paint(lip, 'chaseSirenLip', FINISH.METAL), paint(lens, 'sirenRedOff', FINISH.PAINT)]
    .map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g.scale(ON_ROOF, ON_ROOF, ON_ROOF);
}

/** The lead, from the foot to the top of the driver's window: over the roof's edge and in. Only on the bare roof. */
export function beaconLeadGeometry(drop = 0.34, out = 0.86) {
  const at = [[-0.05, 0.05, -0.38], [0.12, 0.035, -0.5], [0.02, 0.03, -0.62], [0.2, 0.04, -0.74], [0.24, -0.02, -out], [0.26, -drop, -out - 0.02]];
  const curve = new THREE.CatmullRomCurve3(at.map((p) => new THREE.Vector3(...p)));
  return softenNormals(paint(new THREE.TubeGeometry(curve, 30, 0.032, 7, false), 'taxiTrim', FINISH.MATTE), 60);
}

/** The lens lit, a hair outside the dark one, about the lamp in the middle of it: on and off is a scale. */
export const beaconLampGeometry = () => softenNormals(sirenParts(SIREN.lens + 0.016).lens.toNonIndexed(), 40)
  .scale(ON_ROOF, ON_ROOF, ON_ROOF).translate(0, -BEACON.lampY, 0);
export const beaconLampMaterial = () => new THREE.MeshLambertMaterial({
  color: color('lightRed'), emissive: color('lightRed'), emissiveIntensity: LIGHT_EMISSIVE,
});
