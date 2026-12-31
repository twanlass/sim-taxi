import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { METRO, isArterialX, isArterialZ } from './grid.js';
import { color } from '../palette.js';
import { bakeColor, hash01, propMaterial, stampEntry } from '../util/geo.js';

/**
 * Skywalks (`?city=metro`, `?skywalk=classic` to drop them): glazed footbridges from one tower to
 * the tower facing it across a street, a few storeys up.
 *
 * They are here for the skyline and not for the road (Tyler, 2026-12-27: "connect 2 city blocks
 * with like a skywalk situation, just add some like verticality to things"). A city of blocks reads
 * as a grid partly because nothing ever crosses a street but the street itself; a bridge overhead
 * ties two blocks into one building and puts something *in* the canyon. Nothing drives on one and
 * nothing hits one: the soffit stands at `CLEAR` or higher, over the free-drive solids' cut
 * (`SOLID_CLEAR`, 2.3) and over a box truck, and the mesh is kept out of the solid list.
 *
 * Chosen off the towers the city already built, with no draw spent: two towers on neighbouring
 * blocks whose ground tiers overlap by `MIN_OVERLAP` along the street and both stand `MIN_WALL`
 * tall, on a street that is not a main one (an arterial carries the L and a planted median, and is
 * a third wider). The pairs are ranked by a hash of where they stand and the best `MAX` kept, at
 * most one to a tower.
 */
export const SKYWALKS = METRO && (typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('skywalk') !== 'classic'
  : globalThis.process?.env?.SKYWALK !== 'classic');

const MAX = 7;
const MIN_OVERLAP = 2.6;
const MIN_WALL = 5.4;      // both ground tiers at least this tall, so the bridge lands on a wall
const CLEAR = 3.4;         // the soffit, at the lowest
const BODY_H = 1.5;
const WIDTH = 2.2;
const MAX_GAP = 13;        // a street and its two pavements; the river and an arterial are wider
const INTO = 0.06;         // how far each end runs into its wall, so no end face shows

function box(x0, x1, y0, y1, z0, z1, col) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return bakeColor(g, col);
}

/** The candidate bridges between `towers`, best first: `{ axis, a0, a1, at, y, key }`. */
export function planSkywalks(towers) {
  const out = [];
  for (const a of towers) {
    for (const b of towers) {
      if (a === b || !a.block || !b.block || a.block.bent || b.block.bent) continue;
      if (Math.min(a.groundTop, b.groundTop) < MIN_WALL) continue;
      const sameCol = a.block.bi === b.block.bi && b.block.bj === a.block.bj + 1;
      const sameRow = a.block.bj === b.block.bj && b.block.bi === a.block.bi + 1;
      if (!sameCol && !sameRow) continue;
      // `axis` is the way the bridge runs. Over an east-west street it runs along z.
      const axis = sameCol ? 'z' : 'x';
      if (axis === 'z' ? isArterialX(b.block.bj) : isArterialZ(b.block.bi)) continue;
      const gap = axis === 'z' ? b.z0 - a.z1 : b.x0 - a.x1;
      if (gap < 4 || gap > MAX_GAP) continue;
      const lo = axis === 'z' ? Math.max(a.x0, b.x0) : Math.max(a.z0, b.z0);
      const hi = axis === 'z' ? Math.min(a.x1, b.x1) : Math.min(a.z1, b.z1);
      if (hi - lo < MIN_OVERLAP) continue;
      const at = (lo + hi) / 2;
      // 0.437 and not a round 0.45: the height is read off the tower's own top, and so are its
      // window frames', so a round offset put the walk's roof on the plane of a frame's top ledge
      // where it runs into the wall (tools/zfight.mjs, 0.26 u² on city 296).
      const y = Math.max(CLEAR, Math.min(a.groundTop, b.groundTop) - BODY_H - 0.437);
      const [a0, a1] = axis === 'z' ? [a.z1, b.z0] : [a.x1, b.x0];
      out.push({ axis, a0, a1, at, y, a, b, key: hash01(at * 0.37 + a0, a1 * 0.61 - at) });
    }
  }
  out.sort((p, q) => p.key - q.key);
  const used = new Set();
  return out.filter((w) => {
    if (used.has(w.a) || used.has(w.b)) return false;
    used.add(w.a); used.add(w.b);
    return true;
  }).slice(0, MAX);
}

/** One bridge's parts: a steel tube, a band of glass down each side, a roof with a lip, two knees. */
function parts(w) {
  const frame = color('skywalkFrame');
  const glass = color('skywalkGlass');
  const roof = color('skywalkRoof');
  const h = WIDTH / 2;
  // Built running along x from a0 to a1 at z = 0, then turned for a z bridge.
  const out = [
    box(w.a0 - INTO, w.a1 + INTO, w.y, w.y + BODY_H, -h, h, frame),
    box(w.a0 - INTO, w.a1 + INTO, w.y + BODY_H, w.y + BODY_H + 0.12, -h - 0.12, h + 0.12, roof),
    box(w.a0 - INTO, w.a1 + INTO, w.y - 0.1, w.y, -h - 0.06, h + 0.06, roof),
  ];
  // The glazing: bays between mullions, proud of the tube by 0.02 on both sides.
  const len = w.a1 - w.a0;
  const bays = Math.max(2, Math.round(len / 1.5));
  const bay = len / bays;
  for (let k = 0; k < bays; k++) {
    const x0 = w.a0 + k * bay + 0.12;
    const x1 = w.a0 + (k + 1) * bay - 0.12;
    out.push(box(x0, x1, w.y + 0.3, w.y + BODY_H - 0.2, -h - 0.02, h + 0.02, glass));
  }
  // A knee under each end, back to the wall.
  for (const [x, s] of [[w.a0, 1], [w.a1, -1]]) {
    out.push(box(Math.min(x, x + s * 0.5), Math.max(x, x + s * 0.5), w.y - 0.55, w.y - 0.1, -0.16, 0.16, frame));
  }
  const mid = (w.a0 + w.a1) / 2;
  for (const g of out) {
    if (w.axis === 'z') { g.rotateY(-Math.PI / 2); g.translate(w.at, 0, 0); } else g.translate(0, 0, w.at);
    const [cx, cz] = w.axis === 'z' ? [w.at, mid] : [mid, w.at];
    stampEntry(g, cx, cz, hash01(cx, cz));
  }
  return out;
}

/** The skywalks' one mesh for `towers`, or null where there are none (the island, `?skywalk=classic`). */
export function createSkywalks(towers) {
  if (!SKYWALKS || !towers?.length) return null;
  const walks = planSkywalks(towers);
  if (!walks.length) return null;
  const geo = mergeGeometries(walks.flatMap(parts), false);
  const mesh = new THREE.Mesh(geo, propMaterial());
  mesh.name = 'skywalks';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const entrySites = walks.map((w) => {
    const mid = (w.a0 + w.a1) / 2;
    const [x, z] = w.axis === 'z' ? [w.at, mid] : [mid, w.at];
    return { x, z, r: (w.a1 - w.a0) / 2, rand: hash01(x, z) };
  });
  return { mesh, walks, entrySites };
}
