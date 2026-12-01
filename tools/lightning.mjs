/**
 * Headless checks for the lightning in the squall (game/lightning.js): that crossings roll their
 * thunderstorms at about `CHANCE`, that a stormy one strikes inside the downpour on its spacing and
 * only while the cell is up to strength, that a calm one never does, and that the flash reaches the
 * shader through the same patch of shade the squall darkens.
 *
 *   node tools/lightning.mjs
 */
import * as THREE from 'three';

globalThis.window ??= { location: { search: '' } };

const { createLightning, strikeLevel, CHANCE, GAP_MIN, GAP_MAX, STROKES, BOLT_LIFE } = await import('../src/game/lightning.js');
const { createSquall, CROSS, GAP } = await import('../src/game/squall.js');
const { makeRng } = await import('../src/util/rng.js');
const { CLOUD_UNIFORMS, setCloudShadows, propMaterial } = await import('../src/util/geo.js');

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// The envelope: a return stroke at full light, restrikes weaker, gone within a second.
check('a strike opens at full light', strikeLevel(0) === 1);
check('and restrikes after a dip', strikeLevel(STROKES[1][0] - 0.005) < strikeLevel(STROKES[1][0]) && strikeLevel(0.5) < STROKES[0][1]);
check('and is dark within a second', strikeLevel(1) < 0.01);

// A long squall: count stormy crossings and watch every strike. A stand-in for the squall that
// keeps its crossings, its cell and the fade at each end without soaking the wet map every frame
// (200 crossings of the real one is minutes of CPU); the real one is driven below.
const FADE = 0.12;
const squall = {
  state: { crossing: -1 },
  cell: { x: 0, z: 0, r: 20, on: false, strength: 0 },
  t: 0,
  update(dt) {
    this.t += dt;
    const n = Math.floor(this.t / (CROSS + GAP));
    const into = this.t - n * (CROSS + GAP);
    this.cell.on = into <= CROSS;
    if (!this.cell.on) return;
    this.state.crossing = n;
    const p = into / CROSS;
    this.cell.strength = Math.min(1, p / FADE, (1 - p) / FADE);
    this.cell.x = -90 + 180 * p;
    this.cell.z = 40 - 80 * p;
  },
};
const bolts = createLightning({ squall, rng: makeRng(9002), scene: new THREE.Scene() });
const dt = 1 / 30;
const crossings = new Map();
let inCore = true;
let weak = false;
let calm = false;
let last = -1;
let spacingOk = true;
let strikes = 0;
for (let t = 0; t < 200 * (CROSS + GAP); t += dt) {
  squall.update(dt);
  const before = bolts.state.strikes;
  bolts.update(dt);
  const n = squall.state.crossing;
  if (n >= 0 && !crossings.has(n)) crossings.set(n, bolts.state.stormy);
  if (bolts.state.strikes > before) {
    strikes += 1;
    const c = squall.cell;
    if (Math.hypot(bolts.state.at.x - c.x, bolts.state.at.z - c.z) > c.r) inCore = false;
    if (c.strength < 0.7 || !c.on) weak = true;
    if (!bolts.state.stormy) calm = true;
    if (last >= 0 && t - last < GAP_MIN - dt && squall.state.crossing === n) spacingOk = false;
    last = t;
  }
}
const stormy = [...crossings.values()].filter(Boolean).length;
const share = stormy / crossings.size;
check('about CHANCE of crossings are thunderstorms', Math.abs(share - CHANCE) < 0.12, `${stormy}/${crossings.size}`);
const perStorm = strikes / Math.max(1, stormy);
check('a thunderstorm strikes a handful of times', perStorm > 3 && perStorm < CROSS / GAP_MIN, `${perStorm.toFixed(1)} a storm`);
check('every bolt comes down inside the downpour', inCore);
check('never while the cell is fading at a corner', !weak);
check('never in a calm crossing', !calm);
check('strikes keep their spacing', spacingOk);
check('the bolt is drawn only briefly', !bolts.bolt.visible || bolts.state.since < BOLT_LIFE);

// The bolt is a ribbon facing the camera: its quads have area from the view.
const camera = new THREE.OrthographicCamera();
camera.position.set(100, 120, 100);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
// And the real squall's cell, which is what main.js hands it.
const sqRng = makeRng(9001);
const real = createSquall({ rng: () => sqRng.next() });
real.begin();
real.update(20 + CROSS / 2);
const onReal = createLightning({ squall: real, rng: makeRng(9003), scene: new THREE.Scene() });
check('the real squall\'s cell is one it can read', real.cell.on && typeof real.cell.strength === 'number'
  && real.state.crossing === 0);
onReal.update(0);
squall.t = 20;
squall.update(0);
bolts.strike(camera);
bolts.update(0, camera);
const pos = bolts.bolt.geometry.attributes.position.array;
const a = new THREE.Vector3(pos[0], pos[1], pos[2]);
const b = new THREE.Vector3(pos[3], pos[4], pos[5]);
const c = new THREE.Vector3(pos[6], pos[7], pos[8]);
// Its width (a to b, across the first quad) lies square to the view, so it is never seen edge on,
// and the quad has real area on screen.
const view = camera.getWorldDirection(new THREE.Vector3());
const across = b.clone().sub(a);
const onScreen = across.clone().cross(c.clone().sub(a)).dot(view);
check('the bolt faces the camera, not edge on', Math.abs(across.clone().normalize().dot(view)) < 1e-4 && Math.abs(onScreen) > 0.1,
  `${across.dot(view).toExponential(1)} across, ${onScreen.toFixed(2)} on screen`);
check('and reaches the ground', Math.min(...[...pos].filter((_, i) => i % 3 === 1)) < 0.5);
check('a strike shows', bolts.bolt.visible && bolts.state.flash > 0.9);
bolts.reset();
check('reset leaves nothing in the air', !bolts.bolt.visible && bolts.state.flash === 0);

// The shader: the flash lifts the same cell shade the squall darkens with, on both paths.
check('the flash is a cloud uniform', 'uCellFlash' in CLOUD_UNIFORMS);
setCloudShadows(true);
const mat = propMaterial();
const shader = { uniforms: {}, vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n#include <project_vertex>\n#include <worldpos_vertex>\n}', fragmentShader: '#include <common>\n#include <lights_fragment_begin>\n#include <lights_fragment_maps>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <fog_fragment>\n#include <dithering_fragment>\n' };
try { mat.onBeforeCompile(shader, { capabilities: {} }); } catch { /* the stand-in renderer is thin */ }
check('lit props read the flash under the cell', /uCellFlash \* cCell/.test(shader.fragmentShader) && 'uCellFlash' in shader.uniforms,
  'uniform' + ('uCellFlash' in shader.uniforms ? '' : ' missing'));
setCloudShadows(false);

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
