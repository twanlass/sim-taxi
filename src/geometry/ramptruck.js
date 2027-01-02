import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, paintGeometry, setFinish, propMaterial, FINISH, srcTag } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import { hazardPlate } from './bridge.js';
import { beaconHousing, beaconLamp } from './garbage.js';
import { wheelAnchors, wheelGeometry } from './wheels.js';
import { truckCabGeometry, TRUCK_LEN, TRUCK_W, TRUCK_CHASSIS_TOP, TRUCK_ROOF } from '../sim/traffic.js';

// The parked flatbed with its bed let down behind it, like a flatbed tow truck's (Tyler, 2026-12-28: "the
// existing flatbed truck. But make the bed tilted like a ramp"). The cab and chassis are the fleet's
// own, which is what the flatbed in traffic is (game/flatbed.js), and the bed is
// steel where that one's is planks. game/ramptruck.js parks it.
//
// The bed is longer than the one in traffic, 6.5 units against 3.5: it has to clear the back of the
// chassis on its way from the road to behind the cab, and at 3.5 it would do that at 40 degrees. It has
// slid back as well as tipped, as a tow truck's does, so there is bare chassis behind the cab.
//
// **+X is the way the truck faces and the way the taxi climbs, +Y up, +Z its right (the kerb).** The
// origin is on the road at the bed's toe, on the truck's centreline: every number the launch needs is
// a distance from there.

/** The bed's width: past the cab and the chassis (2.0) on both sides (Tyler: "a little wider than the truck cab", then "wider still"). */
export const RIG_W = TRUCK_W + 0.7;
const BED_T = 0.14;
/** The road the bed takes to get up to the back of the chassis, which it rests on. */
const TAIL_RUN = 3.3;
const SLOPE = (TRUCK_CHASSIS_TOP + BED_T + 0.06) / TAIL_RUN;
/** Along the road from the toe to the bed's high end, where the wheels leave, and how high that is. */
export const RAMP_LEN = 5.8;
export const LIP_Y = RAMP_LEN * SLOPE;
export const RAMP_TH = Math.atan(SLOPE);

// The garbage truck's amber beacon, on the cab roof (Tyler, 2026-12-29: "a nice signal that it's stationary + call
// to action for players"). Bigger than on the garbage truck, since it has to be found from across the screen.
const BEACON_SCALE = 1.5;
/** The truck's own middle, from the toe. */
const TRUCK_X = TAIL_RUN + TRUCK_LEN / 2;
/** From the toe to the front bumper. */
export const RIG_LEN = TRUCK_X + TRUCK_LEN / 2;

const TOE = 0.22;                             // where the slope is as high as the bed is thick
const slopeY = (x) => x * SLOPE;

const paint = (geometry, name) => setFinish(bakeColor(geometry, color(name)), FINISH.MATTE);

/** A box lying on the slope: `x0` to `x1` along the road, its underside `lift` off the bed's top. */
function onSlope(x0, x1, h, d, lift, z, name) {
  const along = (x1 - x0) / Math.cos(RAMP_TH);
  const g = new THREE.BoxGeometry(along, h, d);
  g.translate(along / 2, h / 2 + lift, z);
  g.rotateZ(RAMP_TH);
  g.translate(x0, slopeY(x0), 0);
  return paint(g, name);
}

// Tread plate: short bars, each at 45 degrees to the road and square to its neighbours. Flat marks and not
// blocks, two triangles each: they are 2 pixels wide at play zoom, where a side would never be seen.
const TREAD_PITCH = 0.36;
const TREAD_L = 0.3;
const TREAD_W = 0.075;

function treadPlate() {
  const from = (TOE + 1.12) / Math.cos(RAMP_TH);
  const to = RAMP_LEN / Math.cos(RAMP_TH) - 0.12;
  const across = RIG_W - 0.3;
  const nx = Math.floor((to - from) / TREAD_PITCH);
  const nz = Math.floor(across / TREAD_PITCH);
  const bars = [];
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) {
    const g = new THREE.PlaneGeometry(TREAD_L, TREAD_W);
    g.rotateX(-Math.PI / 2);
    g.rotateY((i + k) % 2 ? Math.PI / 4 : -Math.PI / 4);
    g.translate(from + (i + 0.5) * ((to - from) / nx), 0.03, (k + 0.5 - nz / 2) * (across / nz));
    g.rotateZ(RAMP_TH);
    bars.push(paint(g, 'rampBedTread'));
  }
  return bars;
}

