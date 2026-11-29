/**
 * Headless checks for the passing lab — see docs/lab.md.
 *
 * The lab exists to be *looked at*, which makes it exactly the kind of thing that quietly stops
 * working: nothing else imports `src/lab/`, so a change to the road network, to `placeCar`, or to
 * the overtake's own gates could leave the page loading a road the taxi never passes anything on
 * and nobody would find out until they opened it.
 *
 * So this asserts the two things the page is for. First that the world is what it claims — one
 * straight road, no signals anywhere on it. Then that the scenario resolves: a taxi staged behind
 * a cruising leader with the button held actually pulls out into the oncoming lane, gets past, and
 * comes back, without clipping the car it went round.
 *
 *   node tools/lab.mjs
 */

import * as THREE from 'three';
import { makeRng } from '../src/util/rng.js';
import { setCityNetwork, cityNetwork } from '../src/city/roadnet.js';
import { createTraffic, placeCar, SPEED, MIN_GAP, laysPassRubber } from '../src/sim/traffic.js';
import { createCollisions, TAXI_HP, penetration } from '../src/sim/collisions.js';
import { DIR, dirSign, BLOCK, HALF_ROAD, LANE, ROAD_W } from '../src/city/grid.js';
import { LAB_PITCH as PITCH } from '../src/lab/labroad.js';
import { labNetwork, labRoadLength, labNodeX, labTreeBlocks, LAB_BLOCKS } from '../src/lab/labroad.js';

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const net = setCityNetwork(labNetwork(LAB_BLOCKS));

// --- The world --------------------------------------------------------------

check('road is one straight chain',
  net.nodes.length === LAB_BLOCKS + 1 && net.edges.length === LAB_BLOCKS
  && net.chains.length === 1,
  `${net.nodes.length} junctions, ${net.edges.length} roads, ${net.chains.length} chain`);

const signalised = net.nodes.filter((n) => n.signal).length;
check('no traffic lights anywhere', signalised === 0, `${signalised} signalised junctions`);

check('road is the length it says it is',
  Math.abs(labNodeX(LAB_BLOCKS) - labNodeX(0) - labRoadLength()) < 1e-9,
  `${labRoadLength()} units`);

// Both carriageways exist, on the right-hand side of their own travel direction, at the same lane
// offset the city uses. A lab whose lanes sat somewhere else would be measuring a different road.
const east = net.laneByGrid(DIR.PX, 3);
const west = net.laneByGrid(DIR.NX, 3);
check('two-way, right-hand traffic, city lane offset',
  Math.abs(east.path.at(0).z - LANE) < 1e-9 && Math.abs(west.path.at(0).z + LANE) < 1e-9,
  `eastbound z=${east.path.at(0).z}, westbound z=${west.path.at(0).z}`);

// Every interior junction is a straight-through crossing and nothing else, which is what keeps
// the overdrive band reachable: a real turn clamps to `cruise` and sheds the whole band.
const exits = net.lanes.filter((l) => !l.degenerate).flatMap((l) => l.exits);
const hands = new Set(exits.map((id) => net.turnById.get(id).hand));
check('every junction movement is straight on',
  hands.size === 1 && hands.has('straight'), [...hands].join(', '));

// A block of lane between junctions, as the city had before its pavement widened (`LAB_PITCH`).
check('junction geometry matches the city',
  Math.abs(east.length - BLOCK) < 1e-9
  && Math.abs(net.turnById.get(east.exits[0]).length - ROAD_W) < 1e-9,
  `${east.length}-unit lanes, ${net.turnById.get(east.exits[0]).length}-unit junctions`);

check('verge tree strips flank the road', (() => {
  const strips = labTreeBlocks(LAB_BLOCKS);
  return strips.length === LAB_BLOCKS * 2
    && strips.every((s) => s.type === 'park' && s.bounds.z1 > s.bounds.z0)
    && strips.some((s) => s.bounds.cz > 0) && strips.some((s) => s.bounds.cz < 0);
})());

// --- The scenario -----------------------------------------------------------
//
// The same staging `lab/passing.js` does, with the same helper, driven at a fixed step.

