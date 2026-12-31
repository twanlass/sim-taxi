import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, propMaterial, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { SILL_Y } from './wheels.js';
import { skin, inset, slab, arc } from './loft.js';
import { card, lettering } from './lettering.js';

// The street taxi, second pass: the garage's close-up car (src/garage/taximid.js) at street density.
// The same outlines, lofted with a tenth of the triangles, so the hood, the trunk, the greenhouse and
// everything the garage bolts on are the garage's own shapes. What differs is `STREET`: at play zoom
// the car is about 40 px long, so whatever has to be *read* there is drawn thicker than it is.
//
// Car-local, +x the nose, origin on the road, before TAXI_SCALE. geometry/taxi.js builds the live car
// from `streetParts`; `createStreetTaxi` is the taxi bench's, which rebuilds it on every slider. The
// defaults are Tyler's, off that bench (2026-12-23).

const { sin, cos, abs, PI } = Math;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const V2 = (x, y) => new THREE.Vector2(x, y);

/** Every number the bench can turn: [key, label, min, max, default], by the group it sits in. */
export const STREET_FIELDS = {
  Body: [
    ['shoulder', 'Shoulder roundness', 0.03, 0.13, 0.068],
    ['cabin', 'Cabin height', 0.4, 0.75, 0.61],
    ['cabinW', 'Cabin width', 0.62, 0.82, 0.755],
    ['rake', 'Windshield lean', 0.2, 1.1, 0.75],
    ['post', 'Window post width', 0.02, 0.12, 0.05],
    ['roof', 'Roof overhang', 0.02, 0.12, 0.055],
    ['arch', 'Fender lip', 0, 0.12, 0.0564],
    ['doors', 'Gap round the doors', 0, 0.06, 0.024],
    ['doorRise', 'Doors stand out', 0.005, 0.045, 0.028],
  ],
  'Hood and trunk': [
    ['hoodRise', 'Hood height', 0.01, 0.14, 0.0425],
    ['hoodCrown', 'Hood bulge', 0, 0.16, 0.0192],
    ['hoodW', 'Hood width', 0.45, 0.78, 0.5985],
    ['hoodTaper', 'Hood taper to nose', 0, 0.4, 0.256],
    ['bootRise', 'Trunk height', 0.01, 0.14, 0.0204],
    ['bootW', 'Trunk width', 0.45, 0.78, 0.5292],
    ['seam', 'Gap round the lids', 0, 0.07, 0.0049],
    ['check', 'Checker size', 0.14, 0.32, 0.2246],
  ],
  'Face and tail': [
    ['lamp', 'Headlight size', 0.12, 0.28, 0.2],
    ['tail', 'Tail light size', 0.1, 0.26, 0.17],
    ['grille', 'Grille height', 0.1, 0.4, 0.379],
    ['bumper', 'Bumper thickness', 0.06, 0.2, 0.1146],
    ['mirror', 'Mirror size', 0.08, 0.24, 0.15],
    ['warm', 'Chrome warmth', 0, 1, 0.55],
  ],
  Wheels: [
    ['stockR', 'Stock wheel size', 0.42, 0.6, 0.573],
    ['wheelR', 'Upgrade wheel size', 0.5, 0.64, 0.6176],
    ['tread', 'Tire width', 0.3, 0.7, 0.504],
    ['proud', 'Stance (out from body)', 0, 0.24, 0.1656],
    ['rim', 'Chrome size', 0.55, 0.85, 0.55],
    ['dish', 'Dish depth', 0, 0.2, 0.078],
    ['hole', 'Hole size', 0.04, 0.2, 0.0736],
    ['spike', 'Spiked lugs', 0, 0.24, 0.1],
    ['letters', 'Tire lettering', 0, 0.09, 0.0441],
  ],
  'Bull bar': [
    ['barTube', 'Tube thickness', 0.03, 0.12, 0.062],
    ['barUp', 'Height', 1.2, 1.9, 1.54],
    ['barOut', 'Stands out', 0, 0.35, 0.1],
    ['barHeavy', 'Lower bumper', 0.2, 0.6, 0.36],
    ['fog', 'Fog lamp size', 0.05, 0.17, 0.105],
  ],
  Motor: [
    ['motor', 'Motor size', 0.8, 1.7, 0.989],
    ['motorUp', 'Stands up', -0.1, 0.35, -0.028],
    ['scoop', 'Scoop size', 0.7, 1.8, 1.052],
    ['throat', 'Red throats', 0.03, 0.095, 0.074],
    ['valve', 'Valve covers', 0.1, 0.34, 0.2],
    ['belt', 'Belt wheel', 0, 0.26, 0.1794],
    ['pipe', 'Side pipe thickness', 0.04, 0.15, 0.07],
  ],
};
export const STREET = Object.freeze(Object.fromEntries(
  Object.values(STREET_FIELDS).flat().map(([key, , , , value]) => [key, value])));

const TOP = 1.5;
const SILL = SILL_Y;
const AXLE = 0.985;
const ARCH_Y = 0.6;
const ARCH = 0.645;
const HALF_W = 0.85;

const finishFor = {
  taxiBody: FINISH.PAINT, bumperChrome: FINISH.METAL, partGold: FINISH.PAINT, hubcap: FINISH.METAL,
  carGlass: FINISH.GLASS, partRed: FINISH.PAINT, partBlock: FINISH.METAL,
};
// Chrome here is mostly sky, so its own color is leaned warm to bring it back toward silver.
let warmth = STREET.warm;
/** One painted part: baked colour, finish, and soft normals up to a 46 degree crease. */
const paint = (geometry, name, finish = finishFor[name] ?? FINISH.MATTE) => {
  const c = name === 'bumperChrome' ? color(name).clone().lerp(color('partChromeWarm'), warmth) : typeof name === 'string' ? color(name) : name;
  const g = softenNormals(setFinish(bakeColor(geometry, c), finish), 46);
  g.deleteAttribute('uv');
  return g;
};
/** A lamp's own color, bright enough to look lit on a face that is in shade. */
const lit = (name, k = 1.7) => color(name).clone().multiplyScalar(k);
const merge = (parts) => {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
};
const box = (w, h, d, x, y, z, name, finish) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), name, finish);
/** A box with its long edges broken, `r` round, extruded across the car. */
const block = (w, h, d, r, x, y, z, name, finish) => {
  const a = w / 2, b = h / 2;
  const o = [...arc(a - r, b - r, r, 0, PI / 2, 2), ...arc(r - a, b - r, r, PI / 2, PI, 2),
    ...arc(r - a, r - b, r, PI, PI * 1.5, 2), ...arc(a - r, r - b, r, PI * 1.5, PI * 2, 2)];
  return paint(slab(o, -d / 2, d / 2, r, 2).translate(x, y, z), name, finish);
};
/** A cylinder along `axis`, widening to `r2` at its far (+) end. */
const rod = (r, len, axis, x, y, z, name, finish, sides = 12, r2 = r) => {
  const g = new THREE.CylinderGeometry(r2, r, len, sides);
  if (axis === 'x') g.rotateZ(-PI / 2); else if (axis === 'z') g.rotateX(PI / 2);
  return paint(g.translate(x, y, z), name, finish);
};
const tube = (points, r, name, sides = 7, steps = points.length * 3) => paint(new THREE.TubeGeometry(
  new THREE.CatmullRomCurve3(points.map((p) => V3(...p)), false, 'centripetal'), steps, r, sides), name);
