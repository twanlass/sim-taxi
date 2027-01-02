import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, srcTag, FINISH, SMOOTH_BODY, BODY_ROUND } from '../util/geo.js';
import { color } from '../palette.js';

// Wheels, and the ride height that follows from them. Every vehicle in the game is built against
// this file: ambient traffic and the taxi in sim/traffic.js and geometry/taxi.js, the cruiser in
// sim/police.js.
//
// It is its own module rather than part of traffic.js because traffic.js and taxi.js already
// import each other — a cycle that was harmless while only functions crossed it, and stopped being
// harmless the moment a constant did. `TAXI_TAILPIPE_HEIGHT` is evaluated when taxi.js loads,
// which is *during* traffic.js's own evaluation, so reading a `const` off traffic.js there is a
// temporal-dead-zone error. Nothing here imports back.
//
// geometry/lights.js (brake and turn-signal pods) sits beside this file for the identical reason.

/**
 * How much bigger than its own numbers every car is drawn: the taxi, the traffic, the police, the
 * robo-taxis, the racer and the paparazzi, all one scale. The simulation stays in the unscaled space
 * (`CAR_LEN` 3.4), so a gap or a hit between two cars is the same sum it always was. The taxi alone
 * used to wear 1.18 with the traffic at 1, and beside a police car it read as a different size of
 * vehicle; Tyler (2026-12-31) picked the midpoint for everyone, off side-by-sides on a street.
 * The service trucks (fire engine, garbage truck, snowplow, the parked ramp truck) are built to
 * their own size and do not wear it.
 */
export const CAR_SCALE = 1.09;

// Doubled from the 0.32 / 0.26 they shipped at, because at that size the steering was invisible: a
// wheel was about 5px long at play zoom and its whole travel from straight to full lock moved the
// outline by roughly a pixel. Twice the radius is twice the lever arm the eye has to read the
// angle off.
export const WHEEL_R = 0.64;
export const WHEEL_W = 0.52;              // tread, kept in proportion — a wide disc on a narrow tread
                                   // reads as a bicycle wheel from this camera
const WHEEL_PROUD = 0.11;          // how far the tread stands out past the flank, as it always did
const WHEEL_SEGMENTS = 16;         // doubled from 8 — at WHEEL_R's size the 8-gon's facets read as
                                   // flats, 16 reads round

/**
 * How far the bodywork rides above where it sat on the original 0.32 wheel.
 *
 * Big wheels under an unchanged body is the monster-truck look: the tops cleared the waistline and
 * the car sat sunk between them. Tucking them inside the flank instead fixed the proportions and
 * threw away the point — occluded from this camera a wheel shows as a notch in the sill, and its
 * angle goes straight back to being unreadable. So the body goes up with the wheel and the tread
 * stays proud.
 *
 * Every y in the vehicle geometry is still written as the number it was designed at, plus this.
 * Derived rather than typed so the two can't drift apart the next time a wheel is resized.
 */
export const CHASSIS_LIFT = WHEEL_R - 0.32;

// The underside of every body — car, truck chassis and taxi alike (`0.78 + CHASSIS_LIFT`, less half
// the 0.8 body). The glossy paint centres its curve above this, so the wheels below it don't drag
// the crown down toward the road (`propMaterial({ gloss })`, util/geo.js).
export const SILL_Y = 0.38 + CHASSIS_LIFT;

// Baked dark rather than white: the shared material reads vertex colours and instanceColor
// multiplies on top, so a dark base stays dark whatever colour the car is tinted. Darker than the
// 0.16/0.16/0.18 it shipped at — against the '#636972' asphalt (src/palette.js) that read as
// barely darker than the road under the tread's own shadow.
const TYRE = new THREE.Color(0.08, 0.08, 0.09);

/**
 * Where each wheel's hub sits in car-local space. +x is the nose — main.js puts the tailpipe at
 * -x and the cabin is set back the same way.
 */
