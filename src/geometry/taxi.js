import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial, setFinish, FINISH, SMOOTH_BODY, bodyBox, softenNormals } from '../util/geo.js';
import { color } from '../palette.js';
import {
  CAR_SCALE,
  wheelGeometries, wheelGeometry, wheelAnchors, archedBodyGeometries, archOutlines, extrudeOutlines,
  WHEEL_R, ARCH_R, CHASSIS_LIFT, SILL_Y,
} from './wheels.js';
import {
  lightPodGeometry, brakeLightAnchors, turnSignalAnchors, turnSignalShapes, brakeLightMaterial,
  turnSignalMaterial, headlightAnchors,
} from './lights.js';
import { addGhostOutline, addGhostMask } from './ghostoutline.js';
import { createRoofSign, ROOF_SIGN } from './roofsign.js';
import { createSantaHat, santaHatOn, HAT_X } from './santahat.js';
import { mirrorParts, MIRRORS } from './mirrors.js';
import { chipPaint } from './taxiscratches.js';
import { trimParts, bullBarGeometry, motorGeometry, dressWheelGeometry, createChameleon } from './taxiparts.js';
import { SIDE_PIPE, STREET_DOOR_X, streetParts, STREET_LAMPS, MONSTER, monsterWheel, monsterFrame } from './streettaxi.js';
import { BEACON, BEACON_BESIDE, BEACON_ON_MOHAWK, beaconGeometry, beaconLeadGeometry, beaconLampGeometry, beaconLampMaterial } from './roofsiren.js';
import {
  GOOSE, ROOF_BACK, ROOF_FRONT, DISCO, DISCO_R, BY_SEAT, gooseBodyGeometry, gooseNeckGeometry, gooseHeadGeometry,
  gooseJawGeometry, discoPostGeometry, discoPlateGeometry, discoBallGeometry, HATS,
} from './rooftoys.js';
import { mirrorBallMaterial } from './mirrorball.js';
import { unlitMaterial } from '../util/geo.js';
import { JET, JET_FLAMES, jetFlameGeometry, jetGeometry, jetMountGeometry } from './jetengine.js';
import { SEAT, SEAT_COIL, seatBaseGeometry, seatGeometry, seatSpringGeometry, seatSqueeze } from './ejectorseat.js';
import { paintPipeGeometry, inkPipes } from './paintpipe.js';
import { spoilerGeometry } from './spoiler.js';
import { magnetGeometry, magnetMountGeometry, MAGNET_FOOT } from './magnet.js';
import { OIL, OIL_HINGE, OIL_TIP, oilRackGeometry, oilCanGeometry, oilStreamGeometry } from './oilcan.js';
import { flexTo } from './flex.js';
import { dogEarGeometry, dogIdle, dogTongueGeometry, EAR, earCurve, tongueCurve } from './dogears.js';
import { SKIS, taxiSkiRackGeometry } from './skirack.js';
import { bendCrest, crestGeometry, crestIdle } from './mohawk.js';
import { fezIdle, tasselCurve, tasselGeometry } from './fez.js';
import { bobblesGeometry, bobblesStill, swingBobbles } from './bobbles.js';
import {
  GLOVE, LEAVE, coilSqueeze, gloveSpringGeometry, gloveFistGeometry, glovePlateGeometry,
} from './boxingglove.js';
import { haloGeometry, HALO } from './halo.js';
import { bumperGeometry, bumperLength, BUMPER_D, BUMPER_H } from './bumpers.js';
import {
  BOOT_HINGE_X, HOOD_HINGE_X, HOOD_LEN, BODY_TOP, BOOT_LEN, LAMP_WIRE, LAMP_SIZE, lampSocket, lampHang,
  bumperHinge as hingeTo,
} from './damage.js';

// The player's taxi. Built as its own Group rather than an instance in the traffic InstancedMesh
// because it needs to be raycast against for picking, and because it wears things the ambient cars
// do not: a roof sign in the fare's colour, and a ghost outline for when it ducks behind a tower.
//
// Its parts carried an explicit renderOrder for a while, so the car would draw over the fare's timer
// ring — which lay flat on the road around it and drew with the depth test off. That ring is gone
// (the fare's clock floats above the roof now), and with it the whole ordering dance.

const CAR_LEN = 3.4;
const CAR_W = 1.7;

// The chequer stripe's band, on the shoulder: from just over the wheel arches' tops (ARCH_LIP clear
// of the lip, so the paint never lies on the curve) to 0.02 over the roofline. See the stripe itself.
const ARCH_LIP = 0.035;
const STRIPE_LOW = WHEEL_R + ARCH_R + ARCH_LIP;
const STRIPE_TOP = 1.18 + CHASSIS_LIFT + 0.02;
export const TAXI_SCALE = CAR_SCALE;

// `?taxiroof=classic` puts back the all-glass cabin; otherwise the roof is painted (see shellParts).
const CLASSIC_ROOF = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('taxiroof') === 'classic';
const TRIM = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('taxitrim') !== 'classic';
// The body the garage's close-up car is modelled on (geometry/streettaxi.js): a real bonnet and boot,
// a bowed cab, round chrome, and the garage's own bull bar, motor and wheels. `?taxibody=classic` is
// the box-built one everything below without `BODY` draws, on the same pivots, names and hinges.
const BODY = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('taxibody') === 'classic' ? null : streetParts();
// Where the painted roof starts, in car-local height before CHASSIS_LIFT: the glass runs from the
// body's top (1.15) up to here, and the roof from here to the cabin's top (1.75).
const ROOF_BASE = 1.62;
const ROOF_Y = BODY ? BODY.roofY + 0.012 : 1.75 + CHASSIS_LIFT;
export const TAXI_ROOF_Y = ROOF_Y;
// Which of the street body's three builds each bolt-on is drawn as. A part is one buy now, not three
// levels, so it gets the most dressed one: the bar with its hoop, side steps and lamps, the motor with
// its headers. The wheels stop at the second, whose metal is chrome; the third's is gold.
const LOOK = { bar: 3, motor: 3, wheel: 2 };

// The windscreen leans back: every unit of height up the cabin's front face sets it this far
// toward the tail (0.75 ≈ 37° off vertical). A sheer front read as a delivery van; a raked one reads
// as the car leaning into its own speed. Measured from the body's top (the screen's foot), so the
// cabin's front edge at the roof sits 0.45 back and the bonnet gains that much visible length.
export const SCREEN_RAKE = 0.75;
export const SCREEN_FOOT = 1.15 + CHASSIS_LIFT;
// The cabin's front face stands this far ahead of where the ambient cars' does (x = 0.65), so the
// cab is longer and the screen's foot lands just behind the front axle (x = 1.02) rather than well
// back of it; the tail stays put.
const CABIN_GROW = 0.25;
/** Where the roof sign stands along the car, on its own. */
const SIGN_HOME = BODY ? -0.12 : -0.2 + CABIN_GROW / 2;
const CABIN_FRONT_X = -0.2 + CAR_LEN * 0.25 + CABIN_GROW;

/** Lean the vertices of `geo` at or ahead of `fromX` back by SCREEN_RAKE per unit over the foot. */
function rakeBack(geo, fromX = -Infinity, round = 0) {
  // `round` is the box's edge radius under `?carbody=smooth` (bodyBox). A rounded box has vertices
  // in the band behind its front face too, and shearing the face alone would push it back through
  // them, so the shear ramps in across that band. A plain box has nothing in the band, so the
  // ramp changes nothing there.
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k);
    const w = round > 0
      ? THREE.MathUtils.clamp((x - (fromX - round)) / round, 0, 1)
      : (x >= fromX - 1e-6 ? 1 : 0);
    if (w > 0) pos.setX(k, x - w * SCREEN_RAKE * (pos.getY(k) - SCREEN_FOOT));
  }
  // A box keeps its own vertices per face, so recomputing gives the leaning face its true normal.
  geo.computeVertexNormals();
  return geo;
}

// The rear window leans the opposite way: its top edge sits this far toward the nose per unit of
// height, so cabin and roof read as a fastback taper to match the raked screen. Less than the
// screen's lean (0.5 against 0.75) so the roof keeps room for its chequer.
const BACK_RAKE = 0.5;

/** Lean the vertices of `geo` at or behind `fromX` forward by BACK_RAKE per unit over the foot. */
function rakeForward(geo, fromX = Infinity, round = 0) {
  const pos = geo.attributes.position;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k);
    const w = round > 0
      ? THREE.MathUtils.clamp(((fromX + round) - x) / round, 0, 1)
      : (x <= fromX + 1e-6 ? 1 : 0);
    if (w > 0) pos.setX(k, x + w * BACK_RAKE * (pos.getY(k) - SCREEN_FOOT));
  }
  geo.computeVertexNormals();
  return geo;
}

// World-space distance from the taxi origin back to the bumper — used by the tailpipe flame burst
// (main.js). Kept here rather than in flames.js so both offsets follow if the mesh ever resizes.
export const TAXI_TAILPIPE_BACK = (CAR_LEN / 2) * TAXI_SCALE;
export const TAXI_TAILPIPE_HEIGHT = 0.42 + CHASSIS_LIFT;
/** The same for the hot rod's side pipes: one this far out on each `side`, turned out by `splay` radians. See `sidePipes` in game/locoflame.js. */
export const TAXI_SIDE_PIPES = Object.freeze({
  back: -SIDE_PIPE.x * TAXI_SCALE, height: SIDE_PIPE.y * TAXI_SCALE, side: SIDE_PIPE.side * TAXI_SCALE,
  splay: SIDE_PIPE.splay,
});
/** The rocket engine's nozzle, the one thing fire comes out of with it on. `own`: it burns its own flame (game/jet.js), not the Loco plume. */
export const TAXI_ROCKET_PIPE = Object.freeze({ back: (JET.tail - JET.x) * TAXI_SCALE, height: JET.y * TAXI_SCALE, side: 0, splay: 0, own: true });

/**
 * World height of the rear deck — the top of the body, scaled.
 *
 * Exported because `game/parcels.js` launches the outbound box *from* it: a delivery is the load
 * leaving the car, and a flight that started at the taxi's XZ at pavement height starts under the
 * car's own sills, which reads as the box being posted out through the road rather than lifted off
 * the deck. Nothing rides here any more — see `setHighlight` below for where the load went — but the
 * height is still the point on the car a package is handled at.
 */
export const TAXI_DECK_Y = (1.18 + CHASSIS_LIFT) * TAXI_SCALE;

/** What the drift launch's barrel roll turns about, in world units over the road: roughly where
 *  the body's mass is (sim/traffic.js, `barrelRollAt`; game/locoflame.js swings the pipe with it). */
export const TAXI_ROLL_PIVOT = TAXI_DECK_Y / 2;

/** Where the taxi's own headlights shine from (game/citylights.js), car-local. */
export const taxiHeadlightAnchors = () => (BODY
  ? [-1, 1].map((s) => new THREE.Vector3(STREET_LAMPS.x - 0.03, STREET_LAMPS.y, s * STREET_LAMPS.z))
  : headlightAnchors(CAR_LEN, CAR_W));

/**
 * Where the rear tyres meet the road, in world units off the taxi's own origin: the axle sits
 * `TAXI_REAR_AXLE_BACK` behind it and each tread `TAXI_REAR_TRACK` out to its own side.
 *
 * Exported because the boost trail comes off the wheels now — one plume per rear tyre rather than
 * one off the centreline (see `kickDust` in main.js and in the lab). Read straight off the anchors
 * the wheels are *built* at and put through the group's scale, so resizing a wheel or rescaling the
 * car takes the dust with it. The hand-typed 1.2 / 1.04 the rubber stamps at are the reason to
 * derive these: the track number stopped matching the car the day WHEEL_W doubled, and nothing said so.
 */
const REAR_ANCHOR = wheelAnchors(CAR_LEN, CAR_W).find((anchor) => !anchor.front);
export const TAXI_REAR_AXLE_BACK = -REAR_ANCHOR.x * TAXI_SCALE;
export const TAXI_REAR_TRACK = Math.abs(REAR_ANCHOR.z) * TAXI_SCALE;

/**
 * The same pair for the front tyres, and they exist for the brake.
 *
 * Everything else that marks the road comes off the driven wheels — the launch chirp, the rubber
 * through a boosted corner, the overtake's two lane changes — so the rear anchors were all anything
 * needed. Standing on the brake locks all four, and a skid that leaves two streaks reads as the car
 * still being under power; four is what says the wheels have stopped turning.
 */
const FRONT_ANCHOR = wheelAnchors(CAR_LEN, CAR_W).find((anchor) => anchor.front);
export const TAXI_FRONT_AXLE_FWD = FRONT_ANCHOR.x * TAXI_SCALE;
export const TAXI_FRONT_TRACK = Math.abs(FRONT_ANCHOR.z) * TAXI_SCALE;

// The lids' thickness: the boot lid and the bonnet are 0.06 boxes standing on the body's top plane.
const LID_T = 0.06;

// The chequer down the middle of the bonnet, the roof and the boot lid, two cells wide. Square
// cells (DECK_CELL) so the chequer stays a chequer at any angle; the bonnet's run starts a cell clear
// of the windscreen's foot (x = 0.65) and the boot's of the tail (-1.7), and each is whole cells so
// no cell is cut short at the bumper. The plates sit DECK_LIFT over the body's top plane so they
// never share it (coplanar shimmer).
const DECK_CELL = 0.24;
const DECK_LIFT = 0.012;
const DECK_PLATE = 0.024;
const DECK_BONNET = { from: 0.97, rows: 3 }; // working forward from the screen
const DECK_BOOT = { from: -1.05 - 0.07, rows: 2, back: true }; // working back from the cabin
// The roof's flat top runs -0.78 to 0.48 (its front edge leans back 0.45 over the rake, its back
// edge forward 0.3 over BACK_RAKE), so five cells fit from just inside the front edge.
const DECK_ROOF = { from: 0.45, rows: 5, back: true, top: 1.75 + CHASSIS_LIFT };

