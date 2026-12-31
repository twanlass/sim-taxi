import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash01, propMaterial, unlitMaterial } from '../../util/geo.js';
import { fillMat, patchProc } from '../procmat.js';
import { treeParts } from '../props.js';
import { LOT_Y } from '../roadside.js';
import { ball, bx, c, cyl, globeLamp, glowOf, topiary } from './uptown-kit.js';
import { FILLERS } from './uptown-fillers.js';
import { MARKS } from './uptown-marks.js';

// Uptown: the posh shopping neighbourhood of the metro (`?city=metro`). Pale stone, slate and
// verdigris, gold lettering, striped awnings, clipped green. See docs/hoods/uptown.md for every
// piece, its gameplay hook and its measured cost.
//
// This file is the contract (README.md): `HOOD`, `LANDMARKS`, and the street dressing. The pieces
// are in uptown-fillers.js (the ordinary blocks, four looks) and uptown-marks.js (the set pieces);
// what they are built with is uptown-kit.js; the colours are uptown.colors.js.

const withGlow = (piece) => ({ ...piece, glow: glowOf });

/**
 * Street dressing: along the two kerbs of each ordinary block the camera sees, a neat row of
 * clipped trees on one and globe lamps with planted tubs on the other (which is which is hashed
 * off the block, so a street alternates). Set-piece blocks dress themselves and are left alone.
 * One merged solid mesh and one glow mesh for the whole hood.
 */
function dress({ blocks, rng }) {
  const solid = [];
  const lit = [];
  const y = LOT_Y - 0.03;                 // the pavement itself
  const put = (parts, list = solid) => { for (const g of parts.flat(Infinity)) list.push(g); };
  for (const block of blocks) {
    if (block.type !== 'hood' || block.kit?.slot !== 'filler') continue;
    const { x0, x1, z0, z1, cx, cz } = block.bounds;
    const treesOnZ = hash01(cx * 0.71, cz * 0.29) < 0.5;
    const IN = 0.42;                      // in from the kerb
    for (const edge of ['z', 'x']) {
      const at = (u) => (edge === 'z' ? [cx + u, z1 - IN] : [x1 - IN, cz + u]);
      if ((edge === 'z') === treesOnZ) {
        for (const u of [-3.5, 0, 3.5]) {
          const [x, z] = at(u + rng.jitter(0.15));
          // A tree grate, and a small clipped street tree (the city's own `treeParts`).
          put([bx(x - 0.42, x + 0.42, y, y + 0.036, z - 0.42, z + 0.42, c('iron'))]);   // 0.006 proud of the lot a neighbour lays at the same level
          put(treeParts(x, z, rng, { height: rng.range(2.5, 2.9), trunk: 0.5 }));
        }
      } else {
        for (const u of [-4.3, 4.3]) {
          const [x, z] = at(u);
          const lamp = globeLamp(x, z, y, { h: 2.5, twin: true, axis: edge === 'z' ? 'x' : 'z' });
          put(lamp.post); put(lamp.globe, lit);
        }
        for (const u of [-1.5, 1.5]) {
          const [x, z] = at(u);
          put([cyl(x, z, y, y + 0.5, 0.3, c('planter'), { top: 0.38, seg: 8 }), topiary(x, z, y + 0.45, 'ball', 0.55)]);
        }
        // A valet stand on some: a little lectern and a key board.
        if (rng.chance(0.35)) {
          const [x, z] = at(0);
          put([bx(x - 0.22, x + 0.22, y, y + 1.05, z - 0.22, z + 0.22, c('valet')), bx(x - 0.26, x + 0.26, y + 1.05, y + 1.12, z - 0.26, z + 0.26, c('gold')),
            ball(x, y + 1.3, z, 0.1, c('gold'), { seg: 6 })]);
        }
      }
    }
  }
  const group = new THREE.Group();
  group.name = 'uptown-dress';
  if (solid.length) {
    const mesh = new THREE.Mesh(mergeGeometries(fillMat(solid), false), patchProc(propMaterial({ smooth: true })));
    solid.forEach((g) => g.dispose());
    mesh.name = 'uptown-dress-solid';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  let glow = null;
  if (lit.length) {
    glow = new THREE.Mesh(mergeGeometries(lit, false), unlitMaterial({ vertexColors: true }));
    lit.forEach((g) => g.dispose());
    glow.name = 'uptown-dress-glow';
    group.add(glow);
  }
  return { group, glow };
}

export const HOOD = {
  id: 'uptown',
  label: 'Uptown',
  fillers: FILLERS.map(withGlow),
  landmarks: MARKS.map(withGlow),
  dress,
};

export const LANDMARKS = [...HOOD.fillers, ...HOOD.landmarks];