/** A profile of [radius, out] turned about the axle, facing +z. */
const turned = (profile, name, finish, sides = 22) => paint(
  new THREE.LatheGeometry(profile.map((p) => V2(...p)), sides).rotateX(PI / 2), name, finish);
/** A shallow dome facing +x. */
const dome = (r, h, x, y, z, name, finish) => paint(
  new THREE.SphereGeometry(r, 14, 3, 0, PI * 2, 0, PI / 2).scale(1, h / r, 1).rotateZ(-PI / 2).translate(x, y, z), name, finish);

// --- The body --------------------------------------------------------------------------------------

function bodyOutline(arches) {
  const o = [];
  const corner = (x, y, r, from) => o.push(...arc(x, y, r, from, from + PI / 2, 2));
  corner(-1.65, SILL + 0.05, 0.05, PI);
  if (arches) {
    const a = Math.asin((SILL - ARCH_Y) / ARCH);
    o.push(...arc(-AXLE, ARCH_Y, ARCH, PI - a, a, 12), ...arc(AXLE, ARCH_Y, ARCH, PI - a, a, 12));
  }
  corner(1.65, SILL + 0.05, 0.05, -PI / 2);
  corner(1.55, TOP - 0.13, 0.13, 0);
  corner(-1.55, TOP - 0.13, 0.13, PI / 2);
  return o;
}

/**
 * A lid as the body's own profile, over the edge and down between the lamps: `at(q)` walks it from the
 * glass to its foot, and `surface(q, z, out)` is a point on the lid's skin. `e` is +1 for the hood.
 */