/** Put `car` on the carriageway running `d`, at world x. Mirrors `placeAtX` in the lab. */
function placeAtX(car, d, x) {
  const block = Math.min(LAB_BLOCKS - 1,
    Math.max(0, Math.floor((x - labNodeX(0)) / PITCH)));
  const from = labNodeX(block) + HALF_ROAD;
  const to = labNodeX(block + 1) - HALF_ROAD;
  const at = Math.min(to, Math.max(from, x));
  const junction = dirSign(d) > 0 ? block + 1 : block;
  const lane = cityNetwork().laneByGrid(d, junction);
  if (!lane) return false;
  return placeCar(car, d, junction, 0, lane.length - (dirSign(d) > 0 ? at - from : to - at));
}

const STEP = 1 / 60;

/**
 * One staged approach: taxi at `start` units into the road, one leader `gap` ahead of it, button
 * held for the whole run. Returns what the taxi managed and how close it came.
 */
function approach(gap, start) {
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(4242), scene, 2, 2, 0);
  const taxi = traffic.taxi;
  const leader = traffic.cars.find((c) => !c.isTaxi);
  const collisions = createCollisions(traffic.cars, taxi);
  let wrecked = false;
  collisions.onImpact(() => { wrecked = true; });

  placeAtX(taxi, DIR.PX, labNodeX(0) + start);
  placeAtX(leader, DIR.PX, labNodeX(0) + start + gap);
  taxi.v = SPEED;
  leader.v = SPEED;

  const out = {
    wrecked: false, passed: false, top: 0, maxLateral: 0, minApproach: Infinity,
    passedAt: null, tuckedAt: null, stationary: 0,
    // How the manoeuvre is *shaped*, not just whether it completed.
    bankHigh: 0, bankLow: 0,        // the roll rocks both ways per change; these are its extremes
    rubber: 0,                      // units of road laid with the wheels lit up
    changing: 0,                    // units of road spent actually moving sideways
    slopeJump: 0,                   // biggest one-frame jump in the crab angle
    stalled: 0,                     // frames displaced from the lane but not moving sideways
  };
  for (let n = 0; n < 60 * 30; n++) {
    taxi.boost = true;                          // the button, held
    taxi.boostEasing = false;
    // The road's only exit, handed back as a route — see `docs/lab.md`. Without it `room` in
    // traffic.js is false and the overtake is never offered at all.
    while (taxi.route.length < 3) taxi.route.push(taxi.d);

    const wasSlope = taxi.passSlope;
    const wasTravelled = taxi.travelled;

    traffic.update(STEP);
    collisions.update();

    const ds = taxi.travelled - wasTravelled;
    out.bankHigh = Math.max(out.bankHigh, taxi.passBank);
    out.bankLow = Math.min(out.bankLow, taxi.passBank);
    if (laysPassRubber(taxi)) out.rubber += ds;
    if (Math.abs(taxi.passSlope) > 0.001) out.changing += ds;
    out.slopeJump = Math.max(out.slopeJump, Math.abs(taxi.passSlope - wasSlope));
    // Displaced from the lane, boosting, and going nowhere sideways: the taxi parked half way
    // across the road. Excludes the settled state out in the borrowed lane, which is `pass === 1`.
    if (taxi.pass > 0.05 && taxi.pass < 0.95 && Math.abs(taxi.passSlope) < 0.001) out.stalled += 1;

    out.top = Math.max(out.top, taxi.v);
    out.maxLateral = Math.max(out.maxLateral, Math.abs(taxi.z - LANE));
    if (wrecked) { out.wrecked = true; break; }
    if (!leader.crashed) {
      out.minApproach = Math.min(out.minApproach,
        Math.hypot(taxi.x - leader.x, taxi.z - leader.z));
      if (out.passedAt === null && taxi.x > leader.x + 4) {
        out.passedAt = n * STEP;
        out.passed = true;
      }
    }
    if (out.passedAt !== null && out.tuckedAt === null && taxi.pass < 0.02) {
      out.tuckedAt = n * STEP;
    }
    if (taxi.v < 0.5) out.stationary += 1;
    if (taxi.x > labNodeX(LAB_BLOCKS) - 16) break;
  }
  return out;
}

