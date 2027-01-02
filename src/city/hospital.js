import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { FINISH, hash01, propMaterial, setFinish, stampEntry, unlitMaterial } from '../util/geo.js';
import { LOGO_GLYPHS } from '../game/logoglyphs.js';
import { lettering } from '../geometry/lettering.js';
import { SIGN_GLYPHS } from '../geometry/signglyphs.js';
import { MAT, fillMat, patchProc } from './procmat.js';
import { GLASS_MIRROR } from './buildings.js';
import { edgeLots } from './grid.js';
import { B, CY, INK, fin } from './lots/structures.js';

// The hospital: a white slab with a tall coral blade sign, a wing with a rounded corner and a helipad on the block
// across the street (+X), and a glass bridge between them over the road, which is where the ambulance pulls up (Tyler,
// 2027-01-01: "a building and like another building with a little sky bridge attaching them", then of four versions,
// the left half of one "w/ the skybridge + wing of A", and "a helipad to the wing as well").
//
// Each half is about its own block's middle, +X and +Z being the faces the camera has. The bridge is a mesh of its own
// and not in the city's: the taxi's walls come off a height field of that (`buildingBoxes`, game/freedrive.js), which
// has no underneath, so a bridge in it would be a wall across the street.

const { hospitalCoral: CORAL, hospitalFrame: FRAME, hospitalWhite: WHITE, hospitalGlass: GLASS,
  hospitalTeal: TEAL, hospitalRoof: ROOF, hospitalRed: RED } = PALETTE;
const GLYPHS = { ...SIGN_GLYPHS, ...LOGO_GLYPHS };

/** The main building: a three-storey slab, its long side on the street, and the blade sign on its near corner. */
const MAIN = { w: 7.4, d: 10.6, x: 1.6, h: 9.0 };
const STREET_X = MAIN.x + MAIN.w / 2;
const MAIN_Z = MAIN.d / 2;
const BLADE = { x: STREET_X + 0.1, z: MAIN_Z - 0.2, y: 1.0, h: 11.6, w: 0.5, d: 1.9 };
/** The new wing, its near corner rounded. */
const WING = { w: 10.6, d: 7.4, z: -1.6, h: 7.4, r: 2.4 };
/** The bridge: its floor is 5 up, clear of a box truck, and far enough back not to hide the emergency sign. */
const BRIDGE = { y: 5.0, h: 2.5, d: 2.6, z: -0.8 };
const ER = { y: 2.9, z: 1.6 };
/** The helipad on the wing's roof, and the height a helicopter would stand at over the lot. */
export const HELIPAD = { x: 1.75, z: WING.z, r: 3.25, y: WING.h + 0.95 };

const turnX = (g, x) => g.rotateY(Math.PI / 2).translate(x, 0, 0);
const word = (text, cap, col) => fin(lettering(text, cap, Infinity, GLYPHS), col);

const onZ = (parts, x, z) => parts.map((g) => g.translate(x, 0, z));
const onX = (parts, x, z) => parts.map((g) => turnX(g, 0).translate(x, 0, z));
/** A cross `s` tall, standing on `y`, `t` thick. */
const cross = (s, x, y, z, col, t = 0.3) => [B(s / 3, s, t, x, y, z, col), B(s, s / 3, t + 0.02, x, y + s / 3, z, col)];
const acUnit = (x, y, z, w, d, h) => B(w, h, d, x, y, z, PALETTE.rooftop);

/** What the main building merges into the city's mesh, as `STRUCTURES` answers it. */
export function hospitalParts() {
  const { w, d, x, h } = MAIN;
  const parts = [
    B(w, h, d, x, 0, 0, WHITE, 0, MAT.STUCCO), B(w - 0.5, 0.12, d - 0.5, x, h, 0, ROOF),
    ...[-1, 1].flatMap((s) => [B(0.35, 0.6, d, x + s * (w / 2 - 0.175), h, 0, WHITE), B(w - 0.7, 0.6, 0.35, x, h, s * (d / 2 - 0.175), WHITE)]),
    B(2.6, 1.3, 2.4, x - 1.4, h + 0.12, -3.0, PALETTE.rooftop), acUnit(x + 1.5, h + 0.12, -3.3, 1.2, 1.5, 0.75), acUnit(x - 1.9, h + 0.12, 1.2, 1.1, 1.1, 0.6),
    B(w + 0.5, 0.5, d + 0.5, x, 5.55, 0, CORAL),
    // The blade, past the roof.
    B(BLADE.w, BLADE.h, BLADE.d, BLADE.x, BLADE.y, BLADE.z, CORAL),
  ];
  // The front: a coral band between the two strips of glass (`hospitalGlass`), over a lobby under a deep canopy.
  const mid = x - 0.35;
  parts.push(...onZ([B(w - 1.2, 2.5, 0.2, 0, 0, 0.1, INK), ...[-1, 1].map((s) => B(0.2, 2.5, 0.28, s * (w - 1.2) / 6, 0, 0.14, WHITE)),
    B(w - 0.1, 0.4, 1.75, 0, 2.6, 0.875, CORAL), ...[-1, 1].map((s) => CY(0.14, 0.14, 2.6, s * (w / 2 - 0.5), 0, 1.45, WHITE, 10))], mid, MAIN_Z));
  // Emergency, on the street under the bridge.
  parts.push(...onX([B(3.5, 2.75, 0.14, 0, 0, 0.07, FRAME), ...[-1, 1].map((s) => B(1.55, 2.6, 0.2, s * 0.82, 0, 0.1, INK)),
    B(4.2, 0.95, 0.4, 0, ER.y, 0.2, RED)], STREET_X, ER.z));
  return parts;
}

