// Fare Thieves, at /thieves/: two to four players on one screen, stealing each other's riders. A
// prototype of an Apple TV mode, in the browser first (docs/thieves.md).
//
// This file is the page: the city, the picture, the lobby and the noise. The rules are match.js, which
// runs without any of it.
import * as THREE from 'three';
import { makeRng } from '../util/rng.js';
import { getSeed, getPixelRatioCap, getHoliday } from '../util/shot.js';
import { createScene } from '../game/scene.js';
import { createDaylight, DAY_SECONDS } from '../game/daylight.js';
import { createCityCamera } from '../game/camera.js';
import { renderBudget, decideLooks, createRenderPath } from '../game/renderpath.js';
import { tickEdgeFog } from '../game/edgefog.js';
import { markOccluder } from '../game/ssao.js';
import { markEmissive } from '../game/bloom.js';
import { createSkidMarks } from '../game/skidmarks.js';
import { createDust } from '../game/dust.js';
import { createSparks } from '../game/sparks.js';
import { createImpact } from '../game/impact.js';
import { createLocoFlame } from '../game/locoflame.js';
import { createSfx } from '../game/sfx.js';
import { createTraffic, SPEED } from '../sim/traffic.js';
import { cityNetwork } from '../city/roadnet.js';
import { setHoliday } from '../city/props.js';
import {
  createTaxiMesh, TAXI_ROOF_Y, TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK,
} from '../geometry/taxi.js';
import { createPerson } from '../geometry/person.js';
import { createLookDeck } from '../geometry/people.js';
import { createTargetRing } from '../geometry/targetring.js';
import { PALETTE } from '../palette.js';
import { createCity } from './city.js';
import { createMatch, STEAL_V } from './match.js';
import { createBot, createWays } from './bots.js';
import { createFraming, framePoints } from './framing.js';
import { goalSpots } from './spots.js';
import { createSeats, KEYBOARDS } from './seats.js';
import { createHud, paint } from './hud.js';
import { repaint } from './cab.js';

const MAX = 4;
const AMBIENT_CARS = 12;
const STEP = 1 / 60;
const STEAL_SLOW = 0.3;          // the clock's speed as a steal lands
const STEAL_SLOW_FOR = [0.3, 0.6]; // real seconds of it, softest steal to hardest
const WAIST = 1.25;              // what a thrown rider turns over about, in figure units
const GET_UP = 0.22;             // s to be back on their feet after the last bounce
const RIDER_SIZE = 1.35;         // over the game's, because this camera stands further back
const PAINT_NAMES = ['Yellow', 'Red', 'Blue', 'Green'];
const RIDER_BACK = 0.75;         // behind the roof sign, in the taxi's own units
const seed = getSeed();

// --- The picture ---------------------------------------------------------------------------------
const budget = renderBudget();
const renderer = new THREE.WebGLRenderer({ antialias: budget.msaa, stencil: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, getPixelRatioCap()));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = budget.shadowMapSize > 0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);
decideLooks(budget, seed);
const path = createRenderPath(renderer, budget);

const { scene, sun, hemi, sky, fog } = createScene({ shadowMapSize: budget.shadowMapSize });
const daylight = createDaylight({ sun, hemi, sky, fog });
daylight.setDayLength(DAY_SECONDS);
daylight.setCycling(false);
path.addOverlays(scene);

setHoliday(getHoliday());
const city = createCity(scene, seed, sky.uniforms);
const net = cityNetwork();
const spots = goalSpots(net);
const way = createWays(net);

const traffic = createTraffic(makeRng(seed + 44), scene, AMBIENT_CARS, AMBIENT_CARS, 0.1, 0, 0);
[traffic.mesh, traffic.wheelMesh, traffic.truckMesh, traffic.truckBoxMesh, traffic.truckWheelMesh, traffic.taxiGroup]
  .filter(Boolean).forEach(markOccluder);
traffic.emissiveMeshes?.forEach((m) => markEmissive(m, 'pod'));
if (traffic.barMesh) traffic.barMesh.visible = false;

const aspect = () => window.innerWidth / window.innerHeight;
const controller = createCityCamera(aspect(), { zoom: 60 });
const { camera } = controller;
const framing = createFraming();

// Four cabs, built once. The first is the traffic model's own taxi, which it draws itself.
const bodies = Array.from({ length: MAX }, (_, k) => {
  if (k === 0) return { group: traffic.taxiGroup };
  const rig = createTaxiMesh();
  repaint(rig.group, paint(k));
  rig.group.visible = false;
  rig.setOccupied?.(false);
  scene.add(markOccluder(rig.group));
  return rig;
});