export function wheelAnchors(len, width) {
  const out = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      out.push({
        front: sx > 0,
        x: sx * (len * 0.3),
        y: WHEEL_R,
        // Positioned by its outer face, not its centre, so the tread stays the same amount proud
        // of the flank whatever WHEEL_W is. Anchoring the centre instead pushed the track out by
        // half of every width increase and the car ended up standing on outriggers.
        z: sz * (width / 2 + WHEEL_PROUD - WHEEL_W / 2),
      });
    }
  }
  return out;
}

/**
 * One wheel, centred on its own hub rather than placed on the car.
 *
 * The front pair steers, so it can't be baked into the body: each one needs a pivot of its own to
 * yaw about. Centring the geometry on the hub is what makes that pivot the axle rather than the
 * car's origin.
 */
export function wheelGeometry() {
  return srcTag(tyreWithHubs(), 'src/geometry/wheels.js · wheelGeometry (the steered front wheel, shared by every car)');
}

/**
 * `?carlook=classic`: the traffic as it was before 2027-01-02, flat hubcaps on square-shouldered tyres, no
 * headlights or tail lights on a car until they were lit, and the lit ones low behind the bumpers. Read at
 * import, because sim/traffic.js builds its meshes before main.js has run a line.
 */
export const CAR_LOOK_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('carlook') === 'classic';

// The wheel every car wears: the taxi's stock one (`streetWheel` at level 0, geometry/streettaxi.js) cut
// down to what shows at play zoom. A tyre with a broken shoulder, a steel lip, a dished face and a domed
// cap. Tyler, 2027-01-02: "better wheels (like the basic taxi ones)". The finishes are METAL and MATTE,
// which keep the car's paint off the steel (`GLOSS_COLOR_VERTEX`, util/geo.js).
//
// 14 sides, and every strip nobody can see left out: 392 triangles for the steered wheel, which has a face
// both ways round, and 252 for a fixed one, against 192 for the plain disc it replaced.
const RIM_SIDES = 14;
const RIM_R = WHEEL_R * 0.64;
const SHOULDER = 0.08;

/** A profile of [radius, out] turned about z, the strips' corners kept hard, no zero-area triangles. */
function turned(profile, paint, finish) {
  const lathe = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(r, z)), RIM_SIDES);
  lathe.rotateX(Math.PI / 2);
  lathe.deleteAttribute('uv');
  const { index } = lathe;
  const p = lathe.attributes.position;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const keep = [];
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    a.fromBufferAttribute(p, t[0]); b.fromBufferAttribute(p, t[1]); c.fromBufferAttribute(p, t[2]);
    if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-12) keep.push(...t);
  }
  lathe.setIndex(keep);
  return setFinish(softenNormals(bakeColor(lathe, paint), 35), finish);
}

/** The wheel, axle along z, its face on `sides` (+1, -1). A side without one is closed in plain rubber. */
function dishedWheel(sides) {
  const h = WHEEL_W / 2;
  const end = (s) => (sides.includes(s) ? RIM_R - 0.01 : 0);
  const parts = [turned([
    [end(-1), -h], [WHEEL_R - SHOULDER, -h], [WHEEL_R, SHOULDER - h],
    [WHEEL_R, h - SHOULDER], [WHEEL_R - SHOULDER, h], [end(1), h],
  ], TYRE, FINISH.TYRE)];
  for (const s of sides) {
    const face = [
      turned([[RIM_R, h + 0.012], [RIM_R - 0.05, h + 0.012]], color('hubcap'), FINISH.METAL),
      turned([[RIM_R - 0.05, h + 0.012], [RIM_R - 0.08, h - 0.06], [0.15, h - 0.06]], color('partBlock'), FINISH.MATTE),
      turned([[0.17, h - 0.06], [0.14, h + 0.03], [0, h + 0.05]], color('bumperChrome'), FINISH.METAL),
    ];
    if (s < 0) face.forEach((g) => g.rotateY(Math.PI));
    parts.push(...face);
  }
  const wheel = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return wheel;
}

