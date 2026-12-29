import * as THREE from 'three';
import { GROUNDMAT_CLASSIC, MAT, PROC, groundMat } from './procmat.js';

// Which way the slabs of a sidewalk lie.
//
// The paving was one square grid over the whole city, 2.5 to a slab, and a sidewalk is 1.6 to 2 deep:
// so wherever a grid line happened to fall inside the walk it drew a joint running *along* it, and
// cut every slab there into two slivers (Tyler, 2026-12-28, circling one beside a park: "adjust the
// sidewalk texture tiling so there isn't this vertical joint"). A walk is laid the other way about:
// slabs the full depth of it, with joints across it only, and one slab on each corner.
//
// So a walk is cut into its four sides and four corners here, each told its direction and where its
// joints start, and the shader (`paving` in city/procmat.js) draws joints one way. Both ride in the
// material's `seed`, which paving had no use for: 0 is the old square grid, `100 + phase` is joints
// across x, and `200 + phase` joints across z. The slabs are stretched to fit a whole number into
// each side, by a few percent, so no side ends on a sliver.

const ACROSS_X = 100;
const ACROSS_Z = 200;
// Where a joint falls, to the 1/64 of a unit the shader snaps it back to.
const phaseOf = (at) => Math.round((((at % PROC.slab) + PROC.slab) % PROC.slab) * 64) / 64;

function stamp(geo, seed, scale = 1) {
  const m = geo.attributes.aMat;
  for (let i = 0; i < m.count; i++) { m.setZ(i, seed); m.setW(i, scale); }
}

/** Joints across a run along `axis` ('x' or 'z') from `from` to `to`, one landing on each end. */
function runOf(axis, from, to) {
  const n = Math.max(1, Math.round((to - from) / PROC.slab));
  const scale = (to - from) / (n * PROC.slab);
  return { seed: (axis === 'x' ? ACROSS_X : ACROSS_Z) + phaseOf(from / scale), scale };
}

/** One slab with no joint on it anywhere, centred on `mid` in x. Good up to `PROC.slab` wide. */
const single = (mid) => ({ seed: ACROSS_X + phaseOf(mid - PROC.slab / 2), scale: 1 });

/** Pave a straight strip along `axis` with slabs its full width. */
export function paveRun(geo, axis, from, to) {
  groundMat(geo, MAT.PAVING);
  if (GROUNDMAT_CLASSIC) return geo;
  const { seed, scale } = runOf(axis, from, to);
  stamp(geo, seed, scale);
  return geo;
}

// Vertices as flat arrays of every attribute, position first: what a cut has to interpolate.
function cut(tris, dist) {
  const out = [];
  for (const tri of tris) {
    const d = tri.map(dist);
    if (d.every((v) => v >= -1e-6) || d.every((v) => v <= 1e-6)) { out.push(tri); continue; }
    for (const s of [1, -1]) {
      const poly = [];
      for (let i = 0; i < 3; i++) {
        const [a, b, da, db] = [tri[i], tri[(i + 1) % 3], d[i] * s, d[(i + 1) % 3] * s];
        if (da >= 0) poly.push(a);
        if ((da > 0 && db < 0) || (da < 0 && db > 0)) {
          // Always from the same end, so the triangle next door lands on the same float.
          const [p, q, dp, dq] = da > 0 === s > 0 ? [a, b, da, db] : [b, a, db, da];
          const t = dp / (dp - dq);
          poly.push(p.map((v, k) => v + (q[k] - v) * t));
        }
      }
      for (let i = 2; i < poly.length; i++) out.push([poly[0], poly[i - 1], poly[i]]);
    }
  }
  return out;
}

/**
 * Pave the walk round a block. `geo` is its flat top surface, whatever its outline and holes;
 * `rect` the rectangle it fills and `depth` how deep the walk is.
 *
 * What lies behind the walk (a lawn's rounded corners, the garage's forecourt, the yard a building
 * does not fill) goes with the side it is nearest, so that side's joints just run on into it and
 * nothing draws a line where the walk stops. `inside` as 'x' or 'z' gives all of it joints across that axis
 * instead: the sweep of pavement in front of a row of lots that follows a bend.
 */
export function paveWalk(geo, rect, depth, inside = null) {
  groundMat(geo, MAT.PAVING);
  if (GROUNDMAT_CLASSIC) return geo;
  const flat = geo.index ? geo.toNonIndexed() : geo;
  const names = ['position', ...Object.keys(flat.attributes).filter((n) => n !== 'position')];
  const attrs = names.map((n) => flat.attributes[n]);
  let tris = [];
  for (let i = 0; i < attrs[0].count; i += 3) {
    tris.push([0, 1, 2].map((k) => attrs.flatMap((a) => Array.from({ length: a.itemSize }, (_, c) => a.getComponent(i + k, c)))));
  }
  // Half a joint short of the corner, so the joint between the two is drawn whole by the side.
  const at = depth - PROC.slabJoint / 2;
  const { x0, x1, z0, z1 } = rect;
  for (const d of [(v) => v[0] - x0 - at, (v) => x1 - at - v[0], (v) => v[2] - z0 - at, (v) => z1 - at - v[2]]) tris = cut(tris, d);
  if (!inside) {
    for (const d of [
      (v) => (v[0] - x0) - (v[2] - z0), (v) => (x1 - v[0]) - (v[2] - z0),
      (v) => (v[0] - x0) - (z1 - v[2]), (v) => (x1 - v[0]) - (z1 - v[2]),
    ]) tris = cut(tris, d);
  }
  const runX = runOf('x', x0 + depth, x1 - depth);
  const runZ = runOf('z', z0 + depth, z1 - depth);
  const lay = tris.map((tri) => {
    const x = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
    const z = (tri[0][2] + tri[1][2] + tri[2][2]) / 3;
    const dx = Math.min(x - x0, x1 - x);
    const dz = Math.min(z - z0, z1 - z);
    if (dx < at && dz < at) return single(x - x0 < at ? x0 + depth / 2 : x1 - depth / 2);
    if (dz < at) return runX;
    if (dx < at) return runZ;
    return (inside ? inside === 'x' : dz < dx) ? runX : runZ;
  });
  const out = new THREE.BufferGeometry();
  let offset = 0;
  names.forEach((name, n) => {
    const size = attrs[n].itemSize;
    const data = new Float32Array(tris.length * 3 * size);
    tris.forEach((tri, i) => tri.forEach((v, k) => {
      for (let c = 0; c < size; c++) data[(i * 3 + k) * size + c] = v[offset + c];
      if (name === 'aMat') { data[(i * 3 + k) * size + 2] = lay[i].seed; data[(i * 3 + k) * size + 3] = lay[i].scale; }
    }));
    out.setAttribute(name, new THREE.BufferAttribute(data, size));
    offset += size;
  });
  geo.dispose();
  if (flat !== geo) flat.dispose();
  return out;
}
