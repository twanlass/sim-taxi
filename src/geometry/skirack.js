import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// A clamp-style roof rack and the pair of skis in it: on the ambient VW camper (geometry/classics.js), and the shop's
// ski rack on the taxi (shop part `skis`). One model, so the two look like they came out of the same store.

const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
const paint = (g, name, finish = FINISH.PAINT) => setFinish(bakeColor(g, color(name)), finish);
/** Label a part for the model workshop's pin. */
const named = (label, g) => { g.userData.part = label; return g; };

const SKI_H = 0.05;

/**
 * One ski, lying along x with its tip toward the tail of the car: `z` is its middle, `y` its base,
 * the face it slides on, and `up` which way it faces: 1 with its top to the sky, -1 upside down.
 * The tip curls that way.
 */
function skiGeometry(x0, x1, y, z, up, wide) {
  const TIP = 0.42;        // how much of the tip end curls away from the base, and tapers
  const HEEL = 0.1;
  // Its cuts go where the shape bends: most in the curl, one long straight, one at the heel's taper.
  // Even cuts took three times the corners, in every slot of the camper's instanced mesh.
  const cuts = [...[0, 1, 2, 3, 4, 5].map((k) => x0 + (TIP * k) / 5), x1 - HEEL, x1];
  const n = cuts.length - 1;
  const g = new THREE.BoxGeometry(n, SKI_H, wide, n, 1, 1);
  g.translate(n / 2, y + (up * SKI_H) / 2, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = cuts[Math.round(pos.getX(i))];
    pos.setX(i, x);
    const t = Math.max(0, (x0 + TIP - x) / TIP);
    const b = Math.max(0, (x - (x1 - HEEL)) / HEEL);
    // Bent and tapered by position, so the box's shared corners stay together.
    pos.setY(i, pos.getY(i) + up * 0.2 * t * t);
    pos.setZ(i, pos.getZ(i) * (1 - 0.65 * t ** 3) * (1 - 0.3 * b * b));
  }
  g.translate(0, 0, z);
  return g;
}

/**
 * The rack and its skis (Tyler, 2026-12-28), standing on a roof at `top` which is `wide` across. Two plain grey
 * metal crossbars on feet at `bars`, and on each a black clamp `jaw` across: a jaw under the skis and a jaw over
 * them, joined at both ends. The skis run from `from` to `to` along the car and sit to the driver's side, at -z,
 * sandwiched base to base with the tips to the back, so the two tips curl apart, one up and one down behind the
 * roof. They are over twice a real one's width: at play zoom a true one is under a pixel across.
 */
export function skiRackParts({
  top, wide, bars = [-1.0, 0.4], from = -1.85, to = 0.95, jaw = (wide - 0.06) * 0.75, skiZ = -0.28, skiW = 0.22, binding = -0.32, finish = FINISH.PAINT,
}) {
  const parts = [];
  const footZ = wide / 2 - 0.09;
  const black = (label, g) => parts.push(named(label, paint(g, 'westfaliaTrim', FINISH.TYRE)));
  const bar = (label, g) => parts.push(named(label, paint(g, 'westfaliaRackBar')));
  // A box by its bottom and top above the roof. Each part runs 0.005 or more into the one it sits on, so no
  // two share a plane.
  const slab = (sx, y0, y1, sz, x, z) => box(sx, y1 - y0, sz, x, top + (y0 + y1) / 2, z);
  const GAP = 0.02;          // between the two bases, so the pair reads as two skis
  const BASE = 0.24;         // the middle of the sandwich
  const under = BASE - GAP / 2 - SKI_H;
  const over = BASE + GAP / 2 + SKI_H;
  for (const x of bars) {
    bar('rack crossbar', slab(0.08, 0.07, 0.13, wide - 0.06, x, 0));
    for (const sz of [-1, 1]) bar('rack foot', slab(0.13, -0.01, 0.1, 0.1, x, sz * footZ));
    black('ski clamp', slab(0.12, 0.12, under + 0.005, jaw, x, 0));
    black('ski clamp', slab(0.12, over - 0.005, over + 0.05, jaw, x, 0));
    for (const sz of [-1, 1]) {
      black('ski clamp', slab(0.1, under - 0.01, over + 0.01, 0.07, x, sz * (jaw / 2 - 0.045)));
    }
  }
  for (const up of [-1, 1]) {
    const y = top + BASE + (up * GAP) / 2;
    parts.push(named('ski', softenNormals(paint(skiGeometry(from, to, y, skiZ, up, skiW), 'westfaliaSki', finish))));
    // The binding, on the ski's top: the lower ski's hangs between the two bars.
    black('ski binding', box(0.34, 0.08, skiW * 0.7, binding, y + up * (SKI_H + 0.035), skiZ));
  }
  return parts;
}

/**
 * The taxi's, about the roof under it. The bars stand one each side of the taxi sign, which goes on popping up and down
 * between them, and the skis are right at the edge of the roof to miss it: the sign is 0.38 out from the middle.
 * `over` is the top of the clamps, where a hat goes. Matte, because the taxi's gloss blew a flat ski out to white.
 */
export const SKIS = Object.freeze({ over: 0.35 });
export function taxiSkiRackGeometry() {
  const parts = skiRackParts({ top: 0, wide: 1.44, bars: [-0.55, 0.3], from: -1.46, to: 0.82, jaw: 1.36, skiZ: -0.5, skiW: 0.2, binding: -0.12, finish: FINISH.MATTE });
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
}