/**
 * One run of chequer plates in car-local space, standing on `top` (the body's top plane unless the
 * run says otherwise). `finish` false leaves off `aFinish`, for merging into a lid whose geometry
 * carries none.
 */
function deckChequer({ from, rows, back, top = BODY_TOP }, finish = true) {
  const plates = [];
  for (let row = 0; row < rows; row++) {
    for (const col of [0, 1]) {
      const plate = new THREE.BoxGeometry(DECK_CELL, DECK_PLATE, DECK_CELL);
      const x = from + (back ? -1 : 1) * (row + 0.5) * DECK_CELL;
      plate.translate(x, top + DECK_LIFT, (col - 0.5) * DECK_CELL);
      const painted = bakeColor(plate, color((row + col) % 2 === 0 ? 'taxiTrim' : 'taxiSign'));
      plates.push(finish ? setFinish(painted, FINISH.PAINT) : painted);
    }
  }
  return plates;
}

/**
 * The run's plates moved onto a lid hinged at (hingeX, BODY_TOP): the same cells, now standing on
 * the lid's own top face (`LID_T` over the hinge) instead of on the body's, so a lid swung open
 * carries its chequer up with it.
 */
function lidChequer(run, hingeX) {
  return deckChequer(run, false).map((g) => g.translate(-hingeX, LID_T - BODY_TOP, 0));
}

/**
 * The parts the taxi's shell merges: body, cabin, chequer stripe and the rear wheels. Shared with
 * `taxiSignGeometry`, so the sign on the depot's roof is this car and cannot drift from it.
 */
function shellParts({ lids = true } = {}) {
  const parts = [];

  // Proportions match the ambient cars so the taxi reads as the same class of vehicle.
  // Arched over each axle so the steered pair has a well to turn in (see archedBodyGeometries).
  parts.push(...archedBodyGeometries(CAR_LEN, CAR_W, 0.78 + CHASSIS_LIFT, 0.8, color('taxiBody')));

  if (CLASSIC_ROOF) {
    const cabin = new THREE.BoxGeometry(CAR_LEN * 0.5, 0.6, CAR_W * 0.86);
    cabin.translate(-0.2, 1.45 + CHASSIS_LIFT, 0);
    rakeBack(cabin, -0.2 + CAR_LEN * 0.25);
    parts.push(setFinish(bakeColor(cabin, color('carGlass')), FINISH.GLASS));
  } else {
    // A yellow roof over a band of dark windows. The camera looks down on the car, so the roof is
    // most of what it sees of it; while the whole cabin was one glass box, the empty taxi read
    // from above as dark glass and an unlit sign with yellow trim, and got lost among the traffic
    // on a busy frame. The cabin keeps its old top (1.75), so the roof sign and the broken
    // windscreen's plates still sit where they did; the roof overhangs the glass a hair each way
    // so it reads as a lid rather than a stripe.
    const soft = (g) => (SMOOTH_BODY ? softenNormals(g) : g);
    const glass = bodyBox(CAR_LEN * 0.5 + CABIN_GROW, ROOF_BASE - 1.15, CAR_W * 0.86, 0.1);
    glass.translate(-0.2 + CABIN_GROW / 2, (1.15 + ROOF_BASE) / 2 + CHASSIS_LIFT, 0);
    rakeBack(glass, CABIN_FRONT_X, 0.1);
    rakeForward(glass, -0.2 - CAR_LEN * 0.25, 0.1);
    parts.push(setFinish(soft(bakeColor(glass, color('carGlass'))), FINISH.GLASS));
    // The roof's front edge carries the same lean on, so glass and lid read as one sloped face.
    const roof = bodyBox(CAR_LEN * 0.5 + CABIN_GROW + 0.06, 1.75 - ROOF_BASE, CAR_W * 0.86 + 0.06, 0.06);
    roof.translate(-0.2 + CABIN_GROW / 2, (ROOF_BASE + 1.75) / 2 + CHASSIS_LIFT, 0);
    rakeBack(roof, CABIN_FRONT_X + 0.03, 0.06);
    rakeForward(roof, -0.2 - CAR_LEN * 0.25 - 0.03, 0.06);
    parts.push(setFinish(soft(bakeColor(roof, color('taxiBody'))), FINISH.PAINT));
    // A chrome divider across each side window, splitting front glass from back. It stands just
    // proud of the glass (0.012 clear) and runs foot to roof so it reads as a pillar, not a stripe.
    const pillarH = ROOF_BASE - 1.15;
    for (const side of [-1, 1]) {
      const pillar = new THREE.BoxGeometry(0.09, pillarH, 0.04);
      pillar.translate(-0.27, (1.15 + ROOF_BASE) / 2 + CHASSIS_LIFT, side * (CAR_W * 0.43 + 0.012));
      parts.push(setFinish(bakeColor(pillar, color('bumperChrome')), FINISH.METAL));
    }
  }



  // Chequer stripe along each flank — the one piece of livery that says "taxi" from the side, the
  // way the roof sign says it from above.
  //
  // Six cells rather than a real two-row chequerboard, and that is a zoom decision, not a stylistic
  // one. The band is ~0.15 tall, which through TAXI_SCALE is under 2px at play zoom (1 unit ≈ 7.7px),
  // so splitting it into two rows would ask for a 1px row and get mush. One row of alternating cells
  // reads as chequer at this size; a chequerboard reads as a grey smear.
  //
  // It rides the shoulder, between the wheel arches' tops and the roofline, and that is the arches'
  // doing. It sat at the waist (0.22 tall, centred 0.82 up) while the flank was a plain box; the arches
  // reach to 1.34 over wheels this big, and cut at the waist the band kept about two of its six cells,
  // in the middle of the car. Up here it runs the full length uncut. It wraps 0.02 over the roofline
  // rather than stopping under it, which both keeps its top face off the body's top plane and gives
  // it a sliver of top face the camera looks down on, buying back some of the height it lost.
  //
  // The app icon is rendered from this mesh (tools/icon/), so it wears the same six. At CAR_LEN * 0.82 that puts a cell at ~0.55 world
  // units ≈ 4px — the finest pitch that survives. Twelve cells (square ones, matching the band's
  // own height) measure ~2px each and alias into a flicker as the car turns.
  // The flank stripe is off for now: the chequer lives on the bonnet and boot lid instead (below).
  // Both colours are painted rather than letting the light cells fall through to the body, since a
  // yellow-and-black band is a hazard stripe, not a taxi; the white is `taxiSign`.

  // The same two colours down the middle of the bonnet, the boot lid and the roof (deckChequer).
  // The bonnet's and the boot's runs are left out of the live taxi's shell (`lids: false`): they
  // ride meshes of their own there, so a wreck that swings a lid open can take them with it.
  parts.push(...deckChequer(DECK_ROOF));
  if (lids) parts.push(...deckChequer(DECK_BONNET), ...deckChequer(DECK_BOOT));

  // A grill in the middle of the nose: a dark recess with three chrome bars across it. Kept to the
  // middle (0.7 wide against the headlights' centres 0.66 off the centreline, edge at ~0.53) so the
  // lamps and indicators keep the corners. Stands 0.03 proud of the nose face, bars 0.015 more.
  const GRILL_W = 0.7;
  const GRILL_H = 0.22;
  const GRILL_Y = BODY_TOP - 0.2;
  const grill = new THREE.BoxGeometry(0.03, GRILL_H, GRILL_W);
  grill.translate(CAR_LEN / 2 + 0.015, GRILL_Y, 0);
  parts.push(setFinish(bakeColor(grill, color('carGlass')), FINISH.GLASS));
  for (const dy of [-0.07, 0, 0.07]) {
    const bar = new THREE.BoxGeometry(0.03, 0.03, GRILL_W - 0.1);
    bar.translate(CAR_LEN / 2 + 0.03, GRILL_Y + dy, 0);
    parts.push(setFinish(bakeColor(bar, color('bumperChrome')), FINISH.METAL));
  }

  if (TRIM) parts.push(...trimParts(CAR_LEN, CAR_W, wheelAnchors(CAR_LEN, CAR_W), ARCH_R));

  // Rear wheels only — the fronts steer, so they hang off the group as their own meshes below.
  parts.push(...wheelGeometries(CAR_LEN, CAR_W));
  return parts;
}

/**
 * The whole taxi as one static geometry, in car-local space at unit scale (+x the nose, origin on
 * the road): the shell, all four wheels and both bumpers. For the sign on the
 * depot's roof (city/garage.js), which wants the car's silhouette and none of what makes the live
 * one the player's — no ghost outline, no pick volume, no damage, no lamps.
 */
