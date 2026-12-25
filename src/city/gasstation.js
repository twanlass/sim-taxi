import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { color, jitterColor } from '../palette.js';
import { glaze, glassMeshes } from './buildings.js';
import { MAT, fillMat, patchProc, stampMat } from './procmat.js';
import { openSignParts } from './vetclinic.js';
import { bubbleWordGeometry } from './donutshop.js';
import { GAS_MODE, LOT_Y, box, roadsideCorner, span } from './roadside.js';
import { chainCurves } from './burgerjoint.js';
import { arcCurve, lineCurve } from './curves.js';
import { DIR, LANE_TO_KERB, isSegmentClosed, junctionReach, lineX } from './grid.js';

// The gas station: a convenience store on the block's −X half, a canopy over one pump island (two
// pumps in a row along it) on its +X half (resting on the store's parapet at its inner end), a pylon sign, and the inflatable tube man on the corner (game/tubeman.js). Tyler
// asked for it beside the car wash to compare the two (2026-10-17): "a simple convenience store on
// half and two pumps on the other half". Every city builds it now (`GAS_MODE` in city/roadside.js).
//
// **The taxi drives through it** (2026-11-29, Tyler: "a tappable structure that you can drive
// through"). The lane runs straight through the block toward +Z: in off the −Z road's +X lane with a
// right turn, under the canopy, and out over the +Z kerb with a right turn onto that road's −X lane,
// with most of the block's width before the next hold line. The pump island stands on the lane's
// +X side, along the canopy's outer edge with its columns holding that edge up at the
// corners (Tyler, 2026-11-29), and nothing crosses it.
//
// Until 2026-12-22 it was the burger joint's lane, run the other way: in off the +Z road, down −Z,
// and out through the **+X** kerb, which cut across the canopy's far corner. The island had to stop
// 3.4 short of it, so the far post stood under the middle of the roof with both pumps bunched in
// front (Tyler: "move the far post and space out the pumps"). Turning the lane round is what freed
// the corner. The tube man stays with the car
// wash. `?gas=classic` is the old island, the tube man and no lane.
//
// **Which way it faces is settled by the camera.** Only +X and +Z faces are ever seen, so the store
// stands against the −X−Z corner with its windows on +Z, and the canopy sits toward +X, level
// with the store front to back, so the tube man's +Z corner stays open in front of everything.

const STORE_IN = 0.8;            // off the block's −X and −Z edges
/**
 * Deep, along Z. 6.6 so the island under the canopy's outer edge holds **two** pumps in a row
 * (Tyler, 2026-12-22: "give the gas station a second pump ... make the roof or building a little
 * wider"); it was 5.4.
 */
const STORE_D = 6.8;
const STORE_GAP = 0.4;           // short of the block's middle on X
// The store's roof stands at the canopy's underside and its fascia tops out where the canopy's does
// (asked for 2026-11-28: "align the roof heights"): STORE_H = CAN_H, PARAPET = CAN_T, so the two
// green bands read as one continuous roofline instead of two stepped ones.
const STORE_H = 3.9;
const PARAPET = 0.7;             // the fascia band over the roofline

// --- The canopy --------------------------------------------------------------------
const CAN_IN_X = 0.5;            // off the +X kerb
const CAN_GAP = 0.3;             // past the block's middle
/**
 * The canopy runs the store's own Z span, front to back (asked for 2026-11-28: "align w/ the
 * mart"), so its depth is STORE_D. Its underside height was first a sightline out of the +Z edge
 * (a pump's face 2.25 in under a 5.4-deep canopy needed 3.72 of ceiling); since the island moved to
 * the canopy's outer +X edge the line out leaves across *that* edge instead, under a unit away, so
 * the deeper canopy costs the back pump nothing. The probe fires a ray from every pump to check.
 */
const CAN_H = STORE_H;
const CAN_T = PARAPET;           // the deck plus its fascia
const CAN_DIP = 0.15;            // how far the roof panel sinks below its lip
const CAN_LIP = 0.35;            // the lip's width round the edge
/**
 * The roof panel falls this far, back to front. The seam pattern runs its ribs down the face's own
 * fall line (`onPlane` in city/procmat.js) and a level face has none, so it would draw one flat tone.
 * It has to stay under `CAN_DIP` less the panel's 0.02, or the back edge comes up through the lip.
 */
