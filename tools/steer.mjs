/**
 * Pac-Man steering (src/game/steer.js), headless: what a screenshot cannot say.
 *
 * 1. A swipe means what it looks like: `readSwipe` against the game's own camera axes.
 * 2. A steered taxi arrives: a "player" who queues the next turn of the best route at every corner
 *    — through the real `steerPlan`, the real one-step route and the real traffic model — reaches
 *    every target, with no red run and no route desync.
 * 3. Hands off, it goes straight on wherever it can and never stops at a dead end.
 */
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { NATIVE_CITY } from './nativecity.mjs';
import { createAirTrails } from '../src/game/airtrails.js';
import { makeRng } from '../src/util/rng.js';
import { createTraffic, boostCruise, SPEED, stageCar, releaseCar, placeCar, setFreeTraffic, airborneHeight, setBridgeStunt, setBridgeAir, planJump, clearsGap, JUMP_G } from '../src/sim/traffic.js';
import { createDrawbridge, drawbridgeWalls } from '../src/game/drawbridge.js';
import { gearFor } from '../src/game/upgrades.js';
import { deckHeightAt, bridgeLines, riverCrossing, waterEdges, bridgeSpan, RAIL_W } from '../src/city/river.js';
import { shoreAt } from '../src/city/sandbar.js';
import { nativeLayout } from './nativelayout.mjs';
import { findRoute, planOrigin, allIntersections } from '../src/game/route.js';
import { intersectionCentre, ARRIVE_RADIUS } from '../src/game/fares.js';
import { steerPlan, readSwipe, decisionLane, exitDirs } from '../src/game/steer.js';
import { RIGHT, UP, VIEW_DIR } from '../src/game/camera.js';
import {
  snapStick, stickPush, followCentre, createJoystick, KNOB_TRAVEL, DEAD_ZONE, STICK_FEEL,
} from '../src/game/joystick.js';
import { DIR, leftOf, lineX, lineZ, northRow, GRID_I, GRID_J, SIDEWALK_EXTRA, SANDBAR, halfRoadZ, riverBanks, riverRoadKerbs, BANK_LAND, isArterialX, isArterialZ, LANE, BLOCK, PITCH } from '../src/city/grid.js';
import { TAXI_HALF_L, TAXI_HALF_W } from '../src/game/scatter.js';
import { createTaxiMesh } from '../src/geometry/taxi.js';
import { createFreeDrive, nudgeRoundPosts, NUDGE_MARGIN, NUDGE_BODY, NUDGE_BODY_MONSTER, createCollider, roadCorridors, screenToGround, headingToStick, magnet, stickMagnet, FREE_TUNING, DRIFT_KICK } from '../src/game/freedrive.js';
import { turnHeading, turnReach, TAP_DEG, RAMP } from '../src/game/keysteer.js';
import { throughTurn, FOG_PAST } from '../src/game/freedrive.js';
import { fogLineOf } from '../src/city/blockswaps.js';
import { FOG_LINE_AT, edgeFogDist, setEdgeFogLine } from '../src/game/edgefog.js';
import { bendSweep, summary as bendSummary, bareWorld } from './bendsweep.mjs';
// The cruise-and-Loco model, which every free-driving check here was written against. The gas
// pedal (the default) gets its own check below.
// pedal (the default) gets its own check below. They also aim the stick by projecting a heading
// onto the screen, which is the exact reading (`stickCorrect: 1`); the default gets its own check.
// And on the first cut's steering, not Tyler's tuned defaults (game/freedrive.js, FREE_TUNING): these
// check the weight and the turn mechanisms, which his stiffer, sharper values leave nothing of to
// measure — a quarter turn at the top in 0.33s, on the 4 rad/s backstop.
const CRUISE = () => ({ ...FREE_TUNING, gasPedal: 0, stickCorrect: 1, magnetOnStick: 0, assistDeg: 16, laneAssist: 0,
  loco: null, turnTop: 19, turnGain: 8, yawLag: 0.11, relSpan: 0.6, steerCurve: 1, settle: 3, wallTurn: 7, gasAccel: 12 });
import { cityNetwork } from '../src/city/roadnet.js';
import { createRace } from '../src/game/race.js';
import { deadZone, nearestInDirection, STICK_DEAD } from '../src/game/gamepad.js';

let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (process.env.STEER_V) console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name} — ${detail}`);
  if (ok) passed += 1;
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};

// --- 1. Swipes ----------------------------------------------------------------------------------
// The game's projection, up to scale: screen right is RIGHT, and a ground vector's screen-up is
// its UP component foreshortened by the camera's elevation.
const lift = VIEW_DIR.y;
const toScreen = (dx, dz) => {
  const v = new THREE.Vector3(dx, 0, dz);
  return { x: v.dot(RIGHT), y: -v.dot(UP) * lift };
};
// Heading +X runs down-right on screen; its right (+Z) is down-left and its left (-Z) up-right.
check('swipe along the heading is straight on', readSwipe(1, 0.6, DIR.PX, toScreen) === 'straight');
check('swipe against the heading is backwards', readSwipe(-1, -0.6, DIR.PX, toScreen) === 'back');
check('a thumb\'s "up" heading +X turns toward -Z', readSwipe(0, -1, DIR.PX, toScreen) === DIR.NZ);
check('a thumb\'s "down" heading +X turns toward +Z', readSwipe(0, 1, DIR.PX, toScreen) === DIR.PZ);
// Foreshortening lays every street ~29° off the horizontal, so heading -Z (up-right) a sideways
// thumb is nearly along the street, and it is up and down that turn.
check('a thumb\'s "up" heading -Z turns toward -X', readSwipe(0, -1, DIR.NZ, toScreen) === DIR.NX);
check('a thumb\'s "down" heading -Z turns toward +X', readSwipe(0, 1, DIR.NZ, toScreen) === DIR.PX);
check('a thumb\'s "left" heading -Z is backwards', readSwipe(-1, 0, DIR.NZ, toScreen) === 'back');

// The stick snaps absolutely to the street directions as drawn: right-and-up is -Z, right-and-down
// +X, left-and-up -X, left-and-down +Z — whatever the heading.
check('stick up-right is -Z', snapStick(1, -0.5, toScreen) === DIR.NZ);
check('stick down-right is +X', snapStick(1, 0.5, toScreen) === DIR.PX);
check('stick up-left is -X', snapStick(-1, -0.5, toScreen) === DIR.NX);
check('stick down-left is +Z', snapStick(-1, 0.5, toScreen) === DIR.PZ);
// Heading +X (down-right), the way back is -X (up-left). Straight up sits on the border between
// -Z and -X; leaving the way back out makes it the left turn rather than a push that does nothing.
const fromPX = { exclude: DIR.NX };
check('heading +X, stick straight up is the left turn (-Z)', snapStick(0, -1, toScreen, fromPX) === DIR.NZ);
check('heading +X, stick straight left is the right turn (+Z)', snapStick(-1, 0.05, toScreen, fromPX) === DIR.PZ);
check('the way back is never picked', [0, 1, 2, 3, 4, 5, 6, 7].every((k) => {
  const a = (k * Math.PI) / 4 + 0.1;
  return snapStick(Math.cos(a), Math.sin(a), toScreen, fromPX) !== DIR.NX;
}));
// Squarely backwards (up-left, along -X) says nothing rather than handing over a turn.
check('heading +X, stick squarely backwards is nothing', snapStick(-1, -0.55, toScreen, fromPX) === null);
// A held push keeps its direction across a wobble over the border, and lets go of it well past it.
const nearRight = (deg) => [Math.cos((deg * Math.PI) / 180), -Math.sin((deg * Math.PI) / 180)];
check('a hold keeps -Z through a wobble just below the horizontal',
  snapStick(...nearRight(-5), toScreen, { prev: DIR.NZ }) === DIR.NZ);
check('fresh, the same push reads +X', snapStick(...nearRight(-5), toScreen) === DIR.PX);
check('a hold gives -Z up once the push is well past the border',
  snapStick(...nearRight(-20), toScreen, { prev: DIR.NZ }) === DIR.PX);

// The stick under the thumb (`STICK_MODES`), driven by the events a thumb makes on a stick whose drawn
// centre is (100, 300).
{
  const thumb = (mode) => {
    const on = {};
    const part = () => ({ style: {} });
    const parts = { '.stick-knob': part(), '.stick-well': part() };
    const el = {
      querySelector: (q) => parts[q], addEventListener: (type, fn) => { on[type] = fn; }, setPointerCapture() {},
      classList: { add() {}, remove() {} }, getBoundingClientRect: () => ({ left: 42, top: 242, width: 116, height: 116 }),
    };
    const stick = createJoystick({ el, toScreen, onPush() {}, mode: () => mode });
    const at = (type) => (x, y) => { on[type]({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, preventDefault() {} }); return stick.vector(); };
    return { down: at('pointerdown'), move: at('pointermove'), up: at('pointerup'), parts };
  };
  const pushed = (v) => Boolean(v) && v.len >= DEAD_ZONE;
  for (const mode of ['follow', 'float']) {
    const t = thumb(mode);
    check(`stick ${mode}: landing 30px off the drawn centre steers nothing`, !pushed(t.down(130, 300)));
    check(`stick ${mode}: a thumb settling inside the dead zone steers nothing`, !pushed(t.move(130 + STICK_FEEL.dead - 1, 300)));
    const v = t.move(130, 300 - STICK_FEEL.dead - 1);
    check(`stick ${mode}: past it, the push is off where the thumb landed`, pushed(v) && Math.abs(v.dx) < 1e-9 && v.dy < 0);
    check(`stick ${mode}: at the rim it is the classic stick's full push`, Math.abs(t.move(130 + STICK_FEEL.travel, 300).len - KNOB_TRAVEL) < 1e-9);
    t.up(130, 300);
    check(`stick ${mode}: let go, the drawing goes home`, t.parts['.stick-well'].style.transform === '' && t.parts['.stick-knob'].style.transform === '');
  }
  check('stick classic: landing 30px off the drawn centre is already a push', pushed(thumb('classic').down(130, 300)));
  // How far back a thumb that has run 90px right has to come before the push is to the left.
  const wayBack = (mode) => {
    const t = thumb(mode);
    t.down(100, 300);
    t.move(190, 300);
    for (let x = 189; x > -200; x--) { const v = t.move(x, 300); if (pushed(v) && v.dx < 0) return 190 - x; }
    return Infinity;
  };
  const back = { follow: wayBack('follow'), float: wayBack('float'), classic: wayBack('classic') };
  check('stick follow: the other way is never further off than the rim and the dead zone',
    back.follow <= STICK_FEEL.travel + STICK_FEEL.dead + 1 && back.follow < back.classic && back.follow < back.float,
    `follow ${back.follow}px, float ${back.float}, classic ${back.classic}`);
  const c = followCentre(0, 0, 30, 40, 40);
  check('stick follow: the centre is towed along behind the thumb', Math.abs(c.cx - 6) < 1e-9 && Math.abs(c.cy - 8) < 1e-9);
  check('stick: the push grows all the way out', [4, 8, 20, 30, 40, 48, 90].every((r, i, all) => i === 0
    || stickPush(r, 0, STICK_FEEL).len >= stickPush(all[i - 1], 0, STICK_FEEL).len));
}

// --- 2. A steered taxi arrives -------------------------------------------------------------------
const STEP = 1 / 60;
const RUNS = Number(process.argv[2] ?? 20);
nativeLayout(NATIVE_CITY);

/** Does line `i` run dead straight from the south ring to past the river? Some of the map's are bent or swept. */
const straightDown = (i) => cityNetwork().lanes.every((l) => {
  const [a, b] = [l.from, l.to].map((id) => cityNetwork().nodeById.get(id));
  return l.degenerate || a.gi !== i || b.gi !== i || Math.max(a.gj, b.gj) < 4
    || (l.path.kind === 'line' && Math.abs(a.x - lineX(i)) < 1e-6 && Math.abs(b.x - lineX(i)) < 1e-6);
});

/**
 * A crossing of two ordinary streets with straight ones all round it, and no river behind: the street north out of one
 * on the bank is a bridge.
 */
function plainCrossing() {
  const net = cityNetwork();
  const rb = riverBanks();
  const onGrid = (id) => { const n = net.nodeById.get(id); return Math.hypot(n.x - lineX(n.gi), n.z - lineZ(n.gj)) < 1e-6; };
  for (let j = GRID_J - 1; j > 0; j--) for (let i = 1; i < GRID_I; i++) {
    if (isArterialX(j) || isArterialZ(i) || (lineZ(j - 1) < rb.z1 && lineZ(j) > rb.z0)) continue;
    const near = net.lanes.filter((l) => !l.degenerate && (l.to === `${i},${j}` || l.from === `${i},${j}`));
    if (near.length === 8 && near.every((l) => l.path.kind === 'line' && onGrid(l.from) && onGrid(l.to))) return { gi: i, gj: j };
  }
  throw new Error('no plain crossing');
}

/** The middle of a block with no bent street near it, for a box stood on open ground. */
function openGround() {
  const bends = cityNetwork().lanes.filter((l) => l.path && !l.degenerate && l.path.kind !== 'line')
    .flatMap((l) => Array.from({ length: 11 }, (_, k) => l.path.at((l.length * k) / 10)));
  for (let i = 1; i < GRID_I - 1; i++) for (let j = 0; j < 2; j++) {
    const [cx, cz] = [(lineX(i) + lineX(i + 1)) / 2, (lineZ(j) + lineZ(j + 1)) / 2];
    if (bends.every((p) => Math.hypot(p.x - cx, p.z - cz) > PITCH)) return { cx, cz };
  }
  throw new Error('no block clear of the bent streets');
}

const traffic = createTraffic(makeRng(NATIVE_CITY + 44), new THREE.Scene(), 7);
const taxi = traffic.taxi;
traffic.warmup(10);

function drive(queueFor) {
  const at = decisionLane(taxi);
  const queued = at ? queueFor(at) : null;
  const plan = steerPlan(taxi, queued);
  taxi.route = plan.route;
  taxi.routeConsumed = false;
  traffic.update(STEP);
}

const rng = makeRng(4242);
const ints = allIntersections();
let arrived = 0;
let total = 0;
for (let run = 0; run < RUNS; run++) {
  const target = ints[rng.int(0, ints.length - 1)];
  const centre = intersectionCentre(target.i, target.j);
  let t = 0;
  let done = false;
  while (t < 120) {
    drive((at) => {
      const route = findRoute(planOrigin(taxi), target);
      const want = route?.[0];
      return want != null && want !== at.d ? want : null;
    });
    t += STEP;
    if (Math.hypot(taxi.x - centre.x, taxi.z - centre.z) < ARRIVE_RADIUS) { done = true; break; }
  }
  if (done) { arrived += 1; total += t; } else {
    console.log(`  miss (${target.i},${target.j}): taxi at (${taxi.x.toFixed(0)},${taxi.z.toFixed(0)})`);
  }
}
check(`steered taxi reaches every target (${arrived}/${RUNS})`, arrived === RUNS);
check('no red run while steering', traffic.stats.violations === 0, `${traffic.stats.violations}`);
check('no route desync while steering', traffic.stats.routeDesync === 0, `${traffic.stats.routeDesync}`);

// --- 2b. A push a beat late still wins the corner ------------------------------------------------
// Committed to a turn at the hold line, the taxi can still be asked for another exit in the run-up
// — straight on, or the other way — and takes it (`retakeCrossing` in sim/traffic.js). Before, a
// turn committed at the line overruled the stick and the car turned against it.
let retakes = 0;
let retaken = 0;
for (let t = 0; t < 240 && retakes < 12; t += STEP) {
  // Steer for turns, so the line commits to plenty of them.
  drive((at) => {
    const ex = exitDirs(at.lane).filter((d) => d !== at.d);
    return ex.length ? ex[0] : null;
  });
  if (taxi.state === 'turn' && taxi.turn.hand !== 'straight' && taxi.turnT * taxi.turnLen < 0.5) {
    const ex = exitDirs(taxi.lane).filter((d) => d !== taxi.dOut);
    if (!ex.length) continue;
    const want = ex[0];
    retakes += 1;
    taxi.lateTurn = Object.assign([want], { force: true });
    traffic.update(STEP);
    t += STEP;
    if (taxi.dOut === want) retaken += 1;
  }
}
// Forced, nothing refuses it — not oncoming traffic, not a full exit lane.
check(`a committed turn can be retaken in the run-up (${retaken}/${retakes})`,
  retakes >= 6 && retaken === retakes);
check('no red run after retakes', traffic.stats.violations === 0, `${traffic.stats.violations}`);

// --- 3. Hands off ------------------------------------------------------------------------
let turnedWithStraight = 0;
let deadEnds = 0;
let emptyRoute = 0;
let stillFor = 0;
let longestStill = 0;
let lastState = taxi.state;
for (let t = 0; t < 240; t += STEP) {
  const at = decisionLane(taxi);
  const straightThere = at ? exitDirs(at.lane).includes(at.d) : true;
  drive(() => null);
  if (taxi.state === 'drive' && !taxi.route.length) emptyRoute += 1;
  if (lastState === 'drive' && taxi.state === 'turn') {
    if (!straightThere) deadEnds += 1;
    if (taxi.turn.hand !== 'straight' && straightThere) turnedWithStraight += 1;
  }
  stillFor = taxi.v < 0.05 ? stillFor + STEP : 0;
  longestStill = Math.max(longestStill, stillFor);
  lastState = taxi.state;
  if (taxi.crashed) break;
}
check('hands off, the taxi goes straight on wherever it can', turnedWithStraight === 0,
  `${turnedWithStraight} turns taken with straight on available`);
check(`hands off, it turns out of a dead end on its own (${deadEnds} met)`, deadEnds > 0 && emptyRoute === 0,
  `${emptyRoute} frames with no route`);
// A red is 30s at most here; anything near a minute standing still is a car waiting on nobody.
check('hands off, it is never parked waiting for input', longestStill < 45, `${longestStill.toFixed(1)}s still`);
check('no red run hands off', traffic.stats.violations === 0, `${traffic.stats.violations}`);

// --- 4. The stick's lane ---------------------------------------------------------------------
// Steered by the stick, `stickLane` is the overtake: out pulls into the oncoming lane with no car
// and no Loco needed, in tucks back. Rams stay the player's (`canPass`).
let outAt = null;
let backAt = null;
taxi.stickLane = 'in';
for (let t = 0, phase = 'wait'; t < 120; t += STEP) {
  drive(() => null);
  const onLane = taxi.state === 'drive' && taxi.s < 2 && taxi.lane.length > 10;
  if (phase === 'wait' && onLane) { taxi.stickLane = 'out'; phase = 'out'; outAt = null; }
  else if (phase === 'out' && taxi.pass >= 0.99) { outAt = t; taxi.stickLane = 'in'; phase = 'in'; }
  else if (phase === 'in' && taxi.pass <= 0.01 && !taxi.passing) { backAt = t; break; }
  // A dead end or a corner while out sends it back in (steer.js) — start over on the next lane.
  if (phase === 'out' && taxi.state === 'turn' && taxi.turn.hand !== 'straight') {
    taxi.stickLane = 'in'; phase = 'wait';
  }
}
check('stick out pulls the taxi fully into the oncoming lane', outAt !== null);
check('stick in tucks it back', backAt !== null);

// Out in the oncoming lane, a left is taken from there (Tyler: "Why not just support turning left
// even when in the oncoming lane?"), and the pass ends on the lane after the corner. The path has to
// stay a path: no frame jumps further than the car can drive, which a frozen offset folding the
// arc over itself would.
let leftsFromOut = 0;
let leftsTried = 0;
let worstJump = 0;
let backAfter = 0;
let crashedOut = false;
let backwards = 0;
for (let t = 0, phase = 'wait', want = null, px = taxi.x, pz = taxi.z; t < 240 && leftsFromOut < 6; t += STEP) {
  drive((at) => (phase === 'turning' ? want : null));
  const step = Math.hypot(taxi.x - px, taxi.z - pz);
  worstJump = Math.max(worstJump, step - taxi.v * STEP);
  // An offset bigger than the arc's radius folds the path back on itself: the car runs backwards.
  // Under way only: a taxi stood behind a queue can be nudged back a hair by a bump (0.016 units at v 0,
  // the one frame this ever counted), and that is not a path folding.
  if (step > 1e-4 && taxi.v > 0.1 && ((taxi.x - px) * Math.cos(taxi.yaw) - (taxi.z - pz) * Math.sin(taxi.yaw)) < -0.25 * step) backwards += 1;
  px = taxi.x; pz = taxi.z;
  if (taxi.crashed) { crashedOut = true; break; }
  const at = decisionLane(taxi);
  // A street with room to pull out on: the one into the ring from the swept street is 5 long, all junction.
  if (phase === 'wait' && taxi.state === 'drive' && taxi.s < 2 && taxi.lane.length > 10 && at
    && exitDirs(at.lane).includes(leftOf(at.d))) {
    taxi.stickLane = "out"; want = leftOf(at.d); phase = "turning"; leftsTried += 1;
  } else if (phase === 'turning' && taxi.state === 'turn' && taxi.turn.hand !== 'straight') {
    if (taxi.dOut === want && taxi.pass > 0.9) leftsFromOut += 1;
    taxi.stickLane = 'in'; phase = 'after';
  } else if (phase === 'after' && taxi.state === 'drive') {
    if (taxi.pass <= 0.01) { backAfter += 1; phase = 'wait'; }
  }
}
check(`out in the oncoming lane, the left is taken from there (${leftsFromOut}/${leftsTried})`,
  leftsFromOut >= 4 && leftsFromOut >= leftsTried - 1);
check('and the pass ends on the lane after the corner', backAfter >= leftsFromOut - 1, `${backAfter}`);
check('a corner from the oncoming lane never runs backwards', backwards === 0, `${backwards} frames`);
check('a corner from the oncoming lane never jumps', worstJump < 0.3 && !crashedOut,
  `${worstJump.toFixed(2)} units${crashedOut ? ', crashed' : ''}`);
taxi.stickLane = undefined;

// --- 5. The stick's nudge -----------------------------------------------------------------------
// The thumb's sideways push leans the taxi across its lane, paced by road: full lean within a few
// units, never more than NUDGE_MAX, back to the middle when let go, and no slide while stopped.
let peakNudge = 0;
let leaned = false;
for (let t = 0; t < 30; t += STEP) {
  taxi.stickNudge = t < 4 ? 1 : 0;
  drive(() => null);
  peakNudge = Math.max(peakNudge, Math.abs(taxi.nudge));
  if (t > 1 && t < 4 && taxi.state === 'drive' && taxi.v > 3 && taxi.nudge > 0.5) leaned = true;
}
check('a sideways push leans the taxi across its lane', leaned, `peak ${peakNudge.toFixed(2)}`);
check('the lean never passes NUDGE_MAX', peakNudge <= 0.6 + 1e-6, peakNudge.toFixed(3));
check('let go, it settles back to the middle', Math.abs(taxi.nudge) < 0.05, taxi.nudge.toFixed(3));
taxi.stickNudge = 0;

