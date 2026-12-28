import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The airbag (shop part `airbag`, game/airbag.js): packed, a beach ball rolled up tight and strapped along
// each flank; fired, the ball itself, blown up round the whole taxi.

/** The ball's radius, in world units: half again the drawn taxi's length across, so nothing of the car sticks out. */
export const BALL_R = 2.45;

// Round the ball, panel by panel. Two of the six are the taxi's own yellow, so it is still the player's car.
const PANELS = ['taxiBody', 'ballWhite', 'ballRed', 'taxiBody', 'ballWhite', 'ballBlue'];
const PER_PANEL = 10;       // columns to a panel
const ROWS = 34;
const CAP = 3;              // rows of each end that are the white cap
const SEAM = 0.022;         // how far the skin is pulled in along a seam, of the radius

const paint = (g, name, finish, crease = 50) => softenNormals(setFinish(bakeColor(g, color(name)), finish), crease);
const join = (parts) => { const g = mergeGeometries(parts, false); parts.forEach((p) => p.dispose()); return g; };

/** The ball about its own middle, its caps on the z axis: lying on its side, so the panels turn over as it rolls. */
export function airbagBallGeometry() {
  const columns = PANELS.length * PER_PANEL;
  const at = (row, col) => {
    const down = (row / ROWS) * Math.PI;
    const round = (col / columns) * Math.PI * 2;
    // Pinched along each seam, and full between them.
    const off = Math.abs(((col % PER_PANEL) / PER_PANEL) * 2 - 1);
    const r = BALL_R * (1 - SEAM * off ** 6 * Math.sin(down));
    return new THREE.Vector3(Math.sin(down) * Math.cos(round) * r, Math.sin(down) * Math.sin(round) * r, Math.cos(down) * r);
  };
  const skins = new Map();
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < columns; col++) {
      const cap = row < CAP || row >= ROWS - CAP;
      const name = cap ? 'ballWhite' : PANELS[Math.floor(col / PER_PANEL)];
      if (!skins.has(name)) skins.set(name, []);
      const [a, b, c, d] = [at(row, col), at(row + 1, col), at(row + 1, col + 1), at(row, col + 1)];
      const out = skins.get(name);
      if (row < ROWS - 1) for (const v of [a, b, c]) out.push(v.x, v.y, v.z);
      if (row > 0) for (const v of [a, c, d]) out.push(v.x, v.y, v.z);
    }
  }
  const parts = [...skins].map(([name, points]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return setFinish(bakeColor(g, color(name)), FINISH.PAINT);
  });
  // Softened as one skin, or each panel's edge would light as its own rim.
  return softenNormals(join(parts), 50);
}

/**
 * Where the rolls are strapped on the taxi, car-local and before TAXI_SCALE: one along each flank over the back
 * wheel. It is the one stretch of the car nothing else wants. The back bumper has the oil slick's plate and the
 * paint exhaust, the trunk the magnet, the seat and the rocket, the nose the ram bar, the glove and the motor, and
 * the roof everything else. Tight on three sides: the monster wheels come up to 1.13 under it, the back door
 * opens to -0.9 ahead of it, and the trunk's parts start above it. The probe holds it to all three.
 */
export const PACK = Object.freeze({ x: -1.32, y: 1.335, z: 1.03, r: 0.19, half: 0.33 });

/** The ball packed: a fat striped roll either side, each in two straps, and the red valve it goes off by. */
export function airbagPackGeometry() {
  const parts = [];
  const stripes = ['ballRed', 'ballWhite', 'ballBlue', 'ballWhite', 'ballRed'];
  const wide = (PACK.half * 2) / stripes.length;
  for (const side of [-1, 1]) {
    // Built standing up, and laid along the car.
    const lay = (g) => g.rotateZ(Math.PI / 2).translate(0, 0, side * PACK.z);
    stripes.forEach((name, k) => {
      // Full in the middle of each stripe, as folded vinyl is.
      const profile = Array.from({ length: 7 }, (_, i) => {
        const u = i / 6;
        return new THREE.Vector2(PACK.r * (0.9 + 0.1 * Math.sin(Math.PI * u)), (u - 0.5) * wide);
      });
      parts.push(paint(lay(new THREE.LatheGeometry(profile, 20).translate(0, -PACK.half + wide * (k + 0.5), 0)), name, FINISH.PAINT));
    });
    for (const s of [-1, 1]) {
      // The roll's end: the fold, in rings.
      const end = new THREE.SphereGeometry(PACK.r * 0.9, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.25, 1);
      parts.push(paint(lay(end.rotateX(s > 0 ? 0 : Math.PI).translate(0, s * PACK.half, 0)), 'ballWhite', FINISH.PAINT));
      // A strap round it, and the bracket that holds it off the body.
      parts.push(paint(lay(new THREE.CylinderGeometry(PACK.r * 1.07, PACK.r * 1.07, 0.06, 20).translate(0, s * 0.2, 0)), 'partIron', FINISH.MATTE));
      parts.push(paint(new THREE.BoxGeometry(0.06, 0.07, 0.24).translate(s * 0.2, 0, side * (PACK.z - 0.16)), 'partSteel', FINISH.METAL));
    }
    parts.push(paint(new THREE.CylinderGeometry(0.045, 0.055, 0.09, 14).translate(0, PACK.r + 0.03, side * PACK.z), 'partSteel', FINISH.METAL));
    parts.push(paint(new THREE.CylinderGeometry(0.075, 0.075, 0.04, 16).translate(0, PACK.r + 0.085, side * PACK.z), 'partRed', FINISH.PAINT));
  }
  return join(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}
