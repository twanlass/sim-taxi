import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { stampEntry, unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';

// What every glowing rooftop billboard is made of: a face lit from inside, a neon tube round its edge and
// the light they throw on the roof. The ads themselves are city/roboboard.js and city/movieboard.js.
//
// Everything is geometry and vertex colour, no canvas: the native app cannot draw a canvas texture
// it has not been handed, and the headless tools see the whole board.
//
// Built in the board's own frame, foot at the origin and facing +Z, and stood on its roof by
// `createBillboard` (city/billboard.js), which owns the steel.

/** The board the ads' numbers are for. A narrower one scales them all down together. */
export const DRAWN_W = 8;
const TUBE_R = 0.07;

/** Position and colour only, which is all an unlit part needs. */
export function lit(geometry, paint) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
  const at = typeof paint === 'function' ? paint : () => paint;
  const p = g.attributes.position;
  const rgb = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = at(p.getX(i), p.getY(i));
    rgb[i * 3] = c.r; rgb[i * 3 + 1] = c.g; rgb[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return g;
}

/** The neon tube round the board's edge. */
export function edgeTube(w, h, col) {
  const corners = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
  return corners.flatMap(([ax, ay], i) => {
    const [bx, by] = corners[(i + 1) % 4];
    const run = new THREE.CylinderGeometry(TUBE_R, TUBE_R, Math.hypot(bx - ax, by - ay), 8, 1, true);
    if (ay === by) run.rotateZ(Math.PI / 2);
    run.translate((ax + bx) / 2, (ay + by) / 2, 0.04);
    return [run, new THREE.SphereGeometry(TUBE_R, 8, 6).translate(ax, ay, 0.04)].map((g) => lit(g, col));
  });
}

/** The board's face, lit from inside: `near` round the point (x, y), `far` at the ends. */
export function field(w, h, k, near, far, [cx, cy]) {
  const c = new THREE.Color();
  return lit(new THREE.PlaneGeometry(w, h, 28, 12).translate(0, h / 2, 0.012), (x, y) => {
    const d = Math.hypot((x - cx * k) / (4 * k), (y - cy * k) / (2.4 * k));
    return c.copy(far).lerp(near, Math.exp(-d * d * 1.6));
  });
}

/** What the tubes throw on the roof below, `drop` under the board's foot: additive, gone by its rim. */
function spillPool(w, drop, glow) {
  const c = new THREE.Color();
  return lit(new THREE.RingGeometry(0, 1, 40, 8), (x, y) => c.copy(glow).multiplyScalar(Math.max(0, 1 - Math.hypot(x, y)) ** 1.7))
    .scale(w * 0.56, w * 0.5, 1).rotateX(-Math.PI / 2).translate(0, 0.04 - drop, 0.2);
}

/**
 * The board's four meshes. `body` is what stands out of it, in `bodyMaterial`, `face` its printed front,
 * `neon` the parts that glow hardest and `spill` the palette name of the light on the roof. `place`
 * stands a geometry on the roof, `anchor` is the tower's, for the entrance wave, and `drop` is how far
 * below the board's foot the deck is.
 */
export function glowBoard({ body, bodyMaterial, face, neon, spill, w, place, anchor, drop }) {
  const mesh = (parts, material, name) => {
    const g = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    place(g);
    const m = new THREE.Mesh(stampEntry(g, anchor.x, anchor.z, anchor.rand), material);
    m.name = name;
    return m;
  };
  const out = {
    body: mesh(body, bodyMaterial, 'billboard-body'),
    face: mesh(face, unlitMaterial({ vertexColors: true }), 'billboard-face'),
    neon: mesh(neon, unlitMaterial({ vertexColors: true }), 'billboard-neon'),
    spill: mesh([spillPool(w, drop, color(spill))], unlitMaterial({
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }), 'billboard-spill'),
  };
  out.body.castShadow = true;
  out.body.receiveShadow = true;
  out.spill.renderOrder = 1;
  // Light on the deck, not a surface (city/billboard.js says the same of the lamps' beams).
  out.spill.userData.zfight = false;
  return out;
}
