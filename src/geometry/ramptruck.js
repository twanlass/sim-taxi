import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, propMaterial, FINISH, srcTag } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import { wheelAnchors, wheelGeometry } from './wheels.js';
import {
  truckCabGeometry, truckBoxGeometry, TRUCK_LEN, TRUCK_W, TRUCK_BOX_LEN, TRUCK_BOX_X, TRUCK_CHASSIS_TOP,
} from '../sim/traffic.js';

// The parked box truck with a ramp up its back (Tyler, 2026-12-28: "Use the existing box truck but put a
// ramp on the back lol"). The truck is the fleet's own two shapes, so it is the one already seen in
// traffic; only the ramp is made here. Two car carriers were drawn before it, a tilted deck and then a
// two-deck trailer with its tail down: a new vehicle has to explain itself, and a truck everybody has
// been driving behind with a sheet of ply against it does not. game/ramptruck.js parks it.
//
// **+X is the way the truck faces and the way the taxi climbs, +Y up, +Z its right (the kerb).** The
// origin is on the road at the ramp's toe, on the truck's centreline: every number the launch needs is
// a distance from there.

export const RIG_W = TRUCK_W;
/** Along the road from the toe to the box's back edge, where the wheels leave, and how high that is. */
export const RAMP_LEN = 4.2;
// Proud of the roof (the box is 2 tall on the chassis), so the top of the ply is not in its plane.
export const LIP_Y = TRUCK_CHASSIS_TOP + 2 + 0.05;
export const RAMP_TH = Math.atan2(LIP_Y, RAMP_LEN);

const BOX_REAR = TRUCK_BOX_X - TRUCK_BOX_LEN / 2;
/** The truck's own middle, from the toe. */
const TRUCK_X = RAMP_LEN + 0.03 - BOX_REAR;
/** From the toe to the front bumper. */
export const RIG_LEN = TRUCK_X + TRUCK_LEN / 2;

const PLY_T = 0.1;
const TOE = 0.13;                             // the ply is as thick as the slope is high here
const slopeY = (x) => x * Math.tan(RAMP_TH);

const paint = (geometry, name) => setFinish(bakeColor(geometry, color(name)), FINISH.MATTE);

/** A box lying on the slope: `x0` to `x1` along the road, its underside `lift` off the ply's top. */
function onSlope(x0, x1, h, d, lift, z, name) {
  const along = (x1 - x0) / Math.cos(RAMP_TH);
  const g = new THREE.BoxGeometry(along, h, d);
  g.translate(along / 2, h / 2 + lift, z);
  g.rotateZ(RAMP_TH);
  g.translate(x0, slopeY(x0), 0);
  return paint(g, name);
}

/** The ramp: sheets of ply on a timber frame, knocked together by somebody with a plan. */
export function truckRampGeometry() {
  const parts = [];
  const W = RIG_W - 0.04;
  // Three sheets with a dark gap between them.
  const SHEETS = 3;
  const run = (RAMP_LEN - TOE) / SHEETS;
  for (let n = 0; n < SHEETS; n++) {
    const x0 = TOE + run * n;
    parts.push(onSlope(x0, x0 + run - (n < SHEETS - 1 ? 0.05 : 0), PLY_T, W, -PLY_T, 0, 'crate'));
  }
  for (const side of [-1, 1]) {
    const z = side * (W / 2 - 0.09);
    // A stringer under each edge, and two legs up to it.
    parts.push(onSlope(0.62, RAMP_LEN - 0.12, 0.2, 0.12, -PLY_T - 0.2, z, 'crateBatten'));
    for (const x of [1.75, 3.0]) {
      const top = slopeY(x) - 0.2;
      const leg = new THREE.BoxGeometry(0.14, top, 0.12);
      leg.translate(x, top / 2, z - side * 0.13);
      parts.push(paint(leg, 'crateBatten'));
    }
    // An arrow up each side would be a sign; two painted tracks are enough to say where the wheels go.
    parts.push(onSlope(TOE + 0.62, RAMP_LEN - 0.02, 0.025, 0.4, 0, side * 0.56, 'rampPaint'));
  }
  // The toe, striped across the road like the roadworks' own.
  const STRIPES = 6;
  const w = W / STRIPES;
  for (let n = 0; n < STRIPES; n++) {
    parts.push(onSlope(TOE, TOE + 0.55, 0.03, w, 0, -W / 2 + w * (n + 0.5), n % 2 ? 'hazardDark' : 'hazardYellow'));
  }
  const flat = parts.map((p) => {
    const g = p.toNonIndexed();
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(flat, false);
  flat.forEach((p) => p.dispose());
  return srcTag(merged, 'src/geometry/ramptruck.js · truckRampGeometry');
}

/** The truck and its ramp, as the fleet draws the truck: a painted cab, a box in its own colour. */
export function createRampTruckMesh() {
  const group = new THREE.Group();
  group.name = 'ramp-truck';
  const add = (geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const cab = truckCabGeometry();
  const body = propMaterial({ gloss: { geometry: cab, floor: 0.4 } });
  body.color.set(PALETTE.rampTruck);
  add(cab, body, TRUCK_X);
  for (const a of wheelAnchors(TRUCK_LEN, TRUCK_W).filter((w) => w.front)) {
    add(wheelGeometry(), body, TRUCK_X + a.x, a.y, a.z);
  }
  add(truckBoxGeometry(), propMaterial(), TRUCK_X).name = 'ramp-truck-box';
  add(truckRampGeometry(), propMaterial()).name = 'ramp-truck-ramp';
  return group;
}