const ROOF_FALL = 0.1;
const ISLAND_SPREAD = 1.5;       // each island off the canopy's middle, along X
const ISLAND = { w: 0.7, l: 3.4, h: 0.15 };
const PUMP = { w: 0.55, l: 0.9, h: 1.5 };
/**
 * Each of the island's two pumps off its middle, along Z: 2.5 of daylight between them and 0.17 to
 * each column. A pump has to stay 0.73 short of the column in front of it, middle to middle, or
 * the column cuts the sightline off its face (the probe's ray).
 */
const PUMP_SPREAD = 1.7;

// --- The pump lane (see the note at the top) -------------------------------------------
/**
 * The lane's centre, in from the +X kerb. 0.3 more than the burger joint's 3.0: the island starts
 * right inside the entrance, and the outer nose of a car still turning in swings 0.57 wider than its
 * side does on the straight. At 3.0 it passed the back bollard by 0.02.
 */
const LANE_INSET = 3.3;
/** Both quarter turns, tangent to a lane two units off its kerb — the joint's `TURN_R`. */
const TURN_R = LANE_TO_KERB;
/** The lane driven backwards (`reverse`): how far outside the front kerb it starts, and how far
 *  past the back one it turns. */
const REVERSE_IN = 1.5;
const REVERSE_OUT = 0.35;
/**
 * The pump island stands along the canopy's outer (+X) edge, its columns holding up that edge
 * (Tyler, 2026-11-29: "move the roof pillars and pump stuff to the outside edge"): this far in from
 * the canopy's end. The lane passes on its −X side with 0.7 of daylight between the drawn taxi
 * (1.7 × TAXI_SCALE 1.18 wide) and the island.
 */
const ISLAND_OUT = 0.4;
/** ...and this far in from the canopy's edge at each end, a post just inside it. 0.3 put the posts
 *  right under the corners (Tyler, 2026-12-21: "bring in the posts from either end just a bit"). */
const ISLAND_END = 0.8;

const SIGN_IN = 1.0;
const SIGN_H = 5.4;              // to the panel's middle, before SIGN_SCALE
/** The whole pylon, pole and panel, scaled up about its foot (Tyler, 2026-11-29: "by 1.25"). */
const SIGN_SCALE = 1.25;
/**
 * **The pylon is not solid, and it waggles when the taxi goes through it** (Tyler, 2026-12-22:
 * "make the sign not collidable ... when you drive through it, let's have the sign kind of waggle a
 * little bit like the trees do"). It is its own mesh on a pivot at its foot, out of the shell, so it
 * stays out of the free-drive collider (main.js builds that from `meshes`) and can lean as a whole.
 * Not the trees' vertex shader (game/treesway.js): that exists because the trees are a few hundred
 * vertices of one merged mesh; this is one object, so the lean is one rotation on the CPU.
 *
 * The lean is a damped spring on a 2D tilt (radians, x and z of the direction the top goes), so a
 * second hit before the first has rung out adds to it rather than restarting it. A hit kicks the
 * tilt's rate along the car's travel by `SIGN_KICK` times its strength (1 at the gas top). A pole is
 * stiffer than a sapling: at strength 1 the first swing tops out ~0.11 rad (6°), which moves the
 * panel ~0.9 at its middle and the top ~1 unit, against a tree's 2; ~1.6 swings a second and 7%
 * left after one.
 */
const SIGN_FREQ = 10;
const SIGN_DECAY = 2.6;
const SIGN_KICK = 1.65;
/** The most a single tilt can reach, rad, however many hits stack up. */
const SIGN_TILT_MAX = 0.3;
/** The pole's half-width as drawn, for main.js's hit test. */
export const SIGN_POLE_R = 0.15 * SIGN_SCALE;

