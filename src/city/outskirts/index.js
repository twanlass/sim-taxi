// The outskirts: the ring of blocks round the island, each side of it a neighbourhood of its own.
//
// The island was 5 × 5 land blocks of one building generator's towers. Growing it by a block on
// every side (Tyler, 2026-12-28: "add another block all around the map", with "some awesome
// landmarks and filler buildings" from the 4x city thread) would have been 24 more blocks of the same
// grid, which is what was wrong with `?city=big`. So the ring is where the city changes: the middle
// 25 blocks are the downtown they always were, and each edge is built from a kit of its own
// (city/outskirts/kits.js) with one or two landmarks in it (structures.js), to docs/landmarks.md.
//
// A ring block is still `type: 'built'`, so everything that furnishes a kerb (lamps, hydrants,
// bins, the people) treats it as it would any block; it carries `hood`, and `createBuildings`
// leaves a block with a `hood` to this file.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial, stampEntry } from '../../util/geo.js';
import { fillMat } from '../procmat.js';
import { GRID_I, GRID_J } from '../grid.js';
import { rowBlock, mixBlock } from './kits.js';

/**
 * Which neighbourhood each edge is, clockwise from the far-left edge of the screen. The two far
 * edges take the tall landmarks (a clock tower, a chimney) and the two near ones the low ones,
 * because anything on a near edge stands between the camera and the ring's own street.
 */
export const EDGES = [
  { id: 'campus', on: (b) => b.bi === 0, landmarks: ['hall'] },
  { id: 'industrial', on: (b) => b.bj === 0, landmarks: ['factory'] },
  { id: 'mision', on: (b) => b.bi === GRID_I - 1, landmarks: ['church', 'hacienda'] },
  { id: 'uptown', on: (b) => b.bj === GRID_J - 1, landmarks: ['cinema', 'diner'] },
];

/** How much of a border block is drawn from the neighbourhood round the corner (docs/landmarks.md, rule 8). */
export const BORDER_MIX = 0.25;

const hash01 = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };
const squareBlock = (blocks, block) => !(blocks.bends ?? [])
  .some((b) => b.lower?.includes(block) || (b.bentEdge?.(block) ?? null) !== null);

/**
 * Mark the ring's built blocks with their neighbourhood. No draw: every generator downstream reads
 * the layout's stream after here. A corner block belongs to the edge that comes first clockwise and
 * mixes in the next; so does the block beside a corner along each edge.
 */
export function planOutskirts(blocks) {
  for (const block of blocks) {
    if (block.type !== 'built' || !squareBlock(blocks, block)) continue;
    const sides = EDGES.filter((e) => e.on(block));
    if (!sides.length) continue;
    // The corner where the last edge meets the first wraps round.
    const [first, second] = sides.length === 2 && sides[0] === EDGES[0] && sides[1] === EDGES[3] ? [sides[1], sides[0]] : sides;
    block.hood = first.id;
    block.hoodMix = second?.id ?? null;
    if (!block.hoodMix) {
      // One in from a corner: the neighbourhood that corner turns into.
      const along = first.id === 'campus' || first.id === 'mision' ? block.bj : block.bi;
      const last = (first.id === 'campus' || first.id === 'mision' ? GRID_J : GRID_I) - 1;
      const k = EDGES.indexOf(first);
      const before = EDGES[(k + 3) % 4].id; const after = EDGES[(k + 1) % 4].id;
      // Which end of an edge meets which neighbour depends on the way the edge runs.
      const lowEnd = { campus: after, industrial: before, mision: before, uptown: after }[first.id];
      const highEnd = lowEnd === after ? before : after;
      if (along === 1) block.hoodMix = lowEnd;
      else if (along === last - 1) block.hoodMix = highEnd;
    }
  }
  return blocks;
}

/** A block big enough for a landmark's lot beside a row: an ordinary 12, not one an arterial narrowed. */
const fullSize = (b) => b.bounds.x1 - b.bounds.x0 > 11.9 && b.bounds.z1 - b.bounds.z0 > 11.9;

/**
 * Build every ring block. One mesh, under the smooth material so a drum or a dome lights from its
 * own normals (every other part carries a normal per face and comes out as flat as it would anyway).
 */
export function createOutskirts(rng, blocks) {
  const hoods = blocks.filter((b) => b.hood && b.type === 'built');
  if (!hoods.length) return null;

  // The landmarks first: one to a block, never two on touching blocks, on a block that is all one
  // neighbourhood where there is one. Picked by hash of the block's place, so a kit change cannot
  // move them.
  const landmarkOf = new Map();
  const touching = (a, b) => Math.abs(a.bi - b.bi) <= 1 && Math.abs(a.bj - b.bj) <= 1;
  for (const edge of EDGES) {
    for (const [n, id] of edge.landmarks.entries()) {
      const free = hoods.filter((b) => b.hood === edge.id && fullSize(b) && !landmarkOf.has(b)
        && ![...landmarkOf.keys()].some((o) => touching(o, b)));
      // Never a corner block: the island's fog is deepest there and the first diner stood in it.
      const inner = free.filter((b) => EDGES.filter((e) => e.on(b)).length === 1);
      const pool = inner.some((b) => !b.hoodMix) ? inner.filter((b) => !b.hoodMix) : inner;
      if (!pool.length) continue;
      landmarkOf.set(pool[Math.floor(hash01(pool.length + n * 3.1, blocks.length * 0.37 + pool[0].bounds.x0) * pool.length) % pool.length], id);
    }
  }

  const parts = [];
  const entrySites = [];
  const landmarks = [];
  for (const block of hoods) {
    const { x0, x1, z0, z1 } = block.bounds;
    // The kits lay a row half a unit inside what they are handed; this puts it on the building line
    // every other block keeps (`INSET`, 0.85).
    const b = { x0: x0 + 0.35, x1: x1 - 0.35, z0: z0 + 0.35, z1: z1 - 0.35 };
    const style = () => (block.hoodMix && rng.chance(BORDER_MIX) ? block.hoodMix : block.hood);
    const landmark = landmarkOf.get(block) ?? null;
    const geos = landmark ? rowBlock(b, block.hood, rng, landmark, 2) : mixBlock(b, style, rng);
    const cx = (x0 + x1) / 2; const cz = (z0 + z1) / 2; const rand = hash01(cx, cz);
    for (const g of geos) {
      for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color', 'aMat'].includes(k)) g.deleteAttribute(k);
      stampEntry(g, cx, cz, rand);
      parts.push(g);
    }
    entrySites.push({ x: cx, z: cz, r: (x1 - x0) / 2, rand });
    if (landmark) landmarks.push({ id: landmark, hood: block.hood, block, x: b.x1 - 3.6, z: cz });
  }

  const mesh = new THREE.Mesh(mergeGeometries(fillMat(parts), false), propMaterial({ smooth: true }));
  parts.forEach((p) => p.dispose());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'outskirts';
  return { mesh, meshes: [mesh], entrySites, landmarks, blocks: hoods };
}
