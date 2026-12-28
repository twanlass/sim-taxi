import * as THREE from 'three';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The extra life's halo (shop part `life`, game/extralife.js): what the taxi wears while it has one in hand, and
// what its ghost goes up in. Car-local, before TAXI_SCALE, about its own middle.

/** How far over the roof it floats, by what else is up there; `hat` is on top of any of them, and `shark` is for the one hat that stands far taller than the rest. `tilt` tips it to the camera. */
export const HALO = Object.freeze({ r: 0.62, tube: 0.085, bare: 1.05, disco: 1.5, goose: 2.05, shark: 1.95, hat: 0.55, tilt: -0.12 });

export function haloGeometry() {
  const ring = new THREE.TorusGeometry(HALO.r, HALO.tube, 10, 36).rotateX(Math.PI / 2);
  return softenNormals(setFinish(bakeColor(ring, color('halo')), FINISH.MATTE), 60);
}