/** Every number about a gas station, derived from its block. */
export function gasStationSite(block, mode = GAS_MODE) {
  const { x0, x1, z0, z1, cx } = block.bounds;
  const pump = mode !== 'classic';
  const laneX = x1 - LANE_INSET;
  const store = { x0: x0 + STORE_IN, x1: cx - STORE_GAP, z0: z0 + STORE_IN, z1: z0 + STORE_IN + STORE_D };
  // The canopy reaches back over the gap to rest on the store's +X parapet band (asked for
  // 2026-11-28: "attach the roof to the shop for support"), in place of the inner island's columns.
  // Its underside (CAN_H) is the parapet's top, so it sits on the band's 0.3-wide top.
  const canopy = { x0: store.x1 - 0.3, x1: x1 - CAN_IN_X, z0: store.z0, z1: store.z1 };
  // The one remaining island stays where the outer of the old pair stood: the old bay's middle,
  // measured from where the canopy used to start, plus ISLAND_SPREAD.
  const bayX = (cx + CAN_GAP + canopy.x1) / 2;
  const canopyZ = (canopy.z0 + canopy.z1) / 2;
  let island = { x: bayX + ISLAND_SPREAD, z: canopyZ, l: ISLAND.l };
  if (pump) {
    const front = canopy.z1 - ISLAND_END;
    const back = canopy.z0 + ISLAND_END;
    island = { x: canopy.x1 - ISLAND_OUT - ISLAND.w / 2, z: (front + back) / 2, l: front - back };
  }
  // Two pumps in a row on the drive-through's island; the classic one keeps its single pump.
  island.pumps = pump ? [island.z - PUMP_SPREAD, island.z + PUMP_SPREAD] : [island.z];
  return {
    ...(pump ? pumpLane(block, laneX, island.pumps[1]) : { path: null }),
    bi: block.bi,
    bj: block.bj,
    bounds: block.bounds,
    store,
    canopy,
    // One island: the inner pump and its columns came out with the canopy resting on the store.
    islands: [island],
    // The tube man stays with the car wash (Tyler, 2026-11-29); the classic station keeps him.
    tubeMan: pump ? null : roadsideCorner(block),
    sign: { x: x0 + SIGN_IN, z: z1 - SIGN_IN },
    focus: { x: (x0 + x1) / 2, z: (z0 + z1) / 2 },
  };
}

/**
 * The lane through the forecourt, in the shape `createDriveThru` (game/drivethru.js) drives: one
 * chained path from the road to the road, the arc lengths of the two kerbs and the stop, the lane
 * it is reached by and the one it hands back to. `path: null` when either road is closed — a park
 * district can close one, and `chooseRoadsideBlock` only prefers blocks where both are open.
 */
function pumpLane(block, laneX, pumpZ) {
  const { z0, z1 } = block.bounds;
  if (isSegmentClosed(block.bi, block.bj, DIR.PX) || isSegmentClosed(block.bi + 1, block.bj + 1, DIR.NX)) {
    return { path: null };
  }
  // Each arc's centre one radius to the car's right: two right turns, both on the lane's −X side.
  const entryArc = arcCurve({ x: laneX - TURN_R, z: z0 }, TURN_R, -Math.PI / 2, Math.PI / 2);
  const run = lineCurve({ x: laneX, z: z0 }, { x: laneX, z: z1 });
  const mergeArc = arcCurve({ x: laneX - TURN_R, z: z1 }, TURN_R, 0, Math.PI / 2);
  const path = chainCurves([entryArc, run, mergeArc]);
  const enterS = entryArc.length;
  const exitS = enterS + run.length;
  // The stop: the car's middle level with the front pump, the further one along the lane, which
  // leaves the back pump to the car queued behind it (`GAP` in game/drivethru.js, 4.2).
  const pumpS = enterS + (pumpZ - z0);
  const point = mergeArc.at(mergeArc.length);
  // The same lane the other way, for a free-driven taxi that pulls in off the front (Joystick mode:
  // `site.reverse` in game/drivethru.js). In over the +Z kerb, out over the −Z one and right onto
  // that road's +X lane. It lands `REVERSE_OUT` + its radius from the +X kerb, inside the hold line,
  // which would be a car running the light on the lanes; only a free taxi is ever sent this way, and
  // no signal binds it. The turn waits until the car's middle is `REVERSE_OUT` past the kerb, so its
  // inner side swings clear of the back post.
  const revR = TURN_R - REVERSE_OUT;
  const revRun = lineCurve({ x: laneX, z: z1 + REVERSE_IN }, { x: laneX, z: z0 - REVERSE_OUT });
  const revArc = arcCurve({ x: laneX + revR, z: z0 - REVERSE_OUT }, revR, Math.PI, Math.PI / 2);
  const revPath = chainCurves([revRun, revArc]);
  const revPoint = revArc.at(revArc.length);
  const revExitS = REVERSE_IN + (z1 - z0);
  const reverse = {
    path: revPath,
    enterS: REVERSE_IN,
    exitS: revExitS,
    holdS: revExitS,
    stops: [REVERSE_IN + (z1 - pumpZ)],
    merge: {
      point: revPoint,
      d: DIR.PX,
      i: block.bi + 1,
      j: block.bj,
      back: (lineX(block.bi + 1) - junctionReach(DIR.PX, block.bi + 1, block.bj)) - revPoint.x,
    },
  };
  return {
    reverse,
    laneX,
    turnR: TURN_R,
    path,
    enterS,
    exitS,
    pumpZ,
    pumpS,
    /** One stop, at the pump — game/drivethru.js takes a list. */
    stops: [pumpS],
    holdS: exitS,
    entry: entryArc.at(0),
    approach: { d: DIR.PX, i: block.bi + 1, j: block.bj },
    merge: {
      point,
      d: DIR.NX,
      i: block.bi,
      j: block.bj + 1,
      back: point.x - (lineX(block.bi) + junctionReach(DIR.NX, block.bi, block.bj + 1)),
    },
  };
}

