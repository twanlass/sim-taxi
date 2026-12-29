import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import {
  CHASSIS_LIFT, archedBodyGeometries, wheelGeometries, extrudeOutlines,
} from './wheels.js';
import { LIGHT_Y } from './lights.js';

// The two rare classics in the ambient fleet: an open-top convertible and a 1980s VW T3 Westfalia
// camper. Both are body geometries and nothing else — they drive, queue, signal, crash and get
// arrested as the ordinary car they are in the sim (`car.model` in sim/traffic.js only decides which
// instanced mesh draws them). So both are built on the ordinary car's footprint, `len` × `width`,
// with its wheels, its arches and its sill, and every lamp pod, bumper and steered front wheel the
// fleet hangs off the body still lands where it does on a sedan.
//
// Car-local, like carGeometry(): +x is the nose, y is up, z is across. Taking `len`/`width` as
// arguments rather than importing CAR_LEN/CAR_W because sim/traffic.js imports this file — see the
// note at the top of geometry/wheels.js for why a constant cannot cross that cycle.

// The ordinary car's lower body: `0.78 + CHASSIS_LIFT` centre, 0.8 tall, so 0.70 .. 1.50.
const BODY_CENTRE = 0.78 + CHASSIS_LIFT;
const BODY_H = 0.8;
const BODY_TOP = BODY_CENTRE + BODY_H / 2;
// Trim that sits on a face stands this far proud of it, so no two faces share a plane (CLAUDE.md).
const PROUD = 0.015;

const box = (sx, sy, sz, x, y, z) => {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.translate(x, y, z);
  return g;
};
const paint = (g, name, finish = FINISH.PAINT) => setFinish(bakeColor(g, color(name)), finish);

/** Label a part for the model workshop's pin; `merge` keeps the label as a vertex range. */
const named = (label, g) => { g.userData.part = label; return g; };

