import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { PALETTE, jitterColor } from '../palette.js';
import { METRO, HARBOR, SOUTH_SHORE, HALF_SPAN_X, HALF_SPAN_Z, HALF_ROAD } from './grid.js';
import { KERB_H } from './ground.js';
import { WATER_Y } from './river.js';
import { createHarborLighthouse } from './hoods/harbor-landmarks.js';

// The lighthouse bluff (`?city=metro`): a rock standing in the sea off the south-east corner, where
// the harbor's water and the south shore's meet, with the harbor kit's lighthouse on top of it.
//
// Tyler, 2026-12-27, on the lighthouse standing on a city block among warehouses: "doesn't really
// make sense on its own out of context ... that's where the lighthouse is like sitting out on like a
// block or like a bluff or something out in the fog." So it is not a block any more: with the bluff
// on, hoods/index.js leaves the lighthouse out of the harbor's landmarks and this builds the one
// copy. Nothing drives here, so it has no solids, no ramps and no part in the road network.
//
// `?bluff=classic` (`BLUFF=classic` headless) puts the lighthouse back on a harbor block.

const CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('bluff') === 'classic'
  : globalThis.process?.env?.BLUFF === 'classic';

export const BLUFF = METRO && HARBOR && SOUTH_SHORE && !CLASSIC;

/** How far past the ring road's outer kerb the rock stands, east and south. The fog bank
 *  (game/edgefog.js `FOG_SEA`) begins 58 and 40 out, and its billows reach 8 back in, so this is
 *  open water on a clear frame and half lost on a thick one. */
const OUT_X = 24;
const OUT_Z = 15;
/** The top's height above the street: tall enough that the tower clears the piers beside it. */
export const BLUFF_H = 4.2;
const TOP_R = 11;
const FOOT_R = 15.5;
/** The plot the lighthouse is built on: the kit's ordinary 12-unit block. */
const PLOT = 12;

export const bluffAt = () => ({
  x: HALF_SPAN_X + HALF_ROAD + OUT_X,
  z: HALF_SPAN_Z + HALF_ROAD + OUT_Z,
});

const hash = (x, y, z) => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

export function createBluff(rng) {
  if (!BLUFF) return null;
  const { x: cx, z: cz } = bluffAt();
  const parts = [];
  const bottom = WATER_Y - 1.2;
  const height = BLUFF_H - bottom;

  // The stack: a ten-sided frustum pushed in and out by where each vertex is (CLAUDE.md: jitter by
  // position, never by index), so the faces break up into ledges without tearing at the seam.
  const core = new THREE.CylinderGeometry(TOP_R, FOOT_R, height, 11, 4, true);
  core.translate(0, bottom + height / 2, 0);
  const p = core.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const top = y > BLUFF_H - 0.01;
    const k = top ? 1 : 0.86 + hash(x, y, z) * 0.3;
    p.setXYZ(i, x * k, top ? y : y + (hash(z, x, y) - 0.5) * 0.7, z * k);
  }
  core.translate(cx, 0, cz);
  parts.push(bakeColor(core.toNonIndexed(), PALETTE.bluffRock));

  // The turf on top, a hair under the lighthouse's own ground so the two never share a plane.
  const turf = new THREE.CircleGeometry(TOP_R, 11);
  turf.rotateX(-Math.PI / 2);
  turf.rotateY(Math.PI / 11);
  turf.translate(cx, BLUFF_H, cz);
  parts.push(bakeColor(turf.toNonIndexed(), PALETTE.park));

  // Loose stone: a skirt in the wash at its foot, and falls of it lodged on the face.
  const rock = (r, x, y, z) => {
    const g = new THREE.DodecahedronGeometry(r, 0);
    g.scale(1 + rng.next() * 0.45, 0.7 + rng.next() * 0.35, 1 + rng.next() * 0.45);
    g.rotateY(rng.next() * Math.PI);
    g.translate(x, y, z);
    parts.push(bakeColor(g, jitterColor(PALETTE.riprap, rng, { l: 0.07 })));
  };
  for (let i = 0; i < 46; i++) {
    const a = rng.range(0, Math.PI * 2);
    const d = FOOT_R * rng.range(0.9, 1.16);
    rock(rng.range(0.9, 2.1), cx + Math.cos(a) * d, WATER_Y + rng.range(-0.1, 0.7), cz + Math.sin(a) * d);
  }
  for (let i = 0; i < 26; i++) {
    const a = rng.range(0, Math.PI * 2);
    const t = rng.range(0.15, 0.85);
    const d = THREE.MathUtils.lerp(FOOT_R, TOP_R, t) * 1.02;
    rock(rng.range(0.6, 1.3), cx + Math.cos(a) * d, THREE.MathUtils.lerp(WATER_Y, BLUFF_H, t), cz + Math.sin(a) * d);
  }

  const mesh = new THREE.Mesh(mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)), false), propMaterial());
  mesh.name = 'bluff';
  mesh.castShadow = true;
  mesh.receiveShadow = true;

  // The lighthouse, built as it would be on a block and lifted whole. Its parts are in world
  // coordinates on the street's level, so the lift is the group's and nothing inside it moves.
  const h = PLOT / 2;
  const block = { i: -1, j: -1, type: 'hood', bounds: { cx, cz, x0: cx - h, x1: cx + h, z0: cz - h, z1: cz + h } };
  const light = createHarborLighthouse(block, rng);
  light.group.position.y = BLUFF_H - KERB_H + 0.02;

  const group = new THREE.Group();
  group.name = 'bluff';
  group.add(mesh, light.group);
  return { group, mesh, light, update: light.update ?? (() => {}) };
}
