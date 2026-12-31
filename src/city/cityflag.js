import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { PALETTE } from '../palette.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { lettering } from '../geometry/lettering.js';

// The flag of Cloud City, the name on the taxi's plates: three towers standing out of a white cloud on blue, over a
// gold stripe with the name on it. It flies over the police station (Tyler, 2026-12-30: "let's change to a "Cloud
// city" flag and animate it or have it draped").
//
// It is flat shapes in layers, cut small enough to bend (`EDGE`), and every frame each corner is put where the wave
// has it. That is one draw and about 1,500 triangles, so it is done here and not in a shader that every depth
// pass would then need as well.

/** Along the fly and down the hoist. */
export const FLAG_W = 3.7;
export const FLAG_H = 2.3;
const STRIPE = 0.66;
const EDGE = 0.34;
/** Swung about its pole from the wall's line toward the camera, which looks from 45 degrees round (Tyler, 2026-12-30:
 *  "rotate the flag a touch so more of it if facing the camera"). */
const TURN = Math.PI / 6;
const TURN_C = Math.cos(TURN);
const TURN_S = Math.sin(TURN);
/** How far each layer stands off the one under it. The cloth bends about 0.02 between two corners `EDGE` apart. */
const LAYER = 0.045;

/** The flat flag: x from the fly end at 0 to the hoist at `FLAG_W`, y up from its foot, facing +Z; z is the layer. */
function flatFlag() {
  const cut = new TessellateModifier(EDGE, 8);
  const rect = (x0, x1, y0, y1) => new THREE.PlaneGeometry(x1 - x0, y1 - y0).translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
  const disc = (r, x, y) => new THREE.CircleGeometry(r, 18).translate(x, y, 0);
  const mid = FLAG_W / 2;
  const parts = [];
  const lay = (g, layer, col) => {
    const flat = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(flat.attributes)) if (k !== 'position') flat.deleteAttribute(k);
    parts.push(bakeColor(cut.modify(flat).translate(0, 0, layer * LAYER), col));
  };
  lay(rect(0, FLAG_W, STRIPE, FLAG_H), 0, PALETTE.cityFlagSky);
  lay(rect(0, FLAG_W, 0, STRIPE), 0, PALETTE.cityFlagGold);
  // Its back, for a view from behind: the same two colors, turned round.
  lay(rect(0, FLAG_W, STRIPE, FLAG_H).rotateY(Math.PI).translate(FLAG_W, 0, 0), -0.5, PALETTE.cityFlagSky);
  lay(rect(0, FLAG_W, 0, STRIPE).rotateY(Math.PI).translate(FLAG_W, 0, 0), -0.5, PALETTE.cityFlagGold);
  for (const [x, w, top] of [[-0.42, 0.32, 1.78], [0, 0.36, 2.1], [0.42, 0.32, 1.62]]) {
    lay(rect(mid + x - w / 2, mid + x + w / 2, 1.0, top), 1, PALETTE.cityFlagNavy);
  }
  for (const [r, x, y] of [[0.3, -0.8, 1.12], [0.4, -0.3, 1.2], [0.36, 0.3, 1.16], [0.28, 0.8, 1.1]]) {
    lay(disc(r, mid + x, y), 2, PALETTE.cityFlagCloud);
  }
  lay(rect(mid - 0.8, mid + 0.8, 0.82, 1.15), 2, PALETTE.cityFlagCloud);
  lay(lettering('CLOUD CITY', 0.36, FLAG_W - 0.4).translate(mid, STRIPE / 2, 0), 1, PALETTE.cityFlagNavy);
  // Indexed, so a corner that six triangles share is bent once: 0.63 ms a frame before, in Node.
  return mergeVertices(mergeGeometries(parts, false));
}

/** How far the cloth stands off its own plane, `u` from the hoist and `v` up: held at the pole, freer toward the fly. Half as
 *  deep again, and the camera, which looks across it, loses letters of the name in the folds. */
const wave = (u, v, t) => (u / (u + 0.7)) * (0.16 * Math.sin(2.3 * u - 4.6 * t + 0.5 * v) + 0.045 * Math.sin(4.4 * u - 7.9 * t - 0.7 * v));

/**
 * The flag on a pole at `x`, `z` with its top corner at `y`, flying back over the roof and facing the camera
 * (`TURN`). The three are in the mesh's own space: stand the mesh on the ground, which is what the city's entrance
 * grows it from.
 */
export function createCityFlag({ x, y, z }) {
  const geometry = flatFlag();
  const flat = geometry.attributes.position.array.slice();
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  const mesh = new THREE.Mesh(geometry, propMaterial({ smooth: true }));
  mesh.name = 'city-flag';
  mesh.userData.flat = flat;     // the native app waves it itself (tools/rrsc.mjs `layFlagFlat`)
  mesh.castShadow = true;
  // No shadow falls on it: with the sun behind, its own would cover the side we see.
  mesh.receiveShadow = false;
  // Its bounds move with it, and three measures them once.
  mesh.frustumCulled = false;
  pos.setUsage(THREE.DynamicDrawUsage);
  nor.setUsage(THREE.DynamicDrawUsage);
  let clock = 0;
  const update = (dt) => {
    clock += dt;
    // The wind comes and goes, and the fly end sinks as it drops.
    const sag = 0.03 + 0.014 * Math.sin(clock * 0.8) + 0.006 * Math.sin(clock * 2.1);
    for (let k = 0; k < flat.length; k += 3) {
      const u = FLAG_W - flat[k];
      const v = flat[k + 1];
      const layer = flat[k + 2];
      const w = wave(u, v, clock);
      const du = (wave(u + 0.02, v, clock) - w) / 0.02;
      const dv = (wave(u, v + 0.02, clock) - w) / 0.02;
      // The way out of the cloth here. `u` runs toward -X.
      const n = 1 / Math.hypot(du, dv, 1);
      const [nx, ny, nz] = [du * n, -dv * n, n];
      const [along, out] = [-u * 0.95 + nx * layer, w + nz * layer];
      pos.array[k] = x + along * TURN_C + out * TURN_S;
      pos.array[k + 1] = y - FLAG_H + v - sag * u * u + ny * layer;
      pos.array[k + 2] = z - along * TURN_S + out * TURN_C;
      const side = layer < 0 ? -1 : 1;
      // Lit as it hung before the turn, facing the sun: turned, the sun is behind it and the gold went mauve. Cloth
      // lets light through, and the ripples still shade.
      nor.array[k] = nx * side;
      nor.array[k + 1] = ny * side;
      nor.array[k + 2] = nz * side;
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
  };
  update(0);
  return { mesh, update };
}
