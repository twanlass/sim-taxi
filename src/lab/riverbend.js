/**
 * The River Bend map, drivable: the map of `riverbend/world.js` with the game's own Joystick driving
 * (`createFreeDrive`) on it. Buildings, the river and the island's rim are walls; lane assist holds
 * the signature drives; the two arched bridges rise. No traffic, riders or fares yet.
 *
 *   /lab/riverbend/           gas is automatic; stick or arrow keys steer; Space is Loco, B the brake
 *   /lab/riverbend/?spot=3    start at another point on the drives (0 to 19)
 *   /lab/riverbend/?zoom=17   the camera's zoom
 */
import * as THREE from 'three';
import { createScene } from '../game/scene.js';
import { createCityCamera, VIEW_DIR, RIGHT, UP } from '../game/camera.js';
import { setCityNetwork } from '../city/roadnet.js';
import { createFreeDrive, FREE_TUNING, headingToStick } from '../game/freedrive.js';
import { createJoystick } from '../game/joystick.js';
import { boostCruise, createTraffic } from '../sim/traffic.js';
import { createTaxiMesh } from '../geometry/taxi.js';
import { makeRng } from '../util/rng.js';
import { createCollisions } from '../sim/collisions.js';
import { createDaylight, DAY_SECONDS } from '../game/daylight.js';
import { BODY_EULER_ORDER } from '../util/geo.js';
import { getPixelRatioCap, getShadowMapSize } from '../util/shot.js';
import { buildWorld, walls, driveNetwork, groundAt, SPOTS } from './riverbend/world.js';

const params = new URLSearchParams(window.location.search);
const CLIP = params.has('clip');
if (CLIP) document.body.classList.add('auto');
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

const net = setCityNetwork(driveNetwork());
scene.add(buildWorld());
const posts = walls();

// --- The taxi and its driving ---------------------------------------------------------------------

// Ambient traffic on the network (`?labcars=N`, 0 for an empty town; not `?cars`, which is the game's and which tools/docs.mjs would lose track of), and the taxi as traffic's own
// taxi object, so the cars see it and the crash test has it.
const CARS = Math.max(0, Math.min(60, Number(params.get('labcars') ?? 26)));
const traffic = net.scatter(() => createTraffic(makeRng(49), scene, CARS, CARS, 0));
const taxi = traffic.taxi;
Object.assign(taxi, { x: 0, z: 0, yaw: 0, v: 0, travelled: 0, braking: false, boost: false });
traffic.taxiGroup.visible = false;             // this page draws the taxi itself, for the arch rise
const collisions = createCollisions(traffic.cars, taxi, {});
let bumps = 0;
collisions.onBump(() => { bumps += 1; });
const { group: taxiGroup } = createTaxiMesh();
scene.add(taxiGroup);

const toScreen = (dx, dz) => { const v = new THREE.Vector3(dx, 0, dz); return { x: v.dot(RIGHT), y: -v.dot(UP) * VIEW_DIR.y }; };
const stickEl = document.getElementById('stick');
const stick = createJoystick({ el: stickEl, toScreen, onPush: () => {}, mode: () => 'float' });

// Arrow keys or WASD as a stick pushed toward that side of the screen.
const keys = new Set();
const KEY_DIR = { ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0], ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1] };
let loco = false;
const hold = (id, set) => {
  const el = document.getElementById(id);
  const down = (e) => { e.preventDefault(); el.classList.add('is-held'); set(true); };
  const up = () => { el.classList.remove('is-held'); set(false); };
  el.addEventListener('pointerdown', down);
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(type, up);
};
hold('loco', (on) => { loco = on; });
hold('brake', (on) => { taxi.braking = on; });
window.addEventListener('keydown', (e) => {
  if (KEY_DIR[e.code]) { keys.add(e.code); e.preventDefault(); }
  if (e.code === 'Space') { loco = true; e.preventDefault(); }
  if (e.code === 'KeyB') taxi.braking = true;
  if (e.code === 'KeyR') place();
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Space') loco = false;
  if (e.code === 'KeyB') taxi.braking = false;
});
const keyVector = () => {
  let dx = 0; let dy = 0;
  for (const k of keys) { dx += KEY_DIR[k][0]; dy += KEY_DIR[k][1]; }
  const len = Math.hypot(dx, dy);
  return len ? { dx: (dx / len) * 60, dy: (dy / len) * 60, len: 60 } : null;
};

