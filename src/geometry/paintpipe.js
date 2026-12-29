import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';

// The paint exhaust (shop part `paint`, game/painttrail.js): a fat chrome pipe out of either side of the back
// bumper, kicked up and flared like a horn, each brimming with paint that runs over its lip and down.
// Car-local, +x the nose, before TAXI_SCALE.
//
// Kicked up because the camera looks down on the car: a level pipe shows a sliver of its mouth, and the mouth
// full of color is what says which paint is in there. Clear of the trunk, which the magnet and the seat use.

const FOOT = { x: -1.66, y: 0.62, z: 0.53 };   // where the pipe comes out from under the car
const KICK = 0.55;                            // rad up from level
const LONG = 0.7;                            // foot to lip
const MOUTH = 0.3;

/**
 * What runs over each lip, left pipe then right: `[how far round, how long, how fat]`. Not a mirrored pair, or a
 * copied one (Tyler, 2026-12-28: "randomize the drips a bit more so both paint exhausts don't look identical").
 */
const DRIPS = [
  [[-0.78, 0.1, 0.05], [-0.4, 0.27, 0.07], [0.08, 0.15, 0.058], [0.5, 0.42, 0.085]],
  [[-0.6, 0.36, 0.08], [-0.02, 0.13, 0.09], [0.38, 0.23, 0.055], [0.85, 0.07, 0.048]],
];

const paint = (g, hue, finish) => softenNormals(setFinish(bakeColor(g, hue), finish), 50);

/** Both pipes in one geometry. `userData.ink` is the first of its vertices that are paint: all the rest are. */
export function paintPipeGeometry() {
  const ink = PALETTE.trailInks[0];
  const chrome = [];
  const wet = [];
  for (const s of [-1, 1]) {
    // A lathe stands up +y; laid back over the tail and tipped up by KICK.
    const lay = (g) => g.rotateZ(Math.PI / 2 - KICK).translate(FOOT.x, FOOT.y, s * FOOT.z);
    const horn = [[0.12, -0.5], [0.12, 0], [0.13, 0.18], [0.17, 0.36], [0.24, 0.54], [MOUTH, LONG - 0.05], [MOUTH + 0.035, LONG], [MOUTH + 0.02, LONG + 0.035], [MOUTH - 0.03, LONG + 0.035], [MOUTH - 0.06, LONG - 0.03]];
    chrome.push(paint(lay(new THREE.LatheGeometry(horn.map(([r, h]) => new THREE.Vector2(r, h)), 36)), color('bumperChrome'), FINISH.METAL));
    // Brim full, inside a chrome lip: a dome over the whole mouth hid the pipe and read as a lollipop.
    const pool = [[MOUTH - 0.045, LONG], [MOUTH - 0.06, LONG + 0.03], [0.14, LONG + 0.055], [0.0001, LONG + 0.065]];
    wet.push(paint(lay(new THREE.LatheGeometry(pool.map(([r, h]) => new THREE.Vector2(r, h)), 36)), ink, FINISH.PAINT));
    // Runs over the low side of the lip, hanging straight down whatever way the pipe points.
    const mouth = new THREE.Vector3(FOOT.x - Math.cos(KICK) * LONG, FOOT.y + Math.sin(KICK) * LONG, s * FOOT.z);
    for (const [round, drop, r] of DRIPS[s < 0 ? 0 : 1]) {
      const low = -Math.cos(round) * (MOUTH + 0.03);
      const at = new THREE.Vector3(mouth.x + low * Math.sin(KICK), mouth.y + low * Math.cos(KICK), mouth.z + Math.sin(round) * (MOUTH + 0.03));
      const run = [[0.0001, -drop - r], [r * 0.75, -drop - r * 0.7], [r, -drop], [r * 0.7, -drop + r], [r * 0.62, -drop * 0.4], [r, 0.03], [r * 0.8, 0.09], [0.0001, 0.12]];
      // Through a curve: the points alone show as corners on the shop's card.
      const hang = new THREE.SplineCurve(run.map(([a, h]) => new THREE.Vector2(a, h))).getPoints(16).map((p) => p.setX(Math.max(1e-4, p.x)));
      wet.push(paint(new THREE.LatheGeometry(hang, 16).translate(at.x, at.y, at.z), ink, FINISH.PAINT));
    }
  }
  const flat = [...chrome, ...wet].map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  g.userData.ink = chrome.reduce((n, p) => n + p.attributes.position.count, 0);
  flat.forEach((p) => p.dispose());
  return g;
}

/** Refill the pipes with `hue` (a THREE.Color): the paint's own vertices, in place. */
export function inkPipes(geometry, hue) {
  const { color: at } = geometry.attributes;
  for (let i = geometry.userData.ink; i < at.count; i++) at.setXYZ(i, hue.r, hue.g, hue.b);
  at.needsUpdate = true;
}
