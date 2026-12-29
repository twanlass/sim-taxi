import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, srcTag, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { SILL_Y, WHEEL_R, WHEEL_W, ARCH_R, wheelAnchors } from './wheels.js';
import { skin, inset, slab, arc } from './loft.js';
import { streetBar, licensePlate, STREET } from './streettaxi.js';

// The police car: a boxy 1980s sedan in the force's two-tone, lofted the way the street taxi is
// (geometry/streettaxi.js) so its edges are round and its normals soft. Tyler, 2026-12-29, on the
// "New this shift: Cops" board: "this just reminds me how bad the cop car model is lol. Do we maybe
// upres it a bit like the taxi since it's a special vehicle?" It had been the ordinary traffic car
// (two boxes) in blue under a white roof cap.
//
// One geometry for both kinds of police car: the patrol cruiser (sim/police.js) and the cop cars a
// robbery puts in traffic (`classicMeshes.police` in sim/traffic.js), so the city still has one
// police livery. Built on the ordinary car's footprint, wheels, sill and roof height, because the
// traffic model hangs the steered front wheels, the lamp pods and the siren bar off a cop exactly
// where it hangs them off any car, and the bar stands on `ROOF_Y`.
//
// Car-local: +x the nose, y up, origin on the road. Left is -z. The colours are baked (the fleet's
// instance colour is white on a cop), and the front wheels are not in it: they steer.
//
// The numbers repeat sim/traffic.js's (CAR_LEN 3.4, CAR_W 1.7, wheels at 0.3 of the length, a roof
// at 2.07) rather than importing them, because that file imports this one: see the note at the top
// of geometry/wheels.js. tools/probe.mjs checks the two agree.

/**
 * `?copcar=classic`: the police car as it was, the ordinary traffic car in blue under a white roof
 * cap. Read at import, because sim/traffic.js builds its meshes before main.js has run a line.
 */
export const COP_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('copcar') === 'classic';

const { sin, cos, PI } = Math;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const V2 = (x, y) => new THREE.Vector2(x, y);

const LEN = 3.4;
const HALF_W = 0.85;
const SILL = SILL_Y;
const TOP = 1.5;                 // the belt: where the glass starts
/** The roof the siren bar is bolted to: sim/traffic.js's CABIN_TOP. */
export const COP_ROOF_Y = 2.07;
/** ...and where along the car it stands: sim/traffic.js's CABIN_X. */
export const COP_BAR_X = -0.2;
const GLASS_TOP = COP_ROOF_Y - 0.09;
const AXLE = LEN * 0.3;
const NOSE = 1.68;
const SHOULDER = 0.09;           // how round the body's long edges are
const LIP = ARCH_R + 0.07;       // the fender lip's outer edge
const DOOR_GAP = 0.024;
const DOOR_RISE = 0.026;
// Trim that sits on a face stands this far proud of it, so no two faces share a plane (CLAUDE.md).
const PROUD = 0.012;

const FINISHES = {
  policeBody: FINISH.PAINT, policeCab: FINISH.PAINT, bumperChrome: FINISH.METAL, carGlass: FINISH.GLASS,
  wheelWell: FINISH.TYRE, partGold: FINISH.PAINT,
};
/** One painted part: baked colour, a finish, and soft normals up to a 46 degree crease. */
const paint = (geometry, name, finish = FINISHES[name] ?? FINISH.MATTE) => {
  const g = softenNormals(setFinish(bakeColor(geometry, typeof name === 'string' ? color(name) : name), finish), 46);
  g.deleteAttribute('uv');
  return g;
};
/** A lamp's own colour, bright enough to look lit on a face that is in shade. */
const lit = (name, k = 1.6) => color(name).clone().multiplyScalar(k);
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
  return paint(slab(o, -d / 2, d / 2, r, 1).translate(x, y, z), name, finish);
};
/** A cylinder along `axis`. */
const rod = (r, len, axis, x, y, z, name, finish, sides = 10) => {
  const g = new THREE.CylinderGeometry(r, r, len, sides);
  if (axis === 'x') g.rotateZ(-PI / 2); else if (axis === 'z') g.rotateX(PI / 2);
  return paint(g.translate(x, y, z), name, finish);
};

// --- The body --------------------------------------------------------------------------------------

