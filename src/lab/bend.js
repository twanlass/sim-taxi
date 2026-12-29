/**
 * The bend lab: Joystick driving on a circuit of long curved road (`bendroad.js`), for feeling
 * whether a city of curved streets would be fun to drive before one is drawn. The driving is the
 * game's own `createFreeDrive`; the rest is the least that shows it: a ribbon of road on grass,
 * trees for a sense of speed, the taxi, a stick and two buttons.
 *
 *   /lab/bend/            gas is automatic; stick or arrow keys steer; Space is Loco, B the brake
 *   /lab/bend/?curve=0    lane assist as it ships, aiming down the tangent (`laneCurve`)
 *   /lab/bend/?auto=1     a thumb that looks at the road twice a second drives it, on Loco (`&loco=0`: at cruise)
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRng } from '../util/rng.js';
import { createScene } from '../game/scene.js';
import { createCityCamera, VIEW_DIR, RIGHT, UP } from '../game/camera.js';
import { createProps } from '../city/props.js';
import { setCityNetwork } from '../city/roadnet.js';
import { createFreeDrive, FREE_TUNING, headingToStick } from '../game/freedrive.js';
import { createJoystick } from '../game/joystick.js';
import { boostCruise } from '../sim/traffic.js';
import { createTaxiMesh } from '../geometry/taxi.js';
import { createDaylight, DAY_SECONDS } from '../game/daylight.js';
import { bakeColor, propMaterial, BODY_EULER_ORDER } from '../util/geo.js';
import { color, jitterColor, BUILDING_COLORS } from '../palette.js';
import { HALF_ROAD } from '../city/grid.js';
import { getPixelRatioCap, getShadowMapSize } from '../util/shot.js';
import { bendCircuit, BEND_RADII } from './bendroad.js';

const params = new URLSearchParams(window.location.search);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, getPixelRatioCap()));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = getShadowMapSize() > 0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const { scene, sun, hemi, sky, fog } = createScene({ shadowMapSize: getShadowMapSize() });
const daylight = createDaylight({ sun, hemi, sky, fog });
daylight.setDayLength(DAY_SECONDS);
daylight.setCycling(false);

const circuit = bendCircuit();
const net = setCityNetwork(circuit.net);

// --- The ground: grass, a pavement ribbon, the road on it, a dashed centre line ------------------

/** A flat ribbon `half` either side of the centreline, at height `y`, wound to face up. */
function ribbon(pts, half, y, col, { from = 0, to = pts.length - 1 } = {}) {
  const pos = [];
  const edge = (p, s) => [p.x - s * half * Math.sin(p.yaw), y, p.z - s * half * Math.cos(p.yaw)];
  for (let i = from; i < to; i += 1) {
    const a = pts[i]; const b = pts[i + 1];
    const al = edge(a, 1); const ar = edge(a, -1); const bl = edge(b, 1); const br = edge(b, -1);
    // Left is toward -z when heading +x; (ar, br, bl) then (ar, bl, al) has its normal up.
    pos.push(...ar, ...br, ...bl, ...ar, ...bl, ...al);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return bakeColor(geo, col);
}

const centre = circuit.centre;
const parts = [];
{
  const grass = new THREE.PlaneGeometry(900, 900);
  grass.rotateX(-Math.PI / 2);
  parts.push(bakeColor(grass.toNonIndexed(), color('park')));
  parts.push(ribbon(centre, HALF_ROAD + 2, 0.02, color('kerb')));
  parts.push(ribbon(centre, HALF_ROAD, 0.04, color('asphalt')));
  for (let i = 1; i + 1 < centre.length; i += 3) parts.push(ribbon(centre, 0.09, 0.06, color('laneMark'), { from: i, to: i + 1 }));
}
// Plain boxes down both sides, as a street's walls: running wide has to cost what it costs in the
// city, or a bend that cannot be held reads as one that can. Axis-aligned, as the collider's are.
const boxes = [];
{
  const rng = makeRng(11);
  const HALF = 4.5;
  // A box clear of the pavement whichever way the road passes its corner.
  const out = HALF_ROAD + 2 + 1 + HALF * Math.SQRT2;
  for (let i = 0; i < centre.length; i += 8) {
    const p = centre[i];
    for (const side of [1, -1]) {
      const cx = p.x - side * out * Math.sin(p.yaw);
      const cz = p.z - side * out * Math.cos(p.yaw);
      if (centre.some((q) => Math.hypot(q.x - cx, q.z - cz) < out - 0.5)) continue;
      if (boxes.some((b) => Math.abs(b.cx - cx) < HALF * 2 + 1 && Math.abs(b.cz - cz) < HALF * 2 + 1)) continue;
      boxes.push({ cx, cz, hx: HALF, hz: HALF });
      // Low: a wall on the camera's side of the road any taller hides the car behind it.
      const h = rng.range(2.5, 5);
      const geo = new THREE.BoxGeometry(HALF * 2, h, HALF * 2).toNonIndexed();
      geo.translate(cx, h / 2, cz);
      parts.push(bakeColor(geo, jitterColor(rng.pick(BUILDING_COLORS), rng)));
    }
  }
}
for (const p of parts) { if (p.index) p.setIndex(null); for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color'].includes(k)) p.deleteAttribute(k); }
const ground = new THREE.Mesh(mergeGeometries(parts, false), propMaterial());
ground.receiveShadow = true;
ground.castShadow = true;
scene.add(ground);

// Trees on a scatter of park plots clear of the road: the only thing in frame that says how fast
// the taxi is going (the passing lab plants its verges for the same reason).
const plots = [];
for (let x = -210; x < 210; x += 30) {
  for (let z = -190; z < 190; z += 30) {
    const cx = x + 12; const cz = z + 12;
    if (centre.some((p) => Math.hypot(p.x - cx, p.z - cz) < 40)) continue;
    plots.push({ type: 'park', districtId: null, bounds: { x0: x, z0: z, x1: x + 24, z1: z + 24, cx, cz } });
  }
}
scene.add(createProps(makeRng(7), plots).mesh);

// --- The taxi and its driving ---------------------------------------------------------------------

const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0, braking: false, boost: false };
const { group: taxiGroup } = createTaxiMesh();
scene.add(taxiGroup);

const toScreen = (dx, dz) => { const v = new THREE.Vector3(dx, 0, dz); return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y }; };
const stickEl = document.getElementById('stick');
const stick = createJoystick({ el: stickEl, toScreen, onPush: () => {}, mode: () => 'float' });