// --- 6. Free driving (game/freedrive.js) ----------------------------------------------------------
// The stick as a heading, the taxi as a body off the lanes. A screen push comes back as the ground
// direction it was drawn from; the body stays on the island, out of the river and out of anything
// solid, and is free to cross a pavement; a "player" who points the stick at the next junction of
// the best route gets everywhere; hands off it stops against whatever ends the ground; a turn at
// Loco carries on before it bites and then grips; and handed back, the traffic model picks the car
// up on a lane and drives it on.
{
  const back = (dx, dz) => { const v = toScreen(dx, dz); return screenToGround(v.x, v.y, toScreen); };
  const round = [[1, 0], [0, 1], [-1, 0], [0, -1], [0.6, -0.8]].every(([dx, dz]) => {
    const g = back(dx, dz);
    return g && Math.hypot(g.x - dx, g.z - dz) < 1e-6;
  });
  check('a screen push comes back as the ground direction it was drawn from', round);
  check('the magnet takes a heading 10° off a street onto it', Math.abs(magnet(0.17)) < 1e-9);
  check('the magnet leaves a 30° heading alone', Math.abs(magnet(0.52) - 0.52) < 1e-9);

  const net = cityNetwork();
  let aim = null;      // world point the "thumb" is pointing the taxi at, or null for hands off
  let isLive = true;
  let push = null;     // a raw stick vector, for the tests that hold a direction rather than aim
  const free = createFreeDrive({ tune: CRUISE(),
    taxi,
    toScreen,
    live: () => isLive,
    stick: () => {
      if (push) return push;
      if (!aim) return null;
      const v = toScreen(aim.x - taxi.x, aim.z - taxi.z);
      const l = Math.hypot(v.x, v.y) || 1;
      return { dx: (v.x / l) * 30, dy: (v.y / l) * 30, len: 30 };
    },
  });
  const tick = () => { free.update(STEP); traffic.update(STEP); };
  const roads = { inside: free.drivable };

  let offRoad = 0;
  let freeArrived = 0;
  let freeTime = 0;
  const FREE_RUNS = 10;
  for (let run = 0; run < FREE_RUNS; run++) {
    const target = ints[rng.int(0, ints.length - 1)];
    const centre = intersectionCentre(target.i, target.j);
    for (let t = 0; t < 120; t += STEP) {
      // Aim at the junction the route goes through next — the one ahead, or the target itself.
      const route = findRoute(planOrigin(taxi), target);
      const next = intersectionCentre(taxi.i, taxi.j);
      aim = route && route.length ? next : centre;
      if (Math.hypot(taxi.x - next.x, taxi.z - next.z) < 6 && route?.length) {
        // Coming into the box: point down the street the route leaves by, as a thumb does a beat
        // before the corner. (Pointing only once inside 3 units turned late enough that the corner
        // pilot's arc, which swings the car onto the exit lane rather than spinning it on the spot,
        // carried it out of the box before the nose was round, and the bot re-aimed off the next
        // junction mid-turn. At 6 the trips take 12.9s on the pilot against 13.4s without.)
        const [vx, vz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][route[0]];
        aim = { x: taxi.x + vx * 10, z: taxi.z + vz * 10 };
      }
      tick();
      if (!roads.inside(taxi.x, taxi.z)) offRoad += 1;
      if (Math.hypot(taxi.x - centre.x, taxi.z - centre.z) < ARRIVE_RADIUS) { freeArrived += 1; freeTime += t; break; }
    }
  }
  check(`free-driven, the taxi reaches every target (${freeArrived}/${FREE_RUNS})`, freeArrived === FREE_RUNS);
  check('free-driven, the body never leaves the island or enters the river', offRoad === 0, `${offRoad} frames`);
  check('free-driven, the taxi is off the traffic model', taxi.free === true);

  // ...but traffic knows it is there (`freeInLane` in sim/traffic.js): stopped in a lane, the car
  // coming up behind it queues rather than driving into its back. `?freetraffic=classic` is the
  // control — the same car, the same lane, and it drives straight through the taxi.
  {
    const lane = net.lanes.filter((l) => l.path && l.length > 12)
      .sort((a, b) => b.length - a.length)[0];
    const node = net.nodeById.get(lane.to);
    const d = net.dirOfLane(lane);
    const sTaxi = lane.length - 3;
    const follower = traffic.cars.find((c) => c !== taxi && !c.police && !c.isTruck && !c.crashed && !c.staged);
    const queue = (style) => {
      setFreeTraffic(style);
      // Everyone else off this lane, so the follower is the first car behind the taxi.
      for (const c of traffic.cars) if (c !== taxi && c !== follower && c.lane === lane) c.crashed = true;
      const p = lane.path.at(sTaxi);
      const t = lane.path.tangentAt(sTaxi);
      free.place(p.x, p.z, Math.atan2(-t.z, t.x));
      taxi.v = 0;
      // Held on the brake, and with no reverse, or the brake held at a stop backs it into the follower.
      taxi.braking = true;
      free.tune.reverseSpeed = 0;
      push = null;
      aim = null;
      placeCar(follower, d, node.gi, node.gj, lane.length - (sTaxi - 9));
      follower.v = SPEED;
      let closest = Infinity;
      for (let k = 0; k < 6 / STEP; k++) {
        tick();
        closest = Math.min(closest, Math.hypot(follower.x - taxi.x, follower.z - taxi.z));
      }
      for (const c of traffic.cars) if (c.lane === lane && c !== follower && c !== taxi) c.crashed = false;
      return { closest, v: follower.v, seen: taxi.free };
    };
    const seen = queue(null);
    const blind = queue('classic');
    setFreeTraffic(null);
    taxi.braking = false;
    free.tune.reverseSpeed = FREE_TUNING.reverseSpeed;
    check('free-driven, a car behind the stopped taxi queues behind it', seen.closest > 4 && seen.v < 0.5 && seen.seen,
      `closest ${seen.closest.toFixed(2)} units, then ${seen.v.toFixed(2)} u/s`);
    check('...and with ?freetraffic=classic it drives into it (the control)', blind.closest < 1.5,
      `closest ${blind.closest.toFixed(2)} units`);
  }

  // Hands off: it rolls on its heading until the ground runs out.
  aim = null;
  taxi.stalled = false;
  let rolled = 0;
  for (let t = 0; t < 40; t += STEP) {
    const px = taxi.x; const pz = taxi.z;
    tick();
    rolled += Math.hypot(taxi.x - px, taxi.z - pz);
    if (!roads.inside(taxi.x, taxi.z)) offRoad += 1;
  }
  check('hands off, it keeps rolling', rolled > 20, `${rolled.toFixed(1)} units`);
  // It used to end up stopped against the edge. The walls are ice now, so where it meets the edge
  // at a slant it slides along it instead — and either way it never leaves the ground.
  check('hands off, it never leaves the drivable ground', offRoad === 0,
    `v ${taxi.v.toFixed(2)}`);

  // Weight and grip. From a straight run at full Loco, snap the stick a quarter turn left. The taxi
  // must carry on a while before its course comes round (momentum), and once the nose is round the
  // velocity must be back on it within half a second (no ice).
  {
    const corridors = roadCorridors(net);
    // Longer than an ordinary block's lane (12, plus the wider pavement either end): the same lane the
    // run was tuned on before the pitch grew.
    const lane = net.lanes.filter((l) => l.path && l.length > 12 + 2 * SIDEWALK_EXTRA)[0];
    const p0 = lane.path.at(0);
    const p1 = lane.path.at(lane.length);
    const yaw0 = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
    // Not off the arch: the first lane this long is a bridge's, and a hop at the crest is not weight.
    const open = createFreeDrive({ tune: { ...CRUISE(), bigAir: 0 }, taxi, toScreen, live: () => true, stick: () => push, net,
      locoSpeed: () => boostCruise() });
    // An open plain: this instance has no `solid`, and the test is over before the island ends.
    open.update(STEP);
    open.place(p0.x, p0.z, yaw0);
    taxi.boost = true;
    taxi.braking = false;
    taxi.stalled = false;
    const hold = (yaw) => { const v = toScreen(Math.cos(yaw), -Math.sin(yaw)); push = { dx: v.x, dy: v.y, len: 30 }; };
    hold(yaw0);
    taxi.v = boostCruise();
    for (let t = 0; t < 0.3; t += STEP) open.update(STEP);
    const topSeen = taxi.v;
    const at = { x: taxi.x, z: taxi.z };
    hold(yaw0 + Math.PI / 2);
    let carried = 0;       // distance along the old heading before the nose is 80° round
    let roundAt = null;
    let settled = null;    // seconds after the nose came round that the course matched it
    let px = taxi.x; let pz = taxi.z;
    for (let t = 0; t < 3; t += STEP) {
      open.update(STEP);
      const course = Math.atan2(-(taxi.z - pz), taxi.x - px);
      px = taxi.x; pz = taxi.z;
      const turned = Math.abs(Math.atan2(Math.sin(taxi.yaw - yaw0), Math.cos(taxi.yaw - yaw0)));
      if (roundAt == null && turned > (80 * Math.PI) / 180) {
        roundAt = t;
        carried = (taxi.x - at.x) * Math.cos(yaw0) - (taxi.z - at.z) * Math.sin(yaw0);
      }
      const off = Math.abs(Math.atan2(Math.sin(course - taxi.yaw), Math.cos(course - taxi.yaw)));
      if (roundAt != null && settled == null && turned > (88 * Math.PI) / 180 && off < (3 * Math.PI) / 180) settled = t - roundAt;
    }
    push = null;
    taxi.boost = false;
    check('free-driven, Loco tops out at the game\'s own Loco speed', Math.abs(topSeen - boostCruise()) < 0.5,
      `${topSeen.toFixed(1)} of ${boostCruise().toFixed(1)}`);
    check('a quarter turn at Loco carries the taxi on before it comes round (weight)',
      roundAt != null && roundAt > 0.5 && carried > 6, `${roundAt?.toFixed(2)}s, ${carried.toFixed(1)} units`);
    check('...and once the nose is round, the course is back on it within half a second (grip)',
      settled != null && settled < 0.5, `${settled?.toFixed(2)}s`);
    // The L train's columns are steered round, not hit (`nudgeRoundPosts`): a column on the line,
    // or just off it either side, is passed at full Loco with the drawn flank clear of the shaft
    // all the way by, no wall hit, no speed lost, and the car carrying on parallel to its old line.
    // With no `nudgePosts` it drives straight through the same spot (the control).
    {
      const FOOT = 0.35;
      const C = NUDGE_BODY + FOOT;
      // A long lane with open ground a sidestep either side of where the column goes: the weight
      // run's lane is a bridge's, whose railing is a wall one lane to its right.
      const field = createCollider(net);
      const clearAround = (l) => {
        const a = l.path.at(0);
        const b = l.path.at(l.length);
        const ux = (b.x - a.x) / l.length;
        const uz = (b.z - a.z) / l.length;
        return [6, 14, 22, 30].every((s) => [-3, 0, 3].every((o) => field.distance(a.x + ux * s - uz * o, a.z + uz * s + ux * o) > FREE_TUNING.bodyR + 0.3));
      };
      const lane2 = net.lanes.filter((l) => l.path && l.path.kind === 'line' && l.length > 8).find(clearAround);
      const q0 = lane2.path.at(0);
      const q1 = lane2.path.at(lane2.length);
      const yawL = Math.atan2(-(q1.z - q0.z), q1.x - q0.x);
      const runPast = (lat, nudge) => {
        const fx = Math.cos(yawL);
        const fz = -Math.sin(yawL);
        // + lat is the car's right: (-fz, fx), the way `nudgeRoundPosts` measures it.
        const post = { x: q0.x + fx * 14 - fz * lat, z: q0.z + fz * 14 + fx * lat, r: FOOT };
        const drive = createFreeDrive({ tune: { ...CRUISE(), bigAir: 0 }, taxi, toScreen, live: () => true, stick: () => push, net,
          locoSpeed: () => boostCruise(), nudgePosts: nudge ? [post] : [] });
        drive.update(STEP);
        drive.place(q0.x, q0.z, yawL);
        taxi.boost = true;
        taxi.braking = false;
        taxi.stalled = false;
        hold(yawL);
        taxi.v = boostCruise();
        let closest = Infinity;
        let hits = 0;
        let maxLean = 0;
        for (let t = 0; t < 1.6; t += STEP) {
          drive.update(STEP);
          closest = Math.min(closest, Math.hypot(taxi.x - post.x, taxi.z - post.z));
          if (taxi.freeWallHit || taxi.freeContact) hits += 1;
          maxLean = Math.max(maxLean, Math.abs(Math.atan2(Math.sin(taxi.yaw - yawL), Math.cos(taxi.yaw - yawL))));
        }
        const along = (taxi.x - q0.x) * fx + (taxi.z - q0.z) * fz;
        const side = (taxi.x - q0.x) * -fz + (taxi.z - q0.z) * fx;
        const nose = Math.abs(Math.atan2(Math.sin(taxi.yaw - yawL), Math.cos(taxi.yaw - yawL)));
        push = null;
        taxi.boost = false;
        return { closest, hits, v: taxi.v, along, side, nose, maxLean };
      };
      for (const lat of [0, 0.5, -0.5]) {
        const r = runPast(lat, true);
        check(`a column ${lat ? `${lat} off` : 'dead on'} the line is steered round at Loco, clear of the shaft`,
          r.closest >= C - 0.02 && r.hits === 0 && r.along > 25,
          `closest ${r.closest.toFixed(2)} of ${C.toFixed(2)}, ${r.hits} wall frames, ${r.along.toFixed(1)} units on`);
        check(`...keeping its speed and its line, one clearance over (${lat})`,
          // Passed on the side it was already on, `C + NUDGE_MARGIN` off the column's centre.
          Math.abs(r.v - boostCruise()) < 0.3 && r.nose < 0.05
            && Math.abs(Math.abs(r.side - lat) - (C + NUDGE_MARGIN)) < 0.02 && (lat === 0 || Math.sign(r.side - lat) === -Math.sign(lat)),
          `${r.v.toFixed(1)} u/s, ${r.side.toFixed(2)} across, nose ${(r.nose * 180 / Math.PI).toFixed(1)}°, lean peak ${(r.maxLean * 180 / Math.PI).toFixed(1)}°`);
      }
      const control = runPast(0, false);
      check('...and with no nudge (?ltrainposts=classic) it drives through it (the control)', control.closest < 0.5,
        `closest ${control.closest.toFixed(2)}`);
      // The body it steers round with is the car that is drawn: a wider taxi than `NUDGE_BODY` goes by
      // with its flank in the column (the street taxi did, at 1.0 against its 1.26 shell).
      const mesh = createTaxiMesh().group;
      mesh.updateMatrixWorld(true);
      const shell = mesh.getObjectByName('taxi-shell');
      // Its own geometry, not its children's: hidden damage parts hang off it.
      shell.geometry.computeBoundingBox();
      const box = shell.geometry.boundingBox.clone().applyMatrix4(shell.matrixWorld);
      const drawn = Math.max(-box.min.z, box.max.z);
      check('the sidestep clears the taxi as drawn, not a narrower one', drawn <= NUDGE_BODY + NUDGE_MARGIN && drawn > NUDGE_BODY - 0.3,
        `shell reaches ${drawn.toFixed(2)}, NUDGE_BODY ${NUDGE_BODY}`);
      const fat = createTaxiMesh();
      fat.setParts({ monster: 1 });
      fat.group.updateMatrixWorld(true);
      const wheel = new THREE.Box3();
      for (const s of ['left', 'right']) wheel.expandByObject(fat.group.getObjectByName(`taxi-part-monster-rear-${s}`));
      const reach = Math.max(-wheel.min.z, wheel.max.z);
      check('and the monster wheels, which stick out further', Math.abs(reach - NUDGE_BODY_MONSTER) < 0.05, `tires reach ${reach.toFixed(2)}`);
      // Standing still inside the clearance, it is put out of it.
      const q = nudgeRoundPosts(0.3, 0, null, null, 0, NUDGE_BODY, [{ x: 0, z: 0, r: FOOT }]);
      check('a body standing on a column is put out of it', Math.abs(Math.hypot(0.3 + q.x, q.z) - (C + NUDGE_MARGIN)) < 1e-9);
    }
    // A corner the body is about to clip is steered round too (`nudgeRoundCorners`): a bridge's mouth
    // met at Loco with the body's flank over the bank goes onto the deck at full speed with no wall
    // hit, where `cornerReach` 0 (`?corners=classic`) stops it on the bank. Aimed square at the bank
    // well clear of the deck, nothing within reach gets it by and it stops either way.
    {
      const field = createCollider(net);
      const banks = riverBanks();
      // Where the car stops short of the river: the railing on the embankment walk, which is drivable
      // pavement up to it (`RAIL_WALL` in game/freedrive.js), not the bank street's kerb.
      const water = waterEdges();
      const zm = (banks.z0 + banks.z1) / 2;
      let x0 = null;
      let span = null;
      for (let x = lineX(0) - 5; x <= lineX(GRID_I) + 5 && !span; x += 0.05) {
        const open = field.distance(x, zm) > 0;
        if (open && x0 == null) x0 = x;
        if (!open && x0 != null) span = [x0, x];
      }
      const mid = (span[0] + span[1]) / 2;
      const half = (span[1] - span[0]) / 2;
      const yawS = -Math.PI / 2;   // heading +z, into the river from its north bank
      const mouth = (dx, reach) => {
        const drive = createFreeDrive({ tune: { ...CRUISE(), bigAir: 0, assistDeg: 0, settle: 0, cornerReach: reach }, taxi, toScreen,
          live: () => true, stick: () => push, net, locoSpeed: () => boostCruise() });
        drive.update(STEP);
        drive.place(mid + dx, banks.z0 - 14, yawS);
        taxi.boost = true;
        taxi.braking = false;
        taxi.stalled = false;
        hold(yawS);
        taxi.v = boostCruise();
        let hits = 0;
        let slowest = Infinity;
        for (let t = 0; t < 1.2; t += STEP) {
          drive.update(STEP);
          if (taxi.freeWallHit) hits += 1;
          if (t > 0.05) slowest = Math.min(slowest, taxi.v);
        }
        const { x: atX, z } = taxi;
        push = null;
        taxi.boost = false;
        return { hits, slowest, x: atX, z };
      };
      // The flank 0.9 over the bank (0.4 over only grazes it): `half - bodyR + 0.9` off the deck's middle.
      const clip = half - FREE_TUNING.bodyR + 0.9;
      for (const side of [1, -1]) {
        const snag = mouth(side * clip, 0);
        const by = mouth(side * clip, FREE_TUNING.cornerReach);
        check(`a bridge mouth clipped by the flank (${side > 0 ? 'east' : 'west'}) snags with no corner nudge`, snag.slowest < 1 && snag.z < water.z0,
          `slowest ${snag.slowest.toFixed(1)} u/s, stopped at z ${snag.z.toFixed(1)}`);
        check('...and with it goes onto the deck at full Loco, untouched', by.hits === 0 && by.slowest > boostCruise() - 0.3 && by.z > banks.z0 + 8,
          `${by.hits} hits, slowest ${by.slowest.toFixed(1)} u/s, z ${by.z.toFixed(1)}`);
      }
      // Turning onto the bridge off the bank street (the corner pilot, `PILOT_*`): from 4 to 16 units
      // short of the bridge at cruise and at the gas's top, the stick pushed square onto the bridge
      // at once. Without the pilot an early push drives into the bank beside the mouth and a late
      // one runs wide onto the railing; with it, every one gets onto the deck.
      const bankLane = net.lanes.find((l) => l.path?.kind === 'line' && Math.abs(l.path.at(0).z - l.path.at(l.length).z) < 0.01
        && l.path.at(0).z < banks.z0 && l.path.at(0).z > banks.z0 - 12 && l.path.at(l.length).x > l.path.at(0).x
        && Math.abs(l.path.at(l.length).x - mid) < 8);
      const bankZ = bankLane.path.at(0).z;
      const turnOn = (lead, v, pilot) => {
        const drive = createFreeDrive({ tune: { ...FREE_TUNING, bigAir: 0, drift: 0, pilot, cornerReach: pilot ? FREE_TUNING.cornerReach : 0 },
          taxi, toScreen, live: () => true, stick: () => push, gasHeld: () => true, net, locoSpeed: () => boostCruise() });
        drive.update(STEP);
        drive.place(mid - lead, bankZ, 0);
        taxi.boost = false;
        taxi.braking = false;
        taxi.stalled = false;
        taxi.v = v;
        hold(-Math.PI / 2);
        let hits = 0;
        let deck = false;
        for (let t = 0; t < 2 + BANK_LAND / 8; t += STEP) {   // (the bridge stands that much further off the street)
          drive.update(STEP);
          if (taxi.freeWallHit) hits += 1;
          if (taxi.z > banks.z0 + 4 && taxi.z < banks.z1) deck = true;
        }
        push = null;
        return { hits, deck };
      };
      const tries = [4, 7, 10, 13, 16].flatMap((lead) => [8, 16].map((v) => ({ lead, v })));
      const without = tries.map(({ lead, v }) => turnOn(lead, v, 0));
      const withP = tries.map(({ lead, v }) => turnOn(lead, v, 1));
      check('turning onto a bridge off the bank street, the corner pilot gets onto the deck every time',
        withP.every((r) => r.deck), `${withP.filter((r) => r.deck).length}/${tries.length}, against ${without.filter((r) => r.deck).length} without`);
      check('...and hits fewer walls doing it than without', withP.filter((r) => r.hits).length < without.filter((r) => r.hits).length,
        `${withP.filter((r) => r.hits).length} turns touched a wall, against ${without.filter((r) => r.hits).length}`);
      const square = mouth(half + 4, FREE_TUNING.cornerReach);
      check('aimed square at the bank clear of the deck, it still stops', square.hits > 0 && square.z < shoreAt(square.x).z0,
        `slowest ${square.slowest.toFixed(1)} u/s, z ${square.z.toFixed(1)}`);
    }
    // The river's walls stand at the railings that are drawn (`RAIL_WALL`, 2026-12-24): each bridge's
    // at the inner face of its footway railing and the banks' at the walk railing — and the footway
    // and the walk are one drivable strip, so a car crossing slightly off the lane or slanted rolls
    // up onto the kerb and along, rather than stopping dead on the road edge two units short of
    // anything. Every bridge, straight and slanted, from across the whole deck, at town speed and
    // Loco: across every time, never stuck, the body never over the water.
    {
      const field = createCollider(net);
      const water = waterEdges();
      const zm = (water.z0 + water.z1) / 2;
      let worstFace = 0;
      for (const i of bridgeLines()) {
        const sp = bridgeSpan(i);
        const inner = sp.outer - RAIL_W * 1.5;
        for (const side of [1, -1]) {
          // The field's zero along x at mid-river, against the railing's inner face.
          let x = sp.cx;
          while (field.distance(x, zm) > 0 && Math.abs(x - sp.cx) < 20) x += side * 0.005;
          worstFace = Math.max(worstFace, Math.abs(Math.abs(x - sp.cx) - inner));
        }
      }
      check('every bridge\'s wall stands at the inner face of its drawn railing', worstFace < 0.05, `worst ${worstFace.toFixed(3)} off`);
      const runs = [];
      let worstPoke = 0;
      for (const i of bridgeLines()) {
        const sp = bridgeSpan(i);
        const inner = sp.outer - RAIL_W * 1.5;
        for (const dir of [1, -1]) {
          for (const off of [-1, -0.5, 0, 0.5, 1]) {
            for (const slant of [0, 10, -10]) {
              for (const v of [10, boostCruise()]) {
                const drive = createFreeDrive({ tune: { ...FREE_TUNING, bigAir: 0, drift: 0 }, taxi, toScreen, live: () => true,
                  stick: () => push, gasHeld: () => true, locoHeld: () => v > 17, net, locoSpeed: () => boostCruise() });
                drive.update(STEP);
                const yaw = (dir > 0 ? -Math.PI / 2 : Math.PI / 2) + (slant * Math.PI) / 180;
                const x0 = sp.cx + off * (inner - FREE_TUNING.bodyR);
                // A line that meets the water outside the railings missed the bridge: it slides along
                // the walk railing away from it (measured: still at 9 u/s), which is the right answer
                // and not a crossing to ask for.
                const xIn = x0 + (Math.cos(yaw) * 6) / Math.abs(Math.sin(yaw));
                if (Math.abs(xIn - sp.cx) + FREE_TUNING.bodyR > inner) continue;
                drive.place(x0, dir > 0 ? water.z0 - 6 : water.z1 + 6, yaw);
                Object.assign(taxi, { boost: v > 17, braking: false, stalled: false, v });
                hold(yaw);
                let slow = 0;
                let stuck = false;
                let wet = 0;
                for (let t = 0; t < 2.5; t += STEP) {
                  drive.update(STEP);
                  slow = Math.abs(taxi.v) < 2 ? slow + STEP : 0;
                  if (slow > 1) stuck = true;
                  if (taxi.z > water.z0 && taxi.z < water.z1) {
                    const lat = Math.abs(taxi.x - sp.cx);
                    if (lat + FREE_TUNING.bodyR > inner + 0.05) wet += 1;
                    // The drawn body's corners past the railing's face: reported, not asserted.
                    const fx = Math.cos(taxi.yaw);
                    const fz = -Math.sin(taxi.yaw);
                    for (const [a, l] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                      const px = taxi.x + fx * a * TAXI_HALF_L - fz * l * TAXI_HALF_W;
                      worstPoke = Math.max(worstPoke, Math.abs(px - sp.cx) - inner);
                    }
                  }
                }
                const across = dir > 0 ? taxi.z > water.z1 : taxi.z < water.z0;
                push = null;
                runs.push({ across, stuck, wet });
              }
            }
          }
        }
      }
      check('across every bridge from anywhere on the deck, straight or slanted, every time',
        runs.every((r) => r.across && !r.stuck), `${runs.filter((r) => r.across).length}/${runs.length} across, ${runs.filter((r) => r.stuck).length} stuck`);
      check('...and the body is never over the water', runs.every((r) => r.wet === 0),
        `${runs.filter((r) => r.wet).length} runs; the drawn corners reach ${worstPoke.toFixed(2)} past a railing's face at worst`);
    }
    // A pavement is open ground and a building is not.
    console.log(`free quarter turn at Loco: nose round in ${roundAt?.toFixed(2)}s, ${carried.toFixed(1)} units carried, course back on the nose ${settled?.toFixed(2)}s later`);
    // The first spot off the side of any lane that is not road and not river or coast.
    let kerb = null;
    for (const l of net.lanes) {
      if (kerb || !l.path) continue;
      const a0 = l.path.at(0);
      const a1 = l.path.at(l.length);
      const mid = l.path.at(l.length / 2);
      const side = { x: -(a1.z - a0.z) / l.length, z: (a1.x - a0.x) / l.length };
      for (let r = 0; r < 12 && !kerb; r += 0.25) {
        const q = { x: mid.x + side.x * r, z: mid.z + side.z * r };
        if (!corridors.onRoad(q.x, q.z)) { if (corridors.inside(q.x, q.z)) kerb = q; break; }
      }
    }
    // A building-sized box: the field's seams are rounded over WALL_SMOOTH, so a box smaller than
    // that beside a road would be eaten by the rounding, which no real building is.
    const walled = roadCorridors(net, kerb ? [{ cx: kerb.x, cz: kerb.z, hx: 2, hz: 2 }] : []);
    check('a pavement is open ground', kerb && corridors.inside(kerb.x, kerb.z));
    check('...and a building standing on it is not', kerb && !walled.inside(kerb.x, kerb.z));
    // A big tree's trunk is a post, set in hard: the car stops on it, and two trunks a car's width
    // apart leave the gap between them open rather than blending into one wall.
    {
      // Somewhere open and well off every road, so neither the corridor nor the field's rounding
      // has a say: a block interior on a grid line's diagonal, searched for.
      let open2 = null;
      for (let i = 0; i < GRID_I && !open2; i++) {
        for (let j = 0; j < GRID_J && !open2; j++) {
          const q = { x: (lineX(i) + lineX(i + 1)) / 2, z: (lineZ(j) + lineZ(j + 1)) / 2 };
          if (corridors.distance(q.x, q.z) > 5) open2 = q;
        }
      }
      const posts = open2 ? [{ x: open2.x - 1.6, z: open2.z, r: 0.6 }, { x: open2.x + 1.6, z: open2.z, r: 0.6 }] : [];
      const treed = createCollider(net, [], undefined, { posts });
      check('a big tree\'s trunk stops the car', open2 && treed.distance(open2.x - 1.6, open2.z) < 0
        && treed.wallKind(open2.x - 1.6 + 0.4, open2.z) === 'tree');
      // The donut shop's cruiser: a capsule on the road, which the corridor must not hand back.
      const lane2 = net.lanes.find((l) => l.path && l.length > 10);
      const mid2 = lane2.path.at(lane2.length / 2);
      const t2 = lane2.path.tangentAt(lane2.length / 2);
      const capped = createCollider(net, [], undefined, {
        capsules: [{ ax: mid2.x - t2.x * 0.85, az: mid2.z - t2.z * 0.85, bx: mid2.x + t2.x * 0.85, bz: mid2.z + t2.z * 0.85, r: 1 }],
      });
      check('a parked car on the road stops the taxi, though the road is open there', corridors.inside(mid2.x, mid2.z)
        && !capped.inside(mid2.x, mid2.z) && capped.wallKind(mid2.x, mid2.z) === 'car');
      check('...and its ends are round: 45° off its nose is as far out as straight ahead', (() => {
        const ahead = capped.distance(mid2.x + t2.x * 3, mid2.z + t2.z * 3);
        const ox = t2.x * 0.85 + (t2.x - t2.z) * (2.15 / Math.SQRT2);
        const oz = t2.z * 0.85 + (t2.z + t2.x) * (2.15 / Math.SQRT2);
        return Math.abs(capped.distance(mid2.x + ox, mid2.z + oz) - ahead) < 0.15;
      })());
      check('...and the gap between two trunks stays open', open2 && Math.abs(treed.distance(open2.x, open2.z) - 1.0) < 0.05,
        `${open2 && treed.distance(open2.x, open2.z).toFixed(2)}`);
    }
    // A wall met at a slant is a scrape along it, not a stop: into the east coast at 45°. The coast
    // is `edgeReach` past the ring road (EDGE_REACH in game/freedrive.js), with the slab's rounded
    // corners, so start a row in from the corner, a little short of the wall.
    const reach = open.collider.edgeReach;
    const z0 = reach > 0 ? lineZ(1) + 3 : lineZ(0) + 3;
    open.place(lineX(GRID_I) + reach - 1, z0, -Math.PI / 4);
    taxi.v = SPEED;
    hold(-Math.PI / 4);
    for (let t = 0; t < 1.5; t += STEP) open.update(STEP);
    push = null;
    // Ice: the slide keeps its speed. The first wall model kept half per second and ground to a halt.
    check('a wall met at a slant is a slide along it at full speed', taxi.v > 0.95 * SPEED && taxi.z - z0 > 9,
      `v ${taxi.v.toFixed(1)}, ${(taxi.z - z0).toFixed(1)} units along`);
    // The edge stands out in the fog, not at the ring road's kerb (Tyler, 2026-12-02), and its
    // corner follows the slab round rather than poking a square one out into the sky.
    if (reach > 0) {
      setEdgeFogLine(null);   // the ring's own edge first; the map's is a line drawn by hand
      const midZ = lineZ(1) + 10;   // a row in from the corner, clear of the river
      const kerb = lineX(GRID_I) + 4.5;
      check('the island edge stands well out past the ring road\'s kerb',
        corridors.inside(kerb + 12, midZ) && !corridors.inside(lineX(GRID_I) + reach + 0.5, midZ),
        `reach ${reach}`);
      const corner = { x: lineX(GRID_I) + reach - 0.5, z: lineZ(GRID_J) + reach - 0.5 };
      check('...and its corners are rounded', !corridors.inside(corner.x, corner.z));
      // On a city whose fog keeps to a line drawn by hand, the edge keeps to the line, and the roads stay open whatever it does.
      const loop = Array.from({ length: 24 }, (_, k) => {
        const a = (k / 24) * 2 * Math.PI;
        // Round, so it cuts the ring road's corners off, and out past the last street to the north (`northRow`).
        return [70 * Math.cos(a), (95 - (a > Math.PI ? northRow() * PITCH : 0)) * Math.sin(a)];
      });
      setEdgeFogLine(loop);
      const stops = loop.filter((_, k) => k % 6 === 0).map(([x, z]) => {
        const l = Math.hypot(x, z);
        let r = l - 8;
        while (corridors.inside((x / l) * r, (z / l) * r) && r < 150) r += 0.05;
        return edgeFogDist((x / l) * r, (z / l) * r) - FOG_LINE_AT;
      });
      const ringOpen = [[0, northRow()], [0, GRID_J], [GRID_I, northRow()], [GRID_I, GRID_J]].every(([i, j]) => corridors.inside(lineX(i), lineZ(j)));
      const cut = edgeFogDist(lineX(0), lineZ(northRow())) > FOG_LINE_AT + FOG_PAST;
      setEdgeFogLine(fogLineOf(NATIVE_CITY));
      check('a fog line drawn by hand takes the edge with it, and shuts no road',
        stops.every((d) => Math.abs(d - FOG_PAST) < 0.4) && cut && ringOpen, `stops ${stops.map((d) => d.toFixed(2)).join(', ')} past it`);
    }

    // A building box out on open ground: a glancing slide down its face keeps its speed and never
    // goes inside, a corner clipped on the way past is ridden round rather than snagged on, and a
    // head-on hit still stops.
    {
      const { cx, cz } = openGround();
      const box = { cx, cz, hx: 3, hz: 3 };
      const boxed = createFreeDrive({ tune: CRUISE(), taxi, toScreen, live: () => true, stick: () => push, net, boxes: [box] });
      const R = boxed.tune.bodyR;
      boxed.update(STEP);
      check('the box test stands on open ground', open.drivable(cx - 3 - R - 3, cz) && open.drivable(cx, cz - 8));
      const run = (secs) => {
        let deepest = Infinity;
        let slowest = Infinity;
        for (let t = 0; t < secs; t += STEP) {
          boxed.update(STEP);
          deepest = Math.min(deepest, boxed.collider.distance(taxi.x, taxi.z));
          if (t > 0.1) slowest = Math.min(slowest, taxi.v);
        }
        return { deepest, slowest };
      };
      // 30° into the west face, heading up it.
      const glance = Math.atan2(-Math.cos(Math.PI / 6), Math.sin(Math.PI / 6));
      boxed.place(cx - 3 - R - 0.3, cz - 4, glance);
      taxi.v = SPEED;
      hold(glance);
      const slide = run(0.9);
      check('a 30° glance down a building keeps its speed', slide.slowest > 0.9 * SPEED,
        `slowest ${slide.slowest.toFixed(2)} of ${SPEED.toFixed(1)}`);
      check('...and the body never goes into the building', slide.deepest > R - 0.08,
        `${slide.deepest.toFixed(2)} from the wall against a body of ${R}`);
      // Straight up past the south-west corner, the body overlapping it by 0.4.
      boxed.place(cx - 3 - R + 0.4, cz - 3 - 5, -Math.PI / 2);
      taxi.v = SPEED;
      hold(-Math.PI / 2);
      const corner = run(1.5);
      check('a corner clipped on the way past is ridden round, not snagged on',
        corner.slowest > 0.85 * SPEED && taxi.z > cz + 3, `slowest ${corner.slowest.toFixed(2)}, z ${(taxi.z - cz).toFixed(1)} past the middle`);
      // Square on.
      boxed.place(cx - 3 - R - 3, cz, 0);
      taxi.v = SPEED;
      hold(0);
      run(0.5);
      check('a building met head-on still stops the taxi', taxi.v < 1 && taxi.x < cx - 3 - R + 0.1,
        `v ${taxi.v.toFixed(2)}`);
      // ...and with a way past in reach it is slid along to it, nose held on a thumb that never moves
      // (`WALL_SQUARE`): it used to be turned up to 88° off and driven away sideways.
      const past = (wallHold) => {
        const was = boxed.tune.wallHold;
        boxed.tune.wallHold = wallHold;
        let worst = 0;
        for (const off of [-20, -8, 3, 14]) {
          const aim = (off * Math.PI) / 180;
          boxed.place(cx - 3 - R - 3, cz, aim);
          taxi.v = SPEED;
          hold(aim);
          for (let t = 0; t < 2.5; t += STEP) {
            boxed.update(STEP);
            worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(taxi.yaw - aim), Math.cos(taxi.yaw - aim))));
          }
          if (taxi.x < cx + 3) worst = Math.PI;
        }
        boxed.tune.wallHold = was;
        return (worst * 180) / Math.PI;
      };
      const held = past(1);
      const loose = past(0);
      check('a still thumb into a building: past it, the nose never swung off the stick', held < 25 && loose > 60,
        `${held.toFixed(0)}° off at worst (180 is never past it), against ${loose.toFixed(0)}° under ?wallhold=classic`);
      boxed.place(cx - 3 - R, cz, 0);
      taxi.v = 0;
      push = null;
      run(STEP);   // `place` moves the body; the frame after it writes `taxi.x`
      // The brake alone holds it there (`reverseStick`)...
      const wallX = taxi.x;
      taxi.braking = true;
      run(1);
      check('nosed into a building, the brake alone does not back it up', wallX - taxi.x < 0.05,
        `${(wallX - taxi.x).toFixed(2)} units back`);
      // ...and with the stick pulled back as well, it backs out (brake to reverse).
      hold(Math.PI);
      run(1.5);
      const backed = wallX - taxi.x;
      // Let the stick go and it rolls to a stop, the brake still down.
      push = null;
      run(1);
      taxi.braking = false;
      check('...the brake with the stick pulled back backs the taxi out', backed > 2,
        `${backed.toFixed(1)} units back off the wall`);
      check('...and letting the stick go stops it backing', Math.abs(taxi.v) < 0.05 && wallX - taxi.x < backed + 1.5,
        `v ${taxi.v.toFixed(2)}`);
      run(2);
    }

    // A breakable wall (the graveyard's, `breakables` in game/freedrive.js): a run of 0.75 lengths
    // across open ground. Under `smashV` it stops the car like a building; over it, the lengths in
    // the car's way go, `onSmash` is told once, and the car carries on through at `smashKeep`.
    {
      const { cx, cz } = openGround();
      const make = () => {
        const chunks = [];
        for (let k = -4; k < 4; k++) chunks.push({ cx, cz: cz + (k + 0.5) * 0.75, hx: 0.23, hz: 0.375, alive: true });
        return { chunks, bounds: { x0: cx - 0.23, x1: cx + 0.23, z0: cz - 3, z1: cz + 3 } };
      };
      let smashes = 0;
      let afterV = null;
      let wall = make();
      const drive = (v) => {
        const free = createFreeDrive({ tune: CRUISE(), taxi, toScreen, live: () => true, stick: () => push, net,
          breakables: wall, onSmash: ({ chunk }) => {
            smashes++;
            for (const c of wall.chunks) if (Math.abs(c.cz - chunk.cz) < 1.6) c.alive = false;
            return {};
          } });
        free.update(STEP);
        free.place(cx - 1.45, cz, 0);
        taxi.v = v;
        hold(0);
        for (let t = 0; t < 0.5; t += STEP) {
          const before = smashes;
          free.update(STEP);
          // The speed it leaves the hole with, before the cruise takes it back up.
          if (smashes > before) afterV = taxi.v;
        }
        push = null;
        return free;
      };
      const slow = drive(6);
      check('a breakable wall hit slowly stops the taxi like a building', smashes === 0 && taxi.x < cx
        && wall.chunks.every((c) => c.alive) && slow.collider.wallKind(cx - 0.4, cz) === 'wall', `x ${(taxi.x - cx).toFixed(2)}`);
      wall = make();
      const fastV = slow.tune.smashV + 4;
      drive(fastV);
      check('...and hit hard it breaks, once, and the taxi goes through', smashes === 1 && taxi.x > cx + 1
        && wall.chunks.some((c) => !c.alive), `x ${(taxi.x - cx).toFixed(2)}, ${smashes} smashes`);
      check('...at smashKeep of its speed', afterV != null && afterV <= fastV * slow.tune.smashKeep + 0.5,
        `v ${afterV?.toFixed(2)} of ${fastV}`);
    }

    // Loco is the button: down is Loco, up is cruise, at once — not after the boost's one-second
    // tail for the rules (Tyler: "when you're letting go, it's off").
    {
      let held = true;
      const loco = createFreeDrive({ tune: CRUISE(), taxi, toScreen, live: () => true, stick: () => null, net,
        locoSpeed: () => boostCruise(), locoHeld: () => held });
      loco.update(STEP);
      loco.place(0, lineZ(0) + 30, Math.PI / 2);
      taxi.v = SPEED;
      for (let t = 0; t < 1.5; t += STEP) loco.update(STEP);
      const top = taxi.v;
      held = false;
      for (let t = 0; t < 0.5; t += STEP) loco.update(STEP);
      check('letting go of Loco is back to cruise within half a second', top > boostCruise() - 0.5 && taxi.v < SPEED + 0.3,
        `${top.toFixed(1)} → ${taxi.v.toFixed(1)} u/s`);
    }
    // The garage's motor (game/upgrades.js): a fitted car is faster and pulls away harder than a stock one.
    {
      const runs = [0, 1].map((level) => {
        const gear = gearFor({ engine: level });
        let gas = true;
        let push = null;
        const g = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => push, net, gear: () => gear,
          locoSpeed: () => boostCruise(), locoHeld: () => false, gasHeld: () => gas });
        g.tune.gasPedal = 1;
        g.update(STEP);
        g.place(0, lineZ(0) + 4, -Math.PI / 2);
        taxi.v = 0;
        taxi.braking = false;
        taxi.stalled = false;
        let half = null;
        for (let t = 0; t < 2.2; t += STEP) { g.update(STEP); if (half === null && taxi.v > 8) half = t; }
        const top = taxi.v;
        return { top, half };
      });
      const [stock, fitted] = runs;
      check('garage parts: a fitted car is faster and quicker off the line', fitted.top > stock.top && fitted.half < stock.half,
        runs.map((r) => `${r.top.toFixed(1)}u/s ${r.half?.toFixed(2)}s`).join(' | '));
      // The chrome wheels' power slide (`DRIFT_CHARGE`): the longer the handbrake is held through a slide,
      // the longer the kick, at one speed, against no kick at all on stock wheels (Tyler, 2026-12-28); and a brake
      // held down a straight charges nothing.
      const slide = (wearing, hold, deg = 90, back = Infinity, thenGas = true) => {
        let push = null;
        let gas = true;
        const g = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => push, net,
          gear: () => gearFor({ [wearing]: 1 }), locoSpeed: () => boostCruise(), locoHeld: () => gas && thenGas && !taxi.braking });
        g.tune.turnDetent = 0;
        g.update(STEP);
        g.place(lineX(0) + 6, lineZ(0), 0);
        taxi.v = 22;
        taxi.stalled = false;
        taxi.braking = false;
        g.update(STEP);
        const aim = (d) => {
          const sv = toScreen(Math.cos(-d * (Math.PI / 180)), -Math.sin(-d * (Math.PI / 180)));
          push = { dx: sv.x * 34, dy: sv.y * 34, len: 34 };
        };
        aim(deg);
        if (deg) for (let t = 0; t < 0.05; t += STEP) g.update(STEP);
        taxi.braking = true;
        let level = 0;
        let kick = 0;
        const seen = taxi.plainDrifts ?? 0;
        const paid = taxi.drifts ?? 0;
        // How long it slid for, whether it ever slid again under the same press, and the speed just after.
        let slid = 0;
        let again = false;
        let ended = null;
        let launched = 0;
        for (let t = 0; t < hold; t += STEP) {
          if (t >= back) aim(0);
          g.update(STEP);
          level = Math.max(level, taxi.slideLevel);
          if (taxi.freeDrift) { slid += STEP; again ||= ended != null; } else if (slid && ended == null) ended = t;
          if (ended != null) { kick = Math.max(kick, g.debug.kick); if (t - ended < 0.3) launched = Math.max(launched, taxi.v); }
        }
        const heldV = taxi.v;
        taxi.braking = false;
        for (let t = 0; t < 0.1; t += STEP) { g.update(STEP); kick = Math.max(kick, g.debug.kick); }
        return { level, kick, after: taxi.slideLevel, plain: (taxi.plainDrifts ?? 0) - seen, paid: (taxi.drifts ?? 0) - paid, sliding: Boolean(taxi.freeDrift), v: taxi.v, slid, again, launched, heldV, max: g.tune.driftHoldMax };
      };
      const holds = [0.3, 0.5, 0.8, 1.3];
      // The last swings the stick back the other way 0.6 s in: one corner alone is spent before the third step.
      const wheels = holds.map((h, i) => slide('tyres', h, 90, i === 3 ? 0.6 : Infinity));
      const plain = ['stock', 'monster'].flatMap((w) => holds.map((h) => slide(w, h)));
      const straight = slide('tyres', 1.3, 0);
      check('chrome wheels: a slide held longer charges a longer kick, in three steps',
        wheels.every((w, i) => w.level === i && w.after === 0 && (i === 0 || w.kick > wheels[i - 1].kick * 1.2)),
        wheels.map((w, i) => `${holds[i]}s: step ${w.level}, ${w.kick.toFixed(2)}s`).join(' | '));
      // (A kick out of a slide still carries a little of its sideways speed, up to 1.1 u/s here.)
      check('...and every step kicks at the same speed, a fifth over Loco',
        wheels.every((w) => Math.abs(w.v - FREE_TUNING.loco * DRIFT_KICK) < 1.3), wheels.map((w) => w.v.toFixed(1)).join(' | '));
      // Let go with no thumb on the gas.
      const off = ['tyres', 'stock'].map((w) => slide(w, 0.5, 90, Infinity, false));
      check('...and letting go of the brake is what fires it, with the gas up; stock wheels pay nothing',
        off[0].paid === 1 && off[0].kick > 0.9 && off[0].v > FREE_TUNING.loco * 1.15 && off[1].paid === 0 && off[1].kick === 0,
        off.map((o) => `${o.paid} paid, ${o.kick.toFixed(2)}s, ${o.v.toFixed(1)} u/s`).join(' | '));
      // Held for ever, it ends by itself (`DRIFT_HOLD_MAX`).
      const forever = [slide('tyres', 7), slide('stock', 7)];
      check('a drift held for ever ends by itself, pays the wheels their kick under the same press, and does not start again',
        forever.every((f) => Math.abs(f.slid - f.max) < 0.06 && !f.again) && forever[0].paid === 1 && forever[0].kick > 0.9
          && forever[0].launched > FREE_TUNING.loco * 1.15 && forever[1].kick === 0 && forever.every((f) => f.heldV < 1),
        forever.map((f) => `${f.slid.toFixed(2)}s, kick ${f.kick.toFixed(2)}s at ${f.launched.toFixed(1)}, then ${f.heldV.toFixed(1)} u/s`).join(' | '));
      check('...on stock or monster wheels a drift slides and ends on the gas, and pays no kick however long the hold',
        plain.every((p) => p.level === 0 && p.kick === 0 && p.paid === 0 && p.plain === 1 && !p.sliding && p.v > 8 && p.v < 24)
          && wheels.every((w) => w.paid === 1 && w.plain === 0),
        plain.map((p) => `${p.plain}/${p.paid} ${p.v.toFixed(1)}u/s`).join(' '));
      check('...and a brake held down a straight charges nothing', straight.level === 0, `step ${straight.level}`);
    }
    // The gas pedal: no cruise. Off the pedals it rolls to a stop, the gas takes it to `gasTop`, Loco
    // (a button of its own) on to the top, the brake stops it.
    {
      let gasDown = false;
      let locoDown = false;
      const g = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => null, net,
        locoSpeed: () => boostCruise(), locoHeld: () => locoDown, gasHeld: () => gasDown });
      // The gas-pedal model, whichever one ships (`gasPedal`).
      g.tune.gasPedal = 1;
      // A hold before reverse, so "stopped" can be read at the end of a second of braking rather
      // than the car already backing away (the shipped `reverseDelay` is 0).
      g.tune.reverseDelay = 0.3;
      g.update(STEP);
      g.place(0, lineZ(0) + 30, Math.PI / 2);
      taxi.v = SPEED;
      taxi.braking = false;
      for (let t = 0; t < 1; t += STEP) g.update(STEP);
      const rolled = taxi.v;
      for (let t = 0; t < 4; t += STEP) g.update(STEP);
      const stopped = taxi.v;
      gasDown = true;
      // What the pill's press does in the game (`holdLocoMode`): a stalled car drives on.
      taxi.stalled = false;
      taxi.stun = 0;
      // Each phase gets its own run-up, heading south from the north edge, so none of them meets
      // the coast (which stops a car head-on, and would read as the pedal doing nothing).
      g.place(0, lineZ(0) + 4, -Math.PI / 2);
      taxi.v = 0;
      for (let t = 0; t < 2.2; t += STEP) g.update(STEP);
      const floored = taxi.v;
      g.place(0, lineZ(0) + 4, -Math.PI / 2);
      taxi.v = g.tune.gasTop;
      locoDown = true;
      for (let t = 0; t < 1.2; t += STEP) g.update(STEP);
      const burnt = taxi.v;
      locoDown = false;
      for (let t = 0; t < 0.5; t += STEP) g.update(STEP);
      const settling = taxi.v;
      gasDown = false;
      g.place(0, lineZ(0) + 4, -Math.PI / 2);
      taxi.v = boostCruise();
      taxi.braking = true;
      for (let t = 0; t < 1; t += STEP) g.update(STEP);
      taxi.braking = false;
      check('gas pedal: off the pedals it rolls, slowing', rolled < SPEED - 1 && rolled > SPEED - 5,
        `${SPEED.toFixed(1)} → ${rolled.toFixed(1)} in 1s`);
      check('...and comes to a stop', stopped === 0, `${stopped.toFixed(2)}`);
      const top = g.tune.loco ?? boostCruise();
      check('...the gas takes it from a standstill to the gas top, short of Loco\'s',
        Math.abs(floored - g.tune.gasTop) < 0.3 && g.tune.gasTop < top - 3,
        `${floored.toFixed(1)} of ${g.tune.gasTop.toFixed(1)}, Loco ${top.toFixed(1)}`);
      check('...Loco takes it on to the top, and letting go with the gas down eases back toward the gas top',
        Math.abs(burnt - top) < 0.3 && settling < burnt - 0.5 && settling > g.tune.gasTop,
        `Loco ${burnt.toFixed(1)}, then ${settling.toFixed(1)} 0.5s after`);
      check('...and the brake stops it', taxi.v === 0, `${taxi.v.toFixed(2)}`);
      // With no hold before reverse (`reverseDelay` 0, shipped), the brake at speed is still the
      // brake: a clock that had not started once read 0 >= 0 and braked at `reverseAccel` instead.
      g.tune.reverseDelay = 0;
      g.place(0, lineZ(0) + 4, -Math.PI / 2);
      taxi.v = boostCruise();
      taxi.braking = true;
      let stopAt = null;
      for (let t = 0; t < 2 && stopAt == null; t += STEP) { g.update(STEP); if (taxi.v <= 0) stopAt = t; }
      taxi.braking = false;
      const brakeTime = boostCruise() / g.tune.brake;
      check('...and with no hold before reverse, braking from the top still takes the brake\'s time',
        stopAt != null && stopAt < brakeTime + 0.1, `${stopAt?.toFixed(2)}s, ${brakeTime.toFixed(2)}s at the brake`);
    }
    // Turn steering (`turnSteer`): right is a right turn (yaw falling) whichever
    // way the taxi is pointing, and a push straight up is no turn at all.
    {
      const rel = createFreeDrive({ tune: { ...CRUISE(), turnSteer: 1 }, taxi, toScreen, live: () => true,
        stick: () => push, net });
      rel.update(STEP);
      for (const yawStart of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        rel.place(0, lineZ(0) + 30, yawStart);
        taxi.v = SPEED;
        push = { dx: 34, dy: 0, len: 34 };
        for (let t = 0; t < 0.3; t += STEP) rel.update(STEP);
        const right = Math.atan2(Math.sin(taxi.yaw - yawStart), Math.cos(taxi.yaw - yawStart));
        // Clear of the heading magnet (16°), which would settle a hands-off heading onto the street.
        rel.place(0, lineZ(0) + 30, yawStart + 0.5);
        push = { dx: 0, dy: -34, len: 34 };
        for (let t = 0; t < 0.3; t += STEP) rel.update(STEP);
        const ahead = Math.atan2(Math.sin(taxi.yaw - yawStart - 0.5), Math.cos(taxi.yaw - yawStart - 0.5));
        check(`turn steering, facing ${yawStart.toFixed(2)}: a right push turns right`, right < -0.3,
          `${right.toFixed(2)} rad`);
        check(`turn steering, facing ${yawStart.toFixed(2)}: a push straight up holds the heading`,
          Math.abs(ahead) < 0.02, `${ahead.toFixed(3)} rad`);
      }
      push = null;
    }
    // The ¾ stick with the tilt taken out (`stickCorrect: 0`, the default): a push on the stick's
    // diagonal is a street, and the stick's axes split the streets evenly.
    {
      const deg = Math.PI / 180;
      const headingFor = (thumbDeg, c) => {
        const t = thumbDeg * deg;
        const g = screenToGround(Math.cos(t), -Math.sin(t), toScreen, c);
        return Math.round(((Math.atan2(-g.z, g.x) / deg) % 360 + 360) % 360);
      };
      const diag = [45, 135, 225, 315].map((t) => headingFor(t, 0));
      check('¾ stick, tilt corrected out: the four thumb diagonals are the four streets',
        diag.every((h) => h % 90 === 0) && new Set(diag).size === 4, diag.join(', '));
      const between = [headingFor(90, 0), headingFor(0, 0)];
      check('...and straight up or across lands halfway between two streets',
        between.every((h) => h % 90 === 45), between.join(', '));
      check('...while at 1 the 45° push is off its street, as drawn', headingFor(45, 1) % 90 !== 0,
        `${headingFor(45, 1)}`);
    }
    // The magnet measured on the stick: at the exact reading (`stickCorrect: 1`), every street's snap
    // window is the same ±16° of thumb centred on where the street is drawn — on the ground it was
    // lopsided, and the up-right street's window ran 16.8°..44.5°.
    {
      const deg = Math.PI / 180;
      const edges = [];
      for (const centre of [28.6, 151.4, 208.6, 331.4]) {
        const at = (t) => stickMagnet(Math.cos(t * deg), -Math.sin(t * deg), toScreen, 1, 16 * deg);
        edges.push(at(centre) != null && at(centre + 15.5) != null && at(centre - 15.5) != null
          && at(centre + 16.5) == null && at(centre - 16.5) == null);
      }
      check('magnet on the stick: every street snaps over ±16° of thumb round where it is drawn',
        edges.every(Boolean), edges.join(', '));
    }
    // No pivoting on the spot: a stopped car with the stick hard over keeps its heading, and one
    // rolling at walking pace turns, but slower than at cruise.
    {
      let stickPush = null;
      const pv = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
        locoSpeed: () => boostCruise(), locoHeld: () => false });
      pv.tune.turnSteer = 1;
      // On the gas pedal, so a car left at a standstill stays there rather than pulling away to cruise.
      pv.tune.gasPedal = 1;
      // ...and no creep (`creep`): the stick alone would pull a stopped car away and turn it.
      pv.tune.creep = 0;
      pv.update(STEP);
      const turnOver = (speed) => {
        pv.place(lineX(1) + 2, lineZ(GRID_J) - 30, Math.PI / 2);
        taxi.v = speed;
        taxi.stalled = false;
        pv.tune.roll = 0;
        pv.update(STEP);
        const y0 = taxi.yaw;
        stickPush = { dx: 34, dy: 0, len: 34 };
        for (let t = 0; t < 0.3; t += STEP) pv.update(STEP);
        stickPush = null;
        return Math.abs(Math.atan2(Math.sin(taxi.yaw - y0), Math.cos(taxi.yaw - y0)));
      };
      const still = turnOver(0);
      const walk = turnOver(2);
      const cruise = turnOver(SPEED);
      check('a stopped car does not pivot; turning comes in with speed', still < 1e-6 && walk > 0.02 && walk < cruise * 0.5,
        `${still.toFixed(3)} rad stopped, ${walk.toFixed(3)} at 2 u/s, ${cruise.toFixed(3)} at cruise, in 0.3s`);
    }
    // The creep (`creep`): off the gas, a stopped car with the stick pushed rolls toward it at no
    // more than `creep`, half that at half a push, and stops again once the stick is let go; the gas
    // still takes it on to `gasTop`.
    {
      let stickPush = null;
      let gasDown = false;
      const cr = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
        locoSpeed: () => boostCruise(), locoHeld: () => false, gasHeld: () => gasDown });
      cr.tune.gasPedal = 1;
      cr.update(STEP);
      const run = (push, secs) => {
        stickPush = push;
        for (let t = 0; t < secs; t += STEP) cr.update(STEP);
        return taxi.v;
      };
      const start = () => {
        cr.place(lineX(1) + 2, lineZ(GRID_J) - 30, Math.PI / 2);
        taxi.v = 0;
        taxi.stalled = false;
        stickPush = null;
        gasDown = false;
        cr.update(STEP);
      };
      const ahead = { dx: 0, dy: -34, len: 34 };
      start();
      const x0 = taxi.x;
      const z0 = taxi.z;
      const full = run(ahead, 1);
      const moved = Math.hypot(taxi.x - x0, taxi.z - z0);
      const stopped = run(null, 3);
      start();
      const half = run({ dx: 0, dy: -17, len: 17 }, 1);
      start();
      gasDown = true;
      const gas = run(ahead, 2);
      gasDown = false;
      const c = cr.tune.creep;
      check('the stick alone creeps the car; the gas is what drives it',
        Math.abs(full - c) < 0.01 && moved > 1 && stopped === 0 && Math.abs(half - c / 2) < 0.01 && gas > c * 2,
        `${full.toFixed(2)} u/s full push (${moved.toFixed(2)} u in 1s), ${half.toFixed(2)} half, ${stopped} let go, ${gas.toFixed(1)} on the gas`);
    }
    // The drift: steering at speed, a tap of the brake breaks the rear loose — the car slides far
    // further sideways than the same turn without it — and straightening up ends it.
    {
      let stickPush = null;
      let gasDown = true;
      // `hold`: the handbrake drift (the default) — the brake held through the turn and let go,
      // instead of the tap (`?drift=classic`).
      let uturnYaw = null;
      let uturnZ = null;
      // Through the U-turn's half turn: the stick held off the nose by this much (radians, + to
      // the left), turning with the car, or null to let it go.
      let uturnSteer = null;
      const pushAt = (h) => {
        const sv = toScreen(Math.cos(h), -Math.sin(h));
        return { dx: sv.x * 3, dy: sv.y * 3, len: Math.hypot(sv.x, sv.y) * 3 };
      };
      const corner = (tap, deg = 70, hold = false, drift = true) => {
        const dr = createFreeDrive({ taxi, toScreen, live: () => true, net,
          stick: () => (uturnSteer != null && dr.debug.uturn > 0 ? pushAt(taxi.yaw + uturnSteer) : stickPush),
          locoSpeed: () => boostCruise(), locoHeld: () => gasDown && !taxi.braking });
        dr.tune.driftHold = hold ? 1 : 0;
        dr.tune.drift = drift ? 1 : 0;
        // The 70° corner sits inside the turn detent's catch; the drift is measured without it.
        dr.tune.turnDetent = 0;
        dr.update(STEP);
        // Open ground: the middle of the north edge's road, heading east, at speed.
        dr.place(lineX(0) + 6, lineZ(0), 0);
        taxi.v = 20;
        taxi.stalled = false;
        taxi.braking = false;
        dr.update(STEP);
        // Ask for a turn to the right (south), 70° off the nose.
        const want = -deg * (Math.PI / 180);
        const sv = toScreen(Math.cos(want), -Math.sin(want));
        stickPush = { dx: sv.x * 3, dy: sv.y * 3, len: Math.hypot(sv.x, sv.y) * 3 };
        dr.update(STEP);
        const drifts0 = taxi.drifts ?? 0;
        let topV = 0;
        if (tap && (!hold || hold === 'tap')) {
          taxi.braking = true;
          for (let t = 0; t < 0.1; t += STEP) dr.update(STEP);
          taxi.braking = false;
        }
        if (tap && hold === true) taxi.braking = true;
        if (tap && hold === 'uturn') {
          // Tap, let go, tap again — off the gas throughout — then let go and back on the gas.
          gasDown = false;
          for (const [down, secs] of [[true, 0.1], [false, 0.15], [true, 0.1]]) {
            taxi.braking = down;
            for (let t = 0; t < secs; t += STEP) dr.update(STEP);
          }
          taxi.braking = false;
          stickPush = null;
          gasDown = true;
          // The kick waits for the half turn to finish; the heading is read the moment it does,
          // before the run on west meets the map's edge.
          while (dr.debug.uturn > 0) dr.update(STEP);
          uturnYaw = taxi.yaw;
          uturnZ = taxi.z;
        }
        let maxSlip = 0;
        let drifted = false;
        let minV = Infinity;
        for (let t = 0; t < 0.5; t += STEP) {
          dr.update(STEP);
          maxSlip += Math.abs(dr.debug.slip) * STEP;
          drifted ||= dr.debug.drifting;
          // The car's whole speed, slide included: a drift moves speed off the nose and sideways.
          minV = Math.min(minV, Math.hypot(taxi.v, dr.debug.slip));
          topV = Math.max(topV, taxi.v);
        }
        // Straighten up: the stick let go — and the handbrake with it.
        stickPush = null;
        taxi.braking = false;
        let kick = 0;
        for (let t = 0; t < 0.8; t += STEP) {
          dr.update(STEP);
          kick = Math.max(kick, dr.debug.kick);
          topV = Math.max(topV, taxi.v);
        }
        return { maxSlip, drifted, minV, yaw: taxi.yaw, x: taxi.x, z: taxi.z, after: dr.debug.drifting, paid: (taxi.drifts ?? 0) - drifts0, kick, topV,
          swept: dr.debug.swept };
      };
      const grip = corner(false);
      const slide = corner(true);
      // Sideways distance over the half second after the tap: a hard turn slides a little at this
      // grip anyway; a drift keeps sliding.
      check('drift: a brake tap mid-turn at speed breaks the rear loose', slide.drifted && !grip.drifted
        && slide.maxSlip > 1.5 * grip.maxSlip,
        `${slide.maxSlip.toFixed(1)} units slid sideways against ${grip.maxSlip.toFixed(1)} without the tap`);
      check('...and straightening up ends it', !slide.after, `${slide.after ? 'still drifting' : 'gripping again'}`);
      // The exit kick: a drift that unwinds on its own with the gas down pays (`taxi.drifts`, which
      // main.js turns into the refund) and kicks out past the Loco top; a small swing, a corner
      // without the tap, or one with the gas let go pays nothing.
      const top = boostCruise();
      check('drift kick: unwinding a hard drift on the gas kicks and pays', slide.paid === 1
        && slide.kick > 0 && slide.topV > top * 1.3,
        `${slide.paid} paid, ${(slide.swept * 180 / Math.PI).toFixed(0)}° swung, top ${slide.topV.toFixed(1)} u/s against Loco's ${top.toFixed(1)}`);
      const nudge = corner(true, 20);
      gasDown = false;
      const coasted = corner(true);
      gasDown = true;
      check('...and a small swing, no tap or the gas let go pays nothing', grip.paid === 0 && nudge.paid === 0 && coasted.paid === 0,
        `paid: ${grip.paid} without the tap, ${nudge.paid} at 20° (${(nudge.swept * 180 / Math.PI).toFixed(0)}° swung), ${coasted.paid} off the gas`);
      // The handbrake drift: the brake held through the same corner slides further (less than the
      // tap's) and keeps its speed; letting go onto the gas kicks. A shallow corner
      // under `DRIFT_HOLD_KICK_DEG` does not.
      // The slide is measured against the same brake held with no drift, which pays the same window.
      const hand = corner(true, 70, true);
      const braked = corner(true, 70, true, false);
      check('handbrake drift: the brake held mid-turn slides and, past the hold window, holds its speed', hand.drifted
        && hand.maxSlip > 1.3 * braked.maxSlip && hand.minV > 20 * 0.9,
        `${hand.maxSlip.toFixed(1)} units slid against ${braked.maxSlip.toFixed(1)} braking on grip, slowest ${hand.minV.toFixed(1)} u/s from 20`);
      check('...and letting go onto the gas kicks', hand.paid === 1 && hand.topV > top * 1.3 && !hand.after,
        `${hand.paid} paid, ${(hand.swept * 180 / Math.PI).toFixed(0)}° swung, top ${hand.topV.toFixed(1)} u/s`);
      const handNudge = corner(true, 12, true);
      check('...and a shallow one does not', handNudge.paid === 0,
        `${handNudge.paid} paid at ${(handNudge.swept * 180 / Math.PI).toFixed(0)}° swung`);
      // The slide on ice (`driftIce`; Tyler, 2026-12-25: "the car comes to a stop vs like mario kart where
      // you're sort of on ice"). At the gas's own top speed through a 90° corner, brake held a second:
      // whichever of brake and stick lands first, it keeps its speed, holds the tail out the whole way,
      // and comes round inside a street. On the old handbrake the same corner fell to 9 u/s, and to a dead
      // stop with the brake first.
      const iceCorner = (lead, on = 1, speed = 16) => {
        let push = pushAt(0);
        const g = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => push, net,
          locoSpeed: () => boostCruise(), locoHeld: () => false, gasHeld: () => !taxi.braking });
        g.tune.stickCorrect = 1;
        g.tune.driftIce = on;
        g.update(STEP);
        g.place(lineX(3) - 10, lineZ(2) + 2, 0);
        taxi.v = speed;
        taxi.stalled = false;
        taxi.braking = false;
        g.update(STEP);
        const turnAt = Math.max(0, lead);
        const brakeAt = Math.max(0, -lead);
        const from = { x: 0, z: 0 };
        let turned = false;
        let out = 0;
        let slid = 0;
        let wide = 0;
        for (let t = 0; t < brakeAt + 1; t += STEP) {
          if (!turned && t >= turnAt) { turned = true; push = pushAt(Math.PI / 2); from.x = taxi.x; from.z = taxi.z; }
          taxi.braking = t >= brakeAt;
          g.update(STEP);
          if (g.debug.drifting) { slid += STEP; out = Math.max(out, Math.abs(Math.atan2(g.debug.slip, taxi.v))); }
          if (turned) wide = Math.max(wide, taxi.x - from.x);
        }
        const v = Math.hypot(taxi.v, g.debug.slip);
        const tail = Math.abs(Math.atan2(g.debug.slip, taxi.v));
        taxi.braking = false;
        return { v, out, slid, wide, tail };
      };
      const leads = [0.25, 0.1, 0, -0.1];
      const iced = leads.map((l) => iceCorner(l));
      const deg = (a) => ((a * 180) / Math.PI).toFixed(0);
      check('drift on ice: a brake held through a corner keeps the speed, brake or stick first',
        iced.every((r) => r.v > 16 * 0.9), iced.map((r, i) => `${leads[i]}s: ${r.v.toFixed(1)}`).join(' | '));
      check('...with the tail out from the turn until the brake comes up, round inside a street',
        iced.every((r) => r.out > 0.5 && r.tail > 0.2 && r.slid > 0.7 && r.wide < 9),
        iced.map((r) => `${deg(r.out)}° out, ${deg(r.tail)}° at the end, ${r.wide.toFixed(1)} wide`).join(' | '));
      const fast = iceCorner(0, 1, boostCruise());
      check('...at Loco as well', fast.v > boostCruise() * 0.9 && fast.tail > 0.2, `${fast.v.toFixed(1)} u/s, ${fast.wide.toFixed(1)} wide`);
      const old = [iceCorner(0.25, 0), iceCorner(0, 0)];
      check('...where ?driftice=classic loses it', old.every((r) => r.v < 11), old.map((r) => r.v.toFixed(1)).join(' and '));
      // The U-turn: gas, a sharp turn, tap the brake, tap it again, gas. The nose comes round to
      // face back the way it came, the car a lane or so over, and the gas kicks.
      const uturn = corner(true, 70, 'uturn');
      const facing = Math.abs(Math.abs(Math.atan2(Math.sin(uturnYaw), Math.cos(uturnYaw))) - Math.PI);
      check('U-turn: tap, tap again, gas turns the car round and kicks', facing < 0.6 && uturn.paid === 1
        && uturn.topV > top * 1.3,
        `facing ${(facing * 180 / Math.PI).toFixed(0)}° off due back, ${uturn.paid} paid, top ${uturn.topV.toFixed(1)} u/s`);
      // Steering through it: the stick on round the way it spins (right, here) tightens it and
      // lands the car nearer; pushed back against it, wider and further over. Facing back either way.
      const landing = (offset) => {
        uturnSteer = offset;
        corner(true, 70, 'uturn');
        uturnSteer = null;
        const off = Math.abs(Math.abs(Math.atan2(Math.sin(uturnYaw), Math.cos(uturnYaw))) - Math.PI);
        return { z: uturnZ, off };
      };
      const loose = landing(null);
      const tight = landing(-Math.PI / 2);
      const wide = landing(Math.PI / 2);
      check('...and the stick steers it: on round tightens, back against widens, both still facing back',
        tight.z < loose.z - 0.5 && wide.z > loose.z + 0.5 && tight.off < 0.6 && wide.off < 0.6,
        `landed ${tight.z.toFixed(1)} / ${loose.z.toFixed(1)} / ${wide.z.toFixed(1)} (tight / let go / wide), facing ${(tight.off * 180 / Math.PI).toFixed(0)}° and ${(wide.off * 180 / Math.PI).toFixed(0)}° off`);
      // A tap is a brake (Tyler, 2026-12-21: "a short brake tap and then gas to not be a boost (make
      // it easy to corner and control speed)"): it scrubs speed, the slide it started ends with it,
      // and the gas after it pays nothing.
      const tapped = corner(true, 70, 'tap');
      check('...but a tap then the gas is just a brake: slower, gripping again, no kick', tapped.paid === 0
        && tapped.kick === 0 && tapped.topV < top * 1.3 && tapped.minV < 20 - 2 && !tapped.after,
        `${tapped.paid} paid, top ${tapped.topV.toFixed(1)} u/s against a kick's ${(top * 1.3).toFixed(1)}, slowest ${tapped.minV.toFixed(1)} from 20`);
      gasDown = false;
    }
    // The turn detent: swinging the stick past a corner's street holds the nose on the street; well
    // past it goes through; and on a straight a small push is not held at all.
    {
      let stickPush = null;
      const turn = (deg, detent = true, seconds = 1) => {
        const dt = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
          locoSpeed: () => boostCruise(), locoHeld: () => true });
        dt.tune.turnDetent = detent ? 1 : 0;
        // The detent alone: with the corner pilot on, it flies this turn onto its lane itself and hands
        // the street to the detent only once it is on it (`PILOT_DONE` in game/freedrive.js).
        dt.tune.pilot = 0;
        // ...and the stick read as it is: a push past the side street is a corner now (`reverseCone`).
        dt.tune.reverseCone = 0;
        dt.update(STEP);
        // Into a junction from the west, heading east at the gas top.
        dt.place(lineX(3) - 6, lineZ(2) + 2, 0);
        taxi.v = 16;
        taxi.stalled = false;
        taxi.braking = false;
        dt.update(STEP);
        stickPush = pushTo(-deg * (Math.PI / 180));
        for (let t = 0; t < seconds; t += STEP) dt.update(STEP);
        stickPush = null;
        return (-taxi.yaw * 180) / Math.PI;
      };
      const pushTo = (h) => {
        const sv = toScreen(Math.cos(h), -Math.sin(h));
        return { dx: sv.x * 3, dy: sv.y * 3, len: Math.hypot(sv.x, sv.y) * 3 };
      };
      // Held for 1.5s: the hold has to outlast the corner's own swing counter running out.
      // (The ¾ view reads a push a few degrees off as drawn, so "without" is compared, not assumed.)
      const over = turn(115, true, 1.5);
      const loose = turn(115, false, 1.5);
      const through = turn(150, true, 1.5);
      const nudge = turn(18, true, 0.3);
      const nudgeLoose = turn(18, false, 0.3);
      check('turn detent: a right swung past the street settles on it', Math.abs(over - 90) < 4 && loose > 105,
        `${over.toFixed(0)}° right with it, ${loose.toFixed(0)}° without`);
      // Under `?pilotless=classic` the corner pilot flies the same turn through (`PILOT_DONE`): it ends on
      // the exit lane's line, square to the street, rather than wherever the nose was at 30° short of it.
      {
        const pd = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
          locoSpeed: () => boostCruise(), locoHeld: () => true });
        pd.tune.pilotLess = 0;
        pd.update(STEP);
        pd.place(lineX(3) - 6, lineZ(2) + 2, 0);
        taxi.v = 16;
        taxi.stalled = false;
        taxi.braking = false;
        pd.update(STEP);
        // North, away from the river: south runs into the bank a block on.
        stickPush = pushTo(Math.PI / 2);
        let lane = null;
        let doneAt = null;
        for (let t = 0; t < 2.5 && doneAt == null; t += STEP) {
          pd.update(STEP);
          if (pd.debug.pilot && !pd.debug.pilot.hold) lane = pd.debug.pilot.lane;
          else if (lane) doneAt = t;
        }
        stickPush = null;
        const lat = lane ? Math.abs(taxi.x - lane.ax) : Infinity;
        const off = Math.abs(((taxi.yaw * 180) / Math.PI) - 90);
        check('(?pilotless=classic) the corner pilot hands a turn back on its lane, square to the street', doneAt != null && lat < 0.5 && off < 4,
          `${lat.toFixed(2)} units off the lane, ${off.toFixed(1)}° off the street, after ${doneAt?.toFixed(2)}s`);
      }
      // The pilot does less (`PILOT_LESS` in game/freedrive.js; Tyler's two clips, 2026-12-24). An early
      // push, 16 units short of a junction at 16 u/s, is one the player's own steering would put into the
      // corner building (it does, with the pilot off), so the pilot steps in — holds the car straight
      // until the corner opens, or flies it — and never asks for more than the street's heading. A push
      // at the junction, where the stick's own path is clear, it leaves alone. Let go with the nose
      // halfway round, it finishes onto that street and no other; and a new push takes over on the
      // frame it lands.
      {
        const { gi, gj } = plainCrossing();
        // The four blocks round the junction built up (the city's own buildings are not in this collider).
        const boxes = [];
        for (const di of [0, 1]) for (const dj of [0, 1]) {
          boxes.push({ cx: (lineX(gi - di) + lineX(gi + 1 - di)) / 2, cz: (lineZ(gj - 1 + dj) + lineZ(gj + dj)) / 2, hx: BLOCK / 2, hz: BLOCK / 2 });
        }
        const drive = (short, script) => {
          const pd = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net, boxes,
            locoSpeed: () => boostCruise(), locoHeld: () => true });
          // The end-of-turn square-up below is the turn detent's (off by default since 2026-12-24,
          // `?turnassist=classic`); without it the stick's own heading and lane assist finish the turn.
          pd.tune.turnDetent = 1;
          pd.update(STEP);
          pd.place(lineX(gi) - short, lineZ(gj) + LANE, 0);
          taxi.v = 16;
          taxi.stalled = false;
          taxi.braking = false;
          pd.update(STEP);
          const log = [];
          let walls = 0;
          for (let t = 0; t < 2.5; t += STEP) {
            stickPush = script(t, pd);
            pd.update(STEP);
            walls += taxi.freeWallHit ? 1 : 0;
            log.push({ t, yaw: taxi.yaw, pilot: pd.debug.pilot, turn: pd.state().pilotTurn, x: taxi.x, z: taxi.z });
          }
          stickPush = null;
          return { log, walls };
        };
        const north = pushTo(Math.PI / 2);
        const early = drive(16, () => north);
        const loose = (() => {
          const pd0 = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => north, net, boxes,
            locoSpeed: () => boostCruise(), locoHeld: () => true });
          pd0.tune.pilot = 0;
          pd0.update(STEP);
          pd0.place(lineX(gi) - 16, lineZ(gj) + LANE, 0);
          taxi.v = 16;
          taxi.stalled = false;
          taxi.braking = false;
          let w = 0;
          for (let t = 0; t < 2.5; t += STEP) { pd0.update(STEP); w += taxi.freeWallHit ? 1 : 0; }
          return w;
        })();
        const stepped = early.log.filter((r) => r.pilot);
        const past = Math.max(0, ...early.log.map((r) => ((r.yaw - Math.PI / 2) * 180) / Math.PI));
        const endOff = Math.abs(((early.log.at(-1).yaw - Math.PI / 2) * 180) / Math.PI);
        check('an early push into the corner building: the pilot steps in, never past the exit street, no wall',
          stepped.length > 0 && past < 2 && endOff < 2 && early.walls === 0 && loose > 0,
          `${stepped.length} frames piloted, ${past.toFixed(1)}° past the street at most, ${endOff.toFixed(1)}° off it at the end, ${early.walls} wall hits (${loose} without the pilot)`);
        const atJunction = drive(5, () => north);
        check('...a push at the junction, whose own path is clear, it leaves to the player',
          atJunction.log.every((r) => !r.pilot), `${atJunction.log.filter((r) => r.pilot).length} frames piloted`);
        // Let go with the nose 35° round: it finishes onto the street the push was for and no other
        // (the clip at t 71.4 flipped to the other), with the pilot steering it after the release.
        const round = (35 * Math.PI) / 180;
        let released = null;
        const letGo = drive(5, (t) => {
          if (released == null && taxi.yaw > round) released = t;
          return released != null ? null : north;
        });
        const wants = new Set(letGo.log.filter((r) => r.turn && r.t >= (released ?? 0)).map((r) => r.turn.want.toFixed(3)));
        const finishOff = Math.abs(((letGo.log.at(-1).yaw - Math.PI / 2) * 180) / Math.PI);
        const finished = letGo.log.some((r) => r.turn && r.t >= (released ?? Infinity));
        check('...let go mid-turn, the pilot finishes onto the street it was for and no other',
          released != null && finished && wants.size === 1 && finishOff < 2 && letGo.walls === 0,
          `${finished ? 'finished by the pilot' : 'not finished'}, ${wants.size} street(s) after the release, ${finishOff.toFixed(1)}° off it at the end, ${letGo.walls} wall frames`);
        // A new push takes over on the frame it lands: lifted at 35°, then pushed for the street behind.
        let lifted = null;
        let repushed = null;
        const retake = drive(5, (t) => {
          if (lifted == null && taxi.yaw > round) lifted = t;
          if (lifted != null && t >= lifted + 3 * STEP) { repushed ??= t; return pushTo(0); }
          return lifted != null ? null : north;
        });
        const between = retake.log.some((r) => lifted != null && r.t > lifted && r.t < repushed && r.turn);
        const after = retake.log.find((r) => repushed != null && r.t >= repushed);
        check('...and a new push takes over on the frame it lands', between && after && !after.turn,
          `${between ? 'finishing' : 'not finishing'} while lifted; ${after && !after.turn ? 'taken over' : 'still the pilot\'s'}`);
      }
      // Favour the corner (`reverseCone`): a push between the side street and straight behind, judged
      // against the heading when it started, is the side street; only a push within 23° of straight
      // behind is a reversal. The clip at t 9.6: west at 24.2 u/s, a flick 39° off straight behind.
      {
        const fc = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
          locoSpeed: () => boostCruise(), locoHeld: () => true });
        const flick = (offBack, read) => {
          fc.update(STEP);
          fc.place(lineX(3) + 6, lineZ(2) - LANE, Math.PI);
          taxi.v = boostCruise();
          taxi.stalled = false;
          taxi.braking = false;
          fc.update(STEP);
          // Straight behind is yaw 0 (east); offBack to the right of it, which is the north side.
          // In the stick's own reading (`headingToStick`): the logged numbers are headings the stick gave.
          const sv = headingToStick((offBack * Math.PI) / 180, toScreen, fc.tune.stickCorrect);
          stickPush = { dx: sv.x * 3, dy: sv.y * 3, len: 3 };
          let favoured = null;
          for (let t = 0; t < 0.3; t += STEP) { fc.update(STEP); favoured ??= fc.debug.favoured ?? null; read?.(); }
          stickPush = null;
          return favoured;
        };
        const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const ambiguous = [39, 44, 30, 26, 27].map((o) => flick(o));
        const reversal = [15, 21].map((o) => flick(o));
        check('a push between the side street and straight behind is the corner; within 23° of behind it is a reversal',
          ambiguous.every((f) => f != null && Math.abs(wrap(f - Math.PI / 2)) < 1e-6) && reversal.every((f) => f == null),
          `corners ${ambiguous.map((f) => (f == null ? 'reversal' : `${Math.round((f * 180) / Math.PI)}°`)).join(' ')}; reversals ${reversal.map((f) => (f == null ? 'reversal' : 'corner')).join(' ')}`);
      }
      // `state()` mid-turn is plain data and puts the model back exactly: taken on every step of a
      // piloted turn round a stopped car, restored, and run on, it drives the path it drove. It once
      // held the car being dodged, whose lane's path closures structuredClone refuses, and the drive
      // recorder's keyframe took the game down with a DataCloneError (Tyler, 2026-12-24).
      {
        const { gi, gj } = plainCrossing();
        const blocker = { x: lineX(gi) + LANE, z: lineZ(gj) - 12, yaw: Math.PI / 2, v: 0 };
        const plain = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v === null || typeof v !== 'object'));
        const pd = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net, nearby: () => [blocker],
          locoSpeed: () => boostCruise(), locoHeld: () => true });
        pd.update(STEP);
        pd.place(lineX(gi) - 6, lineZ(gj) + LANE, 0);
        taxi.v = 16;
        taxi.stalled = false;
        taxi.braking = false;
        pd.update(STEP);
        stickPush = pushTo(Math.PI / 2);
        let worst = 0;
        let thrown = null;
        let steps = 0;
        let dodged = false;
        for (let k = 0; k < 90; k++) {
          pd.update(STEP);
          if (!pd.state().pilotTurn) continue;
          dodged ||= pd.state().pilotTurn.avoid != null;
          let st;
          try { st = pd.state(); } catch (err) { thrown = err.message; break; }
          const tx = plain(taxi);
          const run = () => { const out = []; for (let n = 0; n < 20; n++) { pd.update(STEP); out.push([taxi.x, taxi.z]); } return out; };
          const a = run();
          pd.setState(structuredClone(st));
          Object.assign(taxi, tx);
          const b = run();
          for (let n = 0; n < a.length; n++) worst = Math.max(worst, Math.hypot(a[n][0] - b[n][0], a[n][1] - b[n][1]));
          pd.setState(structuredClone(st));
          Object.assign(taxi, tx);
          steps += 1;
        }
        stickPush = null;
        check('a piloted turn round a car takes state() on every step, and restored it drives the same path',
          !thrown && dodged && steps > 20 && worst < 1e-9, thrown ?? `${steps} steps, worst ${worst.toExponential(1)} units, ${dodged ? 'dodging' : 'never dodged'}`);
      }
      // Picking an opening (`PILOT_RUN` in game/freedrive.js; Tyler: "pick an opening"). The same left
      // turn onto a side street, with traffic placed on the exit street: the cars are fixed ghosts
      // that move at their own speed and never react, so a body overlap is a hit the pilot steered into.
      {
        const { gi, gj } = plainCrossing();
        const own = lineX(gi) + LANE;
        const oncoming = lineX(gi) - LANE;
        const turnRound = (cars) => {
          const pd = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net, nearby: () => cars,
            locoSpeed: () => boostCruise(), locoHeld: () => true });
          pd.update(STEP);
          pd.place(lineX(gi) - 6, lineZ(gj) + LANE, 0);
          taxi.v = 16;
          taxi.stalled = false;
          taxi.braking = false;
          pd.update(STEP);
          stickPush = pushTo(Math.PI / 2);
          // Clearance between the drawn bodies, per car (negative is an overlap); the widest line flown.
          const clear = cars.map(() => Infinity);
          const path = [];
          let widest = 0;
          for (let t = 0; t < 2.5; t += STEP) {
            pd.update(STEP);
            cars.forEach((c, k) => {
              c.x += Math.cos(c.yaw) * c.v * STEP;
              c.z -= Math.sin(c.yaw) * c.v * STEP;
              const fx = Math.cos(c.yaw);
              const fz = -Math.sin(c.yaw);
              const rx = taxi.x - c.x;
              const rz = taxi.z - c.z;
              clear[k] = Math.min(clear[k], Math.max(Math.abs(rx * fx + rz * fz) - 1.7 - 2.0, Math.abs(rx * fz - rz * fx) - 0.85 - 1.0));
            });
            widest = Math.max(widest, pd.debug.pilot?.offset ?? 0);
            path.push([taxi.x, taxi.z]);
          }
          stickPush = null;
          return { clear, widest, path };
        };
        const parked = () => ({ x: own, z: lineZ(gj) - 12, yaw: Math.PI / 2, v: 0 });
        const round = turnRound([parked()]);
        check('the corner pilot goes round a car stopped in the exit lane, out through the oncoming lane',
          round.clear[0] > 0 && round.widest > LANE, `${round.clear[0].toFixed(2)} clear of it, widest line ${round.widest.toFixed(2)} off the lane`);
        // A car coming the other way at 10 u/s that reaches the stopped car as the taxi does.
        const meet = turnRound([parked(), { x: oncoming, z: lineZ(gj) - 35, yaw: -Math.PI / 2, v: 10 }]);
        check('...but not into a car coming the other way, which it judges by when it gets there',
          meet.clear[1] > 0, `${meet.clear[1].toFixed(2)} clear of the oncoming car, widest line ${meet.widest.toFixed(2)}`);
        // A truck stopped in the oncoming lane beside it: the centre gap between them is 0.3 short of
        // the body and its margin, so every line is shut. (Two cars leave the centre gap open, by 0.1.)
        const shut = turnRound([parked(), { x: oncoming, z: lineZ(gj) - 12, yaw: -Math.PI / 2, v: 0, isTruck: true }]);
        check('...and with every line blocked it keeps to its own lane',
          shut.widest === 0, `widest line ${shut.widest.toFixed(2)}`);
        // 18 units up rather than 12: the gap is 0.4 wider than the body each side, and 12 units in, the
        // turn has not yet settled onto the centre line to better than that (-0.17 clear).
        const squeeze = turnRound([{ ...parked(), z: lineZ(gj) - 18 }, { x: oncoming, z: lineZ(gj) - 18, yaw: -Math.PI / 2, v: 0 }]);
        check('...and between two stopped cars with room it threads the centre gap',
          Math.min(...squeeze.clear) > 0, `${squeeze.clear.map((c) => c.toFixed(2)).join(' and ')} clear, widest line ${squeeze.widest.toFixed(2)}`);
        const bare = turnRound([]);
        const far = turnRound([{ x: own + 80, z: lineZ(gj) - 80, yaw: 0, v: 0 }]);
        const drift = Math.max(...bare.path.map((p, k) => Math.hypot(p[0] - far.path[k][0], p[1] - far.path[k][1])));
        check('...and on an empty street it flies exactly the turn it always did',
          drift === 0 && bare.widest === 0, `${drift} units apart`);
      }
      check('...pushed well past it goes through, and a small push on a straight is untouched',
        through > 130 && Math.abs(nudge - nudgeLoose) < 0.5,
        `${through.toFixed(0)}° at a 150° push; ${nudge.toFixed(1)}° against ${nudgeLoose.toFixed(1)}° at an 18° push`);
    }
    // Off the arch: on the gas straight over an arched bridge the taxi hops over the crest, with a
    // drift kick in hand it flies Big Air into the street past the far bank, and crossing the deck at
    // a slant it does neither.
    {
      const banks = riverBanks();
      let archI = -1;
      for (let i = 0; i <= GRID_I && archI < 0; i++) {
        if (Number.isFinite(deckHeightAt(lineX(i), (banks.z0 + banks.z1) / 2).toCrest)) archI = i;
      }
      const lands = [];
      traffic.onTaxiLand((e) => lands.push(e));
      const crestZ = (banks.z0 + banks.z1) / 2;
      const fly = ({ kick = false, slant = 0, bigAir = 1, rocket = false, v = boostCruise(), loco = true } = {}) => {
        const yaw0 = -Math.PI / 2 + slant;
        // Held on the heading it started on, so neither the magnet nor lane assist squares it up.
        const hold = () => { const sv = toScreen(Math.cos(yaw0), -Math.sin(yaw0)); return { dx: sv.x * 3, dy: sv.y * 3, len: 3 }; };
        const fa = createFreeDrive({ taxi, toScreen, live: () => true, stick: hold, net,
          locoSpeed: () => boostCruise(), locoHeld: () => loco, gasHeld: () => true, ...(rocket && { gear: () => gearFor({ engine: 1, jet: 1 }) }) });
        fa.tune.turnDetent = 0;
        fa.tune.laneAssist = 0;
        fa.tune.bigAir = bigAir;
        // The push read exactly as drawn, so the heading held is the heading meant.
        fa.tune.stickCorrect = 1;
        fa.tune.magnetOnStick = 0;
        fa.update(STEP);
        // Heading south (+z, yaw −π/2) over the bridge, aimed at the crest from 18 units out.
        fa.place(lineX(archI) + 2 - Math.cos(yaw0) * 18, crestZ - (-Math.sin(yaw0)) * 18, yaw0);
        taxi.v = v;
        taxi.stalled = false;
        taxi.braking = false;
        if (kick) fa.kick(1.5, boostCruise() * 1.4);
        lands.length = 0;
        let top = 0;
        let big = false;
        // The barrel roll: the lowest the body's own up gets, where it is as the wheels meet the road, and
        // how near the road the turning body comes (the drawn shell's corners, sills to roof).
        let minUp = 1;
        let landUp = 1;
        let clear = Infinity;
        const wind = createAirTrails(new THREE.Scene());
        let windiest = 0;
        for (let t = 0; t < 3 && !lands.length; t += STEP) {
          fa.update(STEP);
          traffic.update(STEP);
          top = Math.max(top, airborneHeight(taxi));
          big ||= taxi.hopBig === true;
          const { quaternion, position } = traffic.taxiGroup;
          const upY = (vx, vy, vz) => new THREE.Vector3(vx, vy, vz).applyQuaternion(quaternion).y;
          landUp = upY(0, 1, 0);
          minUp = Math.min(minUp, landUp);
          if (landUp < 0.7) {
            for (const sx of [-2, 2]) {
              for (const sy of [0.2, 1.9]) {
                for (const sz of [-1.18, 1.18]) {
                  clear = Math.min(clear, position.y + upY(sx, sy, sz) - deckHeightAt(position.x, position.z).y);
                }
              }
            }
          }
          wind.update(t, taxi);
          const alphas = wind.mesh.geometry.attributes.color;
          for (let k = 0; wind.mesh.visible && k < alphas.count; k++) windiest = Math.max(windiest, alphas.getW(k));
        }
        for (let t = 0; t < 0.2; t += STEP) { fa.update(STEP); traffic.update(STEP); }
        return { minUp, landUp, clear, windiest, top, big, land: lands[0], z: taxi.z, inside: fa.drivable(taxi.x, taxi.z) };
      };
      const hop = fly();
      const air = fly({ kick: true });
      const slant = fly({ slant: (25 * Math.PI) / 180 });
      const off = fly({ kick: true, bigAir: 0 });
      check('off the arch: on the gas the taxi hops the crest, and with a kick it flies Big Air past the far bank',
        archI >= 0 && hop.land && !hop.land.big && hop.top > 0.5 && hop.top < 3
        && air.land?.big && air.top > 9 && air.land.z > banks.z1 && air.inside,
        `hop ${hop.top.toFixed(1)} high, Big Air ${air.top.toFixed(1)} high landing at z ${air.land?.z.toFixed(1)} (far bank ${banks.z1.toFixed(1)})`);
      // The rocket engine (Tyler, 2026-12-29): Big Air on Loco alone, from a slow turn onto the bridge as from flat out,
      // and nothing on the plain gas.
      const rockets = [fly({ rocket: true }), fly({ rocket: true, v: 10 }), fly({ rocket: true, slant: (25 * Math.PI) / 180 })];
      const coast = fly({ rocket: true, loco: false });
      check('...with the rocket engine on Loco alone flies it, slow or fast, and the plain gas does not',
        rockets.every((r) => r.land?.big && r.top > 9 && r.land.z > banks.z1 && r.inside) && !coast.big && coast.top < 0.1,
        `${rockets.map((r) => `${r.top.toFixed(1)} high to z ${r.land?.z.toFixed(1)}`).join(', ')}; gas ${coast.top.toFixed(1)}`);
      check('...barrel-rolling clear of the road on the way and down on its wheels, where the hop stays level',
        air.minUp < -0.95 && air.landUp > 0.9 && air.clear > 0.1 && hop.minUp > 0.7,
        `lowest up ${air.minUp.toFixed(2)}, ${air.landUp.toFixed(2)} at touchdown, ${air.clear.toFixed(2)} clear; hop ${hop.minUp.toFixed(2)}`);
      check('...with the wind off its back corners, and none off the hop',
        air.windiest > 0.3 && hop.windiest === 0, `alpha ${air.windiest.toFixed(2)}, hop ${hop.windiest.toFixed(2)}`);
      // The reel plays a run's best jump at the end of it, however many came after: its wind has to be there
      // still, and one no clip has kept is let go.
      {
        const car = { x: 0, z: 0, yaw: 0, hopFrom: 0, hopBig: true, travelled: 0, shownLift: 6 };
        const flown = (keeps) => {
          const wind = createAirTrails(new THREE.Scene(), { keeps });
          let t = 0;
          for (let flight = 0; flight < 30; flight++) {
            for (car.hopFrom = 0; t < flight * 3 + 1; t += STEP) { car.x += 0.5; car.travelled = 14; wind.update(t, car); }
            for (car.hopFrom = null; t < flight * 3 + 3; t += STEP) wind.update(t, car);
          }
          return (at) => { wind.draw(at); return wind.mesh.visible; };
        };
        const kept = flown(() => [{ from: 3, to: 4 }]);
        const none = flown(() => []);
        check('...which the reel can still draw thirty flights on, for a flight it kept a clip of, and only that one',
          kept(3.9) && !kept(0.9) && kept(87.9) && !none(3.9), `kept ${kept(3.9)}, unkept ${kept(0.9)}, last ${kept(87.9)}`);
      }
      check('...across the deck at a slant, or under ?freeair=classic, it does neither',
        !slant.land && slant.top === 0 && !off.land && off.top === 0,
        `slant ${slant.top.toFixed(1)}, classic ${off.top.toFixed(1)}`);
    }
    // A handbrake drift round the corner onto an arch flies Big Air. Held into the deck, the slide
    // pays at the launch (`ARCH_ALIGN_SLIDE`); before #912 it hopped nothing, reaching the crest
    // still drifting with the thumb on the brake (Tyler: "drift combo isn't trigger big air when
    // doing it over a bridge"). Turned in late, the slide swings wide onto the bridge's end post,
    // and a wall ends a drift unpaid: that counts too (`wallSlideAt`); before it, a flat hop (Tyler,
    // after #912: "Even when drifting over a bridge I get the boost flames just no air").
    {
      const banks = riverBanks();
      let archI = -1;
      for (let i = 0; i <= GRID_I && archI < 0; i++) {
        if (Number.isFinite(deckHeightAt(lineX(i), (banks.z0 + banks.z1) / 2).toCrest)) archI = i;
      }
      let jz = -Infinity;
      for (let j = 0; j <= GRID_J; j++) if (lineZ(j) < banks.z0 && lineZ(j) > jz) jz = lineZ(j);
      const lands = [];
      traffic.onTaxiLand((e) => lands.push(e));
      // Westbound on the north bank's street, turning south onto the arch `turnAt` units short of
      // it, the brake held `hold` seconds from the turn.
      const corner = (turnAt, hold, pedal = 'loco') => {
        let want = Math.PI;
        let braking = false;
        const aim = () => { const sv = toScreen(Math.cos(want), -Math.sin(want)); return { dx: sv.x * 40, dy: sv.y * 40, len: 40 }; };
        const fs = createFreeDrive({ taxi, toScreen, live: () => true, stick: aim, net,
          locoSpeed: () => boostCruise(), locoHeld: () => !braking && (pedal === 'loco' || brakeAt == null), gasHeld: () => !braking });
        let brakeAt = null;
        fs.update(STEP);
        fs.place(lineX(archI) + 30, jz - 2, Math.PI);
        taxi.v = boostCruise();
        taxi.stalled = false;
        taxi.braking = false;
        // `place` lands on the next update, so the corner below is measured from where it put the car.
        fs.update(STEP);
        let big = false;
        lands.length = 0;
        const drifts0 = taxi.drifts ?? 0;
        for (let t = 0; t < 5 && !lands.length; t += STEP) {
          if (want === Math.PI && taxi.x - lineX(archI) < turnAt) { want = -Math.PI / 2; brakeAt = t; }
          braking = brakeAt != null && t < brakeAt + hold;
          taxi.braking = braking;
          fs.update(STEP);
          traffic.update(STEP);
          big ||= taxi.hopBig === true;
        }
        taxi.braking = false;
        return { ok: lands[0]?.big && big && (taxi.drifts ?? 0) > drifts0,
          says: `${lands.length ? (lands[0].big ? 'big' : 'hop') : 'never'}, drifts +${(taxi.drifts ?? 0) - drifts0}` };
      };
      const held = corner(10, 1);
      // 7 units and 0.7s held is what lands on the post now the handbrake stays loose while it is
      // held: the post ends the slide at (-37.4, 3.8). The old 6 and 0.5 let go first and kicked,
      // and the loose slide then ran wide of the mouth onto the river wall, which is a miss.
      const scraped = corner(7, 0.7);
      check('a handbrake drift held round the corner onto an arch flies Big Air, and pays its kick',
        held.ok, held.says);
      check('...and so does one turned in late that the bridge\'s end post ends',
        scraped.ok, scraped.says);
      // Let go before the launch, the kick flies on whichever pedal paid it; it needed Loco until
      // 2026-12-26. A short press is a drift and a dab is not (`DRIFT_HOLD_MIN`).
      const quick = [corner(8, 0.3, 'gas'), corner(8, 0.15, 'gas'), corner(8, 0.15)];
      const dab = [corner(8, 0.08, 'gas'), corner(8, 0.08)];
      check('...and so does a quick one let go onto the gas or Loco, but not a dab of the brake',
        quick.every((r) => r.ok) && dab.every((r) => !r.ok && r.says.endsWith('+0')),
        [...quick, ...dab].map((r) => r.says).join(' | '));
    }
    // The drawbridge: its arms down are a wall the taxi stops at; with the leaves rising through the
    // jump window and the taxi on the gas it is Mega Air over the gap; open, it is a road.
    {
      const db = createDrawbridge(new THREE.Scene(), makeRng(5));
      const lands = [];
      traffic.onTaxiLand((e) => lands.push(e));
      setBridgeStunt(db?.stunt ?? null);
      const cross = ({ phase, lift = 0, gas = true, gate = 1, smash = 1, barrier = 1, kick = 0, from = 16, v = null }) => {
        db.state.phase = phase;
        db.state.lift = lift;
        db.state.barrier = barrier;
        db.state.knocked = [-1, -1];
        db.state.broken = [false, false];
        const fb = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => null, net,
          locoSpeed: () => boostCruise(), locoHeld: () => gas, gasHeld: () => true, drawbridge: () => db });
        fb.tune.turnDetent = 0;
        fb.tune.bridgeGate = gate;
        fb.tune.bridgeSmash = smash;
        fb.update(STEP);
        fb.place(db.arms.cx + 2, db.arms.z0 - from, -Math.PI / 2);
        taxi.v = gas ? boostCruise() : SPEED;
        taxi.stalled = false;
        taxi.braking = false;
        if (v != null) { fb.update(1e-6); taxi.v = v; }
        if (kick) { fb.update(STEP); fb.kick(kick, v ?? boostCruise() * 1.4); }
        lands.length = 0;
        let mega = false;
        let top = 0;
        let minUp = 1;
        for (let t = 0; t < 3.5 && !lands.length; t += STEP) {
          fb.update(STEP);
          traffic.update(STEP);
          mega ||= taxi.hopKind === 'bridge';
          top = Math.max(top, airborneHeight(taxi));
          minUp = Math.min(minUp, new THREE.Vector3(0, 1, 0).applyQuaternion(traffic.taxiGroup.quaternion).y);
        }
        for (let t = 0; t < 0.3; t += STEP) { fb.update(STEP); traffic.update(STEP); }
        const hit = [0, 1].map((k) => db.state.knocked[k] >= 0 || db.state.broken[k]);
        return { z: taxi.z, mega, inside: fb.drivable(taxi.x, taxi.z), land: lands[0], top, minUp, knocked: hit[0], both: hit[0] && hit[1] };
      };
      if (!db) check('the drawbridge builds headless', false);
      else {
        const up = cross({ phase: 'up', lift: 1 });
        const jump = cross({ phase: 'lifting', lift: 0.3 });
        const coast = cross({ phase: 'lifting', lift: 0.3, gas: false });
        const open = cross({ phase: 'open' });
        const classic = cross({ phase: 'up', lift: 1, gate: 0 });
        // Smashing the arms (`bridgeSmash`): coming down at 21° is Mega Air too, and so is lifting at
        // 4° (under the rails' 8°); flat with the arms down it smashes both and drives across; past
        // 45° it is still the wall; and under `?bridgesmash=classic` the lowering leaf is a wall.
        const falling = cross({ phase: 'lowering', lift: 0.3 });
        const early = cross({ phase: 'lifting', lift: 4 / 70 });
        const flat = cross({ phase: 'closing', lift: 0, barrier: 1 });
        const steep = cross({ phase: 'lowering', lift: 50 / 70 });
        const oldFalling = cross({ phase: 'lowering', lift: 0.3, smash: 0 });
        check('drawbridge: arms down stop the taxi at them, and off the gas in the jump window too',
          up.z < db.arms.z0 && !up.mega && coast.z < db.arms.z0 && !coast.mega,
          `stopped at z ${up.z.toFixed(1)} and ${coast.z.toFixed(1)} against arms at ${db.arms.z0.toFixed(1)}`);
        check('...on the gas with the leaves rising it is Mega Air, landing past the far bank with the arm knocked',
          jump.mega && jump.land?.big && jump.land.kind === 'bridge' && jump.land.z > db.arms.z1 && jump.knocked,
          `landed at z ${jump.land?.z.toFixed(1)} (far arm ${db.arms.z1.toFixed(1)})`);
        const kicked = cross({ phase: 'lifting', lift: 0.3, gas: false, kick: 0.6 });
        check('...and on the plain gas with a drift kick in hand too', kicked.mega && kicked.land?.big && kicked.land.z > db.arms.z1,
          `landed at z ${kicked.land?.z.toFixed(1)}`);
        check('...the leaves coming down below 45° are Mega Air as well',
          falling.mega && falling.land?.big && falling.land?.z > db.arms.z1 && falling.knocked,
          `falling landed ${falling.land?.z.toFixed(1)}`);
        // ...but 4° into the lift is a leaf that has barely moved (sim/traffic.js `megaRamp`): up it
        // and off the tip in a hop with no flip and no Mega Air, down short of the far arm, and on
        // through that one too.
        check('...the start of the lift is a hop, not Mega Air, and it goes on through the far arm',
          early.mega && early.land && !early.land.big && early.z > db.arms.z1 && early.both,
          `early landed ${early.land?.z.toFixed(1)} big ${early.land?.big}, reached ${early.z.toFixed(1)}, both arms ${early.both}`);
        check('...flat with the arms down, it smashes through both arms and drives across',
          !flat.mega && flat.z > db.arms.z1 && flat.both, `reached z ${flat.z.toFixed(1)}, both knocked ${flat.both}`);
        // On the physics (`planJump`): the taxi's own speed and the leaf's own angle say how far and
        // how high, one at a time, and it keeps its wheels down (Tyler, 2026-12-26).
        const lift = (d) => d / 70;
        const at = (d, v) => cross({ phase: 'lowering', lift: lift(d), from: 4.9, kick: 0.6, v });
        const speeds = [31, 34, 37.6].map((v) => at(25, v));
        const angles = [10, 18, 26].map((d) => at(d, 34));
        // By 0.8, not 1: the 31 to 34 u/s step is worth 0.9 to 1.0 of height, depending on where in a frame
        // the taxi reaches the lip.
        const rises = (rows, f) => rows.every((r, k) => k === 0 || f(r) > f(rows[k - 1]) + 0.8);
        const says = (rows) => rows.map((r) => `${r.top.toFixed(1)} up, down ${(r.land?.z - db.span.z1).toFixed(1)} past the bank`).join('; ');
        check('a drawbridge jump goes further and higher the faster the taxi',
          rises(speeds, (r) => r.land.z) && rises(speeds, (r) => r.top), says(speeds));
        check('...and the steeper the leaf', rises(angles, (r) => r.land.z) && rises(angles, (r) => r.top), says(angles));
        check('...with no flip and no roll', [...speeds, ...angles].every((r) => r.minUp > 0.6),
          `lowest up ${Math.min(...[...speeds, ...angles].map((r) => r.minUp)).toFixed(2)}`);
        // The ground runs out at the coast: a jump that would clear it comes down on the last of it, as
        // high as it was going to go.
        const far = at(44, 60);
        const free = planJump(60, (44 * Math.PI) / 180, 5);
        check('...but never off the edge of the map',
          far.land && far.inside && far.land.z < db.span.z0 + free.len - 5 && far.top > free.apex * 0.8,
          `down at z ${far.land?.z.toFixed(1)}, where the free flight is ${free.len.toFixed(1)} long off the lip, ${far.top.toFixed(1)} up`);
        const p = planJump(30, 0.4, 3);
        check('...one gravity: the flight time, length and touchdown speed agree',
          Math.abs(p.y0 + p.vy * p.t - (JUMP_G / 2) * p.t ** 2) < 1e-9 && Math.abs(p.len - p.vx * p.t) < 1e-9, `t ${p.t.toFixed(2)}`);
        const pull = { top: 24, pull: 24 };
        check('...and the arms only give to a taxi that will clear the gap',
          clearsGap(24, 3, 0.7, 7.6, pull) && !clearsGap(8.5, 0.5, 0.9, 7.6, { top: 9, pull: 6 }), '');
        setBridgeAir('classic');
        const old = [31, 37.6].map((v) => at(18, v));
        setBridgeAir();
        check('...and ?bridgeair=classic is the assisted flight, flip and all',
          old.every((r) => r.minUp < -0.9 && r.top > 10), says(old));
        check('...past 45°, and under ?bridgesmash=classic coming down, the arms are still the wall',
          !steep.mega && steep.z < db.arms.z0 && !oldFalling.mega && oldFalling.z < db.arms.z0,
          `steep ${steep.z.toFixed(1)}, classic ${oldFalling.z.toFixed(1)} against ${db.arms.z0.toFixed(1)}`);
        check('...and open, or under ?freebridge=classic, it is a road',
          open.z > db.arms.z1 && !open.mega && classic.z > db.arms.z1,
          `open reached z ${open.z.toFixed(1)}, classic ${classic.z.toFixed(1)}`);
      }
      // The corner pillars (Tyler, 2026-12-26: "adjust collision geo to smoothly ramp to the pillar corner"):
      // flat out along the river walk or the bridge's footway, hugging the railing, straight at a pillar,
      // the taxi is carried round it and keeps its speed.
      if (db) {
        const runs = [];
        const { span } = db;
        for (const v of [10, 17, 24]) {
          for (const off of [1.2, 1.8, 2.6]) {
            for (const [name, x, z, yaw, done] of [
              ...[1, -1].flatMap((sz) => [1, -1].map((sx) => [`walk ${sx} ${sz}`, span.cx + sx * 17,
                (sz > 0 ? span.z0 + 2.15 : span.z1 - 2.15) - sz * off, sx > 0 ? Math.PI : 0, (t) => (span.cx - t.x) * sx > 0])),
              ...[1, -1].flatMap((sz) => [1, -1].map((sx) => [`foot ${sx} ${sz}`, span.cx + sx * (span.outer - 0.2 - off),
                (span.z0 + span.z1) / 2 + sz, sz > 0 ? Math.PI / 2 : -Math.PI / 2,
                (t) => (sz > 0 ? t.z < span.z0 - 1 : t.z > span.z1 + 1)])),
            ]) {
              const push = headingToStick(yaw, toScreen);
              const fp = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => push, net, capsules: drawbridgeWalls(),
                locoSpeed: () => boostCruise(), locoHeld: () => v > 17, gasHeld: () => true });
              fp.tune.pilot = 0;
              fp.update(STEP);
              fp.place(x, z, yaw);
              Object.assign(taxi, { v, stalled: false, braking: false, stun: 0, freeWallHit: 0 });
              let low = Infinity;
              let made = false;
              for (let t = 0; t < 4 && !made; t += STEP) {
                fp.update(STEP);
                low = Math.min(low, taxi.v);
                made = done(taxi);
              }
              runs.push({ name, v, off, made, kept: low / v });
            }
          }
        }
        const worst = runs.reduce((a, b) => (b.kept < a.kept ? b : a));
        check('hugging the railing at a drawbridge pillar, the taxi is steered round it and keeps its speed',
          runs.every((r) => r.made && r.kept > 0.75),
          `${runs.filter((r) => r.made).length}/${runs.length} past, worst ${worst.name} at ${worst.v} off ${worst.off}: ${(worst.kept * 100).toFixed(0)}% kept`);
      }
      // A free taxi stopped on the deck holds the cycle in `clearing`, as any car does: the leaf never
      // lifts out from under it.
      if (db) {
        const fs = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => null, net,
          locoSpeed: () => boostCruise(), locoHeld: () => false, drawbridge: () => db });
        fs.update(STEP);
        fs.place(db.arms.cx + 2, (db.span.z0 + db.span.z1) / 2, -Math.PI / 2);
        taxi.v = 0;
        taxi.braking = true;
        db.state.phase = 'open';
        db.state.lift = 0;
        db.request();
        for (let t = 0; t < 1; t += STEP) { fs.update(STEP); traffic.update(STEP); db.update(STEP, traffic.cars); }
        check('...and a taxi stopped on the deck holds the lift in clearing', db.state.phase === 'clearing',
          `phase ${db.state.phase}, taxi lane ${taxi.lane?.id} against ${db.laneIds.join('/')}`);
        db.release();
        taxi.braking = false;
      }
      setBridgeStunt(null);
    }
    // Brake to reverse: the brake held on a stopped car with the stick pulled back backs it up once
    // `reverseDelay` has run; the brake alone does not (`reverseStick`); letting go rolls it to a
    // stop; and backing up the stick aims the tail.
    {
      let stickPush = null;
      const rv = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
        locoSpeed: () => boostCruise(), locoHeld: () => false });
      // On the gas pedal, so letting go rolls to a stop; and with the hold the first cut had (the
      // shipped `reverseDelay` is 0, which backs at once), so the hold itself is still tested.
      rv.tune.gasPedal = 1;
      rv.tune.reverseDelay = 0.3;
      rv.update(STEP);
      rv.place(lineX(1) + 2, lineZ(GRID_J) - 40, Math.PI / 2);
      taxi.v = 0;
      taxi.stalled = false;
      taxi.braking = true;
      for (let t = 0; t < 1.5; t += STEP) rv.update(STEP);
      const alone = taxi.v;
      // Pulled back: due south, behind the nose.
      const south = toScreen(0, 1);
      stickPush = { dx: south.x * 30, dy: south.y * 30, len: 30 };
      for (let t = 0; t < 0.2; t += STEP) rv.update(STEP);
      const early = taxi.v;
      // Read after an update: `place` moves the model, and `taxi.z` follows on its next frame.
      const z0 = taxi.z;
      for (let t = 0; t < 1.5; t += STEP) rv.update(STEP);
      const backing = taxi.v;
      const backed = taxi.z - z0;
      taxi.braking = false;
      stickPush = null;
      for (let t = 0; t < 3; t += STEP) rv.update(STEP);
      const after = taxi.v;
      check('the brake alone, held at a stop, does not back it up', alone === 0, `v ${alone.toFixed(2)} after 1.5s`);
      check('brake held at a stop with the stick back: nothing for the first moment, then it backs up',
        early === 0 && Math.abs(backing + FREE_TUNING.reverseSpeed) < 0.05 && backed > 2,
        `v ${early.toFixed(2)} at 0.2s, ${backing.toFixed(2)} at 1.7s, ${backed.toFixed(1)} units backed (south)`);
      check('...and letting go of the brake rolls it to a stop', after === 0, `v ${after.toFixed(2)}`);
      // Backing up with the stick pushed east: the tail swings east, the nose round to the west. East
      // is square off a north nose, not behind it, so it sets off pulled back to the south-east. The
      // stick read exactly as drawn (`stickCorrect` 1), so the push is the ground direction it names;
      // under the shipped 0 a screen push that is drawn due east reads a few degrees north of it.
      rv.tune.stickCorrect = 1;
      taxi.braking = true;
      rv.place(lineX(1) + 2, lineZ(GRID_J) - 40, Math.PI / 2);
      taxi.v = 0;
      const se = toScreen(1, 1);
      stickPush = { dx: se.x * 4, dy: se.y * 4, len: Math.hypot(se.x, se.y) * 4 };
      for (let t = 0; t < 0.6; t += STEP) rv.update(STEP);
      const east = toScreen(1, 0);
      stickPush = { dx: east.x * 4, dy: east.y * 4, len: Math.hypot(east.x, east.y) * 4 };
      for (let t = 0; t < 2.4; t += STEP) rv.update(STEP);
      stickPush = null;
      taxi.braking = false;
      const noseOff = Math.abs(Math.atan2(Math.sin(taxi.yaw - Math.PI), Math.cos(taxi.yaw - Math.PI)));
      check('...and backing up, the stick aims the tail', noseOff < 0.3 && taxi.v < 0,
        `nose ${((taxi.yaw * 180) / Math.PI).toFixed(0)}° (west is 180°), v ${taxi.v.toFixed(2)}`);
      for (let t = 0; t < 3; t += STEP) rv.update(STEP);
      // Tyler, 2026-12-03: "it effectively feels like the taxi turns the opposite direction the
      // joystick is pushing". Braking a moving car to a stop with the stick swung round behind it
      // (into a sharp corner) stops and holds; it does not drop into reverse and swing the nose away
      // from the thumb on the frame it stops (shipped `reverseDelay` 0).
      rv.tune.reverseDelay = 0;
      rv.place(lineX(1) + 2, lineZ(GRID_J) - 40, Math.PI / 2);
      for (let t = 0; t < 0.1; t += STEP) rv.update(STEP);
      taxi.v = 6;
      rv.update(STEP);
      taxi.braking = true;
      const sw = toScreen(-1, 1);
      stickPush = { dx: sw.x * 30, dy: sw.y * 30, len: Math.hypot(sw.x, sw.y) * 30 };
      for (let t = 0; t < 1.5; t += STEP) rv.update(STEP);
      const heldStop = taxi.v;
      // ...and a fresh press of the brake at the stop, stick still back, does back it up.
      taxi.braking = false;
      rv.update(STEP);
      taxi.braking = true;
      for (let t = 0; t < 1; t += STEP) rv.update(STEP);
      const freshBack = taxi.v;
      check('braked to a stop with the stick behind, it holds rather than reversing (nose not swung off the stick)',
        heldStop === 0 && freshBack < -1, `v ${heldStop.toFixed(2)} held, ${freshBack.toFixed(2)} after a fresh press`);
      // On the gas out of a reverse, the stick steers the nose while the car is still rolling back:
      // pushed east off a north nose, the nose comes round east, not west.
      let gasDown = false;
      const gv = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
        locoSpeed: () => boostCruise(), locoHeld: () => false, gasHeld: () => gasDown });
      gv.tune.gasPedal = 1;
      gv.tune.stickCorrect = 1;
      gv.update(STEP);
      gv.place(lineX(1) + 2, lineZ(GRID_J) - 40, Math.PI / 2);
      taxi.braking = false;
      taxi.v = -FREE_TUNING.reverseSpeed;
      gv.update(STEP);
      taxi.v = -FREE_TUNING.reverseSpeed;
      const yaw0 = taxi.yaw;
      gasDown = true;
      const ea = toScreen(1, 0);
      stickPush = { dx: ea.x * 30, dy: ea.y * 30, len: Math.hypot(ea.x, ea.y) * 30 };
      let firstSwing = 0;
      for (let t = 0; t < 0.25; t += STEP) {
        gv.update(STEP);
        if (!firstSwing && Math.abs(taxi.yaw - yaw0) > 1e-3) firstSwing = Math.sign(taxi.yaw - yaw0);
      }
      gasDown = false;
      stickPush = null;
      taxi.v = 0;
      for (let t = 0; t < 1; t += STEP) gv.update(STEP);
      check('on the gas out of a reverse, the stick steers the nose the way it points (east = clockwise)',
        firstSwing === -1, `first swing ${firstSwing > 0 ? 'anticlockwise (west)' : firstSwing < 0 ? 'clockwise (east)' : 'none'}`);
    }
    // Lane assist: hands off, a car on a street but off its lane is drawn into the lane without
    // weaving — with the street magnet off (Tyler's own settings: magnet 0°, magnet pull 0), and
    // from a heading drifting off the street. And a deliberate turn passes through it.
    // Down a street that bridges the river: four seconds at Loco runs ~90 units, past the river row,
    // and on `CITY=big` line 1 has no bridge, so the car ran into the embankment at the dead end and
    // the test read that as lane assist letting go. And one with no bent street on it: the map's line 1 is swept
    // at its south end and line 4 has the Y, which leaves the drawbridge's.
    {
      const LX = lineX(bridgeLines().find((i) => straightDown(i)));
      const laneOf = (rk) => rk.debug.keep;
      const drive = ({ keep = true, yaw0 = Math.PI / 2, x0 = LX - 1, stickPush = null, seconds = 4, magnet = true } = {}) => {
        const rk = createFreeDrive({ taxi, toScreen, live: () => true, stick: () => stickPush, net,
          locoSpeed: () => boostCruise(), locoHeld: () => true });
        rk.tune.laneAssist = keep ? FREE_TUNING.laneAssist : 0;
        if (!magnet) { rk.tune.assistDeg = 0; rk.tune.settle = 0; }
        rk.update(STEP);
        rk.place(x0, lineZ(GRID_J) - 4, yaw0);
        taxi.v = SPEED;
        taxi.stalled = false;
        rk.update(STEP);
        const before = Math.abs(laneOf(rk)?.lat ?? NaN);
        let side = 0;
        let worst = 0;
        let lastLat = laneOf(rk)?.lat ?? 0;
        for (let t = 0; t < seconds; t += STEP) {
          rk.update(STEP);
          const k = laneOf(rk);
          if (k) {
            // Overshoot: how far past the centre it swung, on the far side from where it started.
            if (Math.sign(k.lat) !== Math.sign(lastLat) && lastLat !== 0) side = Math.sign(k.lat);
            if (side && Math.sign(k.lat) === side) worst = Math.max(worst, Math.abs(k.lat));
          }
        }
        const k = laneOf(rk);
        return { before, after: k ? Math.abs(k.lat) : Infinity, overshoot: worst, x: taxi.x - LX, drivable: rk.drivable(taxi.x, taxi.z), yaw: taxi.yaw };
      };
      const on = drive();
      check('lane assist, hands off: an off-centre car is drawn into its lane', on.after < 0.15,
        `${on.before.toFixed(2)} → ${on.after.toFixed(2)} off the lane in 4s`);
      check('...without weaving', on.overshoot < 0.6, `${on.overshoot.toFixed(2)} past the centre at most`);
      const bare = drive({ magnet: false });
      check('...with the street magnet off', bare.after < 0.15, `${bare.before.toFixed(2)} → ${bare.after.toFixed(2)}`);
      const drifting = drive({ magnet: false, yaw0: Math.PI / 2 + 0.14, x0: LX + 2 });
      const loose = drive({ magnet: false, keep: false, yaw0: Math.PI / 2 + 0.14, x0: LX + 2, seconds: 2 });
      check('...and a heading drifting 8° off the street is caught before the kerb', drifting.after < 0.3 && drifting.drivable,
        `${drifting.after.toFixed(2)} off the lane after 4s (without it: ${loose.x.toFixed(1)} off the street's centreline in 2s)`);
      // A held push 40° off the street, which is outside the window: the car goes where it is told.
      const deg = Math.PI / 180;
      const want = Math.PI / 2 + 40 * deg;
      const s2 = toScreen(Math.cos(want), -Math.sin(want));
      const turned = drive({ stickPush: { dx: s2.x * 3, dy: s2.y * 3, len: Math.hypot(s2.x, s2.y) * 3 }, x0: LX + 2, seconds: 0.8 });
      check('...and a deliberate turn passes through it', Math.abs(turned.yaw - want) < 8 * deg,
        `heading ${((turned.yaw * 180) / Math.PI).toFixed(0)}° for a push at ${((want * 180) / Math.PI).toFixed(0)}°`);
    }
    // The two turning circles: a full push turns the car on `turnTight` at town speed and on
    // `turnTop` flat out, so the swing is speed ÷ that circle.
    {
      const sp = createFreeDrive({ tune: { ...CRUISE(), turnSteer: 1 }, taxi, toScreen, live: () => true,
        stick: () => push, net, locoSpeed: () => boostCruise() });
      sp.update(STEP);
      const rateAt = (speed) => {
        sp.place(0, lineZ(0) + 30, 0);
        taxi.v = speed;
        taxi.boost = speed > SPEED;
        push = { dx: 34, dy: 0, len: 34 };
        // Let the swing build, then measure a steady stretch.
        for (let t = 0; t < 0.4; t += STEP) sp.update(STEP);
        const y0 = taxi.yaw;
        for (let t = 0; t < 0.2; t += STEP) sp.update(STEP);
        push = null;
        taxi.boost = false;
        return Math.abs(Math.atan2(Math.sin(taxi.yaw - y0), Math.cos(taxi.yaw - y0))) / 0.2;
      };
      const top = boostCruise();
      const topCircle = sp.tune.turnTop;
      const wide = rateAt(top);
      sp.tune.turnTop = 10;
      const sharp = rateAt(top);
      sp.tune.turnTop = topCircle;
      // Held at 2 u/s: in the cruise model the car would otherwise climb to cruise mid-measurement.
      sp.tune.accel = 0;
      const slow = rateAt(2);
      const circle = (rate, v) => v / rate;
      check('flat out the car turns on the top-speed circle, and a smaller one is sharper',
        Math.abs(circle(wide, top) - topCircle) < 0.15 * topCircle
          && Math.abs(circle(sharp, top) - 10) < 1.5,
        `circle ${circle(wide, top).toFixed(1)} at ${topCircle}, ${circle(sharp, top).toFixed(1)} at 10`);
      check('...and slow it turns on the tightest circle', Math.abs(circle(slow, 2) - FREE_TUNING.turnTight) < 0.4,
        `circle ${circle(slow, 2).toFixed(2)} at 2 u/s against ${FREE_TUNING.turnTight}`);
    }
    // The Drive panel's switches: Turn steering under the ¾ camera is the follow camera's, and
    // Invert mirrors it — a right push turns left.
    {
      const sw = createFreeDrive({ tune: CRUISE(), taxi, toScreen, live: () => true, stick: () => push, net });
      sw.tune.turnSteer = 1;
      sw.update(STEP);
      const turnOf = () => {
        sw.place(0, lineZ(0) + 30, 0.5);
        taxi.v = SPEED;
        push = { dx: 34, dy: 0, len: 34 };
        for (let t = 0; t < 0.3; t += STEP) sw.update(STEP);
        push = null;
        return Math.atan2(Math.sin(taxi.yaw - 0.5), Math.cos(taxi.yaw - 0.5));
      };
      const plain = turnOf();
      sw.tune.invertSteer = 1;
      const inverted = turnOf();
      check('¾ view Turn steering: a right push turns right', plain < -0.3, `${plain.toFixed(2)} rad`);
      check('...and inverted, a right push turns left', inverted > 0.3, `${inverted.toFixed(2)} rad`);
    }
    // A taxi let go of a staged trip (the opening's skip) and taken by free driving before the
    // traffic model has run: it has to come out on the lane it was released onto, not at the spot
    // it was staged on — which for the opening is inside the garage, behind a shut door.
    {
      let wheel = false;
      const rel = createFreeDrive({ tune: CRUISE(), taxi, toScreen, live: () => wheel, stick: () => null, net });
      const lane = net.lanes.find((l) => l.path && l.length > 12);
      const d = net.dirOfLane(lane);
      const node = net.nodeById.get(lane.to);
      stageCar(taxi, lineX(0) - 40, lineZ(0) - 40, 0);
      rel.update(STEP);
      const released = releaseCar(taxi, d, node.gi, node.gj, 6);
      wheel = true;
      rel.update(STEP);
      const on = taxi.lane.path.at(taxi.s);
      check('a taxi released from a staged trip is picked up on its lane, not where it was staged',
        released && Math.hypot(taxi.x - on.x, taxi.z - on.z) < 1,
        `${Math.hypot(taxi.x - on.x, taxi.z - on.z).toFixed(2)} units off the lane`);
      wheel = false;
      rel.update(STEP);
    }
    free.place(taxi.x, taxi.z, taxi.yaw);
  }

  // Handed back (a scripted trip takes the wheel): on a lane, in the model, and moving again.
  isLive = false;
  free.update(STEP);
  const handed = taxi.free === false && taxi.lane && taxi.s >= 0 && taxi.s <= taxi.lane.length;
  let moved = 0;
  for (let t = 0; t < 20; t += STEP) {
    const px = taxi.x; const pz = taxi.z;
    drive(() => null);
    moved += Math.hypot(taxi.x - px, taxi.z - pz);
  }
  check('handed back, the traffic model drives it on from a lane', handed && moved > 20, `${moved.toFixed(1)} units`);
  console.log(`free trips: mean ${(freeTime / Math.max(1, freeArrived)).toFixed(1)}s`);
}