/** What the model workshop finds this landmark by (src/workshop/catalog.js, `LANDMARKS`). */
// `glow`: what blooms, at which kind (game/bloom.js) — read by main.js and the bench alike.
export const LANDMARK = {
  id: 'gas', label: 'Gas station', create: createGasStation,
  glow: (g) => [[g.glow, 'window'], [g.neon, 'window'], [g.signNeon, 'window']],
};

/** The roof's gray panel: a 0.02 sheet whose top climbs `ROOF_FALL` to the back edge (`z0`). */
function roofPanel(x0, x1, y, z0, z1, col) {
  const geo = span(x0, x1, y, y + 0.02, z0, z1, col);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > y + 0.01 && pos.getZ(i) < (z0 + z1) / 2) pos.setY(i, pos.getY(i) + ROOF_FALL);
  }
  geo.computeVertexNormals();
  return geo;
}

export function createGasStation(block, rng, mode = GAS_MODE) {
  const site = gasStationSite(block, mode);
  const { store: s, canopy: c } = site;
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const green = color('gasGreen');
  const stripe = color('gasStripe');
  const white = color('gasWhite');
  const trim = color('gasTrim');
  const dark = color('gasPumpScreen');

  // No forecourt slab: the dark asphalt that covered the block came off (Tyler, 2026-11-29: "remove
  // dark asphalt"), so the lot is the block's own pavement. Its colour is still drawn from the rng so
  // every jitter after it lands where it did.
  jitterColor(color('gasLot'), rng, { l: 0.02 });
  const parts = [];

  // --- The store ---------------------------------------------------------------------
  const top = base + STORE_H;
  const roofPanelY = top + PARAPET - CAN_DIP;   // the gray panel's level, below the lip
  parts.push(
    // Plaster walls (Tyler, 2026-12-05, Edit mode).
    stampMat(span(s.x0, s.x1, base, top, s.z0, s.z1, jitterColor(color('gasStoreWall'), rng, { l: 0.03 })),
      { side: MAT.STUCCO, x: s.x0, z: s.z0 }),
    // A unit on the roof, so the roof is not a blank.
    box(1.1, 0.6, 0.8, (s.x0 + s.x1) / 2 - 0.6, roofPanelY, s.z0 + 1.4, color('gasRoofUnit')),
  );
  // --- One roof over the store and the canopy (asked for 2026-11-28: "make the roof one mesh so that
  // the gray continues across the mart and pump station"). A single green block spans both, sunk
  // panel and lip round the whole edge, so the gray panel runs unbroken from the store's back wall
  // to the canopy's far end with no parapet standing between them. The block overhangs the store's
  // front by 0.12 and its back and left by 0.1, as the old band did.
  const rx0 = s.x0 - 0.1;
  const rx1 = c.x1;
  const rz0 = s.z0 - 0.1;
  const rz1 = s.z1 + 0.12;
  const rimY = top + PARAPET;
  parts.push(
    span(rx0, rx1, top, roofPanelY, rz0, rz1, green),
    span(rx0, rx1, roofPanelY, rimY, rz0, rz0 + CAN_LIP, green),
    span(rx0, rx1, roofPanelY, rimY, rz1 - CAN_LIP, rz1, green),
    span(rx0, rx0 + CAN_LIP, roofPanelY, rimY, rz0 + CAN_LIP, rz1 - CAN_LIP, green),
    span(rx1 - CAN_LIP, rx1, roofPanelY, rimY, rz0 + CAN_LIP, rz1 - CAN_LIP, green),
    // The gray panel, 0.02 over the block's top so it is not a tie with it. Standing seam metal,
    // like the burger joint's canopy (Tyler, 2026-12-22: "so it's not flat gray"): the flat roof
    // pattern it wore before is a few percent of tone from sheet to sheet, and over one roof this
    // wide it read as plain gray.
    stampMat(roofPanel(rx0 + CAN_LIP, rx1 - CAN_LIP, roofPanelY, rz0 + CAN_LIP, rz1 - CAN_LIP, trim),
      { top: MAT.SEAM, x: rx0, z: rz0 }),
    // The yellow stripe along the front and the far end, at the one height all the way across.
    span(rx0, rx1 + 0.02, top + 0.12, top + 0.3, rz1, rz1 + 0.02, stripe),
    span(rx1, rx1 + 0.02, top + 0.12, top + 0.3, rz0 - 0.02, rz1 + 0.02, stripe),
  );
  // No skeleton "text" bars on the fascia: taken off 2026-11-28, so the band reads as plain green.
  // The store window, as the burger joint's: glazed pane (sky streaks), a trim sill, and a surround
  // in the wall's own colour standing 0.1 proud. Its pane and the OPEN sign's span match `winX0..winX1`.
  const winX0 = s.x0 + 0.4;
  const winX1 = s.x1 - 1.0 - 1.1;
  const winY0 = base + 0.6;
  const winY1 = base + 2.2;
  const surround = color('gasStoreWall');
  parts.push(
    glaze(span(winX0, winX1, winY0, winY1, s.z1, s.z1 + 0.06, color('window'))),
    span(winX0 - 0.1, winX1 + 0.1, winY0 - 0.1, winY0, s.z1, s.z1 + 0.14, trim),
    span(winX0 - 0.1, winX0, winY0, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
    span(winX1, winX1 + 0.1, winY0, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
    span(winX0, winX1, winY1, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
  );
  // The +X side window dressed the same way as the front one: glazed pane, trim sill, wall-coloured
  // surround 0.1 proud (it was a flat lit glow strip).
  const sideZ0 = s.z1 - 2.6;
  const sideZ1 = s.z1 - 0.4;
  parts.push(
    glaze(span(s.x1, s.x1 + 0.06, winY0, winY1, sideZ0, sideZ1, color('window'))),
    span(s.x1, s.x1 + 0.14, winY0 - 0.1, winY0, sideZ0 - 0.1, sideZ1 + 0.1, trim),
    span(s.x1, s.x1 + 0.1, winY0, winY1 + 0.1, sideZ0 - 0.1, sideZ0, surround),
    span(s.x1, s.x1 + 0.1, winY0, winY1 + 0.1, sideZ1, sideZ1 + 0.1, surround),
    span(s.x1, s.x1 + 0.1, winY1, winY1 + 0.1, sideZ0, sideZ1, surround),
  );
  // The door on the +Z front, by the +X end, with a mat in front of it.
  const doorX = s.x1 - 1.0;
  // The burger joint's door at store scale: a glass leaf in an aluminium frame, each layer 0.02
  // proud of the one under it, with a push bar on two standoffs across it at hand height. Sized to
  // stay under the green band (2.65 up).
  const dl = doorX - 0.7;
  const dr = doorX + 0.7;
  parts.push(
    span(dl, dr, base, base + 2.4, s.z1 + 0.02, s.z1 + 0.1, color('burgerDoorFrame')),
    glaze(span(dl + 0.13, dr - 0.13, base + 0.13, base + 2.27, s.z1 + 0.1, s.z1 + 0.12,
      color('burgerDoorGlass')), { room: false }),
    span(dl + 0.25, dr - 0.25, base + 1.15, base + 1.23, s.z1 + 0.19, s.z1 + 0.25, color('burgerPushBar')),
    span(dl + 0.28, dl + 0.34, base + 1.15, base + 1.23, s.z1 + 0.12, s.z1 + 0.19, color('burgerPushBar')),
    span(dr - 0.34, dr - 0.28, base + 1.15, base + 1.23, s.z1 + 0.12, s.z1 + 0.19, color('burgerPushBar')),
  );
  // No painted bay lines out front (taken off 2026-11-28); two yellow curb blocks stand in their place,
  // one per stall, centred between where the lines were so the stalls still read as two bays.
  const stallStep = (s.x1 - s.x0 - 1.2) / 2;
  for (let n = 0; n < 2; n++) {
    const bx = s.x0 + 0.6 + (n + 0.5) * stallStep;
    parts.push(box(1.4, 0.18, 0.3, bx, LOT_Y, s.z1 + 1.1, color('gasParkingLine')));
  }

  // --- The canopy and the pumps ---------------------------------------------------------
  // The deck is the one roof block built with the store's (above); only its white soffit is here.
  parts.push(
    // The soffit starts clear of the parapet band it rests on, or its top would tie the band's.
    span(s.x1 + 0.2, c.x1 - 0.05, base + CAN_H - 0.02, base + CAN_H, c.z0 + 0.05, c.z1 - 0.05, white),
  );
  const screenParts = [];
  for (const isl of site.islands) {
    const { x, z } = isl;
    const ib = base + ISLAND.h;
    const L = isl.l;
    parts.push(box(ISLAND.w, ISLAND.h, L, x, base, z, color('gasIsland')));
    // Each pump: a white cabinet with a green cap, and a lit screen on each side.
    for (const pz of isl.pumps) {
      parts.push(box(PUMP.w, PUMP.h, PUMP.l, x, ib, pz, white));
      parts.push(box(PUMP.w + 0.06, 0.28, PUMP.l + 0.06, x, ib + PUMP.h, pz, green));
      for (const side of [-1, 1]) {
        const fx = x + side * (PUMP.w / 2);
        // The pump's screen is lit: it goes in the glow mesh (unlit, blooms) rather than the shell.
        screenParts.push(span(Math.min(fx, fx + side * 0.03), Math.max(fx, fx + side * 0.03),
          ib + 1.0, ib + 1.35, pz - 0.25, pz + 0.25, color('gasPumpGlow')));
      }
    }
    // The canopy's columns at the island ends, and a bollard guarding each.
    for (const end of [-1, 1]) {
      // Right at the island's ends on the short outer-edge island, so the front one stands clear of
      // the pump's sightline to the camera (the probe's pump check) rather than across it.
      const pz = z + end * (L / 2 - (site.path ? 0.15 : 0.3));
      parts.push(box(0.26, CAN_H - ISLAND.h, 0.26, x, ib, pz, white));
      const bollard = new THREE.CylinderGeometry(0.11, 0.11, 0.8, 8);
      bollard.translate(x, ib + 0.4, z + end * (L / 2 + 0.25));
      parts.push(bakeColor(bollard, color('gasBollard')));
    }
  }

  // --- The pylon sign: GAS on green, and a white price board under it ---------------
  // Built about the pole's foot, which is the pivot it leans on (`SIGN_FREQ` above).
  const sx = site.sign.x;
  const sz = site.sign.z;
  const panel = [box(0.3 * SIGN_SCALE, (SIGN_H - 1.2) * SIGN_SCALE, 0.3 * SIGN_SCALE, 0, 0, 0, trim)];
  const PW = 2.4;
  panel.push(bakeColor(new THREE.BoxGeometry(PW + 0.2, 1.4, 0.2).translate(0, 0.3, -0.02), trim));
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 1.2, 0.2).translate(0, 0.3, 0), green));
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 0.1, 0.22).translate(0, -0.18, 0), stripe));
  // Bubble letters like the donut shop's, scaled to fit the green above the stripe.
  const gas = bubbleWordGeometry('GAS', white);
  gas.scale(0.8, 0.8, 0.8);
  gas.translate(0, 0.38, 0.1);
  panel.push(gas);
  // A dark price board, so the neon on it reads.
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 0.9, 0.2).translate(0, -0.75, 0), dark));
  // Two price rows in red neon, drawn like the vet clinic's OPEN sign: a rounded-rectangle tube
  // frame round the digits, a capsule bar for the grade, and a capsule per digit inside the frame.
  const neonRed = color('gasNeon');
  const NEON_R = 0.025;
  const neonParts = [];
  const rrect = (w, h) => {
    const r = h * 0.3;
    const sh = new THREE.Shape();
    sh.moveTo(-w / 2 + r, -h / 2);
    sh.lineTo(w / 2 - r, -h / 2);
    sh.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0);
    sh.lineTo(w / 2, h / 2 - r);
    sh.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2);
    sh.lineTo(-w / 2 + r, h / 2);
    sh.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI);
    sh.lineTo(-w / 2, -h / 2 + r);
    sh.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5);
    const pts = sh.getSpacedPoints(40).map((p) => new THREE.Vector3(p.x, p.y, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 48, NEON_R, 5, true);
  };
  for (const row of [-0.55, -0.95]) {
    neonParts.push(bakeColor(rrect(1.1, 0.32).translate(0.45, row, 0.14), neonRed));
    const grade = new THREE.CapsuleGeometry(NEON_R * 1.5, 0.3, 3, 6);
    grade.rotateZ(Math.PI / 2);
    neonParts.push(bakeColor(grade.translate(-0.75, row, 0.14), neonRed));
    for (let d = 0; d < 3; d++) {
      const digit = new THREE.CapsuleGeometry(NEON_R * 1.5, 0.1, 3, 6);
      neonParts.push(bakeColor(digit.translate(0.15 + d * 0.3, row, 0.14), neonRed));
    }
  }
  neonParts.forEach((g) => g.deleteAttribute('uv'));
  const toSign = new THREE.Matrix4().compose(
    new THREE.Vector3(0, SIGN_H * SIGN_SCALE, 0),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4),
    new THREE.Vector3(SIGN_SCALE, SIGN_SCALE, SIGN_SCALE),
  );
  // The bubble letters carry no uvs, so the boxes drop theirs to merge with them. The pole is
  // already in place; everything else goes up onto it.
  panel.forEach((g, n) => {
    if (g.attributes.uv) g.deleteAttribute('uv');
    if (n > 0) g.applyMatrix4(toSign);
  });
  for (const g of neonParts) g.applyMatrix4(toSign);
  const signShell = new THREE.Mesh(mergeGeometries(fillMat(panel), false), patchProc(propMaterial()));
  panel.forEach((p) => p.dispose());
  signShell.castShadow = true;
  signShell.receiveShadow = true;
  signShell.name = 'gas-station-sign';
  const signNeon = new THREE.Mesh(mergeGeometries(neonParts, false), unlitMaterial({ vertexColors: true }));
  neonParts.forEach((p) => p.dispose());
  signNeon.name = 'gas-station-sign-neon';
  const signPivot = new THREE.Group();
  signPivot.name = 'gas-station-sign-pivot';
  signPivot.position.set(sx, base, sz);
  signPivot.add(signShell, signNeon);
  // The window's OPEN sign stays in the store's own neon mesh.
  const storeNeon = [];

  // One entrance anchor for the whole lot, so it rises as one object.
  const anchorX = block.bounds.cx;
  const anchorZ = block.bounds.cz;
  const rand = hash01(anchorX, anchorZ);
  const stampAll = (geo) => stampEntry(geo, anchorX, anchorZ, rand);
  parts.forEach(stampAll);
  // The door's pane is glazed like the burger joint's: onto the glass mesh with the sky streaks.
  const { solid, glass: glassPanes } = glassMeshes(parts, 'gas');
  const shell = new THREE.Mesh(mergeGeometries(fillMat(solid), false), patchProc(propMaterial()));
  solid.forEach((p) => p.dispose());
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'gas-station';

  // --- What is lit: the store's windows. Not the canopy's underside: the camera never sees it, and
  // panels lit there showed on the deck's top as pale squares in the first render.
  const glowParts = [
    // Both store windows are glass now; only the pump screens glow.
    ...screenParts,
  ];
  glowParts.forEach(stampAll);
  const glow = new THREE.Mesh(mergeGeometries(glowParts, false), unlitMaterial({ vertexColors: true }));
  glowParts.forEach((p) => p.dispose());
  glow.name = 'gas-station-glow';

  // The OPEN sign hung in the window, in front of the pane (z1 + 0.06) and behind the surround's face.
  for (const g of openSignParts('bar', 1.1)) {
    g.deleteAttribute('uv');
    g.translate((winX0 + winX1) / 2, (winY0 + winY1) / 2 + 0.1, s.z1 + 0.12);
    storeNeon.push(g);
  }
  // The OPEN sign's neon: unlit, its own mesh so it can bloom apart from the windows.
  storeNeon.forEach(stampAll);
  const neon = new THREE.Mesh(mergeGeometries(storeNeon, false), unlitMaterial({ vertexColors: true }));
  storeNeon.forEach((p) => p.dispose());
  neon.name = 'gas-station-neon';

  const group = new THREE.Group();
  group.name = 'gas-station-root';
  group.add(shell, glow, neon, signPivot, ...glassPanes);

  // The sign's lean: a damped spring on its tilt (see `SIGN_FREQ`).
  const tilt = new THREE.Vector2();
  const rate = new THREE.Vector2();
  const axis = new THREE.Vector3();
  const springK = SIGN_FREQ * SIGN_FREQ + SIGN_DECAY * SIGN_DECAY;
  /** Knock the sign along (vx, vz), the car's travel, `strength` 1 at the gas top. */
  function kickSign(vx, vz, strength = 1) {
    const len = Math.hypot(vx, vz);
    if (!len) return;
    rate.x += (vx / len) * SIGN_KICK * strength;
    rate.y += (vz / len) * SIGN_KICK * strength;
  }
  function update(dt) {
    if (!rate.x && !rate.y && !tilt.x && !tilt.y) return;
    // Semi-implicit Euler in a few steps, so a long frame cannot pump energy into it.
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let k = 0; k < n; k++) {
      rate.x += (-springK * tilt.x - 2 * SIGN_DECAY * rate.x) * h;
      rate.y += (-springK * tilt.y - 2 * SIGN_DECAY * rate.y) * h;
      tilt.x += rate.x * h;
      tilt.y += rate.y * h;
    }
    if (tilt.length() > SIGN_TILT_MAX) tilt.setLength(SIGN_TILT_MAX);
    if (tilt.lengthSq() < 1e-8 && rate.lengthSq() < 1e-8) { tilt.set(0, 0); rate.set(0, 0); }
    const angle = tilt.length();
    // Leaning the top toward (tx, tz) is a turn about up × that direction, (tz, 0, −tx).
    if (angle > 0) signPivot.quaternion.setFromAxisAngle(axis.set(tilt.y / angle, 0, -tilt.x / angle), angle);
    else signPivot.quaternion.identity();
  }

  const entry = { x: anchorX, z: anchorZ, rand };
  return {
    site,
    group,
    shell,
    glow,
    neon,
    /** The pylon: its pivot (at the pole's foot), its two meshes, and the knock that leans it. */
    sign: { pivot: signPivot, shell: signShell, neon: signNeon, at: { x: sx, z: sz }, poleR: SIGN_POLE_R },
    signNeon,
    kickSign,
    update,
    /** Everything stamped for the entrance wave, and solid to the free-drive collider. */
    meshes: [shell, glow, neon, ...glassPanes],
    /** The sign's meshes, which move: not stamped, not solid, but they shade and hide what is behind. */
    movers: [signShell, signNeon],
    // The sign grows on the CPU with the lot's own anchor, as one more object the wave scales.
    entryObjects: [{ object: signPivot, ...entry }],
    entry,
    entrySite: { x: anchorX, z: anchorZ, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
  };
}