function lidShape(T, e) {
  const nose = e > 0;
  const x0 = nose ? 0.86 : 1.1;
  const foot = nose ? 1.16 : 1.12;
  const width = nose ? T.hoodW : T.bootW;
  const rise = nose ? T.hoodRise : T.bootRise;
  const crown = nose ? T.hoodCrown : T.hoodCrown * 0.4;
  const taper = nose ? T.hoodTaper : 0.14;
  const A = 1.55 - x0;
  const B = A + (0.13 * PI) / 2;
  const L = B + (TOP - 0.13 - foot);
  const at = (q) => {
    if (q < A) return [x0 + q, TOP, 0, 1];
    if (q < B) { const a = (q - A) / 0.13; return [1.55 + 0.13 * sin(a), TOP - 0.13 + 0.13 * cos(a), sin(a), cos(a)]; }
    return [1.68, TOP - 0.13 - (q - B), 1, 0];
  };
  const half = (q) => { const t = Math.min(1, Math.max(0, q / L)); return width - taper * t * t * (3 - 2 * t); };
  const swell = (q, z) => crown * Math.max(0, cos((z / half(q)) * PI * 0.5)) * sin(Math.min(1, 0.25 + q / L) * PI * 0.8);
  const surface = (q, z, out = 0) => {
    const [x, y, nx, ny] = at(q);
    const k = rise + swell(q, z) + out;
    return V3(e * (x + nx * k), y + ny * k, z);
  };
  return { e, L, A, x0, at, half, surface, rise };
}
/** Skin a grid of points, wound so its middle faces away from the car. */
function grid(rows, e) {
  const P = [];
  const mid = rows[rows.length >> 1];
  const c = mid[mid.length >> 1];
  const n = V3().crossVectors(mid[(mid.length >> 1) - 1].clone().sub(c), rows[(rows.length >> 1) - 1][mid.length >> 1].clone().sub(c));
  const flip = n.x * e + n.y < 0;
  for (let r = 0; r < rows.length - 1; r++) {
    for (let k = 0; k < rows[r].length - 1; k++) {
      const [a, b, d, f] = [rows[r][k], rows[r][k + 1], rows[r + 1][k + 1], rows[r + 1][k]];
      for (const t of [[a, b, d], [a, d, f]]) { if (flip) t.reverse(); for (const p of t) P.push(p.x, p.y, p.z); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  return g;
}
function lidGeometry(T, lid) {
  const { L, half, surface, at, e, rise } = lid;
  const bevel = Math.min(0.03, rise);
  const low = (q, z) => { const [x, y, nx, ny] = at(q); return V3(e * (x - nx * 0.01), y - ny * 0.01, z); };
  const qs = [0, bevel, ...Array.from({ length: 12 }, (_, i) => bevel + ((L - 2 * bevel) * (i + 1)) / 12), L];
  return grid(qs.map((q, i) => {
    const w = half(q);
    const end = i === 0 || i === qs.length - 1;
    const zs = [-w, bevel - w, ...[-0.6, -0.3, 0, 0.3, 0.6].map((k) => k * w), w - bevel, w];
    return zs.map((z, k) => (end || k === 0 || k === zs.length - 1 ? low(q, z) : surface(q, z)));
  }), e);
}
/** The dark line round a shut lid: the lid's outline, a little wider, painted on the body. */
function seamGeometry(T, lid, out = 0.006) {
  const { L, half, at, e } = lid;
  const qs = Array.from({ length: 13 }, (_, i) => -T.seam + ((L + 2 * T.seam) * i) / 12);
  return grid(qs.map((q) => {
    const w = half(q) + T.seam;
    const [x, y, nx, ny] = at(q);
    return [-1, 0, 1].map((k) => V3(e * (x + nx * out), y + ny * out, k * w));
  }), e);
}
/** Two rows of checks down a lid, following its bulge. */
function lidChecks(T, lid, from, to) {
  const parts = [];
  const s = T.check;
  for (let row = 0, q = from; q + s * 0.5 < to; row++, q += s) {
    const end = Math.min(q + s, to);
    for (const c of [0, 1]) {
      const rows = [0, 1, 2, 3].map((i) => [0, 0.5, 1].map((k) => lid.surface(q + ((end - q) * i) / 3, (c - 1 + k) * s, 0.007)));
      parts.push(paint(grid(rows, lid.e), (row + c) % 2 ? 'taxiSign' : 'taxiTrim', FINISH.PAINT));
    }
  }
  return parts;
}

/**
 * The two doors of the flank at side `s`, each a panel of its own standing `doorRise` off the body with a
 * dark gap round it, built like the lids (they were three painted lines, which "aren't selling it": Tyler,
 * 2026-12-24). An outline is [x, up], `up` measured along the flank and on over the rounded shoulder, so a
 * door runs up under the belt and meets the window frame. Its other edge follows the fender's lip.
 */
const DOOR_MID = -0.1;
const DOOR_LOW = SILL + 0.075;
const DOOR_TAIL = 0.9;
/**
 * One door's outline and how to build on it: `e` is +1 for the front door and -1 for the back, `ring` the
 * outline pulled in by `d` and `out` off the body, `sheet` the whole face filled in at `out`.
 */
function doorShape(T, s, e) {
  const r = T.shoulder;
  const bend = TOP - r;
  const steps = [0, 1, 2, 3].map((i) => bend + (r * i * PI) / 6);
  const at = (p, out) => {
    const a = Math.max(0, (p.y - bend) / r);
    return a ? V3(p.x, bend + (r + out) * sin(a), s * (HALF_W - r + (r + out) * cos(a))) : V3(p.x, p.y, s * (HALF_W + out));
  };
  // Tucked onto the fender's lip, so the gap is what shows between them.
  const lip = ARCH + 0.07 + T.doors;
  const edge = e > 0 ? 0.7 : DOOR_TAIL;
  // From the foot of the post, up it, over to the arch side, and back down round the wheel.
  const near = DOOR_MID + (e * T.doors) / 2;
  const top = Math.acos((edge - AXLE) / lip);
  const low = PI - Math.asin((DOOR_LOW - ARCH_Y) / lip);
  const round = arc(AXLE, ARCH_Y, lip, top, low, 9).map((p) => V2(e * p.x, p.y));
  const rows = [...steps.map((y) => V2(near, y)), ...steps.map((y) => V2(e * edge, y)).reverse()];
  const outline = [V2(near, DOOR_LOW), ...rows, ...round];
  const ring = (d, out) => inset(outline, d).map((p) => at(p, out));
  const sheet = (d, out, inward = false) => {
    const face = inset(outline, d);
    const P = [];
    const tri = (...t) => {
      // Wound to face out of the car: the outlines run one way on the front door and the other on the back.
      const flip = (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[1].y - t[0].y) * (t[2].x - t[0].x) < 0;
      if ((flip !== s < 0) !== inward) t.reverse();
      for (const p of t) P.push(...at(p, out));
    };
    // Flat up to the shoulder, then a strip over it.
    const flat = [0, 1, ...outline.keys()].filter((i, k) => k > 1 && (i < 2 || i > 7)).map((i) => face[i]);
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat, [])) tri(flat[a], flat[b], flat[c]);
    for (let i = 1; i < 4; i++) { tri(face[i], face[i + 1], face[8 - i]); tri(face[i], face[8 - i], face[9 - i]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    return g;
  };
  return {
    near, ring, sheet,
    // One geometry before it is painted, so its normals run round the edge and the light rolls over it.
    panel: (from) => paint(merge([
      skin([ring(0, from), ring(0.003, T.doorRise * 0.6), ring(0.01, T.doorRise * 0.9), ring(0.022, T.doorRise)], { caps: false }),
      sheet(0.022, T.doorRise)]), 'taxiBody'),
  };
}
function doorParts(T, s) {
  return [1, -1].flatMap((e) => {
    const { ring, panel } = doorShape(T, s, e);
    return [panel(-0.004), ...(T.doors > 0.003 ? [paint(skin([ring(-T.doors, 0.004), ring(0.004, 0.004)], { caps: false }), 'taxiTrim')] : [])];
  });
}

/**
 * The back door on side `s` open for a rider: the leaf that swings, which is the shut door again with an
 * inside and a window frame, and the dark way in it leaves. Both in car space. The leaf hangs at `x`, `z`,
 * far enough out that a door nearly shut still hides the dark behind it.
 */
const LEAF_OUT = 0.02;
const HANDLE_X = -0.72;
const handle = (T, s, x, more = 0, name = 'bumperChrome') => box(0.2 + more, 0.045 + more, 0.05 + more, x, 1.375, s * (HALF_W + 0.01 + T.doorRise), name);
function openDoor(T, s) {
  const { near, ring, sheet, panel } = doorShape(T, s, -1);
  const glassTop = TOP + T.cabin - 0.09;
  // The window's outline and its opening, leaning in with the cab.
  const side = (o, out) => o.map((p) => V3(p.x, p.y, s * (T.cabinW - 0.12 * (p.y - TOP) + out)));
  const tail = (y) => -DOOR_TAIL + 0.2 * (y - TOP);
  const frame = [V2(near, TOP - 0.02), V2(near, glassTop - 0.01), V2(tail(glassTop), glassTop - 0.01), V2(tail(TOP), TOP - 0.02)];
  const pane = inset(frame, T.post * 0.9);
  const leaf = merge([
    panel(-0.03),
    paint(sheet(0, -0.03, true), 'taxiTrim'),
    paint(skin([side(frame, 0.02), side(frame, 0.06), side(pane, 0.06), side(pane, 0.02), side(frame, 0.02)], { caps: false }), 'taxiBody'),
    paint(skin([side(pane, 0.035), side(pane, 0.045)]), 'carGlass'),
    handle(T, s, HANDLE_X),
  ]).translate(0, 0, s * LEAF_OUT);
  const proud = T.doorRise + 0.008;
  const way = merge([
    paint(merge([skin([ring(0, 0), ring(0, proud)], { caps: false }), sheet(0, proud)]), 'taxiTrim'),
    paint(skin([side(pane, 0.004), side(pane, 0.012)]), 'taxiTrim'),
    // Over the shut door's own handle, which stands further out than the rest of this.
    handle(T, s, HANDLE_X, 0.01, 'taxiTrim'),
    // Over the belt, which runs between the two.
    box(near + DOOR_TAIL, 0.1, 0.09, (near - DOOR_TAIL) / 2, TOP + 0.03, s * (T.cabinW + 0.02), 'taxiTrim'),
  ]);
  return { leaf, way, x: near, z: s * (HALF_W + LEAF_OUT) };
}
/** The middle of the back door, car-local: where a rider gets in. */
export const STREET_DOOR_X = (DOOR_MID - DOOR_TAIL) / 2;

/** The greenhouse's plan at height `y`, `out` from the glass: a bowed screen and rounded corners. */
function planAt(T) {
  const FILL = 5;
  return (y, out, nose = 0.05, tail = 0.08) => {
    const u = y - TOP;
    const xf = 0.9 - T.rake * u + out;
    const xr = -1.06 + 0.5 * u - out;
    const w = T.cabinW - 0.12 * u + out;
    const f = nose + Math.max(0, out);
    const r = tail + Math.max(0, out);
    const o = [];
    for (const [x, z, a, q] of [[xf - f, w - f, 0, f], [xr + r, w - r, PI / 2, r], [xr + r, r - w, PI, r], [xf - f, f - w, PI * 1.5, f]]) {
      o.push(...arc(x, z, q, a, a + PI / 2, 2));
    }
    for (let i = 1; i < FILL; i++) o.push(V2(xf, (w - f) * ((2 * i) / FILL - 1)));
    for (const p of o) if (p.x > 0) p.x += 0.19 * (1 - (p.y / w) ** 2) - 0.1;
    return o.map((p) => V3(p.x, y, p.y));
  };
}

/** The body without what comes off it: no bumpers, mirrors, lids or wheels. */
function shellGeometry(T) {
  const parts = [];
  const o = bodyOutline(true);
  const r = T.shoulder;
  const rings = [[0.5, 0], ...[0, 1, 2, 3].map((i) => { const a = (i / 3) * PI / 2; return [HALF_W - r * (1 - sin(a)), r * (1 - cos(a))]; })];
  for (const s of [1, -1]) {
    parts.push(paint(skin(rings.map(([z, d]) => (d ? inset(o, d) : o).map((p) => V3(p.x, p.y, s * z))), { caps: 'end' }), 'taxiBody'));
    parts.push(box(3.1, 0.7, 0.02, 0, 1.08, s * 0.49, 'wheelWell', FINISH.TYRE));
  }
  parts.push(paint(skin([-0.5, 0.5].map((z) => bodyOutline(false).map((p) => V3(p.x, p.y, z))), { caps: false }), 'taxiBody'));
  if (T.arch > 0.005) {
    for (const s of [1, -1]) for (const x of [-AXLE, AXLE]) {
      const a = Math.asin((SILL - ARCH_Y) / ARCH);
      const lip = [...arc(x, ARCH_Y, ARCH - 0.012, a, PI - a, 12), ...arc(x, ARCH_Y, ARCH + 0.07, PI - a, a, 12)];
      const z = [HALF_W - 0.1, HALF_W + T.arch];
      parts.push(paint(slab(lip, ...(s > 0 ? z : [-z[1], -z[0]]), 0.025, 2), 'taxiBody'));
    }
  }

  // Glass, then the posts, the belt and the roof in paint over it.
  const plan = planAt(T);
  const roofY = TOP + T.cabin;
  const glassTop = roofY - 0.09;
  parts.push(paint(skin([plan(1.49, 0), plan(glassTop + 0.01, 0)]), 'carGlass'));
  for (let k = 0; k < 4; k++) {
    const pick = (q) => {
      const n = q.length;
      const c = q.slice(k * 3, k * 3 + 3);
      const reach = (a, b, d) => a.clone().add(b.clone().sub(a).normalize().multiplyScalar(d));
      const before = q[(k * 3 + n - 1) % n];
      const front = k === 0 || k === 3;
      return [reach(c[0], before, front && k === 0 ? T.post * 0.5 : T.post), ...c, reach(c[2], q[(k * 3 + 3) % n], k === 3 ? T.post * 0.5 : T.post)];
    };
    parts.push(paint(skin([1.5, glassTop].map((y) => [...pick(plan(y, 0.028)), ...pick(plan(y, -0.02)).reverse()])), 'taxiBody'));
  }
  for (const s of [1, -1]) {
    const foot = T.cabinW;
    const head = T.cabinW - 0.12 * (glassTop - TOP);
    const half = T.post * 0.75;
    parts.push(paint(skin([[1.5, foot], [glassTop, head]].map(([y, w]) => [[-0.1 - half, w - 0.02], [-0.1 - half, w + 0.018], [half - 0.1, w + 0.018], [half - 0.1, w - 0.02]]
      .map(([x, z]) => V3(x, y, s * z)))), 'taxiBody'));
  }
  parts.push(paint(skin([plan(1.485, 0.055), plan(1.53, 0.055), plan(1.555, 0.02)]), 'taxiBody'));
  const cap = (y, out) => plan(y, out, 0.09, 0.12);
  parts.push(paint(skin([cap(glassTop, -0.02), cap(glassTop, T.roof * 0.7), cap(glassTop + 0.03, T.roof), cap(roofY - 0.025, T.roof * 0.7), cap(roofY, -0.05)]), 'taxiBody'));
  const roofFrom = 0.9 - T.rake * T.cabin + 0.02;
  const cells = Math.floor((roofFrom + 1.06 - 0.5 * T.cabin - 0.08) / T.check);
  for (let row = 0; row < cells; row++) for (const c of [0, 1]) {
    parts.push(box(T.check, 0.012, T.check, roofFrom - (row + 0.5) * T.check, roofY + 0.006, (c - 0.5) * T.check, (row + c) % 2 ? 'taxiSign' : 'taxiTrim', FINISH.PAINT));
  }

  // The doors, their handles, and a dark sill.
  for (const s of [1, -1]) {
    parts.push(...doorParts(T, s));
    for (const x of [0.07, HANDLE_X]) parts.push(handle(T, s, x));
    parts.push(box(0.62, 0.1, 0.1, 0, SILL + 0.02, s * (HALF_W - 0.02), 'taxiTrim'));
  }

  // The face and the tail.
  for (const s of [-1, 1]) {
    const y = 1.25;
    const z = s * 0.61;
    parts.push(rod(T.lamp, 0.09, 'x', 1.7, y, z, 'bumperChrome', undefined, 16), dome(T.lamp * 0.78, 0.05, 1.746, y, z, lit('partFog')));
    parts.push(rod(T.tail, 0.08, 'x', -1.7, y, z, 'bumperChrome', undefined, 16), rod(T.tail * 0.76, 0.03, 'x', -1.75, y, z, lit('partTail'), undefined, 16));
    parts.push(box(0.04, 0.08, 0.2, 1.7, 0.99, s * 0.6, 'partGold'));
  }
  const gy = 1.02;
  parts.push(box(0.04, T.grille, 0.72, 1.7, gy, 0, 'taxiTrim'));
  const bars = Math.max(2, Math.round(T.grille / 0.09));
  for (let i = 0; i < bars; i++) parts.push(box(0.03, 0.03, 0.66, 1.725, gy + ((i + 0.5) / bars - 0.5) * T.grille, 0, 'bumperChrome'));
  parts.push(rod(0.07, 0.3, 'x', -1.76, 0.6, -0.38, 'bumperChrome'));
  parts.push(...undersideParts(T));
  for (const e of [1, -1]) if (T.seam > 0.003) parts.push(paint(seamGeometry(T, lidShape(T, e)), 'taxiTrim'));
  return merge(parts);
}

/**
 * What a barrel roll shows (Tyler, 2026-12-30: "right now it has a plain yellow belly lol"): a dark floor with the
 * running gear hung off it. Part of the shell, so it is no draw of its own.
 *
 * Few and fat, for the car is 40 px long when it rolls: a steel gearbox and shaft down the middle, an axle across
 * each pair of wheels, and a bright exhaust down one side into a muffler ahead of the tailpipe. Nothing hangs
 * under 0.4, where the sills hide it from the street camera while the car is on its wheels. The hot rod's side pipes
 * leave from beside the gearbox, and the monster wheels' own axles hang well below all of it.
 */
function undersideParts(T) {
  const parts = [];
  const hub = T.stockR;
  const iron = 'partIron';
  // The floor: down the middle, and out to the sills between the wheels.
  parts.push(box(3.24, 0.03, 0.98, 0, SILL - 0.005, 0, 'taxiTrim'));
  for (const s of [-1, 1]) parts.push(box(0.64, 0.03, 0.32, 0, SILL - 0.005, s * 0.65, 'taxiTrim'));
  // The sump, the bell housing tapering back to the gearbox's tail, the shaft, and a joint at each end of it.
  parts.push(block(0.5, 0.24, 0.44, 0.05, 1.32, 0.6, 0, 'partBlock'));
  const lathe = (profile, name) => paint(new THREE.LatheGeometry(profile.map((p) => V2(...p)), 14)
    .rotateZ(PI / 2).translate(0, 0.61, 0), name);
  // [radius, ahead of the middle of the car], and a turn of the lathe stands them along -x.
  parts.push(lathe([[0.001, -0.8], [0.23, -0.8], [0.23, -0.7], [0.15, -0.5], [0.14, -0.24], [0.17, -0.22], [0.17, -0.16], [0.1, -0.1], [0.075, 0.04], [0.001, 0.04]], 'partBlock'));
  parts.push(rod(0.05, 0.9, 'x', -0.42, 0.6, 0, 'partSteel', FINISH.METAL, 10));
  // The axles, hub to hub, with the back one's differential.
  for (const x of [-AXLE, AXLE]) parts.push(rod(0.06, 2 * (HALF_W + T.proud - T.tread) + 0.06, 'z', x, hub, 0, iron, FINISH.METAL, 10));
  parts.push(paint(new THREE.SphereGeometry(0.19, 14, 10).scale(1, 0.9, 1.05).translate(-AXLE, hub, 0), 'partBlock'));
  // A leaf spring either side of it, red as the monster wheels' coils are: in iron they were lost on the floor.
  for (const s of [-1, 1]) {
    parts.push(tube([[-0.5, 0.67, s * 0.42], [-0.75, 0.56, s * 0.42], [-AXLE, 0.51, s * 0.42], [-1.22, 0.56, s * 0.42], [-1.47, 0.67, s * 0.42]], 0.045, 'partRed', 6, 8));
  }
  // The exhaust: off the motor, through a converter, over the axle, and into the muffler the tailpipe comes out of.
  parts.push(tube([[1.1, 0.62, -0.2], [0.85, 0.6, -0.29], [0.5, 0.59, -0.3], [-0.6, 0.59, -0.3], [-0.85, 0.68, -0.28], [-1.12, 0.67, -0.25], [-1.3, 0.6, -0.2]], 0.05, 'bumperChrome', 8, 20));
  parts.push(block(0.42, 0.17, 0.22, 0.06, 0.2, 0.59, -0.31, 'bumperChrome'));
  parts.push(rod(0.13, 0.72, 'z', -1.4, 0.59, -0.04, 'bumperChrome', undefined, 14));
  parts.push(tube([[-1.45, 0.6, -0.38], [-1.55, 0.6, -0.38], [-1.66, 0.6, -0.38]], 0.055, 'bumperChrome', 8, 3));
  return parts;
}

/** A round chrome mirror on the flank at side `s`. */
function mirrorGeometry(T, s) {
  const m = T.mirror;
  const z = s * (HALF_W + 0.1);
  return merge([
    rod(m, 0.09, 'x', 0.62, 1.66, z, 'bumperChrome', undefined, 14, m * 0.6),
    rod(m * 0.82, 0.02, 'x', 0.572, 1.66, z, 'carGlass', undefined, 14),
    tube([[0.63, 1.62, z], [0.65, 1.52, s * (HALF_W - 0.02)]], 0.032, 'bumperChrome', 5, 3),
  ]);
}

/** A shut lid with its checks, `e` +1 the hood. `cut` is the hood with a motor through it. */
function lidWithChecks(T, e, cut = false) {
  const lid = lidShape(T, e);
  return merge([paint(lidGeometry(T, lid), 'taxiBody'),
    ...lidChecks(T, lid, cut ? lid.A - 0.02 : e > 0 ? 0.1 : 0.06, lid.L - 0.05)]);
}

/**
 * The hood once the rocket is on the trunk: the shut lid in red, with a rocket painted down it. Each piece of the
 * mark is a run of [q along the hood, from z, to z], laid on the lid's own skin.
 */
function rocketHood(T) {
  const lid = lidShape(T, 1);
  const parts = [paint(lidGeometry(T, lid), 'partRed')];
  const lay = (rows, name, layer) => parts.push(paint(grid(rows.map(([q, a, b]) => [0, 0.25, 0.5, 0.75, 1]
    .map((k) => lid.surface(q, a + (b - a) * k, 0.006 * layer))), 1), name, FINISH.PAINT));
  const run = (from, to, half, n = 9) => Array.from({ length: n + 1 }, (_, i) => {
    const w = half(i / n);
    return [from + ((to - from) * i) / n, -w, w];
  });
  // The fire, half of it under the windshield's lip, then the rocket nose down over the front of the hood.
  const [tail, len, w] = [0.44, 0.6, 0.155];
  for (const [name, k, layer] of [['locoFlameMid', 1, 1], ['locoFlameCore', 0.55, 2]]) {
    lay(run(tail - 0.32 * k, tail, (t) => Math.max(0.001, 0.14 * k * sin(t * PI * 0.62) ** 0.8)), name, layer);
  }
  // Its fins are pieces of their own with a gap of hood between, so it is a rocket and not an arrow when it is 8 px long.
  for (const s of [-1, 1]) {
    lay([[-0.12, 1.65, 2.1], [0, 1.22, 2.2], [0.16, 1.18, 2.15], [0.3, 1.18, 1.85], [0.46, 1.18, 1.28]]
      .map(([q, a, b]) => [tail + q * len, s * a * w, s * b * w]), 'taxiSign', 3);
  }
  lay(run(tail, tail + len, (t) => Math.max(0.001, w * (t < 0.4 ? 0.7 + 0.3 * sin((t / 0.4) * PI / 2) : (1 - ((t - 0.4) / 0.6) ** 2) ** 0.8)), 18), 'taxiSign', 3);
  const port = 0.08;
  const at = tail + 0.52 * len;
  lay(run(at - port, at + port, (t) => Math.max(0.001, port * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2))), 14), 'partRed', 4);
  return merge(parts);
}

/** The pane the driver went out through: pale crazed glass over the bowed screen, and a ragged hole. */
function brokenScreenGeometry(T, holeY, holeZ, holeR) {
  // The screen's own surface (`planAt`), `out` proud of the glass.
  const at = (y, z, out) => {
    const u = y - TOP;
    const w = T.cabinW - 0.12 * u + out;
    return V3(0.9 - T.rake * u + out + 0.19 * (1 - (z / w) ** 2) - 0.1, y, z);
  };
  const half = T.cabinW - 0.12;
  const across = Array.from({ length: 13 }, (_, i) => half * (i / 6 - 1));
  const roofY = TOP + T.cabin;
  const parts = [paint(grid([TOP + 0.06, holeY, roofY - 0.1].map((y) => across.map((z) => at(y, z, 0.012))), 1), 'crazedGlass')];
  const front = 0.9 - T.rake * T.cabin - 0.04;
  parts.push(box(0.42, 0.01, half * 1.8, front - 0.21, roofY + 0.022, 0, 'crazedGlass'));
  const P = [];
  const N = 12;
  const p = (ring, k) => {
    const a = (k % N) / N * PI * 2;
    const r = holeR * ring * (0.7 + 0.45 * abs(sin(a * 2.5 + 0.8)));
    return at(holeY + sin(a) * r, holeZ + cos(a) * r, 0.026);
  };
  for (let k = 0; k < N; k++) {
    // Wound to face +x: z runs across to the right, so the turn from z up to y is clockwise from ahead.
    for (const t of [[p(0, 0), p(0.5, k + 1), p(0.5, k)], [p(0.5, k), p(0.5, k + 1), p(1, k + 1)], [p(0.5, k), p(1, k + 1), p(1, k)]]) {
      for (const v of t) P.push(v.x, v.y, v.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  parts.push(paint(g, 'taxiTrim'));
  return merge(parts);
}

/** Every piece of the live taxi, each in car space (wheels about their own hubs, facing `side`). */
export function streetParts(T = STREET) {
  warmth = T.warm;
  const wheel = (level, side) => { const g = streetWheel(T, level); return side < 0 ? g.rotateY(PI) : g; };
  return {
    shell: () => shellGeometry(T),
    bumper: (end) => merge(bumperParts(T, end)),
    mirror: (side) => mirrorGeometry(T, side),
    openDoor: (side) => openDoor(T, side),
    lid: (end, cut) => lidWithChecks(T, end, cut),
    // What an open lid shows: the dark under it, a hair over the seam's own.
    opening: (end) => paint(seamGeometry(T, lidShape(T, end), 0.016), 'taxiTrim'),
    hingeX: (end) => end * lidShape(T, end).x0,
    /** A point `out` off the hood, `q` along it from the windshield: over the top, round the nose and down. */
    hoodSkin: (q, z, out) => lidShape(T, 1).surface(q, z, out),
    wheel,
    wheelR: (level) => (level ? T.wheelR : T.stockR),
    wheelZ: HALF_W + T.proud - T.tread / 2,
    axle: AXLE,
    roofY: TOP + T.cabin,
    brokenScreen: (...hole) => brokenScreenGeometry(T, ...hole),
    bar: (level) => streetBar(T, level),
    motor: (level) => streetMotor(T, level),
    rocketHood: () => rocketHood(T),
    gloss: () => ({ geometry: new THREE.BoxGeometry(3.4, 1.5, 1.7).translate(0, 1.35, 0), floor: SILL_Y, amount: 1.33 }),
  };
}

/** Where the live taxi's lamps light: the round ones on its nose and tail, and the indicators. */
export const STREET_LAMPS = { x: 1.7, y: 1.25, z: 0.61, turnY: 0.99, turnZ: 0.6 };

/**
 * The taxi's license plate, the garage close-up's own (`plate` in garage/taximid.js): cream in a navy rim,
 * CLOUD CITY over NO BRKS (or `word`: the police car's says FUZZ). `x` is the face it is screwed to, `e` the end of the car it looks out of.
 * Each layer stands 0.01 proud of the one under it.
 */
export function licensePlate(e, x, y, word = 'NO BRKS') {
  const w = 0.56;
  const h = 0.26;
  const lay = (g, out, name) => paint(g.rotateY(e * PI / 2).translate(e * (x + out), y, 0), name, FINISH.PAINT);
  const words = (text, cap, wide, up) => lay(lettering(text, cap, wide).translate(0, up, 0), 0.04, 'plateNavy');
  return [
    block(0.03, h, w, 0.012, e * (x + 0.005), y, 0, 'plateNavy', FINISH.PAINT),
    lay(card(w - 0.035, h - 0.035, 0.02), 0.03, 'taxiSign'),
    words('CLOUD CITY', 0.032, 0.3, 0.077),
    words(word, 0.115, 0.46, -0.028),
  ];
}

/** A rounded bar swept round the end of the car, two overriders and the plate. */
function bumperParts(T, e) {
  const h = T.bumper;
  const path = new THREE.CatmullRomCurve3([[1.62, -0.94], [1.78, -0.9], [1.85, -0.7], [1.86, 0], [1.85, 0.7], [1.78, 0.9], [1.62, 0.94]]
    .map(([x, z]) => V3(x, 0, z)), false, 'centripetal').getPoints(14);
  const section = [...arc(0.02, h - 0.035, 0.035, 0, PI / 2, 2), V2(-0.05, h), V2(-0.05, -h), ...arc(0.02, 0.035 - h, 0.035, -PI / 2, 0, 2)];
  const bar = skin(path.map((p, i) => {
    const t = path[Math.min(path.length - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize();
    return section.map((q) => V3(e * (p.x + q.x * t.z), 0.8 + q.y, p.z - q.x * t.x));
  }));
  return [
    paint(bar, 'bumperChrome'),
    ...[-0.42, 0.42].map((z) => block(0.1, h * 2 + 0.1, 0.13, 0.03, e * 1.9, 0.8, z, 'bumperChrome')),
    ...licensePlate(e, 1.89, 0.82),
  ];
}

// --- What the garage bolts on -----------------------------------------------------------------------

/** How far out along the ram bar its two big spots stand: just inside its uprights, which are at 0.4. */
const SPOT_Z = 0.33;

/** The garage's frame bar: a hoop round each headlight and the grille, over a heavy folded bumper. */
/** `lamps: false, plate: false` is the police car's (geometry/copcar.js): the same bar with nothing on it. */
export function streetBar(T, level, { lamps = true, plate = true } = {}) {
  const X = 1.86 + T.barOut;
  const LO = 1.02;
  const HI = T.barUp;
  const r = T.barTube;
  const I = 'partIron';
  // The hoop's cut ends stop inside the angled bumper ends; any further back or out and they poke past the corners.
  const side = (z) => [[X - 0.1, 0.84, z * 0.957], [X - 0.06, 1.0, z], [X - 0.04, HI - 0.12, z]];
  const z = 0.92;
  const parts = [
    tube([...side(-z), [X, HI, -0.78], [X, HI, 0], [X, HI, 0.78], ...side(z).reverse()], r, I, 7, 26),
    tube([[X - 0.05, LO, -z], [X, LO, -0.4], [X, LO, 0.4], [X - 0.05, LO, z]], r * 0.75, I, 6, 8),
  ];
  for (const s of [-1, 1]) {
    parts.push(block(r * 2.3, HI - LO + 0.3, r * 1.5, 0.02, X, (HI + LO) / 2 - 0.12, s * 0.4, I));
    parts.push(block(0.3, T.barHeavy * 0.9, 0.56, 0.04, 0, 0, 0, I).rotateY(-s * 0.36).translate(X - 0.05, 0.8, s * 0.7));
    for (const dz of !lamps ? [] : level >= 2 ? [-0.14, 0.14] : [0]) {
      const lamp = [rod(T.fog, 0.08, 'x', 0.17, 0, dz, 'bumperChrome', undefined, 14), dome(T.fog * 0.76, 0.03, 0.21, 0, dz, lit('partFog'))];
      for (const g of lamp) parts.push(g.rotateY(-s * 0.36).translate(X - 0.05, 0.82, s * 0.7));
    }
  }
  parts.push(block(0.3, T.barHeavy, 0.94, 0.04, X + 0.02, 0.8, 0, I), ...(plate ? licensePlate(1, X + 0.17, 0.8, plate === true ? undefined : plate) : []));
  if (lamps && level >= 3) {
    // Two big spots standing on the bar, where Tyler drew them (2026-12-28). There were three small ones
    // squeezed into a raised hoop in the middle. Dark cans, so the chrome round the glass is what reads.
    const R = T.fog * 1.7;
    const y = HI + r + 0.045 + R;
    for (const z of [-SPOT_Z, SPOT_Z]) {
      parts.push(block(0.1, 0.16, 0.13, 0.02, X, HI + r + 0.03, z, I));
      parts.push(rod(R * 0.72, 0.14, 'x', X - 0.03, y, z, I, undefined, 20, R * 0.96));
      parts.push(rod(R, 0.05, 'x', X + 0.06, y, z, 'bumperChrome', undefined, 20), dome(R * 0.8, 0.05, X + 0.086, y, z, lit('partFog')));
    }
  }
  return merge(parts);
}

/**
 * The motor's side pipes, car-local: a pair a side, laid out as on the garage's close-up taxi (`MOUTHS` in
 * garage/shop.js). They come from under the belly and turn out past the sill, `splay` radians off straight
 * back, to end just ahead of the rear tire. `mouths` are [x, out from the middle], inner pipe first. The Loco
 * flame burns from between them, `x` and `side`, along the same line.
 */
const MOUTHS = Object.freeze([[-0.3, 0.76], [-0.2, 0.95]]);
export const SIDE_PIPE = Object.freeze({
  mouths: MOUTHS, y: 0.575, splay: Math.atan(0.36),
  x: (MOUTHS[0][0] + MOUTHS[1][0]) / 2, side: (MOUTHS[0][1] + MOUTHS[1][1]) / 2,
});

/** The hot rod motor through the hood, and its side pipes. */
export function streetMotor(T, level) {
  const m = T.motor;
  const X = 1.17;
  const deck = TOP + T.hoodRise + T.hoodCrown * 0.6;
  const parts = [];
  const at = (g) => g.translate(X, deck + T.motorUp, 0);
  const own = [];
  own.push(block(0.5, 0.2, 0.42, 0.03, 0, 0.02, 0, 'partBlock'));
  for (const s of [-1, 1]) own.push(block(0.46, T.valve, 0.24, 0.05, 0, 0, 0, 'partRed').rotateX(s * 0.55).translate(0.02, 0.09, s * 0.31));
  const blower = 0.17 + 0.05 * (level - 1);
  own.push(block(0.4, blower, 0.34, 0.05, 0, 0.1 + blower / 2, 0, 'bumperChrome'));
  for (let i = 0; i < 3; i++) own.push(block(0.05, blower + 0.03, 0.37, 0.015, (i - 1) * 0.12, 0.1 + blower / 2, 0, 'partBlock'));
  if (T.belt > 0.02) {
    // The blower drive: a steel wheel, and a ribbed belt over the top of it whose two runs drop straight down
    // into the hood. There was a black block and a black plate here (Tyler, 2026-12-28, off its shop card).
    const R = T.belt, t = 0.03, cy = 0.17, foot = -0.2, w = 0.086;
    const arch = (o, len, x) => {
      const q = new THREE.Shape();
      q.moveTo(o, foot).lineTo(o, cy).absarc(0, cy, o, 0, PI, false).lineTo(-o, foot).lineTo(-(R - t), foot).lineTo(-(R - t), cy).absarc(0, cy, R - t, PI, 0, true).lineTo(R - t, foot);
      return new THREE.ExtrudeGeometry(q, { depth: len, bevelEnabled: false, curveSegments: 28 }).toNonIndexed().rotateY(PI / 2).translate(x, 0, 0);
    };
    own.push(paint(arch(R - 0.009, w - 0.004, 0.3 - w / 2 + 0.002), 'taxiTrim'));
    for (let n = 0; n < 4; n++) own.push(paint(arch(R, 0.0145, 0.3 - w / 2 + (n * (w - 0.0145)) / 3), 'taxiTrim'));
    own.push(rod(R - t - 0.002, 0.07, 'x', 0.3, cy, 0, 'bumperChrome', undefined, 32));
    own.push(rod(0.04, 0.1, 'x', 0.31, cy, 0, 'bumperChrome', undefined, 20));
    for (let n = 0; n < 5; n++) own.push(rod(0.021, 0.076, 'x', 0.3, cy + Math.cos(n * 1.2566) * 0.09, Math.sin(n * 1.2566) * 0.09, 'taxiTrim', undefined, 14));
  }
  // The intake: one rounded chrome shell, wide and hollow at the front, three red throats set back in it.
  const k = T.scoop;
  const sy = 0.12 + blower + 0.11 * k;
  const ring = (x, w, h) => [...arc(w - h, 0, h, -PI / 2, PI / 2, 4), ...arc(h - w, 0, h, PI / 2, PI * 1.5, 4)].map((p) => V3(x * k, sy + p.y * k, p.x * k));
  own.push(paint(skin([ring(-0.28, 0.2, 0.05), ring(-0.24, 0.27, 0.1), ring(0.2, 0.32, 0.125), ring(0.27, 0.325, 0.13), ring(0.275, 0.29, 0.1), ring(0.17, 0.28, 0.09)]), 'bumperChrome'));
  own.push(paint(skin([ring(0.172, 0.28, 0.09), ring(0.18, 0.279, 0.089)]), 'taxiTrim'));
  for (const z of [-0.185, 0, 0.185]) own.push(rod(T.throat * k, 0.03, 'x', 0.2 * k, sy, z * k, 'partRed', undefined, 12));
  for (const g of own) parts.push(at(g.scale(m, m, m)));
  for (const s of [-1, 1]) {
    const { y, splay } = SIDE_PIPE;
    SIDE_PIPE.mouths.forEach(([x, out], j) => {
      // A point `d` ahead of the mouth along the pipe, and a length of chrome laid there.
      const up = (d) => [x + d * Math.cos(splay), y, s * (out - d * Math.sin(splay))];
      const lay = (r, len, d, name) => paint(new THREE.CylinderGeometry(r, r, len, 12).rotateZ(PI / 2).rotateY(s * splay).translate(...up(d)), name);
      parts.push(tube([[0.62, y + 0.045, s * (0.3 + 0.13 * j)], [0.42, y + 0.025, s * (0.38 + 0.17 * j)], [0.22, y, s * (0.53 + 0.18 * j)], up(0.2), up(0.1)], T.pipe, 'bumperChrome', 8, 14));
      parts.push(lay(T.pipe * 1.35, 0.2, 0.1, 'bumperChrome'), lay(T.pipe * 1.05, 0.02, -0.005, 'taxiTrim'));
    });
  }
  return merge(parts);
}

/** One wheel on its own hub, its face toward +z. `level` 0 is the stock steel one. */
export function streetWheel(T, level) {
  const R = level ? T.wheelR : T.stockR;
  const h = T.tread / 2;
  const rim = R * (level ? T.rim : 0.62);
  const parts = [turned([[rim - 0.02, -h], [R - 0.07, -h], [R, 0.07 - h], [R, h - 0.07], [R - 0.07, h], [rim - 0.02, h]], new THREE.Color(0.08, 0.08, 0.09), FINISH.TYRE)];
  parts.push(rod(rim, 0.02, 'z', 0, 0, 0.02 - h, 'taxiTrim'));
  if (!level) {
    parts.push(turned([[rim + 0.01, h - 0.02], [rim, h + 0.012], [rim - 0.05, h + 0.012], [rim - 0.08, h - 0.05], [0.15, h - 0.05], [0.001, h - 0.05]], 'partBlock', FINISH.MATTE));
    parts.push(turned([[0.17, h - 0.05], [0.16, h + 0.02], [0.09, h + 0.05], [0.001, h + 0.055]], 'hubcap'));
    return merge(parts);
  }
  const metal = level >= 3 ? 'partGold' : 'bumperChrome';
  const face = h - T.dish;
  parts.push(turned([[rim + 0.015, h - 0.03], [rim, h + 0.025], [rim - 0.055, h + 0.025], [rim - 0.075, face], [0.14, face + 0.03], [0.001, face + 0.03]], metal));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2;
    const q = (rim - 0.075 + 0.12) / 2;
    parts.push(rod(Math.min(T.hole, (rim - 0.2) / 2), 0.02, 'z', cos(a) * q, sin(a) * q, face + 0.025, 'taxiTrim', undefined, 10));
    if (T.spike > 0.01) {
      const b = a + PI / 5;
      parts.push(paint(new THREE.ConeGeometry(0.035, T.spike + 0.04, 6).rotateX(PI / 2).translate(cos(b) * q * 0.8, sin(b) * q * 0.8, face + 0.03 + T.spike / 2), 'bumperChrome'));
    }
  }
  parts.push(turned([[0.12, face + 0.02], [0.11, h + 0.02], [0.05, h + 0.05], [0.001, h + 0.055]], 'bumperChrome', undefined, 14));
  // White on the sidewall: a long word and a short one, or the whole ring from level 2.
  if (T.letters > 0.004) {
    const mid = (rim + R - 0.06) / 2 + 0.01;
    const band = (from, sweep) => paint(new THREE.RingGeometry(mid - T.letters / 2, mid + T.letters / 2, Math.ceil(sweep * 4), 1, from, sweep).translate(0, 0, h + 0.008), 'taxiSign');
    if (level >= 2) parts.push(band(0, PI * 2)); else parts.push(band(1.3, 1.25), band(2.9, 0.4), band(4.5, 1.25), band(6.1, 0.4));
  }
  return merge(parts);
}

// --- The monster wheels -----------------------------------------------------------------------------

/**
 * The monster wheels, car-local: `r` the tire, `lift` how far the whole car stands up on them, `axle` and
 * `z` where they sit, `tread` their width. The car is raised by moving its group, so everything on it goes
 * up with it, and the wheels hang down by as much to reach the road.
 *
 * The lift is what clears the bumpers: they wrap round to 1.61 along the car at 0.69 up, right over the tires, and at 0.5
 * the lugs came through them (Tyler, 2026-12-28: "give the taxi a little more lift to clear the monster wheels (they
 * clip the body rn)"). 0.72 is the least that clears with the front wheels turned as far as they go; the tires gave up
 * 0.02 and the axles 0.04 for it, or it would be 0.8.
 */
export const MONSTER = Object.freeze({ r: 0.8, lift: 0.76, axle: 1.04, z: 0.98, tread: 0.56 });

/** One monster wheel on its own hub, face toward +z: a fat tire with lugs, and a red dish. */
export function monsterWheel(side = 1) {
  const { r, tread } = MONSTER;
  const h = tread / 2;
  const rim = r * 0.5;
  const black = new THREE.Color(0.08, 0.08, 0.09);
  const parts = [turned([[rim - 0.02, -h], [r - 0.2, -h], [r - 0.07, 0.1 - h], [r - 0.07, h - 0.1], [r - 0.2, h], [rim - 0.02, h]], black, FINISH.TYRE, 26)];
  // The lugs: two rows, half a step apart, wrapped over the shoulder, so the outline is a gear and not a circle.
  const LUGS = 13;
  for (let i = 0; i < LUGS * 2; i++) {
    const s = i % 2 ? 1 : -1;
    // Six faces and no broken edges: a rounded one is 142 triangles, and there are 104 of them on the car.
    const lug = new THREE.BoxGeometry(0.17, 0.22, h * 0.98);
    const p = lug.attributes.position;
    for (let k = 0; k < p.count; k++) if (p.getX(k) > 0) p.setXYZ(k, p.getX(k), p.getY(k) * 0.74, p.getZ(k) * 0.86);
    lug.computeVertexNormals();
    parts.push(paint(lug.translate(r - 0.1, 0, s * h * 0.53), black, FINISH.TYRE).rotateZ((i / (LUGS * 2)) * PI * 2));
  }
  parts.push(rod(rim, 0.02, 'z', 0, 0, 0.02 - h, 'taxiTrim'));
  const face = h - 0.13;
  parts.push(turned([[rim + 0.02, h - 0.02], [rim, h + 0.03], [rim - 0.05, h + 0.03], [rim - 0.075, face], [0.14, face + 0.03], [0.001, face + 0.03]], 'partRed'));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2;
    const q = (rim + 0.05) / 2;
    parts.push(rod(0.062, 0.02, 'z', cos(a) * q, sin(a) * q, face + 0.028, 'taxiTrim', undefined, 10));
  }
  parts.push(turned([[0.13, face + 0.02], [0.12, h + 0.03], [0.05, h + 0.06], [0.001, h + 0.065]], 'bumperChrome', undefined, 14));
  const g = merge(parts);
  return side < 0 ? g.rotateY(PI) : g;
}

/** What the lift shows under the car: two axles, a drive shaft, and a red coil over each wheel. */
export function monsterFrame() {
  const { r, lift, axle, z } = MONSTER;
  const y = r - lift;
  const parts = [rod(0.055, axle * 2, 'x', 0, y + 0.05, 0, 'partBlock')];
  for (const e of [-1, 1]) {
    parts.push(rod(0.08, z * 2 - 0.2, 'z', e * axle, y, 0, 'partIron'));
    parts.push(paint(new THREE.SphereGeometry(0.17, 12, 8).translate(e * axle, y, 0), 'partIron'));
    for (const s of [-1, 1]) {
      const [x, side] = [e * (axle - 0.16), s * 0.56];
      const coil = Array.from({ length: 17 }, (_, i) => {
        const a = (i / 16) * PI * 2 * 2;
        return [x + cos(a) * 0.1, y + 0.04 + (lift * i) / 16, side + sin(a) * 0.1];
      });
      parts.push(tube(coil, 0.032, 'partRed', 4, 24), rod(0.04, lift, 'y', x, y + 0.03 + lift / 2, side, 'bumperChrome', undefined, 8));
    }
  }
  return merge(parts);
}

/**
 * The whole car, built from a set of `STREET` numbers and the parts it wears. Rebuilt outright for any
 * change. `paintable` is what the chameleon paint repaints (`createChameleon`, taxiparts.js).
 */
export function createStreetTaxi(T = STREET, fitted = {}) {
  const P = streetParts(T);
  const group = new THREE.Group();
  const material = propMaterial({ smooth: true, gloss: P.gloss() });
  const add = (geometry, name) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const body = add(P.shell(), 'street-shell');
  const lids = [1, -1].map((e) => add(P.lid(e, e > 0 && fitted.engine > 0), e > 0 ? 'street-hood' : 'street-trunk'));
  for (const e of fitted.bar ? [-1] : [1, -1]) add(P.bumper(e), 'street-bumper');
  for (const s of [1, -1]) add(P.mirror(s), 'street-mirror');
  const level = fitted.tyres ?? 0;
  const wheels = [];
  for (const x of [AXLE, -AXLE]) for (const s of [1, -1]) {
    const w = add(P.wheel(level, s), 'street-wheel');
    w.position.set(x, P.wheelR(level), s * P.wheelZ);
    wheels.push(w);
  }
  if (fitted.bar) add(streetBar(T, fitted.bar), 'street-bar');
  if (fitted.engine) add(streetMotor(T, fitted.engine), 'street-motor');
  return { group, material, wheels, paintable: [{ mesh: body }, ...lids.map((mesh) => ({ mesh }))], roofY: P.roofY };
}
