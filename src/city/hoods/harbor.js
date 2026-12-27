import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial } from '../../util/geo.js';
import { KERB_H, MARK_Y } from '../ground.js';
import { FILLERS } from './harbor-fillers.js';
import { MARKS_LIST } from './harbor-landmarks.js';
import { BLUFF } from '../bluff.js';
import { bollard, box, c, cyl, gull, pallets, ropeCoil, span } from './harbor-parts.js';

// The Harbor and Docks kit (README.md is the contract; docs/hoods/harbor.md describes each piece).
//
// The hood's idea: a working port that the city grew up against. Brick bonded warehouses and tin
// sheds, bars for the crews, a cold store, and the port's own machinery as its landmarks. It is the
// metro's gritty neighbourhood: rust, tar, rope, wet concrete, and then the loud colours of the
// things that are loud on a real dock (containers, crane steel, buoys, signal paint).
//
// The pieces live in harbor-fillers.js and harbor-landmarks.js, the helpers they share in
// harbor-parts.js and every colour in harbor.colors.js. This file is the contract and the street
// dressing.

// --- Street dressing ------------------------------------------------------------------------------
// What the hood's pavements carry: mooring bollards along the two kerbs of each block the camera
// sees, and here and there a coil of rope, a stack of pallets, or a tarred post with a gull on it.
// And quay rails let into the street between two harbor blocks (paint only: nothing to drive over).
//
// One merged mesh for the whole hood. Kept to the middle of each kerb, clear of the corners, where
// the fare markers and the signals stand.

const EDGE_IN = 0.32;          // how far in from the kerb the dressing stands
const CORNER_CLEAR = 2.6;      // and how far it keeps from a block's corners
const RAIL_GAUGE = 0.95;
const RAIL_Y = MARK_Y + 0.012; // over the road's own markings rather than on their plane

function dressBlock(parts, block, rng) {
  const { x0, x1, z0, z1 } = block.bounds;
  const y = KERB_H + 0.01;
  // The +Z kerb and the +X kerb: (fixed, along0, along1, place(along) -> [x, z]).
  const edges = [
    [x0 + CORNER_CLEAR, x1 - CORNER_CLEAR, (t) => [t, z1 - EDGE_IN], 0],
    [z0 + CORNER_CLEAR, z1 - CORNER_CLEAR, (t) => [x1 - EDGE_IN, t], Math.PI / 2],
  ];
  for (const [t0, t1, place, yaw] of edges) {
    const n = Math.max(2, Math.round((t1 - t0) / 2.8));
    const extra = rng.int(0, n - 1);
    for (let i = 0; i <= n; i++) {
      const [x, z] = place(t0 + ((t1 - t0) * i) / n);
      parts.push(...bollard(x, z, y));
    }
    // One odd thing a kerb, between two bollards.
    const [ex, ez] = place(t0 + ((t1 - t0) * (extra + 0.5)) / n);
    const roll = rng.next();
    if (roll < 0.3) parts.push(...ropeCoil(ex, ez, y));
    else if (roll < 0.5) parts.push(...pallets(ex, ez, rng.int(1, 2), rng, yaw + rng.jitter(0.2), y).map((g) => g));
    else if (roll < 0.75) {
      // A tarred mooring post with a gull on it.
      parts.push(cyl(0.16, 0.19, 1.25, ex, y, ez, c('post'), 7), cyl(0.2, 0.2, 0.1, ex, y + 0.95, ez, c('postDark'), 7));
      parts.push(...gull(ex, y + 1.22, ez, rng.range(0, Math.PI * 2)));
    } else if (roll < 0.88) {
      parts.push(box(0.8, 0.5, 0.6, ex, y, ez, c('pot')), box(0.84, 0.08, 0.64, ex, y + 0.36, ez, c('potNet')));
    }
  }
}

/** Quay rails in the street on a block's +Z side, where the block across that street is harbor too. */
function dressRails(parts, block, blocks, rng) {
  const { x0, x1, z1 } = block.bounds;
  const across = blocks.find((o) => o !== block && Math.abs(o.bounds.x0 - x0) < 0.5 && o.bounds.z0 > z1 + 2 && o.bounds.z0 < z1 + 14);
  if (!across || !rng.chance(0.6)) return;
  const zc = z1 + 1.15;
  for (const s of [-RAIL_GAUGE / 2, RAIL_GAUGE / 2]) {
    parts.push(span(x0 + 1.2, x1 - 1.2, RAIL_Y - 0.01, RAIL_Y, zc + s - 0.055, zc + s + 0.055, c('railSteel')));
  }
}

export function dress({ blocks, rng }) {
  const parts = [];
  const lots = blocks.filter((b) => b.bounds && (b.type === 'hood' || b.type === 'built'));
  for (const block of lots) {
    dressBlock(parts, block, rng);
    dressRails(parts, block, lots, rng);
  }
  const group = new THREE.Group();
  group.name = 'harbor-dress';
  if (parts.length) {
    const mesh = new THREE.Mesh(mergeGeometries(parts, false), propMaterial({ smooth: true }));
    parts.forEach((p) => p.dispose());
    mesh.name = 'harbor-dress-mesh';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group };
}

export const HOOD = {
  id: 'harbor',
  label: 'Harbor and Docks',
  fillers: FILLERS,
  // The lighthouse stands on its own rock in the sea when there is one (city/bluff.js).
  landmarks: MARKS_LIST.filter((m) => !(BLUFF && m.id === 'harbor-lighthouse')),
  dress,
};
export const LANDMARKS = [...HOOD.fillers, ...HOOD.landmarks];
// TEMP-SEEDS: extra bench entries to look at other seeds. Removed before hand-over.
import { makeRng as tempRng } from '../../util/rng.js';
for (const f of HOOD.fillers) for (const n of [2, 3]) LANDMARKS.push({ ...f, id: `${f.id}-s${n}`, label: `${f.label} s${n}`, create: (blk) => f.create(blk, tempRng(n * 101)) });

