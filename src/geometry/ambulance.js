import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial, setFinish, softenNormals, FINISH, BODY_EULER_ORDER } from '../util/geo.js';
import { PALETTE, color } from '../palette.js';
import {
  SILL_Y, CHASSIS_LIFT, wheelAnchors, wheelGeometry, wheelGeometries, archedBodyGeometries, extrudeOutlines,
} from './wheels.js';
import { sirenPodGeometry, sirenRedMaterial } from './lights.js';
import { outlineVehicle, VEHICLE_RIM, WHEEL_RIM } from './ghostoutline.js';
import { CAST } from './people.js';

// The hospital's ambulance, its stretcher and its crew. game/ambulance.js drives them; this only
// builds them. Same frame and same footprint as the fire engine (geometry/firetruck.js): +X forward,
// origin on the road at the middle of the wheelbase, a box truck as far as sim/traffic.js knows.
//
// It wears the hospital's own livery (city/hospital.js): white, a coral band, a teal cross. Teal
// because a red cross on white is a protected emblem. The biggest cross is on the roof, which is the
// one face this camera sees whichever way the thing is driving.
//
// The box is hollow, so an open back door shows a room with a floor rather than a painted panel.

export const AMB_LEN = 5.6;            // = TRUCK_LEN; restated so geometry/ need not import sim/
export const AMB_W = 2.0;              // = TRUCK_W
const BASE_Y = 0.78 + CHASSIS_LIFT;
const CHASSIS_TOP = BASE_Y + 0.4;

// The box behind the cab.
const BOX_X0 = -AMB_LEN / 2 + 0.06;
const BOX_X1 = 0.72;
const BOX_HALF = 1.04;                 // proud of the chassis, so its flank is its own surface
const BOX_TOP = CHASSIS_TOP + 1.72;
const BOX_ROUND = 0.24;
const WALL = 0.1;
const FRONT_WALL = 0.3;
/** The room's floor, and how far back along the car its open end is: where the stretcher goes in. */
export const AMB_FLOOR_Y = CHASSIS_TOP + 0.1;
export const AMB_BACK_X = BOX_X0;
/** Where the stretcher's middle rests once it is aboard. */
export const AMB_BED_X = (BOX_X0 + BOX_X1 - FRONT_WALL) / 2;

const BAND_Y0 = CHASSIS_TOP + 0.1;
const BAND_Y1 = CHASSIS_TOP + 0.44;
const CAB_HALF = 0.95;

function box(w, h, d, x, y, z, paint, finish = FINISH.PAINT) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return setFinish(bakeColor(geometry, color(paint)), finish);
}

/** A side-on outline (x, y) run across the car, `half` either side of the middle. */
const across = (points, half, paint, finish = FINISH.PAINT, round = 0) => setFinish(softenNormals(bakeColor(
  extrudeOutlines([points.map(([x, y]) => new THREE.Vector2(x, y))], -half, half, { round }), color(paint))), finish);

/** An end-on outline (z, y) run along the car from `x0` to `x1`. */
function along(shape, x0, x1, paint) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments: 6 });
  g.rotateY(Math.PI / 2);
  g.translate(x0, 0, 0);
  g.deleteAttribute('uv');
  g.clearGroups();
  return setFinish(softenNormals(bakeColor(g, color(paint))), FINISH.PAINT);
}

function boxOutline() {
  const s = new THREE.Shape();
  s.moveTo(-BOX_HALF, CHASSIS_TOP);
  s.lineTo(BOX_HALF, CHASSIS_TOP);
  s.lineTo(BOX_HALF, BOX_TOP - BOX_ROUND);
  s.absarc(BOX_HALF - BOX_ROUND, BOX_TOP - BOX_ROUND, BOX_ROUND, 0, Math.PI / 2, false);
  s.lineTo(-BOX_HALF + BOX_ROUND, BOX_TOP);
  s.absarc(-BOX_HALF + BOX_ROUND, BOX_TOP - BOX_ROUND, BOX_ROUND, Math.PI / 2, Math.PI, false);
  s.closePath();
  return s;
}

/** A cross lying on the plane `axis` faces, `size` across and `proud` thick. */
function cross(size, x, y, z, axis, proud = 0.05) {
  const a = size / 3;
  const bar = (u, v) => (axis === 'y'
    ? box(u, proud, v, x, y, z, 'hospitalTeal')
    : box(u, v, proud, x, y, z, 'hospitalTeal'));
  // Three pieces rather than two that cross: two would share a plane where they overlap.
  const arm = (size - a) / 2;
  const off = (a + arm) / 2;
  const out = [bar(size, a)];
  for (const s of [-1, 1]) {
    const piece = bar(a, arm);
    if (axis === 'y') piece.translate(0, 0, s * off); else piece.translate(0, s * off, 0);
    out.push(piece);
  }
  return out;
}

