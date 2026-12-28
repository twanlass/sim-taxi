import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { LIGHT_EMISSIVE } from './lights.js';

// The shop's fake siren (game/fakesiren.js): the stick-on red light a TV detective leans out of the window and slaps on
// the roof. A magnet foot, a chrome ring, a red dome, and the lead running off to the driver's window, because it
// is plugged into the cigarette lighter. Car-local, before TAXI_SCALE, about the middle of the underside of the
// foot, so it can stand on the roof or on top of a hat.

/** The dome's radius, how high its middle stands, and the height of the whole thing. */
export const BEACON = Object.freeze({ r: 0.33, domeY: 0.2, top: 0.68, lampY: 0.4 });
/** Where it goes with a goose or a mirror ball on the roof: over the driver's door, and smaller. */
export const BEACON_BESIDE = Object.freeze({ x: -0.1, z: -0.56, size: 0.68 });
/**
 * With the mohawk on: a smaller light again, on the shaved side of the head over the driver's door. Its crown is hair,
 * which would grow through the light and bend. `y` is from the roof, a little into the scalp (`HEAD`, geometry/mohawk.js).
 */
export const BEACON_ON_MOHAWK = Object.freeze({ y: 0.52, z: -0.36, size: 0.62 });

const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 50);
const turned = (points, sides = 28) => new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), sides);
// A bullet of a dome: straight up a little, then over.
const dome = (r, y0, top) => {
  const wall = y0 + (top - y0) * 0.35;
  const over = Array.from({ length: 9 }, (_, k) => {
    const a = (k / 8) * Math.PI / 2;
    return [Math.max(0.0001, Math.cos(a) * r), wall + Math.sin(a) * (top - wall)];
  });
  return turned([[r, y0], ...over]);
};

/** The light with nothing lit: the foot, the ring and a dark red dome. */
export function beaconGeometry() {
  const parts = [
    paint(turned([[0.0001, 0], [0.43, 0], [0.45, 0.03], [0.43, 0.1], [0.36, 0.13], [0.0001, 0.13]]), 'taxiTrim', FINISH.MATTE),
    paint(turned([[0.34, 0.1], [0.385, 0.13], [0.385, 0.19], [0.34, 0.22]]), 'bumperChrome', FINISH.METAL),
    paint(dome(BEACON.r, BEACON.domeY, BEACON.top), 'sirenRedOff', FINISH.PAINT),
  ].map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}

/** The lead, from the foot to the top of the driver's window: over the roof's edge and in. Only on the bare roof. */
export function beaconLeadGeometry(drop = 0.34, out = 0.86) {
  const at = [[-0.05, 0.05, -0.38], [0.12, 0.035, -0.5], [0.02, 0.03, -0.62], [0.2, 0.04, -0.74], [0.24, -0.02, -out], [0.26, -drop, -out - 0.02]];
  const curve = new THREE.CatmullRomCurve3(at.map((p) => new THREE.Vector3(...p)));
  return paint(new THREE.TubeGeometry(curve, 30, 0.032, 7, false), 'taxiTrim', FINISH.MATTE);
}

/** The dome lit, a hair outside the dark one, about the lamp in the middle of it: on and off is a scale. */
export const beaconLampGeometry = () => dome(BEACON.r + 0.012, BEACON.domeY, BEACON.top + 0.012).translate(0, -BEACON.lampY, 0);
export const beaconLampMaterial = () => new THREE.MeshLambertMaterial({
  color: color('lightRed'), emissive: color('lightRed'), emissiveIntensity: LIGHT_EMISSIVE,
});