const one = approach(22, 12);

check('the taxi reaches the overdrive band on the straight', one.top > SPEED * 2.2,
  `${one.top.toFixed(1)} u/s`);
// A pass is a full lane change into the oncoming lane — 2·LANE of offset. Anything less means
// the taxi merely weaved, which is what the mode does when it is *not* going round anything.
check('it commits the whole lane', one.maxLateral > 2 * LANE - 0.6,
  `${one.maxLateral.toFixed(2)} units off its lane centre`);
check('it gets past the car in front', one.passed,
  one.passed ? `at ${one.passedAt.toFixed(1)}s` : 'never drew level');
check('and tucks back in', one.tuckedAt !== null,
  one.tuckedAt === null ? 'still out at the end of the road' : `at ${one.tuckedAt.toFixed(1)}s`);
// `sim/collisions.js` puts the summed envelope at 2.31 units, so that is the bar: at or under it
// the pass is a wreck rather than an overtake.
check('without clipping it', !one.wrecked && one.minApproach > 2.31,
  `closest approach ${one.minApproach.toFixed(2)} units against a 2.31 envelope`);
check('and nothing stops it', one.stationary === 0, `${one.stationary} stationary frames`);

// --- The shape of the manoeuvre ---------------------------------------------

// The lane change used to freeze for the whole 8 units of every junction it crossed, and since
// every pass spans a junction by construction, most passes stopped dead half way across the road —
// the taxi sat on the centreline, which docs/traffic.md calls the worst place on it, and then
// resumed. That hole in the middle of the ramp was most of what read as "angular". Nothing may
// leave the taxi displaced and not moving.
check('the lane change never stalls half way across', one.stalled === 0,
  `${one.stalled} frames displaced but going nowhere sideways`);
// Smoothstep's whole job: the crab angle eases in and out instead of stepping. The old linear ramp
// put the *entire* peak slope on the frame the pass began — 0.571, a 30° flick between two frames
// — and took it all off again in one frame at the other end. What is left is frame quantisation
// and nothing else: the eased slope starts at zero, so the first frame can only reach
// `e'(v·dt / PASS_FADE) · PASS_LATERAL / PASS_FADE`, which at the overdrive top and 60fps is 0.18.
// The bar sits between the two so it still fails if anyone straightens the ramp back out. All three
// numbers are for 8-unit streets and scale with the lane: the change is 2·LANE across over the same
// PASS_FADE, so on wider streets (`?streets=`) every slope in it is steeper by LANE / 2.
const crabScale = LANE / 2;
check('and eases into the crab angle rather than snapping to it', one.slopeJump < 0.3 * crabScale,
  `biggest one-frame change in crab angle ${one.slopeJump.toFixed(3)} (a linear ramp jumps ${(0.571 * crabScale).toFixed(3)})`);
// The bank rocks *both* ways per change — thrown out of the lane one way, settling into it the
// other — which is what the curvature of the eased offset gives for free and what a constant-slope
// translation could not express at all.
check('the body banks over and back', one.bankHigh > 0.25 && one.bankLow < -0.25,
  `roll ran ${one.bankLow.toFixed(2)} to ${one.bankHigh.toFixed(2)} of full lean`);
// And leaves rubber over the meat of both changes rather than a token stamp at each end.
check('and lays rubber across both lane changes', one.rubber > one.changing * 0.5,
  `${one.rubber.toFixed(1)} of ${one.changing.toFixed(1)} units of lane-change road marked`);

