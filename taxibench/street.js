import * as THREE from 'three';
import { createScene } from '../src/game/scene.js';
import { createDaylight } from '../src/game/daylight.js';
import { VIEW_DIR } from '../src/game/camera.js';
import { bakeColor, propMaterial, setPaintLook, setClassicPaint } from '../src/util/geo.js';
import { markOccluder, unmarkOccluder } from '../src/game/ssao.js';
import { renderBudget, decideLooks, createRenderPath } from '../src/game/renderpath.js';
import { PALETTE } from '../src/palette.js';
import { createTaxiMesh, TAXI_SCALE } from '../src/geometry/taxi.js';
import { createRoofSign } from '../src/geometry/roofsign.js';
import { createChameleon } from '../src/geometry/taxiparts.js';
import { createStreetTaxi, STREET, STREET_FIELDS } from '../src/geometry/streettaxi.js';

const $ = (i) => document.getElementById(i);
const KEY = 'taxi-bench-1';
const state = { view: 'b', model: 'new', cam: 'own', tab: 'Body', parts: { bar: 1, engine: 1, tyres: 1, cham: 0 }, T: { ...STREET } };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s) { Object.assign(state, s, { T: { ...STREET } }); for (const k in STREET) if (Number.isFinite(s.T?.[k])) state.T[k] = s.T[k]; } } catch { /* starts fresh */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ ...state, T: Object.fromEntries(Object.entries(state.T).filter(([k, v]) => v !== STREET[k])) })); } catch { /* not kept */ } };

// --- the street's own renderer, sun and passes
const budget = renderBudget();
decideLooks(budget);
setClassicPaint(false); setPaintLook('real');
const canvas = $('st');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const path = createRenderPath(renderer, budget);
const { scene, sun, hemi, sky, fog } = createScene({ shadowMapSize: 2048 });
path.addOverlays(scene);
Object.assign(sun.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12 });
sun.shadow.camera.updateProjectionMatrix();
const daylight = createDaylight({ sun, hemi, sky, fog }, 16.4);
daylight.setCycling(false);
daylight.apply();
const flat = (g, c, y) => { const m = new THREE.Mesh(bakeColor(g.rotateX(-Math.PI / 2), c), propMaterial()); m.position.y = y; m.receiveShadow = true; scene.add(m); return m; };
flat(new THREE.PlaneGeometry(400, 400), PALETTE.asphalt, 0);
for (let i = -6; i < 7; i++) flat(new THREE.PlaneGeometry(1.6, 0.16), PALETTE.laneLine ?? '#d9d2b8', 0.02).position.set(i * 4, 0.02, -3.1);

const holder = new THREE.Group();
scene.add(holder);
let car = null, info = '';
const dispose = () => { if (!car) return; holder.remove(car.root); unmarkOccluder(car.root); car.root.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat()) m?.dispose(); }); car = null; };
function build() {
  dispose();
  const root = new THREE.Group();
  if (state.model === 'now') {
    const t = createTaxiMesh();
    t.setParts({ ...state.parts });
    root.add(t.group);
    car = { root, taxi: t, turn: (y) => { t.group.rotation.y = y; t.updatePaint(y); } };
  } else {
    const t = createStreetTaxi(state.T, state.parts);
    t.group.scale.setScalar(TAXI_SCALE);
    const sign = createRoofSign({ x: -0.12, y: t.roofY + 0.012 });
    t.group.add(sign.anchor);
    const paint = createChameleon(t.paintable);
    paint.set(state.parts.cham > 0);
    root.add(t.group);
    car = { root, turn: (y) => { t.group.rotation.y = y; paint.update(y); } };
  }
  holder.add(root);
  markOccluder(root);
  let tris = 0, draws = 0;
  root.traverseVisible((o) => { if (o.isMesh && o.material.visible && !/hit|ghost/.test(o.name)) { draws++; tris += (o.geometry.index ?? o.geometry.attributes.position).count / 3; } });
  info = `Street taxi: ${Math.round(tris).toLocaleString('en-US')} triangles, ${draws} draws. The garage one is about 15,000.`;
  $('info').textContent = info;
}

