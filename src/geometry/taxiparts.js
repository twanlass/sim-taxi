import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { WHEEL_W, SILL_Y } from './wheels.js';
import { BODY_TOP } from './damage.js';

// What the garage bolts onto the box-built taxi (`?taxibody=classic`; the default body's are in
// geometry/streettaxi.js), and the chameleon paint both bodies wear. Car-local, +x the nose, before TAXI_SCALE.
//
// Sized for the camera, not for the car: 1 unit is about 9px here through TAXI_SCALE, so a bar as
// thin as the garage's own (0.043) would be a third of a pixel. Every tube is at least 0.11, and each
// level changes the **outline** or a whole colour, because at this size nothing smaller is seen.
//
// Every part is merged down to one mesh per level and drawn on the shell's own material, so a fully
// fitted taxi is one more draw for the bar, one for the motor and one a wheel.

const IRON = 'partIron';
const CHROME = 'bumperChrome';
const NOSE = 1.7;

// Satin black for the iron and paint for the gold: under METAL both turn into the sky they reflect,
// and a black bar came out powder blue.
const finishOf = (name) => (name === IRON ? FINISH.MATTE : name === 'partGold' ? FINISH.PAINT : FINISH.METAL);
const part = (geo, name, finish = finishOf(name)) => setFinish(bakeColor(geo, color(name)), finish);
const box = (w, h, d, x, y, z, name, finish) => part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), name, finish);
/** A cylinder lying along x (`axis` 'x') or across the car ('z'). */
const rod = (r, len, axis, x, y, z, name, finish, sides = 10) => {
  const g = new THREE.CylinderGeometry(r, r, len, sides);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  return part(g.translate(x, y, z), name, finish);
};
const merge = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };

/**
 * What the close-up taxi in the garage taught the street one (Tyler, 2026-12-22: "what can we learn
 * from / steal from the high res garage taxi"): the face. It had none in daylight, because every lamp
 * on it is a pod that only shows when lit. Round headlights in chrome rims, round red tail lamps, a
 * plate on the tail, and a lip over each arch, which is what turns the slab side into fenders.
 * Merged into the shell, so it costs no draw. `?taxitrim=classic` leaves it off.
 */
export function trimParts(len, width, anchors, archR) {
  const parts = [];
  const nose = len / 2;
  const y = BODY_TOP - 0.21;
  for (const s of [-1, 1]) {
    parts.push(rod(0.19, 0.05, 'x', nose + 0.02, y, s * 0.6, CHROME, undefined, 16), rod(0.145, 0.03, 'x', nose + 0.05, y, s * 0.6, 'partFog', FINISH.MATTE, 16));
    parts.push(rod(0.17, 0.05, 'x', -nose - 0.02, y, s * 0.6, CHROME, undefined, 16), rod(0.13, 0.03, 'x', -nose - 0.05, y, s * 0.6, 'partTail', FINISH.MATTE, 16));
  }
  parts.push(box(0.03, 0.2, 0.46, -nose - 0.02, y - 0.24, 0, 'taxiSign', FINISH.MATTE));
  for (const a of anchors) {
    // A half ring standing 0.06 off the flank. Under the door's skin and the dark gap behind it
    // (0.075 and up), so an open rear door still clears it.
    const lip = new THREE.Shape();
    lip.absarc(0, 0, archR + 0.09, -0.12, Math.PI + 0.12, false);
    lip.absarc(0, 0, archR, Math.PI + 0.12, -0.12, true);
    const g = new THREE.ExtrudeGeometry(lip, { depth: 0.08, bevelEnabled: false, curveSegments: 10 });
    g.translate(a.x, a.y, a.z > 0 ? width / 2 - 0.02 : -width / 2 - 0.06);
    parts.push(part(g, 'taxiBody', FINISH.PAINT));
  }
  return parts;
}

