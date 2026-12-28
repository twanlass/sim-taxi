import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';

// The mohawk's crest (shop part `mohawk`, Tyler, 2026-12-27: "New hat time: Mohawk"). The shaved head under it is
// `mohawkCapGeometry` in rooftoys.js; this is the hair, which bends: a row of spikes from the brow over the crown to the
// nape, each about its own root. What bends them is game/mohawk.js.

/** The head's half length and half width, and its height (`mohawkCapGeometry`). */
export const HEAD = Object.freeze({ long: 0.62, wide: 0.56, high: 0.6 });
/** The head's outline from the side, `k` 0 the brow to 2 the nape, 1 the crown: squarer than a dome, to hold the taxi sign's corners. */
export function headAt(k) {
  const a = Math.min(1, k <= 1 ? k : 2 - k) * Math.PI / 2;
  return [(k <= 1 ? 1 : -1) * HEAD.long * Math.cos(a) ** 0.64, HEAD.high * Math.sin(a)];
}

// Each spike: where on the head (`headAt`), radians it points back from straight up, its length, half its foot along the
// car, and half its foot across. Few and fat (13 thin ones ran together into one shape at play zoom, where the gaps are
// what says mohawk), and standing taller than the crown of any other hat.
const SPIKES = [
  [0.3, -1.0, 0.86, 0.2, 0.17], [0.54, -0.6, 1.16, 0.21, 0.185], [0.77, -0.24, 1.38, 0.22, 0.195], [1.0, 0.1, 1.46, 0.22, 0.2],
  [1.23, 0.45, 1.38, 0.22, 0.195], [1.46, 0.82, 1.16, 0.21, 0.185], [1.7, 1.24, 0.86, 0.2, 0.17],
];
export const SPIKE_COUNT = SPIKES.length;
const ROWS = 9;
const SIDES = 12;
const LEAN = new THREE.Vector3();

/** The crest standing up, ready for `bendCrest`. */
export function crestGeometry() {
  const stops = ['mohawkRoot', 'mohawkHair', 'mohawkTip'].map((n) => color(n));
  const roots = [];
  const parts = SPIKES.map(([k, back, length, along, across], n) => {
    const [x, y] = headAt(k);
    const up = new THREE.Vector3(-Math.sin(back), Math.cos(back), 0);
    const fore = new THREE.Vector3(Math.cos(back), Math.sin(back), 0);
    // Sunk, so that no foot shows over the curve of the head.
    const root = new THREE.Vector3(x, y, 0).addScaledVector(up, -0.1);
    roots.push(root);
    const at = (r, s) => {
      const u = r / ROWS;
      const a = (s / SIDES) * Math.PI * 2;
      // A full foot and a sharp end.
      const size = (1 - u) ** 0.85;
      return root.clone().addScaledVector(up, u * (length + 0.1)).addScaledVector(fore, Math.cos(a) * along * size).add(LEAN.set(0, 0, -Math.sin(a) * across * size));
    };
    const P = [];
    const U = [];
    for (let r = 0; r < ROWS; r++) {
      for (let s = 0; s < SIDES; s++) {
        const [a, b, c, d] = [at(r, s), at(r, s + 1), at(r + 1, s + 1), at(r + 1, s)];
        const [lo, hi] = [r / ROWS, (r + 1) / ROWS];
        const tris = r === ROWS - 1 ? [[a, b, d, lo, lo, hi]] : [[a, b, d, lo, lo, hi], [b, c, d, lo, hi, hi]];
        for (const [p, q, t, i, j, l] of tris) { P.push(...p.toArray(), ...q.toArray(), ...t.toArray()); U.push(i, j, l); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    softenNormals(setFinish(bakeColor(g, stops[1]), FINISH.MATTE), 80);
    const c = g.attributes.color;
    const mixed = new THREE.Color();
    U.forEach((u, i) => {
      if (u < 0.45) mixed.lerpColors(stops[0], stops[1], u / 0.45); else mixed.lerpColors(stops[1], stops[2], (u - 0.45) / 0.55);
      c.setXYZ(i, mixed.r, mixed.g, mixed.b);
    });
    g.userData.at = U.map((u) => [n, u]);
    return g;
  });
  const g = mergeGeometries(parts, false);
  const at = parts.flatMap((p) => p.userData.at);
  parts.forEach((p) => p.dispose());
  g.attributes.position.setUsage(THREE.DynamicDrawUsage);
  g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
  // It never leaves the hat, and a sphere measured standing up would be wrong for it blown flat.
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.6, 0), 2.2);
  g.userData.crest = {
    roots, spike: Uint8Array.from(at, ([n]) => n), u: Float32Array.from(at, ([, u]) => u),
    off: g.attributes.position.array.slice(), facing: g.attributes.normal.array.slice(),
  };
  return g;
}
/** Standing about, `clock` seconds in and `since` seconds after it was dropped on: each spike, for `bendCrest`. */
export function crestIdle(clock, since = Infinity) {
  // Up on end while it falls, and set ringing where it lands.
  const ring = since < 0 ? -0.16 : 0.5 * Math.exp(-5 * since) * Math.cos(24 * Math.min(since, 9));
  return SPIKES.map((_, n) => ({ back: ring + 0.03 * Math.sin(clock * 1.7 - n * 0.6), side: 0.02 * Math.sin(clock * 1.3 - n * 0.8) }));
}

const AXIS = new THREE.Vector3();
const V = new THREE.Vector3();
/**
 * Bend each spike by `poses[n]`, `{ back, side }`: radians its end is turned toward the back of the car and to its right.
 * A point `u` of the way up is turned by `u` of that, about the root, which is a curve. `way` -1 for a hat facing backwards.
 */
export function bendCrest(geometry, poses, way = 1) {
  const { roots, spike, u, off, facing } = geometry.userData.crest;
  const { position, normal } = geometry.attributes;
  for (let i = 0; i < u.length; i++) {
    const { back, side } = poses[spike[i]];
    const root = roots[spike[i]];
    AXIS.set(side * way, 0, back * way);
    const most = AXIS.length();
    if (most > 1e-6) AXIS.multiplyScalar(1 / most); else AXIS.set(0, 0, 1);
    const turn = most * u[i];
    V.fromArray(off, i * 3).sub(root).applyAxisAngle(AXIS, turn).add(root);
    position.setXYZ(i, V.x, V.y, V.z);
    V.fromArray(facing, i * 3).applyAxisAngle(AXIS, turn);
    normal.setXYZ(i, V.x, V.y, V.z);
  }
  position.needsUpdate = normal.needsUpdate = true;
}