// The classic hubcap: a steel disc on each face of the tyre, the metal finish (`FINISH.METAL`). Both faces,
// because the steered pair is one geometry used on both sides of the car; the inboard one is behind
// the body. Stands HUB_PROUD clear of the sidewall rather than on it — two flat surfaces at the
// same depth is a shimmer (CLAUDE.md) — and its inner face is buried against the sidewall facing
// inward, where it is culled before it can fight anything.
const HUB_R = WHEEL_R * 0.44;
const HUB_PROUD = 0.04;

/**
 * A wheel centred on its own hub with the axle along z, its face showing on `sides`: both for the steered
 * pair, which is one geometry on either side of the car, and the outer one for a wheel that is fixed.
 */
function tyreWithHubs(sides = [1, -1]) {
  if (!CAR_LOOK_CLASSIC) return dishedWheel(sides);
  // `bakeColor` hands back a new, de-indexed geometry, so it is the return value that goes in.
  const tyre = setFinish(bakeColor(
    new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, WHEEL_SEGMENTS), TYRE), FINISH.TYRE);
  const parts = [tyre];
  for (const side of [-1, 1]) {
    const hub = new THREE.CylinderGeometry(HUB_R, HUB_R, HUB_PROUD, WHEEL_SEGMENTS);
    hub.translate(0, side * (WHEEL_W + HUB_PROUD) / 2, 0);
    parts.push(setFinish(bakeColor(hub, color('hubcap')), FINISH.METAL));
  }
  const wheel = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  wheel.rotateX(Math.PI / 2);   // axle across the car
  return wheel;
}

/**
 * The fixed wheels for a vehicle whose origin sits on the road surface — the rear pair only.
 * The front pair is drawn separately so it can be steered; see `wheelGeometry`.
 */
export function wheelGeometries(len, width) {
  return wheelAnchors(len, width)
    .filter((a) => !a.front)
    .map((a) => {
      const wheel = tyreWithHubs([Math.sign(a.z)]);
      wheel.translate(a.x, a.y, a.z);
      return wheel;
    });
}

// --- Wheel wells -----------------------------------------------------------------------------
//
// The body used to be one box, and the wheels stood WHEEL_PROUD out of its flank with the inner
// 0.41 of every tread buried in it. Straight ahead that read as a wheel; steered, the flank cut the
// front pair on a slant — the trailing half of a tyre at full lock (STEER_MAX, 0.6 rad) swung into
// the panel and vanished, the leading half swung out, and the flank's edge drew a diagonal across
// the rubber. So the body has arches now: an opening in each flank around each axle, and a dark
// liner across the middle of the car that is the well's inner wall.
//
// Sized off the swept tyre rather than the still one. A wheel turned by θ reaches
// `WHEEL_R cos θ + WHEEL_W/2 sin θ` fore and aft of its hub — 0.675 at full lock against 0.64
// straight — and its top stays at WHEEL_R whatever the lock, since the steer is a yaw. ARCH_GAP
// clears both: 0.025 fore and aft at full lock, 0.06 over the top. The arch top then sits at 1.34
// against a body top of 1.50, which leaves the panel over the wheel 0.16 deep.
//
// The wheels are big for the camera (see WHEEL_R), so on a car the arch runs off the end of the body:
// a front hub at 0.3 · CAR_LEN with this radius reaches 0.02 past the nose. The end face is simply cut
// where it is crossed — the corners of the car are open below 0.81, the way a car with its wheels at
// the corners looks — rather than the arch being squeezed to fit, which would put the panel back into
// the swept tyre.
export const ARCH_GAP = 0.06;
export const ARCH_R = WHEEL_R + ARCH_GAP;
const ARCH_STEPS = 16;               // facets across a half-circle — 11° each, round at this size
// How far inboard of a tread's inner face the well's back wall stands. At full lock the trailing
// corner of a tyre reaches further in than this (to 0.12 off the centreline on a car); that part is
// behind the tyre, seen from outside, and the wall hides the rest.
const WELL_BACK = 0.12;