/**
 * The bull bar: a heavy bumper with a hoop round each headlight, in place of the chrome one. Level 2
 * adds four fog lamps, level 3 carries it round the car as a rail along each sill.
 */
export function bullBarGeometry(level) {
  const x = NOSE + 0.2;
  const low = SILL_Y + 0.02;
  const top = BODY_TOP - 0.02;
  const parts = [box(0.34, 0.26, 1.86, NOSE + 0.15, low + 0.13, 0, IRON)];
  parts.push(rod(0.06, 1.86, 'z', x, top, 0, IRON), rod(0.045, 1.8, 'z', x, (low + top) / 2 + 0.18, 0, IRON));
  for (const z of [-0.9, -0.34, 0.34, 0.9]) parts.push(rod(0.06, top - low - 0.1, 'y', x, (low + top) / 2 + 0.08, z, IRON));
  for (const z of [-0.9, 0.9]) parts.push(rod(0.055, 0.24, 'x', NOSE + 0.08, top, z, IRON));
  if (level >= 2) {
    for (const z of [-0.72, -0.34, 0.34, 0.72]) {
      parts.push(rod(0.115, 0.1, 'x', x + 0.14, low + 0.15, z, CHROME), rod(0.085, 0.03, 'x', x + 0.2, low + 0.15, z, 'partFog', FINISH.MATTE));
    }
  }
  if (level >= 3) {
    for (const s of [-1, 1]) {
      // Between the wheels, just proud of the tread, so it never runs through a steered one.
      parts.push(rod(0.075, 0.86, 'x', 0, SILL_Y - 0.02, s * 1.02, IRON));
      for (const px of [-0.32, 0.32]) parts.push(rod(0.05, 0.3, 'z', px, SILL_Y - 0.02, s * 0.88, IRON));
    }
    parts.push(rod(0.06, 0.72, 'z', x + 0.02, top + 0.2, 0, IRON));
    for (const z of [-0.34, 0.34]) parts.push(rod(0.06, 0.22, 'y', x + 0.01, top + 0.1, z, IRON));
  }
  return merge(parts);
}

/**
 * The hot rod motor, up through the bonnet: block, red valve covers, a chrome blower and an intake
 * with red throats facing forward, and a pair of pipes along each sill. Each level stands taller, and
 * level 3 has four stacks a side out of the bonnet.
 */
export function motorGeometry(level) {
  const X = 1.12;
  const lift = 0.05 * (level - 1);
  const y = BODY_TOP;
  const parts = [
    box(0.62, 0.16, 0.72, X, y + 0.06, 0, 'partBlock'),
    box(0.5, 0.2 + lift, 0.4, X, y + 0.23 + lift / 2, 0, CHROME),
  ];
  for (const s of [-1, 1]) parts.push(box(0.5, 0.15, 0.17, X, y + 0.17, s * 0.32, 'partRed', FINISH.PAINT));
  const intake = y + 0.43 + lift;
  // Three ribs across the blower, the detail that says blower rather than box.
  for (const dx of [-0.14, 0, 0.14]) parts.push(box(0.05, 0.05, 0.44, X + dx, y + 0.34 + lift, 0, 'partBlock'));
  parts.push(box(0.46, 0.2, 0.62, X + 0.02, intake + 0.02, 0, CHROME));
  parts.push(box(0.03, 0.12, 0.52, X + 0.255, intake + 0.02, 0, 'taxiTrim', FINISH.MATTE));
  for (const z of [-0.17, 0, 0.17]) parts.push(rod(0.055, 0.03, 'x', X + 0.275, intake + 0.02, z, 'partRed', FINISH.PAINT));
  if (level >= 2) parts.push(rod(0.17, 0.09, 'x', X + 0.33, y + 0.14, 0, 'partBlock', FINISH.METAL, 14));
  for (const s of [-1, 1]) {
    for (const [dy, back] of [[0, 0], [-0.13, 0.12]]) parts.push(rod(0.065, 0.86 - back, 'x', -0.02 - back / 2, SILL_Y + 0.1 + dy, s * 0.9, CHROME));
    if (level >= 3) {
      for (const dx of [-0.2, -0.06, 0.08, 0.22]) {
        const g = new THREE.CylinderGeometry(0.05, 0.05, 0.42, 8).translate(0, 0.21, 0).rotateX(s * 0.75).translate(X + dx, y + 0.1, s * 0.38);
        parts.push(part(g, CHROME));
      }
    }
  }
  return merge(parts);
}