// A heading to hold, for the headless checks and for filming: `__riverbend.steer(yaw)`, null to let go.
let autoYaw = null;
const autoVector = () => {
  if (autoYaw == null) return null;
  const s = headingToStick(autoYaw, toScreen, tune.stickCorrect);
  return { dx: s.x * 60, dy: s.y * 60, len: 60 };
};
const clock = new THREE.Clock();
const tune = { ...FREE_TUNING, laneCurve: 0.4 };
const drive = createFreeDrive({
  // Open ground everywhere inside the walls: the map is not the island, whose rim free driving assumes.
  taxi, net, toScreen, live: () => true, tune, posts, edgeReach: 500, islandRiver: false, groundAt,
  stick: () => autoVector() ?? keyVector() ?? (() => { const v = stick.vector(); return v && v.len > 6 ? v : null; })(),
  gasHeld: () => !taxi.braking,
  locoHeld: () => loco && !taxi.braking,
  locoSpeed: () => boostCruise(),
});

const spot = SPOTS[Math.max(0, Math.min(SPOTS.length - 1, Number(params.get('spot')) || 14))];
function place() {
  Object.assign(taxi, { x: spot[0], z: spot[1], yaw: spot[2], v: 0, travelled: 0 });
  drive.place?.(taxi.x, taxi.z, taxi.yaw);
}
place();

// --- Camera, readout, loop ------------------------------------------------------------------------

const aspect = () => window.innerWidth / window.innerHeight;
const zoom = Number(params.get('zoom')) || (window.innerHeight < 500 ? 17 : 30);
const controller = createCityCamera(aspect(), { zoom, target: [taxi.x, taxi.z] });
const camera = controller.camera;
window.addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight); controller.resize(aspect()); });

const readout = document.getElementById('readout');
let shown = 0;
function step(dt) {
  drive.update(dt);
  traffic.update(dt);
  collisions.update(dt);
}
function frame() {
  requestAnimationFrame(frame);
  // `?clip`: the filming script steps the driving itself (`__riverbend.step`), a frame at a time.
  const dt = CLIP ? 1 / 30 : Math.min(clock.getDelta(), 0.05);
  taxi.boost = loco;
  if (!CLIP) step(dt);
  // The arched bridges: the deck's height under the car, and its slope along the car as pitch.
  const fx = Math.cos(taxi.yaw) * 1.4; const fz = -Math.sin(taxi.yaw) * 1.4;
  const rise = groundAt(taxi.x, taxi.z) ?? 0;
  const pitch = Math.atan2((groundAt(taxi.x + fx, taxi.z + fz) ?? 0) - (groundAt(taxi.x - fx, taxi.z - fz) ?? 0), 2.8);
  taxiGroup.position.set(taxi.x, rise, taxi.z);
  taxiGroup.rotation.set(0, taxi.yaw, pitch, BODY_EULER_ORDER);

  const lead = taxi.v * 0.4;
  const target = controller.state.target;
  const k = 1 - Math.exp(-dt * 4.5);
  target.x += (taxi.x + Math.cos(taxi.yaw) * lead - target.x) * k;
  target.z += (taxi.z - Math.sin(taxi.yaw) * lead - target.z) * k;
  controller.update(aspect());

  shown += dt;
  if (shown > 0.2) { shown = 0; readout.textContent = `speed ${taxi.v.toFixed(0)}${taxi.hp != null ? ` · health ${Math.max(0, Math.round(taxi.hp))}` : ''}`; }
  renderer.render(scene, camera);
}
frame();

window.__riverbend = { steer: (yaw) => { autoYaw = yaw; }, step: (n = 60, dt = 1 / 60) => { for (let i = 0; i < n; i += 1) step(dt); }, traffic, bumps: () => bumps, taxi, drive, tune, net, camera: controller, place, wrap };