export function taxiSignGeometry() {
  if (BODY) {
    const parts = [BODY.shell(), BODY.lid(1), BODY.lid(-1), BODY.bumper(1), BODY.bumper(-1), BODY.mirror(1), BODY.mirror(-1),
      ...[-1, 1].flatMap((x) => [-1, 1].map((s) => BODY.wheel(0, s).translate(x * BODY.axle, BODY.wheelR(0), s * BODY.wheelZ)))];
    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    return merged;
  }
  const parts = shellParts();
  for (const anchor of wheelAnchors(CAR_LEN, CAR_W).filter((a) => a.front)) {
    parts.push(wheelGeometry().translate(anchor.x, anchor.y, anchor.z));
  }
  parts.push(bumperGeometry(CAR_LEN, CAR_W, 1), bumperGeometry(CAR_LEN, CAR_W, -1));
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Put a part away, or bring it back: a zero scale **and** `visible`.
 *
 * Everything on this car that comes and goes — the damage, the rear door, a dark light pod — was
 * hidden by scale alone, and three cannot tell a zero-scale mesh from a live one: it culls by a
 * bounding sphere, a zero scale shrinks that to a point, and a point inside the frustum is drawn. So
 * every hidden part still cost a full draw in the main pass, and again in the shadow and AO passes
 * for the ones that cast — along with the ghost mask and rim hanging off each of them. `?perf`'s
 * census counted **79** main-pass draws for one undamaged taxi in view, **52** of them for parts
 * scaled to nothing (2026-11-22). `visible` stops three at the part and everything under it.
 *
 * The scale stays as well as the flag, because it is what the rest of this file and the probe read
 * as "out": `setLights` multiplies a level into it, and a pod brought back by `visible` alone would
 * flash at full size for the frame before its level arrived. Nothing is lost to the boot-time
 * traversals the parts were built up front for (`markOccluder`, the outlines): those walk with
 * `traverse`, which does not look at `visible`. And the warm-up shows every hidden object before it
 * draws (`warmFirstDraws`), so no program waits for the first crash to link.
 */
function setShown(part, on) {
  part.scale.setScalar(on ? 1 : 0);
  part.visible = on;
}

export function createTaxiMesh() {
  const group = new THREE.Group();
  group.name = 'taxi';

  // The new body's stock rear wheels go last, so a set of the garage's can be put on by drawing the
  // shell up to them (`stockRears`): two more meshes would be two more draws in every pass.
  const parts = BODY
    ? [BODY.shell(), ...[1, -1].map((s) => BODY.wheel(0, s).translate(-BODY.axle, BODY.wheelR(0), s * BODY.wheelZ))]
    : shellParts({ lids: false });
  const merged = mergeGeometries(parts, false);
  const bodyCount = parts[0].attributes.position.count;
  parts.forEach((p) => p.dispose());
  merged.userData.bodyCount = BODY ? bodyCount : null;   // for the native kit (tools/rrsc.mjs), which folds the rears away itself
  const stockRears = (on) => { if (BODY) merged.setDrawRange(0, on ? Infinity : bodyCount); };

  // Glossy paint, like the fleet's (sim/traffic.js) — a touch more coat, it is the hero car.
  const shell = new THREE.Mesh(merged, BODY
    ? propMaterial({ smooth: true, gloss: BODY.gloss() })
    : propMaterial({ gloss: { geometry: merged, floor: SILL_Y, amount: 1.33 } }));
  shell.castShadow = true;
  // ...and receives, like every ambient car — see the note over the traffic meshes in
  // sim/traffic.js for what that costs and why it is not behind a flag.
  shell.receiveShadow = true;
  // Marks this subtree as the taxi for the picker, which raycasts recursively.
  shell.userData.pickable = 'taxi';
  // Named for the native port's kit (tools/kit.mjs), which poses the taxi's parts by name.
  shell.name = 'taxi-shell';
  group.add(shell);

  // Traced outline shown only where the car is hidden behind other geometry, so the player can
  // always see where their taxi is. Every opaque part of the car wears one — shell, roof sign
  // and both steered wheels below. Not for their silhouettes alone: any taxi part left out of the
  // stencil mask counts as an *occluder* of the rim behind it, and the wheels being skipped at
  // first painted a yellow streak along the rocker panel of a fully visible car.
  addGhostOutline(shell);

  // The chrome bumpers, one mesh per end rather than merged into the shell, so a bumper knocked
  // loose (`setBumper` in buildDamage) leaves the end it came off bare instead of wearing two. On
  // the shell's own material: same object space, same program. Masked, not rimmed — a 0.2 bar is
  // too thin to carry a hull and sits inside the shell's (see addGhostMask).
  const bumpers = new Map([1, -1].map((end) => {
    const bumper = new THREE.Mesh(BODY ? BODY.bumper(end) : bumperGeometry(CAR_LEN, CAR_W, end), shell.material);
    bumper.castShadow = true;
    bumper.receiveShadow = true;
    bumper.userData.pickable = 'taxi';
    bumper.name = end > 0 ? 'taxi-bumper-front' : 'taxi-bumper-rear';
    addGhostMask(bumper);
    group.add(bumper);
    return [end, bumper];
  }));

  // Wing mirrors (geometry/mirrors.js), one mesh a side rather than merged into the shell, so a hit
  // on the flank can snap one off (`setMirror` in buildDamage). Just behind the windscreen's foot,
  // which the rake has carried back by about 0.15 at the housing's height. On the shell's material.
  const mirrors = new Map(MIRRORS ? [1, -1].map((side) => {
    const parts = BODY ? [BODY.mirror(side)] : mirrorParts({
      x: CABIN_FRONT_X - 0.22, top: BODY_TOP, flank: CAR_W / 2, glass: CAR_W * 0.43, side,
      paint: color('taxiBody'),
    });
    const mirror = new THREE.Mesh(mergeGeometries(parts, false), shell.material);
    parts.forEach((p) => p.dispose());
    // Receives but does not cast: a housing this size throws a shadow of a pixel or two, on the
    // flank or inside the car's own, and casting it was a draw a frame in the 2048² shadow pass.
    mirror.castShadow = false;
    mirror.receiveShadow = true;
    mirror.userData.pickable = 'taxi';
    mirror.name = side > 0 ? 'taxi-mirror-right' : 'taxi-mirror-left';
    addGhostMask(mirror);
    group.add(mirror);
    return [side, mirror];
  }) : []);

  // Steered front wheels. One shared material, one mesh each, pivoting about their own hubs — the
  // group's transform carries them along, so nothing here has to know where the taxi is.
  const steeredGeometry = BODY ? null : wheelGeometry();
  const wheelMaterial = BODY ? shell.material : propMaterial({ gloss: { geometry: steeredGeometry } });
  const steered = wheelAnchors(CAR_LEN, CAR_W)
    .filter((anchor) => anchor.front)
    .map((anchor) => {
      const side = Math.sign(anchor.z);
      const wheel = new THREE.Mesh(steeredGeometry ?? BODY.wheel(0, side), wheelMaterial);
      if (BODY) wheel.position.set(BODY.axle, BODY.wheelR(0), side * BODY.wheelZ);
      else wheel.position.set(anchor.x, anchor.y, anchor.z);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      wheel.userData.pickable = 'taxi';
    wheel.name = `taxi-wheel-${anchor.z > 0 ? 'right' : 'left'}`;
      // Small rim to match the part — and being in the mask is what stops the wheel occluding
      // the shell's rim (see the note above addGhostOutline(shell)). Children of the wheel, so
      // the ghost steers with it.
      addGhostOutline(wheel, { rim: 0.12 });
      group.add(wheel);
      return wheel;
    });

  // There is no selection indicator under the car any more. It was a yellow pool marking the
  // taxi as selected — but the taxi is permanently selected and there is only one of it, so the
  // pool was labelling something that was never in question, and it sat directly under the route
  // band in the same yellow, which read as the band leaking out around the car.

  // A generous invisible hit volume. The taxi is only a few units long on a fixed camera that
  // shows the whole city, so picking the visible mesh alone is a frustratingly small target.
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(5.5, 4, 5.5),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  hit.position.y = 1.4 + CHASSIS_LIFT;
  hit.userData.pickable = 'taxi';
  hit.name = 'taxi-hit';
  group.add(hit);

  // The roof sign (geometry/roofsign.js): lit while the taxi is free and gone while a rider is
  // aboard — it pops up out of the roof as it lights and pops out (flip, shrink, fade) as it goes out. `?roofsign=classic` leaves it off
  // the car, as it was after it first came off at the workshop bench (see that file for why it came
  // back and what it does differently this time).
  //
  // At the holidays (`setSantaHat`) an oversized Santa hat takes the roof, and the sign comes off for it
  // as it does for any hat (`dressRoof`).
  const hat = santaHatOn() ? createSantaHat({ x: HAT_X, y: ROOF_Y }) : null;
  if (hat) {
    group.add(hat.anchor);
    for (const mesh of hat.meshes) mesh.userData.pickable = 'taxi';
  }
  const sign = ROOF_SIGN ? createRoofSign({ x: SIGN_HOME, y: ROOF_Y }) : null;
  if (sign) {
    sign.anchor.visible = !hat;
    group.add(sign.anchor);
    for (const part of sign.parts) part.userData.pickable = 'taxi';
  }

  // **No parcel on the rear deck.** There was one — a `PARCEL_DECK_SCALE` box behind the cabin, shown
  // while a package was aboard — and it was the honest answer to "does the car have one" at a size
  // nobody could read it at: about **four pixels** at play zoom, on the object the player is steering
  // rather than looking at. The courier load is stated in the HUD instead (game/cargochip.js), which
  // is where the collected box now flies, and it is stated there at 42px.
  //
  // Two things followed from taking it off, and both are the point rather than a side effect. The car
  // says exactly one thing about what it is carrying — the roof sign, for a rider — so "am I couriering"
  // is asked of the corner rather than of a lump on the roofline that could be either. And the pickup
  // stopped being a hand-off *into a mesh*: the box no longer has to arrive somewhere on this car, so it
  // can travel from the kerb to the readout in one unbroken move.

  // Brake lights and turn signals — same geometry and materials sim/traffic.js builds its
  // InstancedMeshes from (see geometry/lights.js), just as ordinary Meshes here since the taxi is
  // one car, not a fleet. "On"/"off" is the mesh's own scale, same as an ambient car's instance —
  // see the note in traffic.js by BRAKE_LIGHT_RISE for why scale rather than a colour or opacity
  // write. Scaled to 0 rather than left out of the group entirely so setLights() below never has
  // to add or remove children.
  //
  // **One Mesh per pod, not per pair**, because that scale is about the mesh's own origin: a pair
  // merged into one geometry carries each pod's offset in its vertices, and scaling it down slides
  // both pods forward along the car and down toward the road instead of dimming them where they
  // are. Hanging each pod at its own anchor makes the anchor the pivot. See lightPodGeometry() for
  // the measurements, and note the taxi's are the *largest* in the game — TAXI_SCALE is on the
  // group above these.
  const podPair = (anchors, material, shapes = null) => anchors.map((anchor, n) => {
    // A material each rather than one shared across the pair, matching the one-material-per-mesh
    // habit the rest of this file and `propMaterial()` keep — and `markEmissive` (game/bloom.js)
    // derives a bloom material per *mesh* off the live one, so a shared live material would have
    // two meshes deriving from it.
    const pod = new THREE.Mesh(lightPodGeometry(), material());
    pod.position.copy(anchor);
    // The pod's shape as a scale, multiplied into its level by setLights() — see turnSignalShapes().
    pod.userData.shape = shapes ? shapes[n] : new THREE.Vector3(1, 1, 1);
    return pod;
  });
  // On the new body they light its own lamps: the round red ones, and the indicators under the headlights.
  const tail = (side) => new THREE.Vector3(-STREET_LAMPS.x + 0.036, STREET_LAMPS.y, side * STREET_LAMPS.z);
  const tailShape = new THREE.Vector3(1, 0.76, 0.76);
  const signals = (side) => (BODY
    ? [new THREE.Vector3(STREET_LAMPS.x - 0.076, STREET_LAMPS.turnY, side * STREET_LAMPS.turnZ), tail(side)]
    : turnSignalAnchors(CAR_LEN, CAR_W, side));
  const signalShapes = () => (BODY ? [new THREE.Vector3(1, 0.5, 0.5), tailShape] : turnSignalShapes());
  const brakeLights = podPair(BODY ? [tail(-1), tail(1)] : brakeLightAnchors(CAR_LEN, CAR_W), brakeLightMaterial,
    BODY ? [tailShape, tailShape] : null);
  const turnLeftLight = podPair(signals(-1), turnSignalMaterial, signalShapes());
  const turnRightLight = podPair(signals(1), turnSignalMaterial, signalShapes());
  const lightPods = [...brakeLights, ...turnLeftLight, ...turnRightLight];
  brakeLights.forEach((pod, n) => { pod.name = `taxi-brake-${n}`; });
  turnLeftLight.forEach((pod, n) => { pod.name = `taxi-turn-left-${n}`; });
  turnRightLight.forEach((pod, n) => { pod.name = `taxi-turn-right-${n}`; });
  for (const light of lightPods) {
    setShown(light, false);
    light.userData.pickable = 'taxi';
    group.add(light);
    // Smaller than the sign's: these pods are thinner still, and the mask/rim inherit whatever
    // scale setLights() puts on the light itself, so a dark pod traces no rim at all.
    addGhostOutline(light, { rim: 0.08 });
  }

  const fitted = { bar: 0, engine: 0, jet: 0, tyres: 0, monster: 0, cham: 0, glove: 0, magnet: 0, oil: 0, eject: 0, spoiler: 0, goose: 0, disco: 0, skis: 0, siren: 0, paint: 0, sombrero: 0, beanie: 0, cowboy: 0, dog: 0, mohawk: 0, fez: 0, burger: 0, life: 0 };
  const damage = buildDamage(group, lightPods, bumpers, shell.material, mirrors, fitted);
  const door = buildDoors(group, shell.material);
  const upgrades = buildUpgrades({ group, shell, steered, bumpers, mirrors, damage, fitted, stockRears, sign, hat, doors: door.panels });

  // Slightly oversized against ambient traffic. The player has to find this car at a glance in a
  // street full of identically shaped vehicles.
  group.scale.setScalar(TAXI_SCALE);
  group.rotation.order = 'YXZ';   // so roll applies about the car's own long axis

  /** A rider aboard or not: the roof sign hops over to say so. `instant` snaps it (a run reset). */
  const setOccupied = (occupied, { instant = false } = {}) => sign?.setOccupied(occupied, instant);

  /**
   * Light the whole car, 0..1 — the flourish that says a courier box has been accepted
   * (game/parcels.js). Driven from `main.js` off the select pop's own envelope, so an accepted package
   * reads as the same *kind* of acknowledgement a tapped rider gets.
   *
   * A white emissive lift rather than a tint, for the reason every other highlight here is one: hue on
   * this car means the taxi, and a flash may not repaint it. Every opaque part takes the lift together
   * — shell, both steered wheels and the roof sign — because a car whose body lit while its wheels
   * stayed dark reads as the paint changing rather than as the car reacting. (It was five parts while
   * a box rode the deck. The box is in the HUD now; the flourish is unchanged in what it means.)
   *
   * 0.32 rather than the rider figure's measured 0.3: the taxi's yellow is already the brightest thing
   * on the road, so it has less headroom before the chequer stripe washes into the body, and the lift
   * has to be visible against a car that is *moving* at the moment it fires.
   *
   * The stripe's white cells clip at this lift, and that is fine rather than merely tolerated: the roof
   * sign is the same `taxiSign` off-white and has taken the same lift since the flourish existed. What
   * still reads through the flash is the *dark* cells, which have the whole of the lift to climb — so
   * the chequer stays legible as chequer while the car is lit, which is the thing the headroom argument
   * above is actually protecting.
   */
  const HIGHLIGHT = 0.32;
  // The mirrors share the shell's material; the hat at the holidays lifts with the car it sits on.
  const litParts = [shell, ...steered, ...(hat?.meshes ?? [])];
  const setHighlight = (amount) => {
    const lift = HIGHLIGHT * amount;
    for (const part of litParts) part.material.emissive.setScalar(lift);
  };

  /** Front-wheel lock, in radians. Both wheels take the same angle — at this zoom the Ackermann
   * difference between inner and outer is well under a pixel. */
  const setSteer = (angle) => {
    for (const wheel of steered) wheel.rotation.y = angle;
  };

  /**
   * Brake and turn-signal brightness, 0..1 each — straight off the same car object's own
   * brakeLevel/turnLeftLevel/turnRightLevel sim/traffic.js already computes every frame for every
   * car, taxi included, since the taxi is just another entry in the `cars` array physics runs over.
   */
  const setLights = (brakeLevel, turnLeftLevel, turnRightLevel) => {
    // A dark pod is put away rather than drawn at nothing (see setShown).
    const level = (pod, amount) => {
      pod.scale.copy(pod.userData.shape).multiplyScalar(amount);
      pod.visible = amount > 0;
    };
    for (const pod of brakeLights) level(pod, brakeLevel);
    for (const pod of turnLeftLight) level(pod, turnLeftLevel);
    for (const pod of turnRightLight) level(pod, turnRightLevel);
  };

  return {
    group,
    damage,
    /** Bolt on what the garage sold: `{ bar, engine, jet, tyres, monster, cham, glove, magnet, oil, eject, spoiler, goose, disco, skis, siren, paint, sombrero, beanie, cowboy, dog, mohawk, fez, burger, life }`, a level each (game/upgrades.js). */
    setParts: upgrades.set,
    /** A part's own Object3D by its id, for the garage's bolt-on animation; null for one with no mesh. */
    partMesh: upgrades.partMesh,
    /** How far out the boxing glove is, 0 at rest to 1 at full stretch, -1 put away (game/streetparts.js). */
    setGlove: upgrades.setGlove,
    /** The ejector seat on its spring, and the frame a rider in it is posed off (game/ejector.js). */
    setSeat: upgrades.setSeat,
    seatFrame: upgrades.seatFrame,
    /** The rocket engine: `frame` is what it shakes in, `flames` its fire, a mesh for each silhouette (game/jet.js). */
    jet: upgrades.jet,
    /** What is bolted to the trunk lid, and whether it has come off it (game/partloss.js). */
    trunkLoad: upgrades.trunkLoad,
    setTrunkLoose: upgrades.setTrunkLoose,
    /** The rider magnet's own frame, and how it stands in it (game/magnet.js). */
    magnetFrame: upgrades.magnetFrame,
    rockMagnet: upgrades.rockMagnet,
    /** The roof goose's joints (game/goose.js), the mirror ball's turn (game/disco.js), the paint's set. */
    poseGoose: upgrades.poseGoose,
    /** The oil slick's can and stream (game/oilslick.js). */
    poseOil: upgrades.poseOil,
    spinDisco: upgrades.spinDisco,
    /** The fake siren's lamp, 0 out to 1 lit (game/fakesiren.js), and the mesh of it for the bloom. */
    setBeacon: upgrades.setBeacon,
    beaconLamp: upgrades.beaconLamp,
    /** The dog's ears and tongue (game/dog.js). */
    setDog: upgrades.setDog,
    tongueTip: upgrades.tongueTip,
    /** The mohawk's spikes (game/mohawk.js). */
    setMohawk: upgrades.setMohawk,
    /** The fez's tassel (game/fez.js). */
    setFez: upgrades.setFez,
    setHatUp: upgrades.setHatUp,
    /** The sombrero's balls (game/bobbles.js). */
    setBobbles: upgrades.setBobbles,
    setCoat: upgrades.setCoat,
    /** The fake siren's cop paint, over whatever paint is on (`createChameleon`). */
    setWash: upgrades.setWash,
    /** The paint exhaust's pipes, brimming with this THREE.Color (game/painttrail.js). */
    setInk: upgrades.setInk,
    /** The chameleon paint's repaint, with the car's heading. Free with any other paint on. */
    updatePaint: upgrades.updatePaint,
    /** Roll the garage's wheels `dist` world units along the road, backwards if it is negative; the back pair `rear`, if that differs. */
    rollWheels: upgrades.roll,
    /** How far ahead of its middle the car reaches in what it is wearing, in world units (game/opening.js). */
    noseReach: upgrades.noseReach,
    /** How far the monster wheels stand the car up, in world units: whoever places `group` adds it. 0 without them. */
    stockWheels: () => upgrades.stockWheels(),
    rideHeight: () => (fitted.monster ? MONSTER.lift * TAXI_SCALE : 0),
    /** For the headless check. */
    fitted,
    /**
     * The six light pods — two per lamp, see the note by their construction — so `main.js` can
     * put them in the bloom (`markEmissive` in
     * game/bloom.js). Handed back rather than marked here for the reason the AO occluders are:
     * this module is built by tools too, and the draw list is module state.
     */
    lights: lightPods,
    /** The roof sign's lit lens, for the bloom — handed back for the reason `lights` is. */
    signLamp: sign?.lamp ?? null,
    /** Advance the roof sign's bob and hop: `(dt, speed)`, from the traffic write. */
    updateSign: (dt, speed) => { sign?.update(dt, speed); hat?.update(dt, speed); },
    /** Land a hop that is mid-air, for shot mode (which never ticks it on). */
    settleSign: () => { sign?.settle(); hat?.settle(); },
    /** Put the sign's glow out — a wreck. It stays on the roof; the next `setOccupied` relights it. */
    douseSign: () => sign?.douse(),
    /** The sign itself, for the probe and the bench. */
    sign,
    /** The Santa hat at the holidays (geometry/santahat.js), else null. */
    hat,
    setOccupied,
    setHighlight,
    setSteer,
    setLights,
    setDoor: door.set,
    /** The two door panels, for the probe — hinge at local x 0, free edge at −x. */
    doors: door.panels,
    doorGaps: door.gaps,
  };
}

// --- The garage's parts --------------------------------------------------------------------------
//
// One mesh a part, its geometry built the first time a level is asked for and kept: a stock taxi pays
// nothing but the empty meshes. They exist from the start, hidden, for the reason the damage's do (see
// setShown): what walks this group walks it once.
//
// The wheels' five holes are a fifth of a turn apart, and a wheel turning more than half of that between
// two frames looks as if it is turning backwards. At Loco that is what the honest number does at 60fps,
// so a frame's roll stops at two fifths of the gap: past ~18 u/s they simply look fast.
const ROLL_MAX = 0.4 * (Math.PI * 2 / 5);
function buildUpgrades({ group, shell, steered, bumpers, mirrors, damage, fitted, stockRears, sign, hat, doors }) {
  const cache = new Map();
  const get = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
  const mesh = (name, parent = group) => {
    // On the shell's material: same space, same program.
    const m = new THREE.Mesh(stub(), shell.material);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    m.userData.pickable = 'taxi';
    addGhostMask(m);
    setShown(m, false);
    parent.add(m);
    return m;
  };
  const bar = mesh('taxi-part-bar');
  const motor = mesh('taxi-part-motor');
  // The hood once the rocket is on the trunk, in place of the motor: the shut lid in red, a rocket painted on it.
  // Modeled in the car's own space like the lid it stands in for, and casting no more than that does.
  const rocketHood = mesh('taxi-part-hood-rocket');
  rocketHood.castShadow = false;
  // The paint exhaust (geometry/paintpipe.js). What is in it is a run of the geometry's own colors.
  const pipes = mesh('taxi-part-paint');
  let ink = null;
  // The boxing glove (geometry/boxingglove.js), about its mount on the hood's lip: the plate, the coil bent
  // from it to wherever the fist is, and the fist. The seat is the hood's own hinge, so a sprung hood takes
  // the plate up with it.
  const glove = new THREE.Group();
  glove.name = 'taxi-part-glove';
  glove.position.set(GLOVE.mountX - (BODY ? 0 : 0.05), GLOVE.y, 0);
  group.add(glove);
  const spring = mesh('taxi-part-glove-spring', glove);
  const fist = mesh('taxi-part-glove-fist', glove);
  const seat = new THREE.Group();
  seat.position.set(damage.hoodX, BODY_TOP, 0).sub(glove.position);
  glove.add(seat);
  const plate = mesh('taxi-part-glove-plate', seat);
  plate.position.set(-damage.hoodX, -BODY_TOP, 0);
  let gloveOut = 0;
  const gloveSway = { sway: 0, nod: 0, push: 0, aim: 0, cock: 0 };
  const coil = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const fistAt = new THREE.Vector3();
  const turn = new THREE.Euler(0, 0, 0, 'YZX');
  // The rider magnet's horseshoe (geometry/magnet.js). Its arc is game/magnet.js's, hung off this.
  // It rocks on its bolts, so the frame it stands in turns about its foot, and everything in that
  // frame (the arc, a rider hanging off it) is still in car-local units.
  // Everything on the trunk lid hangs off one group about the lid's hinge, which a sprung lid turns and a
  // hit can throw (game/partloss.js). Its own space is the car's, moved to the hinge.
  const trunkLoad = new THREE.Group();
  trunkLoad.name = 'taxi-trunk-load';
  group.add(trunkLoad);
  const magnetRig = new THREE.Group();
  magnetRig.name = 'taxi-magnet-rig';
  magnetRig.position.set(MAGNET_FOOT.x, MAGNET_FOOT.y, 0);
  trunkLoad.add(magnetRig);
  const magnetFrame = new THREE.Group();
  magnetFrame.position.copy(magnetRig.position).negate();
  magnetRig.add(magnetFrame);
  const magnet = mesh('taxi-part-magnet', magnetFrame);
  const magnetMount = mesh('taxi-part-magnet-mount', trunkLoad);
  // The rear spoiler (geometry/spoiler.js), bolted down through the lid.
  const spoiler = mesh('taxi-part-spoiler', trunkLoad);
  // The ejector seat (geometry/ejectorseat.js), on the trunk and facing off the back of the car: a plate, the
  // seat, and a coil bent from one to the other. `setSeat` stands the seat on it, and a rider sits in `seatFrame`.
  const seatRig = new THREE.Group();
  seatRig.name = 'taxi-eject';
  seatRig.position.set(SEAT.x, SEAT.y, 0);
  seatRig.rotation.y = Math.PI;
  trunkLoad.add(seatRig);
  const seatBase = mesh('taxi-part-seat-base', seatRig);
  const seatCoil = mesh('taxi-part-seat-spring', seatRig);
  const seatFrame = new THREE.Group();
  seatFrame.name = 'taxi-eject-seat';
  seatRig.add(seatFrame);
  const seatMesh = mesh('taxi-part-seat', seatFrame);
  const seatBend = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const seatPose = { up: 0, lean: 0, sway: 0, hat: 0 };
  // The rocket engine (geometry/jetengine.js), and its fire: a mesh to each silhouette, one of them drawn at a
  // time. The fire is always its own shape, never the stub the unfitted parts are, and never in a shadow.
  const jetRig = new THREE.Group();
  jetRig.name = 'taxi-jet';
  jetRig.position.set(JET.x, JET.y, 0);
  trunkLoad.add(jetRig);
  const jetMesh = mesh('taxi-part-jet', jetRig);
  // The steel trunk it is sunk in: on the lid, and still while the engine shakes.
  const jetMount = mesh('taxi-part-jet-mount', trunkLoad);
  const jetFire = unlitMaterial({ vertexColors: true });
  const jetFlames = Array.from({ length: JET_FLAMES }, (_, n) => {
    const m = new THREE.Mesh(jetFlameGeometry(n), jetFire);
    m.name = `taxi-jet-flame-${n}`;
    m.position.x = -JET.tail + 0.06;
    m.userData.pickable = 'taxi';
    m.frustumCulled = false;
    m.visible = false;
    addGhostMask(m);
    jetRig.add(m);
    return m;
  });
  const placeSeat = () => {
    const { up, lean, sway, hat: head } = seatPose;
    const h = SEAT.rest + up;
    seatFrame.position.set(-Math.sin(lean) * h * 0.6, h, Math.sin(sway) * h * 0.6);
    seatFrame.rotation.set(sway, 0, lean);
    // Hung on the headrest, or on the head of whoever is sitting there.
    const worn = hatOn();
    if (worn?.parent === seatFrame) worn.position.set(-0.3 + 0.32 * head, SEAT.top - 0.12 + 0.6 * head, 0);
    if (!seatCoil.geometry.userData.flex) return;
    const [a, b, c, d] = seatBend;
    a.set(0, SEAT_COIL.from, 0);
    d.copy(seatFrame.position);
    const far = d.distanceTo(a);
    b.set(0, SEAT_COIL.from + far * 0.4, 0);
    c.set(0, -far * 0.4, 0).applyEuler(seatFrame.rotation).add(d);
    flexTo(seatCoil.geometry, a, b, c, d, null, seatSqueeze(far));
  };
  const placeGlove = () => {
    const { cock } = gloveSway;
    // Stowed (any stretch under -0.5) while a cut scene has the car: the garage bay has about 0.45
    // of room in front of the nose, the ram bar takes most of it, and the glove at rest is 1.3 more.
    // So it is left out of `noseReach` and put away instead, all but its plate.
    const on = fitted.glove > 0 && gloveOut > -0.5;
    spring.scale.setScalar(on ? 1 : 0);
    fist.scale.setScalar(on ? 1 : 0);
    if (!on || !spring.geometry.userData.flex) return;
    const out = Math.max(0, gloveOut);
    const rest = GLOVE.rest + (fitted.bar ? GLOVE.pastBar : 0);
    const len = Math.max(0.12, rest + gloveSway.push + (GLOVE.reach - rest) * gloveOut);
    const [a, b, c, d] = coil;
    // Where the coil starts, and which way: the collar's, wherever the hood has taken it.
    a.set(0.05, -0.01, 0).sub(seat.position).applyEuler(seat.rotation).add(seat.position);
    const leave = LEAVE + seat.rotation.z;
    // The fist, loose on the end: turned to what it is punching, swung and nodded by the drive.
    const back = fitted.bar ? GLOVE.cockedAtBar : GLOVE.cocked;
    turn.set(0, gloveSway.sway * 1.25 - gloveSway.aim * Math.min(1, out * 3), gloveSway.nod * 1.25 - 0.1 * out + back.tilt * cock);
    fist.quaternion.setFromEuler(turn);
    fistAt.set(1, 0, 0).applyQuaternion(fist.quaternion);
    d.copy(fistAt).multiplyScalar(len);
    d.y -= (fitted.bar ? 0.08 : 0.05) + (GLOVE.drop - 0.1) * out;
    // Cocked, it is hauled up and back; and with the hood up, it is dragged half way after it.
    d.x += (back.x - d.x) * cock + a.x * 0.5;
    d.y += (back.y - d.y) * cock + a.y * 0.5;
    d.z -= d.z * cock;
    const far = d.distanceTo(a);
    b.set(Math.cos(leave), Math.sin(leave), 0).multiplyScalar(Math.max(0.36 * far, fitted.bar ? 0.3 : 0, 0.55 * Math.min(1, cock * 2))).add(a);
    c.copy(fistAt).multiplyScalar(-Math.max(0.1, 0.36 * far)).add(d);
    flexTo(spring.geometry, a, b, c, d, null, coilSqueeze(far));
    fist.position.copy(d);
  };
  damage.onHood = (angle) => {
    rocketHood.rotation.z = angle;
    rocketHood.position.set(...damage.hoodSwing(angle));
    if (seat.rotation.z === angle) return;
    seat.rotation.z = angle;
    placeGlove();
    placeDog();
  };
  damage.onBoot = (angle) => {
    if (damage.loadLoose) return;
    const { bootX } = damage;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    // -z, as the lid. The origin goes round the hinge with it, the group's own space being the car's.
    trunkLoad.rotation.set(0, 0, -angle);
    trunkLoad.position.set(bootX - bootX * c - BODY_TOP * s, BODY_TOP + bootX * s - BODY_TOP * c, 0);
    trunkLoad.scale.setScalar(1);
  };
  // The oil slick's can and its rack (geometry/oilcan.js), over the back bumper and on the body, so a bumper knocked
  // off leaves them there. The can tips out over its bottom edge.
  const oilRig = new THREE.Group();
  oilRig.name = 'taxi-oil';
  group.add(oilRig);
  const oilRack = mesh('taxi-part-oil-rack', oilRig);
  const oilCan = mesh('taxi-part-oil-can', oilRig);
  oilCan.position.set(OIL_HINGE.x, OIL_HINGE.y, 0);
  const oilStream = mesh('taxi-part-oil-stream', oilRig);
  const poseOil = ({ tip = 0, pour = 0, t = 0 } = {}) => {
    // +z swings a can that stands on the hinge out behind the car and down.
    oilCan.rotation.z = OIL.open * tip + 0.05 * pour * Math.sin(t * 41);
    setShown(oilStream, fitted.oil > 0 && pour > 0);
    if (!(pour > 0)) return;
    // Glugs, and trails back as it falls.
    const fat = 1 + 0.28 * Math.sin(t * 34);
    oilStream.position.set(OIL_TIP.x, OIL_TIP.y, OIL_TIP.z);
    oilStream.scale.set(fat, OIL_TIP.y * pour, fat);
  };
  // The roof's fun parts (geometry/rooftoys.js). The goose is jointed: the whole bird turns on the roof,
  // the neck is bent from the chest to wherever the head is, and the jaw hangs off that.
  const goose = new THREE.Group();
  goose.name = 'taxi-goose';
  goose.position.set(ROOF_BACK, ROOF_Y, 0);
  goose.scale.setScalar(GOOSE.size);
  group.add(goose);
  const gooseBody = mesh('taxi-part-goose', goose);
  const gooseNeck = new THREE.Group();
  gooseNeck.position.set(GOOSE.neckX, GOOSE.neckY, 0);
  goose.add(gooseNeck);
  const neckTube = mesh('taxi-part-goose-neck', gooseNeck);
  const gooseHead = new THREE.Group();
  gooseNeck.add(gooseHead);
  const bend = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const headMesh = mesh('taxi-part-goose-head', gooseHead);
  const jawMesh = mesh('taxi-part-goose-jaw', gooseHead);
  jawMesh.position.set(GOOSE.jawX, GOOSE.jawY, 0);
  // The mirror ball leans back over the rear window, and turns about its own leaning stub.
  const discoRig = new THREE.Group();
  discoRig.name = 'taxi-disco';
  discoRig.position.set(DISCO.x, ROOF_Y, 0);
  discoRig.rotation.z = DISCO.tilt;
  group.add(discoRig);
  const discoPost = mesh('taxi-part-disco', discoRig);
  // Turned back by as much as the rig leans, so it lies flat on the roof.
  const discoPlate = mesh('taxi-part-disco-plate', discoRig);
  const discoBall = mesh('taxi-part-disco-ball', discoRig);
  discoBall.position.y = DISCO.up;
  // The one part that is not on the shell's paint: a tile is a mirror, and shows the street (or the garage).
  discoBall.material = mirrorBallMaterial();
  // The ski rack (geometry/skirack.js), either side of the taxi sign.
  const skis = mesh('taxi-part-skis');
  skis.position.set(0, ROOF_Y, 0);
  // The fake siren (geometry/roofsiren.js): on the roof, or on top of the hat. The lead only reaches from the roof.
  const beacon = new THREE.Group();
  beacon.name = 'taxi-siren';
  beacon.position.set(ROOF_BACK, ROOF_Y, 0);
  group.add(beacon);
  const beaconBody = mesh('taxi-part-siren', beacon);
  const beaconLead = mesh('taxi-part-siren-lead', beacon);
  const beaconLamp = new THREE.Mesh(beaconLampGeometry(), beaconLampMaterial());
  beaconLamp.name = 'taxi-siren-lamp';
  beaconLamp.position.y = BEACON.lampY;
  beaconLamp.userData.pickable = 'taxi';
  addGhostMask(beaconLamp);
  setShown(beaconLamp, false);
  beacon.add(beaconLamp);
  // How high a hat stands over its brim in the middle, where the light goes: not a hat's ears or its rolled sides.
  const crownOf = (geometry) => {
    const p = geometry.attributes.position;
    let y = 0;
    for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i), p.getZ(i)) < 0.2) y = Math.max(y, p.getY(i));
    return y;
  };
  // The shop's hats, a mesh each and one on at a time (`spot` in game/upgrades.js).
  const hats = Object.fromEntries(Object.keys(HATS).map((id) => [id, mesh(`taxi-part-${id}`)]));
  // The extra life's halo (geometry/halo.js), over whatever is highest up there. game/extralife.js bobs it.
  const halo = mesh('taxi-part-life');
  const hatOn = () => { for (const id in hats) if (fitted[id]) return hats[id]; return null; };
  // The dog's ears hang off its cap, in a group each so that `wear` does not dress them as the cap. The tongue is the car's.
  const ears = [-1, 1].map((side) => {
    const root = new THREE.Group();
    root.position.set(EAR.x, EAR.y, side * EAR.z);
    hats.dog.add(root);
    return mesh(`taxi-part-dog-ear-${side > 0 ? 'right' : 'left'}`, root);
  });
  const tongue = mesh('taxi-part-dog-tongue');
  const dogBend = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const dogAcross = new THREE.Vector3();
  let dogPose = dogIdle(0);
  const placeDog = () => {
    if (!fitted.dog) return;
    // On the ejector seat it faces off the back of the car, and the wind comes from behind it.
    const way = hats.dog.parent === seatFrame ? -1 : 1;
    ears.forEach((ear, n) => {
      earCurve(n ? 1 : -1, dogPose.ears[way > 0 ? n : 1 - n], way, dogBend, dogAcross);
      flexTo(ear.geometry, ...dogBend, null, 1, dogAcross);
    });
    // The glove is bolted to the same lip.
    const out = fitted.glove ? 0 : dogPose.tongue.out;
    setShown(tongue, out > 0.02);
    if (!tongue.visible) return;
    // The rocket shuts the hood on the motor, and there is nothing to go in front of.
    tongueCurve({ ...dogPose.tongue, out }, fitted.bar > 0, fitted.engine > 0 && !(BODY && fitted.jet), seat.rotation.z, dogBend);
    flexTo(tongue.geometry, ...dogBend);
  };
  // The mohawk's hair, in a group of its own on the shaved head, so that `wear` does not dress it as the head.
  const hair = new THREE.Group();
  hats.mohawk.add(hair);
  const crest = mesh('taxi-part-mohawk-crest', hair);
  let crestPose = crestIdle(0);
  // On the ejector seat it faces off the back of the car, and the wind comes from behind it.
  const placeCrest = () => { if (fitted.mohawk) bendCrest(crest.geometry, crestPose, hats.mohawk.parent === seatFrame ? -1 : 1); };
  // The fez's tassel, in a group of its own for the same reason.
  const tie = new THREE.Group();
  hats.fez.add(tie);
  const tassel = mesh('taxi-part-fez-tassel', tie);
  const tieBend = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const tieAcross = new THREE.Vector3();
  let tasselPose = fezIdle(0);
  const placeTassel = () => {
    if (!fitted.fez) return;
    tasselCurve(tasselPose, hats.fez.parent === seatFrame ? -1 : 1, tieBend, tieAcross);
    flexTo(tassel.geometry, ...tieBend, null, 1, tieAcross);
  };
  // The sombrero's balls on their strings, the same.
  const rim = new THREE.Group();
  hats.sombrero.add(rim);
  const bobbles = mesh('taxi-part-sombrero-balls', rim);
  let bobbleLean = bobblesStill();
  const placeBobbles = () => { if (fitted.sombrero) swingBobbles(bobbles.geometry, bobbleLean); };
  const poseGoose = ({ yaw = 0, pitch = 1.25, neck = GOOSE.rest, jaw = 0, level = 1, head = 1 } = {}) => {
    goose.rotation.y = yaw;
    gooseHead.position.set(Math.cos(pitch) * neck, Math.sin(pitch) * neck, 0);
    // Held flat, or looking along the neck.
    const look = (1 - level) * pitch;
    gooseHead.rotation.z = look;
    if (fitted.goose) {
      // An S standing easy, forward out of the chest and up into the back of the head; straight, at full reach.
      const from = GOOSE.leave;
      const into = look + 1.75 * level;
      const [a, b, c, d] = bend;
      a.set(0, 0, 0);
      b.set(Math.cos(from), Math.sin(from), 0).multiplyScalar(Math.min(0.32, neck * 0.42));
      d.copy(gooseHead.position).addScaledVector(c.set(Math.cos(look - 0.6 * level), Math.sin(look - 0.6 * level), 0), -0.05 * head);
      c.set(Math.cos(into), Math.sin(into), 0).multiplyScalar(-neck * 0.4).add(d);
      // The end of it swells with the head.
      flexTo(neckTube.geometry, a, b, c, d, (u) => 1 + (head - 1) * 0.85 * u * u * u);
    }
    // The hat goes with it, and the bill twice over: it is what is making the noise.
    gooseHead.scale.setScalar(head);
    jawMesh.rotation.z = -jaw;
  };
  // Where the hat sits, and how far over that it is while it drops on.
  let hatY = 0;
  let hatUp = 0;
  const dressRoof = () => {
    // A seat that has been knocked off takes nobody's hat with it, and leaves the roof its room back.
    const seatOn = fitted.eject && !damage.loadLoose;
    const worn = hatOn();
    // The siren stands where the goose does, or on top of the hat on a bare roof. With a goose or a mirror ball up
    // there it is a smaller light by the driver's door: it is an item, and shares the roof with whatever was bought.
    // So it is with the ski rack, but on the far side from the skis, and only until a hat covers the roof.
    const onRack = worn && !seatOn;
    const beside = Boolean(fitted.siren && (fitted.goose || fitted.disco || (fitted.skis && !onRack)));
    const onHat = Boolean(fitted.siren && worn && !seatOn && !beside);
    // What a hat stands on.
    const floor = fitted.skis ? SKIS.over : 0.02;
    const back = fitted.goose || (fitted.disco && seatOn) || (fitted.siren && !onHat && !beside);
    goose.position.x = seatOn ? BY_SEAT.goose : ROOF_BACK;
    discoRig.position.x = seatOn ? BY_SEAT.disco : DISCO.x;
    discoRig.rotation.z = seatOn ? BY_SEAT.tilt : DISCO.tilt;
    discoPlate.rotation.z = -discoRig.rotation.z;
    const santa = Boolean(hat) && !(back || fitted.disco || fitted.skis || worn);
    if (hat) hat.anchor.visible = santa;
    // The sign makes way for what stands up straight behind it, and comes off for a hat on the roof itself. Beside
    // the Santa hat it hung over the windshield; inside a shop hat, its pop on a drop-off flipped out through the crown.
    if (sign) {
      sign.anchor.position.x = back ? ROOF_FRONT : SIGN_HOME;
      sign.anchor.visible = !santa && !(worn && !seatOn && !fitted.goose && !fitted.disco);
    }
    setShown(beaconLead, fitted.siren > 0 && !onHat && !beside);
    const shaved = onHat && fitted.mohawk > 0;
    beacon.scale.setScalar(beside ? BEACON_BESIDE.size : shaved ? BEACON_ON_MOHAWK.size : 1);
    if (beside) beacon.position.set(BEACON_BESIDE.x, ROOF_Y, BEACON_BESIDE.z * (fitted.skis ? -1 : 1));
    else if (shaved) beacon.position.set((ROOF_FRONT + ROOF_BACK) / 2, ROOF_Y + floor - 0.02 + BEACON_ON_MOHAWK.y, BEACON_ON_MOHAWK.z);
    else beacon.position.set(onHat ? (ROOF_FRONT + ROOF_BACK) / 2 : seatOn ? BY_SEAT.goose : ROOF_BACK,
      ROOF_Y + (onHat ? get(`crown-${worn.name}`, () => crownOf(worn.geometry)) + floor - 0.05 : 0), 0);
    const under = fitted.goose ? HALO.goose : fitted.disco ? HALO.disco : HALO.bare;
    halo.position.set(back || fitted.disco ? goose.position.x : 0, ROOF_Y + under + (worn || santa ? HALO.hat : 0), 0);
    halo.rotation.z = HALO.tilt;
    if (!worn) return;
    // On top of whatever is up there, or on whoever is in the ejector seat: a hat goes on a head.
    const wearer = fitted.goose ? gooseHead : fitted.disco ? discoRig : seatOn ? seatFrame : group;
    if (worn.parent !== wearer) wearer.add(worn);
    if (fitted.goose) worn.position.set(-0.02, GOOSE.head * 0.65, 0);
    else if (fitted.disco) worn.position.set(0, DISCO.up + DISCO_R - 0.42, 0);
    else if (!seatOn) worn.position.set((ROOF_FRONT + ROOF_BACK) / 2, ROOF_Y + floor, 0);
    worn.scale.setScalar(fitted.goose ? 0.5 : seatOn ? 0.68 : 1);
    if (seatOn) placeSeat();
    hatY = worn.position.y;
    worn.position.y = hatY + hatUp;
  };
  const wheels = wheelAnchors(CAR_LEN, CAR_W).map((a) => {
    const side = Math.sign(a.z);
    const front = a.front ? steered.find((w) => Math.sign(w.position.z) === side) : null;
    const m = mesh(`taxi-part-wheel-${a.front ? 'front' : 'rear'}-${side > 0 ? 'right' : 'left'}`, front ?? group);
    // The new body's wheels replace the stock ones rather than dressing them, so they stand on their own radius.
    if (BODY && front) m.position.y = BODY.wheelR(1) - BODY.wheelR(0);
    else if (BODY) m.position.set(-BODY.axle, BODY.wheelR(1), side * BODY.wheelZ);
    else if (!front) m.position.set(a.x, a.y, a.z);
    m.userData.side = side;
    m.userData.front = Boolean(front);
    return m;
  });
  const wheelRadius = BODY ? BODY.wheelR(1) : WHEEL_R;
  // The monster wheels: bigger, further out, and below the car they hold up (`rideHeight`). The front pair
  // hang off the stock ones to steer with them, as the garage's others do.
  const monster = wheelAnchors(CAR_LEN, CAR_W).map((a) => {
    const side = Math.sign(a.z);
    const front = a.front ? steered.find((w) => Math.sign(w.position.z) === side) : null;
    const m = mesh(`taxi-part-monster-${a.front ? 'front' : 'rear'}-${side > 0 ? 'right' : 'left'}`, front ?? group);
    m.position.set((a.front ? 1 : -1) * MONSTER.axle, MONSTER.r - MONSTER.lift, side * MONSTER.z);
    if (front) m.position.sub(front.position);
    m.userData.side = side;
    m.userData.front = Boolean(front);
    return m;
  });
  const monsterUnder = mesh('taxi-part-monster-frame');
  const paint = createChameleon([
    { mesh: shell },
    ...[...mirrors.values()].map((m) => ({ mesh: m })),
    ...damage.lids.map(({ mesh: m, x }) => ({ mesh: m, x, y: BODY_TOP })),
    ...damage.shutLids.map((geometry) => ({ mesh: { geometry } })),
    // The new body's open doors are modeled in the car's own space, so they take their place in the blend as is.
    ...(BODY ? doors.map((m) => ({ mesh: m })) : []),
  ]);
  const wear = (m, geometry) => {
    // The ghost mask is a child drawing the same shape, so it takes the geometry too.
    m.geometry = geometry;
    for (const child of m.children) if (child.isMesh) child.geometry = geometry;
  };
  /**
   * The stock wheels, unless the garage's are showing. Read off the drawn nodes and not `fitted`, because the
   * crash replay's tape calls it too: a highlight from before the wheels were bought plays back with the
   * garage's hidden, and with these still off as well the taxi flew by on no wheels at all.
   */
  const stockWheels = () => {
    if (!BODY) return;
    // Not hidden, because the garage's wheel hangs off the stock one to steer with it. One triangle is
    // left, buried in the bigger tyre: WebGPU warns about a draw of none.
    const changed = [...wheels, ...monster].some((w) => w.visible);
    for (const w of steered) w.geometry.setDrawRange(0, changed ? 3 : Infinity);
    stockRears(!changed);
  };
  const box = new THREE.Box3();
  return {
    // About each wheel's own axle, inside whatever steering its parent is doing. The stock wheels are
    // left alone: their steel dish and hubcap are the same all the way round, so a roll would not show.
    // `rear` is the back pair's own distance, for a burnout.
    roll(dist, rear = dist) {
      if (!fitted.tyres && !fitted.monster) return;
      for (const w of fitted.monster ? monster : wheels) {
        const step = (w.userData.front ? dist : rear) / ((fitted.monster ? MONSTER.r : wheelRadius) * TAXI_SCALE);
        w.rotation.z -= Math.max(-ROLL_MAX, Math.min(ROLL_MAX, step));
      }
    },
    noseReach() {
      let x = 0;
      for (const m of [shell, bumpers.get(1), bar]) {
        if (!m.visible) continue;
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        x = Math.max(x, box.copy(m.geometry.boundingBox).translate(m.position).max.x);
      }
      return x * TAXI_SCALE;
    },
    stockWheels,
    set(parts) {
      Object.assign(fitted, parts);
      if (fitted.bar) wear(bar, get(`bar${fitted.bar}`, () => (BODY ? BODY.bar(LOOK.bar) : bullBarGeometry(fitted.bar))));
      setShown(bar, fitted.bar > 0);
      if (fitted.engine) wear(motor, get(`motor${fitted.engine}`, () => (BODY ? BODY.motor(LOOK.motor) : motorGeometry(fitted.engine))));
      // The old box body keeps its motor.
      const red = Boolean(BODY && fitted.jet);
      if (red) wear(rocketHood, get('hood-rocket', () => BODY.rocketHood()));
      setShown(motor, fitted.engine > 0 && !red);
      setShown(rocketHood, red);
      if (fitted.paint) {
        wear(pipes, get('paint', paintPipeGeometry));
        if (ink) inkPipes(pipes.geometry, ink);
      }
      setShown(pipes, fitted.paint > 0);
      for (const w of wheels) {
        const { side } = w.userData;
        if (fitted.tyres) wear(w, get(`wheel${fitted.tyres}${side}`, () => (BODY ? BODY.wheel(LOOK.wheel, side) : dressWheelGeometry(fitted.tyres, side))));
        setShown(w, fitted.tyres > 0);
      }
      for (const w of monster) {
        const { side } = w.userData;
        if (fitted.monster) wear(w, get(`monster${side}`, () => monsterWheel(side)));
        setShown(w, fitted.monster > 0);
      }
      if (fitted.monster) wear(monsterUnder, get('monster-frame', monsterFrame));
      setShown(monsterUnder, fitted.monster > 0);
      stockWheels();
      bumpers.get(1).visible = !fitted.bar;
      damage.showBonnet();
      paint.set(fitted.cham > 0);
      if (fitted.glove) {
        wear(spring, get('glove-spring', gloveSpringGeometry));
        wear(fist, get('glove-fist', gloveFistGeometry));
        wear(plate, get('glove-plate', () => glovePlateGeometry(BODY ? BODY.hoodSkin : boxHood)));
      }
      setShown(plate, fitted.glove > 0);
      spring.visible = fist.visible = fitted.glove > 0;
      placeGlove();
      if (fitted.magnet) {
        wear(magnet, get('magnet', magnetGeometry));
        wear(magnetMount, get('magnet-mount', magnetMountGeometry));
      }
      setShown(magnetMount, fitted.magnet > 0);
      setShown(magnet, fitted.magnet > 0);
      if (fitted.spoiler) wear(spoiler, get('spoiler', spoilerGeometry));
      setShown(spoiler, fitted.spoiler > 0);
      if (fitted.eject) {
        wear(seatBase, get('seat-base', seatBaseGeometry));
        wear(seatCoil, get('seat-spring', seatSpringGeometry));
        wear(seatMesh, get('seat', seatGeometry));
        placeSeat();
      }
      for (const m of [seatBase, seatCoil, seatMesh]) setShown(m, fitted.eject > 0);
      if (fitted.jet) {
        wear(jetMesh, get('jet', jetGeometry));
        wear(jetMount, get('jet-mount', jetMountGeometry));
      }
      setShown(jetMesh, fitted.jet > 0);
      setShown(jetMount, fitted.jet > 0);
      if (!fitted.jet) for (const m of jetFlames) m.visible = false;
      if (fitted.oil) {
        wear(oilRack, get('oil-rack', oilRackGeometry));
        wear(oilCan, get('oil-can', oilCanGeometry));
        wear(oilStream, get('oil-stream', oilStreamGeometry));
      }
      for (const m of [oilRack, oilCan]) setShown(m, fitted.oil > 0);
      poseOil();
      if (fitted.goose) {
        wear(gooseBody, get('goose', gooseBodyGeometry));
        wear(neckTube, get('goose-neck', gooseNeckGeometry));
        wear(headMesh, get('goose-head', gooseHeadGeometry));
        wear(jawMesh, get('goose-jaw', gooseJawGeometry));
      }
      for (const m of [gooseBody, neckTube, headMesh, jawMesh]) setShown(m, fitted.goose > 0);
      if (fitted.goose) poseGoose();
      if (fitted.disco) {
        wear(discoPost, get('disco', discoPostGeometry));
        wear(discoPlate, get('disco-plate', discoPlateGeometry));
        wear(discoBall, get('disco-ball', discoBallGeometry));
      }
      setShown(discoPost, fitted.disco > 0);
      setShown(discoPlate, fitted.disco > 0);
      setShown(discoBall, fitted.disco > 0);
      if (fitted.skis) wear(skis, get('skis', taxiSkiRackGeometry));
      setShown(skis, fitted.skis > 0);
      if (fitted.siren) {
        wear(beaconBody, get('siren', beaconGeometry));
        wear(beaconLead, get('siren-lead', beaconLeadGeometry));
      } else setShown(beaconLamp, false);
      setShown(beaconBody, fitted.siren > 0);
      for (const id in hats) {
        if (fitted[id]) wear(hats[id], get(id, HATS[id]));
        setShown(hats[id], fitted[id] > 0);
      }
      if (fitted.dog) {
        ears.forEach((ear, n) => wear(ear, get(`dog-ear-${n}`, () => dogEarGeometry(n ? 1 : -1))));
        wear(tongue, get('dog-tongue', dogTongueGeometry));
      }
      for (const m of [...ears, tongue]) setShown(m, fitted.dog > 0);
      if (fitted.mohawk) wear(crest, get('mohawk-crest', crestGeometry));
      setShown(crest, fitted.mohawk > 0);
      if (fitted.fez) wear(tassel, get('fez-tassel', tasselGeometry));
      setShown(tassel, fitted.fez > 0);
      if (fitted.sombrero) wear(bobbles, get('sombrero-balls', bobblesGeometry));
      setShown(bobbles, fitted.sombrero > 0);
      if (fitted.life) wear(halo, get('life', haloGeometry));
      setShown(halo, fitted.life > 0);
      dressRoof();
      placeDog();
      placeCrest();
      placeTassel();
      placeBobbles();
    },
    /** A hat dropping onto the roof: how far up it still is (game/burgerhat.js). */
    setHatUp(up) { hatUp = up; const on = hatOn(); if (on) on.position.y = hatY + up; },
    updatePaint: (yaw) => paint.update(yaw),
    setGlove(out, sway = null) {
      if (out === gloveOut && !sway) return;
      if (sway) Object.assign(gloveSway, sway);
      gloveOut = out;
      placeGlove();
    },
    trunkLoad,
    setTrunkLoose(on) {
      damage.loadLoose = on;
      if (!on) damage.onBoot(0);
      dressRoof();
    },
    seatFrame,
    /** The ejector seat on its spring: units up off its rest, radians back and to the right, and 0..1 of a rider under the hat. */
    setSeat(pose) { Object.assign(seatPose, pose); placeSeat(); },
    jet: { frame: jetRig, flames: jetFlames },
    magnetFrame,
    /** The magnet on its bolts: radians back and to the right, and how squashed along its prongs. */
    rockMagnet(tilt, sway, squash = 1) {
      magnetRig.rotation.set(sway, 0, tilt);
      magnetRig.scale.set(1 + (1 - squash) * 0.5, squash, 1 + (1 - squash) * 0.5);
    },
    poseGoose,
    setDog(pose) { dogPose = pose; placeDog(); },
    /** The end of the dog's tongue in the world, into `at`, or false with none out (game/slobber.js). */
    tongueTip(at) {
      if (!fitted.dog || !tongue.visible) return false;
      group.updateWorldMatrix(true, false);
      at.copy(dogBend[3]).applyMatrix4(group.matrixWorld);
      return true;
    },
    poseOil,
    setMohawk(poses) { crestPose = poses; placeCrest(); },
    setFez(pose) { tasselPose = pose; placeTassel(); },
    setBobbles(lean) { bobbleLean = lean; placeBobbles(); },
    spinDisco(angle) { discoBall.rotation.y = angle; },
    setBeacon(level) { if (fitted.siren || level === 0) setShown(beaconLamp, level > 0); },
    beaconLamp,
    setCoat: (n) => paint.setCoat(n),
    setWash: (to, gone) => paint.setWash(to, gone),
    setInk(hue) {
      ink = hue;
      if (fitted.paint) inkPipes(pipes.geometry, hue);
    },
    partMesh: (id) => ({ bar, engine: motor, jet: jetRig, paint: pipes, glove, magnet, oil: oilRig, eject: seatRig, spoiler, goose, disco: discoRig, skis, siren: beacon, life: halo, ...hats })[id] ?? null,
  };
}
/** The old box body's nose, for the glove's plate: flat, and square at the top. */
const boxHood = (q, z, out) => new THREE.Vector3(1.69 + out, Math.min(BODY_TOP, 2.264 - q), z);
/** A triangle of nothing: a mesh with no attributes at all is refused by the outline and AO walks. */
function stub() {
  const g = new THREE.PlaneGeometry(0.001, 0.001).toNonIndexed();
  return setFinish(bakeColor(g, color('taxiTrim')), FINISH.MATTE);
}