/**
 * One dress wheel, laid over the outside of a stock one (the rears are merged into the shell, so the
 * wheel itself cannot be swapped): a deep chrome dish with five spokes. Level 2 puts a white wall round
 * it, level 3 turns the metal gold. `side` is the flank it faces.
 */
export function dressWheelGeometry(level, side) {
  const metal = level >= 3 ? 'partGold' : CHROME;
  const face = WHEEL_W / 2 + 0.075;
  const parts = [];
  if (level >= 2) parts.push(rod(0.6, 0.03, 'z', 0, 0, face - 0.035, 'taxiSign', FINISH.MATTE, 20));
  parts.push(rod(0.5, 0.05, 'z', 0, 0, face - 0.02, metal, undefined, 20));
  parts.push(rod(0.4, 0.02, 'z', 0, 0, face + 0.012, 'taxiTrim', FINISH.MATTE, 20));
  for (let i = 0; i < 5; i++) {
    const g = new THREE.BoxGeometry(0.15, 0.4, 0.05).translate(0, 0.2, face + 0.035).rotateZ((i / 5) * Math.PI * 2);
    parts.push(part(g, metal));
  }
  parts.push(rod(0.12, 0.09, 'z', 0, 0, face + 0.05, metal));
  const g = merge(parts);
  if (side < 0) g.rotateY(Math.PI);
  return g;
}

// --- The chameleon paint --------------------------------------------------------------------------

// The sets it comes in, a new one every shift (`setCoat`). Green, purple and pink in every one, and no orange (Tyler,
// 2026-12-28). There and back again rather than round: green and pink are opposites, and where one ran straight into
// the other the paint was mud. So half the loop is all of it, and about that much of it is on the car at once.
const COATS = [
  ['mysteryGreen', 'mysteryBlue', 'mysteryPurple', 'mysteryPink', 'mysteryPurple', 'mysteryBlue'],
  ['mysteryPink', 'mysteryPurple', 'mysteryTeal', 'mysteryGreen', 'mysteryTeal', 'mysteryPurple'],
  ['mysteryTeal', 'mysteryGreen', 'discoBlue', 'mysteryPurple', 'discoPink', 'mysteryPurple', 'discoBlue', 'mysteryGreen'],
];
// How much of the loop the car's length takes up, and how fast the whole of it turns with the car.
const ALONG = 0.13;
const UP = 0.12;
const TURN = 1 / Math.PI;
// Radians of heading between repaints. A colour step this small is under what an eye catches on a
// 40px car, and it keeps a straight road free of uploads.
const STEP = 0.06;
// The cop paint: where it spreads from (the back of the roof), how far off the last of the body is, and how much of
// the way its edge takes up. The edge is lit, or a blue this strong arrives as a cut rather than as a wash.
const WASH_FROM = [-0.42, 2, 0];
const WASH_FAR = 2.9;
const WASH_EDGE = 0.16;
const WASH_LIT = 0.75;

/**
 * Paint that changes colour with the angle you see it from, as vertex colours. The view never turns,
 * so "the angle you see it from" is the car's own heading, and the whole effect is a repaint of the
 * yellow vertices when the heading moves. In the vertex colours rather than the shader because the
 * same line then works on both renderers and in a crash replay's copy of the car.
 *
 * `meshes` are everything wearing `taxiBody`, each with where it hangs in the car, for the gradient.
 *
 * **The cop paint goes over it** (`setWash`), whatever paint is on: the fake siren's disguise (game/fakesiren.js),
 * spreading down from the light on the roof. The checkers, the sign and the chrome are other colors, so they stay.
 */
