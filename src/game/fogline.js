import * as THREE from 'three';

// The line the fog of war keeps to (game/edgefog.js), as a map of distances.
//
// The bank is measured from a line round the city: the ring road's rounded rectangle, or on a city shaped by hand a loop
// of points anybody can drag (`FOG_LINES`, city/blockswaps.js; game/fogshape.js; Tyler, 2026-12-30: "can you make a tool
// so I can edit the fog boundary line?"). How far a point is from a loop of 36 is 300 segments to ask, for every pixel,
// so it is worked out once into a small texture and the shaders read that. It took over from a rectangle and three
// clearings beside it that each had a formula and a uniform of its own in GLSL and in TSL.

/** The map: `2 * SPAN` of world a side in `SIZE` texels. Past its edge it reads the edge, where the bank is long solid. */
export const FOG_MAP_SPAN = 160;
const SIZE = 128;
/** Points laid between two of the loop's own. */
const STEPS = 8;

const half = new Uint16Array(SIZE * SIZE);
/** The same in full floats, for the taxi's wall (`readFogMap`). */
const full = new Float32Array(SIZE * SIZE);
export const fogMap = new THREE.DataTexture(half, SIZE, SIZE, THREE.RedFormat, THREE.HalfFloatType);
fogMap.minFilter = fogMap.magFilter = THREE.LinearFilter;
fogMap.generateMipmaps = false;
fogMap.colorSpace = THREE.NoColorSpace;

/** Work the map out from `dist(x, z)`, what `edgeFogDist` answers. */
export function drawFogMap(dist) {
  const texel = (2 * FOG_MAP_SPAN) / SIZE;
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      const d = dist((i + 0.5) * texel - FOG_MAP_SPAN, (j + 0.5) * texel - FOG_MAP_SPAN);
      full[j * SIZE + i] = d;
      half[j * SIZE + i] = THREE.DataUtils.toHalfFloat(d);
    }
  }
  fogMap.needsUpdate = true;
}

/** What a shader reads at (x, z): the map between its four nearest texels. For whoever asks many times a frame. */
export function readFogMap(x, z) {
  const at = (v) => Math.min(SIZE - 1.001, Math.max(0, (v / (2 * FOG_MAP_SPAN) + 0.5) * SIZE - 0.5));
  const [u, v] = [at(x), at(z)];
  const [i, j] = [Math.floor(u), Math.floor(v)];
  const [a, b] = [u - i, v - j];
  const k = j * SIZE + i;
  return (full[k] * (1 - a) + full[k + 1] * a) * (1 - b) + (full[k + SIZE] * (1 - a) + full[k + SIZE + 1] * a) * b;
}

/** The smooth closed curve through `points` (centripetal Catmull-Rom, which never loops back on itself), as points. */
export function fogCurve(points) {
  const n = points.length;
  const out = [];
  const gap = (u, v) => Math.sqrt(Math.hypot(u[0] - v[0], u[1] - v[1])) || 1e-3;
  for (let i = 0; i < n; i++) {
    const p = [-1, 0, 1, 2].map((k) => points[(i + k + n) % n]);
    const t = [0];
    for (let k = 0; k < 3; k++) t.push(t[k] + gap(p[k], p[k + 1]));
    for (let k = 0; k < STEPS; k++) {
      const at = t[1] + ((t[2] - t[1]) * k) / STEPS;
      const mix = (u, v, a, b) => [0, 1].map((q) => (u[q] * (b - at) + v[q] * (at - a)) / (b - a));
      const a = [0, 1, 2].map((m) => mix(p[m], p[m + 1], t[m], t[m + 1]));
      out.push(mix(mix(a[0], a[1], t[0], t[2]), mix(a[1], a[2], t[1], t[3]), t[1], t[2]));
    }
  }
  return out;
}

/** (x, z) => how far it is outside the closed line `ring`, negative inside. */
export function outsideOf(ring) {
  const n = ring.length;
  const seg = new Float64Array(n * 5);
  for (let i = 0; i < n; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % n];
    const [dx, dz] = [bx - ax, bz - az];
    seg.set([ax, az, dx, dz, 1 / Math.max(dx * dx + dz * dz, 1e-9)], i * 5);
  }
  return (x, z) => {
    let best = Infinity;
    let inside = false;
    for (let i = 0; i < seg.length; i += 5) {
      const px = x - seg[i];
      const pz = z - seg[i + 1];
      const dx = seg[i + 2];
      const dz = seg[i + 3];
      const t = Math.min(1, Math.max(0, (px * dx + pz * dz) * seg[i + 4]));
      const ex = px - dx * t;
      const ez = pz - dz * t;
      best = Math.min(best, ex * ex + ez * ez);
      if ((pz < 0) !== (pz < dz) && px < (dx * pz) / dz) inside = !inside;
    }
    return inside ? -Math.sqrt(best) : Math.sqrt(best);
  };
}