// --- The rear door ------------------------------------------------------------------------------
//
// Swung open on the kerb side while a rider hops in (game/taxidoor.js drives it). Pure flourish, and
// sized like it: the door is ~0.9 world units long through TAXI_SCALE, about 7px at play zoom, so
// what reads is a yellow flap standing off the flank and the dark gap it leaves — not a handle, not
// a hinge line. Two-tone (body below, glass above) only because a single yellow slab swung out reads
// as a panel falling off, which is what the damage's boot and bonnet already say.
//
// Built at boot and put away with `setShown`, for the reason the damage parts are (see the note over
// buildDamage): everything that walks this group walks it once. A closed door is never drawn at all
// rather than drawn flush — a flush door would just be a second skin over the flank and stripe.
//
// The new body swings its own back door instead (`openDoor`, streettaxi.js): the same panel that is shut
// into the flank, with a window frame. What follows is the old car's flat one (`?taxibody=classic`).
//
// Hinged on its front edge at the cabin's mid-point (the B-pillar), because a rider gets in the back.
// The levels below clear the chequer stripe's outer face at CAR_W/2 + 0.05 without touching it: the
// dark opening's outer face sits at 0.925 and the door's inner face at 0.935.
const DOOR_HINGE_X = -0.2;
const DOOR_LEN = 0.78;
const DOOR_T = 0.05;
const DOOR_Z = CAR_W / 2 + 0.11;
const DOOR_LOW = 0.44 + CHASSIS_LIFT;
const DOOR_BELT = 1.16 + CHASSIS_LIFT;
const DOOR_TOP = 1.66 + CHASSIS_LIFT;

