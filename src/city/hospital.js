import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { LOGO_GLYPHS } from '../game/logoglyphs.js';
import { lettering } from '../geometry/lettering.js';
import { SIGN_GLYPHS } from '../geometry/signglyphs.js';
import { MAT, fillMat, patchProc } from './procmat.js';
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

/** A window on a wall facing +Z at the origin, `y` up, in a white frame. */
const sash = (y, w, h) => [B(w + 0.36, h + 0.36, 0.14, 0, y - 0.18, 0.07, FRAME), B(w, h, 0.24, 0, y, 0.12, GLASS)];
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
    // The blade, past the roof.
    B(BLADE.w, BLADE.h, BLADE.d, BLADE.x, BLADE.y, BLADE.z, CORAL),
  ];
  // The front: two ribbons of glass with a coral band between, over a dark glass lobby under a deep canopy.
  const mid = x - 0.35;
  parts.push(...onZ([...[3.6, 6.4].flatMap((y) => [B(w - 1.2, 1.6, 0.2, 0, y, 0.1, GLASS), ...[-1, 1].map((s) => B(0.25, 1.56, 0.28, s * (w - 1.2) / 6, y, 0.14, WHITE))]),
    B(w - 0.6, 0.8, 0.3, 0, 5.4, 0.15, CORAL), B(w - 1.2, 2.5, 0.2, 0, 0, 0.1, INK), ...[-1, 1].map((s) => B(0.2, 2.5, 0.28, s * (w - 1.2) / 6, 0, 0.14, WHITE)),
    B(w - 0.1, 0.4, 2.1, 0, 2.6, 1.05, CORAL), ...[-1, 1].map((s) => CY(0.14, 0.14, 2.6, s * (w / 2 - 0.5), 0, 1.75, WHITE, 10))], mid, MAIN_Z));
  // The street side.
  for (const y of [4.25, 6.7]) for (const z of [-4.4, -2.95, 1.3, 3.1]) parts.push(...onX(sash(y, 1.2, 1.4), STREET_X, z));
  for (const z of [-4.4, -2.7]) parts.push(...onX(sash(0.9, 1.2, 1.5), STREET_X, z));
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
  const { w, d, z, h, r } = WING;
  const parts = [
    slab(0, h, 0, WHITE, { side: MAT.STUCCO }), slab(0.16, 0.35, 0, FRAME), slab(0.3, 0.4, 3.45, CORAL),
    slab(0.3, 0.3, h, CORAL), slab(0, 0.55, h + 0.3, WHITE, { inner: -0.35 }), slab(-0.3, 0.1, h + 0.3, ROOF),
    ...[1.25, 4.85].map((y) => slab(0.06, 1.55, y, GLASS)),
    ...cross(2.4, -3.5, h + 0.4, 0.9, TEAL, 0.4), B(1.9, 1.2, 1.9, -3.6, h + 0.4, -3.6, PALETTE.rooftop),
    // The helipad, standing just clear of the parapet: a yellow ring and an H.
    ...[[1, 0], [0.86, 0.05], [0.74, 0.1]].map(([k, up]) => CY(HELIPAD.r * k, HELIPAD.r * k, HELIPAD.y - h - 0.5 + up, HELIPAD.x, h + 0.4, HELIPAD.z, k === 0.86 ? PALETTE.hospitalPadRing : PALETTE.hospitalPad, 36)),
    word('H', 2.7, WHITE).rotateX(-Math.PI / 2).translate(HELIPAD.x, HELIPAD.y + 0.03, HELIPAD.z),
    // The door to the garden side.
    ...onZ([B(2.3, 2.7, 0.3, 0, 0, 0.15, CORAL), B(1.8, 2.35, 0.36, 0, 0.1, 0.18, INK), B(0.12, 2.35, 0.42, 0, 0.1, 0.21, CORAL)], -3.2, z + d / 2),
  ];
  const [ex, ez] = [w / 2 - r, z + d / 2 - r];
  for (const y of [1.25, 4.85]) {
    for (let x = -w / 2 + 1.2; x < ex + 0.1; x += 1.72) if (y > 3 || Math.abs(x + 3.2) > 1.3) parts.push(B(0.22, 1.51, 0.16, x, y, z + d / 2 + 0.08, WHITE));
    for (let k = 1; k < 3; k++) parts.push(B(0.22, 1.51, 0.16, 0, y, r + 0.08, WHITE).rotateY((k * Math.PI) / 6).translate(ex, 0, ez));
    for (let at = ez; at > z - d / 2 + 0.5; at -= 1.6) parts.push(B(0.16, 1.51, 0.22, w / 2 + 0.08, y, at, WHITE));
  }
  return parts;
}

/** The bridge, about the main building's origin, over to a wing `reach` away. */
function bridgeParts(reach) {
  const [x0, x1] = [STREET_X, reach - WING.w / 2];
  const [len, x] = [x1 - x0, (x0 + x1) / 2];
  const { y, h, d, z } = BRIDGE;
  const n = Math.round(len / 2.4);
  return [B(len, 0.5, d, x, y, z, CORAL), B(len, h - 0.9, d - 0.3, x, y + 0.5, z, GLASS), B(len, 0.4, d + 0.24, x, y + h - 0.4, z, WHITE),
    ...Array.from({ length: n + 1 }, (_, k) => B(0.26, h - 0.9, d - 0.04, x0 + 0.13 + (k * (len - 0.26)) / n, y + 0.5, z, WHITE))];
}

const standing = (name) => edgeLots().flatMap((l) => l.builds).find((b) => b.structure === name) ?? null;

/**
 * What cannot merge into the city: the bridge (above), and the letters of its two signs, which are lit. Null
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
  const letters = [...'HOSPITAL'].map((ch, k) => turnX(word(ch, 1.02, WHITE), 0)
    .translate(BLADE.x + BLADE.w / 2 + 0.04, BLADE.y + BLADE.h - 1.1 - k * 1.34, BLADE.z));
  const er = turnX(word('EMERGENCY', 0.56, WHITE), 0).translate(STREET_X + 0.44, ER.y + 0.475, ER.z);
  const sign = new THREE.Mesh(merged([er, ...letters], plain),
    unlitMaterial({ vertexColors: true }));
  sign.name = 'hospital-sign';
  const group = new THREE.Group();
  group.name = 'hospital';
  group.add(mesh, sign);
  return { group, mesh, sign };
}