function bodyGeometry() {
  const ring = boxOutline();
  const hole = new THREE.Path();
  const hz = BOX_HALF - WALL;
  const top = BOX_TOP - WALL;
  hole.moveTo(-hz, AMB_FLOOR_Y);
  hole.lineTo(-hz, top);
  hole.lineTo(hz, top);
  hole.lineTo(hz, AMB_FLOOR_Y);
  hole.closePath();
  ring.holes.push(hole);

  const C = CHASSIS_TOP;
  const nose = AMB_LEN / 2 - 0.03;
  // The windscreen's own line, which the cab's outline and the glass are both drawn from.
  const ws0 = [2.02, C + 0.52], ws1 = [1.46, C + 1.2];
  const len = Math.hypot(ws1[0] - ws0[0], ws1[1] - ws0[1]);
  const n = [(ws1[1] - ws0[1]) / len, -(ws1[0] - ws0[0]) / len];
  const on = (k, d) => [ws0[0] + (ws1[0] - ws0[0]) * k + n[0] * d, ws0[1] + (ws1[1] - ws0[1]) * k + n[1] * d];

  const parts = [
    ...archedBodyGeometries(AMB_LEN, AMB_W, BASE_Y, 0.8, color('hospitalWhite')),
    along(ring, BOX_X0, BOX_X1 - FRONT_WALL, 'hospitalWhite'),
    along(boxOutline(), BOX_X1 - FRONT_WALL, BOX_X1, 'hospitalWhite'),
    // The cab: a short bonnet, a raked screen and a roof a step below the box's.
    across([[BOX_X1 - 0.05, C - 0.1], [nose, C - 0.1], [nose, C + 0.26], ws0, ws1, [BOX_X1 - 0.05, C + 1.26]],
      CAB_HALF, 'hospitalWhite', FINISH.PAINT, 0.14),
    across([on(0.1, -0.05), on(0.1, 0.03), on(0.9, 0.03), on(0.9, -0.05)], CAB_HALF - 0.12, 'carGlass', FINISH.GLASS),
    across([[0.98, C + 0.56], [1.84, C + 0.56], [1.4, C + 1.08], [0.98, C + 1.08]], CAB_HALF + 0.02, 'carGlass', FINISH.GLASS),
    // The coral band: down the box, then tapering forward along the door and the wing.
    ...[-1, 1].map((s) => box(BOX_X1 - BOX_X0 - 0.02, BAND_Y1 - BAND_Y0, 0.08, (BOX_X0 + BOX_X1) / 2,
      (BAND_Y0 + BAND_Y1) / 2, s * (BOX_HALF - 0.01), 'hospitalCoral')),
    across([[BOX_X1 - 0.02, BAND_Y0], [nose - 0.12, BAND_Y0], [nose - 0.12, C + 0.2], [BOX_X1 - 0.02, BAND_Y1]],
      CAB_HALF + 0.03, 'hospitalCoral'),
    ...[-1, 1].flatMap((s) => cross(0.84, -1.0, CHASSIS_TOP + 1.02, s * (BOX_HALF + 0.005), 'z')),
    ...cross(1.35, -1.02, BOX_TOP + 0.01, 0, 'y'),
    // The room: a floor, and a cupboard wall at the far end to stop the eye.
    box(BOX_X1 - FRONT_WALL - BOX_X0 - 0.1, 0.04, hz * 2 - 0.04, (BOX_X0 + BOX_X1 - FRONT_WALL) / 2, AMB_FLOOR_Y + 0.01, 0, 'hospitalRoof'),
    box(0.1, 1.2, hz * 2 - 0.1, BOX_X1 - FRONT_WALL - 0.03, AMB_FLOOR_Y + 0.72, 0, 'hospitalTeal'),
    // Bumpers, front and back; the back one is the step.
    box(0.14, 0.24, AMB_W * 0.92, AMB_LEN / 2 + 0.05, BASE_Y - 0.22, 0, 'sirenHousing'),
    box(0.34, 0.14, AMB_W * 0.86, -AMB_LEN / 2 - 0.13, BASE_Y - 0.26, 0, 'sirenHousing'),
    box(0.06, 0.14, 1.0, nose + 0.02, CHASSIS_TOP + 0.02, 0, 'sirenHousing'),
    // The light bar, and a smaller one over the back doors.
    box(0.4, 0.12, 1.3, BAR_X, BOX_TOP + 0.05, 0, 'sirenHousing'),
    box(0.3, 0.12, 1.5, REAR_BAR_X, BOX_TOP + 0.05, 0, 'sirenHousing'),
    ...wheelGeometries(AMB_LEN, AMB_W),
  ];
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  return merged;
}
const BAR_X = BOX_X1 - 0.3;
const REAR_BAR_X = BOX_X0 + 0.26;