/**
 * Which flank of `car` (sim car: x, z, yaw) faces the world point (x, z): +1 the +z flank, −1 the
 * other. The one place the boarding side is decided — the rider's run (game/fares.js) and the door
 * (game/taxidoor.js) both read the answer latched on the fare, so they cannot pick different sides.
 * Local +z under rotation.y = yaw is world (sin yaw, cos yaw).
 */
export function taxiSideToward(car, x, z) {
  const lz = (x - car.x) * Math.sin(car.yaw) + (z - car.z) * Math.cos(car.yaw);
  return lz < 0 ? -1 : 1;
}

/**
 * World XZ of the middle of the rear door's opening on `side`, pushed `out` world units off the
 * flank (negative reaches inside the car). Read off the same constants the door is built from and
 * put through TAXI_SCALE, so the rider aims at the door that is drawn rather than at the 3.4-unit
 * sim car (see the TAXI_SCALE trap in CLAUDE.md).
 */
export function taxiDoorPoint(car, side, out = 0, target = { x: 0, z: 0 }) {
  const lx = (BODY ? STREET_DOOR_X : DOOR_HINGE_X - DOOR_LEN / 2) * TAXI_SCALE;
  const lz = side * ((CAR_W / 2) * TAXI_SCALE + out);
  const s = Math.sin(car.yaw);
  const c = Math.cos(car.yaw);
  target.x = car.x + lx * c + lz * s;
  target.z = car.z - lx * s + lz * c;
  return target;
}