const skids = createSkidMarks(scene);
const dust = createDust(scene, camera, makeRng(seed + 77));
const sparks = createSparks(scene, makeRng(seed + 78));
const impact = createImpact(scene, camera);
const flames = bodies.map((_, k) => createLocoFlame(scene, { name: `loco-flame-${k}` }));

const deck = createLookDeck(makeRng(seed + 79), 16);
const figures = Array.from({ length: 2 }, () => {
  const person = createPerson({ look: deck.next(), pickable: null });
  const ring = createTargetRing(PALETTE.thievesGoal);
  // Feet, waist, figure: a tumble turns about the middle of the body (`tumble` in geometry/person.js).
  const root = new THREE.Group();
  const waist = new THREE.Group();
  const hang = new THREE.Group();
  waist.position.y = WAIST;
  hang.position.y = -WAIST;
  root.add(waist.add(hang.add(person.group)));
  root.scale.setScalar(RIDER_SIZE);
  root.visible = false;
  scene.add(root, ring.group);
  ring.group.visible = false;
  return { person, root, waist, ring, looks: 0, colour: null };
});

const sfx = createSfx({ rng: makeRng(seed + 811) });
const hud = createHud(camera);
const seats = createSeats();

// --- A round -------------------------------------------------------------------------------------
let match = null;
let wear = [];
let slow = 0;
let elapsed = 0;
let count = 0;
let runs = 0;

/** `who`: one entry a cab, a device id or null for a robot. */
function begin(who) {
  match?.leave();
  runs += 1;
  match = createMatch({
    traffic, net, spots, drive: city.drive, rng: makeRng(seed + 90 + runs),
    seats: who.map((id, k) => (id ? seats.seat(id)
      : createBot({ match: () => match, way, rng: makeRng(seed + 700 + runs * 10 + k), keen: 0.45 + 0.15 * (k % 3) }))),
  });
  match.reset();
  match.cabs.forEach((cab, k) => {
    if (k === 0) return;
    const rig = bodies[k];
    traffic.wearSkin(cab.car, (pos, quat, car) => {
      rig.group.position.copy(pos);
      rig.group.quaternion.copy(quat);
      rig.setSteer(car.driftAmt ? car.driftSteer : car.wheelAngle);
    }, rig.group);
  });
  bodies.forEach((rig, k) => { rig.group.visible = k < match.cabs.length; });
  wear = match.cabs.map((cab) => ({ skid: cab.car.travelled, dust: cab.car.travelled }));
  let person = 0;
  hud.deal(match, who.map((id) => (id ? `P${++person}` : null)));
  count = 0;
  slow = 0;
  framing.snap(framePoints(match.cabs.map(moving), []), aspect());
}

const moving = (cab) => ({ car: cab.car, velocity: cab.drive.velocity() });

function hear() {
  for (const e of match.drain()) {
    if (e.type === 'ram' || e.type === 'bump') {
      const hard = Math.min(1, e.closing / 20);
      impact.fire(e.x, e.z, e.closing, { size: e.type === 'ram' ? 1.1 : 0.7 });
      controller.kickShake(0.35 + hard * 0.9);
      if (quiet()) continue;
      sfx.play('bump', { gain: 0.5 + hard * 0.5 });
    } else if (e.type === 'steal') {
      const hard = Math.min(1, Math.max(0, (e.closing - STEAL_V) / 24));
      slow = STEAL_SLOW_FOR[0] + (STEAL_SLOW_FOR[1] - STEAL_SLOW_FOR[0]) * hard;
      controller.kickShake(1.6 + hard * 1.6);
      sparks.burst(e.x, 1.2, e.z, e.thief.car.yaw, Math.round(12 + hard * 16), 8);
      hud.pop('Fumble!', e.x, e.z, paint(e.thief.index));
      if (!quiet()) { sfx.play('crash', { gain: 0.6 + hard * 0.4 }); sfx.play('angry'); }
    } else if (e.type === 'bounce') {
      dust.burst(e.x, e.z, 0, 7, 0.4);
    } else if (e.type === 'pickup') {
      if (e.back) hud.pop('Got them back!', e.cab.car.x, e.cab.car.z, paint(e.cab.index));
      if (!quiet()) sfx.play('doorClose');
    } else if (e.type === 'deliver') {
      hud.pop(`+$${e.fare}`, e.x, e.z, paint(e.cab.index));
      if (!quiet()) sfx.play('doorOpen');
    } else if (e.type === 'loco') {
      if (!quiet()) sfx.play('locoLaunch', { gain: 0.6 });
    } else if (e.type === 'go') {
      hud.shout('Go!');
      if (!quiet()) sfx.play('horn');
    } else if (e.type === 'over' && screen === 'play') {
      hud.shout('Time!', 1.6);
      if (!quiet()) sfx.play('horn');
      overAt = elapsed + 1.7;
    }
  }
}