/** Each axle's hub, fore-aft, for a body `len` long. */
function archCentres(len) {
  return [...new Set(wheelAnchors(len, 1).map((a) => a.x))].sort((a, b) => a - b);
}

/**
 * Height of the arch over car-local `x`, or -Infinity where there is no arch — the underside the
 * body has there. `gap` widens the arch, for trim that wants to stand off the lip.
 */
export function archCeiling(len, x, gap = 0) {
  const r = ARCH_R + gap;
  let top = -Infinity;
  for (const ax of archCentres(len)) {
    const dx = x - ax;
    if (Math.abs(dx) < r) top = Math.max(top, WHEEL_R + Math.sqrt(r * r - dx * dx));
  }
  return top;
}

// The x positions an outline is sampled at: the ends, the facets of each arch, and the exact points
// where an arch crosses the band's top and bottom, so a run of panel starts and stops on the curve
// rather than a facet short of it.
function archSamples(len, x0, x1, y0, y1, gap) {
  const r = ARCH_R + gap;
  const xs = [x0, x1];
  for (const ax of archCentres(len)) {
    for (let k = 0; k <= ARCH_STEPS; k++) xs.push(ax + r * Math.cos((Math.PI * k) / ARCH_STEPS));
    for (const y of [y0, y1]) {
      const h = y - WHEEL_R;
      if (Math.abs(h) < r) {
        const dx = Math.sqrt(r * r - h * h);
        xs.push(ax - dx, ax + dx);
      }
    }
  }
  const sorted = xs.filter((x) => x >= x0 && x <= x1).sort((a, b) => a - b);
  return sorted.filter((x, i) => i === 0 || x - sorted[i - 1] > 1e-6);
}

/**
 * The band `x0..x1` × `y0..y1` of a flank, in car-local x/y, split into the outlines that remain
 * once the arches are cut out of it (`below: false`) — or the outlines of what was cut
 * (`below: true`). Each outline is a list of Vector2, one per run between arches. The two answers
 * share their sample points exactly, so a panel and the liner under it meet on one curve.
 */
export function archOutlines(len, x0, x1, y0, y1, { gap = 0, below = false } = {}) {
  const xs = archSamples(len, x0, x1, y0, y1, gap);
  const lip = (x) => Math.min(y1, Math.max(y0, archCeiling(len, x, gap)));
  const runs = [];
  let run = null;
  for (let i = 0; i < xs.length - 1; i++) {
    const mid = lip((xs[i] + xs[i + 1]) / 2);
    const open = below ? mid > y0 + 1e-6 : mid < y1 - 1e-6;
    if (open && !run) runs.push(run = [i]);
    if (open) run[1] = i + 1;
    else run = null;
  }
  return runs.map(([a, b]) => {
    const edge = xs.slice(a, b + 1).map((x) => new THREE.Vector2(x, lip(x)));
    // Panel: along the arch-cut underside left to right, then back across the flat top. Liner: along
    // the flat sill left to right, then back over the arch.
    const flat = below ? y0 : y1;
    const outline = below
      ? [new THREE.Vector2(edge[0].x, flat), new THREE.Vector2(edge.at(-1).x, flat), ...edge.reverse()]
      : [...edge, new THREE.Vector2(edge.at(-1).x, flat), new THREE.Vector2(edge[0].x, flat)];
    return outline.filter((p, i) => p.distanceTo(outline[(i + 1) % outline.length]) > 1e-6);
  });
}

/**
 * An outline with its sharp convex corners swapped for arcs of `radius`, for a smooth body. Only
 * corners between two long edges: the arches' facets are short, and rounding the tip where an
 * arch meets the sill would open a notch the liner behind it does not fill.
 */