// --- Does it pass *reliably*? -----------------------------------------------
//
// The single scenario above says the manoeuvre works; this says it works whatever the road hands
// it. Both axes matter and the second is the one that caught a real bug: `start` slides the whole
// scenario along the road, which changes where the junctions fall relative to the pass, and the
// junction is where the taxi used to drive into the back of the car in front.
//
// What this was measuring before that bug was fixed: **117 passes, 43 rear-ends** out of 160 — a
// crash better than one approach in four, every one of them with `pass` still 0.00 because the
// taxi never got as far as pulling out. Two changes in `sim/traffic.js` took it to 148/12: a
// leader crossing a junction *in a straight line* is passable (it is not turning across anything),
// and a car crossing a junction no longer accelerates into the boot of the car in front of it.
//
// The bar is set below what is measured but well above what the bug allowed, because the residual
// is real risk rather than slack: Loco Mode is meant to be dangerous, and docs/traffic.md prices
// the oncoming lane at about one wreck in ten passes. What must not come back is the *quarter*.
//
// The gap axis stops at 34 because that is where the lab's 200-unit road stops being able to
// finish the job, not where the taxi does: from a 36-unit opening gap the taxi is still only a
// unit past its leader when the tarmac runs out. Checked by re-running those exact settings on a
// 320-unit road, where every one of them completes with the taxi 80–106 units clear. A bound that
// is a property of the *lab* rather than of the manoeuvre, and worth spelling out so it isn't read
// as one.
let passes = 0;
let wrecks = 0;
let stuck = 0;
let stalls = 0;
let runs = 0;
for (let gap = 10; gap <= 34; gap += 2) {
  for (let start = 6; start <= 24; start += 2) {
    const r = approach(gap, start);
    runs += 1;
    stalls += r.stalled;
    if (r.wrecked) wrecks += 1;
    else if (r.passed) passes += 1;
    else stuck += 1;
  }
}
const rate = (n) => `${((n / runs) * 100).toFixed(0)}%`;
check('it gets past the car in front nearly every time',
  passes / runs >= 0.85, `${passes}/${runs} passed (${rate(passes)})`);
check('and rear-ends it rarely',
  wrecks / runs <= 0.12, `${wrecks}/${runs} wrecked (${rate(wrecks)})`);
// The failure mode the first fix has to avoid: braking so early behind a fleeing leader that the
// taxi never closes to PASS_TRIGGER and the overtake stops being offered. It is not a crash, so
// the two counters above would both look healthy while the mode quietly did nothing.
check('and never just sits behind it', stuck === 0,
  `${stuck}/${runs} never got past and never hit it`);
// The junction freeze again, across every starting position rather than one. It is worth the
// second asking because `start` is precisely the axis that decides where the junctions fall
// relative to the lane change, and the freeze only showed on the ones that lined up.
check('and never parks half way across the road', stalls === 0,
  `${stalls} frames displaced but going nowhere sideways, over ${runs} runs`);

// --- The standing start -----------------------------------------------------
//
// The lab's `Standing` box, which is the scenario the page gained for the queue-at-a-red case:
// everyone stopped, the taxi one following distance behind, and the button held. The staging is
// the same shape `stage()` uses — `parked` with no route is the sim's own "this car is going
// nowhere", and there are no signals on this road to hold anyone.
//
// It is asserted here as well as in `tools/probe.mjs` because the two ask different questions.
// The probe asks whether the sim can do it; this asks whether it still *looks* like driving when
// it does, which is what the lab is for — the shape checks above (the eased crab, the bank rocking
// both ways, the rubber) all run against a taxi that arrives with 22 units of run-up, and a
// standing pass is the one case where the manoeuvre is credited with road it did not cover.
function standingApproach() {
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(4242), scene, 2, 2, 0);
  const taxi = traffic.taxi;
  const leader = traffic.cars.find((c) => !c.isTaxi);
  const collisions = createCollisions(traffic.cars, taxi);
  let wrecked = false;
  collisions.onImpact(() => { wrecked = true; });

  // Ten units past the first junction, not 30 from the start of the road: on wider streets
  // (`?streets=`) 30 can leave the taxi's spot inside the junction box, `placeAtX` clamps it out
  // onto the leader's own, and the two start the run overlapped.
  placeAtX(leader, DIR.PX, labNodeX(1) + 10);
  placeAtX(taxi, DIR.PX, labNodeX(1) + 10 - MIN_GAP);
  taxi.v = 0;
  leader.v = 0;
  leader.parked = true;
  leader.route = [];

  const out = {
    passed: false, wrecked: false, minApproach: Infinity, peak: 0,
    slopeJump: 0, bankHigh: 0, bankLow: 0, drift: 0, wheel: 0,
  };
  for (let n = 0; n < 60 * 12; n++) {
    taxi.boost = true;
    taxi.boostEasing = false;
    while (taxi.route.length < 3) taxi.route.push(taxi.d);
    const wasSlope = taxi.passSlope;
    traffic.update(STEP);
    collisions.update();
    if (wrecked) { out.wrecked = true; break; }
    out.peak = Math.max(out.peak, taxi.pass);
    out.slopeJump = Math.max(out.slopeJump, Math.abs(taxi.passSlope - wasSlope));
    out.bankHigh = Math.max(out.bankHigh, taxi.passBank);
    out.bankLow = Math.min(out.bankLow, taxi.passBank);
    // The front wheels have to come round with the body. `steerToward` is distance-paced, so a
    // standing lane change is exactly the case that leaves them pointing dead ahead while the
    // nose slews 30-odd degrees across the road.
    if (taxi.pass > 0.1 && taxi.pass < 0.9) out.wheel = Math.max(out.wheel, Math.abs(taxi.wheelAngle));
    out.minApproach = Math.min(out.minApproach, Math.hypot(taxi.x - leader.x, taxi.z - leader.z));
    if (taxi.x > leader.x + 4) out.passed = true;
  }
  return out;
}

