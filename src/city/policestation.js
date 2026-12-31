import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { BODY_EULER_ORDER, hash01, stampEntry, unlitMaterial } from '../util/geo.js';
import { LOGO_GLYPHS } from '../game/logoglyphs.js';
import { lettering } from '../geometry/lettering.js';
import { MAT } from './procmat.js';
import { createCityFlag } from './cityflag.js';
import { edgeLots } from './grid.js';
import { B, CY, INK, S, fin } from './outskirts/structures.js';

// The police station: an old New York precinct house, brick over a stone ground floor with three arches, and a
// stone garage beside it with two tall blue doors and two cruisers out front. Put on the map by hand (`EDGE_LOTS`,
// city/blockswaps.js), across the west ring road from the gas station (Tyler, 2026-12-30: "lets replace this w/ a
// police station", then of five versions "I think brick is closest", with photos of the 40th Precinct's front and
// of a precinct garage: "oversized garage doors").
//
// About its own origin, the middle of the house, with the front on +X; the garage runs on toward +Z, lower and set
// back, so the camera sees over it to the house's side and down on the cars. The flag stands on the roof, where the
// photo has it on the front, so that it hides no windows from this camera, and it is the city's own (cityflag.js).

const HALL = { w: 8.2, d: 10 };
const WING = { w: 5, d: 8, h: 5.1 };
const FRONT = HALL.w / 2;
const SIDE = HALL.d / 2;
// Up the front: the plinth, the stone courses, the smooth band with the name on it, the brick, the cornice.
const PLINTH_H = 0.5;
const COURSE = { n: 5, pitch: 0.6, h: 0.52 };
const BAND_Y = PLINTH_H + COURSE.n * COURSE.pitch;
const BRICK_Y = BAND_Y + 0.8;
const CORNICE_Y = 9.0;
const ROOF_Y = CORNICE_Y + 0.85;
const WING_X = -HALL.w / 2 + WING.w / 2;
const WING_FRONT = WING_X + WING.w / 2;
const WING_Z = SIDE + WING.d / 2;
/** The two garage doors, and so the two cars, along z. */
const BAYS = [WING_Z - 1.9, WING_Z + 1.9];
const DOOR = { w: 3.0, h: 3.9, deep: 0.45 };
const CAR_X = WING_FRONT + 2.9;
/** The flagpole, over the front door. */
const POLE = { x: 3.0, h: 4.3 };
const LAMP = { x: FRONT + 1.4, y: 2.3, z: 2.0 };

const { policeStone: STONE, policeJoint: JOINT, policePlinth: PLINTH, policeBrick: BRICK, policeGreen: GREEN } = PALETTE;

/** Turns a part modelled on a wall (x along it, y up, z out from it) onto the house's front or its garage side. */
const onFront = (g, z = 0) => g.rotateY(Math.PI / 2).translate(FRONT, 0, z);
const onSide = (g, x = 0) => g.translate(x, 0, SIDE);
/** A flat shape standing `t` proud of the wall. */
const slab = (shape, t, col) => fin(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false }), col);

/** A round-headed opening `r` in half width, from `y0` up to where its arch springs. */
function arch(r, y0, spring) {
  const s = new THREE.Shape();
  s.moveTo(-r, y0);
  s.lineTo(r, y0);
  s.lineTo(r, spring);
  s.absarc(0, spring, r, 0, Math.PI, false);
  return s;
}
const fan = (r, y) => {
  const s = new THREE.Shape();
  s.moveTo(-r, y);
  s.lineTo(r, y);
  s.absarc(0, y, r, 0, Math.PI, false);
  return s;
};

/** A ground-floor window: the stone arch, a green frame, a fanlight over two tall panes. */
const archWindow = () => [
  slab(arch(1.05, PLINTH_H, 2.35), 0.22, STONE), slab(arch(0.76, 0.95, 2.35), 0.28, GREEN), slab(fan(0.6, 2.42), 0.34, INK),
  ...[-0.33, 0.33].map((x) => B(0.54, 1.2, 0.34, x, 1.07, 0.17, INK)),
];

/** An upper window in its stone surround, `y` to `y + h`: a green sash with a pane over a pane. */
const sash = (y, h) => [
  B(1.6, h + 0.44, 0.14, 0, y - 0.22, 0.07, STONE), B(1.1, h, 0.2, 0, y, 0.1, GREEN),
  ...[0, 1].map((k) => B(0.84, h / 2 - 0.18, 0.26, 0, y + 0.12 + k * (h / 2 - 0.06), 0.13, INK)),
];

/** The head over a first-floor window: a triangle, or over the door a low curve. */
function head(y, round) {
  const s = new THREE.Shape();
  s.moveTo(-1.1, y);
  s.lineTo(1.1, y);
  s.lineTo(1.1, y + 0.16);
  if (round) s.quadraticCurveTo(0, y + 0.95, -1.1, y + 0.16);
  else {
    s.lineTo(0, y + 0.62);
    s.lineTo(-1.1, y + 0.16);
  }
  return slab(s, 0.27, STONE);
}