/** `paint` is the shell's material. The new body's doors wear it, so its gloss, chips and hit flash carry over. */
function buildDoors(group, paint) {
  const doors = new Map();
  const panels = [];
  const gaps = [];
  for (const side of [-1, 1]) {
    if (BODY) {
      const { leaf, way, x, z } = BODY.openDoor(side);
      const hinge = new THREE.Group();
      hinge.position.set(x, 0, z);
      const panel = new THREE.Mesh(leaf, paint);
      // Modeled where it hangs shut, which is where its paint's chips and colors are looked up.
      panel.position.set(-x, 0, -z);
      panel.castShadow = panel.receiveShadow = true;
      hang(side, hinge, panel, new THREE.Mesh(way, propMaterial({ smooth: true })));
      continue;
    }
    // Runs from the hinge along −x. Symmetric in z, so the left door is the same geometry turned
    // the other way about the hinge — no mirror, so no winding to flip.
    // The skin's foot follows the rear wheel arch, which reaches under the back half of the door.
    // Cut in car-local x and slid back onto the hinge.
    const skin = extrudeOutlines(
      archOutlines(CAR_LEN, DOOR_HINGE_X - DOOR_LEN, DOOR_HINGE_X, DOOR_LOW, DOOR_BELT), -DOOR_T / 2, DOOR_T / 2);
    skin.translate(-DOOR_HINGE_X, 0, 0);
    const glass = new THREE.BoxGeometry(DOOR_LEN - 0.12, DOOR_TOP - DOOR_BELT, DOOR_T);
    glass.translate(-0.06 - (DOOR_LEN - 0.12) / 2, (DOOR_BELT + DOOR_TOP) / 2, 0);
    const parts = [bakeColor(skin, color('taxiBody')), bakeColor(glass, color('carGlass'))];
    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());

    const hinge = new THREE.Group();
    hinge.position.set(DOOR_HINGE_X, 0, side * DOOR_Z);
    const panel = new THREE.Mesh(merged, propMaterial());
    panel.castShadow = true;
    panel.receiveShadow = true;

    // The opening the door leaves in the flank, over the stripe.
    // Arched like the skin, standing off the lip so it never lies on the well's edge.
    const gapZ = side * (CAR_W / 2 + 0.065);
    const gapGeo = extrudeOutlines(archOutlines(CAR_LEN, DOOR_HINGE_X - DOOR_LEN + 0.02, DOOR_HINGE_X - 0.02,
      DOOR_LOW + 0.03, DOOR_BELT - 0.03, { gap: 0.03 }), gapZ - 0.01, gapZ + 0.01);
    hang(side, hinge, panel, new THREE.Mesh(bakeColor(gapGeo, color('taxiTrim')), propMaterial()));
  }

  function hang(side, hinge, panel, gap) {
    panel.userData.pickable = 'taxi';
    gap.userData.pickable = 'taxi';
    hinge.add(panel);
    // Named for the native kit (docs/native.md), the way the mirrors are: +z is the right flank.
    hinge.name = side > 0 ? 'taxi-door-hinge-right' : 'taxi-door-hinge-left';
    panel.name = side > 0 ? 'taxi-door-right' : 'taxi-door-left';
    gap.name = side > 0 ? 'taxi-door-gap-right' : 'taxi-door-gap-left';
    setShown(hinge, false);
    setShown(gap, false);
    group.add(hinge, gap);
    // Mask only, like the damage panels: a part left out of the stencil occludes the shell's rim.
    addGhostMask(panel);
    addGhostMask(gap);
    doors.set(side, { hinge, gap });
    panels.push(panel);
    gaps.push(gap);
  }

  return {
    panels,
    gaps,
    /**
     * Open the door on `side` (+1 the car's +z flank, −1 the other) by `angle` radians, free edge
     * swinging outward — or pass side 0 / angle 0 to shut both away.
     */
    set(side, angle) {
      for (const [s, { hinge, gap }] of doors) {
        const open = s === side && angle > 0;
        setShown(hinge, open);
        setShown(gap, open);
        // Ry(θ) takes the panel's −x run to (−cos θ, sin θ): +θ swings toward +z.
        if (open) hinge.rotation.y = s * angle;
      }
    },
  };
}