/** The flank's outline, nose to the right: sill, the two arches, and a rounded nose and tail. */
function bodyOutline(arches) {
  const o = [];
  const corner = (x, y, r, from) => o.push(...arc(x, y, r, from, from + PI / 2, 2));
  if (arches) {
    // The wheels are so big that each arch runs out through the end of the car, so the flank has no
    // bottom corners: an arch starts on the tail and the other ends on the nose.
    const a = Math.asin((SILL - WHEEL_R) / ARCH_R);
    const end = Math.acos((AXLE - NOSE) / ARCH_R);
    o.push(...arc(-AXLE, WHEEL_R, ARCH_R, end, a, 10), ...arc(AXLE, WHEEL_R, ARCH_R, PI - a, PI - end, 10));
  } else {
    corner(-NOSE + 0.11, SILL + 0.11, 0.11, PI);
    corner(NOSE - 0.11, SILL + 0.11, 0.11, -PI / 2);
  }
  corner(NOSE - 0.15, TOP - 0.15, 0.15, 0);
  corner(-NOSE + 0.12, TOP - 0.12, 0.12, PI / 2);
  return o;
}

/**
 * One door on the flank at side `s`, `e` +1 the front one: a panel standing `DOOR_RISE` off the body
 * with a dark gap round it, the street taxi's construction. An outline is [x, up], `up` measured up
 * the flank and on over the rounded shoulder, so a door runs up to the glass. Its far edge follows
 * the fender's lip, which is why a door is so much narrower at the sill than at the belt: the wheels
 * are a toy car's.
 */