/** One back door about its hinge, which is its outer edge; `side` is the flank it hangs from. */
function doorGeometry(side) {
  const w = BOX_HALF - 0.05;
  const h = BOX_TOP - AMB_FLOOR_Y - 0.1;
  const mid = -side * w / 2;
  const parts = [
    box(0.08, h, w - 0.02, -0.04, h / 2, mid, 'hospitalWhite'),
    box(0.04, 0.44, w * 0.56, -0.08, h * 0.72, mid, 'carGlass', FINISH.GLASS),
    box(0.03, 0.34, w - 0.02, -0.08, 0.2, mid, 'hospitalCoral'),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}
/** How far a back door swings: past square, so an open pair stands out either side of the body. */
const DOOR_SWING = 1.95;

/** One ambulance, posed by the traffic model through `skin`. The shell rule is the fire engine's. */
export function createAmbulanceMesh() {
  const group = new THREE.Group();
  group.name = 'ambulance';
  group.rotation.order = BODY_EULER_ORDER;
  const shell = new THREE.Group();
  shell.name = 'ambulance-shell';
  group.add(shell);

  const solid = (geometry, name) => {
    const mesh = new THREE.Mesh(geometry, propMaterial({ gloss: { geometry, floor: SILL_Y } }));
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };
  const body = solid(bodyGeometry(), 'ambulance-body');
  shell.add(body);

  const wheelGeo = wheelGeometry();
  const wheelMat = propMaterial({ gloss: { geometry: wheelGeo } });
  wheelMat.color.set(PALETTE.hospitalWhite);
  const wheels = wheelAnchors(AMB_LEN, AMB_W).filter((a) => a.front).map((a) => {
    const wheel = new THREE.Mesh(wheelGeo, wheelMat);
    wheel.name = `ambulance-wheel-${a.z < 0 ? 0 : 1}`;
    wheel.position.set(a.x, a.y, a.z);
    wheel.castShadow = true;
    shell.add(wheel);
    return wheel;
  });

  const doors = [-1, 1].map((side) => {
    const door = solid(doorGeometry(side), `ambulance-door-${side < 0 ? 0 : 1}`);
    door.position.set(BOX_X0, AMB_FLOOR_Y, side * (BOX_HALF - 0.03));
    shell.add(door);
    return door;
  });

  // Four red lamps, lit in two pairs. Switched by `visible`, never a scale — see lights.js.
  const pod = (x, z, k) => {
    const mesh = new THREE.Mesh(sirenPodGeometry(), sirenRedMaterial());
    mesh.name = `ambulance-pod-${k}`;
    mesh.position.set(x, BOX_TOP + 0.21, z);
    mesh.visible = false;
    shell.add(mesh);
    return mesh;
  };
  const pods = [pod(BAR_X, -0.38, 0), pod(BAR_X, 0.38, 1), pod(REAR_BAR_X, 0.5, 2), pod(REAR_BAR_X, -0.5, 3)];

  const faders = [body.material, wheelMat, ...doors.map((d) => d.material), ...pods.map((p) => p.material)];
  for (const material of faders) material.alphaHash = true;
  outlineVehicle(group, {
    rims: [[body, VEHICLE_RIM], ...wheels.map((w) => [w, WHEEL_RIM])],
    tint: color('ambulanceGhost'),
  });
  shell.visible = false;

  return {
    group, shell, body, wheels, doors, pods, faders,
    /** 0 shut, 1 wide open. */
    setDoors(k) {
      doors[0].rotation.y = -DOOR_SWING * k;
      doors[1].rotation.y = DOOR_SWING * k;
    },
    /** `beat` counts up; null for lights out. */
    setLights(beat) {
      pods.forEach((p, i) => { p.visible = beat !== null && (i + beat) % 2 === 0; });
    },
    occluders: [body, ...doors, ...wheels],
  };
}

// --- The stretcher -------------------------------------------------------------------------------

/** Long enough for a 2.66 figure lying down, short enough for the room. */
export const BED_LEN = 2.84;
const BED_W = 0.92;
/** The mattress's top when it is being wheeled, and when its legs are folded under it. */
export const BED_ROLL_Y = 1.12;
export const BED_FOLD_Y = 0.42;
const FRAME_DROP = 0.26;               // mattress top to the underside of the frame

/**
 * The stretcher, origin on the floor under its middle, head end at +X. `setHeight(y, floor)` puts the
 * mattress's top at `y` with the wheels reaching down to `floor`, which is how it folds into the
 * ambulance: the bed stays level and the legs shorten.
 */
export function createStretcher() {
  const group = new THREE.Group();
  group.name = 'stretcher';
  const bed = new THREE.Group();
  bed.name = 'stretcher-top';          // the iPhone app finds its parts by name
  const mesh = (parts, name) => {
    const g = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    const m = new THREE.Mesh(g, propMaterial());
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const L = BED_LEN, W = BED_W;
  const top = mesh([
    box(L - 0.12, 0.16, W - 0.1, 0, -0.08, 0, 'hospitalWhite'),
    box(0.5, 0.12, W - 0.26, L / 2 - 0.36, 0.05, 0, 'stretcherPillow'),
    ...[-1, 1].map((s) => box(L + 0.3, 0.07, 0.07, 0, -0.16, s * W / 2, 'stretcherFrame', FINISH.METAL)),
    ...[-1, 1].map((s) => box(0.07, 0.07, W, s * (L / 2 + 0.15), -0.16, 0, 'stretcherFrame', FINISH.METAL)),
    box(L - 0.1, 0.06, W - 0.05, 0, -0.21, 0, 'stretcherFrame', FINISH.METAL),
  ], 'stretcher-bed');
  const blanket = mesh([
    box(1.5, 0.46, W - 0.04, -L / 2 + 0.86, 0.2, 0, 'hospitalCoral'),
    box(0.16, 0.48, W - 0.02, -L / 2 + 1.6, 0.2, 0, 'hospitalWhite'),
    box(0.1, 0.03, W + 0.0, 0.52, 0.58, 0, 'stretcherFrame'),
  ].slice(0, 2), 'stretcher-blanket');
  bed.add(top, blanket);
  const legs = [-1, 1].map((end) => {
    // One unit tall, hung from the frame, so its scale is its length.
    const leg = mesh([-1, 1].map((s) => box(0.08, 1, 0.08, 0, -0.5, s * (W / 2 - 0.08), 'stretcherFrame', FINISH.METAL)), 'stretcher-legs');
    leg.position.x = end * (L / 2 - 0.45);
    group.add(leg);
    return leg;
  });
  const wheelGeo = () => {
    const parts = [-1, 1].flatMap((ex) => [-1, 1].map((s) => {
      const c = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 14);
      c.rotateX(Math.PI / 2);
      c.translate(ex * (L / 2 - 0.45), 0.15, s * (W / 2 - 0.08));
      return setFinish(softenNormals(bakeColor(c, color('wheelWell'))), FINISH.TYRE);
    }));
    return parts;
  };
  const wheels = mesh(wheelGeo(), 'stretcher-wheels');
  group.add(bed, wheels);

  const api = {
    group, bed, blanket,
    meshes: [top, blanket, ...legs, wheels],
    setHeight(y, floor = 0) {
      bed.position.y = y;
      wheels.position.y = floor;
      const drop = Math.max(0.02, y - FRAME_DROP + 0.04 - (floor + 0.15));
      for (const leg of legs) { leg.position.y = y - FRAME_DROP + 0.04; leg.scale.y = drop; }
    },
    /** Lay a figure from geometry/person.js on it, face up, head on the pillow. */
    lay(holder, height = 2.66) {
      holder.rotation.set(0, 0, 0);
      holder.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)));
      holder.position.set(-height / 2 + 0.02, 0.24, 0);
      bed.add(holder);
    },
  };
  api.setHeight(BED_ROLL_Y);
  return api;
}

// --- The crew ------------------------------------------------------------------------------------

/** Two of the cast's own builds in the hospital's uniform: teal, with a banded coral vest. */
export const PARAMEDICS = Object.freeze([
  { ...CAST.suit, skin: PALETTE.paramedicSkinA, hair: PALETTE.paramedicHairA, top: PALETTE.hospitalTeal, vest: PALETTE.hospitalCoral, legs: PALETTE.paramedicTrousers, shoe: PALETTE.paramedicShoe, shirt: null, lapel: null, tie: null, leg: 1.16 },
  { ...CAST.locs, skin: PALETTE.paramedicSkinB, hair: PALETTE.paramedicHairB, do: 'short', top: PALETTE.hospitalTeal, vest: PALETTE.hospitalCoral, legs: PALETTE.paramedicTrousers, shoe: PALETTE.paramedicShoe, leg: 1.22 },
].map(Object.freeze));