// --- Damage ------------------------------------------------------------------------------------
//
// What the car wears after it has been in a scrape — driven in tiers off its hit points by
// game/taxidamage.js. Everything here is sized for the camera rather than for realism: the taxi is
// about 30px long at play zoom (1 unit ≈ 7.7px through TAXI_SCALE), so scuffs and a cracked screen
// would not read at all. What does is a change of *silhouette* — a lamp hanging out of its socket, a
// boot lid or a bonnet up, a bumper hanging off — and those are the pieces.
//
// The roof sign used to be knocked crooked and then sputter, and both came out: a tilted box on the
// roof read as the sign wobbling rather than as damage, and the flicker made the one lamp that says
// whether a rider is aboard unreliable to read.
//
// Built at boot and hidden with a zero scale rather than added when needed, for the reason the light
// pods are: `markOccluder` and the ghost-outline traversal both walk this group once, and a part that
// turns up later is missed by both. Put away with `setShown`, which is a
// zero scale *and* `visible = false`: a zero scale alone is still drawn, in every pass (see setShown).
// (No lights in here, so hiding a subtree has none of the light-count trap.)

// The parts' dimensions live in geometry/damage.js, shared with the ambient cars the taxi hits
// (game/cardamage.js) — one body, one set of numbers.
//
// A bumper hangs by one corner and drags its free end on the road at the corner that has taken the
// most hits — nose or tail, left or right — so the sparks come off where the damage is. It is the
// chrome bumper off that end (geometry/bumpers.js), the same bar, and the end it left goes bare.
const BUMPER_LEN = bumperLength(CAR_W);
// The broken windscreen, off the cabin box in createTaxiMesh (CAR_LEN * 0.5 long, centred −0.2,
// 0.6 tall about 1.45 + CHASSIS_LIFT, CAR_W * 0.86 wide). Inset from the box's edges so the plate
// never reaches past the cabin and reads as glass in a frame rather than a lid.
const CABIN_TOP = 1.75 + CHASSIS_LIFT;
const SCREEN_X = CABIN_FRONT_X;
const SCREEN_LOW = 1.2 + CHASSIS_LIFT;
const SCREEN_TOP = CABIN_TOP - 0.04;
const SCREEN_HALF_W = CAR_W * 0.43 - 0.06;
const SCREEN_ROOF = 0.45;
// The hole: on the driver's side (traffic drives on the right, so the driver sits on the left,
// which in this frame — +X forward, +Y up — is −Z), and big enough to read at wreck zoom: ~0.5
// across is ~8px after TAXI_SCALE at 13.6px a unit.
const SCREEN_HOLE_R = 0.24;
const SCREEN_HOLE_Y = (SCREEN_LOW + SCREEN_TOP) / 2 + 0.03;
const SCREEN_HOLE_Z = -0.28;
// Where the driver sits, in world units off the taxi's centre: behind the hole, low in the cabin box
// (x −1.05..0.65, y 1.15..1.75 above CHASSIS_LIFT) — so a figure started here is wholly inside the
// shell, and game/ejection.js can bring the cabbie out through the glass instead of conjuring them
// in the air above the bonnet.
export const TAXI_DRIVER_SEAT = {
  fwd: -0.35 * TAXI_SCALE,
  y: (1.45 + CHASSIS_LIFT) * TAXI_SCALE,
  side: SCREEN_HOLE_Z * TAXI_SCALE,
};
// There was a fifth piece: the struck corner of the shell crushed in, down and darkened, a vertex
// displacement on the merged body. It read at close zoom and looked wrong — a box with one corner
// sheared off, which at play zoom reads as a modelling fault rather than as a dent — and came out.
// The damage says itself through parts that come *off* the car (sign, boot, bumper), not through the
// car changing shape.

// `?partdamage=classic`: what the shop bolts on holds a lid shut, as it did until 2026-12-26. Tyler: "the trunk /
// hood flapping are the biggest visual damage cues. can we preserve those somehow?" So now the lid flaps with
// the part on it, less far under a load, which also keeps the seat's back out of the roof and the glove's
// spring between the ram bar's rails.
export const PARTS_HOLD = new URLSearchParams(globalThis.location?.search ?? '').get('partdamage') === 'classic';
const TRUNK_LOADED = 0.36;      // of the lid's own angle, with the magnet or the seat on it
const HOOD_STRAPPED = 0.3;      // ...and with the glove's spring through the ram bar, which yanks it back down
const HOOD_MOTOR = 0.6;         // ...and with a motor up through it, whose stacks the hole has to clear
/** The middle of what stands on the trunk, in the car's own space: what it tumbles about (game/partloss.js). */
export const TRUNK_LOAD = Object.freeze(new THREE.Vector3(SEAT.x, SEAT.y + 0.7, 0));