/** The bed: steel plate with a rail down each side, tipped (Tyler, 2026-12-28: "make it a metal bed").
 * Matte throughout: on the metal finish it mirrored the sky and the sun ("too shiny").
 */
export function tiltedBedGeometry(lean = 1) {
  const parts = [];
  parts.push(onSlope(TOE, RAMP_LEN, BED_T, RIG_W, -BED_T, 0, 'rampBed'));
  // The joints between its plates, or it is one blank grey card.
  for (let x = 2.05; x < RAMP_LEN - 0.4; x += 0.95) {
    parts.push(onSlope(x, x + 0.06, 0.015, RIG_W - 0.2, 0, 0, 'rampBedRail'));
  }
  parts.push(...treadPlate());
  for (const side of [-1, 1]) {
    // Stopping short of the toe, as the flatbed's stop short of the tail.
    parts.push(onSlope(TOE + 1, RAMP_LEN, 0.36, 0.1, -BED_T - 0.02, side * (RIG_W / 2 - 0.04), 'rampBedRail'));
    // The ram that tips it, off the chassis.
    const x0 = TAIL_RUN + 1.1;
    const x1 = RAMP_LEN - 0.35;
    const y0 = TRUCK_CHASSIS_TOP - 0.05;
    const y1 = slopeY(x1) - 0.2;
    const ram = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0), 0.16, 0.16);
    ram.rotateZ(Math.atan2(y1 - y0, x1 - x0));
    ram.translate((x0 + x1) / 2, (y0 + y1) / 2, side * 0.62);
    parts.push(paint(ram, 'garbageMetal'));
  }
  // The base, in the drawbridge's own slanted black and yellow warning paint. `lean` picks the slant: the
  // view is a fixed diagonal, so one of the two runs straight up the screen and reads as not slanted.
  const W = RIG_W - 0.04;
  for (const g of hazardPlate(0, 0.96, -W / 2, W / 2, 0, 0.03, lean)) {
    g.rotateZ(RAMP_TH);
    g.translate(TOE, slopeY(TOE), 0);
    parts.push(setFinish(g, FINISH.MATTE));
  }
  // The beacon's housing rides with the bed: one mesh, and the cab's is tinted.
  parts.push(setFinish(beaconHousing(TRUCK_X + TRUCK_ROOF.x, TRUCK_ROOF.y, BEACON_SCALE), FINISH.MATTE));
  const flat = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    g.deleteAttribute('uv');
    return g;
  });
  const merged = mergeGeometries(flat, false);
  flat.forEach((p) => p.dispose());
  return srcTag(merged, 'src/geometry/ramptruck.js · tiltedBedGeometry');
}

/** The truck and its bed, as the fleet draws the truck: a painted cab and chassis, the bed on it. */
export function createRampTruckMesh(lean = 1) {
  const group = new THREE.Group();
  group.name = 'ramp-truck';
  const add = (geometry, material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const cab = paintGeometry(truckCabGeometry(), new THREE.Color(PALETTE.rampTruck));
  const body = propMaterial({ gloss: { geometry: cab, floor: 0.4 }, smooth: true });
  add(cab, body, TRUCK_X);
  for (const a of wheelAnchors(TRUCK_LEN, TRUCK_W).filter((w) => w.front)) {
    add(wheelGeometry(), body, TRUCK_X + a.x, a.y, a.z);
  }
  add(tiltedBedGeometry(lean), propMaterial()).name = 'ramp-truck-bed';
  const lamp = beaconLamp(TRUCK_X + TRUCK_ROOF.x, TRUCK_ROOF.y, BEACON_SCALE);
  lamp.name = 'ramp-truck-beacon';
  group.add(lamp);
  return group;
}