// --- The game controller (src/game/gamepad.js) -------------------------------------------------
{
  check('pad: a resting stick says nothing', deadZone(0.1, -0.12) === null);
  const up = deadZone(0, -1);
  check('pad: full up is full length straight up', up && Math.abs(up.mag - 1) < 1e-9 && up.y < -0.99);
  const edge = deadZone(STICK_DEAD + 1e-6, 0);
  check('pad: the push grows from zero at the dead zone', edge && edge.mag < 1e-4);
  // Pad screen-up drives the same ground heading as the touch stick pushed up.
  const g = screenToGround(0, -1, toScreen);
  const back = toScreen(g.x, g.z);
  check('pad: stick up steers screen-up', back.y < 0 && Math.abs(back.x) < 1e-6 * Math.hypot(back.x, back.y) + 1e-6,
    `${back.x.toFixed(3)}, ${back.y.toFixed(3)}`);
  // A menu: Play over Settings over Credits in a column, a Board button off to the right of Play.
  const play = { el: 'play', x: 200, y: 300 };
  const settings = { el: 'settings', x: 200, y: 360 };
  const credits = { el: 'credits', x: 200, y: 420 };
  const board = { el: 'board', x: 330, y: 300 };
  const menu = [play, settings, credits, board];
  check('pad: down from Play is Settings', nearestInDirection(play, menu, [0, 1])?.el === 'settings');
  check('pad: right from Play is the button beside it', nearestInDirection(play, menu, [1, 0])?.el === 'board');
  check('pad: down from the side button lands in the column', nearestInDirection(board, menu, [0, 1])?.el === 'settings');
  check('pad: up from the top stays put', nearestInDirection(play, menu, [0, -1]) === null);
}