// Arrow keys or WASD as a stick pushed toward that side of the screen.
const keys = new Set();
const KEY_DIR = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };
let loco = false;
let curveOn = params.get('curve') !== '0';
const hold = (id, set) => {
  const el = document.getElementById(id);
  const down = (e) => { e.preventDefault(); el.classList.add('is-held'); set(true); };
  const up = () => { el.classList.remove('is-held'); set(false); };
  el.addEventListener('pointerdown', down);
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, up);
};
hold('loco', (on) => { loco = on || (AUTO && params.get('loco') !== '0'); });
hold('brake', (on) => { taxi.braking = on; });
window.addEventListener('keydown', (e) => {
  if (KEY_DIR[e.code]) { keys.add(e.code); e.preventDefault(); }
  if (e.code === 'Space') { loco = true; e.preventDefault(); }
  if (e.code === 'KeyB') taxi.braking = true;
  if (e.code === 'KeyR') place();
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space' && !AUTO) loco = false;
  if (e.code === 'KeyB') taxi.braking = false;
});
const keyVector = () => {
  let dx = 0; let dy = 0;
  for (const k of keys) { dx += KEY_DIR[k][0]; dy += KEY_DIR[k][1]; }
  const len = Math.hypot(dx, dy);
  return len ? { dx: (dx / len) * 60, dy: (dy / len) * 60, len: 60 } : null;
};

