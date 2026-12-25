/**
 * The free-driving collider drawn over the city (`?driveviz=walls`; Tyler, 2026-12-24: "the
 * collision geo doesn't tightly map to the visual meshes"): where the field (`createCollider` in
 * game/freedrive.js) reads zero — the walls as the car meets them — in red, and where it reads the
 * body's radius — the furthest in the taxi's centre can get — in a faint yellow. Anywhere the red
 * line is not on something drawn is a wall the player cannot see, and anywhere a drawn wall has no
 * red line is one the car drives through.
 *
 * Traced once, by marching squares over the whole map at `CELL`, interpolated along each cell edge,
 * and drawn as one static LineSegments over everything. What moves (the graveyard's breakable wall,
 * the drawbridge's arms) is drawn as it stood when traced; `retrace()` does it again.
 * Debug only: drawn depth-test off, never built unless asked for.
 */
import * as THREE from 'three';
import { lineX, lineZ, GRID_I, GRID_J } from '../city/grid.js';

const CELL = 0.5;
const PAD = 14;               // past the ring road: the island's rim and the harbor
const LIFT = 0.4;
const WALL = 0xff3344;
const REACH = 0xffdd44;

/** Segments where `f` crosses `level` over the grid, as [x0, z0, x1, z1, ...]. */
export function traceContour(f, level, { x0, x1, z0, z1, cell = CELL }) {
  const nx = Math.ceil((x1 - x0) / cell) + 1;
  const nz = Math.ceil((z1 - z0) / cell) + 1;
  const v = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = f(x0 + i * cell, z0 + j * cell) - level;
  const out = [];
  const lerp = (a, b, pa, pb) => pa + (pb - pa) * (a / (a - b));
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = v[j * nx + i];
      const b = v[j * nx + i + 1];
      const c = v[(j + 1) * nx + i + 1];
      const d = v[(j + 1) * nx + i];
      const X = x0 + i * cell;
      const Z = z0 + j * cell;
      // The crossings on the cell's four edges: top (a→b), right (b→c), bottom (d→c), left (a→d).
      const pts = [];
      if ((a < 0) !== (b < 0)) pts.push([lerp(a, b, X, X + cell), Z]);
      if ((b < 0) !== (c < 0)) pts.push([X + cell, lerp(b, c, Z, Z + cell)]);
      if ((d < 0) !== (c < 0)) pts.push([lerp(d, c, X, X + cell), Z + cell]);
      if ((a < 0) !== (d < 0)) pts.push([X, lerp(a, d, Z, Z + cell)]);
      if (pts.length === 2) out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
      else if (pts.length === 4) {
        // A saddle: pair them by the centre's sign.
        const m = (a + b + c + d) / 4;
        const [p, q, r, s] = pts;
        if ((m < 0) === (a < 0)) out.push(p[0], p[1], s[0], s[1], q[0], q[1], r[0], r[1]);
        else out.push(p[0], p[1], q[0], q[1], r[0], r[1], s[0], s[1]);
      }
    }
  }
  return out;
}

export function createWallViz({ scene, collider, bodyR = () => 1.1 }) {
  const group = new THREE.Group();
  group.name = 'wall-viz';
  group.renderOrder = 998;
  scene.add(group);
  const bounds = {
    x0: lineX(0) - PAD, x1: lineX(GRID_I) + PAD, z0: lineZ(0) - PAD, z1: lineZ(GRID_J) + PAD,
  };
  function layer(segs, hex, opacity) {
    const pos = new Float32Array((segs.length / 2) * 3);
    for (let k = 0, o = 0; k < segs.length; k += 2, o += 3) pos.set([segs[k], LIFT, segs[k + 1]], o);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.LineSegments(g, new THREE.LineBasicMaterial({
      color: hex, depthTest: false, depthWrite: false, transparent: true, opacity, toneMapped: false, fog: false,
    }));
    m.renderOrder = 998;
    m.frustumCulled = false;
    m.userData.zfight = false; // debug lines, drawn over everything by design
    return m;
  }
  function retrace() {
    for (const c of [...group.children]) { group.remove(c); c.geometry.dispose(); c.material.dispose(); }
    const d = (x, z) => collider.distance(x, z);
    group.add(layer(traceContour(d, bodyR(), bounds), REACH, 0.45));
    group.add(layer(traceContour(d, 0, bounds), WALL, 1));
  }
  retrace();
  return { group, retrace, dispose: () => scene.remove(group) };
}