/** The new wing's outline grown by `by`, and as a solid `h` tall standing on `y`. The curve is lit as one (`soft`). */
function plan(by) {
  const [w, d] = [WING.w / 2 + by, WING.d / 2 + by];
  const r = WING.r + by;
  const s = new THREE.Shape();
  // In (x, -z), which is what lying a shape down makes of it.
  s.moveTo(-w, -d);
  s.lineTo(w - r, -d);
  s.absarc(w - r, -d + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w, d);
  s.lineTo(-w, d);
  return s;
}
function slab(by, h, y, col, { inner = null, side = MAT.NONE } = {}) {
  const shape = plan(by);
  if (inner !== null) shape.holes.push(plan(inner));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2);
  const [p, n] = [g.attributes.position, g.attributes.normal];
  const [cx, cz] = [WING.w / 2 - WING.r, WING.d / 2 - WING.r];
  for (let k = 0; k < p.count; k++) {
    if (Math.abs(n.getY(k)) > 0.5 || Math.min(n.getX(k) * Math.sign(n.getX(k) + n.getZ(k)), n.getZ(k) * Math.sign(n.getX(k) + n.getZ(k))) < 0.02) continue;
    const [x, z] = [p.getX(k) - cx, p.getZ(k) - cz];
    const l = Math.hypot(x, z) * Math.sign(x * n.getX(k) + z * n.getZ(k));
    n.setXYZ(k, x / l, 0, z / l);
  }
  return fin(g.translate(0, y, WING.z), col, MAT.NONE, side, true);
}

/** What the new wing merges into the city's mesh. */
export function hospitalWingParts() {
  const { d, z, h } = WING;
  const parts = [
    slab(0, h, 0, WHITE, { side: MAT.STUCCO }), slab(0.16, 0.35, 0, FRAME), slab(0.3, 0.4, 3.45, CORAL),
    slab(0.3, 0.3, h, CORAL), slab(0, 0.55, h + 0.3, WHITE, { inner: -0.35 }), slab(-0.3, 0.1, h + 0.3, ROOF),
    ...cross(2.4, -3.5, h + 0.4, 0.9, TEAL, 0.4), B(1.9, 1.2, 1.9, -3.6, h + 0.4, -3.6, PALETTE.rooftop),
    // The helipad, standing just clear of the parapet: a yellow ring and an H.
    ...[[1, 0], [0.86, 0.05], [0.74, 0.1]].map(([k, up]) => CY(HELIPAD.r * k, HELIPAD.r * k, HELIPAD.y - h - 0.5 + up, HELIPAD.x, h + 0.4, HELIPAD.z, k === 0.86 ? PALETTE.hospitalPadRing : PALETTE.hospitalPad, 36)),
    word('H', 2.7, WHITE).rotateX(-Math.PI / 2).translate(HELIPAD.x, HELIPAD.y + 0.03, HELIPAD.z),
    // The door to the garden side.
    ...onZ([B(2.3, 2.7, 0.3, 0, 0, 0.15, CORAL), B(1.8, 2.35, 0.36, 0, 0.1, 0.18, INK), B(0.12, 2.35, 0.42, 0, 0.1, 0.21, CORAL)], -3.2, z + d / 2),
  ];
  return parts;
}