/** An AC unit on a roof at `y`: a plain grey box, as on every other roof in town (Tyler, 2026-12-30, of ones with fans
 *  and grilles: "little overkill in detail"). */
const acUnit = (x, y, z, w, d, h = 0.45) => B(w, h, d, x, y, z, PALETTE.rooftop);

function house() {
  const { w, d } = HALL;
  const parts = [
    B(w, CORNICE_Y, d, 0, 0, 0, BRICK, 0, MAT.BRICK),
    B(w + 0.36, PLINTH_H, d + 0.36, 0, 0, 0, PLINTH),
    // The stone courses, over a darker core that shows as the joints between them.
    B(w + 0.1, BAND_Y, d + 0.1, 0, 0, 0, JOINT),
    ...Array.from({ length: COURSE.n }, (_, k) => B(w + 0.24, COURSE.h, d + 0.24, 0, PLINTH_H + k * COURSE.pitch, 0, STONE)),
    B(w + 0.34, BRICK_Y - BAND_Y, d + 0.34, 0, BAND_Y, 0, STONE),
    onFront(fin(lettering('POLICE', 0.62, Infinity, LOGO_GLYPHS).translate(0, BAND_Y + 0.4, 0.2), PALETTE.policeNavy)),
    // The cornice: a frieze, the shadow line under it, the shelf, and the parapet round a sunk roof.
    B(w + 0.24, 0.35, d + 0.24, 0, CORNICE_Y - 0.35, 0, STONE), B(w + 0.6, 0.2, d + 0.6, 0, CORNICE_Y, 0, JOINT),
    B(w + 1.4, 0.45, d + 1.4, 0, CORNICE_Y + 0.2, 0, STONE), B(w, 0.2, d, 0, CORNICE_Y + 0.65, 0, PALETTE.policeRoof),
    ...[-1, 1].flatMap((s) => [B(0.4, 0.75, d + 0.2, s * (w / 2 - 0.1), CORNICE_Y + 0.65, 0, STONE),
      B(w - 0.6, 0.75, 0.4, 0, CORNICE_Y + 0.65, s * (d / 2 - 0.1), STONE)]),
    // The stair's hut at the back.
    B(2.4, 1.5, 2.4, -2.2, ROOF_Y, -2.6, BRICK, 0, MAT.BRICK), B(2.7, 0.2, 2.7, -2.2, ROOF_Y + 1.5, -2.6, STONE),
    // The flag's pole (the flag is `createCityFlag`'s, in the yard), and two AC units.
    CY(0.07, 0.09, POLE.h, POLE.x, ROOF_Y, 0, PLINTH, 8), S(0.16, POLE.x, ROOF_Y + POLE.h + 0.08, 0, PALETTE.cityFlagGold),
    acUnit(-1.4, ROOF_Y, 1.7, 1.2, 1.7, 0.8), acUnit(0.9, ROOF_Y, 3.3, 0.8, 0.7),
  ];
  // The quoins up the three corners the camera has, long and short by turns.
  const step = (CORNICE_Y - 0.35 - BRICK_Y) / 8;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1]]) for (let k = 0; k < 8; k++) {
    const [a, b] = k % 2 ? [0.85, 0.5] : [0.5, 0.85];
    parts.push(B(a, step, b, sx * (w / 2 + 0.08 - a / 2), BRICK_Y + k * step, sz * (d / 2 + 0.08 - b / 2), STONE));
  }
  // The front: three bays, the door in the middle one.
  for (const z of [-3.1, 0, 3.1]) {
    const up = [...sash(4.75, 1.6), head(6.5, z === 0), ...sash(7.35, 1.0)];
    parts.push(...[...up, ...(z ? archWindow() : [])].map((g) => onFront(g, z)));
  }
  parts.push(...[
    slab(arch(1.25, PLINTH_H, 2.15), 0.22, STONE), slab(arch(0.95, 0.6, 2.15), 0.28, GREEN), slab(fan(0.76, 2.24), 0.34, INK),
    // The two leaves of the door, a dark line between them.
    B(0.08, 1.5, 0.32, 0, 0.6, 0.16, INK),
    ...[[2.8, 0.6, 0.75], [3.2, 0.4, 1.1], [3.6, 0.2, 1.45]].map(([wide, h, deep]) => B(wide, h, deep, 0, 0, deep / 2, STONE)),
  ].map((g) => onFront(g)));
  // The side: what the garage does not stand in front of.
  parts.push(...[...archWindow(), ...sash(4.75, 1.6), head(6.5, false)].map((g) => onSide(g, 2.35)));
  for (const x of [-2.35, 0, 2.35]) parts.push(...sash(7.35, 1.0).map((g) => onSide(g, x)));
  parts.push(...[-1, 1].map((s) => CY(0.09, 0.09, LAMP.y - 0.3, LAMP.x, 0, s * LAMP.z, INK, 8)));
  return parts;
}