const standing = standingApproach();
check('a stopped taxi gets out from behind a stopped car and past it',
  standing.passed && standing.peak > 0.95,
  `reached ${(standing.peak * 2 * LANE).toFixed(2)} of ${2 * LANE} units across`);
check('without driving into the back of it on the way out',
  !standing.wrecked && standing.minApproach > 2.31,
  `closest approach ${standing.minApproach.toFixed(2)} units against a 2.31 envelope`);
// The same shape the moving pass is held to. A standing swing is credited with road at `SPEED`,
// so the crab angle and the roll come out at exactly the values a rolling one produces — if this
// ever went to a raw time ramp instead, the slope would step and this is where it would show.
check('and the standing swing has the same shape as a rolling one',
  standing.slopeJump < 0.3 && standing.bankHigh > 0.25 && standing.bankLow < -0.25,
  `biggest one-frame crab change ${standing.slopeJump.toFixed(3)}, `
  + `roll ran ${standing.bankLow.toFixed(2)} to ${standing.bankHigh.toFixed(2)}`);
check('with the front wheels turned into it rather than pointing dead ahead',
  standing.wheel > 0.1, `${(standing.wheel * 180 / Math.PI).toFixed(1)}° of lock at the peak`);

// --- Ramming: with hit points, the boosting taxi drives into the car ahead and never through it.
// Two things a player reported on the first cut of HP. The taxi lifted off in the last few units
// before every rear-end, because it was still held to the leader by tailgate rules written for a
// taxi that must never touch anything; and a car it had just tapped was switched out of the
// collision test for a couple of seconds, so it drove clean through it. A route that turns at the
// next junction used to be what took the overtake off the table, and the ram was staged with one;
// it no longer refuses a pass (`turnsAhead` in traffic.js), so the ram is staged on a one-way copy
// of the road instead — no oncoming lane to borrow, no way round. With the road two-way, a pass
// *is* on, and the taxi must take it rather than ram — ramming is the fallback, not the policy.
//
// "Through" is measured as overlap, not as which centre ends up in front. The weave carries the
// taxi a unit or so sideways, so a hit often turns into a glance: the car is shoved aside and the
// taxi slides past it, which is a collision resolved, not one missed. What must never happen is
// the two bodies sinking into each other — contact is resolved a frame late by construction, so
// the bar is one frame's travel at the top of the overdrive band (34 u/s / 60 ≈ 0.57).
function ram(parked, route = false) {
  // Before createTraffic, which reads the network it is handed once.
  if (!route) setCityNetwork(labNetwork(LAB_BLOCKS, { oneway: true }));
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(4242), scene, 2, 2, 0);
  const taxi = traffic.taxi;
  const leader = traffic.cars.find((c) => !c.isTaxi);
  const collisions = createCollisions(traffic.cars, taxi);
  const hits = [];
  collisions.onBump((event) => hits.push(event));
  taxi.hp = TAXI_HP;
  placeAtX(taxi, DIR.PX, labNodeX(0) + 6);
  placeAtX(leader, DIR.PX, labNodeX(0) + 24);
  leader.route = [];
  leader.parked = parked;
  leader.v = parked ? 0 : SPEED;
  taxi.route = [];
  taxi.v = 17;
  const out = { hits, minV: Infinity, deepest: 0, leader, passed: false, passing: false };
  // A pass is ~32 units of road at a closing speed of ~10 u/s, so it wants longer than a ram.
  for (let n = 0; n < (route ? 240 : 120); n++) {
    taxi.boost = true;
    taxi.boostEasing = false;
    if (route) while (taxi.route.length < 3) taxi.route.push(taxi.d);
    traffic.update(STEP);
    collisions.update(STEP);
    if (!hits.length) out.minV = Math.min(out.minV, taxi.v);
    out.deepest = Math.max(out.deepest, penetration(taxi, leader)?.depth ?? 0);
    if (taxi.passing) out.passing = true;
    if (taxi.x > leader.x + 4) out.passed = true;
  }
  setCityNetwork(net);
  return out;
}