function merge(parts) {
  const merged = mergeGeometries(parts, false);
  // Merging forgets which triangles came from which part, so a pinned click could only ever say
  // "unnamed mesh". The labelled parts' vertex ranges ride on the geometry for the workshop to read.
  let start = 0;
  const ranges = [];
  for (const p of parts) {
    const count = p.attributes.position.count;
    if (p.userData.part) ranges.push({ name: p.userData.part, start, count });
    start += count;
  }
  if (ranges.length) merged.userData.parts = ranges;
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * A long, low open two-seater-plus-two: the sedan's lower body with no cabin on it, a raked
 * windscreen in a chrome frame, the cockpit as a dark tub inside a raised beltline, two buckets and
 * a bench, and the soft top folded down behind them. White where it is paint, so the fleet's
 * instance colour tints it exactly as it does a sedan.
 *
 * At play zoom (1 unit ≈ 7.7px) the read is the *absence* of the dark glass box every other car
 * has: a bright car with a dark hollow in it and two pale seats.
 */
export function convertibleGeometry(len, width) {
  const white = new THREE.Color(1, 1, 1);
  const parts = [...archedBodyGeometries(len, width, BODY_CENTRE, BODY_H, white)];

  // The cockpit runs from just behind the windscreen to just ahead of the folded hood.
  const cockpitFront = len * 0.1;
  const cockpitBack = -len * 0.36;
  const cockpitW = width * 0.78;
  const cockpitMid = (cockpitFront + cockpitBack) / 2;
  const cockpitLen = cockpitFront - cockpitBack;

  // The beltline: a raised lip of door tops and rear deck round the cockpit, so the tub reads as
  // a hollow rather than as paint on a flat lid. Its bottom is buried 0.01 in the body.
  const LIP_H = 0.12;
  const lipY = BODY_TOP - 0.01 + LIP_H / 2;
  const side = (width - cockpitW) / 2;
  for (const sz of [-1, 1]) {
    parts.push(setFinish(bakeColor(
      box(cockpitLen + 0.3, LIP_H, side, cockpitMid, lipY, sz * (width - side) / 2), white), FINISH.PAINT));
  }
  // The folded soft top: a canvas roll on the rear deck behind the bench, its underside 0.01 into
  // the deck.
  const hood = new THREE.BoxGeometry(0.34, 0.2, cockpitW * 1.04);
  hood.translate(cockpitBack - 0.12, BODY_TOP + 0.09, 0);
  parts.push(paint(hood, 'convertibleHood', FINISH.TYRE));

  // The windscreen, raked 32° back: an open chrome frame, a top rail on two posts. Built upright at
  // the origin, tipped about its own foot (positive rotateZ takes +y toward -x, i.e. leans it back),
  // then stood on the cowl at the front of the cockpit. Tall enough that its top (y 2.09) clears the
  // driver's eyes (2.04, `convertibleInteriorGeometry`): over a 0.5 screen they sat above it, which
  // reads as someone peering over the glass rather than sitting behind it (Tyler, 2026-10-13).
  //
  // The pane is thin building glass now (above). Before it there was none: it was an opaque dark glass box, and the materials here have no see-through glass, so
  // on every car heading toward the camera (two of the four headings) it stood squarely between
  // the view and the driver: the car read as empty, and got reported as the driver having gone
  // missing again (Tyler, 2026-11-23). Through the frame the driver shows from every heading.
  const RAKE = 0.55;
  const SCREEN_H = 0.72;
  const screenW = width * 0.84;
  const POST = 0.07;
  const frame = [];
  for (const sz of [-1, 1]) {
    // Each post runs up into the rail and stops inside it, so their faces never share a plane.
    const post = new THREE.BoxGeometry(POST, SCREEN_H, POST);
    post.translate(0, SCREEN_H / 2, sz * (screenW - POST) / 2);
    frame.push(post);
  }
  const rail = new THREE.BoxGeometry(0.08, 0.06, screenW + 0.04);
  rail.translate(0, SCREEN_H, 0);
  frame.push(rail);
  // The pane (the workshop bench, 2026-11-28): building glazing, FINISH.WINDOW, so it wears the
  // façades' streaks. Thinner than the posts and rail and tucked 0.01 into them on every side, so no
  // face of it shares a plane with the frame. It is opaque like every pane here: see above.
  const pane = new THREE.BoxGeometry(0.03, SCREEN_H - 0.04, screenW - 2 * POST + 0.02);
  pane.translate(0, 0.02 + (SCREEN_H - 0.04) / 2, 0);
  frame.push(named('windscreen', paint(pane, 'window', FINISH.WINDOW)));
  for (const g of frame) {
    g.rotateZ(RAKE);
    g.translate(cockpitFront + 0.18, BODY_TOP - 0.02, 0);
    // Already finished (the pane's own); the frame's chrome is applied to the rest.
    parts.push(g.userData.part ? g : paint(g, 'hubcap', FINISH.METAL));
  }

  parts.push(...wheelGeometries(len, width));
  return merge(parts);
}

/**
 * The convertible's interior — the tub, the seats, the steering wheel — and its driver, sat in the
 * left front bucket with both hands on the wheel, in the same car-local frame as
 * `convertibleGeometry`. Without a roof the seats are in plain view, and a car visibly driving
 * itself reads as a bug (Tyler, 2026-10-13).
 *
 * Its own geometry rather than part of the body because the body is tinted per car by the fleet's
 * instance colour: tinted, the seats came out the car's own colour and the cockpit vanished into
 * the paint, and the driver would have gone red on a red car. sim/traffic.js draws this as a
 * second, untinted instanced mesh riding the body's matrix, so the leather is brown on every car.
 *
 * Low seats and a short torso, so the driver's eyes (y 2.04) sit under the windscreen's top
 * (2.09): the figure is geometry/person.js's at about half scale with the torso cut to 0.28.
 * Sunglasses, because it is a convertible.
 */
export function convertibleInteriorGeometry(len, width) {
  const cockpitFront = len * 0.1;
  const cockpitBack = -len * 0.36;
  const cockpitW = width * 0.78;
  const cockpitMid = (cockpitFront + cockpitBack) / 2;
  const cockpitLen = cockpitFront - cockpitBack;
  const seatZ = -cockpitW * 0.25;           // the left bucket — see the steering wheel below
  const seatTop = BODY_TOP + 0.09;          // the cushion's top
  const torsoX = len * -0.02 - 0.1;         // sat back against the seat back
  const TORSO_H = 0.28;
  const HEAD = 0.28;
  const parts = [];
  const bake = (g, hex) => bakeColor(g, new THREE.Color(hex));
  const paint = (g, name) => bake(g, PALETTE[name]);

  // The tub: dark, a hair above the body top and below the lip, so it is a floor seen over a sill.
  // 0.02 narrower than the gap between the lips, so its sides do not lie on their inner faces.
  parts.push(paint(box(cockpitLen, 0.04, cockpitW - 0.02, cockpitMid, BODY_TOP + 0.01, 0), 'convertibleTub'));

  // Seats. Fronts are two buckets with backs; the rear is one bench. Set low in the tub — cushion
  // tops at BODY_TOP + 0.09, backs to + 0.34 — so the driver sits down in the car.
  const seatW = cockpitW * 0.4;
  for (const sz of [-1, 1]) {
    const z = sz * cockpitW * 0.25;
    parts.push(paint(box(0.42, 0.1, seatW, len * -0.02, BODY_TOP + 0.04, z), 'convertibleSeat'));
    parts.push(paint(box(0.12, 0.3, seatW, len * -0.02 - 0.24, BODY_TOP + 0.19, z), 'convertibleSeat'));
  }
  parts.push(paint(box(0.38, 0.1, cockpitW * 0.9, len * -0.24, BODY_TOP + 0.04, 0), 'convertibleSeat'));
  parts.push(paint(box(0.12, 0.26, cockpitW * 0.9, len * -0.24 - 0.22, BODY_TOP + 0.17, 0), 'convertibleSeat'));
  // The driver's side, then. A steering wheel, as a dark plate tilted toward the driver. Left-hand drive, like the traffic —
  // and with +x forward and +y up the driver's left is -z (up × forward).
  const wheel = new THREE.BoxGeometry(0.04, 0.24, 0.26);
  wheel.rotateZ(0.5);
  wheel.translate(cockpitFront - 0.14, BODY_TOP + 0.24, seatZ);
  parts.push(paint(wheel, 'convertibleTub'));

  parts.push(bake(box(0.3, TORSO_H, 0.48, torsoX, seatTop + TORSO_H / 2, seatZ), PALETTE.convertibleShirt));
  const headY = seatTop + TORSO_H + HEAD / 2;
  parts.push(bake(box(HEAD, HEAD, HEAD, torsoX, headY, seatZ), PALETTE.convertibleSkin));
  parts.push(bake(box(HEAD + 0.03, 0.1, HEAD + 0.03, torsoX, headY + HEAD / 2, seatZ), PALETTE.convertibleHair));
  // The sunglasses: a band across the front of the face, proud of it.
  parts.push(bake(box(0.04, 0.07, HEAD + 0.02, torsoX + HEAD / 2 + 0.01, headY + 0.03, seatZ), PALETTE.convertibleShades));
  // Arms, shoulder to the wheel's rim (`cockpitFront - 0.14`, BODY_TOP + 0.24, above),
  // each a box laid along the line between the two and the shirt's colour.
  const shoulder = new THREE.Vector3(torsoX + 0.05, seatTop + TORSO_H - 0.06, 0);
  const hand = new THREE.Vector3(len * 0.1 - 0.2, BODY_TOP + 0.3, 0);
  const reach = hand.clone().sub(shoulder);
  for (const side of [-1, 1]) {
    const arm = new THREE.BoxGeometry(reach.length(), 0.11, 0.11);
    arm.rotateZ(Math.atan2(reach.y, reach.x));
    const mid = shoulder.clone().add(hand).multiplyScalar(0.5);
    arm.translate(mid.x, mid.y, seatZ + side * 0.17);
    parts.push(bake(arm, PALETTE.convertibleShirt));
  }
  return merge(parts);
}

/**
 * One ski, lying along x with its tip toward the tail of the van: `z` is its middle, `y` its base,
 * the face it slides on, and `up` which way it faces: 1 with its top to the sky, -1 upside down.
 * The tip curls that way.
 */
function skiGeometry(x0, x1, y, z, up) {
  const TIP = 0.42;        // how much of the tip end curls away from the base, and tapers
  const HEEL = 0.1;
  // Its cuts go where the shape bends: most in the curl, one long straight, one at the heel's taper.
  // Even cuts took three times the corners, in every slot of the instanced mesh.
  const cuts = [...[0, 1, 2, 3, 4, 5].map((k) => x0 + (TIP * k) / 5), x1 - HEEL, x1];
  const n = cuts.length - 1;
  const g = new THREE.BoxGeometry(n, SKI_H, SKI_W, n, 1, 1);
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
const SKI_W = 0.22;
const SKI_H = 0.05;

/**
 * The Westfalia's roof rack and the pair of skis on it (Tyler, 2026-12-28), standing on the pop-top
 * at `top`, which is `capW` across. Two plain grey metal crossbars on feet, and on each a black clamp
 * three quarters its width: a jaw under the skis and a jaw over them, joined at both ends. The skis
 * sit to the driver's side, sandwiched base to base with the tips to the back, so the two tips curl
 * apart, one up and one down behind the pop-top. They are over twice a real one's width for this roof: at play zoom a true one is under a pixel across.
 */
function skiRackGeometries(top, capW) {
  const parts = [];
  const BARS = [-1.0, 0.4];
  const footZ = capW / 2 - 0.09;
  const black = (label, g) => parts.push(named(label, paint(g, 'westfaliaTrim', FINISH.TYRE)));
  const bar = (label, g) => parts.push(named(label, paint(g, 'westfaliaRackBar')));
  // A box by its bottom and top above the roof. Each part runs 0.005 or more into the one it sits on, so no
  // two share a plane.
  const slab = (sx, y0, y1, sz, x, z) => box(sx, y1 - y0, sz, x, top + (y0 + y1) / 2, z);
  const GAP = 0.02;          // between the two bases, so the pair reads as two skis
  const BASE = 0.24;         // the middle of the sandwich
  const under = BASE - GAP / 2 - SKI_H;
  const over = BASE + GAP / 2 + SKI_H;
  const BAR_Z = capW - 0.06;
  const JAW_Z = BAR_Z * 0.75;
  const SKI_Z = -0.28;       // toward the driver, who sits at -z, and inside the clamp's end post
  for (const x of BARS) {
    bar('rack crossbar', slab(0.08, 0.07, 0.13, BAR_Z, x, 0));
    for (const sz of [-1, 1]) bar('rack foot', slab(0.13, -0.01, 0.1, 0.1, x, sz * footZ));
    black('ski clamp', slab(0.12, 0.12, under + 0.005, JAW_Z, x, 0));
    black('ski clamp', slab(0.12, over - 0.005, over + 0.05, JAW_Z, x, 0));
    for (const sz of [-1, 1]) {
      black('ski clamp', slab(0.1, under - 0.01, over + 0.01, 0.07, x, sz * (JAW_Z / 2 - 0.045)));
    }
  }
  for (const up of [-1, 1]) {
    const y = top + BASE + (up * GAP) / 2;
    parts.push(named('ski', softenNormals(paint(skiGeometry(-1.85, 0.95, y, SKI_Z, up), 'westfaliaSki'))));
    // The binding, on the ski's top: the lower ski's hangs between the two bars.
    black('ski binding', box(0.34, 0.08, SKI_W * 0.7, -0.32, y + up * (SKI_H + 0.035), SKI_Z));
  }
  return parts;
}

/**
 * The 1980s VW T3 (Vanagon) Westfalia camper, after its silhouette: a tall flat-sided box with the
 * wheels at its corners, a near-vertical nose with a big windscreen set high and a black grille band
 * with the roundel in it down low, three long side windows, and the closed pop-top cap sitting on a
 * flat roof. Two-tone, ivory over a coloured lower with a black rub strip on the split, baked —
 * the instance colour for this one is white (see `paint` in sim/traffic.js).
 *
 * Proportions off the real van (4.57 long, 1.85 wide, 1.96 tall) scaled into the fleet's chunky
 * footprint: the sedan is 2.07 tall on 3.4, against a real car's ~1.45 on 4.5, so the van gets the
 * same stretch — 0.70 sill to 2.55 roof, which keeps the T3's near-square cross-section on 1.7 of
 * width, plus 0.17 of pop-top, and a roof rack with a pair of skis on that.
 */
export const WESTFALIA_ROOF = 2.55;
export function westfaliaGeometry(len, width) {
  const nose = len / 2;
  const tail = -len / 2;
  // The two-tone split, at the bottom of the windows. The lower colour is the arched body grown up
  // to it, so the arches and their liners come for free.
  const SPLIT = 1.62;
  const lowerH = SPLIT - (BODY_CENTRE - BODY_H / 2);
  const parts = archedBodyGeometries(len, width, SPLIT - lowerH / 2, lowerH, color('westfaliaLower'));
  named('lower body', parts[0]);

  // The upper body, as a side profile extruded across the van: the nose rakes back 0.3 over its
  // height (the T3's front is ~12° off vertical) and the roof edges are chamfered.
  const ROOF = WESTFALIA_ROOF;
  const SCREEN_TOP_X = nose - 0.3;
  const profile = [
    new THREE.Vector2(tail, SPLIT),
    new THREE.Vector2(nose, SPLIT),
    new THREE.Vector2(SCREEN_TOP_X, ROOF - 0.06),
    new THREE.Vector2(SCREEN_TOP_X - 0.1, ROOF),
    new THREE.Vector2(tail + 0.08, ROOF),
    new THREE.Vector2(tail, ROOF - 0.08),
  ];
  parts.push(named('upper body', paint(extrudeOutlines([profile], -width / 2, width / 2), 'westfaliaUpper')));

  // The rub strip, black, on the split all the way round — it also covers the seam between the two
  // paints. Proud of every face it wraps.
  parts.push(named('rub strip', paint(box(len + 2 * PROUD, 0.08, width + 2 * PROUD, 0, SPLIT, 0), 'westfaliaTrim', FINISH.TYRE)));

  // Side windows: three long panes, proud of both flanks (one box straight through the van, whose
  // two side faces are the panes and whose ends are buried).
  const WIN_Y0 = 1.84;
  const WIN_Y1 = 2.38;
  const winY = (WIN_Y0 + WIN_Y1) / 2;
  const winH = WIN_Y1 - WIN_Y0;
  // The front pane stops 0.08 short of the raked nose face at the window's top edge, where the face
  // is furthest back; a fixed nose - 0.24 poked out through the windscreen once the rake grew.
  const frontPaneEnd = nose - ((WIN_Y1 - SPLIT) / (ROOF - 0.06 - SPLIT)) * (nose - SCREEN_TOP_X) - 0.08;
  for (const [x0, x1] of [[frontPaneEnd - 0.38, frontPaneEnd], [-0.42, frontPaneEnd - 0.5], [tail + 0.16, -0.54]]) {
    parts.push(named('side window', paint(box(x1 - x0, winH, width + 2 * PROUD, (x0 + x1) / 2, winY, 0), 'carGlass', FINISH.GLASS)));
  }

  // The windscreen, laid on the raked nose. The nose face runs from (nose, SPLIT) to
  // (SCREEN_TOP_X, ROOF - 0.06); the pane is centred on it between WIN_Y0 and its top, tilted to
  // match and standing half its own thickness proud.
  const faceRise = ROOF - 0.06 - SPLIT;
  const faceTilt = Math.atan2(nose - SCREEN_TOP_X, faceRise);
  const xOnFace = (y) => nose - ((y - SPLIT) / faceRise) * (nose - SCREEN_TOP_X);
  const screenY0 = WIN_Y0 - 0.06;
  const screenY1 = ROOF - 0.14;
  const screenLen = (screenY1 - screenY0) / Math.cos(faceTilt);
  const screen = new THREE.BoxGeometry(2 * PROUD, screenLen, width * 0.88);
  screen.rotateZ(faceTilt);
  const sy = (screenY0 + screenY1) / 2;
  screen.translate(xOnFace(sy), sy, 0);
  parts.push(named('windscreen', paint(screen, 'carGlass', FINISH.GLASS)));
  // The back window, on the flat tail.
  parts.push(named('rear window', paint(box(2 * PROUD, winH, width * 0.78, tail, winY, 0), 'carGlass', FINISH.GLASS)));

  // The front: just the VW roundel, chrome, on the nose. No grille band — it read as a slab
  // sticking out of the face.
  const roundel = new THREE.CylinderGeometry(0.15, 0.15, 4 * PROUD, 16);
  roundel.rotateZ(Math.PI / 2);
  roundel.translate(nose, LIGHT_Y + 0.4, 0);
  parts.push(named('front roundel', paint(roundel, 'hubcap', FINISH.METAL)));
  // The same roundel on the tail, below the back window. Cloned: `paint` bakes colour into the geometry.
  const tailRoundel = roundel.clone();
  tailRoundel.translate(tail - nose, 0, 0);
  parts.push(named('rear roundel', paint(tailRoundel, 'hubcap', FINISH.METAL)));

  // The pop-top, closed: a white fibreglass cap a little narrower than the roof, sloped at the
  // front, flat at the back where the Westfalia's hinge-up end is. Its underside is buried 0.01.
  const CAP_H = 0.17;
  const cap = [
    new THREE.Vector2(tail + 0.2, ROOF - 0.01),
    new THREE.Vector2(SCREEN_TOP_X - 0.2, ROOF - 0.01),
    new THREE.Vector2(SCREEN_TOP_X - 0.45, ROOF + CAP_H),
    new THREE.Vector2(tail + 0.2, ROOF + CAP_H),
  ];
  const capW = width * 0.86;
  parts.push(named('pop-top', paint(extrudeOutlines([cap], -capW / 2, capW / 2), 'westfaliaRoof')));
  parts.push(...skiRackGeometries(ROOF + CAP_H, capW));

  parts.push(...wheelGeometries(len, width));
  return merge(parts);
}