/** The bridge, about the main building's origin, over to a wing `reach` away. */
function bridgeParts(reach) {
  const [x0, x1] = [STREET_X, reach - WING.w / 2];
  const [len, x] = [x1 - x0, (x0 + x1) / 2];
  const { y, h, d, z } = BRIDGE;
  return [B(len, 0.5, d, x, y, z, CORAL), B(len, 0.4, d + 0.24, x, y + h - 0.4, z, WHITE),
    ...[x0 + 0.2, x1 - 0.2].map((at) => B(0.4, h - 0.9, d - 0.04, at, y + 0.5, z, WHITE))];
}

/** The glass, about the main building's origin: one unbroken strip a floor right round both buildings, and the bridge's
 *  sides (Tyler, 2027-01-01: "a single horz strip of reflective windows office building style"). */
function glassParts(reach) {
  const { w, d, x } = MAIN;
  const [x0, x1] = [STREET_X, reach - WING.w / 2];
  return [
    ...[3.7, 6.5].map((y) => B(w + 0.12, 1.6, d + 0.12, x, y, 0, GLASS)), B(0.12, 1.6, 4.2, STREET_X + 0.06, 0.9, -3.0, GLASS),
    ...[1.25, 4.85].map((y) => slab(0.06, 1.55, y, GLASS).translate(reach, 0, 0)),
    B(x1 - x0, BRIDGE.h - 0.9, BRIDGE.d - 0.3, (x0 + x1) / 2, BRIDGE.y + 0.5, BRIDGE.z, GLASS),
  ];
}

/**
 * Window glass but for the wing's rounded corner, which is plain: the streaks run along a flat pane, and each facet of a
 * curve started its own, which came out as a barcode. `SHEEN` is the sky the glass shader lays over the rest of it
 * (WINDOW_SHEEN, util/geo.js), so the two meet in one colour.
 */
const SHEEN = [0.066, 0.086, 0.114];
function clearCorner(g) {
  setFinish(g, FINISH.WINDOW);
  const { normal, color, aFinish } = g.attributes;
  for (let k = 0; k < normal.count; k += 3) {
    const bent = [0, 1, 2].some((n) => Math.abs(normal.getX(k + n)) > 0.01 && Math.abs(normal.getZ(k + n)) > 0.01);
    if (bent) for (let n = k; n < k + 3; n++) {
      aFinish.setX(n, FINISH.MATTE);
      color.setXYZ(n, color.getX(n) + SHEEN[0], color.getY(n) + SHEEN[1], color.getZ(n) + SHEEN[2]);
    }
  }
  return g;
}

const standing = (name) => edgeLots().flatMap((l) => l.builds).find((b) => b.structure === name) ?? null;

/**
 * What cannot merge into the city: the bridge (above), the glass, and the letters of its two signs, which are lit. Null
 * without a hospital. `at` and `wing` are where its two halves stand.
 */
export function createHospitalBridge({ y, at = standing('hospital'), wing = standing('hospitalWing') }) {
  if (!at || !wing) return null;
  const rand = hash01(at.x, at.z);
  const merged = (parts, keep) => {
    for (const g of parts) {
      for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k);
      g.translate(at.x, y, at.z);
      stampEntry(g, at.x, at.z, rand);
    }
    const out = mergeGeometries(parts, false);
    parts.forEach((g) => g.dispose());
    return out;
  };
  const plain = ['position', 'normal', 'color'];
  const mesh = new THREE.Mesh(merged(fillMat(bridgeParts(wing.x - at.x)), [...plain, 'aMat']), patchProc(propMaterial({ smooth: true })));
  mesh.name = 'hospital-bridge';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // On the skyline's own glass (`glaze`, city/buildings.js): hard streaks of sky across it, and no rooms behind.
  const panes = merged(glassParts(wing.x - at.x).map(clearCorner), [...plain, 'aFinish']);
  const glass = new THREE.Mesh(panes, propMaterial({ smooth: true, gloss: { geometry: panes, mirror: GLASS_MIRROR.curtain } }));
  glass.name = 'hospital-glass';
  glass.receiveShadow = true;
  const letters = [...'HOSPITAL'].map((ch, k) => turnX(word(ch, 1.02, WHITE), 0)
    .translate(BLADE.x + BLADE.w / 2 + 0.04, BLADE.y + BLADE.h - 1.1 - k * 1.34, BLADE.z));
  const er = turnX(word('EMERGENCY', 0.56, WHITE), 0).translate(STREET_X + 0.44, ER.y + 0.475, ER.z);
  const sign = new THREE.Mesh(merged([er, ...letters], plain),
    unlitMaterial({ vertexColors: true }));
  sign.name = 'hospital-sign';
  const group = new THREE.Group();
  group.name = 'hospital';
  group.add(mesh, glass, sign);
  return { group, mesh, glass, sign, at };
}