// --- cameras: the game's angle, or low like the garage's, and the same again at the size it is played
const LOW = new THREE.Vector3(1, 0.42, 1).normalize();
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 1400), wide = cam.clone();
let half = 3.3;
const PLAY = 7.7;
function aim(c, dir, h, w, hh, ox = 0, oy = 0) {
  c.position.set(0, 1.25, 0).addScaledVector(dir, 400);
  c.lookAt(0, 1.25, 0);
  Object.assign(c, { left: (-w / 2 - ox) * h, right: (w / 2 - ox) * h, top: (hh / 2 - oy) * h, bottom: (-hh / 2 - oy) * h });
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
}
function draw() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const sz = renderer.getSize(new THREE.Vector2());
  if (sz.x !== w || sz.y !== h) renderer.setSize(w, h, false);
  const unit = (2 * half) / Math.min(h, w * 0.86);
  renderer.setScissorTest(false);
  aim(cam, state.cam === 'low' ? LOW : VIEW_DIR, unit, w, h, w > h * 1.4 ? -w * 0.12 : 0);
  path.render(scene, cam, {});
  const r = $('pip').getBoundingClientRect(), b = canvas.getBoundingClientRect();
  const x = r.left - b.left, y = b.bottom - r.bottom;
  renderer.setScissorTest(true);
  renderer.setScissor(x, y, r.width, r.height);
  aim(wide, VIEW_DIR, 1 / PLAY, w, h, x + r.width / 2 - w / 2, y + r.height / 2 - h / 2);
  path.render(scene, wide, {});
  renderer.setScissorTest(false);
}

// --- the garage follows, and leads: its lift's angle is the one both cars turn to
const G = () => (window.garage?.S ? window.garage : null);
let spin = 0.35, drag = null, ready = false;
const GARAGE_AZ = Math.atan2(0.6, 1), STREET_AZ = Math.PI / 4;
const own = new THREE.Vector3(0.6, 0.3, 1).normalize();
function garageCam() {
  const g = G(); if (!g) return;
  const d = state.cam === 'street' ? VIEW_DIR : own;
  window.__gdir.set(d.x, d.y, d.z);
  g.size();
  const p = $('pg'), a = p.clientWidth / Math.max(1, p.clientHeight);
  g.cam.clearViewOffset();
  g.cam.fov = a > 1.25 ? 25 : 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(12.5)) * 1.25 / a) * 180 / Math.PI;
  g.cam.updateProjectionMatrix();
}
const fitted = { bar: false, engine: false, tyres: false, cham: false };
function syncGarage() {
  const g = G(); if (!g || !ready) return;
  for (const id in fitted) {
    const want = state.parts[id] > 0;
    if (want === fitted[id]) continue;
    fitted[id] = want;
    if (id === 'cham') { g.taxi.livery.uStyle.value = want ? 2 : 0; g.taxi.livery.uWipe.value = -3; g.taxi.livery.uWipeY.value = -9; } else g.toggle(id);
  }
}
async function openGarage() {
  while (!G()) await new Promise((r) => setTimeout(r, 60));
  const g = G();
  garageCam();
  g.open({ cash: 99999, parts: { bar: 0, engine: 0, tyres: 0, cham: 0 }, health: 1, day: 0, no: 1 }, { onPay() {}, onLeave() {} });
  $('wg').remove();
  await new Promise((r) => setTimeout(r, 2600));
  ready = true;
  syncGarage();
}