// `?auto`: the lazy thumb of tools/longbend.mjs, for a clip nobody has to drive.
const AUTO = params.has('auto');
let autoPush = null;
let autoAt = 0;
function autoVector(now) {
  if (now - autoAt < 0.5 && autoPush) return autoPush;
  autoAt = now;
  let best = null;
  for (const p of centre) { const d = Math.hypot(taxi.x - p.x, taxi.z - p.z); if (!best || d < best.d) best = { d, p }; }
  const s = headingToStick(best.p.yaw, toScreen, tune.stickCorrect);
  autoPush = { dx: s.x * 60, dy: s.y * 60, len: 60 };
  return autoPush;
}
if (AUTO) { loco = params.get('loco') !== '0'; document.body.classList.add('auto'); }

const clock = new THREE.Clock();
const tune = { ...FREE_TUNING, laneCurve: curveOn ? 0.4 : 0 };
const drive = createFreeDrive({
  // Open ground everywhere but the buildings, as in the city: without the reach the circuit lies out
  // past the island's rim, where only the road itself is drivable and no bend can be run wide.
  taxi, net, toScreen, live: () => true, tune, boxes, edgeReach: 500,
  stick: () => (AUTO ? autoVector(clock.elapsedTime) : null) ?? keyVector() ?? (() => { const v = stick.vector(); return v && v.len > 6 ? v : null; })(),
  gasHeld: () => !taxi.braking,
  locoHeld: () => loco && !taxi.braking,
  locoSpeed: () => boostCruise(),
});

function place() {
  const lane = circuit.forward[0];
  const p = lane.path.at(1); const t = lane.path.tangentAt(1);
  Object.assign(taxi, { x: p.x, z: p.z, yaw: Math.atan2(-t.z, t.x), v: 0, travelled: 0 });
  drive.place?.(taxi.x, taxi.z, taxi.yaw);
}
place();

const curveBtn = document.getElementById('curve');
const paintCurve = () => { curveBtn.textContent = `Look round bends: ${curveOn ? 'on' : 'off'}`; };
curveBtn.addEventListener('click', () => { curveOn = !curveOn; tune.laneCurve = curveOn ? 0.4 : 0; paintCurve(); });
paintCurve();

// --- Camera, readout, loop ------------------------------------------------------------------------

const aspect = () => window.innerWidth / window.innerHeight;
const zoom = Number(params.get('zoom')) || (window.innerHeight < 500 ? 15 : 30);
const controller = createCityCamera(aspect(), { zoom, target: [taxi.x, taxi.z] });
const camera = controller.camera;
window.addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight); controller.resize(aspect()); });

/** How far the taxi is off the nearer lane's line, and the radius of the bend it is on (0: straight). */
function offLane() {
  let best = Infinity; let R = 0;
  for (const p of centre) {
    const d = Math.hypot(taxi.x - p.x, taxi.z - p.z);
    if (d < best) { best = d; R = p.R; }
  }
  // The lanes sit half a road's half-width either side of the centre line.
  return { off: Math.abs(best - HALF_ROAD / 2), R };
}

const readout = document.getElementById('readout');
let worst = 0;
let worstR = 0;
let shown = 0;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  taxi.boost = loco;
  drive.update(dt);
  taxiGroup.position.set(taxi.x, taxi.y ?? 0, taxi.z);
  taxiGroup.rotation.set(taxi.roll ?? 0, taxi.yaw, 0, BODY_EULER_ORDER);

  const lead = taxi.v * 0.4;
  const target = controller.state.target;
  const k = 1 - Math.exp(-dt * 4.5);
  target.x += (taxi.x + Math.cos(taxi.yaw) * lead - target.x) * k;
  target.z += (taxi.z - Math.sin(taxi.yaw) * lead - target.z) * k;
  controller.update(aspect());

  const { off, R } = offLane();
  if (R !== worstR) { worstR = R; worst = 0; }
  worst = Math.max(worst, off);
  shown += dt;
  if (shown > 0.15) {
    shown = 0;
    readout.textContent = `${R ? `Bend radius ${R}` : 'Straight'}  ·  speed ${taxi.v.toFixed(0)}  ·  off lane ${off.toFixed(1)} (worst here ${worst.toFixed(1)})`;
  }
  renderer.render(scene, camera);
}
frame();

window.__bend = { taxi, drive, tune, net, circuit, camera: controller, radii: BEND_RADII, place, wrap };
