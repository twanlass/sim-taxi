import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { FRAMES, LEN, tongueGeometry } from './firetongue.js';

// The rocket engine (shop part `jet`, game/jet.js): a whole jet engine bolted to the trunk, its intake
// over the rear window and its nozzle out past the back bumper, and the fire that comes out of it. The step up
// from the hot rod motor, which it needs under the hood first (`needs`, game/upgrades.js).
//
// In its own frame, before TAXI_SCALE: +x is the nose, and the origin is the middle of the barrel. Fat on
// purpose: the barrel is 0.94 across a body 2 wide, because at play zoom that is 9px.

/** Where the middle of the engine is, car-local; how far back its nozzle ends from there, and the nozzle's radius. */
export const JET = Object.freeze({ x: -1.62, y: 2.13, tail: 0.86, mouth: 0.36 });
const LID_Y = 1.53;        // the trunk lid under it, at its lowest across the feet

// `bakeColor` recomputes the normals per face, so the curve has to be put back after it.
const paint = (g, name, finish) => softenNormals(setFinish(bakeColor(g, color(name)), finish), 40);
const join = (parts) => {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const g = mergeGeometries(flat, false);
  parts.forEach((p) => p.dispose());
  return g;
};
/** A ring of [radius, x] points turned about the engine's own axis; listed tail to nose they face out. */
const turned = (points, name, finish = FINISH.METAL, sides = 28) => paint(
  new THREE.LatheGeometry(points.map(([r, x]) => new THREE.Vector2(r, x)), sides).rotateZ(-Math.PI / 2), name, finish);

/** The engine and the two pylons it stands on: one mesh. */
export function jetGeometry() {
  const { tail, mouth } = JET;
  const parts = [
    // The nozzle: dark petals, necked in off the barrel and flared at the end, and the throat inside it.
    turned([[mouth - 0.05, -tail], [mouth, -tail], [mouth - 0.02, -tail + 0.12], [0.33, -0.5], [0.4, -0.42]], 'partIron'),
    turned([[0.0001, -0.52], [0.24, -0.52], [mouth - 0.05, -tail]].reverse(), 'taxiTrim', FINISH.MATTE),
    // The barrel, red with a bright band at each end, and the polished lip of the intake rolled back into it.
    turned([[0.4, -0.44], [0.45, -0.42], [0.47, -0.34], [0.47, -0.3]], 'bumperChrome'),
    turned([[0.47, -0.3], [0.485, -0.1], [0.485, 0.2], [0.475, 0.36]], 'partRed', FINISH.PAINT),
    turned([[0.475, 0.36], [0.47, 0.5], [0.44, 0.58], [0.4, 0.6], [0.37, 0.57], [0.36, 0.46]], 'bumperChrome'),
    turned([[0.36, 0.46], [0.0001, 0.44]], 'taxiTrim', FINISH.MATTE),
    // The spinner in the middle of it.
    turned([[0.13, 0.43], [0.115, 0.5], [0.07, 0.57], [0.0001, 0.6]], 'taxiSign', FINISH.PAINT, 18),
  ];
  // The fan: blades with a gap between them, each turned a little on its own length.
  for (let k = 0; k < 9; k++) {
    parts.push(paint(new THREE.BoxGeometry(0.03, 0.26, 0.11).rotateY(0.6).translate(0.475, 0.23, 0).rotateX((k / 9) * Math.PI * 2), 'partSteel', FINISH.METAL));
  }
  // A white stripe round the red, which says rocket at a size where the fan does not show.
  parts.push(turned([[0.484, -0.02], [0.492, -0.015], [0.492, 0.085], [0.484, 0.09]], 'taxiSign', FINISH.PAINT));
  // Two pylons, wide at the lid, each on a foot with its bolts.
  const foot = LID_Y - JET.y;
  for (const x of [-0.1, 0.36]) {
    const slab = new THREE.CylinderGeometry(0.2, 0.34, -foot - 0.3, 4, 1).rotateY(Math.PI / 4).scale(0.32, 1, 1.25).translate(x, (foot - 0.3) / 2, 0);
    parts.push(paint(slab, 'partIron', FINISH.METAL));
    parts.push(paint(new THREE.BoxGeometry(0.24, 0.1, 0.86).translate(x, foot + 0.01, 0), 'partSteel', FINISH.METAL));
    for (const z of [-0.36, 0.36]) {
      parts.push(paint(new THREE.SphereGeometry(0.045, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, foot + 0.06, z), 'partIron', FINISH.METAL));
    }
  }
  return join(parts);
}

/** How long the flame is at full burn, off the nozzle, car-local. The Loco plume is 3 in the world. */
export const JET_FLAME_LEN = 3.9;
export const JET_FLAMES = FRAMES;
const FLAME_FAT = 1.02;    // times the Loco tongue's own half-width of 0.5, to come out at the nozzle's
// The Loco plume's three flat colours, (length, width) of each, and the hot core longer than the plume's is.
const LAYERS = [['locoFlameOuter', 1, 1], ['locoFlameMid', 0.8, 0.7], ['locoFlameCore', 0.58, 0.44]];

/**
 * One of the flame's silhouettes: the Loco plume's own tongue, longer and straighter, all three colours in
 * one mesh so it is one draw. Pointing down -x from the nozzle at the origin. The outer two are wound inside
 * out: only their far walls are drawn, so what is inside them is in front of them from everywhere and it
 * still reads as three flat shapes with nothing sorted and nothing see-through.
 */
export function jetFlameGeometry(frame) {
  const parts = LAYERS.map(([name, long, wide], n) => {
    const g = tongueGeometry((frame / FRAMES) * Math.PI * 2);
    g.scale((JET_FLAME_LEN / LEN) * long, FLAME_FAT * wide * 0.96, FLAME_FAT * wide * 0.96);
    g.rotateY(Math.PI);
    if (n < 2) {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i += 3) {
        const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
        p.setXYZ(i + 1, x, y, z);
      }
      g.computeVertexNormals();
    }
    return bakeColor(g, color(name));
  });
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}