function filletOutline(outline, radius) {
  const n = outline.length;
  let area = 0;
  for (let i = 0; i < n; i++) area += outline[i].cross(outline[(i + 1) % n]);
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = outline[(i + n - 1) % n], v = outline[i], q = outline[(i + 1) % n];
    const e1 = v.clone().sub(p), e2 = q.clone().sub(v);
    const l1 = e1.length(), l2 = e2.length();
    const turn = Math.atan2(e1.cross(e2), e1.dot(e2));
    const convex = Math.sign(turn) === Math.sign(area);
    if (!convex || Math.abs(turn) < 0.6 || Math.min(l1, l2) < 2.5 * radius) { out.push(v); continue; }
    const theta = Math.PI - Math.abs(turn);               // the interior angle
    const t = radius / Math.tan(theta / 2);
    const d1 = e1.clone().negate().normalize(), d2 = e2.clone().normalize();
    const a = v.clone().addScaledVector(d1, t), b = v.clone().addScaledVector(d2, t);
    const centre = v.clone().addScaledVector(d1.clone().add(d2).normalize(), radius / Math.sin(theta / 2));
    const a0 = Math.atan2(a.y - centre.y, a.x - centre.x);
    let da = Math.atan2(b.y - centre.y, b.x - centre.x) - a0;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    const steps = 4;
    for (let k = 0; k <= steps; k++) {
      const ang = a0 + (da * k) / steps;
      out.push(new THREE.Vector2(centre.x + radius * Math.cos(ang), centre.y + radius * Math.sin(ang)));
    }
  }
  return out;
}

/**
 * Outlines from `archOutlines`, each extruded across car-local `z0..z1`, merged. Non-indexed.
 * `round`: a smooth body's (SMOOTH_BODY) — the outline's corners filleted by that radius and both
 * flank edges bevelled by `FLANK_ROUND`, inside the same `z0..z1`. The flank's is smaller because
 * the arches reach to within 0.13 of the body's top, and an outline shrunk further than that to
 * make room for the bevel turns inside out over each wheel.
 */
