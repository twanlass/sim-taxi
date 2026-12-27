import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The airbag (shop part `airbag`, game/airbag.js): packed, a beach ball rolled up tight and strapped across the
// back bumper; fired, the ball itself, blown up round the whole taxi.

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

/** Where the roll is strapped on the taxi, car-local and before TAXI_SCALE: over the back bumper, under the lamps. */
export const PACK = Object.freeze({ x: -2.06, y: 0.94, r: 0.23, half: 0.74 });

/** The ball packed: a fat striped roll in two straps, and the red valve it goes off by. */
export function airbagPackGeometry() {
  const parts = [];
  const stripes = ['ballRed', 'ballWhite', 'ballBlue', 'ballWhite', 'taxiBody', 'ballWhite', 'ballRed'];
  const wide = (PACK.half * 2) / stripes.length;
  stripes.forEach((name, k) => {
    // Full in the middle of each stripe, as folded vinyl is.
    const profile = Array.from({ length: 7 }, (_, i) => {
      const u = i / 6;
      return new THREE.Vector2(PACK.r * (0.9 + 0.1 * Math.sin(Math.PI * u)), (u - 0.5) * wide);
    });
    parts.push(paint(new THREE.LatheGeometry(profile, 20).rotateX(Math.PI / 2)
      .translate(0, 0, -PACK.half + wide * (k + 0.5)), name, FINISH.PAINT));
  });
  for (const s of [-1, 1]) {
    // The roll's end: the fold, in rings.
    const end = new THREE.SphereGeometry(PACK.r * 0.9, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.35, 1);
    parts.push(paint(end.rotateX(s * Math.PI / 2).translate(0, 0, s * PACK.half), 'ballWhite', FINISH.PAINT));
    // A strap round it, and the bracket that holds it off the bumper.
    parts.push(paint(new THREE.CylinderGeometry(PACK.r * 1.07, PACK.r * 1.07, 0.09, 20).rotateX(Math.PI / 2)
      .translate(0, 0, s * 0.42), 'partIron', FINISH.MATTE));
    parts.push(paint(new THREE.BoxGeometry(0.34, 0.07, 0.09).translate(0.24, -0.1, s * 0.42), 'partSteel', FINISH.METAL));
  }
  parts.push(paint(new THREE.CylinderGeometry(0.06, 0.075, 0.13, 14).translate(0, PACK.r + 0.05, 0), 'partSteel', FINISH.METAL));
  parts.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16).translate(0, PACK.r + 0.13, 0), 'partRed', FINISH.PAINT));
  return join(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}