function buildDamage(group, lightPods, bumpers, chrome, mirrors, fitted = {}) {
  // The boot lid, on a hinge at the back of the cabin, over a dark opening that only shows when the
  // lid is up. The lid's underside sits exactly on the body's top face, and that is fine: it faces
  // down and is culled before it can fight anything (see the coplanar notes in CLAUDE.md).
  // Every part is named for the native port's kit (docs/native.md), which poses them by name.
  const bootHinge = new THREE.Group();
  bootHinge.name = 'taxi-boot-hinge';
  const bootX = BODY ? BODY.hingeX(-1) : BOOT_HINGE_X;
  const hoodX = BODY ? BODY.hingeX(1) : HOOD_HINGE_X;
  bootHinge.position.set(bootX, BODY_TOP, 0);
  const lidGeo = new THREE.BoxGeometry(BOOT_LEN, LID_T, CAR_W * 0.94);
  lidGeo.translate(-BOOT_LEN / 2, LID_T / 2, 0);
  const lid = new THREE.Mesh(
    BODY ? BODY.lid(-1).translate(-bootX, -BODY_TOP, 0)
      : mergeGeometries([bakeColor(lidGeo, color('taxiBody')), ...lidChequer(DECK_BOOT, BOOT_HINGE_X)]),
    propMaterial({ smooth: Boolean(BODY) }),
  );
  lid.name = 'taxi-boot-lid';
  lid.castShadow = true;
  lid.receiveShadow = true;
  lid.userData.pickable = 'taxi';
  bootHinge.add(lid);
  const holeGeo = new THREE.BoxGeometry(BOOT_LEN * 0.9, 0.02, CAR_W * 0.82);
  holeGeo.translate(BOOT_HINGE_X - BOOT_LEN / 2, BODY_TOP + 0.01, 0);
  const hole = new THREE.Mesh(BODY ? BODY.opening(-1) : bakeColor(holeGeo, color('taxiTrim')), propMaterial());
  hole.name = 'taxi-boot-hole';
  hole.userData.pickable = 'taxi';
  setShown(bootHinge, false);
  setShown(hole, false);
  group.add(bootHinge, hole);

  // The bonnet, the boot's mirror image off the other end of the cabin: hinged at the foot of the
  // windscreen, running forward to the nose, over an opening of its own.
  const hoodHinge = new THREE.Group();
  hoodHinge.name = 'taxi-hood-hinge';
  hoodHinge.position.set(hoodX, BODY_TOP, 0);
  const hoodGeo = new THREE.BoxGeometry(HOOD_LEN, LID_T, CAR_W * 0.94);
  hoodGeo.translate(HOOD_LEN / 2, LID_T / 2, 0);
  const hood = new THREE.Mesh(
    BODY ? BODY.lid(1).translate(-hoodX, -BODY_TOP, 0)
      : mergeGeometries([bakeColor(hoodGeo, color('taxiBody')), ...lidChequer(DECK_BONNET, HOOD_HINGE_X)]),
    propMaterial({ smooth: Boolean(BODY) }),
  );
  hood.name = 'taxi-hood-lid';
  hood.castShadow = true;
  hood.receiveShadow = true;
  hood.userData.pickable = 'taxi';
  hoodHinge.add(hood);
  const bayGeo = new THREE.BoxGeometry(HOOD_LEN * 0.9, 0.02, CAR_W * 0.82);
  bayGeo.translate(HOOD_HINGE_X + HOOD_LEN / 2, BODY_TOP + 0.01, 0);
  const bay = new THREE.Mesh(BODY ? BODY.opening(1) : bakeColor(bayGeo, color('taxiTrim')), propMaterial());
  bay.name = 'taxi-hood-bay';
  bay.userData.pickable = 'taxi';
  setShown(hoodHinge, false);
  setShown(bay, false);
  group.add(hoodHinge, bay);

  // The chequer on the shut bonnet and boot, off the shell and on meshes of their own so a lid that
  // opens can take its chequer with it. While they were merged into the shell they stayed put when
  // the lid swung up, and stood 0.036 over the body's top plane — clean through the 0.02 opening
  // laid over it, so a wreck's engine bay wore the bonnet's stripe. The lids carry the same cells
  // (lidChequer), and each of these goes when its lid comes out. On the shell's own material.
  // The new body's are the whole shut lid, checks and all, on the same terms.
  const shutChequer = (run, name) => {
    const plates = BODY ? [BODY.lid(run === DECK_BONNET ? 1 : -1)] : deckChequer(run);
    const mesh = new THREE.Mesh(mergeGeometries(plates), chrome);
    mesh.name = name;
    plates.forEach((p) => p.dispose());
    // Receives but does not cast: plates 0.036 proud of a deck the shell already casts from have
    // nothing to shade but the deck under them, and a caster that thin shades itself (CLAUDE.md on
    // thin shells). Casting was a draw a frame each in the shadow pass for nothing on screen.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.pickable = 'taxi';
    group.add(mesh);
    return mesh;
  };
  const bonnetChequer = shutChequer(DECK_BONNET, 'taxi-bonnet-chequer');
  const bootChequer = shutChequer(DECK_BOOT, 'taxi-boot-chequer');
  // The bonnet with a motor through it: still there on the new body, checked only down its nose.
  const bonnets = BODY ? [bonnetChequer.geometry, BODY.lid(1, true)] : [];
  const showBonnet = () => {
    bonnetChequer.visible = !hoodHinge.visible && (BODY ? !fitted.jet : !fitted.engine);
    if (!BODY) return;
    const geometry = bonnets[fitted.engine ? 1 : 0];
    bonnetChequer.geometry = geometry;
    for (const child of bonnetChequer.children) if (child.isMesh) child.geometry = geometry;
  };

  // Loose lamps, one per corner. Every pod hangs at one of four corners (a rear corner carries its
  // brake pod and its indicator on the same anchor), and the pods at a loose corner ride the housing
  // rather than their anchor, so they still light, blink and brake — just from down on the wire.
  const lamps = new Map();
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const pods = lightPods.filter((pod) => Math.sign(pod.position.x) === sx
        && Math.sign(pod.position.z) === sz);
      const home = pods[0].position.clone();
      const socket = lampSocket(home, sx);
      const housingGeo = new THREE.BoxGeometry(...LAMP_SIZE);
      const housing = new THREE.Mesh(
        bakeColor(housingGeo, color(sx > 0 ? 'taxiSign' : 'lightRed')), propMaterial(),
      );
      const corner = `${sx > 0 ? 'front' : 'rear'}-${sz > 0 ? 'right' : 'left'}`;
      housing.name = `taxi-lamp-housing-${corner}`;
      housing.castShadow = true;
      housing.userData.pickable = 'taxi';
      // A thin dark bar from the socket down, scaled to the wire's length and turned with it.
      const wireGeo = new THREE.BoxGeometry(0.05, 1, 0.05);
      wireGeo.translate(0, -0.5, 0);
      const wire = new THREE.Mesh(bakeColor(wireGeo, color('taxiTrim')), propMaterial());
      wire.name = `taxi-lamp-wire-${corner}`;
      wire.position.copy(socket);
      wire.userData.pickable = 'taxi';
      setShown(housing, false);
      setShown(wire, false);
      group.add(housing, wire);
      lamps.set(`${sx},${sz}`, { pods, home, socket, housing, wire });
    }
  }
  const lampAt = new THREE.Vector3();

  // The windscreen, after the driver has gone through it (game/ejection.js). The cabin is one dark
  // glass box, so what says *broken* is the pane going pale — crazed safety glass turns milky — with
  // a ragged dark hole on the driver's side where the figure went out. The pale runs up over the
  // front of the roof as well: the cabin's front face is near-vertical, so a taxi facing away from the
  // camera shows none of it, and the roof is the one surface every crash-cam angle can see.
  //
  // Plates laid over the cabin rather than a change to its colour, because the cabin is merged into
  // the shell. Each stands 0.01 proud of the face under it and the hole 0.01 proud of the plate:
  // they overlap, so they must not share a plane (CLAUDE.md on coplanar surfaces). The hole is a
  // CircleGeometry turned to face +X with its rim jittered radially, so its winding is three's and
  // the jitter cannot reverse a triangle.
  const screenParts = [];
  const paneFront = new THREE.BoxGeometry(0.01, SCREEN_TOP - SCREEN_LOW, SCREEN_HALF_W * 2);
  paneFront.translate(SCREEN_X + 0.01, (SCREEN_LOW + SCREEN_TOP) / 2, 0);
  // The plates lean with the screen (SCREEN_RAKE); the roof plate slides back by the roof edge's lean.
  screenParts.push(bakeColor(rakeBack(paneFront), color('crazedGlass')));
  const paneRoof = new THREE.BoxGeometry(SCREEN_ROOF, 0.01, SCREEN_HALF_W * 2);
  paneRoof.translate(SCREEN_X - SCREEN_ROOF / 2 - SCREEN_RAKE * (CABIN_TOP - SCREEN_FOOT), CABIN_TOP + 0.01, 0);
  screenParts.push(bakeColor(paneRoof, color('crazedGlass')));
  const holeRim = new THREE.CircleGeometry(SCREEN_HOLE_R, 9);
  const rim = holeRim.attributes.position;
  for (let k = 1; k < rim.count; k++) {
    // Vertex 0 is the centre; the rim's first and last vertices are the same point, so jitter by
    // angle rather than by index or the seam tears open (CLAUDE.md: jitter by position).
    const a = Math.atan2(rim.getY(k), rim.getX(k));
    const r = 0.7 + 0.45 * Math.abs(Math.sin(a * 2.3 + 0.8));
    rim.setXY(k, rim.getX(k) * r, rim.getY(k) * r);
  }
  holeRim.rotateY(Math.PI / 2);
  holeRim.translate(SCREEN_X + 0.02, SCREEN_HOLE_Y, SCREEN_HOLE_Z);
  screenParts.push(bakeColor(rakeBack(holeRim), color('taxiTrim')));
  const brokenScreen = new THREE.Mesh(BODY ? BODY.brokenScreen(SCREEN_HOLE_Y, SCREEN_HOLE_Z, SCREEN_HOLE_R)
    : mergeGeometries(screenParts.map((g) => (g.index ? g.toNonIndexed() : g))), propMaterial());
  brokenScreen.name = 'taxi-broken-screen';
  brokenScreen.userData.pickable = 'taxi';
  setShown(brokenScreen, false);
  group.add(brokenScreen);

  // The bumper: the chrome bar hinged at one corner, its free end down on the tarmac. The geometry
  // runs from the hinge along −z; the other side is the same bar turned half round about the hinge,
  // which keeps the winding (a mirror by negative scale would not).
  const bumperHinge = new THREE.Group();
  bumperHinge.name = 'taxi-bumper-hinge';
  bumperHinge.rotation.order = 'YXZ';
  const barGeo = new THREE.BoxGeometry(BUMPER_D, BUMPER_H, BUMPER_LEN);
  barGeo.translate(0, 0, -BUMPER_LEN / 2);
  const bar = new THREE.Mesh(setFinish(bakeColor(barGeo, color('bumperChrome')), FINISH.METAL), chrome);
  bar.name = 'taxi-bumper-bar';
  bar.castShadow = true;
  bar.userData.pickable = 'taxi';
  bumperHinge.add(bar);
  setShown(bumperHinge, false);
  group.add(bumperHinge);
  // Every piece in the ghost stencil mask, or it counts as an occluder of the shell's rim: a lid
  // swung up sits inside the shell's 0.3 hull, and the rim traced itself right across it — the
  // wheels' rocker-panel streak again (see addGhostOutline(shell)). Mask only, no rim: a thin panel
  // cannot carry a hull (see addGhostMask), and each mask inherits its part's zero scale while the
  // part is put away, so an undamaged car stamps nothing extra.
  for (const part of [lid, hole, hood, bay, bar, brokenScreen, bonnetChequer, bootChequer]) addGhostMask(part);
  for (const lamp of lamps.values()) { addGhostMask(lamp.housing); addGhostMask(lamp.wire); }

  const tipLocal = new THREE.Vector3(0, -BUMPER_H / 2, -BUMPER_LEN);

  // The body's paint — the shell's own material (bumpers share it) and the two lids — for wear.
  const paint = [chrome, lid.material, hood.material];
  // The chipped paint (geometry/taxiscratches.js): a patch on the same three materials.
  const scratches = chipPaint({ shell: chrome, hood: hood.material, boot: lid.material, hoodX, bootX });
  const CLEAN = new THREE.Color(1, 1, 1);
  const GRIME = color('taxiGrime');
  const FLASH = color('taxiHitFlash');

  return {
    /**
     * Hang the lamp at corner (sx, sz) — sx +1 the nose, sz +1 the right — out of its socket at
     * `angle` radians off vertical (positive swings it toward the nose), or pass null to put it
     * back where it belongs.
     */
    setLamp(sx, sz, angle) {
      const lamp = lamps.get(`${sx},${sz}`);
      const loose = angle != null;
      setShown(lamp.housing, loose);
      setShown(lamp.wire, loose);
      if (loose) lamp.wire.scale.y = LAMP_WIRE;
      if (!loose) {
        for (const pod of lamp.pods) { pod.position.copy(lamp.home); pod.rotation.set(0, 0, 0); }
        return;
      }
      lampHang(lamp.socket, angle, lampAt);
      lamp.housing.position.copy(lampAt);
      lamp.housing.rotation.z = angle;
      lamp.wire.rotation.z = angle;
      for (const pod of lamp.pods) { pod.position.copy(lampAt); pod.rotation.z = angle; }
    },
    /** Snap the wing mirror on `side` (+1 right, −1 left) off, or put it back with `on` true. */
    setMirror(side, on) {
      const mirror = mirrors.get(side);
      if (mirror) mirror.visible = on;
    },
    /** For the headless check. */
    mirrors,
    /** The boot lid's opening angle in radians, or null to put it away altogether. */
    setBoot(angle) {
      // The rider magnet, the ejector seat, the spoiler and the rocket engine are bolted to the lid, and go up and down with it.
      const loaded = !this.loadLoose && (fitted.magnet || fitted.eject || fitted.spoiler || fitted.jet);
      const shown = angle != null && !(PARTS_HOLD && loaded);
      setShown(bootHinge, shown);
      setShown(hole, shown);
      bootChequer.visible = !shown;
      const drawn = shown ? angle * (loaded ? TRUNK_LOADED : 1) : 0;
      if (shown) bootHinge.rotation.z = -drawn;
      this.onBoot?.(drawn);
    },
    /** The bonnet's opening angle in radians (free edge up), or null to put it away. */
    setHood(angle) {
      const strapped = fitted.glove && fitted.bar;
      // The old box body's hot rod has no bonnet at all, only the motor. The rocket's red one is shut paint, no motor.
      const red = Boolean(BODY && fitted.jet);
      const motor = fitted.engine && !red;
      const sprung = angle != null && !(PARTS_HOLD && (motor || strapped)) && (Boolean(BODY) || !motor);
      const drawn = sprung ? angle * Math.min(strapped ? HOOD_STRAPPED : 1, motor ? HOOD_MOTOR : 1) : 0;
      // The hot rod's bonnet, the one with the hole for the motor, is the shut one swung about the same
      // hinge: it is modeled in the car's own space, so its origin goes round as well.
      const shown = sprung && !motor && !red;
      setShown(hoodHinge, shown);
      setShown(bay, sprung);
      showBonnet();
      // +z lifts the free end here, where it runs forward of the hinge; the boot's runs back.
      if (shown) hoodHinge.rotation.z = drawn;
      const swung = motor ? drawn : 0;
      bonnetChequer.rotation.z = swung;
      bonnetChequer.position.set(...this.hoodSwing(swung));
      this.onHood?.(drawn);
    },
    /**
     * Hang a bumper by its corner on `side` (+1 right, −1 left) at `end` (+1 the nose, −1 the tail),
     * its free end across the car on the road and `lift` radians short of resting there — or pass
     * side 0 to put it away.
     */
    setBumper(side, where = -1, lift = 0) {
      // A bull bar does not come off, so a car wearing one drags its back bumper instead.
      const end = fitted.bar ? -1 : where;
      setShown(bumperHinge, Boolean(side));
      for (const [at, bumper] of bumpers) bumper.visible = (!side || at !== end) && !(at > 0 && fitted.bar);
      if (!side) return;
      hingeTo(CAR_LEN, CAR_W, side, end, lift, bumperHinge.position, bumperHinge.rotation);
    },
    /** World position of the bumper's dragging end, for the sparks. Needs a current matrixWorld. */
    bumperTip(target) {
      return bar.localToWorld(target.copy(tipLocal));
    },
    /**
     * The body's wear, 0 clean to 1 wrecked: a multiply toward `taxiGrime` on the shell and both
     * lids, so a lid swung open is the same dirty yellow as the car it came off.
     */
    setGrime(t) {
      for (const m of paint) m.color.copy(CLEAN).lerp(GRIME, t);
    },
    /**
     * The chipped paint, by corner — a Map of `${end},${side}` → 0..1.
     * See geometry/taxiscratches.js.
     */
    setWear(levels) {
      scratches.setWear(levels);
    },
    /** For the headless check. */
    scratches,
    /** The hit flash, 0..1 — an emissive `taxiHitFlash` on the same three. */
    setFlash(amount) {
      for (const m of paint) m.emissive.copy(FLASH).multiplyScalar(amount);
    },
    /** Put everything back — a new run, or a repair. */
    reset() {
      this.setGrime(0);
      this.setFlash(0);
      scratches.setWear(new Map());
      for (const [key] of lamps) this.setLamp(...key.split(',').map(Number), null);
      this.setBoot(null);
      this.setHood(null);
      setShown(bumperHinge, false);
      for (const [at, bumper] of bumpers) bumper.visible = !(at > 0 && fitted.bar);
      for (const mirror of mirrors.values()) mirror.visible = true;
      setShown(brokenScreen, false);
    },
    hoodX,
    /** Where the origin of a lid modeled in the car's own space goes as it opens to `angle`. */
    hoodSwing: (angle) => [hoodX - hoodX * Math.cos(angle) + BODY_TOP * Math.sin(angle),
      BODY_TOP - hoodX * Math.sin(angle) - BODY_TOP * Math.cos(angle), 0],
    /** Told the hood's angle whenever it is set, 0 for shut: the glove is bolted to it. */
    onHood: null,
    /** ...and the trunk lid's, for what is bolted to that. */
    onBoot: null,
    /** Whether what was on the trunk is in the air (game/partloss.js), so the lid is its own again. */
    loadLoose: false,
    bootX,
    /** The two lids and where each hangs, for the chameleon paint. */
    lids: [{ mesh: lid, x: bootX }, { mesh: hood, x: hoodX }],
    /** The new body's shut lids, which are painted too. */
    shutLids: BODY ? [...bonnets, bootChequer.geometry] : [],
    /** Put the shut bonnet right for the motor that is or is not through it. */
    showBonnet,
    /** For the headless check. */
    screen: brokenScreen,
    /** The windscreen the driver went out through — see `brokenScreen`. */
    breakScreen() {
      setShown(brokenScreen, true);
    },
  };
}