const FLANK_ROUND = 0.05;
export function extrudeOutlines(outlines, z0, z1, { round = 0 } = {}) {
  const bevel = round ? FLANK_ROUND : 0;
  const parts = outlines.map((outline) => {
    const solid = round
      ? new THREE.ExtrudeGeometry(new THREE.Shape(filletOutline(outline, round)), {
        depth: z1 - z0 - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
        bevelOffset: -bevel, bevelSegments: 3, curveSegments: 4,
      })
      : new THREE.ExtrudeGeometry(new THREE.Shape(outline), { depth: z1 - z0, bevelEnabled: false });
    solid.translate(0, 0, z0 + bevel);
    solid.deleteAttribute('uv');
    solid.clearGroups();
    return solid;
  });
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

// A traffic car's body has its edges rounded over (Tyler, 2027-01-02: "give the body just a little bit of
// roundness"): the deck into the flanks and the ends by EDGE_R, and the deck into the nose by NOSE_R. Two
// facets a curve under soft normals. EDGE_R stays under the 0.13 the arches leave below the body's top.
const EDGE_R = 0.11;
const NOSE_R = 0.2;
const CURVE = 2;

/** The triangles of a grid of points, wound to face away from `centre`: the shape is convex. Non-indexed. */
export function convexGrid(rows, centre) {
  const out = [];
  const [e1, e2, mid] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tri = (a, b, c) => {
    const n = e1.subVectors(b, a).cross(e2.subVectors(c, a));
    if (n.lengthSq() < 1e-12) return;
    mid.copy(a).add(b).add(c).divideScalar(3).sub(centre);
    for (const p of n.dot(mid) > 0 ? [a, b, c] : [a, c, b]) out.push(p.x, p.y, p.z);
  };
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < rows[i].length - 1; j++) {
      tri(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1]);
      tri(rows[i][j], rows[i + 1][j + 1], rows[i + 1][j]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  g.computeVertexNormals();
  return g;
}

/** The body panel with its edges rounded: the flanks with their arches, and one skin over the ends and the deck. */
function softPanel(len, width, y0, y1) {
  // Up the tail, over the deck and down the nose, `inset` inside the body's own outline.
  const over = (inset) => {
    const arc = Array.from({ length: CURVE + 1 }, (_, k) => {
      const a = (Math.PI / 2) * (k / CURVE);
      return [len / 2 - NOSE_R + (NOSE_R - inset) * Math.cos(a), y1 - NOSE_R + (NOSE_R - inset) * Math.sin(a)];
    });
    // An arch that runs out through the end takes the foot of it too: the liner closes that.
    const end = (s) => [[len / 2 - inset, Math.max(y0, archCeiling(len, (s * len) / 2))], ...arc].map(([x, y]) => [s * x, y]);
    return [...end(1), ...end(-1).reverse()];
  };
  const flank = over(EDGE_R).map(([x, y]) => new THREE.Vector2(x, y));
  const inner = len / 2 - EDGE_R;
  const outlines = archOutlines(len, -inner, inner, y0, y1 - EDGE_R).map((outline) => outline.flatMap((p) => {
    if (p.y < y1 - EDGE_R - 1e-6 || Math.abs(Math.abs(p.x) - inner) > 1e-6) return [p];
    return p.x > 0 ? flank.slice(1, CURVE + 2) : flank.slice(CURVE + 2, -1);
  }));
  const sides = extrudeOutlines(outlines, -width / 2, width / 2);
  const rows = [];
  for (const s of [1, -1]) {
    const half = Array.from({ length: CURVE + 1 }, (_, k) => {
      const a = (Math.PI / 2) * (k / CURVE);
      const z = s * (width / 2 - EDGE_R * (1 - Math.cos(a)));
      return over(EDGE_R * (1 - Math.sin(a))).map(([x, y]) => new THREE.Vector3(x, y, z));
    });
    rows.push(...(s > 0 ? half : half.reverse()));
  }
  const skin = convexGrid(rows, new THREE.Vector3(0, (y0 + y1) / 2, 0));
  const merged = mergeGeometries([sides, skin], false);
  sides.dispose();
  skin.dispose();
  return merged;
}

/**
 * A vehicle's lower body — the slab every car, truck chassis and the taxi rides on — `len` × `width`,
 * centred at `centreY` and `height` tall, with a wheel arch cut over each axle and the well's liner
 * behind it. Baked: the panel in `paint` on the paint finish, the liner `wheelWell` on the tyre's
 * matte one, which is dark enough that the fleet's instance tint leaves it dark.
 */
export function archedBodyGeometries(len, width, centreY, height, paint, { soft = false } = {}) {
  const y0 = centreY - height / 2;
  const y1 = centreY + height / 2;
  const panel = soft && !CAR_LOOK_CLASSIC ? softPanel(len, width, y0, y1) : extrudeOutlines(archOutlines(len, -len / 2, len / 2, y0, y1), -width / 2, width / 2,
    { round: SMOOTH_BODY ? BODY_ROUND : 0 });
  const back = Math.abs(wheelAnchors(len, width)[0].z) - WHEEL_W / 2 - WELL_BACK;
  const liner = extrudeOutlines(archOutlines(len, -len / 2, len / 2, y0, y1, { below: true }), -back, back);
  return [
    setFinish(soft && !CAR_LOOK_CLASSIC ? softenNormals(bakeColor(panel, paint), 50)
      : SMOOTH_BODY ? softenNormals(bakeColor(panel, paint)) : bakeColor(panel, paint), FINISH.PAINT),
    setFinish(bakeColor(liner, color('wheelWell')), FINISH.TYRE),
  ];
}