function layRubber(cab, k) {
  const { car } = cab;
  const was = wear[k];
  const sliding = car.freeDrift || Math.abs(car.freeSlip ?? 0) > 3;
  const fx = Math.cos(car.yaw); const fz = -Math.sin(car.yaw);
  const each = (lay) => {
    for (const side of [-1, 1]) {
      lay(car.x - fx * TAXI_REAR_AXLE_BACK - fz * side * TAXI_REAR_TRACK, car.z - fz * TAXI_REAR_AXLE_BACK + fx * side * TAXI_REAR_TRACK);
    }
  };
  // Measured on the odometer, which a round's line-up can move backwards.
  if (Math.abs(car.travelled - was.skid) > 0.42) {
    was.skid = car.travelled;
    if (sliding) each((x, z) => skids.add(x, z, car.yaw));
  }
  if (Math.abs(car.travelled - was.dust) > 0.6) {
    was.dust = car.travelled;
    if (sliding || cab.burning) each((x, z) => dust.add(x, z, car.yaw));
  }
}

const roof = new THREE.Vector3();
function pose(dt) {
  match.cabs.forEach((cab, k) => {
    layRubber(cab, k);
    flames[k].update(dt, cab.car, cab.burning, cab.car.freeKick > 0);
    bodies[k].updateSign?.(dt, cab.car.v);
    bodies[k].setLights?.(cab.car.brakeLevel ?? 0, 0, 0);
  });
  for (let k = match.cabs.length; k < MAX; k++) flames[k].update(dt, { x: 0, z: 0, yaw: 0, v: 0, crashed: true }, false);

  figures.forEach((f, k) => {
    const r = match.riders[k];
    const { person, root, waist, ring } = f;
    const show = Boolean(r) && r.state !== 'off';
    root.visible = show;
    ring.group.visible = Boolean(r) && (r.state === 'wait' || r.state === 'ride');
    if (!show) return;
    if (r.looks !== f.looks) { f.looks = r.looks; person.setLook?.(deck.next()); }
    const colour = r.state === 'ride' ? paint(r.holder.index) : PALETTE.thievesGoal;
    if (colour !== f.colour) { f.colour = colour; ring.setColor(colour); }
    const spot = r.state === 'ride' ? r.to : r;
    ring.group.position.set(spot.x, ring.group.position.y, spot.z);
    // The disc is a mark to aim at, so it holds its size on screen as the camera pulls back.
    ring.group.scale.setScalar(Math.max(1, framing.view.zoom / 38));
    if (r.state === 'wait') ring.settle?.();
    ring.update(elapsed);

    if (r.state === 'air') {
      person.tumble(r.t);
      root.position.set(r.x, r.y, r.z);
      root.rotation.y = Math.atan2(r.vx, r.vz);
      waist.rotation.x = r.spin;
      return;
    }
    person.wave(elapsed + k, r.state === 'ride' ? 1 : 0);
    // On their feet again the short way round.
    const over = Math.atan2(Math.sin(waist.rotation.x), Math.cos(waist.rotation.x));
    waist.rotation.x = r.state === 'wait' && r.t < GET_UP ? over * Math.exp(-dt * 14) : 0;
    if (r.state === 'ride') {
      const { group } = bodies[r.holder.index];
      group.updateMatrixWorld();
      root.position.copy(group.localToWorld(roof.set(-RIDER_BACK, TAXI_ROOF_Y, 0)));
      root.rotation.y = r.holder.car.yaw + Math.PI / 2;
    } else {
      root.position.set(r.x, r.y, r.z);
      root.rotation.y = Math.PI / 4;
    }
  });
}

// --- The screens ---------------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
let screen = 'lobby';
let joined = [];                 // device ids, in seat order
let cabs = 4;
let overAt = Infinity;
let holdInput = 0;               // seconds a results screen ignores a button still being mashed
const quiet = () => screen === 'lobby';

function lobby() {
  screen = 'lobby';
  $('results').hidden = true;
  $('lobby').hidden = false;
  hud.show(false);
  begin(Array(MAX).fill(null));
  drawLobby();
}

const deviceName = (id) => KEYBOARDS.find((k) => k.id === id)?.name ?? 'Controller';