const DOOR_MID = -0.1;
const DOOR_LOW = SILL + 0.075;
function doorShape(s, e) {
  const r = SHOULDER;
  const bend = TOP - r;
  const steps = [0, 1, 2, 3].map((i) => bend + (r * i * PI) / 6);
  const at = (p, out) => {
    const a = Math.max(0, (p.y - bend) / r);
    return a ? V3(p.x, bend + (r + out) * sin(a), s * (HALF_W - r + (r + out) * cos(a))) : V3(p.x, p.y, s * (HALF_W + out));
  };
  const lip = LIP + DOOR_GAP;
  const edge = e > 0 ? 0.62 : 0.8;
  const near = DOOR_MID + (e * DOOR_GAP) / 2;
  const top = Math.acos((edge - AXLE) / lip);
  const low = PI - Math.asin((DOOR_LOW - WHEEL_R) / lip);
  const round = arc(AXLE, WHEEL_R, lip, top, low, 7).map((p) => V2(e * p.x, p.y));
  const rows = [...steps.map((y) => V2(near, y)), ...steps.map((y) => V2(e * edge, y)).reverse()];
  const outline = [V2(near, DOOR_LOW), ...rows, ...round];
  const ring = (d, out) => inset(outline, d).map((p) => at(p, out));
  const sheet = (d, out) => {
    const face = inset(outline, d);
    const P = [];
    const tri = (...t) => {
      // Wound to face out of the car: the outlines run one way on the front door and the other on the back.
      const flip = (t[1].x - t[0].x) * (t[2].y - t[0].y) - (t[1].y - t[0].y) * (t[2].x - t[0].x) < 0;
      if (flip !== s < 0) t.reverse();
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
  return [
    // One geometry before it is painted, so its normals run round the edge and the light rolls over it.
    paint(merge([
      skin([ring(0, -0.004), ring(0.004, DOOR_RISE * 0.7), ring(0.02, DOOR_RISE)], { caps: false }),
      sheet(0.02, DOOR_RISE)]), 'policeCab'),
    paint(skin([ring(-DOOR_GAP, 0.004), ring(0.004, 0.004)], { caps: false }), 'sirenHousing'),
  ];
}

/** A five-pointed badge on the flank at side `s`, flat and a hair proud of the door. */
function star(s, x, y, R) {
  const o = Array.from({ length: 10 }, (_, i) => {
    const a = PI / 2 + (i * PI) / 5;
    const r = i % 2 ? R * 0.45 : R;
    return V2(x + cos(a) * r, y + sin(a) * r);
  });
  const z0 = HALF_W + DOOR_RISE - 0.004;
  return paint(skin([z0, z0 + 0.004 + PROUD].map((z) => o.map((p) => V3(p.x, p.y, s * z)))), 'partGold');
}

/** The greenhouse's plan at height `y`, `out` from the glass: a bowed screen and rounded corners. */
const RAKE = 0.62;
function plan(y, out, nose = 0.05, tail = 0.08) {
  const FILL = 5;
  const u = y - TOP;
  const xf = 0.82 - RAKE * u + out;
  const xr = -1.14 + 0.42 * u - out;
  const w = 0.75 - 0.12 * u + out;
  const f = nose + Math.max(0, out);
  const r = tail + Math.max(0, out);
  const o = [];
  for (const [x, z, a, q] of [[xf - f, w - f, 0, f], [xr + r, w - r, PI / 2, r], [xr + r, r - w, PI, r], [xf - f, f - w, PI * 1.5, f]]) {
    o.push(...arc(x, z, q, a, a + PI / 2, 2));
  }
  for (let i = 1; i < FILL; i++) o.push(V2(xf, (w - f) * ((2 * i) / FILL - 1)));
  for (const p of o) if (p.x > 0) p.x += 0.1 * (1 - (p.y / w) ** 2) - 0.05;
  return o.map((p) => V3(p.x, y, p.y));
}

/** A raised lid: an outline in plan, `h` proud of the deck, its edge rolled over. */
function lid(x0, x1, w0, w1, h) {
  const r = 0.07;
  const o = [...arc(x1 - r, w1 - r, r, 0, PI / 2, 2), ...arc(x0 + r, w0 - r, r, PI / 2, PI, 2),
    ...arc(x0 + r, r - w0, r, PI, PI * 1.5, 2), ...arc(x1 - r, r - w1, r, PI * 1.5, PI * 2, 2)];
  const at = (d, y) => inset(o, d).map((p) => V3(p.x, y, p.y));
  return paint(skin([at(0, TOP - 0.01), at(0.003, TOP + h * 0.7), at(0.02, TOP + h)]), 'policeBody');
}

/** A chrome bar swept round the end of the car at `e`. */
function bumper(e) {
  const h = 0.11;
  const path = new THREE.CatmullRomCurve3([[1.66, -0.9], [1.76, -0.84], [1.8, -0.6], [1.81, 0], [1.8, 0.6], [1.76, 0.84], [1.66, 0.9]]
    .map(([x, z]) => V3(x, 0, z)), false, 'centripetal').getPoints(10);
  const section = [...arc(0.02, h - 0.035, 0.035, 0, PI / 2, 2), V2(-0.06, h), V2(-0.06, -h), ...arc(0.02, 0.035 - h, 0.035, -PI / 2, 0, 2)];
  return paint(skin(path.map((p, i) => {
    const t = path[Math.min(path.length - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize();
    return section.map((q) => V3(e * (p.x + q.x * t.z), 0.83 + q.y, p.z - q.x * t.x));
  })), 'bumperChrome');
}

/**
 * The police car's body, everything but the two front wheels.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.wheels]  The rear pair, where the traffic's own cars have theirs.
 */
export function copCarGeometry({ wheels = true } = {}) {
  const parts = [];
  const o = bodyOutline(true);
  const r = SHOULDER;
  const rings = [[0.5, 0], ...[0, 1, 2, 3].map((i) => { const a = (i / 3) * PI / 2; return [HALF_W - r * (1 - sin(a)), r * (1 - cos(a))]; })];
  for (const s of [1, -1]) {
    parts.push(paint(skin(rings.map(([z, d]) => (d ? inset(o, d) : o).map((p) => V3(p.x, p.y, s * z))), { caps: 'end' }), 'policeBody'));
    // The wells' inner walls.
    parts.push(box(3.1, 0.7, 0.02, 0, 1.08, s * 0.49, 'wheelWell'));
    // A lip round each arch.
    for (const x of [-AXLE, AXLE]) {
      const a = Math.asin((SILL - WHEEL_R) / ARCH_R);
      // Each stops at the end of the car, where the arch runs out (see `bodyOutline`).
      const out = (rr) => Math.acos(Math.min(1, (NOSE - 0.03 - AXLE) / rr));
      const from = (rr) => (x > 0 ? out(rr) : a);
      const to = (rr) => (x > 0 ? PI - a : PI - out(rr));
      const lipO = [...arc(x, WHEEL_R, ARCH_R - 0.012, from(ARCH_R - 0.012), to(ARCH_R - 0.012), 8), ...arc(x, WHEEL_R, LIP, to(LIP), from(LIP), 8)];
      const z = [HALF_W - 0.1, HALF_W + 0.05];
      parts.push(paint(slab(lipO, ...(s > 0 ? z : [-z[1], -z[0]]), 0.025, 1), 'policeBody'));
    }
  }
  parts.push(paint(skin([-0.5, 0.5].map((z) => bodyOutline(false).map((p) => V3(p.x, p.y, z))), { caps: false }), 'policeBody'));

  // Glass, then the posts and the roof in white over it, on a belt in the body's blue.
  parts.push(paint(skin([plan(TOP - 0.01, 0), plan(GLASS_TOP + 0.01, 0)]), 'carGlass'));
  const POST = 0.06;
  for (let k = 0; k < 4; k++) {
    const pick = (q) => {
      const n = q.length;
      const c = q.slice(k * 3, k * 3 + 3);
      const reach = (a, b, d) => a.clone().add(b.clone().sub(a).normalize().multiplyScalar(d));
      const before = q[(k * 3 + n - 1) % n];
      return [reach(c[0], before, k === 0 ? POST * 0.5 : POST), ...c, reach(c[2], q[(k * 3 + 3) % n], k === 3 ? POST * 0.5 : POST)];
    };
    parts.push(paint(skin([TOP, GLASS_TOP].map((y) => [...pick(plan(y, 0.028)), ...pick(plan(y, -0.02)).reverse()])), 'policeCab'));
  }
  for (const s of [1, -1]) {
    const head = 0.75 - 0.12 * (GLASS_TOP - TOP);
    const half = POST * 0.75;
    parts.push(paint(skin([[TOP, 0.75], [GLASS_TOP, head]].map(([y, w]) => [[-0.1 - half, w - 0.02], [-0.1 - half, w + 0.018], [half - 0.1, w + 0.018], [half - 0.1, w - 0.02]]
      .map(([x, z]) => V3(x, y, s * z)))), 'policeCab'));
  }
  parts.push(paint(skin([plan(TOP - 0.015, 0.055), plan(TOP + 0.03, 0.055), plan(TOP + 0.055, 0.02)]), 'policeBody'));
  const cap = (y, out) => plan(y, out, 0.09, 0.12);
  parts.push(paint(skin([cap(GLASS_TOP, -0.02), cap(GLASS_TOP, 0.04), cap(GLASS_TOP + 0.03, 0.055), cap(COP_ROOF_Y - 0.025, 0.04), cap(COP_ROOF_Y, -0.05)]), 'policeCab'));

  // The rail the siren bar is bolted down by (geometry/lights.js): chrome, a little wider than the
  // lamps fore and aft. The bar stands on the roof at `COP_BAR_X`.
  parts.push(box(0.66, 0.05, 1.26, COP_BAR_X, COP_ROOF_Y + 0.025 - 0.005, 0, 'bumperChrome'));

  // The hood and the trunk lid.
  parts.push(lid(0.97, 1.63, 0.68, 0.62, 0.035), lid(-1.63, -1.24, 0.64, 0.66, 0.03));

  // White doors with a gold badge on the front pair, handles, and a dark sill.
  for (const s of [1, -1]) {
    parts.push(...doorShape(s, 1), ...doorShape(s, -1), star(s, 0.17, 1.16, 0.15));
    for (const x of [0.02, -0.62]) parts.push(box(0.17, 0.04, 0.04, x, 1.385, s * (HALF_W + DOOR_RISE + 0.008), 'bumperChrome'));
    parts.push(box(0.5, 0.08, 0.08, 0, SILL + 0.02, s * (HALF_W - 0.015), 'sirenHousing'));
    // Wing mirrors, white like the doors they hang on.
    parts.push(block(0.13, 0.12, 0.18, 0.03, 0.62, 1.61, s * (HALF_W + 0.03), 'policeCab'));
    parts.push(box(0.012, 0.08, 0.13, 0.62 - 0.065 - PROUD / 2, 1.61, s * (HALF_W + 0.035), 'carGlass'));
  }
  // The spotlight on the driver's post.
  parts.push(rod(0.075, 0.13, 'x', 0.52, 1.74, -(HALF_W + 0.03), 'bumperChrome'));
  parts.push(rod(0.055, 0.02, 'x', 0.52 + 0.065 + PROUD / 2, 1.74, -(HALF_W + 0.03), lit('partFog')));
  parts.push(rod(0.022, 0.16, 'y', 0.5, 1.64, -(HALF_W + 0.03), 'bumperChrome', undefined, 6));
  // The radio aerial on the trunk.
  parts.push(rod(0.018, 0.7, 'y', -1.42, TOP + 0.03 + 0.35, 0.42, 'sirenHousing', undefined, 5));
  parts.push(rod(0.045, 0.05, 'y', -1.42, TOP + 0.03 + 0.02, 0.42, 'sirenHousing', undefined, 8));

  // The face: a dark grille with chrome bars between two pairs of square lamps, indicators under them.
  const gy = 1.14;
  parts.push(box(0.04, 0.3, 0.66, NOSE, gy, 0, 'sirenHousing'));
  for (let i = 0; i < 3; i++) parts.push(box(0.03, 0.035, 0.6, NOSE + 0.02 + PROUD, gy + (i - 1) * 0.095, 0, 'bumperChrome'));
  for (const s of [-1, 1]) {
    parts.push(block(0.05, 0.22, 0.36, 0.03, NOSE, 1.19, s * 0.56, 'bumperChrome'));
    for (const k of [-1, 1]) parts.push(box(0.03, 0.14, 0.13, NOSE + 0.025 + PROUD, 1.19, s * 0.56 + k * 0.08, lit('partFog')));
    parts.push(box(0.04, 0.06, 0.24, NOSE, 1.02, s * 0.56, 'partGold'));
    // The tail: a wide red lamp in a chrome frame.
    parts.push(block(0.05, 0.2, 0.46, 0.03, -NOSE, 1.2, s * 0.5, 'bumperChrome'));
    parts.push(box(0.03, 0.13, 0.39, -NOSE - 0.025 - PROUD, 1.2, s * 0.5, lit('partTail', 1.3)));
  }

  // A chrome bumper behind, and in front the taxi's own ram bar from the garage, with none of its
  // lamps (Tyler, 2026-12-29: "a beefier ram bar; maybe the same one as the taxi part but
  // w/o all the extra lights"). It is the front bumper, as it is on the taxi. Pulled in as far as the nose lets it,
  // because the traffic model thinks this car ends at 1.7.
  parts.push(bumper(-1), streetBar({ ...STREET, barOut: -0.03 }, 1, { lamps: false, plate: 'FUZZ' }),
    // The taxi's plate at both ends, with its own word on it (Tyler, 2026-12-29: "Needs a lic plate: FUZZ").
    ...licensePlate(-1, 1.845, 0.84, 'FUZZ'));

  if (wheels) {
    for (const a of wheelAnchors(LEN, HALF_W * 2)) if (!a.front) parts.push(copWheelGeometry().translate(a.x, a.y, a.z));
  }
  return srcTag(merge(parts), 'src/geometry/copcar.js · copCarGeometry (the police car: both the patrol cruiser and the robbery\'s cop cars)');
}

/**
 * One of its wheels, centred on its own hub with the axle along z: the taxi's stock wheel from the
 * garage, black steel under a small cap (Tyler, 2026-12-29: "I don't like the blue metal rims. Let's
 * just use the same stock tires as the taxi"), grown to the ordinary car's size so it fills the same
 * arch. Faced both ways round, because the steered pair is one geometry on both sides of the car.
 */
export function copWheelGeometry() {
  // The taxi's own profiles (`streetWheel` at level 0), turned in 14 sides instead of 22 and with the
  // tyre made once: every cop carries four, and two of the taxi's back to back came to 1,240 triangles a wheel.
  const SIDES = 14;
  const R = STREET.stockR;
  const h = STREET.tread / 2;
  const rim = R * 0.62;
  const turned = (profile, name, finish) => paint(
    new THREE.LatheGeometry(profile.map((p) => V2(...p)), SIDES).rotateX(PI / 2), name, finish);
  const face = () => merge([
    turned([[rim + 0.01, h - 0.02], [rim, h + 0.012], [rim - 0.05, h + 0.012], [rim - 0.08, h - 0.05], [0.15, h - 0.05], [0.001, h - 0.05]], 'partBlock', FINISH.MATTE),
    turned([[0.17, h - 0.05], [0.16, h + 0.02], [0.09, h + 0.05], [0.001, h + 0.055]], 'hubcap', FINISH.METAL),
  ]);
  const k = WHEEL_R / R;
  return srcTag(merge([
    turned([[rim - 0.02, -h], [R - 0.07, -h], [R, 0.07 - h], [R, h - 0.07], [R - 0.07, h], [rim - 0.02, h]], new THREE.Color(0.08, 0.08, 0.09), FINISH.TYRE),
    face(), face().rotateY(PI),
  ]).scale(k, k, WHEEL_W / STREET.tread), 'src/geometry/copcar.js · copWheelGeometry (a police car\'s wheel: the taxi\'s stock one)');
}

/** What the paint's gloss is shaped to: the ordinary car's box. */
export const copCarGloss = () => ({ geometry: new THREE.BoxGeometry(LEN, 1.5, HALF_W * 2).translate(0, 1.35, 0), floor: SILL_Y });