/** The garage: brick, with a front of stone piers in courses that the two tall blue doors stand back between. */
function garage() {
  const { w, d, h } = WING;
  const back = WING_FRONT - DOOR.deep;
  const parts = [
    B(w - DOOR.deep, h, d - 0.1, WING_X - DOOR.deep / 2, 0, WING_Z - 0.05, BRICK, 0, MAT.BRICK),
    B(w + 0.3, 0.4, d + 0.15, WING_X, h, WING_Z + 0.075, STONE), B(w - 0.6, 0.1, d - 0.7, WING_X, h + 0.4, WING_Z, PALETTE.policeRoof),
    acUnit(WING_X - 0.6, h + 0.5, WING_Z - 1.4, 1.1, 1.6, 0.75), acUnit(WING_X + 0.5, h + 0.5, WING_Z + 2.2, 0.8, 0.7),
  ];
  const edges = [WING_Z - d / 2, BAYS[0] - DOOR.w / 2, BAYS[0] + DOOR.w / 2, BAYS[1] - DOOR.w / 2, BAYS[1] + DOOR.w / 2, WING_Z + d / 2];
  const pier = (z0, z1, y, tall, out, col) => B(DOOR.deep + out, tall, z1 - z0 + out, back + (DOOR.deep + out) / 2, y, (z0 + z1) / 2, col);
  for (const k of [0, 2, 4]) {
    parts.push(pier(edges[k], edges[k + 1], 0, DOOR.h, 0, JOINT));
    for (let c = 0; c < 6; c++) parts.push(pier(edges[k], edges[k + 1], c * 0.65, 0.57, 0.1, STONE));
  }
  parts.push(pier(edges[0], edges[5], DOOR.h, h - DOOR.h, 0, JOINT),
    ...[0, 1].map((k) => pier(edges[0], edges[5], DOOR.h + k * 0.6, k ? 0.5 : 0.52, 0.1, STONE)));
  for (const z of BAYS) {
    parts.push(B(0.12, DOOR.h, DOOR.w, back + 0.06, 0, z, PALETTE.policeDoor),
      ...[-2, -1, 0, 1, 2].map((k) => B(0.12, 0.42, 0.4, back + 0.12, 1.75, z + k * 0.54, INK)));
  }
  return parts;
}

/** The lines the cars stand between, a hair over the yard's paving (which is 0.03 over what this stands on). */
const bayLines = () => [BAYS[0] - 1.9, WING_Z, BAYS[1] + 1.9].map((z) => B(4.4, 0.05, 0.14, CAR_X, 0, z, PALETTE.policeCab));

/** What merges into the city's mesh, as `STRUCTURES` answers it. */
export const policeStationParts = () => [...house(), ...garage(), ...bayLines()];

/** Where the station stands, or null: `{ x, z }` of its origin. */
const policeSite = () => edgeLots().flatMap((l) => l.builds).find((b) => b.structure === 'police') ?? null;

/**
 * What cannot merge into the city: the lamps, which glow, the flag, which flies (`update`), and the two cruisers (`makeCruiser`, `parkedCruiser` in
 * sim/police.js, passed in as the donut shop's is). Off duty, nose to the street. The taxi cannot drive into them:
 * the porch and the garage make one box of the whole front (`buildingBoxes`, game/freedrive.js). Null without a station.
 */
export function createPoliceYard({ makeCruiser, y }) {
  const at = policeSite();
  if (!at) return null;
  const rand = hash01(at.x, at.z);
  // Green, as a New York precinct's are.
  const lamps = [-1, 1].map((k) => S(0.42, LAMP.x, LAMP.y, k * LAMP.z, PALETTE.policeLampGreen));
  for (const g of lamps) {
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    g.translate(at.x, y, at.z);
    stampEntry(g, at.x, at.z, rand);
  }
  const glow = new THREE.Mesh(mergeGeometries(lamps, false), unlitMaterial({ vertexColors: true }));
  lamps.forEach((g) => g.dispose());
  const group = new THREE.Group();
  group.name = 'police-station';
  glow.name = 'police-station-lamps';
  group.add(glow);
  const cruisers = BAYS.map((z, k) => {
    const car = makeCruiser({ kerbLock: k ? 0 : 0.3 });
    car.group.name = `police-station-cruiser-${k}`;
    car.group.rotation.order = BODY_EULER_ORDER;
    car.group.position.set(at.x + CAR_X, y + 0.03, at.z + z);
    group.add(car.group);
    return car;
  });
  const flag = createCityFlag({ x: POLE.x - 0.08, y: ROOF_Y + POLE.h - 0.1, z: 0 });
  flag.mesh.position.set(at.x, y, at.z);
  group.add(flag.mesh);
  return {
    group, glow, cruisers, flag: flag.mesh, update: flag.update,
    occluders: [flag.mesh, ...cruisers.flatMap((c) => c.occluders)],
    entryObjects: [flag.mesh, ...cruisers.map((c) => c.group)]
      .map((object) => ({ object, x: object.position.x, z: object.position.z, rand })),
  };
}