// --- controls
const press = (box, key, v) => { for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset[key] === String(v)); };
function ui() {
  press($('view'), 'v', state.view); press($('model'), 'm', state.model); press($('cam'), 'c', state.cam);
  $('stage').className = state.view;
  $('stag').textContent = state.model === 'now' ? 'Street, in the game now' : 'Street, new';
  for (const row of document.querySelectorAll('.up')) press(row, 'l', state.parts[row.dataset.id]);
  press($('tabs'), 't', state.tab);
}
const seg = (id, f) => $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { f(b.dataset); ui(); save(); garageCam(); } });
seg('view', (d) => { state.view = d.v; });
seg('model', (d) => { state.model = d.m; build(); });
seg('cam', (d) => { state.cam = d.c; });
const UPS = [['bar', 'Bull bar', 3, 'Bull bar'], ['engine', 'Motor', 3, 'Motor'], ['tyres', 'Wheels', 3, 'Wheels'], ['cham', 'Paint', 1]];
$('ups').innerHTML = UPS.map(([id, n, max]) => `<div class="up" data-id="${id}"><span>${n}</span><div class="seg">${Array.from({ length: max + 1 }, (_, l) => `<button data-l="${l}" aria-label="${n} ${l ? `level ${l}` : 'off'}">${l || 'Off'}</button>`).join('')}</div></div>`).join('');
$('ups').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const id = b.closest('.up').dataset.id;
  state.parts[id] = +b.dataset.l;
  const tab = UPS.find((u) => u[0] === id)[3];
  if (tab && state.parts[id]) { state.tab = tab; fields(); }
  build(); syncGarage(); ui(); save();
});
$('tabs').innerHTML = Object.keys(STREET_FIELDS).map((t) => `<button data-t="${t}">${t}</button>`).join('');
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { state.tab = b.dataset.t; fields(); ui(); save(); } });
let due = false;
const NEEDS = { 'Bull bar': 'bar', Motor: 'engine' };
function fields() {
  $('fields').innerHTML = STREET_FIELDS[state.tab].map(([k, n, a, b]) => `<label class="f" for="f-${k}"><span>${n}</span><output></output><input id="f-${k}" type="range" min="${a}" max="${b}" step="${(b - a) / 100}"></label>`).join('');
  for (const [k] of STREET_FIELDS[state.tab]) {
    const i = $(`f-${k}`), row = i.parentElement;
    const show = () => { row.querySelector('output').textContent = state.T[k].toFixed(3).replace(/0$/, ''); row.classList.toggle('on', state.T[k] !== STREET[k]); };
    i.value = state.T[k];
    show();
    i.addEventListener('input', () => {
      state.T[k] = +i.value; show();
      const need = NEEDS[state.tab];
      if (need && !state.parts[need]) { state.parts[need] = 1; syncGarage(); }
      if (state.model !== 'new') state.model = 'new';
      ui(); due = true;
    });
    i.addEventListener('change', save);
    row.addEventListener('dblclick', () => { state.T[k] = STREET[k]; i.value = STREET[k]; show(); due = true; save(); });
  }
}
$('reset').onclick = () => { state.T = { ...STREET }; fields(); due = true; save(); };
$('copy').onclick = async () => {
  const text = `Street taxi: ${JSON.stringify(Object.fromEntries(Object.entries(state.T).filter(([k, v]) => v !== STREET[k])))}`;
  $('out').value = text;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied'; } catch { $('out').hidden = false; $('out').select(); $('copy').textContent = 'Select and copy'; }
  setTimeout(() => { $('copy').textContent = 'Copy values'; }, 1600);
};
// Drag either car and both turn. Two fingers or the wheel zoom the street one.
const touches = new Map();
canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); touches.set(e.pointerId, [e.clientX, e.clientY]); drag = e.clientX; const g = G(); if (g) g.S.aim = null; });
canvas.addEventListener('pointermove', (e) => {
  if (!touches.has(e.pointerId)) return;
  const gap = () => { const [a, b] = [...touches.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  if (touches.size > 1) { const was = gap(); touches.set(e.pointerId, [e.clientX, e.clientY]); zoom(was / Math.max(1, gap())); return; }
  touches.set(e.pointerId, [e.clientX, e.clientY]);
  const d = (e.clientX - drag) * 0.009; drag = e.clientX;
  const g = G();
  if (g) { g.S.spin += d; g.S.spinV = 0; g.S.aim = null; } else spin += d;
});
const drop = (e) => { touches.delete(e.pointerId); const left = [...touches.values()][0]; if (left) drag = left[0]; };
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
const zoom = (k) => { half = Math.min(14, Math.max(0.8, half * k)); };
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.0012)); }, { passive: false });
new ResizeObserver(garageCam).observe($('pg'));

fields(); ui(); build(); openGarage();
function frame() {
  const g = G();
  if (g) { spin = g.S.spin; g.skip = state.view === 's'; }
  if (due) { due = false; build(); }
  car.turn(spin + (state.cam === 'street' ? 0 : STREET_AZ - GARAGE_AZ));
  if (state.view !== 'g') draw();
}
const loop = () => { requestAnimationFrame(loop); if (!window.bench.manual) frame(); };
window.bench = { get car() { return car; }, state, build, frame, syncGarage, ui, garageCam, manual: false, zoom, set spin(v) { const g = G(); if (g) { g.S.aim = null; g.S.spin = v; } spin = v; } };
loop();