export function createChameleon(meshes) {
  const body = color('taxiBody');
  const cop = color('policeBody');
  const lit = new THREE.Color('#ffffff');
  let coat = 0;
  let stops = COATS[0].map((k) => color(k).clone());
  const coats = meshes.map(({ mesh, x = 0, y = 0 }) => {
    const { color: attr, position, normal } = mesh.geometry.attributes;
    const at = [];
    for (let i = 0; i < attr.count; i++) {
      if (Math.abs(attr.getX(i) - body.r) + Math.abs(attr.getY(i) - body.g) + Math.abs(attr.getZ(i) - body.b) < 0.02) {
        // Up-facing panels sit part of a turn round from the flanks, the way a real flip paint splits.
        at.push(i, (position.getX(i) + x) * ALONG + (position.getY(i) + y) * UP + Math.max(0, normal.getY(i)) * 0.16,
          Math.hypot(position.getX(i) + x - WASH_FROM[0], position.getY(i) + y - WASH_FROM[1], position.getZ(i) - WASH_FROM[2]) / WASH_FAR);
      }
    }
    return { attr, at };
  });
  const c = new THREE.Color();
  let on = false;
  let shown = Infinity;
  let heading = 0;
  // The cop paint lies between the two: it has come as far as `head`, and gone again as far as `tail`, 0 to 1 each.
  let [head, tail] = [0, 0];
  const over = (front, reach) => THREE.MathUtils.clamp((front * (1 + WASH_EDGE) - reach) / WASH_EDGE, 0, 1);
  const write = (pick) => {
    for (const { attr, at } of coats) {
      for (let k = 0; k < at.length; k += 3) {
        pick(at[k + 1]);
        if (head > 0) {
          const [a, b] = [over(head, at[k + 2]), over(tail, at[k + 2])];
          c.lerp(cop, a * (1 - b)).lerp(lit, 4 * WASH_LIT * Math.max(a * (1 - a), b * (1 - b)));
        }
        attr.setXYZ(at[k], c.r, c.g, c.b);
      }
      attr.needsUpdate = true;
    }
  };
  return {
    set(want) {
      if (want === on) return;
      on = want;
      shown = Infinity;
      if (on) this.update(heading);
      else write(() => c.copy(body));
    },
    on: () => on,
    /** The cop paint, `to` 0 to 1 as it spreads over the car and `gone` 0 to 1 as it goes the same way. */
    setWash(to, gone = 0) {
      const [h, t] = gone >= 1 ? [0, 0] : [to, gone];
      if (h === head && t === tail) return;
      [head, tail] = [h, t];
      shown = Infinity;
      if (on) this.update(heading);
      else write(() => c.copy(body));
    },
    /** Which set of colours, by the shift. */
    setCoat(n) {
      const next = ((n % COATS.length) + COATS.length) % COATS.length;
      if (next === coat) return;
      coat = next;
      stops = COATS[coat].map((k) => color(k).clone());
      shown = Infinity;
      this.update(heading);
    },
    /** Called every frame with the car's heading. */
    update(yaw) {
      heading = yaw;
      if (!on) return;
      const turned = Math.atan2(Math.sin(yaw - shown), Math.cos(yaw - shown));
      if (shown !== Infinity && Math.abs(turned) < STEP) return;
      shown = yaw;
      // A half turn is once round the loop, so opposite headings match and there is no seam at ±π.
      const base = ((yaw * TURN) % 1 + 1) % 1;
      write((u) => {
        const t = (((base + u) % 1 + 1) % 1) * stops.length;
        const k = Math.floor(t) % stops.length;
        c.copy(stops[k]).lerp(stops[(k + 1) % stops.length], t - Math.floor(t));
      });
    },
  };
}