// --- Lane assist through a bent junction (`LANE_THROUGH`, game/freedrive.js) --------------------
{
  // Which way a road carries on. The map's Y is node 4,5: stem 5,5-4,5, arms 4,4-4,5 and 4,5-4,6.
  const net = cityNetwork();
  const lane = (id) => net.laneById.get(id);
  const out = (id) => throughTurn(net, lane(id))?.outLane ?? null;
  check('through: from one of the Y\'s arms the road carries on into the other', out('4,4-4,5:f') === '4,5-4,6:f' && out('4,5-4,6:r') === '4,4-4,5:r',
    `${out('4,4-4,5:f')}, ${out('4,5-4,6:r')}`);
  check('through: from the Y\'s stem it does not (both ways are a turn)', out('4,5-5,5:r') === null, `${out('4,5-5,5:r')}`);
  check('through: nor where an arm ends in a T at its cross street', out('4,5-4,6:f') === null, `${out('4,5-4,6:f')}`);
  const curved = (l) => l.path && l.path.kind !== 'line';
  const plain = net.lanes.filter((l) => l.path && !l.degenerate).filter((l) => {
    const n = net.nodeById.get(l.to);
    return !n.skewed && !n.inbound.some(curved) && !n.outbound.some(curved);
  });
  check('through: never at a plain T or crossroads', plain.every((l) => out(l.id) === null), `${plain.filter((l) => out(l.id)).length} of ${plain.length} lanes`);

  // Hands off down the Y's arm at Loco, from 2 units off the lane: through and onto the far arm.
  const { world, collider } = bareWorld(534780828);
  const vnet = world.net;
  check('through: from the V\'s arm the road carries on into its stem (the depot, 2026-12-24)',
    throughTurn(vnet, vnet.laneById.get('3,1-4,1:f'))?.outLane === '4,1-4,2:f');
  const withT = bendSummary(bendSweep({ world, collider }));
  const without = bendSummary(bendSweep({ world, collider, tune: { laneThrough: 0 } }));
  check('through: hands off, every Y and V continuation is driven to the far street, on its lane', withT.made === withT.runs && withT.latMax < 1,
    `${withT.made}/${withT.runs}, lane error worst ${withT.latMax.toFixed(2)}; without it ${without.made}`);
  check('through: ...touching no wall', withT.walls === 0, `${withT.walls}, against ${without.walls} without`);

  // Lane assist waits out a corner's slide (`LANE_SETTLE`): right-left-right at Loco with the stick
  // on the exit street, and the nose does not swing past that street to fetch the lane mid-slide.
  const zigzag = (tune) => {
    const car = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
    let want = 0;
    const rim = () => { const s = headingToStick(want, toScreen, FREE_TUNING.stickCorrect); return { dx: s.x * 34, dy: s.y * 34, len: 34 }; };
    const zig = createFreeDrive({ taxi: car, net: vnet, toScreen, live: () => true, stick: rim, gasHeld: () => true,
      locoHeld: () => true, locoSpeed: () => 24.2, tune: { ...FREE_TUNING, ...tune } });
    const lane = vnet.laneById.get('1,2-2,2:f');
    const from = lane.path.at(4);
    zig.update(1 / 60);
    zig.place(from.x, from.z, 0);
    car.v = 20;
    let worst = 0;
    let sign = 0;
    for (const [i, j, next] of [[2, 2, -Math.PI / 2], [2, 3, 0], [3, 3, -Math.PI / 2], [3, 4, 0]]) {
      const node = vnet.nodeById.get(`${i},${j}`);
      for (let k = 0; k < 150; k += 1) {
        const ahead = (node.x - car.x) * Math.cos(want) - (node.z - car.z) * Math.sin(want);
        if (ahead < 8) break;
        zig.update(1 / 60);
        const past = Math.atan2(Math.sin(car.yaw - want), Math.cos(car.yaw - want)) * sign;
        worst = Math.max(worst, past);
      }
      sign = Math.sign(next - want);
      want = next;
    }
    return (worst * 180) / Math.PI;
  };
  const settled = zigzag({});
  const midSlide = zigzag({ laneSettle: 0, keepHeld: 0 });
  check('lane assist: out of a right-left-right at Loco the nose stays on the street', settled < 8 && midSlide > settled + 8,
    `${settled.toFixed(1)}° past, ${midSlide.toFixed(1)}° with ?lanesettle=classic`);

  // A thumb that slides on after a turn is a new push (`PUSH_SETTLED`): the same push, thumb held or
  // lifted first, goes the same way. Held, it was read from the street before the turn, and spun the
  // car round or was ignored.
  const slidePush = (rel, { lift = false, tune = {} } = {}) => {
    const car = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
    let want = 0;
    const rim = () => { const s = want == null ? null : headingToStick(want, toScreen, FREE_TUNING.stickCorrect); return s && { dx: s.x * 34, dy: s.y * 34, len: 34 }; };
    const fd2 = createFreeDrive({ taxi: car, net: vnet, toScreen, live: () => true, stick: rim, gasHeld: () => true,
      locoHeld: () => false, tune: { ...FREE_TUNING, ...tune } });
    const lane = vnet.laneById.get('1,2-2,2:f');
    const node = vnet.nodeById.get('2,2');
    const from = lane.path.at(4);
    const run = (n) => { for (let k = 0; k < n; k += 1) fd2.update(1 / 60); };
    run(1);
    fd2.place(from.x, from.z, 0);
    car.v = 16;
    for (let k = 0; k < 120 && node.x - car.x > 6; k += 1) run(1);
    want = -Math.PI / 2;
    run(45);
    if (lift) { want = null; run(4); }
    want = -Math.PI / 2 + (rel * Math.PI) / 180;
    run(72);
    const swung = car.yaw + Math.PI / 2;
    return (Math.atan2(Math.sin(swung), Math.cos(swung)) * 180) / Math.PI;
  };
  for (const [rel, what] of [[-135, 'a wide push for the side street'], [-45, 'a push 45° off the street']]) {
    const heldThumb = slidePush(rel);
    const lifted = slidePush(rel, { lift: true });
    const old = slidePush(rel, { tune: { pushTurn: 0 } });
    const apart = (a) => Math.abs(Math.atan2(Math.sin(((a - lifted) * Math.PI) / 180), Math.cos(((a - lifted) * Math.PI) / 180))) * 180 / Math.PI;
    check(`push: ${what} after a turn goes the same way, thumb held or lifted`, apart(heldThumb) < 15 && apart(old) > 30,
      `held ${heldThumb.toFixed(0)}°, lifted ${lifted.toFixed(0)}°, held with ?pushturn=classic ${old.toFixed(0)}°`);
  }

  // One reading per push (`onePush`): a corner overshot onto a diagonal, then the thumb slid further round
  // the same way before the nose has settled on any street. Judged from the street before the corner, the
  // second push read as a side street of *that* one and the nose stopped up to 75° short of the thumb.
  // (687 such chains swept over the streets: 32 fixed, none worse. These three are out of those.)
  {
    const chain = ([start, x0, z0, first, second], tune) => {
      const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
      const at = (deg) => (deg * Math.PI) / 180;
      let aim = at(start);
      const drive = createFreeDrive({ taxi: c, toScreen, net: vnet, live: () => true,
        stick: () => { const s = headingToStick(aim, toScreen, FREE_TUNING.stickCorrect); return { dx: s.x * 34, dy: s.y * 34, len: 34 }; },
        gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
      drive.update(STEP);
      drive.place(x0, z0, aim);
      c.v = SPEED;
      let worst = 0;
      for (const [turn, secs] of [[0, 0.3], [first, 0.35], [second, 1.2]]) {
        aim = at(start + turn);
        for (let s = 0; s < secs; s += STEP) {
          drive.update(STEP);
          if (turn === second && s > 0.6) worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(c.yaw - aim), Math.cos(c.yaw - aim))) * 180 / Math.PI);
        }
      }
      return worst;
    };
    const chains = [[90, lineX(3) + 2, lineZ(1) + 9, 115, 155], [-90, lineX(1) - 2, lineZ(4) + 4, -115, -155], [0, lineX(3), lineZ(1) + 2, -115, -155]];
    const now = chains.map((k) => chain(k));
    const before = chains.map((k) => chain(k, { onePush: 0, keepHeld: 0 }));
    check('push: a thumb slid on past a corner takes the nose with it', now.every((d) => d < 10) && before.every((d) => d > 45),
      `${now.map((d) => d.toFixed(0)).join('/')}° off it, ${before.map((d) => d.toFixed(0)).join('/')}° with ?onepush=classic`);
  }

  // Tyler's screen recording, 2026-12-29: the thumb read off it frame by frame (seconds, degrees on screen
  // anticlockwise from right, pt from where it landed). Left round a curb, right for 0.2s, left again (`FLICK_TIME`).
  {
    const clip = [[0, 8, 48], [0.43, 11, 30], [0.5, 180, 6], [0.6, -160, 14], [0.77, -148, 12], [0.88, -100, 7], [0.96, -48, 9], [1, -12, 33],
      [1.06, -5, 48], [1.13, -3, 48], [1.23, -61, 22], [1.33, -112, 36], [1.6, -118, 49], [1.83, -119, 47]]
      .map(([at, deg, len]) => [at, Math.cos((deg * Math.PI) / 180) * len, -Math.sin((deg * Math.PI) / 180) * len]);
    const replay = ([x0, z0], tune) => {
      const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
      let vec = null;
      const drive = createFreeDrive({ taxi: c, toScreen, net: vnet, live: () => true, stick: () => (vec && vec.len >= 12 ? vec : null),
        gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
      drive.update(STEP);
      drive.place(x0, z0, Math.PI / 4);
      c.v = SPEED;
      let turned = 0;
      for (let s = 0, k = 0; s < 1.8; s += STEP) {
        while (k < clip.length - 2 && clip[k + 1][0] <= s) k += 1;
        const f = Math.min(1, (s - clip[k][0]) / (clip[k + 1][0] - clip[k][0]));
        vec = stickPush(clip[k][1] + (clip[k + 1][1] - clip[k][1]) * f, clip[k][2] + (clip[k + 1][2] - clip[k][2]) * f, STICK_FEEL);
        const was = c.yaw;
        drive.update(STEP);
        turned += Math.atan2(Math.sin(c.yaw - was), Math.cos(c.yaw - was)) * 180 / Math.PI;
      }
      return turned;
    };
    const spots = [[lineX(1) - 14, lineZ(3) + 14], [lineX(2) - 8, lineZ(1) + 8], [lineX(3) - 14, lineZ(4) + 14], [lineX(4) - 8, lineZ(4) + 8]];
    const now = spots.map((at) => replay(at));
    const before = spots.map((at) => replay(at, { flick: 0 }));
    check('push: left, a quick flick right, left again carries the left turn on', now.every((d) => d > 120) && before.every((d) => d < 0),
      `${now.map((d) => d.toFixed(0)).join('/')}° round to the left, ${before.map((d) => d.toFixed(0)).join('/')}° with ?flick=classic`);
  }

  // Tyler's screen recording, 2026-12-30, read the same way: right round the end of a block, then left for the
  // street by the garage, the thumb sliding on round the rim half way through the left (`ROLL_RIM`).
  {
    const clip = [
      [0, -142, 46], [0.07, -94, 46], [0.15, -74, 47], [0.23, -90, 48], [0.33, -102, 48], [0.47,
      -94, 48], [0.55, -74, 47], [0.67, -68, 48], [0.75, -68, 44], [0.78, -63, 35], [0.82, -59, 18],
      [0.83, -74, 5], [0.85, 153, 8], [0.88, 141, 22], [0.93, 137, 31], [0.98, 136, 48], [1.1, 134,
      48], [1.27, 136, 48], [1.4, 129, 48], [1.42, 126, 41], [1.43, 118, 20], [1.45, 111, 6], [1.47,
      -53, 7], [1.48, -55, 22], [1.5, -52, 35], [1.52, -49, 47], [1.63, -46, 48], [1.68, -35, 48],
      [1.72, -19, 48], [1.75, -3, 48], [1.78, 10, 48], [1.83, 29, 48], [1.85, 48, 48], [1.92, 50,
      30],
    ];
    const at = (s) => {
      let k = 0;
      while (k < clip.length - 2 && clip[k + 1][0] <= s) k += 1;
      const f = Math.min(1, (s - clip[k][0]) / (clip[k + 1][0] - clip[k][0]));
      const xy = ([, deg, len]) => [Math.cos((deg * Math.PI) / 180) * len, -Math.sin((deg * Math.PI) / 180) * len];
      const [a, b] = [xy(clip[k]), xy(clip[k + 1])];
      return stickPush(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, STICK_FEEL);
    };
    // How far the taxi swings back out of the left turn it is making.
    const replay = ([x0, z0, v0], tune) => {
      const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
      let vec = null;
      const drive = createFreeDrive({ taxi: c, toScreen, net: vnet, live: () => true, stick: () => (vec && vec.len >= 8 ? vec : null),
        gasHeld: () => true, locoHeld: () => true, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
      drive.update(STEP);
      drive.place(x0, z0, Math.PI / 2);
      c.v = v0;
      let left = 0;
      let most = 0;
      for (let s = 0; s < 1.92; s += STEP) {
        vec = at(s);
        const was = c.yaw;
        drive.update(STEP);
        if (s > 1.52) left += Math.atan2(Math.sin(c.yaw - was), Math.cos(c.yaw - was)) * 180 / Math.PI;
        most = Math.max(most, left);
      }
      return { left, back: most - left };
    };
    const starts = [[lineX(0) + 1, lineZ(4) + 13, 20], [lineX(0) - 1, lineZ(4) + 11, 16], [lineX(0) + 2, lineZ(5) + 13, 24]];
    const now = starts.map((k) => replay(k));
    const before = starts.map((k) => replay(k, { thumbRoll: 0 }));
    check('push: a thumb rolled on round the rim does not swing the taxi back', now.every((r) => r.back < 1 && r.left > 50) && before.every((r) => r.back > 5),
      `${now.map((r) => `${r.left.toFixed(0)}° left, ${r.back.toFixed(0)}° back`).join('; ')}; with ?thumbroll=classic ${before.map((r) => r.back.toFixed(0)).join('/')}° back`);
  }

  // A push takes the car back: picked up on the V's arm, then the stick swings the other way.
  const taxi = { x: 0, z: 0, yaw: 0, v: 0, travelled: 0 };
  let push = null;
  const fd = createFreeDrive({ taxi, net: vnet, toScreen, live: () => true, stick: () => push, gasHeld: () => true,
    locoHeld: () => false, tune: { ...FREE_TUNING } });
  const arm = vnet.laneById.get('3,1-4,1:f');
  const p = arm.path.at(arm.path.length - 12);
  const t = arm.path.tangentAt(arm.path.length - 12);
  fd.update(1 / 60);
  fd.place(p.x, p.z, Math.atan2(-t.z, t.x));
  taxi.v = 16;
  for (let k = 0; k < 10; k += 1) fd.update(1 / 60);
  const picked = fd.state().through?.id;
  const st = headingToStick(Math.atan2(-t.z, t.x) + 1.2, toScreen, FREE_TUNING.stickCorrect);
  push = { dx: st.x * 34, dy: st.y * 34, len: 34 };
  fd.update(1 / 60);
  check('through: picked up hands off on the V\'s arm, and let go the frame the stick is pushed', picked === '3,1-4,1:f' && fd.state().through === null,
    `picked ${picked}, then ${JSON.stringify(fd.state().through)}`);
  nativeLayout(NATIVE_CITY);
}

// --- WASD (src/game/keysteer.js) --------------------------------------------------------------
{
  // A heading the keys want reads back as itself through the stick, whatever the tilt correction.
  let worst = 0;
  for (const c of [0, 0.5, 1]) {
    for (let yaw = -Math.PI; yaw < Math.PI; yaw += 0.1) {
      const s = headingToStick(yaw, toScreen, c);
      const g = screenToGround(s.x, s.y, toScreen, c);
      worst = Math.max(worst, Math.abs(Math.atan2(Math.sin(Math.atan2(-g.z, g.x) - yaw), Math.cos(Math.atan2(-g.z, g.x) - yaw))));
    }
  }
  check('keys: a heading round-trips through the stick', worst < 1e-9, `${worst.toExponential(2)} rad`);
  // Left is +yaw, right is -yaw (freedrive.js), off the street axis nearest the nose.
  const Q = Math.PI / 2;
  const near = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 1e-9;
  check('keys: A from east is north-ish (+yaw)', near(turnHeading(0.2, 1), Q));
  check('keys: D from east is -yaw', near(turnHeading(-0.3, -1), -Q));
  check('keys: two lefts are a U-turn', near(turnHeading(turnHeading(0, 1), 1), Math.PI));
  // A tap asks for a nudge, a hold for the cross street, and never past it.
  check('keys: a tap asks for TAP_DEG', near(turnReach(0), (TAP_DEG * Math.PI) / 180));
  check('keys: held RAMP, the full quarter', near(turnReach(RAMP), Q) && near(turnReach(RAMP * 5), Q));
  check('keys: the reach grows while held', turnReach(RAMP / 2) > turnReach(0) && turnReach(RAMP / 2) < Q);
}

// --- The street race, steered ---------------------------------------------------------------------
// It used to plan the taxi a route, and a planned route takes the wheel: from the green the taxi drove
// itself and the stick was dead (Tyler, 2026-12-26). Raced here by a thumb: held at the line whatever
// the pedal does, never routed on the way there or back, and moved by the race's two cuts without the
// free body taking it back to where it was.
{
  let raced = 0;
  let routed = 0;
  let crept = 0;
  let snapped = 0;
  let decided = 0;
  let home = 0;
  let rockets = 0;
  const RACES = 4;
  for (let s = 0; s < 12 && raced < RACES; s++) {
    const t2 = createTraffic(makeRng(4200 + s), new THREE.Scene(), 24);
    const car = t2.taxi;
    t2.warmup(5);
    let held = false;
    let aim = null;
    let race = null;
    const free = createFreeDrive({
      taxi: car, toScreen, live: () => !car.pendingTarget && !race.holdsTaxi(),
      gasHeld: () => held, locoHeld: () => held,
      stick: () => {
        if (!aim) return null;
        const v = toScreen(aim.x - car.x, aim.z - car.z);
        const l = Math.hypot(v.x, v.y) || 1;
        return { dx: (v.x / l) * 30, dy: (v.y / l) * 30, len: 30 };
      },
    });
    race = createRace({
      rng: makeRng(4300 + s), scene: new THREE.Scene(), traffic: t2, steered: true, readyGate: false,
      loco: () => held,
      launch: { kick: () => { free.kick(0.5, boostCruise() * 1.3); car.v = boostCruise() * 1.3; } },
      routeTo: (target) => {
        if (race.state.phase !== 'finale') routed += 1;
        car.route = findRoute(planOrigin(car), target) ?? [];
        Object.assign(car, { routeConsumed: false, pendingTarget: target, parked: false });
        return true;
      },
      onEvent: (type) => {
        if (type === 'lined-up') race.countIn();
        if (type === 'home') home += 1;
        if (type === 'decided') decided += 1;
      },
    });
    const step = () => {
      car.braking = race.brakesTaxi();
      free.update(STEP);
      t2.update(STEP);
      race.update(STEP);
    };
    for (let k = 0; k < 60; k++) step();
    if (!race.summon() || !race.accept()) continue;
    step();
    // Under the black, between two frames, as the wipe lands it.
    if (!race.stage()) continue;
    raced += 1;
    const line = car.lane.path.at(car.s);
    // The thumb and the pedal are down from the "2", which is the rocket start and must not creep.
    let k = 0;
    for (; k < 60 * 20 && race.state.phase !== 'racing'; k++) {
      held = race.state.phase === 'countdown' && race.state.count <= 2;
      aim = { x: car.x, z: car.z + 10 };
      step();
      if (race.state.phase !== 'racing') crept = Math.max(crept, Math.hypot(car.x - line.x, car.z - line.z));
    }
    held = true;
    for (k = 0; k < 60 * 80 && race.state.phase === 'racing'; k++) {
      const goal = race.goal();
      const route = findRoute(planOrigin(car), goal);
      const next = intersectionCentre(car.i, car.j);
      aim = route?.length ? next : intersectionCentre(goal.i, goal.j);
      if (Math.hypot(car.x - next.x, car.z - next.z) < 7 && route?.length) {
        const [vx, vz] = [[1, 0], [0, 1], [-1, 0], [0, -1]][route[0]];
        aim = { x: car.x + vx * 10, z: car.z + vz * 10 };
      }
      held = car.v < 14;
      step();
    }
    rockets += race.state.rocketStarts;
    for (k = 0; k < 60 * 15 && race.state.phase === 'finale'; k++) {
      const cut = race.state.step === 'cut';
      if (cut) race.stageArrival();
      const put = cut && race.state.arrival ? car.lane.path.at(car.s) : null;
      step();
      if (put) snapped = Math.max(snapped, Math.hypot(car.x - put.x, car.z - put.z));
    }
  }
  check('race: steered, it plans the taxi no route', raced === RACES && routed === 0, `${raced} races, ${routed} routes`);
  check('race: held on the line until the green, pedal down or not', crept < 0.2, `${crept.toFixed(2)} units off it`);
  check('race: a press on the "2" is still a rocket start', rockets === raced, `${rockets}/${raced}`);
  check('race: raced by thumb, it comes home and is decided', home === raced && decided === raced, `${home} home, ${decided} decided of ${raced}`);
  check('race: the cut to the finish puts the taxi where it says', snapped < 1, `${snapped.toFixed(2)} units off`);
}

console.log(`steered trips: mean ${(total / Math.max(1, arrived)).toFixed(1)}s`);

// The river walk's corner (`CUT_FROM`): up the bank road, a push for a bridge before its junction opens.
if (SANDBAR) {
  // On the phone app's own city, whose walls are on file: this one's have no railing.
  nativeLayout(NATIVE_CITY);
  const { boxes, posts, capsules } = JSON.parse(readFileSync(new URL('../native/RocketRides/Data/game.json', import.meta.url), 'utf8'));
  const south = riverRoadKerbs().z1;
  const cut = (i, early, tune) => {
    const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
    let yaw = Math.PI;
    const drive = createFreeDrive({ taxi: c, toScreen, live: () => true, stick: () => { const h = headingToStick(yaw, toScreen, 0); const l = Math.hypot(h.x, h.y); return { dx: (h.x / l) * 48, dy: (h.y / l) * 48, len: 48 }; },
      boxes, posts, capsules, gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
    drive.update(STEP);
    const from = lineX(i) + halfRoadZ(i) + early;
    drive.place(from + 6, south + 0.7 + LANE, Math.PI);
    c.v = 16;
    let held = 0;
    let hit = 0;
    let s = 0;
    for (c.x = Infinity, c.z = south; s < 3 && c.z > 12; s += STEP) {
      if (c.x <= from) yaw = Math.PI / 2;
      drive.update(STEP);
      held += drive.debug.pilot?.hold ? 1 : 0;
      hit += c.freeContact ? 1 : 0;
    }
    return { held, hit, there: c.z <= 12 };
  };
  // And an ordinary corner, a building on it: over its pavement (Tyler, 2026-12-30: "We shouldn't be stuck to the road").
  const over = (into, out, tune) => {
    const lane = (id) => { const l = cityNetwork().laneById.get(id); const a = l.path.at(0); const b = l.path.at(l.length); return { a, b, yaw: Math.atan2(-(b.z - a.z), b.x - a.x) }; };
    const i = lane(into);
    const o = lane(out);
    const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
    let yaw = i.yaw;
    const drive = createFreeDrive({ taxi: c, toScreen, live: () => true, stick: () => { const h = headingToStick(yaw, toScreen, 0); const l = Math.hypot(h.x, h.y); return { dx: (h.x / l) * 48, dy: (h.y / l) * 48, len: 48 }; },
      boxes, posts, capsules, gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
    drive.update(STEP);
    drive.place(i.b.x - Math.cos(i.yaw) * 18, i.b.z + Math.sin(i.yaw) * 18, i.yaw);
    c.v = 16;
    let held = 0;
    let hit = 0;
    for (let k = 0; k < 120; k++) {
      if (k && (i.b.x - c.x) * Math.cos(i.yaw) - (i.b.z - c.z) * Math.sin(i.yaw) <= 12) yaw = o.yaw;
      drive.update(STEP);
      held += drive.debug.pilot?.hold ? 1 : 0;
      hit += c.freeContact ? 1 : 0;
    }
    return { held, hit, there: Math.abs(Math.atan2(Math.sin(c.yaw - o.yaw), Math.cos(c.yaw - o.yaw))) < 0.2 };
  };
  const corners = [['1,2-2,2:f', '2,2-2,3:f'], ['0,2-1,2:r', '0,1-0,2:r'], ['4,2-5,2:f', '5,2-5,3:f']].map(([a, b]) => [over(a, b), over(a, b, { bankCut: 0 })]);
  check('push: a city corner pushed for early is cut over its pavement', corners.every(([now, was]) => now.there && now.held <= 4 && now.hit === 0 && was.held > 20),
    `held ${corners.map(([now]) => now.held).join('/')} frames, ${corners.map(([, was]) => was.held).join('/')} with ?bankcut=classic; walls ${corners.map(([now]) => now.hit).join('/')}`);
  // The parked ramp truck (`RAMP_ASK`): turned onto off the ring road, the pilot goes up it, not round it.
  const [truck] = JSON.parse(readFileSync(new URL('../native/RocketRides/Data/game.json', import.meta.url), 'utf8')).rampTrucks;
  const jump = (early, tune) => {
    const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
    let yaw = -Math.PI / 2;
    const things = capsules.map((k) => ({ ...k }));
    const drive = createFreeDrive({ taxi: c, toScreen, live: () => true, stick: () => { const h = headingToStick(yaw, toScreen, 0); const l = Math.hypot(h.x, h.y); return { dx: (h.x / l) * 48, dy: (h.y / l) * 48, len: 48 }; },
      boxes, posts, capsules: things, ramps: [{ ...truck, capsule: things.find((k) => k.rig === 0) }], gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, ...tune } });
    drive.update(STEP);
    drive.place(56, truck.z - 14, yaw);
    c.v = 16;
    for (let k = 0; k < 150 && c.hopKind !== 'ramp'; k++) {
      if (k && truck.z - c.z <= early) yaw = Math.PI;
      drive.update(STEP);
    }
    return c.hopKind === 'ramp';
  };
  const jumps = [4, 5, 7, 9, 11].map((early) => [jump(early), jump(early, { rampPilot: 0 })]);
  check('push: turned onto the parked ramp truck, the pilot goes up it', jumps.every(([now]) => now) && !jumps.some(([, was]) => was), jumps.map((j) => j.map((b) => (b ? 'up' : 'round')).join(' from ')).join(', '));
  const tries = [1, 2, 4].flatMap((i) => [0, 6, 9].map((early) => [cut(i, early), cut(i, early, { bankCut: 0 })]));
  check('push: a bridge pushed for early is cut to over the river walk', tries.every(([now]) => now.there && now.held <= 8 && now.hit <= 3) && tries.some(([, was]) => was.held > 20),
    `held ${tries.map(([now]) => now.held).join('/')} frames, ${tries.map(([, was]) => was.held).join('/')} with ?bankcut=classic; walls ${tries.map(([now]) => now.hit).join('/')}`);
}

// A gentle flick round a slower car is a whole pass (`PASS_STILL`).
if (SANDBAR) {
  nativeLayout(NATIVE_CITY);
  const { boxes, posts, capsules } = JSON.parse(readFileSync(new URL('../native/RocketRides/Data/game.json', import.meta.url), 'utf8'));
  const z = lineZ(4) + 2.25;
  const pass = (thumb, tune = {}, gap = 15) => {
    const c = { x: 0, z: 0, yaw: 0, v: SPEED, travelled: 0 };
    const slow = { x: -53 + gap, z, yaw: 0, v: SPEED };
    let push = null;
    const drive = createFreeDrive({ taxi: c, toScreen, live: () => true, stick: () => push, boxes, posts, capsules, nearby: () => [slow],
      gasHeld: () => true, locoHeld: () => false, tune: { ...FREE_TUNING, bigAir: 0, ...tune } });
    drive.update(STEP);
    drive.place(-53, z, 0);
    c.v = 16;
    let room = Infinity;
    const path = [];
    for (let s = 0; s < 4; s += STEP) {
      const deg = thumb(s);
      const h = headingToStick((deg * Math.PI) / 180, toScreen, 0);
      const l = Math.hypot(h.x, h.y);
      push = { dx: (h.x / l) * 48, dy: (h.y / l) * 48, len: 48 };
      slow.x += slow.v * STEP;
      drive.update(STEP);
      if (Math.abs(c.x - slow.x) < 3.6) room = Math.min(room, Math.abs(c.z - slow.z) - 1.8);
      path.push(c.x, c.z);
    }
    return { by: c.x > slow.x + 4, room, off: Math.abs(c.z - z), path };
  };
  const flick = (deg, len) => (s) => (s > 0.3 && s < 0.3 + len ? deg : 0);
  const flicks = [[20, 0.1], [25, 0.2], [32, 0.3]].map(([deg, len]) => pass(flick(deg, len)));
  check('pass: a gentle flick goes round the car ahead and back into the lane', flicks.every((r) => r.by && r.room > 0 && r.off < 0.5),
    flicks.map((r) => `${r.room.toFixed(2)} clear, ${r.off.toFixed(2)} off the lane`).join('; '));
  const same = (thumb, gap) => { const a = pass(thumb, {}, gap).path; const b = pass(thumb, { passAssist: 0 }, gap).path; return Math.max(...a.map((v, k) => Math.abs(v - b[k]))); };
  const turns = [45, 90, -90].map((deg) => same((s) => (s > 0.5 ? deg : 0), 12));
  check('pass: a real turn with a car ahead is steered as without it', Math.max(...turns) === 0, turns.join('/'));
  check('pass: nothing without the flick, nor without a car', same(() => 0, 15) === 0 && same(flick(25, 0.2), 200) === 0);
}

console.log(`${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