function drawLobby() {
  cabs = Math.max(cabs, joined.length, 2);
  $('seats').innerHTML = Array.from({ length: MAX }, (_, k) => {
    const id = joined[k];
    if (id) return `<div class="seat in" style="--c:${paint(k)}"><b>P${k + 1}</b><span>${deviceName(id)}</span></div>`;
    if (k < cabs) return `<div class="seat bot" style="--c:${paint(k)}"><b>Robot</b><span>Join to take over</span></div>`;
    return '<div class="seat"><b>Empty</b><span>Join to play</span></div>';
  }).join('');
  $('bots').textContent = `${cabs} taxis`;
}

function start() {
  screen = 'play';
  $('lobby').hidden = true;
  $('results').hidden = true;
  overAt = Infinity;
  begin(Array.from({ length: cabs }, (_, k) => joined[k] ?? null));
  hud.show(true);
  sfx.newRun();
}

function results() {
  screen = 'results';
  holdInput = 1;
  const order = match.standing();
  const top = order.filter((c) => c.cash === order[0].cash && c.steals === order[0].steals);
  const name = (c) => (joined[c.index] ? `P${c.index + 1}` : `${PAINT_NAMES[c.index]} robot`);
  $('winner').textContent = top.length > 1 ? 'Tie!' : `${name(order[0])} wins!`;
  $('winner').style.color = top.length > 1 ? '#fff' : paint(order[0].index);
  $('podium').innerHTML = order.map((c) => `<div class="seat in" style="--c:${paint(c.index)}"><span>${name(c)}</span><b>$${c.cash}</b><span>${c.fares} dropped off · ${c.steals} stolen</span></div>`).join('');
  $('results').hidden = false;
  hud.show(false);
}

$('bots').addEventListener('click', () => {
  cabs = cabs >= MAX ? Math.max(2, joined.length) : cabs + 1;
  drawLobby();
});
$('start').addEventListener('click', start);
$('again').addEventListener('click', start);
$('leave').addEventListener('click', lobby);
// A clicked button keeps the focus, and Space and Enter are this game's join keys.
document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => b.blur()));

function buttons(dt) {
  holdInput = Math.max(0, holdInput - dt);
  for (const { id } of seats.poll()) {
    if (screen === 'lobby') {
      if (joined.includes(id)) { start(); return; }
      if (joined.length < MAX) { joined.push(id); drawLobby(); }
    } else if (screen === 'results' && holdInput <= 0) { start(); return; }
  }
}

// --- The loop ------------------------------------------------------------------------------------
/** One frame of `real` seconds. Split into steps of a sixtieth, which is what the driving is tuned on. */
function advance(real) {
  buttons(real);
  let dt = real;
  if (slow > 0) { slow -= real; dt *= STEAL_SLOW; }
  for (let left = dt; left > 1e-6; left -= STEP) {
    match.update(Math.min(STEP, left));
    hear();
  }
  elapsed += dt;
  if (match.state.phase === 'ready') {
    const n = Math.ceil(match.state.t);
    if (n !== count && screen === 'play') { count = n; hud.shout(String(n), 0.9); }
  }
  if (screen === 'play' && elapsed >= overAt) results();
  // The lobby's robots play on behind the sheet for as long as nobody joins.
  if (screen === 'lobby' && match.state.phase === 'over') begin(Array(MAX).fill(null));

  city.update(dt);
  daylight.update(dt);
  tickEdgeFog(elapsed);
  framing.update(real, framePoints(match.cabs.map(moving), match.goals()), aspect());
  controller.state.zoom = framing.view.zoom;
  controller.state.target.set(framing.view.x, 0, framing.view.z);
  controller.update(aspect());
  controller.updateShake(real, aspect());
  pose(dt);
  skids.update(dt);
  dust.update(dt);
  sparks.update(dt);
  impact.update(real);
  if (screen !== 'lobby') hud.update(real, match);
  // One engine for the table: whichever cab is going fastest.
  const loud = match.cabs.reduce((a, b) => (Math.abs(b.car.v) > Math.abs(a.car.v) ? b : a));
  sfx.update(real, loud.car, { cruise: SPEED, top: 24, holding: false, over: false, menu: screen !== 'play' });
}

const draw = () => path.render(scene, camera);

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  controller.resize(aspect());
});

let frozen = false;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (frozen) return;
  advance(real);
  draw();
}

lobby();
requestAnimationFrame(frame);

// For the console and for filming: hold the loop and step it by hand.
window.__thieves = {
  get match() { return match; },
  get screen() { return screen; },
  framing, traffic, city, renderer, advance, draw, start, lobby,
  freeze(on = true) { frozen = on; },
  setCabs(n) { cabs = n; drawLobby(); },
};
