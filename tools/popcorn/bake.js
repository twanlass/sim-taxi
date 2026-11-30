// The popcorn sprite bake: every model in SPRITES (src/game/popcornsprites.js), built by the
// game's own builder (the workshop catalog's, plus a tree and a tower here), drawn once at the
// game's 3/4 view on a transparent background into one sheet. tools/popcorn.mjs reads the sheet
// back off `window.__sheet` and writes assets/loader/popcorn.webp.
//
// The plain WebGL renderer and the scene's own sun and fill, without the render path's AO, rim and
// bloom: a sprite is 96 CSS px, and those read at city scale, not at a thumbnail's.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createScene } from '../../src/game/scene.js';
import { VIEW_DIR } from '../../src/game/camera.js';
import { propMaterial } from '../../src/util/geo.js';
import { treeParts } from '../../src/city/props.js';
import { buildLotTower } from '../../src/city/buildings.js';
import { blockBounds } from '../../src/city/grid.js';
import { makeRng } from '../../src/util/rng.js';
import { CATALOG } from '../../src/workshop/catalog.js';
import { renderBudget, decideLooks } from '../../src/game/renderpath.js';
import { PALETTE } from '../../src/palette.js';
import { SPRITES, SHEET_COLS, CELL_PX } from '../../src/game/popcornsprites.js';

// What propMaterial bakes into every shader, decided before any mesh exists, as main.js does.
decideLooks(renderBudget());

const EXTRA = {
  tree: (rng) => {
    const mesh = new THREE.Mesh(mergeGeometries(treeParts(0, 0, rng, { height: 5, canopy: PALETTE.foliage }), false), propMaterial({ smooth: true }));
    return { object: mesh };
  },
  tower: () => {
    const block = { bi: 2, bj: 2, type: 'built', districtId: null, centrality: 0.6, bounds: blockBounds(2, 2) };
    // On the block's +X+Z corner, the two faces the camera sees: windows only go on street sides.
    const { x1, z1 } = block.bounds;
    const lot = { x0: x1 - 5, z0: z1 - 5, x1, z1 };
    for (let n = 0; n < 40; n++) {
      const { tower, meshes } = buildLotTower(lot, block, makeRng(900 + n), { height: 9 });
      if (tower) { const g = new THREE.Group(); g.add(...meshes); return { object: g }; }
    }
    throw new Error('no tower');
  },
};

const rows = Math.ceil(SPRITES.length / SHEET_COLS);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(CELL_PX, CELL_PX);
renderer.setClearColor(0x000000, 0);
renderer.shadowMap.enabled = false;
document.body.appendChild(renderer.domElement);

const { scene, sky } = createScene({ shadowMapSize: 512 });
scene.remove(sky);
scene.fog = null;
scene.fogNode = null;
scene.background = null;

const sheet = document.createElement('canvas');
sheet.width = SHEET_COLS * CELL_PX;
sheet.height = rows * CELL_PX;
const ctx = sheet.getContext('2d');
document.body.appendChild(sheet);

const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
const box = new THREE.Box3();
const corner = new THREE.Vector3();
const failures = [];

SPRITES.forEach((id, n) => {
  const entry = CATALOG.find((e) => e.id === id);
  let built;
  try {
    built = EXTRA[id] ? EXTRA[id](makeRng(7)) : entry.build(makeRng(7));
  } catch (error) {
    failures.push(`${id}: ${error.message}`);
    return;
  }
  // Daylight: lamps off, as the bench does on its Day setting.
  built.lamps?.(0);
  // The taxi's see-through-buildings silhouette is a stencil trick the game's passes resolve; drawn
  // plainly it paints the whole car flat yellow.
  built.object.traverse((o) => { if (o.name.startsWith('ghost')) o.visible = false; });
  const holder = new THREE.Group();
  holder.add(built.object);
  holder.updateMatrixWorld(true);
  box.makeEmpty();
  built.object.traverseVisible((o) => {
    if (!o.geometry) return;
    const mats = [].concat(o.material);
    if (mats.some((m) => m && m.visible)) box.expandByObject(o);
  });
  const c = box.getCenter(new THREE.Vector3());
  built.object.position.sub(c);
  holder.updateMatrixWorld(true);
  box.translate(c.negate());
  scene.add(holder);

  // Framed on the box's corners as seen down the game's view, square, with a margin.
  camera.position.copy(VIEW_DIR).multiplyScalar(100);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  let r = 0;
  for (let k = 0; k < 8; k++) {
    corner.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
    corner.applyMatrix4(camera.matrixWorldInverse);
    r = Math.max(r, Math.abs(corner.x), Math.abs(corner.y));
  }
  r *= 1.06;
  Object.assign(camera, { left: -r, right: r, top: r, bottom: -r });
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  ctx.drawImage(renderer.domElement, (n % SHEET_COLS) * CELL_PX, Math.floor(n / SHEET_COLS) * CELL_PX);
  scene.remove(holder);
});

window.__sheet = { url: sheet.toDataURL('image/webp', 0.9), failures };