{
  const r = ram(false, true);
  check('with a pass on, a taxi with HP goes round the car rather than ramming it',
    r.passing && r.passed && r.hits.length === 0,
    `pulled out ${r.passing}, got past ${r.passed}, ${r.hits.length} hits`);
}

for (const parked of [true, false]) {
  const what = parked ? 'a parked car' : 'a car at cruise';
  const r = ram(parked);
  check(`a boosting taxi with HP does not lift off before hitting ${what}`,
    r.hits.length >= 1 && r.minV >= 16.9,
    `slowest before contact ${r.minV.toFixed(2)} u/s, ${r.hits.length} hits`);
  check(`and it shoves ${what} rather than sinking into it`, r.deepest < 0.57,
    `deepest overlap ${r.deepest.toFixed(3)} units`);
  if (!parked) {
    check('a rear-end launches the car down its lane rather than stunning it',
      r.hits[0]?.rearEnd === true && r.leader.stun === 0,
      `rearEnd ${r.hits[0]?.rearEnd}, stun ${r.leader.stun}`);
  }
}

// Head-on in an overtake. Contact resolution moves only the other body, so before `lean`
// (sim/collisions.js) the taxi paid for the first hit and then drove on at boost with the oncoming
// car stuck to its bumper, shoving it backwards down the road — 8–14 units of it across 26 of 40
// stagings like this one, and the report was "pushing cars along like it's on ice". Measured as the
// road the taxi covers while still overlapping the car: 14.3 at worst before, 4.7 after. A truck
// was already held to a crawl here (4.0) and stays there (4.3) now that it is held the same way.
for (const truck of [false, true]) {
  const what = truck ? 'truck' : 'car';
  setCityNetwork(labNetwork(LAB_BLOCKS));
  let worst = 0;
  let hits = 0;
  for (let k = 0; k < 26; k += 5) {
    const traffic = createTraffic(makeRng(100 + k), new THREE.Scene(), 3, 3, 0);
    const [taxi, lead, oncoming] = traffic.cars;
    oncoming.isTruck = truck;
    const x0 = labNodeX(0) + 10;
    placeAtX(taxi, DIR.PX, x0);
    placeAtX(lead, DIR.PX, x0 + 12);
    placeAtX(oncoming, DIR.NX, x0 + 40 + k * 1.5);
    for (const c of traffic.cars) { c.v = SPEED; c.route = []; }
    taxi.hp = TAXI_HP;
    const collisions = createCollisions(traffic.cars, taxi);
    collisions.onBump(() => { hits += 1; });
    let road = 0;
    for (let n = 0; n < 360 && !taxi.crashed; n++) {
      taxi.boost = true;
      traffic.update(STEP);
      const touching = penetration(taxi, oncoming);
      collisions.update(STEP);
      road = touching ? road + taxi.v * STEP : 0;
      worst = Math.max(worst, road);
    }
  }
  check(`a boosting taxi stuck on an oncoming ${what} pushes it at a crawl, not at boost`,
    hits > 0 && worst < 7, `${hits} hits, worst ${worst.toFixed(1)} units driven in contact`);
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
