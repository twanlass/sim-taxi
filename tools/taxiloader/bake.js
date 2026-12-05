// The loading taxi's sprite bake (game/loadbar.js): the hero taxi, side-on from the startup
// screen's own camera (game/splash.js `SPLASH_VIEWS.side`) and under its own two lights, drawn twice
// into one sheet — painted on top, in primer underneath. The loader lays the painted one over the
// primer one and uncovers it left to right. tools/taxiloader.mjs reads the sheet back off
// `window.__sheet` and writes assets/loader/taxi.webp.
//
// The primer is the same car with every vertex wearing `taxiBody` repainted `loadPrimer`: the
// chequer, glass, tyres, lamps and roof sign stay as they are, so the empty car is plainly the same
// car, just not painted yet.
import * as THREE from 'three';
import { forWebGL } from '../../src/util/gpu.js';
import { createTaxiMesh } from '../../src/geometry/taxi.js';
import { setGhostOutlines } from '../../src/geometry/ghostoutline.js';
import { SPLASH_VIEWS } from '../../src/game/splash.js';
import { SUN } from '../../src/game/scene.js';
import { renderBudget, decideLooks } from '../../src/game/renderpath.js';
import { PALETTE, color } from '../../src/palette.js';
import { SHEET_W, SHEET_FRAME_H } from '../../src/game/loadtaxi.js';

// What propMaterial bakes into every shader, decided before any mesh exists, as main.js does.
decideLooks(renderBudget());

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(SHEET_W, SHEET_FRAME_H);
renderer.setClearColor(0x000000, 0);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, SUN.fill));
const sun = new THREE.DirectionalLight(PALETTE.sun, SUN.intensity);
sun.position.set(
  Math.cos(SUN.azimuth) * Math.cos(SUN.elevation),
  Math.sin(SUN.elevation),
  Math.sin(SUN.azimuth) * Math.cos(SUN.elevation),
);
scene.add(sun);

const taxi = forWebGL(() => createTaxiMesh());
setGhostOutlines(taxi.group, false);
// The see-through-buildings silhouette is a stencil trick the game's passes resolve; drawn plainly
// it paints the whole car flat yellow.
taxi.group.traverse((o) => { if (o.name.startsWith('ghost')) o.visible = false; });
scene.add(taxi.group);
taxi.group.updateMatrixWorld(true);

const view = SPLASH_VIEWS.side;
const box = new THREE.Box3();
taxi.group.traverseVisible((o) => {
  if (!o.geometry) return;
  const mats = [].concat(o.material);
  if (mats.some((m) => m && m.visible)) box.expandByObject(o);
});
const centre = box.getCenter(new THREE.Vector3());
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
camera.position.copy(view.dir).multiplyScalar(100).add(centre);
camera.lookAt(centre);
camera.updateMatrixWorld(true);
// Framed on the box's corners, fitted to the sheet's width; the frame's height is fixed, so the
// car sits on its bottom edge with whatever room is left above it.
let halfW = 0;
let lowY = Infinity;
let highY = -Infinity;
const corner = new THREE.Vector3();
for (let k = 0; k < 8; k++) {
  corner.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z);
  corner.applyMatrix4(camera.matrixWorldInverse);
  halfW = Math.max(halfW, Math.abs(corner.x));
  lowY = Math.min(lowY, corner.y);
  highY = Math.max(highY, corner.y);
}
halfW *= 1.02;
const halfH = (halfW * SHEET_FRAME_H) / SHEET_W;
const midY = (lowY + highY) / 2;
Object.assign(camera, { left: -halfW, right: halfW, top: midY + halfH, bottom: midY - halfH });
camera.updateProjectionMatrix();

const sheet = document.createElement('canvas');
sheet.width = SHEET_W;
sheet.height = SHEET_FRAME_H * 2;
const ctx = sheet.getContext('2d');
document.body.appendChild(sheet);

renderer.render(scene, camera);
ctx.drawImage(renderer.domElement, 0, 0);

// Primer: every vertex in the body's paint, repainted.
const paint = color('taxiBody');
const primer = color('loadPrimer');
let repainted = 0;
taxi.group.traverse((o) => {
  const col = o.geometry?.attributes?.color;
  if (!col) return;
  for (let i = 0; i < col.count; i++) {
    if (Math.abs(col.getX(i) - paint.r) + Math.abs(col.getY(i) - paint.g) + Math.abs(col.getZ(i) - paint.b) < 0.03) {
      col.setXYZ(i, primer.r, primer.g, primer.b);
      repainted++;
    }
  }
  col.needsUpdate = true;
});
renderer.render(scene, camera);
ctx.drawImage(renderer.domElement, 0, SHEET_FRAME_H);

window.__sheet = {
  url: sheet.toDataURL('image/webp', 0.92),
  failures: repainted ? [] : ['no vertex wore taxiBody: the primer frame is the painted car'],
  // Where the car's own extent lands in the frame, as fractions, for the fill's start and end.
  extent: { top: (midY + halfH - highY) / (2 * halfH), bottom: (midY + halfH - lowY) / (2 * halfH) },
};
