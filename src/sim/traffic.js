import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  bakeColor, propMaterial, cloneProp, setFinish, FINISH, BODY_EULER_ORDER, SMOOTH_BODY, bodyBox, softenNormals, srcTag,
} from '../util/geo.js';
import { alsoWarmAs } from '../util/warmvariants.js';
import { FADED_SHELL } from '../game/vanish.js';
import { PALETTE, color } from '../palette.js';
import { KERB_H, roundedRectShape } from '../city/ground.js';
import {
  CAR_LOOK_CLASSIC, CAR_SCALE, WHEEL_R, CHASSIS_LIFT, SILL_Y, wheelAnchors, wheelGeometry, wheelGeometries, archedBodyGeometries, convexGrid,
} from '../geometry/wheels.js';
import {
  lightPodGeometry, carLampGeometries, brakeLightAnchors, brakeLightShapes, turnSignalAnchors, turnSignalShapes, LIGHT_PODS,
  brakeLightMaterial, turnSignalMaterial,
  sirenPodGeometry, sirenRedAnchor, sirenBlueAnchor, sirenRedMaterial, sirenBlueMaterial, sirenOn,
  sirenBaseGeometry, sirenBaseAnchor,
  headlightGeometry, headlightAnchors, headlightMaterial, coneGeometry, coneMaterial, coneQuat,
} from '../geometry/lights.js';
import { createTaxiMesh, TAXI_ROLL_PIVOT, TAXI_SCALE } from '../geometry/taxi.js';
import { inkAs, stampPolice } from '../game/inkclass.js';
import { convertibleGeometry, convertibleInteriorGeometry, westfaliaGeometry } from '../geometry/classics.js';
import { copCarGeometry, copWheelGeometry, copCarGloss, COP_CLASSIC } from '../geometry/copcar.js';
import { bumperGeometries, bumperAt, bumperLength, BUMPER_D, BUMPER_H } from '../geometry/bumpers.js';
import { bumperHinge, lampSocket, lampHang } from '../geometry/damage.js';
import { mirrorGeometries, CAR_BODY_TOP } from '../geometry/mirrors.js';
import {
  GRID_I, GRID_J, HALF_ROAD, LANE, PITCH, isXAxis, dirSign, dirYaw, leftOf, rightOf, opposite,
  ringAxisAt, isUnsignalised, northRow, laneOffsetFor, riverBanks, BANK_LAND, halfRoadX, halfRoadZ, junctionReach,
  nodeX, nodeZ,
} from '../city/grid.js';
import { deckHeightAt } from '../city/river.js';
import { cityNetwork } from '../city/roadnet.js';

// Re-exported for callers that still ask the *grid* about a junction. The sim itself no longer
// decides anything with either: whether a junction carries a light is `node.signal !== null`, which
// is the only form that can see a closure leaving nothing to arbitrate.
export { ringAxisAt, isUnsignalised };
// Wheels and ride height live in geometry/wheels.js — see the note there on why they are not in
// this file. Passed straight through so callers have one import for "a vehicle".
export { CAR_SCALE, WHEEL_R, CHASSIS_LIFT, wheelAnchors, wheelGeometry, wheelGeometries };

// --- Signals ----------------------------------------------------------------

// Signal timing.
//
// The original scheme was `phaseOffset = ((i + j) % 4) * (CYCLE / 4)` on a 16.2s cycle, which
// measured out as: four distinct timings across all 36 junctions, half the city flipping within
// the same half-second, and green-on-arrival at exactly 50% — i.e. pure chance, no coordination
// whatsoever. It waved along the *diagonal*, which looks synchronised while helping no road.
//
// Three things replace it:
//   - offsets derived from travel time, so a platoon meets consecutive greens (a real green wave)
//   - a longer cycle, so the city stops blinking and proportionally less time is lost to yellow
//   - arterials, which take a larger share of green and give the map a fast/slow grain to learn
//
// Cycle length stays common across the city on purpose: shared cycle length is the precondition
// for coordination. Variety comes from splits and offsets instead.

// Exported because the road network needs it to compute green-wave offsets, and `city/` is not
// allowed to import from `sim/`. It keeps its own copy as `SIGNAL_DEFAULTS.cruise` in
// city/roadnet.js and `tools/roadnet.mjs` asserts the two are equal — a silent drift between them
// would detune every signal offset in the city with nothing to show for it.
export const SPEED = 8.5;

// Loco Mode weave. The boosting taxi used to pull a full LANE out onto the road centreline to
// overtake, and that is what made the mode a lottery rather than a skill: on the centreline it
// sits 2 units from a same-direction leader and 2 from oncoming traffic, while the collision
// envelope in sim/collisions.js is 2.31 wide — so *every* car it drew level with was a crash,
// whichever way that car was pointing. It now holds its lane and weaves inside it, and the
// crashes that remain are the ones the player can actually see coming: cross traffic at a
// junction it is running, and cars turning into its path.
//
// Room budget: the lane centre sits LANE (2) from the road centreline and 2 from the kerb, so
// with half a car body (0.85) taken off there is ~1.1 units of play either side. Two waves of
// different wavelength peak at 0.40 + 0.12 = 0.52 — half the room, and because the periods do
// not divide they never settle into a metronome.
const SWERVE_AMP = 0.40;      // world units, the long wave
const SWERVE_WAVE = 18;       // units of road per cycle — about 1 Hz at boost speed (18.7 u/s)
const SWERVE_AMP2 = 0.12;     // shorter wave laid on top, to break up the rhythm
const SWERVE_WAVE2 = 9.5;
const SWERVE_PHASE2 = 1.7;    // offset so the two waves don't start out in step
// Units of road over which the weave fades in and out with the boost. Paced by distance, like
// the weave itself, so releasing the button at a red doesn't drift the parked car straight.
const SWERVE_FADE = 7;
// The stick's nudge (game/steer.js): the thumb's sideways push, felt as the taxi leaning across its
// lane. Tyler, 2026-11-24: "a little bit of tap and wiggle from the joystick would feed into a little
// bit of the motion and movement of the taxi... to create that connection". Room budget as the weave's:
// a side street's lane leaves ~1.1 between the body and the line, the weave peaks at 0.52, so the
// nudge gets the rest. Paced by distance like everything else here, so a car held at a red does not
// slide; NUDGE_EASE units of road to close most of the gap — ~0.3s at cruise.
const NUDGE_MAX = 0.6;
const NUDGE_EASE = 2.5;

/**
 * The Loco Mode weave, as a function of distance driven straight (`u`, world units). Returns the
 * lane-relative offset and its slope — the slope *is* the tangent of the steering angle, since the
 * offset is a function of distance rather than of time, so there is nothing to divide by v.
 *
 * Exported because the police car drives the same weave when it locks onto the taxi
 * (`sim/police.js`). One definition, so the two maniacs in the city are demonstrably the same
 * kind of maniac and the room budget above only has to be reasoned about once.
 */
export function locoWeave(u) {
  const k1 = (Math.PI * 2) / loco.swayWave;
  const k2 = (Math.PI * 2) / loco.chopWave;
  return {
    lateral: loco.sway * Math.sin(k1 * u) + loco.chop * Math.sin(k2 * u + SWERVE_PHASE2),
    slope: loco.sway * k1 * Math.cos(k1 * u) + loco.chop * k2 * Math.cos(k2 * u + SWERVE_PHASE2),
  };
}

/**
 * Units of road the weave fades in and out over. A function, not the constant it replaced: the
 * police car imported `LOCO_WEAVE_FADE` and divided by it, which is precisely the captured-copy
 * failure the tuning object exists to avoid — the slider would have moved the taxi's fade and left
 * the cruiser on the shipped 7 with nothing to show for it.
 */
export const locoWeaveFade = () => loco.fade;

// Wheelie profile for the Loco Mode kickoff — see the pitch-composition block below where the
// shape is applied. Peak is about 17°: enough to read as the nose jumping off the line, short of
// the point where the underside of the car would clip through the road on a long ramp-up.
const WHEELIE_PEAK = 0.30;
export const WHEELIE_DUR = 0.55;

/**
 * The kickoff wheelie as a pitch offset, given seconds since it fired. Rise is an ease-out sine to
 * the peak by t=0.28 of the duration; the fall is shaped so it settles back to zero without
 * overshooting into a nose-dip.
 *
 * Hand-shaped rather than run through the pitch spring, which is calibrated for tiny suspension
 * travel: a 17° pop through it would either be swallowed by the damping or need a wildly
 * out-of-scale impulse. Exported so the police car plants its nose the same way when it locks on.
 */
export function locoWheelie(elapsed) {
  const t = elapsed / WHEELIE_DUR;
  if (t < 0 || t >= 1) return 0;
  const shape = t < 0.28
    ? Math.sin((t / 0.28) * (Math.PI / 2))
    : (1 - (t - 0.28) / 0.72) ** 1.6;
  return WHEELIE_PEAK * shape;
}

/**
 * The taxi flattening a scared cop (game/spook.js; Tyler, 2026-12-27: "the front of the taxi pop up like
 * it's a hungry hippo", then "comes down on the cop car and ... pops it like a bubble"). `car.chompT`
 * counts from the bite: the nose snaps up over the cop, comes down on it at CHOMP_SHUT, sits on it for the
 * moment it is flat, and is kicked up a little when it pops at CHOMP_POP.
 */
export const CHOMP_SHUT = 0.33;
export const CHOMP_POP = 0.44;
export const CHOMP_DUR = 0.7;
const CHOMP_PEAK = 0.66;
const CHOMP_REST = 0.05;
const CHOMP_KICK = 0.17;
export function chompPitch(t) {
  if (t < 0.09) return CHOMP_PEAK * Math.sin((t / 0.09) * (Math.PI / 2));
  if (t < 0.2) return CHOMP_PEAK;
  if (t < CHOMP_SHUT) return CHOMP_PEAK - (CHOMP_PEAK - CHOMP_REST) * ((t - 0.2) / (CHOMP_SHUT - 0.2)) ** 2;
  if (t < CHOMP_POP) return CHOMP_REST;
  const u = Math.min(1, (t - CHOMP_POP) / (CHOMP_DUR - CHOMP_POP));
  return CHOMP_REST * (1 - u) + CHOMP_KICK * Math.sin(Math.PI * Math.sqrt(u)) * (1 - u);
}

const SIGNAL = {
  // 16s, not the 28s first tried. A sweep of cycle length against throughput came back monotonic
  // — 14s gave 3.80 units/s per car, 28s gave 2.36 — because with sparse, randomly-turning
  // traffic a long cycle costs every car waiting time and the wave can only repay some of it.
  // The calm comes from spreading the offsets, not from slowing the cycle down.
  cycle: 16,
  yellow: 1.6,
  arterialShare: 0.64,          // green share for an arterial where it meets a side street
  arterialX: new Set(),         // j values: roads running along X
  arterialZ: new Set(),         // i values: roads running along Z
  dirX: new Map(),              // j -> +1 / -1, the coordinated direction of travel
  dirZ: new Map(),
  // Every junction the plan would put a light on runs as an **all-way stop** instead. The lamps
  // are hidden now (main.js hides the stop bars), and a car sitting at an empty junction for
  // most of a 16s cycle reads as broken when there is nothing on screen telling it to wait. A
  // stop reads correctly with nothing drawn: pull up, pause, go. The phase plan is still baked
  // and still answers `lightPhase` for the tools; `?lights=on` puts the sim back on it.
  stopSigns: true,
};

export function configureSignals(config) {
  Object.assign(SIGNAL, config);
}

export const signalCycle = () => SIGNAL.cycle;

/**
 * How long a car sits at a stop line before it may go, in seconds, once it has come to rest.
 * Long enough to read as a stop at play zoom rather than a brake-dab; short enough that a
 * crossing with nothing else at it costs the car about what a green used to.
 */
export const STOP_DWELL = 0.8;

/**
 * How long a car that stopped first keeps its turn at an all-way stop before the others stop
 * waiting for it. First-come-first-served is courtesy, not safety — the box check is what keeps
 * two crossings apart — so a car that cannot take its turn (a full exit lane, a left waiting on
 * oncoming) must not hold up every other street behind it indefinitely.
 */
export const STOP_PATIENCE = 3;

/**
 * A robo-taxi's stop at an all-way junction: the full, by-the-book halt, two and a half times
 * anybody else's. Kept under STOP_DWELL + STOP_PATIENCE (3.8) on purpose — inside that the cars on
 * the other streets still treat it as first in and wait their turn behind it, which is the
 * annoyance; past it they would stop waiting and go round it.
 */
export const ROBO_STOP_DWELL = 2;

/**
 * Road hierarchy of the edge you get by leaving (i, j) in direction d.
 *
 * 'ring'     — outermost road, unsignalised end to end, corners included
 * 'arterial' — one of the two main streets: 64% green share, offsets timed for the wave
 * 'side'     — everything else
 *
 * `withWave` matters only for arterials: an arterial's offsets are computed with a
 * coordinated travel direction; traversing it that way meets consecutive greens, the other
 * way meets consecutive reds. For a side street the concept doesn't apply.
 */
export function edgeClass(i, j, d) {
  const axisIsX = isXAxis(d);
  const line = axisIsX ? j : i;
  // The ring is the outermost line on this road's *own* axis: an x-running road is on it at
  // j = 0 or GRID_J, a z-running one at i = 0 or GRID_I.
  const onOuter = line <= 0 || line === (axisIsX ? GRID_J : GRID_I);
  if (onOuter) return { kind: 'ring', withWave: true };

  const arterialSet = axisIsX ? SIGNAL.arterialX : SIGNAL.arterialZ;
  if (arterialSet.has(line)) {
    const coordinated = (axisIsX ? SIGNAL.dirX : SIGNAL.dirZ).get(line) ?? 1;
    return { kind: 'arterial', withWave: dirSign(d) === Math.sign(coordinated) };
  }
  return { kind: 'side', withWave: false };
}

/** How much clear road a joining car needs before pulling out in front of ring traffic. */
const RING_YIELD = 24;

/**
 * Clearance a car needs before turning right on a red.
 *
 * Shorter than the ring's, because the conflict is smaller: a right turn merges into the near
 * lane of the cross street rather than crossing it. The landing itself is still governed by the
 * usual don't-block-the-box check further down.
 */
const RIGHT_ON_RED_YIELD = 15;

/**
 * How clear the crossing street has to be for a **chasing cop** to go through a red, in units of
 * that street's remaining lane.
 *
 * Twice `RIGHT_ON_RED_YIELD` and over `RING_YIELD`, and the reason is what the two manoeuvres are.
 * A right on red turns into the *near* lane and is out of the box almost at once; a cop on a chase
 * is crossing the whole junction, on a street it does not have the green on, at up to 21.7 u/s.
 * Cross traffic scattering out of its way runs at `SCATTER_SPEED` — 17 — so 30 units is about 1.8
 * seconds of the fastest thing that could be coming, against the 0.4s the crossing itself takes.
 *
 * **This is the one licence a chasing cop has that an ordinary car does not, and it is fenced on
 * every side**, because the standing trap here is lethal: `sim/collisions.js` only ever tests the
 * taxi, so a car let through a red does not crash into the cross traffic, it drives *through* it.
 * See the gate in the signal decision — the street has to be clear by this margin, the junction
 * has to be empty of anything mid-turn, nothing may be stranded in the box, and the exit lane may
 * not be closed. Anything short of all of them and the cop waits like everybody else.
 */
const CHASE_RED_YIELD = 30;

/**
 * How far back from the junction boundary a car actually holds.
 *
 * Cars used to stop with their *centre* on the boundary, putting the nose 1.7 units inside the
 * junction and squarely across the crosswalk. The outer crosswalk bar sits 5.65 from the junction
 * centre, so the centre has to hold at ~7.35 for the nose to clear it.
 */
export const STOP_SETBACK = 3.4;

// A single junction held green for one axis. Used by the boosting taxi: rather than running the
// red — which would drive it through cross traffic that has a legitimate green, and this game has
// no collision resolution at all — the junction ahead simply yields. Same outcome for the player,
// nothing overlaps.
//
// `block` names one further direction that is denied even though its axis reads green. It is only
// ever the direction opposite the taxi, and only when the taxi's route calls for a left turn:
// a green axis lets oncoming traffic through, and a left turn has to yield to it, so a boosting
// taxi turning left stopped dead at a junction it supposedly owned. Holding the oncoming lane for
// the beat it takes to cross is the same courtesy the cross streets already extend.
let priorityJunction = null;   // { i, j, axis, block }

export function setPriorityJunction(next) {
  priorityJunction = next;
}

// The same hold, for the patrol cruiser while it is chasing — a siren gets the lights. Set each
// frame in `update` for the junction the chasing patrol is driving into, once it is within
// SIREN_HOLD_REACH of its line; the boosting taxi's own hold outranks it at the one junction they
// could both want.
//
// **Measured into existence, not added for flavour.** A patrol that spots a taxi off the pill is
// supposed to catch it — that is what makes the pill the answer — and a chasing car that queues at
// reds like everybody else did not: over ten staged chases it caught a cruising taxi five times,
// sitting stopped at a light for seconds at a time while the taxi drove on, with three of the
// other five running out the chase's clock with the cop three or four units off the taxi's bumper.
// The robbery found that turning every light green did nothing for its cops, and it was right
// about *its* question: a slower pursuer does not catch a boosting taxi however many greens it
// gets. This one is chasing a taxi that is *not* boosting.
//
// Cross traffic reads red at this junction and stops at its line — the ordinary signal decision,
// so nothing is driven through. What the hold cannot stop is a car already committed to the box,
// which is why the patrol also waits for the box to be empty of anything turning before it enters
// (see the arrival decision). Invisible on the lamps, like the taxi's.
//
// A list, because more than one of them can be out at once: the patrol, the street race's rival, and
// anything `onCall` (the fire engine driving to a fire, game/fire.js). One junction each, first come.
//
// `block` is the boosting taxi's, for the same reason: the oncoming lane, held while an engine turns
// left across it. Only an `onCall` car asks for it.
let sirenHolds = [];           // { i, j, axis, block, car }
const SIREN_HOLD_REACH = 30;
// s an engine on a call may stand before it lets its junctions go. With the taxi stopped across the
// lane it wants there is nowhere for it to drive, and it held the crossing street shut for as long as
// the taxi stayed. It takes a turn at the stop like anyone until it moves again.
const CALL_PATIENCE = 4;
const sirenHoldAt = (i, j) => sirenHolds.find((h) => h.i === i && h.j === j);

// --- Roadworks ----------------------------------------------------------------
//
// Lanes ambient traffic declines to turn into, published by src/game/roadwork.js when it closes a
// street off. Pushed in from game/ the same way the taxi's boost is, because sim/ must not import from
// game/.
//
// **This is a soft closure and it has to be.** The hard one already exists — grid.js's
// `setClosedSegments`, which a park district uses — but that is read *once*, at bake time, by
// `roadNetFromGrid`: it deletes the edge, merges the two blocks it separated into one face and
// re-derives every signal phase around it. Re-baking mid-run would leave every `car.lane` and
// `car.turn` in the cars array pointing into a graph that no longer exists, and the ground is one
// merged mesh built at startup with no road in it to remove. So the network stays exactly as it
// was and two lane ids are simply unpopular.
//
// **The player's taxi never consults this.** A routed car takes its turn from its route, which is
// planned by game/route.js over the untouched network — so the taxi drives through a closure while
// every ambient car goes round, which is the whole point of the feature.
//
// The taxi's router is told about the same lanes separately, and told the opposite thing: see
// `setRoadworkLanes` in game/route.js, which prices them *below* an ordinary street so a fare
// actually leads the player through. This set forbids, that one tempts.
//
// This used to add "so no fare's clock moves", which is no longer quite true and was never true
// for the reason given. `chainSeconds` does plan over the discounted weights — but
// `estimateSeconds` bills a route in blocks and turns, never in lane cost, so the discount can only
// move a clock by changing which route is picked, bounded at one leg either way.
//
// **Keyed by source, because there are two of them now.** This used to be one set with one owner,
// and `roadwork.js` replaced it wholesale on every change — which is correct exactly while nothing
// else holds a closure and silently wrong the moment something does. The drawbridge is the
// something: it shuts its two lanes for a dozen seconds at a time, and a roadworks zone standing up
// or packing away in that window would have reopened them under it.
const closedBySource = new Map();
let closedLanes = new Set();

const recomputeClosed = () => {
  closedLanes = new Set();
  for (const ids of closedBySource.values()) for (const id of ids) closedLanes.add(id);
};

/**
 * @param ids     lane ids to close
 * @param source  who is closing them. Each source replaces only its own set, so two callers can
 *                hold closures at once. Defaults to 'roadwork' — the original caller, so a tool
 *                that clears the set with `setClosedLanes([])` still clears what it meant to.
 */
export function setClosedLanes(ids, source = 'roadwork') {
  closedBySource.set(source, new Set(ids));
  recomputeClosed();
}

/**
 * Is this lane currently closed? Exported for tools/probe.mjs, which has to be able to see that a
 * zone *reopened* its street on the way out — a closure left behind after the barricades have gone
 * is invisible from every other angle and would just look like traffic avoiding a road forever.
 */
export const isLaneClosed = (id) => closedLanes.has(id);

// **A raised leaf is a hole in the road, not a sign in it.** Every other closure here is a
// suggestion to the dice: ambient cars weigh the lane at zero and a *routed* car — the taxi, a cop —
// drives its route regardless, which is what lets the taxi be tempted through roadworks. The
// drawbridge cannot be that. The taxi is re-planned off it the moment the barriers start down
// (`replan` in main.js), but nothing re-planned the police: the patrol cruiser and the robbery's
// cars carry routes too, planned while the span was down, and one reaching the junction with the
// leaf up drove straight across the open river. So the refusal lives here, at the one place every
// routed car commits to a lane, rather than in each module that hands one a route.
//
// The title's words are the third: PLAY stands across a junction (game/titlewords.js), and nothing with
// a route planned through there may drive it while it does.
const HARD_CLOSURES = ['drawbridge', 'title'];
const hardClosed = (id) => HARD_CLOSURES.some((source) => closedBySource.get(source)?.has(id));

// ...and roadworks are hard for everyone **but the taxi**. The routers in game/ plan police and the
// fire engine round a zone (`serviceLaneCost` in game/route.js), but a route planned in the forty
// seconds before the zone stood up still runs through it, and the patrol cruiser holding one drove
// straight over the trestles. Same refusal, same place, for the same reason as the bridge.
//
// The one way past a shut span is the jump (`setBridgeStunt` below): a taxi the gate let through
// carries a pass for that lane and that lift only, so the next cycle asks again.
const refusesLane = (car, id) => (hardClosed(id) && !stuntPass(car, id))
  || (!car.isTaxi && closedBySource.get('roadwork')?.has(id));

// --- Mega Air: jumping the drawbridge -----------------------------------------------
//
// The split drawbridge's leaves are a ramp for the first few seconds of a lift (game/drawbridge.js,
// STUNT_FROM/STUNT_TO). A taxi routed over the span waits at the gate; Loco sends it up the near leaf,
// over the gap and the far bank's junction, and down in the street beyond. Same `hopFrom` arc as the
// drift launch, and `hopBig` stays true for it, so everything that treats Big Air as airborne — the
// boosting priority junction, the deaf brake, the collision skip above DRIFT_LAUNCH_CLEAR, the slam —
// treats this the same way without being told. `hopKind: 'bridge'` is what differs: the length is
// measured at the launch, the profile rides the leaf before it leaves it, and the trick is a double
// front flip, because the barrel roll is Big Air's.
//
// **The height is a camera number,** like DRIFT_LAUNCH_HEIGHT: 14 is ~90px at play zoom, four
// units over Big Air's apex — the one jump in the game that is meant to look like too much.
export const MEGA_AIR_HEIGHT = 14;
// Past the far bank's junction, into the next street: Big Air's landing margin, for its reason —
// clear of the box the taxi flew over, short of the next hold line.
export const MEGA_AIR_PAST = 3.25;
// The flip, as fractions of the flight off the leaf's tip (not of the whole arc, since the ramp
// ride in front of it is a different length on every lift). Level again in time for the slam.
const FLIP_FROM = 0.06;
// Two turns, ending a little later than the one did (0.8) to give the second room. Measured under
// main.js's slow-mo, the window is 1.08-1.22s of wall clock and two turns peak at 2.6-3.0 rev/s at
// the apex (one turn: 1.2-1.4): fast enough to read as a stunt, slow enough that each turn is seen.
// The smoothstep ends it at zero spin with ~0.1s of wall clock level before the slam (one: ~0.14).
// `?megaflip=classic` is the single turn over the old window.
const FLIP_TO = 0.86;
const FLIP_TURNS = 2;
const CLASSIC_FLIP_TO = 0.8;
let flipTurns = FLIP_TURNS;
let flipTo = FLIP_TO;
/** `?megaflip=classic` puts the single front flip back; anything else flips twice. */
export function setMegaFlip(name) {
  const classic = name === 'classic';
  flipTurns = classic ? 1 : FLIP_TURNS;
  flipTo = classic ? CLASSIC_FLIP_TO : FLIP_TO;
}

let bridgeStunt = null;
/** game/drawbridge.js's `stunt`, or null — no drawbridge, or `?bridgejump=classic`. */
export function setBridgeStunt(stunt) {
  bridgeStunt = stunt;
}

function stuntPass(car, id) {
  return bridgeStunt != null && car.stuntLane === id && car.stuntCycle === bridgeStunt.cycle();
}

// **Off the tip on physics** (Tyler, 2026-12-05, after Big Air went the same way: "can we do the
// same for megaair?"). The ride up the leaf was always physical; the flight off its tip was a
// fixed `sin` to MEGA_AIR_HEIGHT landing MEGA_AIR_PAST into the street, whatever the leaf's angle.
// Now it is a projectile under one gravity, `MEGA_G`, leaving the tip at the taxi's own speed with
// a vertical speed set by the leaf: `sin(leaf + MEGA_KICK)`. The kick is the lip — a 30-degree
// ramp thrown honestly peaks ~5 units up, a hop over a river (see the note at the tip below). So a
// jump taken early on a shallow leaf is long and flat, and one taken late on a steep leaf goes
// much higher: 10.5 up (the floor) for the first ~18 degrees of the window, 14 at its middle
// (26.5) and the cap of 17 from ~36, with the natural length going 16.8 -> 20 -> 21.8. Both constants are pinned by the flight that used to be
// scripted: the leaf at the middle of the window (26.5 degrees) at Loco's top (34 u/s) still
// peaks at MEGA_AIR_HEIGHT over a ~20-unit flight from a tip ~2.7 up.
//
// The landing assist is Big Air's (`bigAirWindow`): measured at the tip, the street past the far
// bank, and a flight that would come down outside it refitted to the nearer end with its apex
// kept — a parabola through the tip, the apex and the landing point has one answer, which is
// `k = ((sqrt(H - y0) + sqrt(H)) / L)^2` in `y = H - k (x - xp)^2`.
const MEGA_REF_V = 34;
const MEGA_REF_TH = (26.5 * Math.PI) / 180;
const MEGA_REF_Y0 = 2.7;
const MEGA_REF_LEN = 20;
const MEGA_KICK = (30 * Math.PI) / 180;
// The apex is held between Big Air's ceiling and a bit past it, and over Big Air's 10 at the low
// end: Mega Air is meant to be the most the game does, and an early jump off a shallow leaf thrown
// honestly peaked at 7 (8 degrees), which is a smaller jump than the drift launch's.
const MEGA_APEX_MIN = 10.5;
const MEGA_APEX_MAX = 17;
const MEGA_REF_K = ((Math.sqrt(MEGA_AIR_HEIGHT - MEGA_REF_Y0) + Math.sqrt(MEGA_AIR_HEIGHT)) / MEGA_REF_LEN) ** 2;
const MEGA_G = 2 * MEGA_REF_K * MEGA_REF_V ** 2;
const MEGA_POP = 2 * Math.sqrt((MEGA_AIR_HEIGHT - MEGA_REF_Y0) * MEGA_REF_K) * MEGA_REF_V;
// The vertical speed it comes down at, at the reference flight: the slam scales off it.
const MEGA_REF_VY_LAND = 2 * Math.sqrt(MEGA_AIR_HEIGHT * MEGA_REF_K) * MEGA_REF_V;

// **A flat leaf is a flat road** (Tyler, 2026-12-21: "if I cross the bridge just as the arms are
// coming down, it still performs like a max air flip. It doesn't seem to be physics-based"). Joystick
// mode lets the taxi smash the arms and go up the leaf whenever it is lifting at all or above 2°
// (`SMASH_FLAT` in game/freedrive.js), and both the lip kick and the 10.5 floor were paid in full
// whatever the leaf was doing: a leaf half a degree off its seat threw an 18-unit, 10.5-high double
// flip. Now the kick and the floor both ramp in with the leaf's angle (`megaRamp`, a smoothstep to
// `MEGA_FULL_TH`), so a leaf barely moving is a bump off the tip, a few degrees is a hop, and from the
// rails' window (8°, `STUNT_FROM` in game/drawbridge.js) up the flight is exactly what it was. The
// floor ramps on the square so it lets go before the kick does. The flip is reserved for a jump
// with the air for it (`MEGA_FLIP_TH`); below it the body just follows the arc, the landing is an
// ordinary one, and nothing calls it Mega Air. A hop that falls short of the far bank comes down on
// the far leaf and rides it down rather than being stretched over the river. `?leafair=classic` is
// the full kick at any angle.
const MEGA_FULL_TH = (8 * Math.PI) / 180;    // = STUNT_FROM (probe-checked)
const MEGA_FLIP_TH = (6 * Math.PI) / 180;
let leafAirOn = true;

/** `?leafair=classic` pays Mega Air's full lip kick, floor and flip off any leaf angle. */
export function setLeafAir(name) {
  leafAirOn = name !== 'classic';
}

/** How much of the lip kick and apex floor a leaf at `th` radians pays: 0 flat, 1 from 8°. */
export function megaRamp(th) {
  if (!leafAirOn) return 1;
  const k = Math.min(1, Math.max(0, th / MEGA_FULL_TH));
  return k * k * (3 - 2 * k);
}

/** Does a jump off a leaf at `th` radians fly the double flip (and count as Mega Air)? */
export const megaFlipsAt = (th) => !leafAirOn || th >= MEGA_FLIP_TH;

/**
 * The flight off the drawbridge's tip, planned on the frame the taxi leaves it: tip height `y0`,
 * leaf angle `th`, speed `v`, `window` from `bigAirWindow` measured from the tip (or null).
 * `{ v, y0, apex, len, k, xp, natural, vyLand }`, heights over the road and lengths from the tip.
 */
export function planMegaAir(v, th, y0, window = null) {
  v = Math.max(v, HOP_MIN_V);
  // See `megaRamp`: the lip and the floor are paid in proportion to how far the leaf is up.
  const r = megaRamp(th);
  const flip = megaFlipsAt(th);
  const vy = MEGA_POP * (Math.sin(th + MEGA_KICK * r) / Math.sin(MEGA_REF_TH + MEGA_KICK)) * Math.sqrt(v / MEGA_REF_V);
  const floor = y0 + (MEGA_APEX_MIN - y0) * r * r;
  // A hair over the tip at least, so the parabola below has a top to be measured from.
  const apex = Math.min(MEGA_APEX_MAX, Math.max(floor, y0 + (vy * vy) / (2 * MEGA_G), y0 + 1e-3));
  const a = apex - y0;
  const natural = (Math.sqrt(a) + Math.sqrt(apex)) / Math.sqrt(MEGA_G / (2 * v * v));
  // Less a 30 fps frame of travel off the far end, for the reason Big Air gives. Only the stunt is
  // stretched up to the far street: a hop is let fall where it falls, on the far leaf or short of
  // the junction, and only ever pulled in.
  const len = !window ? natural
    : flip ? Math.max(window.min, Math.min(window.max - v / 30, natural))
      : Math.max(1e-3, Math.min(window.max - v / 30, natural));
  const k = ((Math.sqrt(a) + Math.sqrt(apex)) / len) ** 2;
  return { v, y0, apex, len, k, xp: Math.sqrt(a / k), natural, vyLand: 2 * Math.sqrt(apex * k) * v, flip };
}

// --- The drawbridge jump on physics -------------------------------------------------
//
// Tyler, 2026-12-26: "the max air / draw bridge jump needs some love. I think we need to make it more
// physics based and probably drop the roll; physics based in that it needs to account for speed of
// taxi and bridge angle in determining how far the taxi goes". The flights above were projectiles
// with the answer filled in: every drawbridge jump was put up to Loco's top speed, given a 30° lip
// kick, held between 10.5 and 17 up and refitted to come down in the first street past the far bank,
// so a crawl off an 8° leaf and a drift kick off a 45° one landed in the same few units.
//
// Free driving (`car.stuntFree`) now flies the drawbridge on `planJump` and nothing else:
//  - The taxi goes up the leaf at the speed it arrived with, the engine pulling it and `JUMP_G`
//    holding it back, so a steep leaf costs speed (game/freedrive.js, "up the leaf").
//  - It leaves at that speed along the ramp: `v cos` forward, `v sin` up. The up part is multiplied by
//    `JUMP_POP`, the springs letting go at the lip. It is a multiple, not an added angle, so a
//    flat leaf is still a flat road.
//  - One gravity after that, no floor, no ceiling and no landing spot. Length goes as the square of
//    the speed, so it is what a player feels first.
// Measured with tools/bridgejump.mjs; the table is in docs/river.md, "The bridge jumps, on physics".
//
// The two things it is not free to do: it never comes down where there is no road (`runway`, which
// takes forward speed off and leaves the arc's height and time alone), and the arms only give to a
// taxi that is going to clear the gap (`clearsGap`).
//
// The rails keep the assisted flights: an arc there is render-only on a lane, and has to end short of
// the next hold line. `?bridgeair=classic` puts the old flight and the flip back everywhere.
//
// The arches flew on it too for a day, and it was a loss: an arch is a gentle ramp, so the honest answer off
// one is 4 to 5 up, against the 10 or so of `planBigAir`. Tyler, 2026-12-27: "it was cooler previously". Big Air
// off an arch is `planBigAir` in every mode, roll and all.
export const JUMP_G = 38;
export const JUMP_POP = 1.4;
// The slam's reference: the vertical speed a kicked taxi comes down at off a mid-window leaf.
const JUMP_REF_VY = 24;
// How far the nose follows the arc once it is falling, and the most it may drop. On the way up it is
// all of the ramp's own angle, so the body does not jerk as the wheels leave.
const JUMP_FALL_FOLLOW = 0.5;
const JUMP_FALL_MAX = 0.5;
let bridgeAirOn = true;

/** `?bridgeair=classic`: the assisted flights and the double flip. */
export function setBridgeAir(name) {
  bridgeAirOn = name !== 'classic';
}
export const bridgeAir = () => bridgeAirOn;

/**
 * A jump off a ramp at `th` radians, `y0` up, at `v` along the ramp:
 * `{ phys, vx, vy, y0, th, t, len, natural, apex, xp, vyLand }`, lengths from the lip down to road
 * level. `runway` is how far there is road to come down on, from the lip.
 */
export function planJump(v, th, y0, runway = Infinity) {
  const vy = JUMP_POP * v * Math.sin(th);
  const vyLand = Math.sqrt(vy * vy + 2 * JUMP_G * y0);
  const t = Math.max(1e-3, (vy + vyLand) / JUMP_G);
  const natural = v * Math.cos(th) * t;
  const len = Math.max(1e-3, Math.min(natural, runway));
  const vx = len / t;
  return { phys: true, v, vx, vy, y0, th, t, len, natural, apex: y0 + (vy * vy) / (2 * JUMP_G), xp: (vx * vy) / JUMP_G, vyLand };
}

/** Height over the road, `x` units on from the lip. */
export function jumpHeightAt(plan, x) {
  const t = x / plan.vx;
  return Math.max(0, plan.y0 + plan.vy * t - (JUMP_G / 2) * t * t);
}

/** The body's pitch there: the ramp's own angle at the lip, nose down past the apex. */
export function jumpPitchAt(plan, x) {
  const vyNow = plan.vy - JUMP_G * (x / plan.vx);
  if (vyNow >= 0) return plan.vy > 1e-6 ? (plan.th * vyNow) / plan.vy : 0;
  return Math.max(-JUMP_FALL_MAX, JUMP_FALL_FOLLOW * Math.atan2(vyNow, plan.vx));
}

/**
 * One step of the run up to and up a leaf at `th`: the engine up to `top`, gravity down the slope.
 * Returns the new speed along the surface.
 */
export function climbStep(v, th, dt, { top, pull }) {
  const thrust = v < top ? Math.min(pull * dt, top - v) : 0;
  return Math.max(0, v + thrust - JUMP_G * Math.sin(th) * dt);
}

/**
 * Whether a taxi `run` units short of the hinge at `v` gets up the leaf and over the gap to the far
 * one. `rate` is how fast the leaf is still rising, rad/s.
 */
export function clearsGap(v, run, th, leafLen, { top, pull, rate = 0 }) {
  const dt = 1 / 60;
  let h = -run;
  for (let k = 0; k < 240; k++) {
    const on = h > 0;
    v = climbStep(v, on ? th : 0, dt, { top, pull });
    h += v * Math.cos(on ? th : 0) * dt;
    th += rate * dt;
    if (h >= leafLen * Math.cos(th)) {
      const gap = 2 * leafLen * (1 - Math.cos(th));
      // Level with the lip it left, where the far leaf's is.
      return (2 * v * Math.cos(th) * JUMP_POP * v * Math.sin(th)) / JUMP_G >= gap;
    }
  }
  return false;
}

// --- The ramp truck's ramp -----------------------------------------------------------
//
// Tyler, 2026-12-27: "a classic car trailer that's hooked up to like a semi that has sort of like a
// tilt to it, like it turns into a ramp ... of course, you being a taxi, you just drive straight up and
// launch off the ramp". (It is a flatbed with its bed tilted down now.)
//
// It is Big Air with a ramp in front: the same combo, slam, slow-mo and barrel roll, on the same constants (`AIR_G`, `AIR_POP`), leaving from the lip's height instead of the road.
//
// The honest answer off a 21 degree ramp, as the first one was, is a flight 4 to 6 up (`planJump` at 24 to 31 u/s), which
// is the arch jump that was tried on physics and put back ("it was cooler previously"), so this one
// starts where that ended up. The apex is over the lip and not over the road, so the climb is part of
// the height, and it tops out under Mega Air's 14.
const RAMP_APEX_MIN = 9;
const RAMP_APEX_MAX = 13.5;
// The nose goes from the ramp's angle to the flight's over this much of the flight, or the body jerks
// up as the wheels leave.
const RAMP_PITCH_BLEND = 0.12;

/**
 * The flight off a ramp's lip `y0` up at `v`: a parabola through the lip that is back on the road `len`
 * further on. `window` is where it may come down (`{ min, max }` from the lip), as `bigAirWindow`'s.
 */
export function planRampAir(v, y0, window = null, spin = 1) {
  v = Math.max(v, HOP_MIN_V);
  const pop = AIR_POP * Math.sqrt(v / AIR_REF_V);
  const apex = Math.min(RAMP_APEX_MAX, Math.max(RAMP_APEX_MIN, y0 + (pop * pop) / (2 * AIR_G)));
  // Up `apex - y0` and down `apex` under one gravity.
  const reach = Math.sqrt(apex - y0) + Math.sqrt(apex);
  const natural = v * reach * Math.sqrt(2 / AIR_G);
  const len = window ? Math.max(window.min, Math.min(window.max - v / 30, natural)) : natural;
  const k = (reach / len) ** 2;
  // `vy` is what it comes down at, which is what the slam scales by.
  return { ramp: true, v, y0, apex, len, k, xp: Math.sqrt((apex - y0) / k), natural,
    vy: 2 * Math.sqrt(apex * k) * v, ...rollPlan(v, len / v, spin) };
}

/**
 * Send `car` up a parked ramp: `run` is the road from here to the lip, `lip` and `y0` the ramp's own
 * length and height, `th` its angle. The whole flight is planned here, since the speed is held up it.
 */
export function launchRamp(car, { v, run, lip, y0, th, window, spin, roll = 0 }) {
  if (car.hopFrom != null) return;
  launchHop(car, true, { v });
  car.hopKind = 'ramp';
  car.airPlan = planRampAir(v, y0, window, spin);
  car.rampUp = { run, lip, y0, th, roll };
  car.hopLen = run + car.airPlan.len;
}

/** Is `car` still on the ramp rather than off the end of it? */
export const onRamp = (car) => car.hopFrom != null && car.hopKind === 'ramp'
  && car.travelled - car.hopFrom < car.rampUp.run;

/** `{ y, pitch, u }` of a car on a ramp hop: on the deck by its nose and tail, then on the parabola. */
function rampPose(car) {
  const { run, lip, th } = car.rampUp;
  const x = car.travelled - car.hopFrom - run;
  if (x < 0) {
    const at = (h) => Math.max(0, h) * Math.tan(th);
    const nose = at(lip + x + CAR_LEN / 2);
    const tail = at(lip + x - CAR_LEN / 2);
    return { y: (nose + tail) / 2, pitch: Math.atan2(nose - tail, CAR_LEN), u: 0, up: true };
  }
  const plan = car.airPlan;
  const u = Math.min(1, x / plan.len);
  const climb = -2 * plan.k * (x - plan.xp);
  const own = Math.max(-AIR_PITCH_MAX, Math.min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * Math.atan(climb)));
  const w = Math.min(1, u / RAMP_PITCH_BLEND);
  return { y: Math.max(0, plan.apex - plan.k * (x - plan.xp) ** 2), pitch: th + (own - th) * w, u, up: false };
}

/** How far through the air part of a jump off a ramp the taxi is, 0 to 1; 0 while still on the ramp. */
export function airProgress(car) {
  if (car.hopFrom != null && car.hopKind === 'ramp') return rampPose(car).u;
  const plan = car.megaPlan;
  if (car.hopFrom == null || !plan?.phys) return 0;
  return Math.min(1, Math.max(0, (car.travelled - car.airFrom) / plan.len));
}

/** The front flip's angle, in radians (negative: nose over), `v` of the way through the flight. */
export function megaFlipAt(v) {
  if (bridgeAirOn) return 0;
  if (v <= FLIP_FROM || v >= flipTo) return 0;
  const k = (v - FLIP_FROM) / (flipTo - FLIP_FROM);
  return -Math.PI * 2 * flipTurns * k * k * (3 - 2 * k);
}

/** How long `car`'s current arc is, in units of travel. */
const hopLenOf = (car) => (car.hopKind === 'bridge' || car.hopKind === 'ramp' ? car.hopLen
  : car.hopBig ? (car.airPlan?.len ?? DRIFT_LAUNCH_LEN) : HOP_LEN);

/**
 * How high the taxi is over the road on whatever arc it is on, for sim/collisions.js. The drift
 * launch's is a sine of its progress; the bridge jump's has a ramp in front of it and is whatever
 * the pose last put it at.
 */
export function airborneHeight(car) {
  if (car.hopFrom == null) return 0;
  if (car.hopKind === 'bridge') return car.stuntAir ?? 0;
  if (car.hopKind === 'ramp') return rampPose(car).y;
  if (car.hopBig && car.airPlan) return airHeightAt(car.airPlan, hopProgress(car));
  return (car.hopBig ? DRIFT_LAUNCH_HEIGHT : HOP_HEIGHT) * Math.sin(Math.PI * hopProgress(car));
}

// --- The ramp -----------------------------------------------------------------
//
// A barricade is a ramp, and hitting one launches the taxi. The arc is *rendered only*: car.s,
// car.lane, the turn decision, following distance and the collision test all carry on exactly as
// if the car were on the tarmac, which is what stops a stunt being able to break the sim.
//
// **Paced by distance, not by time** — the same lesson the Loco weave and the front-wheel ease
// both record. A half-second hop covers 4.25 units at cruise and 11.5 in overdrive, and 11.5 is
// nearly a whole 12-unit lane: the taxi would still be in the air at `holdS`, where it decides
// its next turn. A fixed 6-unit arc lands in the same place at any speed, and freezes if the car
// stops.
// 5.5 rather than the original 6.0 because the barricade moved: pushing BARRIER_S out to 2.1 to
// get the ramp's toe out of the junction box lands the taxi at 2.1 + 6.0 = 8.1 on a 12-unit lane
// whose hold line is at 8.6, and half a unit is not enough slack to be sure of. At 5.5 it touches
// down at 7.6 with a clear unit in hand. The two numbers are a chain — probe.mjs asserts the margin
// rather than just the outcome, so moving either one alone fails loudly.
export const HOP_LEN = 5.5;

// Height is free of that chain — it is the *span* that has to land before the hold line, and the
// apex costs nothing but air. 1.55 was under half a car length and about 12px at play zoom, which
// at a 3/4 camera is a lift rather than a jump: the taxi's own shadow never separated from it far
// enough to say the wheels had left the road. 2.75 is most of a car length and about 21px, and the
// shadow gap is what sells it.
const HOP_HEIGHT = 2.75;
const HOP_PITCH = 0.34;     // nose up off the ramp, level at the apex, nose down into the landing

// Touchdown — the one moment the car is allowed to look like it has springs under it, and three
// things at once rather than one curve: the body **squats** into the hit, **rebounds** three times
// under a decaying envelope, and rocks in **pitch** and **roll** while it does.
//
// The pitch half is an impulse into the spring the frame loop already runs (ζ ≈ 0.4, see the
// rocking block) rather than a second hand-animated curve, which is what lets a landing taken
// while braking come out as one motion instead of two fighting over the same axis.
//
// **Paced by a clock, unlike the arc above it**, and the difference is not an inconsistency. The
// hop is distance-paced because it has to come down before the hold line, so where it ends is the
// whole constraint. A bounce ends wherever it likes: nothing downstream reads it, it moves the
// rendered group and nothing else. What it models is a spring settling, and a spring settles in
// seconds — paced over 3.4 units instead, it ran 0.4s at cruise and 0.15s in overdrive, which is
// nine frames for two rebounds and lands somewhere between a flicker and nothing at all.
//
// The window went 0.42 → 0.70 and the two rebounds became three when the arched bridges started
// launching a boosting taxi (see the Loco arch jump in the frame loop). A barricade hop is one
// beat in a street full of other things happening; a bridge jump is the whole shot — the camera is
// looking at a car in the air over a river with nothing else in frame — and it landed on a curve
// that was spent in a quarter of a second. Three rebounds of 0.46 → 0.22 → 0.11, each about half
// the last, is the thing that reads as a suspension settling rather than as a single hop.
export const BOUNCE_DUR = 0.70;
const BOUNCE_HEIGHT = 0.80;   // rebound amplitude, before the envelope
const BOUNCE_CYCLES = 3;      // rebounds. A whole number of half-periods, so the curve ends at 0
const BOUNCE_DECAY = 2.2;     // e-folds across the window: 1.00 → 0.48 → 0.23 → 0.11 per cycle

// How far the body compresses *below* the road on the first hit, on the same envelope. Asymmetric
// against BOUNCE_HEIGHT above it, and physically so: a rebound is limited by nothing, a
// compression is limited by the suspension running out of travel.
//
// It is spent against the `lift` term the frame loop adds to keep a pitched body's low edge out of
// the tarmac, which is up at 0.15 while the nose is down — so 0.34 of squat renders as **0.17** of
// the car actually below the road (1.3px at play zoom), and the visible half of it is the *drop*
// rather than the depth. Raising it to buy back the cancellation is the wrong knob: the two are in
// antiphase for the first three frames only, and what the rest of the curve would get is a car
// with its wheels buried.
const BOUNCE_SQUAT = 0.34;

// rad/s into pitchV, and rad into the roll. ω ≈ 7.75 under ζ ≈ 0.4, so the pitch impulse peaks the
// nose 7.0° down about 0.15s in — the same beat as the first rebound, which is the point: the car
// comes up on its springs and drops its nose in one motion.
//
// The roll is a **fixed sign** and not a rolled one. A landing is symmetric, so the direction is
// arbitrary; picking one keeps it deterministic and, more to the point, keeps it out of the run's
// rng streams, where a new draw reshuffles every generator downstream of it. Its two cycles
// against the vertical's three is what stops the two reading as one animation — in lockstep the
// body looks stamped rather than sprung.
const BOUNCE_PITCH = 1.7;
const BOUNCE_ROLL = 0.05;
const BOUNCE_ROLL_CYCLES = 2;

/**
 * The envelope both landing curves decay under. 1 at touchdown, and — because the cycle counts are
 * whole numbers of half-periods — the sine it multiplies is 0 at the far end, so neither curve
 * needs a taper to avoid snapping back to the road.
 */
function bounceEnvelope(u) {
  return Math.exp(-BOUNCE_DECAY * u);
}

/**
 * Height of the landing bounce, `t` seconds after touchdown. Zero outside the bounce, **negative**
 * while the body is compressed — see BOUNCE_SQUAT.
 *
 * `-sin` rather than `|sin|`: the first half period is the compression, which is what a landing
 * does first and what the old curve had no way to say. `|sin|` under a linear decay was two
 * rebounds and no squat at all, so the car met the road and immediately rose off it.
 *
 * Exported so tools/probe.mjs can assert the curve itself — measuring it off the rendered taxi
 * means measuring the speed bob and the pitch lift too, and at overdrive those are three times the
 * size of the thing being measured.
 */
export function landingBounce(t) {
  const u = t / BOUNCE_DUR;
  if (u < 0 || u >= 1) return 0;
  const swing = -Math.sin(Math.PI * 2 * BOUNCE_CYCLES * u);
  return bounceEnvelope(u) * swing * (swing > 0 ? BOUNCE_HEIGHT : BOUNCE_SQUAT);
}

/**
 * The body rocking side to side through the same landing, in radians. Positive is a lean to the
 * car's right, the same sense as the corner lean it is summed with.
 */
export function landingRoll(t) {
  const u = t / BOUNCE_DUR;
  if (u < 0 || u >= 1) return 0;
  return bounceEnvelope(u) * Math.sin(Math.PI * 2 * BOUNCE_ROLL_CYCLES * u) * BOUNCE_ROLL;
}

// --- The drift launch ---------------------------------------------------------
//
// The arch jump's big brother: a drift kick still being carried when the taxi reaches the hump
// leaves it on a launch rather than a hop. Same `hopFrom` arc, same distance pacing, same landing
// event — only the numbers move, so everything that asks "is the taxi airborne" still asks one
// field. `car.hopBig` says which arc it is.
//
// **The length is a junction, not a feel.** Launched where the ordinary hop is (half a hop short of
// the crest, 3.25 into a 12-unit deck lane), 20 units of flight clears the rest of the deck and the
// whole box on the far bank — 8 wide, 10.67 where the bank road is an arterial — and comes down
// 3.25 or 0.6 into the next street, five units clear of its hold line either way. That is what the
// screenshot asked for: up off the hump, over the far bank, slammed onto the pavement past it. It
// does mean the taxi crosses a junction in the air, so the launch only fires when the exit there is
// **straight on** — a route turning at the far bank would bend the arc sideways in mid-air.
//
// **The height is a camera number,** like ARCH_RISE: `6.45h` px at play zoom, so 10 is ~65px, the
// best part of two blocks of tower and four times the ordinary hop's apex.
//
// At a 31 u/s kick, 20 units of flight is 0.65s of sim — the slow-mo in main.js (`launchTimeScale`)
// is what stretches that into a hang. Nothing under the taxi can touch it while it is up there
// (sim/collisions.js skips it above DRIFT_LAUNCH_CLEAR), and the brake is deaf: a car with its
// wheels off the ground has nothing to brake against, and a distance-paced arc on a stopping car is
// a taxi parked ten units up.
export const DRIFT_LAUNCH_LEN = 20;
export const DRIFT_LAUNCH_HEIGHT = 10;
const DRIFT_LAUNCH_PITCH = 0.5;
// How far past the end of a kick's carry the hump still counts it, in units of travel. The carry is
// a clock (DRIFT_CHAIN.carry) and the bridge is a place, and the two only met when the drift was
// the turn *onto* the deck: a tier-1 kick out of the corner one block back crosses ~24 units of
// road before the launch point and its 0.6s at 30.9 u/s covers 18.5 — so it ran out ~5.5 units
// short and flew the ordinary hop, with the taxi still visibly going at the kick's speed (Tyler,
// 2026-10-13: "sometimes a max air combo isn't triggered when I think it should be"). 12 covers
// that block with room for an arterial's wider box, and stays well short of two blocks (~44).
// A carry cut short — braked, turned, crashed — clears it; only one that ran out on its own counts.
// The sandbar river stands every bridge `BANK_LAND` further from its bank road, so the corner is that
// much further back: without it here the same kick flew the ordinary hop.
export const DRIFT_LAUNCH_GRACE = 12 + BANK_LAND;
// A route that turns at the far bank used to cost the launch outright: the flight crosses that
// junction in the air, so `big` asked for a straight exit and a turning route flew the ordinary hop
// (Tyler, 2026-11-27: "if you drift a corner and then hit a bridge, but your route has you taking a
// hard right or left you won't unlock the combo"). The router's tilt (BIG_AIR_TILT, game/route.js)
// already sends 75% of bridge routes straight on; the other quarter *have* to turn there. Measured
// with tools/bigair-turn.mjs — a kicked taxi put on every arched deck of six cities with a route
// for each exit: straight 21 of 21 launched, a turn 0 of 48.
//
// So the kick wins. A taxi carrying a kick onto the hump flies straight over the far bank whatever
// the route said, and the junction drops the route there the way an overtake does (`detoured`), so
// main.js re-plans from the street it lands in. That is the player's move, not the game steering:
// the drift is the choice, and the price is the block or two the re-plan costs on the clock.
// `?bigair=classic` gives the turn back to the route, and the launch with it.
let bigAirDetour = true;

/** `?bigair=classic` lets a route's turn at the far bank cancel Big Air; anything else flies it. */
export function setBigAirStyle(name) {
  bigAirDetour = name !== 'classic';
}
/** Above this much air the taxi is over the traffic rather than in it. A car roof is ~1.5. */
export const DRIFT_LAUNCH_CLEAR = 1.6;

// --- Big Air, flown on physics --------------------------------------------------
//
// Tyler, 2026-12-05: "we need to make max air physics based; it feels super scripted atm". It was:
// every Big Air was the same 20-unit `sin` arc, ten units tall, the same `cos` pitch and the same
// smoothstep roll, whatever the taxi hit the hump at. A tier-3 kick at 37 u/s and a tier-1 at 31
// drew identical flights.
//
// Now the launch is a projectile. Gravity is one constant (`AIR_G`), and the taxi leaves the hump
// with its own horizontal speed and a vertical pop that grows with it. The pop goes as the square
// root of the speed rather than with it: the hump is short, and a faster car spends less time on it
// being thrown up. So the flight time goes as sqrt(v), the length as v^1.5 and the apex as v. Both
// constants are pinned by the flight that used to be scripted: 31 u/s (a tier-1 kick) still flies
// DRIFT_LAUNCH_LEN long and DRIFT_LAUNCH_HEIGHT tall, which gives g = 192 u/s^2 and a pop of
// 62 u/s. That is roughly 25 g in real units, and it has to be: the flight is 0.65 s of sim, and
// main.js's slow-mo is what stretches it into a hang.
//
// Measured at the shipped kicks: tier 1 (31 u/s) 20 long / 10 up, tier 2 (34) 23 / 11, tier 3 (37.6)
// 26.7 / 12.1 before the assist, a slow Loco launch (24) 13.6 / 7.7.
//
// **The landing assist** is the one thing physics does not get to decide. The sim never leaves its
// lane (the arc is render-only), so wherever the arc ends is where the taxi is on the road, and it
// has to be on the street past the far bank: clear of the junction box it flew over, short of the
// next hold line (see DRIFT_LAUNCH_LEN for why). `bigAirWindow` measures that window off the
// network at the launch, and a flight that would land outside it is refitted to the nearest end of
// it *keeping its apex*: the height is the part a player reads as speed, and the length is the
// part they cannot judge from a 3/4 camera. Refitting a fixed apex to a shorter length means a
// stronger gravity (`8 h v^2 / L^2`), never more than the window's slack — about 1.3x on a side
// street. `?airphysics=classic` puts the scripted arc back.
const AIR_REF_V = 31;
const AIR_G = (8 * DRIFT_LAUNCH_HEIGHT * AIR_REF_V ** 2) / DRIFT_LAUNCH_LEN ** 2;
const AIR_POP = (4 * DRIFT_LAUNCH_HEIGHT * AIR_REF_V) / DRIFT_LAUNCH_LEN;
// The apex is a camera number at both ends: under 7 the slam stops reading as Big Air next to the
// ordinary hop's 2.75, and over 13 the taxi is crowding Mega Air's 14, which is meant to be the
// most the game ever does.
const AIR_APEX_MIN = 7;
const AIR_APEX_MAX = 13;
// The window past the far bank's junction, in units of travel off the start of the next street.
// 0.6 is where the scripted arc came down past an arterial's box and never hit anything; 1.5 short
// of the hold line is the probe's margin plus half a unit.
const AIR_LAND_MIN = 0.6;
const AIR_LAND_HOLD = 1.5;
// The body points along its own velocity, like a dart, but only part of the way: all the way, the
// launch is a 63-degree nose-up and reads as a car standing on its tail. 0.45 of it is the old
// launch pitch (0.5 rad) at the reference flight, and unlike the old `cos` it swings fastest
// through the apex, which is where a thrown thing turns over.
const AIR_PITCH_FOLLOW = 0.45;
const AIR_PITCH_MAX = 0.62;
// The barrel roll spins at a rate, not along a curve. A body in the air keeps the spin the launch
// gave it, so the roll runs at constant angular speed through the middle of the window and only
// ramps at the two ends (`AIR_SPIN_RAMP` of the window each): spun up off the ramp, and caught by the
// assist so it lands on its wheels. The rate scales with the launch speed — a harder kick throws a
// harder spin — and the turn count is however many whole turns that rate fits into the window: one
// at every shipped kick, two from about 45 u/s (only reachable with the 🎛 kick tuned up).
const AIR_SPIN_RAMP = 0.18;
let airPhysicsOn = true;

/** `?airphysics=classic` flies Big Air on the old fixed arc; anything else is a projectile. */
export function setAirPhysics(name) {
  airPhysicsOn = name !== 'classic';
}

/**
 * Where a Big Air launched at (x, z), heading `dz` (+1 or -1) along an arched span, may come down:
 * `{ min, max }` in units of travel from here, or null when the span has no straight exit to land
 * on. Off the network rather than the grid, so it reads the far bank's real box width and the next
 * street's real length.
 */
export function bigAirWindow(x, z, dz) {
  const net = cityNetwork();
  let deck = null;
  let off = Infinity;
  for (const lane of net.lanes) {
    const a = lane.path.at(0);
    const b = lane.path.at(lane.length);
    if (Math.abs(a.x - b.x) > 0.5 || Math.sign(b.z - a.z) !== dz) continue;
    if (z < Math.min(a.z, b.z) - 0.5 || z > Math.max(a.z, b.z) + 0.5) continue;
    const d = Math.abs(x - a.x);
    if (d < off) { off = d; deck = lane; }
  }
  if (!deck || off > 3) return null;
  const on = deck.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
  const beyond = on && net.laneById.get(on.outLane);
  if (!beyond) return null;
  const start = Math.abs(beyond.path.at(0).z - z);
  const hold = beyond.length - STOP_SETBACK - AIR_LAND_HOLD;
  return { min: start + AIR_LAND_MIN, max: start + Math.max(AIR_LAND_MIN, hold) };
}

/**
 * The flight a Big Air launched at `v` flies: `{ v, len, apex, vy, g, natural, turns, spin }`.
 * `window` is `bigAirWindow`'s answer (or null for none, which flies the physics as it comes);
 * `spin` is the roll's direction, +1 or -1. Exported for the probe.
 */
export function planBigAir(v, window = null, spin = 1) {
  v = Math.max(v, HOP_MIN_V);
  let vy = AIR_POP * Math.sqrt(v / AIR_REF_V);
  let g = AIR_G;
  let apex = (vy * vy) / (2 * g);
  if (apex < AIR_APEX_MIN || apex > AIR_APEX_MAX) {
    apex = Math.min(AIR_APEX_MAX, Math.max(AIR_APEX_MIN, apex));
    vy = Math.sqrt(2 * g * apex);
  }
  const natural = (2 * v * vy) / g;
  let len = natural;
  // Less one 30 fps frame of travel off the far end: touchdown is seen on the first frame past the
  // arc's end, and at 45 u/s that frame alone is 0.75 of a 4-unit margin.
  if (window) len = Math.max(window.min, Math.min(window.max - v / 30, natural));
  if (len !== natural) {
    // The assist: same apex, refitted length (see AIR_LAND_*).
    g = (8 * apex * v * v) / (len * len);
    vy = (4 * apex * v) / len;
  }
  return { v, len, apex, vy, g, natural, ...rollPlan(v, len / v, spin) };
}

/**
 * The roll a flight of `flight` seconds launched at `v` has in it: `{ turns, spin }`. One turn at the
 * reference rate fills the scripted roll's window (BARREL_FROM to BARREL_TO) of the reference flight;
 * the rate goes with the speed, so the turns that fit are rate x flight time.
 */
function rollPlan(v, flight, spin) {
  const refFlight = DRIFT_LAUNCH_LEN / AIR_REF_V;
  const turns = Math.max(1, Math.floor(((v / AIR_REF_V) * flight) / refFlight + 0.15));
  return { turns, spin: spin < 0 ? -1 : 1 };
}

/** Height over the road `u` of the way through a planned flight: the parabola itself. */
const airHeightAt = (plan, u) => 4 * plan.apex * u * (1 - u);

/** The physical roll, in radians, `u` of the way through a planned flight. */
function airRollAt(plan, u) {
  if (!barrelRollOn || u <= BARREL_FROM || u >= BARREL_TO) return 0;
  const k = (u - BARREL_FROM) / (BARREL_TO - BARREL_FROM);
  const a = AIR_SPIN_RAMP;
  // A trapezoid of angular speed: up over `a`, flat, down over the last `a`. Its integral, scaled to
  // end at exactly `turns` whole turns.
  const norm = 1 - a;
  let s;
  if (k < a) s = (k * k) / (2 * a * norm);
  else if (k > 1 - a) s = 1 - ((1 - k) * (1 - k)) / (2 * a * norm);
  else s = (k - a / 2) / norm;
  return plan.spin * Math.PI * 2 * plan.turns * s;
}

// --- A hop always comes down ------------------------------------------------------
//
// The arc is distance-paced (see HOP_LEN), and a distance-paced arc on a car that stops is a car
// parked in mid-air. The drift launch was made deaf to the brake for exactly that reason; the
// ordinary hop was not, and the arch jump is where it showed (Tyler, 2026-10-14: "you stop
// mid-hump or you slow down before the hump, the car sort of gets stuck in a little jump
// sequence"). Measured: boosting onto the hump and braking at once launched the hop at 10 u/s and
// stopped the taxi 3.5 units up over the crest, where it hung for as long as the pedal was held —
// 121 frames of air — rocking on the pitch spring, and then finished the arc from a standstill.
//
// Three things close it, and each covers a case the others cannot:
//  - **The brake is deaf for every hop**, not just the drift launch.
//  - **The arch only launches a taxi going at least HOP_MIN_V.** Slowed to a crawl before the
//    hump, the launch fired anyway and the hop played out at walking pace. Cruise speed is the
//    line: below it the arch is a road, the same as it is for a taxi that is not boosting.
//  - **The arc never runs slower than HOP_FLOOR_V**, whatever the car does underneath it. A leader
//    the taxi closes on in the air can still hold it to nothing, and the brake is not the only
//    way to lose speed; past this floor the hop finishes on a clock and the taxi comes down where
//    it is. Half of cruise, not cruise: a barricade hop at cruise dips under SPEED for a frame at
//    the turn's hand-over, and a floor at SPEED shortened it to 5.39 against HOP_LEN 5.5. At half
//    it never touches a hop at speed, and the longest a stopped taxi can stay up is 1.3s.
//
// `?hop=classic` puts the old arc back.
export const HOP_MIN_V = SPEED;
const HOP_FLOOR_V = SPEED / 2;
let hopFloorOn = true;

/** `?hop=classic` lets a hop stall in the air again; anything else always lands. */
export function setHopStyle(name) {
  hopFloorOn = name !== 'classic';
}
// The slam. Scales the landing's squat, rebound and pitch kick: a body coming down from ten units
// compresses its springs to the stops, and the ordinary landing's 0.34 of squat on that drop reads
// as a car that weighs nothing.
const DRIFT_SLAM = 1.8;

// --- The barrel roll -------------------------------------------------------------
//
// Big Air's flourish (Tyler, 2026-10-12: "for the max air combo — could we add a barrel roll to
// the taxi?"). The drift launch is the jackpot step on the combo meter, and until now it was a
// very tall hop: up, level, down. One full turn about the car's own long axis, render-only like
// the rest of the arc. `?barrelroll=classic` keeps the old flight.
//
// **Inside the arc, not across it.** It starts BARREL_FROM in, so the takeoff still reads as a
// car leaving a ramp, and is level again by BARREL_TO, so the slam lands on the wheels — a roll
// still turning at touchdown buries the roof and hands the landing's dust and sparks to a car on
// its side. Between the two it eases in and out (smoothstep), and since `launchTimeScale` in
// main.js is slowest at u = 0.5, the middle of the turn is the part played in slow motion.
//
// **About the body's middle, not its origin.** The taxi's origin is at road level, so rolling
// about it swings the whole car in a 1.5-unit circle around its own wheels, which reads as a
// fairground ride. BARREL_PIVOT is half the rear deck's height (`TAXI_ROLL_PIVOT`), roughly where the mass is.
//
// The direction is fixed rather than drawn, for the reason BOUNCE_ROLL gives: the run's rng
// streams stay untouched.
const BARREL_FROM = 0.12;
const BARREL_TO = 0.78;
const BARREL_PIVOT = TAXI_ROLL_PIVOT;
let barrelRollOn = true;

/** `?barrelroll=classic` puts the level drift launch back; anything else rolls. */
export function setBarrelRoll(name) {
  barrelRollOn = name !== 'classic';
}

/** The barrel roll's angle, in radians, `u` of the way through a drift launch. 0 outside it. */
export function barrelRollAt(u) {
  if (!barrelRollOn || u <= BARREL_FROM || u >= BARREL_TO) return 0;
  const k = (u - BARREL_FROM) / (BARREL_TO - BARREL_FROM);
  return Math.PI * 2 * k * k * (3 - 2 * k);
}

/**
 * Launch `car` off a ramp. Idempotent while already airborne — a second barricade doesn't stack.
 * `big` is the drift launch (see DRIFT_LAUNCH_LEN) rather than the ordinary hop.
 */
export function launchHop(car, big = false, { v = car.v, dz = null, spin = 1 } = {}) {
  if (car.hopFrom != null) return;
  car.hopFrom = car.travelled;
  car.hopBig = big;
  car.hopSeenAt = null;
  car.airPlan = null;
  car.megaPlan = null;
  if (big && airPhysicsOn) {
    // Heading along the span: the caller knows (free driving squares the yaw onto it); on the rails
    // it is the lane's direction.
    const dir = dz ?? (car.d != null ? dirSign(car.d) : Math.sign(-Math.sin(car.yaw)) || 1);
    car.airPlan = planBigAir(v, bigAirWindow(car.x, car.z, dir), spin);
  }
}

/** Whether `car` is in the air on the drift launch, rather than an ordinary hop or the road. */
export const onDriftLaunch = (car) => car.hopFrom != null && car.hopBig === true;

/** How far through its arc the taxi is, 0 to 1, or null on the ground. */
export function hopProgress(car) {
  if (car.hopFrom == null) return null;
  return Math.min(1, (car.travelled - car.hopFrom) / hopLenOf(car));
}

// Cops standing across a street on a brake check, rebuilt each frame — `{ axis, line, s, dir }`,
// the same shape as the presence above. A brake check skids to rest on the road's centreline
// (see SLEW_* below), and a 45° body there reaches 1.8 into the oncoming lane against an oncoming
// car's flank at 1.15: nothing but the taxi is collision-tested, so without this the oncoming
// queue drove through it. The oncoming car pulls over for it — see PULLOVER_* below.
let laneBlocks = [];

// --- Pulling over for a brake check ---------------------------------------------
//
// A cop slewed across the road on a brake check reaches into the oncoming lane (see SLEW_* below),
// and nothing but the taxi is collision-tested — so the oncoming car pulls over for it. It dives
// PULLOVER_LATERAL for the kerb and rides up onto it, outer wheels up, so the body leans *toward
// the road* and lifts by part of KERB_H.
//
// This used to be a siren's too: the patrol cruiser was a scripted car on a rail that could not
// queue, so every car in its lane had to get out of its way, and it dodged toward the centreline to
// meet them. The cruiser is an ordinary car in traffic now (game/patrol.js) and queues like one, and
// a chasing cop clears its lane the way the boosting taxi does — `scatter` — so the brake check is
// the one stopped obstacle left that nothing else would resolve.
const PULLOVER_RANGE = 34;        // how far ahead the stopped cop is felt
const PULLOVER_CLEAR = 7;         // how far past the cop the car gets before it lets go
const PULLOVER_LATERAL = 1.5;     // pull-over at full yield; 1.15 is where the kerb face starts
const PULLOVER_BRAKE = 0.5;       // fraction of cruise shed while pulled over
const PULLOVER_MOUNT = 0.6;       // fraction of KERB_H the body rides up on the kerb
const PULLOVER_ROLL = 0.11;       // radians of lean toward the road, outer wheels up
// Eased rather than distance-paced, which is a deliberate departure from the weave and the pass.
// Both of those freeze a stopped car on purpose; this one must not, because the car it reacts to is
// itself stopped. Rise is quicker than release so the car dives for the kerb and drifts back out.
const PULLOVER_RISE = 5;
const PULLOVER_FALL = 2.2;

// --- Pulling over for the taxi's fake siren --------------------------------------
//
// The shop's stick-on light (game/fakesiren.js), for the 10 s it runs: every car ahead on the taxi's street,
// both ways, pulls up on the kerb, stops, and drives on once the taxi is by. Tyler, 2026-12-27: "Traffic would
// pull off the road / stop moving / out of the way?" Not `clearAhead`, a real siren's rule, which has the
// car in front speed off up the same lane.
//
// One rule, and nothing in it about how well the player is doing: a car on that street, `drive`, inside
// SIREN_RANGE, moves over. **What does not**: a box truck (it doesn't fit), a car already in a junction, one on a
// bridge (there is no kerb there, only the railing; it goes on to the far bank and pulls over there), cops, and
// cars in the middle of somebody's scene.
//
// Further over than the brake check's pull-over, which is 1.5 because it only has to clear a slewed bumper:
// this one is for being driven *past* on the car's own lane line, so it has to clear the 2.31 of the two
// collision circles. Its outer side is then 5.73 off an ordinary street's centreline against 6.1 for the shopfronts.
const SIREN_RANGE = 44;          // how far ahead it is heard: 1.3s at the overdrive top, 2.3 at boost cruise
const SIREN_PAST = 6;            // how far behind the taxi a car waits before it drives on
const SIREN_LATERAL = 2.6;
const SIREN_COS = Math.cos((50 * Math.PI) / 180); // how far off the street's line the taxi can point and be on it
const SIREN_MIN_V = 2;
const SIREN_HOLD = 0.5;          // s a car stays over once nothing is asking it to: a taxi that swings its nose for a moment is not two trips
// A critically damped spring each way (1/s): over in about 0.6s, and back out paced by the road the car covers.
const SIREN_OVER = 7;
const SIREN_BACK = 3.2;
const SIREN_STEER_V = 9;         // the least speed its nose is turned as if at, so one stopped at a red turns out too
// Past this much of the way over, the taxi on rails drives by rather than queueing behind it.
const SIREN_CLEAR = 0.9;
// And the taxi on rails keeps to the middle meanwhile: its weave comes in and moves off the kerb side, where
// 0.52 of it would be into the cars it has just cleared. Not on top of an overtake, where the middle is behind it.
const SIREN_MID = 0.45;
let sirenRun = null;             // { x, z, fx, fz } of the taxi while the light is running
const asideNow = (car) => car.aside > SIREN_CLEAR;

/** Is the taxi's fake siren asking this car to pull over? */
function sirenAsks(car) {
  if (!sirenRun || car.isTaxi || car.isTruck || car.police || car.racer || car.gloved || car.uturn
    || (car.guest && !car.robo) || car.crashed || car.staged || car.state !== 'drive' || car.holdsLine || !car.lane) return false;
  const dx = car.x - sirenRun.x;
  const dz = car.z - sirenRun.z;
  if (Math.abs(dx) + Math.abs(dz) > SIREN_RANGE * 1.42) return false;
  const banks = riverBanks();
  if (banks && car.z > banks.z0 - CAR_LEN && car.z < banks.z1 + CAR_LEN && !isXAxis(car.d)) return false;
  const t = car.lane.path.tangentAt(car.s);
  const l = Math.hypot(t.x, t.z) || 1;
  const on = (sirenRun.fx * t.x + sirenRun.fz * t.z) / l;
  if (Math.abs(on) < SIREN_COS) return false;
  const ahead = ((dx * t.x + dz * t.z) / l) * Math.sign(on);
  if (ahead > SIREN_RANGE || ahead < -SIREN_PAST) return false;
  // The same street: from one kerb lane to the far kerb, and the next street over is 22 units away.
  return Math.abs(dx * t.z - dz * t.x) / l < 2 * (isXAxis(car.d) ? halfRoadX(car.j) : halfRoadZ(car.i));
}

/** Move `car` toward the kerb while it is asked to, and back out as it drives on. */
function stepAside(car, dt) {
  if (car.state !== 'drive') car.asideT = 0;
  else if (sirenAsks(car)) car.asideT = SIREN_HOLD;
  else car.asideT = Math.max(0, car.asideT - dt);
  const over = car.asideT > 0;
  if (!over && car.aside < 0.001) { car.aside = car.asideV = car.asideSlope = 0; return; }
  // Out on a clock and back by the road: a car let go in a queue waits on the kerb until it can pull out.
  const w = over ? SIREN_OVER : SIREN_BACK;
  const step = over ? dt : dt * Math.min(1, car.v / 4);
  if (step > 0) {
    car.asideV += (w * w * ((over ? 1 : 0) - car.aside) - 2 * w * car.asideV) * step;
    const to = Math.max(0, Math.min(1, car.aside + car.asideV * step));
    car.asideSlope = (-(to - car.aside) * SIREN_LATERAL) / (Math.max(car.v, SIREN_STEER_V) * dt);
    car.aside = to;
  } else car.asideSlope = 0;
}

// --- Scatter ------------------------------------------------------------------
//
// Loco Mode's premise is that the city yields: the junction ahead flips to the taxi's axis and
// cross traffic balks. The one thing that never yielded was the car directly in front, and that
// is what actually takes the mode's speed away. Measured over 12 minutes of continuous boosting
// at the default density, the taxi spent 9% of its frames queued at BOOST_GAP behind an 8.5 u/s
// ambient car — a 55% speed cut with the button still held — rising to 25% at ?cars=40. Signals
// accounted for 0.0%; the priority hold was already doing its job.
//
// The taxi cannot go round. The lane is 4 wide against a 2.31 collision envelope, which is the
// whole reason the centreline overtake was abandoned (see sim/collisions.js). So the traffic
// moves instead: a car with the boosting taxi on its bumper floors it, and takes the next turn
// it can rather than staying on the taxi's road. The first buys the ~1s to the junction with no
// speed drop, the second is what actually clears the lane.
//
// Trucks never scatter. A 5.6-unit box flooring it to 2.0x cruise and skittering off at the next
// junction reads as weightless — the panic flee is a car-sized reaction. A truck ahead is simply
// an obstacle Loco Mode has to pass or follow, same as it treats the truck's speed everywhere
// else (TRUCK_SPEED, TRUCK_CORNER_SPEED above).
const SCATTER_RANGE = 40;      // how far back the taxi is felt — two blocks, ~2s at boost speed
const SCATTER_SPEED = 2.0;     // multiplier on cruise while fleeing. Just under the taxi's 2.2, so
                               // it still closes and the flee reads as *not quite enough*.
const SCATTER_STRAIGHT_W = 0.04;  // what the "carry straight on" turn weight collapses to

// --- The chase ----------------------------------------------------------------
//
// A cop car running the taxi down during a bank robbery (game/robbery.js). It is two things and
// **neither of them is new machinery**: a route, which the one routing branch already drives, and
// a multiplier on this car's cruise ceiling, which `cruiseCapFor` already composes three of.
//
// Everything else about a chasing cop is an ordinary car. It queues, it indicates, it stops at
// reds, it yields, it can be crashed into — and that last one is the whole point of making it
// chase: the danger is not that a cop catches you, it is that four of them are now driving at
// wherever you are, and a boosting taxi meets them head on.
//
// **2.55x, which is over the flee's 2.0 and just under the boosting taxi's 2.6.** A cop cruises at
// 21.7 against a boosting taxi's 22.1, so a player on the pill outruns them — barely, on a
// straight, and not at all once the taxi's overdrive band opens — and a player off it does not. That gap is the mode: the chase is what makes Loco Mode the answer to the event, and the
// wreck is what makes it a gamble. Level with the taxi it would be a guaranteed loss for anyone
// who ever lifts off; faster still and there would be no point in the pill.
//
// It was 1.9 — *under* the flee — and the ordering was the bug rather than the magnitude. A cop
// now clears its own lane (see the scatter block in `update`), and a car told to flee runs at
// SCATTER_SPEED, so a ceiling below that meant the cop opened a gap in front of itself and then
// could not drive into it: it spent the chase following, at the speed of the car it had just
// frightened. Anything that clears a lane has to be able to outrun what it clears. 2.4 is the
// midpoint of the only band that satisfies both ends, and both ends are asserted in the probe.
const CHASE_SPEED = 2.55;

/**
 * How many cop cars a robbery puts on the road, and therefore how much buffer headroom the
 * instanced meshes reserve for them.
 *
 * It lives here rather than in game/robbery.js because it is two facts that must not drift apart:
 * the event's car count, and the number of slots the vehicle meshes are sized for over and above
 * the density ramp's own ceiling. `game/robbery.js` imports it rather than keeping its own.
 *
 * Four is what a five-block city can show at once. At play zoom a block is about a third of a
 * phone's frame, so four cars converging on the player puts one or two in shot at any moment
 * without the road ever reading as a parade — and six was measured against four and bought four
 * points of "a cop in the road ahead" and nothing else.
 */
export const POLICE_FLEET = 4;

/** A scared cop's shiver (game/spook.js): radians, and radians a second. */
const SPOOK_SHAKE = 0.07;
const SPOOK_SHAKE_RATE = 46;
/**
 * ...and how many more a getaway can call in on top of that: one per checkpoint reached
 * (`ROBBER_CHECKPOINTS` in game/fares.js, `wanted` in game/robbery.js). Reserved in the instance
 * buffers alongside the fleet for the same reason the fleet is.
 */
export const POLICE_REINFORCEMENTS = 4;

// --- Passing ------------------------------------------------------------------
//
// Loco Mode's one remaining brake is the car directly in front. Scatter moves it, but a lane is
// 4 wide against a 2.31-unit collision envelope, so the taxi cannot go round *inside* the lane.
// It goes round outside it: a full lane change into the **oncoming** lane, past, and back.
//
// This was tried once and abandoned, and the reason is worth being precise about, because it is
// the thing that makes this version work. The old overtake pulled out to the road *centreline*,
// which is the single worst place on the road — LANE (2) from a same-direction leader and 2 from
// oncoming, both inside the 2.31 envelope, so every car it drew level with was a crash whichever
// way that car was pointing. Committing the *whole* lane instead puts 2·LANE (4) between the taxi
// and the car it is passing, which is clear, and 0 between it and anything coming the other way,
// which is the entire point. The centreline is now somewhere the taxi passes *through* rather
// than sits: the change takes PASS_FADE units of road and never settles part-way.
//
// Nothing new is needed to make it dangerous. `sim/collisions.js` tests the taxi against every
// car in world space and is armed for exactly as long as `car.boost` is true, and `car.x/z`
// already carry the lateral offset — so oncoming traffic, and a leader that turns across the
// taxi mid-pass, are both live hazards the moment the taxi is out there.
//
// Sizing: from the lane centre to the oncoming lane centre is 2·LANE. The manoeuvre is the two
// lane changes plus the time alongside — from BOOST_GAP behind to MIN_GAP ahead is 9.8 units of
// relative displacement, about a second at the 10.2 u/s a boosting taxi closes on cruising
// traffic — so roughly 2 · PASS_FADE + 18 ≈ 32 units of road. A block is 20 (a 12-unit lane and
// an 8-unit junction), so a pass **cannot** finish inside one lane: it always spans a junction.
// That is why it is offered only where the route carries straight on, and why the offer
// disappears — and the taxi tucks back in — the moment the next junction is a turn.
// 4 units on an ordinary street: our lane centre to the oncoming lane centre. It is **read off the
// road** rather than used as a constant (`passLateralOn` below), because a divided arterial holds
// its two carriageways 6.67 apart and a 4-unit swing would leave the taxi parked on the median —
// side by side with the car it was passing, which is the exact failure the centreline overtake was
// abandoned for. `PASS_FADE` scales with it for the same reason, so the crab angle at the midpoint
// stays where it was tuned instead of steepening to 45° on the widest roads.
const PASS_LATERAL = 2 * LANE;
/** How far across, and how much road it takes, for a pass on the road this car is currently on. */
const passLateralOn = (car) => 2 * laneOffsetFor(car.d, car.i, car.j);
/**
 * Is this car already part way round a left turn — across the very lane a pass would borrow?
 *
 * The one judgement gate brought back from the two that were removed (docs/traffic.md, "How
 * dangerous it should be"). Pulling out round a car that has already committed to a left put the
 * taxi alongside it for the rest of its arc: 12 of 73 passes over 24 cities × 60s with Loco held,
 * the taxi grinding along the car's flank while `lean` (sim/collisions.js) held it to the car's
 * corner speed — boost speed down to ~10 u/s, side by side (15 of 73 passes touched something
 * mid-pass before, 8 of 66 after). Reported as "the taxi slows down as
 * it's side by side with the car it is passing" (Tyler, 2026-10-14).
 *
 * It was removed because a refused pass rammed, and that is no longer what a refusal does: this
 * gates only the pull-out, not `canPass`, so a taxi held behind a car mid-turn tailgates it rather
 * than driving into it, and the car is off the road inside half a second anyway. A real turn is
 * the hand, not `state === 'turn'`, which a straight crossing is too (CLAUDE.md).
 * `?passturn=classic` pulls out regardless, as before.
 */
const turningAcross = (car) => passTurnGate && car?.state === 'turn' && car.turn?.hand === 'left';
let passTurnGate = true;
/** `?passturn=classic` lets the taxi pull out round a car already turning left; anything else waits. */
export function setPassTurnGate(name) {
  passTurnGate = name !== 'classic';
}

// --- The dodge: the overtake combo, thrown at something standing in the junction ahead.
//
// Tyler calls it the swerve, and so does `?swerve=classic`; in here it is the dodge, because
// `swerve` and SWERVE_* already name the Loco weave in this file.
//
// A car nosed into the box from a side street, or a cop stopped across it, is not a leader — the
// lane bookkeeping never lists it — so the pass block above cannot see it, and a boosting taxi
// barges the box ([nothing stops the taxi](docs/traffic.md#nothing-stops-the-taxi)) and hits it.
// The same blip off the pill and back on (game/overtake.js) now goes round it instead: the pass's
// own swing into the oncoming lane, latched on the blocker rather than on a leader, so everything
// the pass already does — the smoothstepped offset, the bank, carrying straight on through the
// junction, tucking back in once `PASS_CLEAR` past — comes with it.
//
// **Only something stopped or creeping qualifies** (`DODGE_CREEP`). A car crossing the box at
// speed is the hazard that makes barging a junction a risk at all, and a gesture that erased it
// would erase that. What it answers is the car that is *sitting* in the way: pulled into the box
// and waiting, or a cop parked across it.
//
// **And only where there is a line round it.** The swing has to come out of the far side of the
// box intact, so every car in the box — the blocker and anything else there, a second cop or a car
// waiting to turn left — is projected to where it will be when the taxi gets there, and the swing
// line has to clear all of them by the collision envelope. A car poking in from the taxi's right
// covers the taxi's lane and leaves the far one open; one from the left covers the far one first
// and is not in the taxi's way at all.
//
// The robbery's roadblock cop on an ordinary street is the case that needed more than one line. It
// stands across the centreline, slewed to 45° (game/robbery.js `acrossPoint`), and its collision
// circles sit 0.67 either side of the middle — so a taxi on the oncoming lane's centre, 2 off the
// middle, passes 1.33 from them against a 2.31 envelope. Where the lane centre does not clear, the
// dodge jinks out to the taxi's own kerb instead (`dodgeKerb`, 1.15 across): 3.15 off the
// middle, 2.48 from those circles, and out of the oncoming lane entirely. A cop stopped off the
// middle (game/robbery.js lets it land up to BLOCK_ACROSS from it; 0.58 measured) leaves one side
// or the other, and a car poked deep in from the taxi's right leaves only the far kerb
// (`dodgeWide`). Two cops paired across both halves leave none, and the box stays shut.
/** Fastest a blocker may be moving, in u/s, and still be dodged: about half of `SPEED`. */
const DODGE_CREEP = 4;
/** Daylight the swing line keeps off a blocker's collision circles, on top of `ENVELOPE`. */
export const DODGE_MARGIN = 0.05;
/** How far ahead a blocker is looked for — the combo's own reach (`OVERTAKE_ARM_RANGE`). */
const DODGE_SCAN = 30;
/**
 * Road between the taxi and the blocker at which the swing starts, past the change's own length.
 * Pulled out any earlier and the dodge is a lap of the oncoming lane down the whole block. The
 * floor is set by where the decision can be made at all: only on a lane, like the pass's, and the
 * lane ends at the hold line — STOP_SETBACK (3.4) plus the box's half-width (4) short of a cop
 * stopped in the middle of the box. At 6 the kerb jink, whose change is only 2 units long, asked
 * for 8.0 and got one frame at most in which to say yes: armed, never pulled out, hit the cop.
 */
const DODGE_LEAD = 10;
let dodgeOn = true;
/** `?swerve=classic`: the combo is for leaders only, and a car stood in the junction is hit. */
export function setDodge(name) {
  dodgeOn = name !== 'classic';
}
/**
 * The overtake combo is dumb on purpose: thrown, it puts the taxi in the oncoming lane, and that is
 * all it does. No waiting for the car in front to be close enough, no refusing a car turning left
 * across the lane (`turningAcross`), no picking a line round something in the junction by its own
 * kerb or the far one, no sparing a car crossing at cruise — the taxi goes where the player sent
 * it and hits whatever is there (Tyler, 2026-10-19: "don't do anything smart. That's how the player
 * will learn, but that's how they will also feel a real reaction to their actions").
 *
 * What it still asks is the road: an oncoming lane to borrow and a road on the far side of the
 * junction (`room`), because without those there is no lane to be in. And the leader brake still
 * holds while the taxi swings out (`boostGap`), which is the taxi not driving *through* the car it
 * is leaving rather than a judgement about whether it should go.
 *
 * `?overtake=classic` puts the judgement back: the pull-out waits for PASS_TRIGGER, the #520 gate
 * refuses a left-turner, and the junction dodge only goes for a slow blocker it has a clean line round.
 */
let overtakeDumb = true;
export function setOvertakeStyle(name) {
  overtakeDumb = name !== 'classic';
}
/**
 * The one exception, and it is keyed on something the player can see: a car in front **signalling
 * left** is not gone round into the lane it is about to swing across. The combo goes round its
 * right instead, up on the pavement, at full speed (Tyler, 2026-10-19: "a slight peek around on the
 * right", then "couldn't we do a peek at full speed though?"). The rule stays dumb: a blinker means
 * right, anything else means the oncoming lane, and what is on the pavement is the player's problem
 * — nothing there is collision-tested, so the taxi drives through the street furniture.
 *
 * How far is set by the collision envelope, not by the kerb (`peekLateral`). The first cut stopped
 * on the kerb at the brake-check pull-over's 1.5, which leaves the two bodies' circles 1.5 apart
 * against a 2.31 envelope: the taxi could not get past a car still in its lane, and the leader brake
 * (`peeking` in `boostGap`) held it at the turner's own speed beside its tail until the turner swung
 * away — a crawl with Loco held. Past the envelope the leader brake lets go (`seesLeader`) and the
 * taxi keeps its speed, 2.61 off the lane centre with the whole body up the kerb.
 *
 * PEEK_MARGIN is for the turner's tail, not its centre. A car yawing into a left swings its rear
 * circle *toward* the taxi, so at the bare envelope (+0.05) a taxi blipped behind a car still
 * waiting at its line arrived as it set off and clipped its back corner, 3 runs of 3; 0.3 cleared
 * all three.
 */
const PEEK_MARGIN = 0.3;
const peekLateral = () => ENVELOPE + PEEK_MARGIN;
const peeking = (car, leader) => car.passing && car.dodgeLateral < 0 && leader && car.passTarget === leader;
/**
 * The peek is for a turner the taxi is about to be level with, and only for as long as it is in the
 * way (Tyler, 2026-10-25: "it chooses a sidewalk instead of the other lane"). As first built it
 * fired on any blinker inside the combo's 30-unit reach and then held like a pass, so it went up on
 * the pavement on **40% of all pull-outs** and stayed there a median **33 units** — past the
 * junction and on round the next car (`PASS_SUSTAIN`), long after the turner had gone. 17 of those
 * 99 were round a car that then went straight on, because the lamp lingers SIGNAL_LINGER after the
 * turn a car has just finished. Measured by `tools/overtakecases.mjs` over 60 cities × 60s.
 *
 * `peekOn` keeps the peek to a car right in front that is actually turning: one part way round its
 * left whose tail is still in the taxi's lane, cop or not (Tyler, 2026-10-25). Not the blinker —
 * a car waiting at its line is passed in the oncoming lane like any other. Anything else is the
 * oncoming lane, and traffic does not change for it: the courtesy veto that held a passed turner
 * at its line is off, and so is the flee (`setTaxiScatter`), so a turner turns when it would have
 * and the player brakes or hits it (Tyler, 2026-10-25: "If traffic behaves consistently no matter
 * what the player can learn that rule and adapt"). The peek ends the frame the turner is out of
 * the taxi's lane (`clearOfLane`), never chaining on to the car behind it.
 *
 * `?peek=classic` is the first build: any blinker, held like a pass.
 */
let peekOn = true;
/**
 * Whether ambient traffic flees the boosting taxi (`clearAhead(taxi, ...)`, the scatter block in
 * `update`). Off by default (Tyler, 2026-10-25), for the same reason as the courtesy veto: a car
 * that speeds up and re-rolls its turn because the taxi is behind it is traffic changing for the
 * player, and a car flagged left that then floored it straight on was the most common way a blinker
 * lied. Cops and the fire engine still clear their lanes with the siren on. `?scatter=classic`
 * puts the taxi's flee back.
 */
let taxiScatter = false;
export function setTaxiScatter(name) {
  taxiScatter = name === 'classic';
}
export function setPeek(name) {
  peekOn = name !== 'classic';
}
/** Part way round a left, not just signalling one. A straight crossing is `turn` too (CLAUDE.md). */
const turningLeft = (car) => car?.state === 'turn' && car.turn?.hand === 'left';
/** The lateral coordinate of the centre of `car`'s own lane, on its road. */
const laneLatOf = (car) => {
  const end = car.lane.path.at(car.lane.length);
  return isXAxis(car.d) ? end.z : end.x;
};
/** Every collision circle of `other` at least a peek's width off the centre of `car`'s lane. */
const clearOfLane = (car, other) => {
  const xAxis = isXAxis(car.d);
  const lane = laneLatOf(car);
  const off = circleOffsetOf(other);
  const fx = Math.cos(other.yaw);
  const fz = -Math.sin(other.yaw);
  return [off, -off].every((c) => Math.abs((xAxis ? other.z + fz * c : other.x + fx * c) - lane) >= peekLateral());
};
/** How far apart two cars are across `car`'s road. */
const sideGap = (car, other) => Math.abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x);
/**
 * The car to dodge in the junction ahead of `taxi`, the road to it, and how far across the
 * swing has to go — or null when there is nothing in the way, or no line round it.
 *
 * Measured in the taxi's road frame: `along` is distance down the road, `lat` the coordinate across
 * it. Where a car's circles will be is projected along its own heading at its own speed over the
 * time the taxi takes to get there, sampled at three points in between.
 */
function findDodge(cars, taxi, passLateral) {
  const xAxis = isXAxis(taxi.d);
  const sign = dirSign(taxi.d);
  const end = taxi.lane.path.at(taxi.lane.length);
  const laneLat = xAxis ? end.z : end.x;
  const centre = xAxis ? nodeZ(taxi.i, taxi.j) : nodeX(taxi.i, taxi.j);
  const toFar = Math.sign(centre - laneLat);
  const boxAlong = (xAxis ? nodeX(taxi.i, taxi.j) : nodeZ(taxi.i, taxi.j)) * sign;
  const reach = junctionReach(taxi.d, taxi.i, taxi.j);
  const taxiAlong = (xAxis ? taxi.x : taxi.z) * sign;
  if (boxAlong - taxiAlong > DODGE_SCAN + reach) return null;
  // To the far kerb, less the simulated body's half-width. The drawn taxi is TAXI_SCALE wider
  // (geometry/taxi.js), so on the lane either side of the box it hangs 0.15 over the pavement;
  // leaving that out costs the roadblock cop below its line round (2.32 off against 2.31).
  const kerb = xAxis ? halfRoadX(taxi.j) : halfRoadZ(taxi.i);
  const dodgeWide = Math.abs(laneLat - centre) + kerb - CAR_W / 2;
  // ...or the other way, a jink out to the taxi's own kerb, which is negative across.
  const dodgeKerb = -(kerb - Math.abs(laneLat - centre) - CAR_W / 2);
  const reachTime = Math.max(0, boxAlong - taxiAlong) / Math.max(taxi.v, SPEED);
  const clearBy = ENVELOPE + DODGE_MARGIN;

  let blocker = null;
  let gap = Infinity;
  const lats = [];
  for (const other of cars) {
    if (other === taxi || other.crashed) continue;
    const otherAlong = (xAxis ? other.x : other.z) * sign;
    if (Math.abs(otherAlong - boxAlong) > reach + CAR_LEN / 2) continue;
    const off = circleOffsetOf(other);
    const fx = Math.cos(other.yaw);
    const fz = -Math.sin(other.yaw);
    let inWay = false;
    for (const k of [0, 0.5, 1]) {
      const run = (other.v ?? 0) * reachTime * k;
      for (const c of isLongBody(other) ? [off, -off, 0] : [off, -off]) {
        const lat = xAxis ? other.z + fz * (c + run) : other.x + fx * (c + run);
        lats.push(lat);
        if (Math.abs(lat - laneLat) < clearBy) inWay = true;
      }
    }
    // A car heading the taxi's own way is a leader, and passing it is the pass block's job.
    if (!inWay || Math.cos(other.yaw - taxi.yaw) > 0.7) continue;
    const ahead = otherAlong - taxiAlong;
    if (ahead <= 0 || ahead >= gap) continue;
    blocker = other;
    gap = ahead;
  }
  if (!blocker) return null;
  // Dumb, anything in the way arms the combo and the taxi goes the ordinary way round — through it
  // if that is where it is (`setOvertakeStyle`).
  if (overtakeDumb) return { car: blocker, gap, lateral: passLateral };
  if ((blocker.v ?? 0) > DODGE_CREEP) return null;
  const clearAt = (lateral) => lats.every((lat) => Math.abs(lat - (laneLat + toFar * lateral)) >= clearBy);
  const lateral = [passLateral, dodgeKerb, dodgeWide].find(clearAt);
  return lateral === undefined ? null : { car: blocker, gap, lateral };
}
/**
 * Units of road for the full lane change.
 *
 * It was 7, ramped **linearly** — and a linear ramp is why the manoeuvre read as angular. The
 * offset is a function of distance and the yaw is its slope, so a constant slope means the car
 * snaps to a 30° crab on one frame, translates in a dead-straight diagonal, and snaps back to
 * square on another. Two corners and a ruled line: the shape of a lane change drawn with a
 * set square, not driven.
 *
 * The offset is smoothstepped now — `e(t) = t²(3 − 2t)`, so the *slope* starts and ends at zero and
 * the yaw eases in and out of the crab instead of stepping into it. That costs road, because
 * smoothstep's peak slope is 1.5× the linear one over the same distance: at 7 units the car would
 * angle 41° at the midpoint, which is more extreme than what it replaced, not less. 10 puts the
 * peak back at atan(1.5 · 4/10) ≈ 31°, within a degree of the old constant, and buys the easing at
 * the ends with three units of road at each rather than with a steeper middle.
 */
const PASS_FADE = 7;
/** Smoothstep and its derivative, for the offset and the yaw that comes off its slope. */
const passEase = (t) => t * t * (3 - 2 * t);
const passEaseSlope = (t) => 6 * t * (1 - t);
/**
 * How hard the body leans into a lane change, in radians at ambient cruise, scaled by speed the
 * same way the corner lean is.
 *
 * Deliberately a fraction of the 0.3 a corner gets: this is a lane change, not a hairpin. What
 * makes it read is not the size but the *sign flipping* — `passEase`'s second derivative is
 * `6 − 12t`, positive over the first half of the change and negative over the second, so the body
 * rolls one way as the car is thrown out of its lane and the other as it settles into the new one.
 * A rock over and back per change, and a mirrored one on the way home, which the old
 * constant-slope translation could not express at all.
 *
 * 0.09 first, which was too polite to read at the speed the manoeuvre happens.
 */
const PASS_BANK = 0.14;

// The taxi's corner lean runs through a spring rather than straight off the arc, and the reason is
// the boosted **right** turn. Right-hand traffic cuts the near corner, so the arc is ~4 units
// against a left's ~12, and at the speed a boosting taxi actually arrives at (median ~30 u/s, the
// overdrive band — the 0.75× right-turn clamp is a target it rarely has time to reach) that is
// **7 frames** of lean against the left's 34, measured over 6 runs. Same peak, so it was never
// the size of the lean that was missing: a lean locked to position is over the moment the arc is,
// and a body that goes over and comes back in an eighth of a second reads as a twitch.
//
// A spring decouples the body from the path: it loads up behind the arc and then rocks back
// through level once as the car straightens, which is what gives a corner its weight on the way
// out. Underdamped like the pitch spring and for the same reason — the overshoot *is* the round
// out. ζ = DAMP / (2·ω) = 0.40.
//
// For a right-hander the target also opens at the **hold line** instead of the junction boundary —
// the lean starts through the `STOP_SETBACK` run-up — because the spring lags by about a tenth of
// a second, which is most of a 4-unit arc at 30 u/s; opened at the boundary, the lean would peak
// after the car had already straightened. A left's arc is long enough to absorb the lag and keeps
// its window. Render-only, like the rest of the body motion: nothing in the sim reads it.
//
// The taxi and the police. Ambient cars corner at CORNER_SPEED, where the arc is slow enough that
// position and time agree, and a sprung body under 24 cars is 24 more things rocking in the corner
// of the eye. A chasing cop is not one of them: it takes a corner at CHASE_CORNER_SPEED (15.6),
// which puts it in the taxi's regime — a right-hander over in a quarter of a second — and the
// point of the chase is that the police are driving the way the player is. So a cop gets the
// taxi's spring, early window and gain while `chase` is on. Keyed on `police` for the spring
// itself rather than on `chase`, so a cop that stands down mid-corner keeps its spring and settles
// rather than snapping from the sprung roll to the raw one; at most POLICE_FLEET plus
// POLICE_REINFORCEMENTS of them exist.
const CORNER_ROLL_OMEGA = 13;    // rad/s — a period of ~0.5s, one visible rock back after the exit
const CORNER_ROLL_DAMP = 10.4;   // 1/s, against ω = 13: ζ = 0.40, the pitch spring's
const CORNER_ROLL_GAIN = 1.25;   // boosted rights only: a spring's peak lands under a pulse this short
const CORNER_ROLL_LIMIT = 0.72;  // rad — the overshoot is capped, not the target
/**
 * The taxi's suspension under the stick (`?suspension=classic` for the body as it was).
 *
 * Every lean above belongs to a *lane* move — a turn the rails committed to, a pass, a U-turn —
 * and Joystick mode has none of them: `game/freedrive.js` drives the taxi with `state` pinned to
 * `'drive'`, so the default mode cornered bolt upright and the only thing the body did was nod
 * under the pedals. Here the lean is read off the turn itself instead, as lateral acceleration
 * (`v` times the rate the heading swings), and handed to the same corner spring as a rails turn,
 * so it leans outward, rocks back once on the exit and settles.
 *
 * FREE_ROLL is the most it asks for and FREE_ROLL_LAT the lateral acceleration that gets about
 * three quarters of it, through a tanh so a drift's swing leans hard without pinning the body on
 * the stop. Against the rails' own corner: a cruise right-hander there peaks at 0.30 rad, and at
 * `LAT_GRIP` (46 u/s², the most the stick can turn without sliding) this asks for 0.19 — a touch
 * under the rails, because "a little rock" was the ask and 0.27 overshot to 23° on a hard swing.
 * FREE_YAW_RATE_MAX is a guard rather than a tuning: `place()` and a wall's push-out can swing the
 * heading by a radian in one frame, and that is a teleport, not a corner.
 */
const FREE_ROLL = 0.2;
const FREE_ROLL_LAT = 24;
const FREE_YAW_RATE_MAX = 7;
/**
 * And the road under it. A real street is not a plane: every few car lengths a seam or a patch
 * kicks one wheel, and the springs ring it out. The taxi gets a kick every ROAD_BUMP_GAP to
 * ROAD_BUMP_GAP · 2 units of road, half into the pitch spring and half (on one side, picked by the
 * same hash) into the roll spring, scaled with speed up to the overdrive top so a crawl is smooth.
 * Driven off distance rather than a clock, like the bob, so it is the same road at any frame rate;
 * and a hash of the bump's own count rather than an rng stream, so shot mode and the probe see the
 * same bumps on every run without drawing from anybody's stream.
 *
 * Sized for phone play zoom, where a unit is ~7.7px: a 0.05 rad rock on a 4-unit body moves its
 * roof corner about 0.8px, which is about the least that reads as motion rather than as nothing.
 */
const ROAD_BUMP_GAP = 5;
const ROAD_BUMP_PITCH = 0.42;   // rad/s into pitchV at cruise — peaks ~0.05 rad through ω ≈ 7.7
const ROAD_BUMP_ROLL = 0.55;    // rad/s into cornerRollV at cruise — peaks ~0.035 rad through ω = 13
const ROAD_BUMP_TOP = 2.2;      // the speed scale stops growing here (multiples of SPEED)
const ROUGH_SIZE_MAX = 1.5;     // the most a rough surface (`car.rough`) scales one bump by
let suspensionOn = true;
export function setSuspension(name) {
  suspensionOn = name !== 'classic';
}
/** A repeatable 0..1 off an integer — the bump's place, side and size. */
const bumpHash = (n, k) => {
  const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const PASS_BANK_EASE = 2.5;      // units of road for the roll to reach its target — suspension, not a hinge
/**
 * How much crab angle counts as breaking traction, for the rubber laid during a lane change.
 *
 * 0.2 rad is a third of the peak, which covers the middle ~80% of the change: the marks start once
 * the car is genuinely sliding across and stop as it squares up, rather than bracketing the whole
 * manoeuvre with two faint dots. Exported because `main.js` and the passing lab both own effect
 * pools and both have to ask the same question.
 */
export const PASS_RUBBER_SLOPE = 0.2;
/**
 * Is this car sliding across the road hard enough to leave rubber?
 *
 * A function rather than a constant because the rule had two call sites — `main.js` and the lab —
 * and only one of them was reachable from a test. `main.js` cannot be imported headlessly (it boots
 * the game), so its copy of the condition was verified by reading it, which is the same standard
 * that let the mid-junction following hole sit in this file for as long as it did. Exported, both
 * callers ask the same question and `tools/lab.mjs` asserts the answer.
 */
export const laysPassRubber = (car) => Boolean(car.boost)
  && Math.abs(car.passSlope) > PASS_RUBBER_SLOPE;

/**
 * How fast a chasing cop has to be taking a real corner before it lays rubber and squeals.
 *
 * Above the 5.95 an ordinary car corners at, so a cop turning away from a red at the pace of
 * everybody else stays quiet, and well under the 15.6 a chase takes a corner at. It is not what
 * thins the squeals out and cannot be: measured over the probe's six getaways, 162 of 175 chase
 * corners clear 9, 152 clear 12 and 148 still clear 14 — a chasing cop carries speed into nearly
 * every corner, which is the point of it. The fleet's squeal is thinned by `copSkid`'s `minGap`
 * in assets/audio/mix.json instead, and the rubber goes down on every one. The taxi needs no such
 * floor: it only squeals on the pill, and the pill is speed.
 */
export const COP_SKID_V = 9;

/**
 * Is this cop sliding hard enough to leave rubber — the taxi's cornering, overtake and brake
 * rules, pointed at a police car in a chase?
 *
 * Three ways, each one the taxi already has: a real turn (`dOut !== d`, not a straight crossing —
 * see the trap in CLAUDE.md) past the lead-in, at `COP_SKID_V` or better; the crab angle of the
 * cop's own overtake past `PASS_RUBBER_SLOPE`; and the swing to 45° into a roadblock or a brake
 * check while the car is still moving, which the robbery docs already describe as the cop skidding
 * to rest. Exported for the same reason as `laysPassRubber`: `main.js` owns the effect pools and
 * cannot be imported headlessly, so the rule lives where the probe can ask it.
 */
export function copLaysRubber(car) {
  if (!car.police || !(car.chase > 0) || car.crashed) return false;
  // A staged cop is being driven by hand, and only the robbery's arrest does that: it says itself
  // when the car is sliding (`skid`, game/arrest.js), because none of the lane state below is live.
  if (car.staged) return Boolean(car.skid) && car.v > 2;
  // A U-turn lays it at any speed: it is a flick round on the spot, and at UTURN_SPEED it would
  // never reach COP_SKID_V.
  if (car.uturn && car.v > 2) return true;
  if (car.state === 'turn' && car.dOut !== car.d && car.v > COP_SKID_V
    && Math.min(car.turnT, 1) * car.turnLen > car.leadIn) return true;
  if (Math.abs(car.passSlope) > PASS_RUBBER_SLOPE) return true;
  return car.roadblock > 0 && car.slew > 0 && car.slew < 1 && car.v > 2;
}

/**
 * Is the car in front actually in front of *this* car — i.e. in the lane it is occupying?
 *
 * The lane bookkeeping always says yes: a car mid-overtake is still nominally on its own lane at
 * its own arc length, with the car it is drawing level with recorded as its leader. What decides
 * the question in the world is the lateral offset, and this is the one place that difference has
 * teeth.
 *
 * It was `car.passing` — the *commitment* — and the gap between the two is where a nasty freeze
 * lived. Commitment can lapse while the taxi is still bodily out in the other lane: a pass reaching
 * the edge of the map loses its borrowed lane and drops `room`, and the frame that happens the
 * leader brake returns, finds a car 1.9 units "ahead" against a 4.5-unit tailgate, and pins the
 * budget at zero — which snaps `car.v` to 0. Measured: **20.9 u/s to a standstill in a single
 * frame**, side by side with the car it was overtaking, and then a long sit while the leader drove
 * off. Asking about the offset instead means the brake comes back when the taxi is back in the
 * lane, which is the only moment it means anything.
 *
 * Half a lane, because that is where the body stops overlapping the lane it came out of — or the
 * collision envelope, whichever is wider. Below the envelope the leader can still be *hit*, which
 * is the only thing this question is really about, and on an ordinary street half a lane (2.0) is
 * a shade under it (2.31). On an arterial the lane wins and nothing changes.
 *
 * `!car.passing` used to be ANDed onto the front of this, which is the whole rule the offset test
 * was written to replace and it quietly outranked it: the brake came off on the frame the taxi
 * *decided* to pass, not the frame it got out of the lane. On a moving pass that is invisible —
 * the taxi pulls out at PASS_TRIGGER (10) with 4.2 units of envelope to spend and never closes far
 * enough to care. From a standing start behind a queue it is fatal: `BOOST_KICK` puts 10.6 u/s on
 * the car, `allowed` goes to Infinity, and the taxi drives into the boot of the car it is going
 * round with the lane change 0.18 of the way done. See `envelopeGap`, which is what the tailgate
 * becomes while the swing is in progress.
 */
//
// Both ways: a peek round the *right* of a left-turner (`peeking`) goes out to the envelope on the
// kerb side, and past it the leader can no longer be hit either. Asked one way only, the taxi up on
// the pavement kept braking to stop behind a car it was beside, and lost 24 to 17 u/s on the way
// past it with Loco held.
const seesLeader = (car) => car.passOffset < Math.max(ENVELOPE, laneOffsetFor(car.d, car.i, car.j))
  && car.passOffset > -ENVELOPE;
// A cop out in the oncoming lane overtaking the taxi. Listed in its own lane at its own arc length
// like any car mid-pass, but nobody behind it should be following it — see the leader bookkeeping
// in `update`. Police only, so the taxi's own overtake, which every number on this page was
// measured against, reads exactly as it did.
//
// Only while still *committed*, though. Once the cop is past and cutting back in, it is the car in
// front whatever its offset says, and the taxi has to follow it: skipped for the length of the swing
// back, a cop that slowed for the next junction was caught and cut into by the very taxi it had
// just passed (0.7 units centre to centre, measured).
// The street racer's drag start (`dragStart`, below) is the same shape: it sets off level with the
// taxi from the oncoming lane, and the taxi must not brake for it.
// And its overtake mid-race (`racePass`), which is the cop's pass pointed at whatever is in front.
const outOfLane = (car) => (car.police || car.dragStart || car.racePass) && car.passing && !seesLeader(car);
// The free-driven taxi (game/freedrive.js) in a lane, for the cars behind it to follow. Tyler,
// 2026-11-29, on Joystick mode: "start with traffic knowing that we exist" — before this, `taxi.free`
// took it out of the lane bookkeeping altogether, so a car came up behind a taxi stopped in its lane
// and drove into its back bumper. Now it is listed like any car, but only while it is plainly *in*
// the lane: its centre within FREE_LANE_LAT of the lane's line, inside the lane's length rather than
// out in a junction box, and pointing within FREE_LANE_COS of the lane's way. Sideways across a
// street, up on the pavement or in a box it is in no lane, and traffic does not see it — the same as
// before, and the player's risk. It is never in the yield lists (`approaching`): traffic follows the
// car in front of it and that is all; it does not give way to a taxi that obeys no stop.
// `?freetraffic=classic` leaves it out of everything.
let freeTraffic = true;
/** `?freetraffic=classic`: the free-driven taxi stays invisible to the cars behind it. */
export function setFreeTraffic(name) {
  freeTraffic = name !== 'classic';
}
// Half a lane plus a bit: a lane is 4 wide kerb to centreline on a side street, so 2.2 off its line
// still has most of the car in it.
const FREE_LANE_LAT = 2.2;
// ...and within 40° of the lane's way.
const FREE_LANE_COS = Math.cos((40 * Math.PI) / 180);
function freeInLane(car) {
  if (!freeTraffic || !car.lane?.path || car.v < -0.5) return false;
  if (car.s <= 0 || car.s >= car.lane.length) return false;
  const p = car.lane.path.at(car.s);
  const t = car.lane.path.tangentAt(car.s);
  const tl = Math.hypot(t.x, t.z) || 1;
  const dx = car.x - p.x;
  const dz = car.z - p.z;
  // The projection clamps at the lane's ends, so a car past one is a long way "along" from it.
  if (Math.abs(dx * t.x + dz * t.z) / tl > 1) return false;
  if (Math.abs(dx * t.z - dz * t.x) / tl > FREE_LANE_LAT) return false;
  return (Math.cos(car.yaw) * t.x - Math.sin(car.yaw) * t.z) / tl >= FREE_LANE_COS;
}
// ...and the same goes for the cop's own following. `seesLeader` alone keeps a cop blind to the
// car in its lane for as long as its offset is out past ENVELOPE, which is right while committed and
// wrong on the way back in: a pass abandoned 6 units behind the taxi swung back across a junction at
// 13 u/s against the taxi's 8.5 and was 3.2 off its tail by the time the offset let it see it.
const followsLeader = (car) => seesLeader(car) || ((car.police || car.racePass) && !car.passing);
// A boosting taxi with hit points that *cannot* get round the car in front rams it. Everything
// above about the tailgate gap and the moving-leader cap is how Loco Mode avoided the car in front,
// which was the right call while any contact was the end of the run. Now a contact is a bump
// (sim/collisions.js), and a taxi held to a leader it has no way past lifted off in the last few
// units before the rear-end — the cap closing as the gap did — which read as the taxi flinching.
//
// Where a pass *is* on, the taxi follows as it always did: the tailgate is what brings it inside
// PASS_TRIGGER, and a taxi that ignored the leader would be in its boot before it pulled out.
// `canPass` is the overtake's own test (the pass block in `update`), so the two cannot disagree
// about whether there was a way round. Keyed on `hp` so the lab and the probe, which never arm it,
// keep measuring the avoiding taxi they were tuned against.
//
// **Never a truck.** A rear-ended car is launched down its lane and scatters, so one ram clears the
// road. A truck outweighs the taxi (TRUCK_MASS in sim/collisions.js): it keeps 0.36 of the hit, the
// taxi recoils, and a truck doesn't scatter — so the taxi set off again at boost, caught it a
// second later and hit it again, all the way to the junction. Measured over 24 cities with the
// button held and 30% trucks, 63 of 108 rear-ends on a truck were the same truck again inside six
// seconds. Behind a truck with no way round, the taxi tailgates it — by its body (`truckRoom`).
const rams = (car, leader) => car.isTaxi && car.boost && car.hp != null && !car.canPass
  && !leader?.isTruck;
// Where the taxi pulls out, and the number the whole manoeuvre is sized by. Closing to a body
// length past the leader is (PASS_TRIGGER + 5) units of relative displacement, and at the ~10 u/s
// a boosting taxi gains on cruising traffic that is 1.83 units of road for every unit of it. At
// 20 — the gap where a leader first starts costing the taxi speed, and the obvious place to go —
// the pass wants 46 units of road against the 32 one straight junction buys, so it ran out of
// straightaway and tucked back in behind the very car it pulled out for half the time. Measured
// across 30 runs at ?cars=22: 20 units completed 6 passes of 12, 14 completed 6 of 8, and 10
// completes 8 of 9. Pulling out later costs some frequency (4.6/min -> 2.6) and buys a manoeuvre
// that actually fits the city.
const PASS_TRIGGER = 10;
const PASS_SUSTAIN = 32;         // keeps it committed once out; matches LOOKAHEAD, declared later
// Scatter was expected to need tuning for any of this to work — a car fleeing at SCATTER_SPEED
// (2.0x cruise, 17 u/s) against the taxi's 18.7 closes at 1.7 u/s, which is no pass at all. It
// does not, and the reason is worth writing down so nobody spends the afternoon again. Suppressing
// the flee while the taxi is committed measures as an exact no-op at both ends of the density ramp
// — same passes, same completions, ground speed 19.14 against 19.19 u/s *without* it. PASS_TRIGGER
// is why: a car still only 10 units ahead is by construction a car scatter has already failed to
// move, because one it moved would have opened the gap past the trigger and never been passed at
// all. The cars the taxi goes round are the ones stuck behind something, and telling them to floor
// it does nothing. Sizing the manoeuvre to the road is what made passing possible; the flee was
// never the obstacle.
//
// (Worth knowing if that is ever revisited: suppressing only the same-lane `mark` is *always* a
// no-op, whatever else is true, because on a straight route the "exit lane" is the taxi's own lane
// past the junction and `markExit` re-marks every car the first call skipped.)

/**
 * Is a brake-checking cop standing across this car's road, ahead of it and in its way? 1 once it is
 * level, ramping in over PULLOVER_RANGE of approach and released once the car is PULLOVER_CLEAR
 * past. A real turn is excluded, so the offset eases out across the front of an arc rather than
 * bending the car off it.
 */
function blockPulloverFor(car) {
  // Another cop pulls over too. It used to be exempt, which held while the only brake check was
  // the one after an overtake — the rest of the fleet was behind the taxi, not coming the other
  // way. A cop already in front brake-checks anywhere on the taxi's road, and an oncoming cop at
  // chase speed then drove through its flank (0.98 deep, `tools/probe.mjs`).
  if (!laneBlocks.length || car.isTaxi || car.crashed || car.roadblock > 0) return 0;
  if (car.state === 'turn' && car.dOut !== car.d) return 0;
  const carAxis = isXAxis(car.d) ? 'x' : 'z';
  const line = carAxis === 'x' ? car.j : car.i;
  const pos = along(car.d, car.lane.path.at(car.s));
  let best = 0;
  for (const block of laneBlocks) {
    if (block.axis !== carAxis || block.line !== line || block.dir === dirSign(car.d)) continue;
    // Signed gap along the car's own heading: negative while the cop is still ahead of it.
    const rel = dirSign(car.d) * (pos - block.s);
    if (rel > PULLOVER_CLEAR || rel < -PULLOVER_RANGE) continue;
    best = Math.max(best, rel >= 0 ? 1 : 1 + rel / PULLOVER_RANGE);
  }
  return best;
}

// --- Going round something parked at the kerb ------------------------------------------
//
// The ramp truck (game/ramptruck.js) stands against the kerb in one lane, 2.7 wide in a lane 4.5
// from kerb to centreline. That leaves 1.75 for a 1.7 car, so traffic goes round it **without changing
// lanes**, its far side about 0.1 over the line: it moves `SKIRT` toward the centreline, passes, and moves back. Nothing pulls out in front of
// anything, the lane stays open, and the signals and queues never hear about it.
//
// The offset is a function of *where the car is* rather than something eased over time, so a car held
// at the red beside the truck stays beside it, and a tool can work it out for any point. It starts in
// the junction before the lane and ends in the one after, which is why `rigSpot` measures a turning car
// against the lane it is coming from or going to. Render-only, like the pull-over.
export const SKIRT = 1.5;
// The robo-taxi fleet is 2.44 wide (geometry/robofleet.js), so it goes over this much further: 0.1 off
// the truck, 0.8 over the line, and still 0.2 clear of another of its kind coming the other way.
const SKIRT_WIDE = 0.35;
const skirtOf = (car, rig) => (rig.skirt ?? SKIRT) + (car.robo && car.len ? SKIRT_WIDE : 0);
const SKIRT_IN = 6.5;          // road taken to move over...
const SKIRT_OUT = 5;           // ...and to come back
let parkedRigs = [];

/** `[{ lane, s0, s1, skirt }]`: a lane id, where along it the thing starts and ends, cones and all, and how far to move over. */
export function setParkedRigs(rigs) {
  parkedRigs = rigs;
}

/** Is there one in this lane? For whatever else wants to stop, stand or dig there. */
export const isRigLane = (id) => parkedRigs.some((rig) => rig.lane === id);

/** Where a car is along `rig`'s lane, before its start and past its end included, or null. */
function rigSpot(car, rig) {
  if (car.state === 'drive') {
    if (car.lane.id === rig.lane) return car.s;
    return null;
  }
  if (!car.turn) return null;
  const t = Math.min(car.turnT, 1) * car.turnLen;
  if (car.turn.outLane === rig.lane) return t - car.turnLen;
  if (car.turn.inLane === rig.lane) return car.lane.length - car.leadIn + t;
  return null;
}

/** How far over a car should be, 0 to 1, and the slope of it per unit of road. */
export function skirtAt(s, rig, half = CAR_LEN / 2) {
  // Over by the time the nose is level with the first cone, back once the tail is past the bumper.
  const from = rig.s0 - half;
  const to = rig.s1 + half;
  const step = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
  const slope = (u) => (u <= 0 || u >= 1 ? 0 : 6 * u * (1 - u));
  if (s < from) {
    const u = 1 - (from - s) / SKIRT_IN;
    return { level: step(u), slope: slope(u) / SKIRT_IN };
  }
  if (s <= to) return { level: 1, slope: 0 };
  const u = 1 - (s - to) / SKIRT_OUT;
  return { level: step(u), slope: -slope(u) / SKIRT_OUT };
}

/** Whether the boosting taxi's priority junction is this one. */
const priorityCovers = (i, j) =>
  Boolean(priorityJunction) && priorityJunction.i === i && priorityJunction.j === j;

/**
 * Signal state at an intersection. `axis` is the axis currently permitted to move; yellow is
 * treated as stop, which keeps the rule "may I enter?" a single boolean everywhere else.
 *
 * `ignorePriority` skips the boosting taxi's hold — see `displayPhase` for why the lamps want the
 * un-overridden answer.
 */
/** A street's axis, folded back to the grid's 'x' / 'z'. Only the adapter below needs this. */
const streetAxis = (node, index) => ((node.streets[index]?.axis ?? 0) < 0.1 ? 'x' : 'z');

/**
 * Signal state at an intersection, in the grid's shape.
 *
 * The phase plan itself now lives in the network — see `bakeSignals` — where a phase is a *street*
 * rather than an axis, so a three-way or a diagonal junction has one. This wrapper folds that back
 * to `{ axis, yellow, remaining }` for the callers that still speak grid: the probe, the signal
 * metrics tool, and `displayPhase`. The sim itself no longer goes through it; see `approachSignal`.
 *
 * Two things genuinely change here rather than being re-expressed, both argued in docs/roadnet.md:
 * a junction whose coordinated street a park closure cut in half now measures its green wave along
 * the chain that still exists, and a junction left with only a straight-through carries no signal
 * at all instead of cycling one nobody can use.
 */
export function lightPhase(i, j, t, ignorePriority = false) {
  if (!ignorePriority && priorityJunction && priorityJunction.i === i && priorityJunction.j === j) {
    return { axis: priorityJunction.axis, yellow: false, remaining: Infinity };
  }
  const siren = ignorePriority ? null : sirenHoldAt(i, j);
  if (siren) return { axis: siren.axis, yellow: false, remaining: Infinity };

  const net = cityNetwork();
  const node = net.nodeByGrid(i, j);

  // Unsignalised — the ring, or a junction with nothing to arbitrate. No phase to report: the
  // priority street simply runs.
  if (!node.signal) {
    return { axis: streetAxis(node, node.priorityStreet), yellow: false, remaining: Infinity };
  }

  const phase = net.phaseAt(node, t);
  return { axis: streetAxis(node, phase.index), yellow: phase.yellow, remaining: phase.remaining };
}

/**
 * What the signal heads should *show*. Same as `lightPhase` except the boosting taxi's priority
 * hold is invisible: the lamps keep running their real cycle while Loco Mode barges through.
 *
 * The hold is a simulation-only courtesy — cross traffic yields so the taxi never has to be
 * resolved out of a collision it can't be resolved out of — but wiring it to the lamps meant every
 * junction visibly flipped green a beat before the taxi got there. That reads as the city politely
 * opening up, which is the opposite of the intended feel: Loco Mode should look like running every
 * red in the grid. The cross traffic that yields under a green of its own now reads as drivers
 * balking at a maniac rather than as obedience.
 */
export const displayPhase = (i, j, t) => lightPhase(i, j, t, true);

/**
 * The same thing for one approach, which is what a stop bar actually shows. Skips the boost hold,
 * exactly as `displayPhase` does and for the reason above it.
 */
function displaySignal(lane, t) {
  const net = cityNetwork();
  const node = net.nodeById.get(lane.to);
  // A stop line is a stop line for everyone; nothing cycles.
  if (SIGNAL.stopSigns && node.signal) return { open: false, yellow: false };
  return net.laneSignal(lane, t);
}

/**
 * What the signal is doing for the approach this car is on.
 *
 * The same layers `lightPhase` always resolved, in the same order — boosting-taxi hold, the chasing
 * patrol's siren hold, then the junction's own plan — but asked of the car's *lane* rather than of
 * an axis.
 * That is the change that matters: `phase.axis === (isXAxis(d) ? 'x' : 'z')` is the one comparison
 * in the sim that cannot survive a road at 45 degrees, and it is gone.
 *
 * The override layers are still grid-shaped because the things that set them are: each is an
 * `(i, j)`. (There used to be a third, the police cruiser's corridor, which held every light on its
 * road green at once; the cruiser drives as ordinary traffic now and holds one junction at a time.)
 *
 * `signalised` is kept distinct from `open` because a red and no-light-at-all mean different things
 * to the caller — wait for green, versus yield on a gap.
 *
 * `street` is which street is *currently moving*, and it has to come out of the same resolution as
 * `open` rather than be looked up separately. While a boost hold is overriding the
 * junction, the street that holds the green is the one the override names, not the one the phase
 * plan would have picked — and a car that asks the plan instead can end up scanning its own street
 * for a gap, finding itself in it, and never being cleared to move.
 */
function approachSignal(car, t) {
  const mine = isXAxis(car.d) ? 'x' : 'z';
  const node = cityNetwork().nodeById.get(car.lane.to);
  /** The street running along a grid axis at this node, for the two grid-shaped overrides. */
  const streetOnAxis = (axis) => node.streets.findIndex((st) => (st.axis < 0.1 ? 'x' : 'z') === axis);

  if (priorityJunction && priorityJunction.i === car.i && priorityJunction.j === car.j) {
    // `block` denies one approach that would otherwise read green — see setPriorityJunction.
    const open = priorityJunction.block !== car.d && priorityJunction.axis === mine;
    return {
      signalised: true, open, yellow: false, remaining: Infinity,
      street: streetOnAxis(priorityJunction.axis),
    };
  }
  const siren = sirenHoldAt(car.i, car.j);
  if (siren) {
    return {
      signalised: true, open: siren.block !== car.d && siren.axis === mine, yellow: false, remaining: Infinity,
      street: streetOnAxis(siren.axis),
    };
  }
  // An all-way stop. `open` is false so the approach brakes to the line exactly as it would for a
  // red; whether the car may then go is decided at the line (`stopSignClear`), because it
  // depends on how long it has stood there and on who else has. Not `signalised`: nothing here
  // is a red, so nothing crossing it is a violation or a right-on-red.
  if (SIGNAL.stopSigns && node.signal) {
    return {
      signalised: false, stop: true, open: false, yellow: false, remaining: Infinity,
      street: car.lane.phase,
    };
  }
  return cityNetwork().laneSignal(car.lane, t);
}

/**
 * The taxi runs yellows. A yellow on the taxi's axis stops being a hard "no": it becomes
 * "yes if we can still clear the junction before it goes red." That is what a real driver
 * does when they have already committed, and it is why running a yellow does not feel like
 * running a red — cross traffic still has their own yellow buffer before they start moving.
 *
 * Ambient traffic keeps stopping on yellow, so the streets don't turn into a demolition derby.
 * "Clear" here means the front of the car is past the far edge of the junction; that is the
 * point past which cross traffic on their fresh green no longer has to weave. Half a yellow
 * length of slack on top, because the taxi is aggressive by design and cross cars have to
 * launch from standing anyway.
 */
function taxiClearsYellow(car, sig, distToLine) {
  // `sig.yellow` is already "yellow, and it is my approach's phase" — the axis comparison this
  // used to make is exactly what the lane-shaped answer removes.
  if (!car.isTaxi || !sig.yellow) return false;
  const clearDist = Math.max(0, distToLine) + STOP_SETBACK + HALF_ROAD * 2;
  // A near-stopped taxi still commits: without this floor a car that just crept up to the line
  // would refuse to move even with the whole yellow left to use.
  const v = Math.max(car.v, SPEED * 0.7);
  return clearDist / v <= sig.remaining + cityNetwork().signal.yellow * 0.5;
}

// --- Cars -------------------------------------------------------------------

export const CAR_LEN = 3.4;
export const CAR_W = 1.7;
export const MIN_GAP = CAR_LEN + 1.9;   // centre-to-centre, car following car

/**
 * The collision envelope, in the terms `sim/collisions.js` tests it: two circles per car offset
 * ±`CIRCLE_OFFSET` along the body, radius `CIRCLE_R`, touching when their centres come within
 * `2 · CIRCLE_R` — 2.31 units.
 *
 * They live here rather than in `collisions.js` because the overtake has to *steer by* them and
 * `collisions.js` already imports from this file, so putting them the other way round is a cycle.
 * A copy in each would be two numbers that can drift, and the one that drifts is the one nobody
 * runs: the detector fires on impact and would keep firing at whatever width it kept, while the
 * manoeuvre aimed at the other. `tools/probe.mjs` asserts the two agree.
 */
export const CIRCLE_OFFSET = CAR_LEN * 0.28;
export const CIRCLE_R = CAR_W * 0.68;
export const ENVELOPE = CIRCLE_R * 2;
/**
 * How far along its body a vehicle's end collision circles sit. A truck's go out to its own length
 * (sim/collisions.js reads this), so a truck's rear circle is 0.62 further back than a car's —
 * which every tailgate and clearance below has to pay for when the car in front is a truck.
 */
export const circleOffsetOf = (car) => (car?.isTruck ? TRUCK_LEN * 0.28 : car?.len ? car.len * 0.28 : CIRCLE_OFFSET);
/**
 * Long enough that its two end circles leave a waist, so it is tested with a third in the middle: a
 * truck, or a guest that says how long it is drawn (`car.len`, the robo-taxi fleet's 5.6).
 */
export const isLongBody = (car) => Boolean(car.isTruck || car.len > 4.6);

/**
 * The longitudinal clearance two cars need when they are `lateral` units apart across the road.
 *
 * At `lateral` 0 it is 4.22 — a whole body plus the envelope, which is what `BOOST_GAP` (4.5) has
 * always been a hair over. It falls as the car slides sideways and reaches **zero** at a full
 * `ENVELOPE` of separation: past that point no pair of circles can meet however far forward the
 * taxi goes, which is the whole reason the overtake commits the entire lane rather than settling
 * on the centreline.
 *
 * The step at `lateral === ENVELOPE` is real and not smoothed. It is a step *upward* in the room
 * the taxi is granted, and an upward step in a speed cap is chased at ordinary acceleration —
 * only a downward one snaps a car, which is the freeze `seesLeader` documents below.
 */
const envelopeGap = (lateral, leader) => (lateral >= ENVELOPE
  ? 0
  : CIRCLE_OFFSET + circleOffsetOf(leader) + Math.sqrt(ENVELOPE * ENVELOPE - lateral * lateral));

// A truck's collision circles reach out to its own length (`circleOffsetOf`), and the boosting
// taxi's tailgate pays for that (`truckExtra` in `boostGap`). It did not for a while: the circles
// grew in sim/collisions.js and BOOST_GAP stayed car-sized, so a taxi tailgating a truck at 4.5
// sat 1.98 off its rear circle against a 2.31 envelope — a bump every time it caught one, and with
// the truck too heavy to shove clear, the same bump again and again. Ordinary following distance
// has its own fix for the same — MIN_GAP alone queued a car 0.8 units behind a truck's rear bumper
// instead of the intended 1.9, close enough to read as clipped into the box rather than merely
// tight. `followGap`
// below is what every non-boost following and landing check now goes through instead.
export const TRUCK_LEN = 5.6;
export const TRUCK_W = 2.0;
// How often a spawned ambient car is a truck instead. Zero by default — see the `truckChance`
// parameter on spawnCars/createTraffic below — so every existing scripted scenario in tools/ stays
// exactly as deterministic as it was. main.js opts the real game in with this value: about one
// truck for every dozen cars, enough to notice, rare enough that it never reads as "the traffic got
// trucks", which is the brief.
export const TRUCK_CHANCE = 1 / 12;
// Noticeably slower than a car's cruise — first cut was 0.85 and still read as too close to car
// speed, so this one is a real gap rather than a nudge. Corners are cut back by the same 0.7 ratio
// CORNER_SPEED already is from SPEED: a heavier vehicle doesn't hurry in a straight line any more
// than round a bend.
const TRUCK_SPEED = SPEED * 0.65;           // ~5.5 u/s
const TRUCK_CORNER_SPEED = TRUCK_SPEED * 0.7;
// Right turns get their own, slower target on top of that. Swinging a long box round a tight
// corner is the one shape that visibly wants a beat longer than a car takes — real trucks take
// them wide and cautious — where a left sweeps the far diagonal and doesn't read as hesitant at
// TRUCK_CORNER_SPEED. Not applied to boost's own right-turn discount (`cruise * 0.75` below):
// nothing here is ever a boosting car, since only the taxi boosts and the taxi's own isTruck is
// always forced false.
const TRUCK_RIGHT_TURN_SPEED = TRUCK_CORNER_SPEED * 0.6;
// An engine on a call (`onCall`) takes its corners this much quicker: 6.2 u/s on a left and 3.7 on a
// right. At a box truck's 3.9 and 2.3 it ran the sign and then spent four or five seconds in the
// junction everybody was waiting at.
const CALL_CORNER = 1.6;
// The robo-taxi (game/robotaxi.js): a guest car with `car.robo` set, and the one thing about it the
// sim knows is that it drives like a nervous learner. Slower than a truck on the straight, and round
// a corner at a crawl, pulling away gently — every number a fixed rule of the car, never a reaction
// to the taxi (traffic stays predictable: the player takes the risk, not the traffic). Its stop at
// an all-way junction is the long one too (ROBO_STOP_DWELL), so a queue forms behind it.
export const ROBO_SPEED = SPEED * 0.55;      // ~4.7 u/s
const ROBO_CORNER_SPEED = ROBO_SPEED * 0.6;
const ROBO_ACCEL_SCALE = 0.45;
// Arcade's rider race (game/robotaxi.js `RACE`) runs them quicker: `car.roboPace` scales both speeds
// above, `car.roboZip` its pull-away, and `car.roboDwell` replaces ROBO_STOP_DWELL. Still a fixed rule of the car, set when it
// arrives and never changed by anything the taxi does.
// The pitch spring below (search "Rocking") drives the nose-dip/lift on every accel and brake
// event. A truck gets half the excursion for the same Δv — the weight is on the box, not the cab,
// so the driver's-eye view pitches less — and damps harder, so what dip there is settles rather
// than keeps bouncing. "Feels heavier" is these two numbers, nothing else.
const TRUCK_PITCH_SCALE = 0.5;
const TRUCK_PITCH_DAMPING_MULT = 1.8;

// Clear road kept between bumpers, independent of either vehicle's length. MIN_GAP is this same
// number with two car half-lengths already folded in, for the plain car-following-car case every
// following/landing check used to assume unconditionally.
const BUMPER_GAP = MIN_GAP - CAR_LEN;
const vehicleHalfLen = (car) => (car?.isTruck ? TRUCK_LEN : car?.len ?? CAR_LEN) / 2;
/**
 * Centre-to-centre gap `follower` must keep behind `leader` — the pairwise version of MIN_GAP,
 * correct whichever of the two (or both, or neither) is a truck. `leader` may be undefined (no one
 * ahead), in which case it falls back to a car-sized assumption same as MIN_GAP always did.
 */
const followGap = (follower, leader) => (follower.ram && leader?.isTaxi
  ? RAM_GAP
  : vehicleHalfLen(follower) + vehicleHalfLen(leader) + BUMPER_GAP);

/**
 * What a patrol chasing the taxi keeps behind it instead: nothing. Centre to centre, two cars nose
 * to tail touch at `2 * CIRCLE_OFFSET + ENVELOPE` — 4.22 — so 3.9 has the cop's front circle 0.3
 * into the taxi's rear one, which is contact rather than a near miss. Being touched by the cop is
 * the bust (game/patrol.js), and a cop that queued politely a car length back could only ever
 * catch a taxi that drove into *it*. Only the patrol sets `ram`: a robbery's cops box the taxi in,
 * which is a different game.
 */
const RAM_GAP = 3.9;

// What a boosting taxi keeps instead. It stays in its lane now, so a leader it doesn't see is a
// leader it rear-ends — but queueing at the ambient distance would read as the maniac politely
// joining the back. 4.5 centre-to-centre puts the near collision circles (offset ±0.95 along the
// body) 2.6 apart against an envelope of 2.31: close enough to look like tailgating, still 0.29
// clear of a crash, and `step` is clamped to `allowed` so it cannot overshoot into that margin.
//
// Not run through followGap: it's tuned against the collision envelope in collisions.js, not
// against bumper-to-bumper road, so behind a truck it grows by exactly how much further back the
// truck's rear circle sits than a car's (`truckExtra`) — 5.12 rather than 4.5, the same 0.29 of
// daylight either way.
const BOOST_GAP = MIN_GAP * 0.85;
const truckExtra = (leader) => circleOffsetOf(leader) - CIRCLE_OFFSET;

// BOOST_GAP's daylight, kept off a truck's body too.
const BODY_MARGIN = 0.29;
// Which trucks the taxi brakes for by body: heading within ~70° of the taxi, within this
// Manhattan distance. 30 is past the overdrive top's stopping distance from a crawling truck.
const TRUCK_SAME_WAY = 0.35;
const TRUCK_SCAN = 30;
/**
 * How far the boosting taxi can go along `yaw` (its own heading, by default) before its nose circle
 * comes within the collision envelope, plus BOOST_GAP's ~0.3 of daylight, of any of `leader`'s
 * circles. Measured in the world rather than along the lane, because the lane bookkeeping cannot
 * see a truck swinging round a corner in front — see `truckRoom` in `update`. Infinity when nothing
 * is ahead within reach.
 */
function envelopeRoom(car, leader, yaw = car.yaw) {
  const hx = Math.cos(yaw);
  const hz = -Math.sin(yaw);
  const nx = car.x + hx * CIRCLE_OFFSET;
  const nz = car.z + hz * CIRCLE_OFFSET;
  const off = circleOffsetOf(leader);
  const lx = Math.cos(leader.yaw) * off;
  const lz = -Math.sin(leader.yaw) * off;
  const reach = ENVELOPE + BODY_MARGIN;
  let room = Infinity;
  for (const k of isLongBody(leader) ? [-1, 0, 1] : [-1, 1]) {
    const rx = leader.x + lx * k - nx;
    const rz = leader.z + lz * k - nz;
    const along = rx * hx + rz * hz;
    if (along <= 0) continue;
    const lat = Math.abs(rx * hz - rz * hx);
    if (lat >= reach) continue;
    room = Math.min(room, along - Math.sqrt(reach * reach - lat * lat));
  }
  return Math.max(0, room);
}
/** Road left before `car` is on the lane its turn lands on; negative once it is on it. */
const toExit = (car) => (car.state === 'turn' ? (1 - Math.min(car.turnT, 1)) * car.turnLen : -car.s);
/** `envelopeRoom` with no heading: straight-line daylight from the taxi's nose to `leader`'s body. */
function bodyClearance(car, leader) {
  const nx = car.x + Math.cos(car.yaw) * CIRCLE_OFFSET;
  const nz = car.z - Math.sin(car.yaw) * CIRCLE_OFFSET;
  const off = circleOffsetOf(leader);
  const lx = Math.cos(leader.yaw) * off;
  const lz = -Math.sin(leader.yaw) * off;
  let room = Infinity;
  for (const k of isLongBody(leader) ? [-1, 0, 1] : [-1, 1]) {
    const d = Math.hypot(leader.x + lx * k - nx, leader.z + lz * k - nz);
    room = Math.min(room, d - ENVELOPE - BODY_MARGIN);
  }
  return Math.max(0, room);
}
/** The leader's speed along the taxi's heading — all of it in line, none of it crossing. */
const closingFloor = (car, leader) => Math.max(0, (leader.v ?? 0) * Math.cos(leader.yaw - car.yaw));

/**
 * The tailgate distance a boosting taxi actually wants right now.
 *
 * `BOOST_GAP` while it is in its lane, and while it is *leaving* it, whatever the collision
 * envelope still needs at the offset reached so far — falling to zero once the taxi is a full
 * envelope width across, which is exactly when the two bodies can no longer meet.
 *
 * This is what makes an overtake from a standing start possible at all, and it is worth being
 * precise about why, because "suppress the leader brake while committed" is what the moving pass
 * has always done and it looks like the same problem. It isn't. A moving pass begins 10 units back
 * and the swing takes 7 units of road, so the taxi is out of the lane long before the gap could
 * matter — the suppression is free. A pass out of a queue begins at 4.5 units with the leader
 * *stationary*: suppress the brake there and the taxi covers the whole 4.5 in a quarter of a second
 * with the lane change a fifth done, which is a rear-end, not an overtake.
 *
 * A shrinking gap is the honest version of the same idea. The taxi noses up alongside as it swings,
 * ending level with the car it is passing rather than a body-length behind it, and it can never
 * reach a position the detector calls a crash — the constraint *is* the detector's own geometry.
 */
// A peek (`peeking`) is sized by how far apart the two actually are across the road, because the
// turner is the one moving out of the way: the taxi's own offset says 1.5 for the whole manoeuvre,
// which would hold it a car length behind the turner, at its corner speed, all the way round.
const boostGap = (car, leader) => (car.passOffset > 0
  ? Math.min(BOOST_GAP + truckExtra(leader), envelopeGap(car.passOffset, leader))
  : peeking(car, leader)
    ? Math.min(BOOST_GAP + truckExtra(leader), envelopeGap(sideGap(car, leader), leader))
  : BOOST_GAP + truckExtra(leader) + (car.passArmed !== undefined && !car.passing ? COMBO_TAILGATE : 0));
/**
 * How fast the taxi may go while it swings out round `leader`, `ahead` units behind it — the cap
 * the tailgate becomes for the length of the swing, in place of `leader.v + sqrt(2·brake·room)`.
 *
 * That expression is the speed you can still *stop* from inside the room you have now, and during
 * the swing it is the wrong question twice over: the room is measured at the offset the taxi has
 * reached so far, and that offset grows with every unit of road the taxi covers, so the gap it
 * needs shrinks to nothing within half the change. Asked anyway, it held the taxi to the speed of
 * the car it was pulling out round for the first half of every pass that started from a tailgate:
 * measured over 24 cities with the combo thrown at every car and 30% trucks, the cap bound on 20%
 * of a car pass's frames and 29% of a truck's, a truck pass reached the truck's tail at a median
 * 18.3 u/s, and what it looked like from the thumb was the taxi hesitating as it went alongside —
 * worst behind a truck, which the taxi has been tailgating at truck speed (Tyler, 2026-10-14).
 *
 * So it looks ahead instead. The swing is paced by road, so after `x` more units the offset is
 * known exactly, and so is the gap that offset needs (`boostGap`'s own envelope rule). Held at a
 * steady `v` the taxi closes `x · (1 − leader.v / v)` on the leader over those `x`, and the pass is
 * safe at `v` if that never eats into the gap the offset at `x` still needs. Inverted, every `x`
 * gives a ceiling, and the cap is the lowest of them — sampled across the part of the swing that
 * still overlaps the leader's envelope, past which nothing can touch. A standing lane change is
 * credited road faster than it rolls (`passCredit`), which only ever makes the real offset larger
 * than the one assumed here. The positional budget still clamps each step to the room the taxi has
 * *now*, so a leader that brakes mid-swing is caught there, as before. `?passpace=classic` keeps
 * the stopping-distance cap.
 */
function swingCap(car, leader, ahead) {
  if (!passPaced || !car.passing || car.pass >= 1 || leader !== car.passTarget) return 0;
  const lateral = passLateralOn(car);
  const fade = PASS_FADE * (lateral / PASS_LATERAL);
  const lv = Math.max(0, leader.v ?? 0);
  const STEPS = 10;
  let cap = Infinity;
  for (let k = 1; k <= STEPS; k++) {
    const t = car.pass + ((1 - car.pass) * k) / STEPS;
    const x = (t - car.pass) * fade;
    const lat = passEase(t) * lateral;
    const need = Math.min(BOOST_GAP + truckExtra(leader), envelopeGap(lat, leader));
    if (need === 0) break;
    const slack = ahead - need;
    if (slack >= x) continue;
    cap = Math.min(cap, slack <= 0 ? lv : lv / (1 - slack / x));
  }
  return cap;
}
let passPaced = true;
/** `?passpace=classic` holds a swinging taxi to the stopping-distance cap; anything else looks ahead. */
export function setPassPace(name) {
  passPaced = name !== 'classic';
}
/**
 * Extra daylight behind a car the taxi is not passing, wherever the overtake combo
 * (game/overtake.js) decides passes — held until the pull-out actually starts, not just until the
 * combo arms, because an arm thrown mid-junction waits for the next lane (passes are only decided
 * on one) and closing to BOOST_GAP in the meantime bumped the car it was about to go round.
 * BOOST_GAP's 0.29 was sized for a tailgate that lasted a
 * fraction of a second before the taxi pulled out; held behind a car indefinitely at 17-23 u/s it is
 * too thin to survive the leader's own small hiccups, and one is built in: a car landing off a
 * junction drops the frame's overshoot (`car.s = 0` below), a 0.24-unit step backwards at 17 u/s,
 * which bumped the taxi on the probe's staging every time. 1.5 is still visibly on its bumper —
 * and well inside PASS_TRIGGER, so the pass starts the frame the combo arms.
 */
const COMBO_TAILGATE = 1.5;
/**
 * Is `leader` the taxi, and the taxi already braking for this truck's body? Then the truck must not
 * hold for it in turn, whatever the lane bookkeeping says about who is in front.
 *
 * The two answer "who is ahead" differently, and around a junction they can disagree both ways
 * round. A car mid-turn is listed on its exit lane at `-(1 - turnT) · 5`, a stand-in, so a taxi
 * that has just crossed straight on at `s ≥ 0` reads as *in front* of a truck still swinging onto
 * the same lane — and so does a taxi further round a left onto it than the truck is round its
 * right. The truck queues behind the taxi; the taxi brakes for the truck by its body (`truckRoom`),
 * which really is in front of it. Each waits for the other, forever: measured, 3 runs in 40
 * (24 cities × 90s at 35% trucks) ended with the taxi parked behind a truck stopped mid-corner for
 * the rest of the run, 72-80s. The body is what can be hit, so the body wins. Ambient cars never
 * meet this, because nothing but the taxi brakes for a body.
 */
const truckHoldsForPhantom = (car, leader) => car.isTruck && leader?.isTaxi === true
  && leader.truckAhead === car;
/**
 * How far clear of the car it just passed the taxi must be before it may cut back in.
 *
 * The commitment used to end the moment the taxi's *lane position* went past the leader's, and a
 * lane position is a centre point: level, not clear. So the taxi began its tuck-in a metre and a
 * half ahead of a car it was still bodily alongside, cut across its nose over the next
 * `PASS_FADE` units, and the two came within **2.01** units — inside the 2.31 collision envelope,
 * on every seed, because the geometry that produces it has nothing random in it. It is the "still
 * behind it when tucking in" column of the PASS_TRIGGER table, promoted to the usual outcome by a
 * taxi that now closes properly instead of hanging back.
 *
 * A car length and a half puts the whole body past before the wheel comes back.
 */
const PASS_CLEAR = CAR_LEN * 1.5;

// --- A cop overtaking the taxi ------------------------------------------------
//
// See the cop-pass block in `update`. The manoeuvre is the taxi's; these are only its gate.
//
// Pulls out from 12 back. A cop closes on a crawling taxi at ~13 u/s (21.7 against 8.5), so it
// arrives at its following distance within a frame or two of any trigger inside this, and a cop
// that pulled out from the full following gap would be alongside before the swing was half done.
const COP_PASS_TRIGGER = 12;
// Only past a taxi doing under 70% of the cop's own ceiling — 15 u/s. Above that the relative
// speed is too small to finish inside the two straight junctions the gate asks for: from 12 back
// to PASS_CLEAR ahead is 17 units of relative displacement, which at 6 u/s is 60 units of road.
const COP_PASS_SLOWER = 0.7;
// How far the borrowed lane has to be empty. The manoeuvre is about two seconds from pull-out to
// cut-in (17 units relative at 13 u/s, plus two swings), and an oncoming car closes at ~30 u/s
// against a cop at chase speed — but an oncoming *cop* closes at 40, and 60 was measured letting
// one meet a passing cop head on (1 event in 30). 90 covers two seconds of that.
const COP_PASS_SIGHT = 90;
// Once out, how near an oncoming car gets before the pass is given up — a second at the closing
// speed, which is room for a cop still behind the taxi to drop back and cut in.
const COP_PASS_ABORT = 40;
// How far ahead of a cop out in the oncoming lane traffic coming the other way brakes for it.
const COP_PASS_YIELD = 25;
// Road the taxi must have clear in front of it for a cop to cut into: PASS_CLEAR to get past, a
// following gap behind whatever is ahead, and a body. Without it the cop tucks in on top of the
// car the taxi was queued behind.
const COP_PASS_CUT_IN = PASS_CLEAR + 2 * CAR_LEN + 4;
// The street racer's overtake (`racePass`): the cop's gate, pulling out from further back so it goes
// round a car it is catching rather than one it has already stopped behind. It is rare all the
// same, because a racer is seldom held up: over 96 headless races it spent ~0.3s a race within 10
// of anything under 70% of its pace, and passed 15 times at 20 (9 at 10). The racer does not
// scatter traffic in front of it the way a chasing cop does — that was clearing exactly the cars
// it would pass, and dropping it did not move a race time (median 14.8s either way).
const RACER_PASS_TRIGGER = 20;
// How long the cop stands on its brakes once it has cut in. Long enough that a taxi following at
// cruise comes to a full stop behind it (1 unit from 8.5 u/s under an ordinary brake, well inside
// a second) and the stern-chase cops have a moment to arrive behind; short enough that a player who
// neither rams nor goes round has lost a couple of seconds of the robber's clock, not the fare.
const BRAKE_CHECK = 2.5;
// A cop that is *already* in front of the taxi on its road brake-checks too, without going round
// it first. Only the overtake used to arm the brake check, so a cut-off cop that turned onto the
// taxi's road ahead of it — or one the taxi turned in behind — drove on down the straight at chase
// speed, and read as police that had not seen the taxi or were leaving. Within COP_AHEAD_REACH of
// the taxi's nose, because further out the cop would be stood down before the taxi got there; and
// it waits the time the taxi needs to cover the gap at cruise on top of BRAKE_CHECK, capped at
// COP_AHEAD_WAIT, so the block is still standing when the taxi arrives. Once per cop per
// COP_AHEAD_GAP seconds: a cop that pulls away and is caught on the next block would otherwise
// stop in front of the taxi on every lane, which is a wall rather than a chase.
//
// Two more fences, each an overlap `tools/probe.mjs` measured first. The taxi has to be on a lane
// and at least COP_AHEAD_NEAR back when the brake goes on: a taxi tailgating the cop through a
// junction was 2.1 units behind it, still mid-arc, when it stopped. And the cop comes to rest no
// nearer the junction it has just left than COP_AHEAD_MOUTH: stopped 0.9 into the lane, its 45°
// body reached across the mouth of the box, and a car turning out of the oncoming lane swept
// through it — a turning car does not pull over. Past a queued car's hold line plus a body, it
// clears both.
const COP_AHEAD_REACH = 36;
const COP_AHEAD_NEAR = MIN_GAP + 2;
const COP_AHEAD_MOUTH = STOP_SETBACK + CAR_LEN;
const COP_AHEAD_WAIT = 2.5;
const COP_AHEAD_GAP = 8;

// --- A cop across the road ----------------------------------------------------
//
// A cop holding a roadblock or a brake check does not sit square in its lane: it swings to 45° to
// the road it is blocking (`blockAxis`) — the nearest diagonal — as it stops, a skid rather than a
// park. Render-only like the knock and the pull-over, so the lane model is untouched; but
// `sim/collisions.js` reads the drawn pose, so the angle is real to the one car that is tested.
//
// On a lane (the brake check) it also slides onto the road's centreline, so the body stands across
// both lanes: a 45° body is (CAR_LEN + CAR_W)·0.707 = 3.6 across, reaching 1.8 either side of the
// middle. The first cut slid only half a lane, to 1 off the middle, which kept it clear of an
// oncoming car's flank at 1.15 and read on screen as a cop parked askew in one lane. On the
// centreline it is 0.65 into that flank, and ambient traffic is never collision-tested — so the
// oncoming car pulls over for it (`laneBlocks`, up by the pull-over), which puts its flank at 2.65.
// An arterial keeps the half-lane slide: its centreline is the median (`blocksOnCentreline`).
// In a junction the cop is already stopped on the centreline (`acrossPoint` in game/robbery.js),
// so it only turns.
//
// Swung over SLEW_TIME seconds, which is a skid: the car is stopping anyway, and a rotation paced
// by the road it covers would never finish on a cop that stops in two units. Undone over
// SLEW_RECOVER units of road as it pulls away, so it drives out of the pose instead.
const SLEW_TIME = 0.4;
const SLEW_RECOVER = 2.5;

/**
 * Does a cop braking on this lane slide all the way to the centreline? On an ordinary street, yes.
 * An arterial's centreline is the planted median, which already closes the far carriageway, so
 * there it keeps to the half-lane slide and stands across its own side of the road.
 */
const blocksOnCentreline = (car) => laneOffsetFor(car.d, car.i, car.j) <= LANE + 1e-9;

// --- The U-turn ---------------------------------------------------------------
//
// A chasing cop that the taxi has gone past the other way flips round in the road, rather than
// driving on to the next junction and lapping the block to come back. A patrol that spotted a taxi
// boosting the opposite way used to do exactly that: the only thing the router can do with a car
// facing away from its target is a three-leg lap, and a cop that drives off round the block the
// moment it sees you reads as a cop that has not seen you.
//
// **Mid-block, not at a junction.** The junction is where the network could have grown a U-turn
// for free (a fourth turn out of every lane), and it is the wrong place for this one: the cop is
// driving *away* from the taxi, so waiting for the next box costs it most of a lane of driving the
// wrong way before it can come back. The flip right there is the thing that sells it.
//
// The sim moves the car onto the opposite lane on the frame it starts, at the point directly across
// from where it stands, and holds it there while the render swings the body round a semicircle
// between the two (`car.uturn`). That puts it in the new lane's bookkeeping from the first frame —
// traffic coming the other way sees a car ahead of it at once — and the drawn arc never leaves the
// span of lane it lands on: from the landing point it bulges forward by the radius and comes back.
//
// What it cannot do is be seen by the lane it *left*, which is what the clearance test is for:
// nothing but the taxi is collision-tested (sim/collisions.js), so a car behind that drove into the
// space would drive through the cop, with nothing logged. See `uturnClear`.

/** Through the arc, in u/s. A semicircle of radius 2 at 6 u/s is a second: a flick, not a crawl. */
const UTURN_SPEED = 6;
/** Road kept clear between the arc and anything it must not touch, the junction boxes included. */
const UTURN_MARGIN = 1;
/**
 * How far over UTURN_SPEED a cop may be and still go, in u/s — the arc takes the rest off at once,
 * which reads as the skid it is. Some windows are well under a unit long, and a cop braking into one
 * a frame late arrived at 7.6 with 0.7 of window left: at a strict 6.5 it could neither go nor stop,
 * drove on, and had braked from 18 for nothing.
 */
const UTURN_SLACK = 2;
/**
 * How long a cop stands in the window waiting for the road to clear before it gives up on this
 * lane and drives on, in seconds. In a getaway's traffic the wait had a long tail: over 30 staged
 * getaways, cops asked to turn round near the taxi stood for 22s in all for 3 U-turns, which is a
 * cop parked in the road rather than a cop chasing. A second is most of what the arc itself takes.
 */
const UTURN_PATIENCE = 1;

/**
 * Where on its lane a car could U-turn, or null if it cannot turn here at all.
 *
 * `lo..hi` is the window of `s` it can start from, and it is narrow — under two units of a
 * 12-unit lane — because both ends of the manoeuvre have to stay on the lane. `hi`: the arc bulges
 * forward by its radius, and the nose must not enter the junction ahead. `lo`: the landing point
 * is the far lane's `c - s`, and landing inside that lane's own stop line runs the light (see
 * "A car handed back to the traffic model inside its own stop line" in CLAUDE.md), so it has to
 * land far enough back to stop from UTURN_SPEED at an ordinary brake.
 *
 * Only on a straight ordinary street. An arterial's centreline is the planted median, and a lane
 * over the river is a bridge deck — an arched one, or the drawbridge, which can open under it.
 */
export function uturnWindow(car) {
  if (car.state !== 'drive' || car.pass > 0 || car.passing || car.roadblock > 0 || car.slew > 0
    || car.pullover > 0.05 || car.knock) return null;
  if (!blocksOnCentreline(car)) return null;
  const net = cityNetwork();
  const lane = car.lane;
  const from = net.nodeById.get(lane.from);
  const back = net.laneByGrid(opposite(car.d), from.gi, from.gj);
  if (!back || back.degenerate || back.from !== lane.to || closedLanes.has(back.id)) return null;
  const h = lane.path.tangentAt(0);
  const end = lane.path.tangentAt(lane.length);
  if (Math.abs(h.x - end.x) + Math.abs(h.z - end.z) > 1e-6) return null;
  const banks = riverBanks();
  if (banks) {
    const z0 = lane.path.at(0).z;
    const z1 = lane.path.at(lane.length).z;
    if (Math.max(z0, z1) > banks.z0 && Math.min(z0, z1) < banks.z1) return null;
  }
  // The far lane runs the other way, so the landing point's `s` there is `c - s` here.
  const p = lane.path.at(car.s);
  const o = back.path.at(0);
  const t = back.path.tangentAt(0);
  const across = (p.x - o.x) * t.x + (p.z - o.z) * t.z;
  const c = car.s + across;
  const r = Math.abs((p.x - o.x) * t.z - (p.z - o.z) * t.x) / 2;
  const hi = Math.min(lane.length - r - CAR_LEN / 2, c - CAR_LEN / 2) - UTURN_MARGIN;
  const lo = c - (back.length - STOP_SETBACK - (UTURN_SPEED * UTURN_SPEED) / (2 * brake()) - UTURN_MARGIN);
  if (car.s > hi || lo > hi) return null;
  return { back, c, r, h, lo, hi };
}

/**
 * Nothing on this stretch of road that the arc could meet before it is done.
 *
 * Measured in the cop's own frame — `along` its heading, `side` toward the far lane — against every
 * car on the road, by where each will be over the second the arc takes rather than where it is:
 *
 *   - coming up behind in the lane it is leaving, which loses sight of it on the first frame;
 *   - standing in the way of the bulge ahead of it;
 *   - coming the other way in the lane it lands in — they see it at once, but have to be able to
 *     stop for it from where they are;
 *   - and anything crossing or turning near it, which the lane bookkeeping has no view of at all.
 *
 * The taxi is held further off than anything, because touching the taxi is the arrest: a cop that
 * U-turned into a taxi driving past it would bust the player for being overtaken.
 */
function uturnClear(car, sw, cars) {
  const p = car.lane.path.at(car.s);
  const n = { x: -sw.h.z, z: sw.h.x };
  // `n` is one perpendicular; point it at the far lane.
  const toBack = sw.back.path.at(Math.max(0, Math.min(sw.back.length, sw.c - car.s)));
  if ((toBack.x - p.x) * n.x + (toBack.z - p.z) * n.z < 0) { n.x = -n.x; n.z = -n.z; }
  const time = (Math.PI * sw.r) / UTURN_SPEED + 0.3;
  const body = CAR_LEN + UTURN_MARGIN;
  for (const other of cars) {
    if (other === car || other.crashed || other.staged) continue;
    const dx = other.x - p.x;
    const dz = other.z - p.z;
    const along = dx * sw.h.x + dz * sw.h.z;
    const side = dx * n.x + dz * n.z;
    const reach = other.v * time + (other.isTaxi ? 2 : 0);
    if (side < -sw.r - CAR_W || side > 3 * sw.r + CAR_W) {
      // Off this road's width — unless it is about to turn onto it near the arc.
      if (other.state !== 'turn' || Math.hypot(dx, dz) > 2 * sw.r + body + reach) continue;
      return false;
    }
    const heading = Math.cos(other.yaw) * sw.h.x - Math.sin(other.yaw) * sw.h.z;
    // Crossing or part way round a corner: by distance alone. Not every car in a junction — a
    // straight-through crossing is `state === 'turn'` too (see CLAUDE.md), and the taxi that has
    // just boosted past the cop is usually one, going straight away from it.
    if (Math.abs(heading) < 0.7) {
      if (Math.hypot(dx, dz) < 2 * sw.r + body + reach) return false;
    } else if (heading > 0) {
      if (along < 0 ? -along < body + reach : along < sw.r + body) return false;
    } else if (along > 0 ? along < sw.r + body + reach : -along < body) {
      return false;
    }
  }
  return true;
}

/** Put the car on the far lane and start the swing — see the notes above `UTURN_SPEED`. */
function startUturn(car, sw) {
  const p = car.lane.path.at(car.s);
  const s = sw.c - car.s;
  const q = sw.back.path.at(s);
  const r = Math.hypot(q.x - p.x, q.z - p.z) / 2;
  const n = { x: (q.x - p.x) / (2 * r), z: (q.z - p.z) / (2 * r) };
  // Which way the body leans: toward the side of the car the turn is *not* on, like a corner. With
  // right-hand traffic the far lane is always on the left, but reading it off the geometry costs
  // nothing and is what a mirrored city would need. Right is (-h.z, h.x) — see the pull-over.
  const dir = n.x * -sw.h.z + n.z * sw.h.x > 0 ? 1 : -1;
  car.uturn = { p, n, h: sw.h, r, len: Math.PI * r, t: 0, dir };
  car.uturnWanted = false;
  car.lane = sw.back;
  car.s = s;
  car.turn = null;
  car.stopAt = null;
  syncGrid(car);
  car.dOut = car.d;
  car.intentLane = null;
  car.intentTurn = null;
  car.lateTurn = null;
  car.route = [];
  car.routeConsumed = false;
  car.v = Math.min(car.v, UTURN_SPEED);
}
// --- The taxi's bootleg turn (game/bootleg.js) ------------------------------------------------
//
// The cop's U-turn above is a careful thing: a narrow window, a clearance test, a second at 6 u/s.
// That is right for a car the collision pass does not test and wrong for the player, who asked for
// a 180 *now* and gets "no room" or a crawl. This is the other end: the taxi spins round where it is,
// sliding on down the road while it does, and lands on the far lane facing back the way it came in
// under half a second. No clearance test — the taxi *is* collision-tested (sim/collisions.js), so
// whatever it spins into is a bump it pays for, which is the honest price of doing it in traffic.
//
// It reuses the U-turn's bookkeeping (`car.uturn`, kind 'spin'): the car is moved onto the far lane on
// the first frame so traffic coming the other way sees it at once, and the render pass draws the
// slide and the rotation from the lane it left.

/**
 * How long the spin takes, in seconds. The first cut was 0.42 — one clean half turn — and read as
 * "almost a too perfect rotation". The choreography below has three beats in it, and under ~0.6s
 * the first and last of them are over before the eye finds them; the last ~0.1s on top is the
 * straight run-in (SPIN_KEYS), which at 0.62 without it still read as rotating on the spot.
 */
export const SPIN_TIME = 0.76;
/** Fraction of its speed the taxi keeps through the spin, and the floor it comes out at. */
const SPIN_KEEP = 0.55;
/** How far it slides on down the road while it spins, as a fraction of the road it would cover. */
const SPIN_SLIDE = 0.5;

// The shape of the spin, as the angle turned toward the far lane (radians) at each key of `t`. A
// real handbrake turn is not one clean half turn: the driver flicks the nose *away* first to load
// the car up, it then swings round past the 180 as the tail lets go, and settles back. Every key is
// a turning point of the angle, so each span eases in and out (a smoothstep) and the rate is zero
// exactly where the motion reverses. The first cut swung 0.5 past the 180 and whipped 0.16 back
// under it, with twice this tilt, and read as springy; this is the calmer second pass.
const SPIN_KEYS = [
  [0, 0],
  [0.14, 0],                    // carrying on straight, so the spin reads as momentum, not a pivot
  [0.32, -0.28],                // the flick out, away from the far lane
  [0.74, Math.PI + 0.22],       // the oversteer, past the 180
  [1, Math.PI],                 // the tail settles back, square in the lane
];
/** The span of `t` the car crosses to the far lane over — after the run-in, done before it settles. */
const SPIN_CROSS = [0.3, 0.9];
/**
 * How deep the arc runs: the furthest down the road it reaches, as a fraction of the road its speed
 * would cover over the spin, at `t` = SPIN_PEAK — after which it slides back to where it lands, as
 * a car that has turned round and is now driving the other way does.
 */
const SPIN_REACH = 0.6;
const SPIN_PEAK = 0.7;
/** How far the flick carries the body sideways, away from the far lane, in units — the arc's width. */
const SPIN_FLICK_SHIFT = 1.1;
/** Most the body tilts in a spin, in radians, and the rate (rad/s) that buys about three quarters of it. */
const SPIN_TILT = 0.14;
const SPIN_TILT_RATE = 6;

/**
 * The spin's angle toward the far lane at `t` (0..1), and its rate in radians per unit `t`. The
 * render pass draws the yaw off the first and the body's tilt off the second.
 */
export function spinAngle(t) {
  const u = Math.max(0, Math.min(1, t));
  for (let k = 1; k < SPIN_KEYS.length; k++) {
    const [t1, a1] = SPIN_KEYS[k];
    if (u > t1 && k < SPIN_KEYS.length - 1) continue;
    const [t0, a0] = SPIN_KEYS[k - 1];
    const f = (u - t0) / (t1 - t0);
    return {
      a: a0 + (a1 - a0) * f * f * (3 - 2 * f),
      rate: ((a1 - a0) * 6 * f * (1 - f)) / (t1 - t0),
    };
  }
  return { a: Math.PI, rate: 0 };
}

// --- The handbrake cut (the default; `?uturn=classic` is the spin above) -------------------------
//
// The spin above is choreographed as an *angle* over time, with the car's position slid along
// underneath it, and however the keys were tuned it read as "rotating or pivoting on the spot"
// (Tyler, 2026-10-09). A second pass that kept it angle-first and added momentum and a fishtail
// read as "messy": the extra swings were the angle doing something the path was not.
//
// So this one is path-first, the way a handbrake U-turn actually happens. The car's centre drives
// a hairpin — a long run on down the road, a round bulb across it, and back out along the far lane
// (`handbrakePath`) — at a speed that falls from the speed it came in at and builds back up to the
// one it leaves at, and the body points where it is *going* plus a slip angle: the tail hung out
// past the line, most when broadside, gone by the exit. The rotation is the motion's, so it cannot
// be faster than the car is getting round, and there is nothing in it to wobble.
//
// A third pass took its timing from the drift (Tyler, 2026-10-10: the second "stilted and really
// slow", the taxi losing "almost all its momentum" to the two brake taps — "the move that is feeling
// really good is the drift boost"). The drift holds the boost cruise through the corner, deaf to the
// pedal, and pays out a kick on the exit. So this one does the same three things: it goes in at the
// speed the taxi had *before* the first tap (`spinTaxi`'s `entry`), holds that speed round the
// hairpin rather than scrubbing it in the bulb, and lands into the drift's own exit kick and carry
// (`car.spinKicks` tells main.js to bark the flame). Shorter too: the reach was halved, so at the
// Loco top the whole turn is ~0.7s against the second pass's 1.5.
//
// A fourth pass tried making the kick the player's — Loco pressed in the back half of the turn
// powered out of it — and it came back automatic (Tyler, 2026-10-10: "it feels good, looks good,
// and the blue tailpipe signals you pulled off [the] combo"). Every landing kicks. No slow-mo
// either: the move is a quick reversal to get away, not a cinematic one.
//
// Every number here is a first guess at a feel, not a measurement.

/** How far down the road the bulb reaches, per u/s of entry speed: ~8 units from 23 u/s. */
const HB_REACH = 0.35;
/** ...but never less than this, so a slow one still sweeps rather than pivots. */
const HB_REACH_MIN = 5;
/**
 * How far past the end of the lane it may reach, into the junction ahead. A taxi at chase speed
 * usually has 5-odd units of lane left, and no slide from 25 u/s stops in that without reading as
 * hitting a wall. What it slides into there, the collision pass charges, as it always has.
 */
const HB_OVERRUN = HALF_ROAD + 1;
/** The bulb's roundness: the speed across at its apex, as a multiple of the road it crosses. */
const HB_BULB = 1.7;
/** Straight-ish road between landing on the far lane and the bulb, in seconds of exit speed. */
const HB_EXIT = 0.3;
/**
 * The tail's slip past the direction of travel, in radians (~49°), and when it builds and lets go,
 * as spans of `t`. It is on a clock rather than tied to the path's heading because the handbrake is
 * pulled *before* the car turns: tied to the heading, the slip and the turn arrived together at the
 * apex and swung the body 90° in a tenth of a second, which is the pivot again.
 */
const HB_SLIP = 0.85;
const HB_SLIP_IN = [0.05, 0.35];
const HB_SLIP_OUT = [0.6, 0.95];
/** How hard the entry run bends toward the bulb: the start's tangent as a share of the reach. */
const HB_ENTRY = 0.6;
/** Exit speed: this fraction of the entry speed, and never under this multiple of cruise. The kick
 * (DRIFT_EXIT) goes on top on the frame it lands. */
const HB_KEEP = 1;
const HB_FLOOR = 1.25;
/**
 * Seconds the turn takes, as a multiple of the time the path would take at the mean of the entry
 * and exit speeds — 1 holds the speed all the way round — and the range it is held to.
 */
const HB_SLOW = 1;
const HB_TIME = [0.5, 1];
/** Body tilt: the most, and the yaw rate (rad/s) that buys about three quarters of it. */
const HB_TILT = 0.2;
const HB_TILT_RATE = 5;

let spinStyle = 'handbrake';

/** `?uturn=classic` puts the first bootleg back; anything else is the handbrake turn. */
export function setSpinStyle(name) {
  spinStyle = name === 'classic' ? 'classic' : 'handbrake';
}

/**
 * The hairpin, in the car's own frame — `x` down the road it was on, `y` across toward the far lane
 * — from (0, 0) heading +x to (`down`, `w`) heading −x, as two cubic Hermite spans meeting at the
 * apex (`reach`, w/2), which they cross heading straight across. Sampled into an arc-length table
 * of [x, y, distance, heading], heading as the angle turned toward the far lane (0 to π, unwrapped).
 *
 * The bulb's tangent is what makes it round: at HB_BULB × w the first span swings a little toward
 * the near kerb before it turns in (well under a unit — the taxi's half width fits between its own
 * lane's centre and the kerb), which is the wide entry a driver takes to make the turn.
 */
function handbrakePath(reach, w, down) {
  const k2 = HB_BULB * w;
  const spans = [
    // [x0, y0, tx0, ty0, x1, y1, tx1, ty1]
    [0, 0, Math.max(reach * HB_ENTRY, 1), 0, reach, w / 2, 0, k2],
    [reach, w / 2, 0, k2, down, w, -Math.max(reach - down, 1), 0],
  ];
  const N = 40;
  const rows = [];
  let len = 0;
  let heading = 0;
  let px = 0, pz = 0;
  for (const [x0, y0, a0, b0, x1, y1, a1, b1] of spans) {
    for (let i = rows.length ? 1 : 0; i <= N; i++) {
      const u = i / N;
      const h00 = 2 * u ** 3 - 3 * u * u + 1, h10 = u ** 3 - 2 * u * u + u;
      const h01 = -2 * u ** 3 + 3 * u * u, h11 = u ** 3 - u * u;
      const x = h00 * x0 + h10 * a0 + h01 * x1 + h11 * a1;
      const y = h00 * y0 + h10 * b0 + h01 * y1 + h11 * b1;
      const d00 = 6 * u * u - 6 * u, d10 = 3 * u * u - 4 * u + 1, d11 = 3 * u * u - 2 * u;
      const dx = d00 * x0 + d10 * a0 - d00 * x1 + d11 * a1;
      const dy = d00 * y0 + d10 * b0 - d00 * y1 + d11 * b1;
      if (rows.length) len += Math.hypot(x - px, y - pz);
      // Unwrapped against the last row, so it runs 0..π without a jump.
      const raw = Math.atan2(dy, dx);
      heading = rows.length ? heading + Math.atan2(Math.sin(raw - heading), Math.cos(raw - heading)) : 0;
      rows.push([x, y, len, heading]);
      px = x; pz = y;
    }
  }
  return rows;
}

/** Where on the hairpin the car is at `t` (0..1): its distance along it, and its speed in u/s. */
function handbrakeAlong(sp, t) {
  const u = Math.max(0, Math.min(1, t));
  const { len, m0, m1, time } = sp;
  const along = len * (-2 * u ** 3 + 3 * u * u) + m0 * (u ** 3 - 2 * u * u + u) + m1 * (u ** 3 - u * u);
  const rate = len * (6 * u - 6 * u * u) + m0 * (3 * u * u - 4 * u + 1) + m1 * (3 * u * u - 2 * u);
  return { along, v: rate / time };
}

/**
 * The drift's tier-1 kick and carry, put on in one frame without a drift before it: a car that was
 * sitting still is doing 30.9 u/s on the next. The handbrake turn powers out on it, and so does the
 * street race's rocket start (game/race.js). Nothing is chained and nothing is paid — `drifts` is
 * what main.js pays a drift off, and this leaves it alone.
 */
export function launchKick(car) {
  const v = boostCruise() * DRIFT_EXIT;
  car.drift = { phase: 'carry', lane: car.lane.id, v, t: 0, carry: DRIFT_CHAIN.carry[0], kicked: true };
  car.v = Math.max(car.v, v);
}

/**
 * The street race's mis-timed start (game/race.js, EARLY_COUNT): Loco held from the "3" rather than
 * pressed on the "2". Mario Kart burns a start that early out on the spot; this is the gentler
 * version Tyler asked for, "a little fish tail then go" — the tail steps out one way, back across
 * the other, and settles, over FISHTAIL_TIME, with the power held off while it does. Render-side
 * like the rest of the pose (`car.s` and the lane carry on), except for that hold on `v`, which is
 * the whole of the penalty: 3 to 6 units behind a plain start two seconds after the green, measured
 * in tools/probe.mjs — about a fifth of a second.
 */
export function launchFishtail(car) {
  car.fishtail = { t: 0 };
}
export const FISHTAIL_TIME = 0.9;
// Peak swing of the body off its heading (~17°), out and back twice, dying away.
const FISHTAIL_YAW = 0.3;
const FISHTAIL_SWINGS = 2;
// The tail swings about the nose, which stays on its line: a fishtail is the back end letting go.
const FISHTAIL_PIVOT = CAR_LEN / 2;
// The speed it is let have while it fishtails, from a crawl up to free again by the end.
const FISHTAIL_CREEP = 2;

/**
 * A slippery road (`setSlip`, game/snow.js; 0 dry, 1 full snow). The taxi's body lags its heading
 * through a corner the way a car oversteers on snow: the nose turns in further than the car is
 * travelling and the tail swings wide, then it catches and wobbles back past straight once before
 * it settles. The offset is a spring chasing `SLIP_GAIN × turn rate × speed`, under-damped on
 * purpose so the catch reads. Taxi only: traffic keeps behaving the same, the player takes the risk
 * (and the softer brake, `setGrip`, is everyone's). Pivoted about the nose like the fishtail, so
 * at the 0.24 cap (0.3 with the overshoot) the tail moves ~0.5 units off the lane: inside the collision envelope's slack.
 */
let slip = 0;
export const setSlip = (value) => { slip = Math.max(0, Math.min(1, Number(value) || 0)); };
const SLIP_GAIN = 0.02;
const SLIP_MAX = 0.24;
const SLIP_STIFF = 26;
const SLIP_DAMP = 4.2;
function slipPose(car, dt) {
  const st = car.slip ??= { base: car.yaw, off: 0, vel: 0 };
  let turn = car.yaw - st.base;
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  st.base = car.yaw;
  if (slip <= 0 || dt <= 0 || car.crashed || car.parked || car.uturn || car.fishtail || car.hopFrom != null
    || car.drift || Math.abs(turn) > 0.5) {
    st.off = 0;
    st.vel = 0;
    return;
  }
  const target = Math.max(-SLIP_MAX, Math.min(SLIP_MAX, (turn / dt) * car.v * SLIP_GAIN)) * slip;
  st.vel += (SLIP_STIFF * (target - st.off) - SLIP_DAMP * st.vel) * dt;
  st.off += st.vel * dt;
  if (Math.abs(st.off) < 1e-4) return;
  const px = car.x + Math.cos(car.yaw) * FISHTAIL_PIVOT;
  const pz = car.z - Math.sin(car.yaw) * FISHTAIL_PIVOT;
  car.yaw += st.off;
  car.x = px - Math.cos(car.yaw) * FISHTAIL_PIVOT;
  car.z = pz + Math.sin(car.yaw) * FISHTAIL_PIVOT;
}

/** The fishtail's swing (radians off the heading) and speed cap at `t` seconds in. */
function fishtailAt(t) {
  const u = Math.min(1, t / FISHTAIL_TIME);
  const yaw = FISHTAIL_YAW * Math.sin(Math.PI * FISHTAIL_SWINGS * u) * (1 - u);
  const cap = FISHTAIL_CREEP + (boostCruise() - FISHTAIL_CREEP) * u * u;
  return { yaw, cap };
}

/** Out of a handbrake turn on the drift's own tier-1 kick and carry. */
function powerOut(car) {
  launchKick(car);
  car.spinKicks = (car.spinKicks ?? 0) + 1;
}

/** The hairpin's point and heading (angle turned toward the far lane) at `t`. */
function handbrakePoint(sp, t) {
  const { along, v } = handbrakeAlong(sp, t);
  const rows = sp.path;
  let k = 1;
  while (k < rows.length - 1 && rows[k][2] < along) k++;
  const [x0, y0, l0, h0] = rows[k - 1];
  const [x1, y1, l1, h1] = rows[k];
  const f = Math.max(0, Math.min(1, (along - l0) / Math.max(1e-6, l1 - l0)));
  return { x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, heading: h0 + (h1 - h0) * f, v };
}

const HB_YAW_STEPS = 96;
const smooth01 = (t, [a, b]) => {
  const f = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return f * f * (3 - 2 * f);
};

/**
 * The body's angle toward the far lane across the turn, as a table over `t`: the heading plus the
 * slip, held to never turn back and never past the 180. Where the slip lets go faster than the
 * path is still turning, that holds the body square to the far lane while the car is still sliding
 * sideways into it — the catch, which is what a driver's counter-steer looks like from above.
 */
function handbrakeYaw(sp) {
  const out = [];
  let most = 0;
  for (let i = 0; i <= HB_YAW_STEPS; i++) {
    const t = i / HB_YAW_STEPS;
    const slip = HB_SLIP * smooth01(t, HB_SLIP_IN) * (1 - smooth01(t, HB_SLIP_OUT));
    most = Math.min(Math.PI, Math.max(most, handbrakePoint(sp, t).heading + slip));
    out.push(most);
  }
  out[HB_YAW_STEPS] = Math.PI;
  return out;
}

/** The hairpin's point and the body's angle toward the far lane at `t`. */
function handbrakeAt(sp, t) {
  const at = handbrakePoint(sp, t);
  const f = Math.max(0, Math.min(1, t)) * HB_YAW_STEPS;
  const i = Math.min(HB_YAW_STEPS - 1, Math.floor(f));
  at.a = sp.yaw[i] + (sp.yaw[i + 1] - sp.yaw[i]) * (f - i);
  return at;
}

/**
 * Spin the taxi round to the far lane, or say why not: `'median'` on an arterial (the centreline is
 * a planted median), `'bridge'` over the river, `'road'` mid-junction, on a bend or with no lane back,
 * `'short'` if there is no room on the lane to land without running into a junction.
 */
export function spinTaxi(car, entry = car.v) {
  if (car.crashed || car.staged || car.uturn || onDriftLaunch(car)) return 'road';
  if (car.state !== 'drive' || car.pass > 0 || car.passing) return 'road';
  if (!blocksOnCentreline(car)) return 'median';
  const net = cityNetwork();
  const lane = car.lane;
  const from = net.nodeById.get(lane.from);
  const back = net.laneByGrid(opposite(car.d), from.gi, from.gj);
  if (!back || back.degenerate || back.from !== lane.to || closedLanes.has(back.id)) return 'road';
  const h = lane.path.tangentAt(0);
  const end = lane.path.tangentAt(lane.length);
  if (Math.abs(h.x - end.x) + Math.abs(h.z - end.z) > 1e-6) return 'road';
  const banks = riverBanks();
  if (banks) {
    const z0 = lane.path.at(0).z;
    const z1 = lane.path.at(lane.length).z;
    if (Math.max(z0, z1) > banks.z0 && Math.min(z0, z1) < banks.z1) return 'bridge';
  }
  const p = lane.path.at(car.s);
  const o = back.path.at(0);
  const t = back.path.tangentAt(0);
  const c = car.s + ((p.x - o.x) * t.x + (p.z - o.z) * t.z);
  // Land past the slide, but never inside the far lane's own stop line (that junction is the one
  // behind the taxi, and landing there runs its light — see CLAUDE.md) or in the junction ahead.
  const handbrake = spinStyle === 'handbrake';
  // The handbrake goes in at the speed from before the combo's two brake taps.
  const v0 = handbrake ? Math.max(car.v, entry) : car.v;
  const v1 = handbrake ? Math.max(SPEED * HB_FLOOR, v0 * HB_KEEP) : Math.max(SPEED, v0 * SPIN_KEEP);
  // The handbrake's bulb: as far as the speed carries it, up to HB_OVERRUN into the junction ahead.
  const bulb = Math.min(Math.max(HB_REACH_MIN, v0 * HB_REACH), lane.length - car.s + HB_OVERRUN);
  const slide = handbrake
    ? Math.max(0, bulb - Math.max(3, v1 * HB_EXIT))
    : Math.min(car.v * SPIN_TIME * SPIN_SLIDE, 7);
  const hi = back.length - STOP_SETBACK - 1;
  const lo = CAR_LEN / 2 + 1;
  if (hi < lo) return 'short';
  const s = Math.max(lo, Math.min(hi, c - car.s - slide));
  const q = back.path.at(s);
  // Nose swings toward the far lane, as a handbrake turn does.
  const n = { x: q.x - p.x, z: q.z - p.z };
  const dir = n.x * -h.z + n.z * h.x > 0 ? 1 : -1;
  // How far on down the road the arc reaches before it comes back to land: as far as the speed
  // carries it, but not past the end of the lane it is leaving, into the junction ahead.
  const down = (q.x - p.x) * h.x + (q.z - p.z) * h.z;
  const reach = Math.max(down, Math.min(v0 * SPIN_TIME * SPIN_REACH, lane.length - car.s - 0.5));
  car.uturn = { kind: 'spin', p, q, h, dir, t: 0, yaw0: yawOf(h), v0, v1, reach, time: SPIN_TIME };
  if (handbrake) {
    const w = Math.abs((q.x - p.x) * -h.z + (q.z - p.z) * h.x);
    const path = handbrakePath(Math.max(bulb, down + 2), w, down);
    const len = path[path.length - 1][2];
    // Long enough to scrub speed through the bulb, and with the entry and exit speeds as the two
    // end slopes — scaled back if they would make the distance run backwards (a Hermite with end
    // slopes over 3× its span overshoots).
    const time = Math.max(HB_TIME[0], Math.min(HB_TIME[1], (HB_SLOW * 2 * len) / (v0 + v1)));
    const ends = Math.min(1, (2.8 * len) / ((v0 + v1) * time));
    const sp = { path, len, time, m0: v0 * time * ends, m1: v1 * time * ends };
    sp.yaw = handbrakeYaw(sp);
    Object.assign(car.uturn, { time, sp });
  }
  car.uturnWanted = false;
  car.lane = back;
  car.s = s;
  car.turn = null;
  car.stopAt = null;
  syncGrid(car);
  car.dOut = car.d;
  car.intentLane = null;
  car.intentTurn = null;
  car.lateTurn = null;
  car.route = [];
  car.routeConsumed = false;
  return null;
}

// --- The drift: Loco, tap the brake, Loco again --------------------------------------------------
//
// Holding Loco Mode into a real turn, a tap of the brake (`driftTaxi`) arms a drift — and until the
// pill goes back down it is only a brake. Get back on the pill before the arc is over (`kickDrift`)
// and the slide starts there: the nose swung past the heading on a spring (`car.driftAmt` below),
// four wheels of rubber (layRubber in main.js), the boost cruise held round the corner, rights
// included, deaf to the pedal, and on the exit a kick, DRIFT_EXIT of the cruise held for its
// `carry`. Skip the second half and nothing happens that a brake would not do. `car.drifts` counts
// kicks. The slide used to start on the tap itself, which read as the brake giving the taxi a shove:
// a tap under the cruise had the car *accelerating* up to it with the pill off (Tyler, 2026-10-07).
// Plain Loco corners keep the lean alone, so the slide is the combo's own look.
//
// Kicks chain (DRIFT_CHAIN): start the next drift within `window` seconds of the last kick running
// out and land it, and it comes out a tier harder — faster and held longer — up to three. A tap
// with no kick after it, any damage, or the window lapsing puts the next kick back at tier 1.
// `car.driftTier` is the tier of the last kick, 0 once the chain has broken.
//
// It is a prototype and every number below is a first guess, not a measurement.

/** Slower than this and a brake press is a brake: ~1.5× cruise, so only Loco Mode gets here. */
export const DRIFT_MIN_V = 13;
/** Seconds of approach the tap may land in, as road at the current speed (never under 8). */
const DRIFT_LEAD = 0.6;
/** How far round the arc a late tap still counts, as a fraction of it. */
const DRIFT_LATE = 0.35;
/**
 * The chain, one entry per tier. `exit` is the kick as a fraction of the boost cruise, put on in
 * one frame (tier 1's 1.4 is 30.9 u/s; 1.2, 26.5, read as too timid in play — barely past the
 * cruise it was already doing), and `carry` the seconds it is held after the exit before the boost
 * takes over again. `fuel` (fraction of a tank) and `flame` (plume size) are read by main.js.
 *
 * `fuel` shrinks as the chain grows on purpose: tier 1 alone already pays back about what a corner
 * of Loco costs, so a harder kick on a full refund is a boost that never runs out.
 */
export const DRIFT_CHAIN = {
  window: 2.5,
  exit:  [1.4, 1.55, 1.7],
  carry: [0.6, 0.75, 0.9],
  fuel:  [1 / 6, 1 / 9, 1 / 12],
  flame: [1, 1.3, 1.6],
};
const DRIFT_TIERS = DRIFT_CHAIN.exit.length;
/** Tier 1's kick: the one an unchained drift gets. */
export const DRIFT_EXIT = DRIFT_CHAIN.exit[0];
/** A drift that has not landed in this long has gone wrong somewhere; let it go. */
const DRIFT_MAX = 2.5;
/**
 * How long after the tap the pill may come back and still kick, in seconds. Without it the tap
 * stayed armed until the taxi landed out of the corner, and a tap coasts the car into that corner
 * slowly: measured over every turning lane, a Loco press a median 1.5s after the tap (2.2s at the
 * worst corner) still threw the slide, which read as the drift going off on its own. The tip card
 * teaches the kick 0.4s after the tap (game/driftclip.js), so this leaves a beat of slack over it.
 */
export const DRIFT_KICK_WINDOW = 0.6;
/** How far the nose swings past the heading at the height of the slide, in radians (~31°). */
export const DRIFT_ANGLE = 0.55;
const DRIFT_OMEGA = 11;         // the swing's spring: ~0.55s period, so the exit rocks once
const DRIFT_DAMP = 2 * 0.42 * DRIFT_OMEGA;

/** +1 or -1: the way yaw moves from heading `d` to heading `dOut`. */
function turnYawSign(d, dOut) {
  const from = dirYaw(d);
  const to = dirYaw(dOut);
  return Math.atan2(Math.sin(to - from), Math.cos(to - from)) >= 0 ? 1 : -1;
}

/**
 * The combo's first half: start a drift, or say why not — `'slow'` under DRIFT_MIN_V, `'straight'`
 * with no real turn within reach, `'busy'` mid-spin, mid-U-turn, staged, or already drifting.
 */
export function driftTaxi(car) {
  if (car.crashed || car.staged || car.uturn || car.drift || onDriftLaunch(car)) return 'busy';
  if (car.v < DRIFT_MIN_V) return 'slow';
  const net = cityNetwork();
  let turn = null;
  let phase = 'approach';
  if (car.state === 'turn') {
    const into = Math.min(car.turnT, 1) * car.turnLen - car.leadIn;
    if (into > DRIFT_LATE * (car.turnLen - car.leadIn)) return 'straight';
    turn = car.turn;
    phase = 'arc';
  } else if (car.state === 'drive') {
    if (car.pass > 0 || car.passing) return 'busy';
    const toLine = car.lane.length - STOP_SETBACK - car.s;
    if (toLine > Math.max(8, car.v * DRIFT_LEAD)) return 'straight';
    if (car.route?.length) turn = exitToward(net, car.lane, car.route[0]);
    else if (car.intentLane === car.lane.id && car.intentTurn) turn = net.turnById.get(car.intentTurn);
  }
  if (!turn || turn.hand === 'straight') return 'straight';
  car.drift = { phase, lane: car.lane.id, v: boostCruise(), t: 0, carry: 0, kicked: false };
  // `car.lane` is still the approach lane mid-turn: it only becomes the exit lane on landing.
  car.driftSign = turnYawSign(car.d, net.dirOfLane(net.laneById.get(turn.outLane)));
  return null;
}

/** Whether the drift has the car — kicked, so sliding and holding its own speed. Before the kick a
 * drift is only armed and the taxi drives (and brakes) as if there were none. */
export function driftHolds(car) {
  return !!car.drift?.kicked;
}

/** The combo's second half: back on the pill before the arc is over. Answers whether it counted. */
export function kickDrift(car) {
  if (!car.drift || car.drift.phase === 'carry') return false;
  car.drift.kicked = true;
  return true;
}

/** Advance a drift's phase, or drop it, and run down the chain's window between drifts. Called
 * once a frame for the taxi, before its physics. */
function stepDrift(car, dt) {
  const d = car.drift;
  if (!d) {
    // The window is to *start* the next one: it stops running the moment a tap does.
    if (car.driftTier > 0 && (car.driftLapse -= dt) <= 0) car.driftTier = 0;
    return;
  }
  d.t += dt;
  // Dropped on the way out, the chain's window opens; dropped any earlier, it was not a kick.
  const drop = () => {
    car.kickSpentAt = null;
    if (d.phase === 'carry') car.driftLapse = DRIFT_CHAIN.window;
    else car.driftTier = 0;
    car.drift = null;
  };
  if (car.crashed || car.staged || car.uturn || d.t > DRIFT_MAX) return drop();
  // Unanswered, the tap was only a brake: let it go rather than wait for any later press.
  if (!d.kicked && d.t > DRIFT_KICK_WINDOW) return drop();
  if (d.phase === 'approach') {
    if (car.state === 'turn') {
      if (car.turn.hand === 'straight') return drop();
      d.phase = 'arc';
    } else if (car.lane.id !== d.lane || car.v < DRIFT_MIN_V / 2) {
      return drop();
    }
  } else if (d.phase === 'arc') {
    if (car.state !== 'drive') return;
    // Landed. Without the second half it was only a brake tap, and the coast-down has the car back. With it, the kick goes on in one frame — a surge, like BOOST_KICK — and holds.
    if (!d.kicked) return drop();
    // A tier up on the last kick if nothing has hurt the car since it — `hp` is only ever armed on
    // the taxi, and a repair raising it is fine.
    const hp = car.hp ?? 0;
    const chained = car.driftTier > 0 && hp >= car.driftHp;
    car.driftTier = chained ? Math.min(car.driftTier + 1, DRIFT_TIERS) : 1;
    car.driftHp = hp;
    d.phase = 'carry';
    d.carry = DRIFT_CHAIN.carry[car.driftTier - 1];
    d.v = boostCruise() * DRIFT_CHAIN.exit[car.driftTier - 1];
    car.v = Math.max(car.v, d.v);
    car.drifts += 1;
  } else {
    // A fresh press of the brake on the way out is a brake again. Straight on through the next
    // junction keeps it: the exit lane is ~12 units, which a 31 u/s kick crosses in 0.4s, so
    // dropping it there cut every carry to about that whatever it was set to, and a chain's longer
    // carry measured as no longer at all. A real turn still ends it.
    d.carry -= dt;
    const turning = car.state === 'turn' && car.turn.hand !== 'straight';
    if (car.braking || turning || (car.state !== 'drive' && car.state !== 'turn')) return drop();
    // Run out on its own, rather than cut short: the drift launch still honours it for a few units
    // more (DRIFT_LAUNCH_GRACE).
    if (d.carry <= 0) {
      drop();
      car.kickSpentAt = car.travelled;
    }
  }
}

const YIELD_RANGE = 15;          // how far ahead oncoming traffic blocks a left turn
const TURN_WEIGHTS = [0.62, 0.24, 0.14]; // straight, right, left

// Cars used to teleport between full speed and stopped. These give them mass: they ease away
// from a green and, more importantly, *anticipate* — a car reads the signal ahead and sheds speed
// over the approach instead of arriving at 8.5 and stopping dead on the line.
const ACCEL = 6;              // units/s^2 pulling away

// Boost tuning. The first pass only raised the speed *cap*, which barely registered: at 6 u/s^2 a
// car needs 24 units to reach 17 u/s, and junctions are 20 apart, so it never actually got there.
// Punch comes from the acceleration, not the ceiling.
const BOOST_SPEED = 2.6;      // multiplier on top speed — 22.1 u/s, 65mph
const BOOST_ACCEL = 24;       // reaches full boost speed in well under a block
const BOOST_KICK = 1.25;      // instant surge on activation, so the press has a feel
const BRAKE = 17.5;           // units/s^2 shedding speed; ~2.1 units to stop from cruise
// The player's brake pedal — `car.braking`, held from the HUD's brake button (main.js). Twice the
// ordinary rate, which is what makes it read as locking the wheels rather than lifting off: 1.0
// units to stop from cruise (8.5 u/s), 7.0 from the boost top (22.1) and 16.5 from the overdrive
// top (34). That last one is the number the feel was picked on — about a second of screech and two
// car lengths of rubber from flat out, where the ordinary brake would take four times as long to
// look like anything at all.
const HARD_BRAKE = 2 * BRAKE;
const CORNER_SPEED = SPEED * 0.7;

/**
 * What a chasing cop takes a corner at, as a fraction of its own (already lifted) cruise.
 *
 * **A corner, not a straight, is what the chase was actually losing to**, and it hid because every
 * number anyone would look at is a straight-line number. `CORNER_SPEED` is a flat constant —
 * `SPEED * 0.7`, 5.95 — and `cruiseCapFor` never reaches it: the cap is the ceiling for the drive
 * branch, and the turn branch has its own target that no per-car factor composes into. So a cop
 * whose ceiling had just been raised to 20.4 still went round every junction at 5.95, and a chase
 * to a *moving* target turns at nearly every junction. Measured over six events with the taxi
 * boosting, before this existed: a chasing cop averaged 7.4 u/s and was at or above **ordinary**
 * cruise for a quarter of the chase. Scattering the traffic in front of it moved the stopped time
 * but not the mean, which is what pointed here — the queue was never the thing.
 *
 * 0.72 rather than the taxi's boost-turn exemption (which goes round a left at full cruise) is the
 * line between a cop driving hard and a cop driving Loco Mode. At 21.7 cruise that is 15.6 into a
 * corner against an ambient car's 5.95 — fast enough that a cop barely gives a junction back,
 * slow enough that it still visibly sets up for one.
 *
 * It was 0.55, and went up with the same complaint that raised the ceiling: at 11.2 a cop's *mean*
 * over a getaway was 9, which is an unboosted taxi's cruise. A pursuer no faster than the thing it
 * is pursuing at rest gives the player no reason to spend the pill, which is the whole shape of
 * the event.
 */
const CHASE_CORNER_SPEED = 0.72;

/**
 * What a chasing cop pulls away at, in units/s².
 *
 * **This is the constant that was actually holding the chase back, and it took three attempts to
 * find** — worth recording, because each of the first two looked like the answer and measured as
 * nothing. First the *ceiling* went up (`CHASE_SPEED` 1.9 → 2.55, 16 → 21.7 u/s). Then the *corner
 * target* went up (`CHASE_CORNER_SPEED`, 5.95 → 15.6). Neither moved a cop's mean speed off 6.6,
 * and the reason is visible the moment the speeds are split by what the car is doing:
 *
 * | | target | actually reached |
 * |---|---|---|
 * | mid-corner | 15.6 | **9.4** |
 * | on a lane | 21.7 | **10.9** |
 *
 * A cop never gets near either, because the distance between junctions is 20 units and it was
 * accelerating at `ACCEL` — 6, the same as a hatchback pulling away from a light. From 9 u/s over
 * the ~12 units of lane between two junction boxes that reaches 15, and then it has to brake for
 * the next corner. **A cop with a doubled ceiling and an ordinary engine is a cop that spends the
 * whole chase accelerating and never arrives at any of it.** Measured per state: 42% of a chase is
 * spent mid-corner, 30% stopped, and only 10% flowing — so the ceiling applies to a tenth of the
 * event and the acceleration applies to all of it.
 *
 * 15 rather than the taxi's `BOOST_ACCEL` of 24: the pill should still be the harder-accelerating
 * thing on the road, because that is what the player is spending. At 15 a cop leaving a corner at
 * 9 reaches 19 by the next junction, which is most of its ceiling — so the ceiling starts meaning
 * something, which is all the first two changes needed.
 */
const CHASE_ACCEL = 15;

/**
 * A car's own cruise ceiling: its class's speed, lifted by the flee or the chase, and dipped as it
 * pulls over for a brake-checking cop.
 *
 * Shared by the drive branch and the mid-turn one because it was written out longhand in the first
 * and simply omitted from the second, and the omission is visible from across the map: a car
 * fleeing the boosting taxi ran at 2.0× cruise down a lane and dropped to a flat 8.5 the instant it
 * entered a junction, giving it a 17 ↔ 8.5 sawtooth with a period of one block — and every car
 * behind it, the taxi included, braking in time with it. One expression, written once, is what
 * stops the same omission happening to the next factor somebody adds — as it just did to the
 * pull-over, which was added to the drive branch alone.
 */
const cruiseCapFor = (car) => (car.isTruck ? TRUCK_SPEED : car.robo ? ROBO_SPEED * (car.roboPace ?? 1) : SPEED)
  * (1 + (SCATTER_SPEED - 1) * car.scatter)
  * (1 + (CHASE_SPEED - 1) * car.chase)
  * (1 + (PURSUIT_LIFT - 1) * car.pursuit)
  * (1 - PULLOVER_BRAKE * car.pullover)
  // Pulled over for the fake siren it comes to a stop, by the time it is over.
  * (car.asideT > 0 ? Math.max(0, 1 - 1.1 * car.aside) : 1);

/**
 * How much further a chasing patrol cruiser lifts its ceiling when it is falling behind — set per
 * frame as `car.pursuit` (0..1) by game/patrol.js off the gap to the taxi. At full lift a cop
 * cruises at 21.7 × 1.15 = 25 u/s: over a boosting taxi's own 22.1, under the 34 of the overdrive
 * band the taxi only reaches on a long straight.
 *
 * Reported from play before it existed: boost past a patrol and it was lost in a second or two,
 * the "Pull over!" came and went, and the cop car itself might never be on screen. A chasing cop at
 * 21.7 is simply slower than the pill, so the gap only ever grew. Lifted, a cop that has dropped
 * back floors it and closes; what actually loses it is holding the pill long enough to reach the
 * overdrive band and taking corners it has to brake for. The robbery's cops do not get this — a
 * getaway is about the drive and they are its weather, where a patrol chase is about this one car.
 *
 * Swept at 1.15, 1.25 and 1.38 against how much of a tank the taxi spends (game/patrol.js has the
 * table). At 1.38 a full tank still got caught five times in twelve, which is a cop you cannot
 * outrun. It shipped at 1.25 and was reported as "a touch too hard"; re-swept once a touch became
 * the bust, the lift turned out to matter less than the escape line (ESCAPE_BLOCKS): 1.0, 1.15 and
 * 1.25 all caught 11 of 16 taxis on 5s of boost at three blocks. At the shorter line 1.15 is what
 * lets 8s of boost mostly get away (13/16, against 10/16 at 1.25).
 */
const PURSUIT_LIFT = 1.15;
/** ...and how hard it pulls away while lifted, so the ceiling is one it can actually reach. */
const PURSUIT_ACCEL = 24;

// Overdrive — the band above BOOST_SPEED, and the one part of the mode that has to be *driven*
// for rather than pressed for. Holding the button still buys 18.7 u/s in 7.3 units, well under a
// block; that is BOOST_ACCEL doing exactly what the note above says it should. Past that the taxi
// runs out of puff and the last 4.25 u/s arrive at OVERDRIVE_ACCEL instead:
// (22.95² − 18.7²) / (2 · 2.2) = 40 units of unbroken straight road, which is two blocks on the
// nose. So the top end exists only at the far end of a full straightaway with nothing in the way —
// a leader inside LOOKAHEAD, a red the mode isn't holding, or a corner all cost it.
//
// A corner takes it back: the turn branch clamps to BOOST_SPEED and BRAKE is 11, so a left sheds
// the whole band in 0.4s. Going straight on through a junction keeps it, and has to — 40 units of
// run-up crosses one junction and starts on a second, so capping the straight-through at
// BOOST_SPEED would make the band unreachable rather than merely hard to reach.
//
// 2.7 rather than something rounder because sim/police.js chases at 26 and has to stay faster than
// the quarry on its best day; 22.95 leaves the cruiser 3 u/s to close with.
const OVERDRIVE_SPEED = 4.0;  // multiplier on top speed — 34 u/s, 99mph
const OVERDRIVE_ACCEL = 4.7;  // units/s^2 through the band — 71 units of straight to use it all

/**
 * The scale every speed readout in the project is quoted in. "18.7 units per second" says nothing
 * about how fast a car looks, and two copies of the conversion is how the lab's readout and the
 * tweak panel's would come to disagree.
 *
 * **A literal, and it has to be.** This is a fixed scale between the sim's unit and a real one, so
 * it cannot be derived from any ceiling — not from `overdriveTop()`, which the panel moves, and
 * not from `OVERDRIVE_SPEED` either, which is what it was written as first. Both make the top
 * read 67mph *whatever it is set to*, which is the one number a speed readout exists to tell you:
 * raising the ceiling to 34 u/s silently rescaled every mph in the game back down, and the panel
 * went on cheerfully reporting 67.
 *
 * 2.9194 is 67 / 22.95 — the original overdrive top, which is where the anchor came from and is
 * now just history rather than a live dependency.
 */
export const MPH_PER_UNIT = 67 / 22.95;

/**
 * The Loco Mode ramp, as live tuning rather than six frozen constants — the ⚙️ panel's Loco
 * section drives this, so the shape of the mode can be felt from the driving seat instead of
 * being edited, rebuilt and re-driven. The constants above are still where the numbers *live*;
 * this is the copy of them the panel is allowed to move.
 *
 * Read through `loco.*` at every use site rather than captured into a local at module load: a
 * captured copy is a slider that appears to work and changes nothing until the page is reloaded,
 * which is the one failure mode a tuning panel must not have. That is also why `BOOST_CRUISE` is
 * no longer a const — it is `boostCruise()`, derived on the call.
 *
 * `brake` is here despite belonging to *every* car rather than to the boosting taxi: it owns the
 * coast-down after the button is let go, which is a phase of the ramp, and there is no separate
 * taxi brake to expose. The panel labels it as global. It is also what `LOOKAHEAD` (32) is derived
 * against, so a much softer brake — or a much higher overdrive top — can outrun the horizon the
 * following rule can see. A tuning panel is allowed to drive off the end of a derivation; that is
 * simply where the rear-ends come from when it does.
 */
export const LOCO_DEFAULTS = Object.freeze({
  kick: BOOST_KICK,
  speed: BOOST_SPEED,
  accel: BOOST_ACCEL,
  overdriveSpeed: OVERDRIVE_SPEED,
  overdriveAccel: OVERDRIVE_ACCEL,
  brake: BRAKE,
  // The weave — the wander inside the lane that reads as "he is driving like a maniac". Two waves
  // whose periods deliberately do not divide, so they never settle into a metronome; see the
  // SWERVE_* block at the top of this file for the room budget they were sized against. Live for
  // the same reason the speeds are: how much wander is *too much* is a judgement about a moving
  // car, and it cannot be made from the numbers.
  //
  // These reach the police car too. It drives the taxi's Loco Mode on purpose — one definition of
  // maniac, shared out of here — so the sliders move both, and the panel says so.
  sway: SWERVE_AMP,
  swayWave: SWERVE_WAVE,
  chop: SWERVE_AMP2,
  chopWave: SWERVE_WAVE2,
  fade: SWERVE_FADE,
});
const loco = { ...LOCO_DEFAULTS };

/** The live tuning, copied out — callers get a snapshot, never the object the sim reads. */
export const locoTuning = () => ({ ...loco });

/**
 * Knobs that may legitimately be **zero**, which for everything else means "no opinion".
 *
 * Only the two weave amplitudes, and that is the whole point of them: zero is how you turn the
 * wander off and watch the mode without it. Every other knob is a divisor or a multiplier that
 * makes no sense at zero — a wavelength of 0 is a division by zero inside `locoWeave`, a `fade` of
 * 0 is `ds / 0` and puts a `NaN` into the envelope, and a top speed or brake of 0 is a taxi that
 * cannot move or cannot stop.
 *
 * Split out rather than handled with a per-key minimum, because the distinction is not about
 * ranges: it is that for these two, zero is a *value a person means*, and for the rest it is the
 * absence of one.
 */
const ZEROABLE = new Set(['sway', 'chop']);

/**
 * Move one or more knobs. Anything non-finite is ignored rather than allowed to poison the sim (a
 * `NaN` in `car.v` is unrecoverable and silent), as is anything negative, and anything at zero
 * except the two knobs above — see `ZEROABLE` for why those two are different.
 *
 * The one ordering that has to hold is enforced here: an overdrive ceiling *below* the boost cap is
 * not a slower mode, it is a mode with no band at all — `boostAccel` never reaches its taper and
 * the whole ramp runs on `accel` to a ceiling the panel isn't showing. Clamped rather than refused,
 * so dragging either slider past the other still does something legible.
 */
export function setLocoTuning(patch = {}) {
  for (const key of Object.keys(LOCO_DEFAULTS)) {
    const value = Number(patch[key]);
    if (!Number.isFinite(value)) continue;
    if (value > 0 || (value === 0 && ZEROABLE.has(key))) loco[key] = value;
  }
  loco.overdriveSpeed = Math.max(loco.overdriveSpeed, loco.speed);
  return locoTuning();
}

/** Back to shipped. The panel's Reset, and how a tool undoes a scenario's overrides. */
export const resetLocoTuning = () => setLocoTuning(LOCO_DEFAULTS);

// The speed the camera's follow lead reads as "flat out" — 18.7 u/s. The *boost* ceiling rather
// than the overdrive one on purpose: as the block above says, the band past it takes 40 units of
// unbroken straight to reach, so scaling the framing by the overdrive top would open the frame
// fully only on the rare long run and leave it short through the ordinary boosted corner-to-corner.
export const boostCruise = () => SPEED * loco.speed;

/** The mode's ceiling — what a clear straightaway is worth, and nothing else reaches. */
export const overdriveTop = () => SPEED * loco.overdriveSpeed;

/**
 * What every car actually sheds speed at. `BRAKE` above stays the shipped number the comments
 * throughout this file quote; this is the one the physics reads, so the panel can move it.
 */
const brake = () => loco.brake * grip;

/**
 * The road's grip, as a multiplier on every brake — 1 dry, less in the wet (`?rain`, game/rain.js).
 * Applied inside `brake()` and `hardBrake()` rather than on the tuning, so every stop a car *plans*
 * is planned against the same number it then brakes with: a wet road lengthens the stops, it does
 * not make anyone run a red.
 */
let grip = 1;

/**
 * Running lights, 0..1 — off dry, on in the rain (`?rain`, game/rain.js). Drives every vehicle's
 * headlights and the pool each throws up the road, and puts a floor under the brake lights so a
 * car that is not braking still shows a dim pair of tail lights: at `TAIL_FLOOR` of a full brake
 * pod, which is small enough that a real brake still reads as a change of state.
 */
let runningLights = 0;
const TAIL_FLOOR = 0.6;
export const setRunningLights = (value) => {
  runningLights = THREE.MathUtils.clamp(Number(value) || 0, 0, 1);
};

/**
 * Running lights that depend on where a car is — the squall's (game/squall.js), where only the cars
 * under the rain cell have theirs on. `fn(x, z)` returns 0..1 and is added to the city-wide level
 * (clamped); null to go back to that level alone.
 */
let runningAt = null;
export const setRunningLightsAt = (fn) => { runningAt = fn; };
const runningFor = (car) => (runningAt
  ? Math.min(1, runningLights + runningAt(car.x, car.z)) : runningLights);
export const runningLightsAt = (x, z) => (runningAt
  ? Math.min(1, runningLights + runningAt(x, z)) : runningLights);
export const setGrip = (value) => { if (Number.isFinite(value) && value > 0) grip = value; };
export const roadGrip = () => grip;

/**
 * What a car sheds speed at with the brake pedal held — the taxi, and only ever the taxi.
 *
 * Never softer than the ordinary brake. `loco.brake` is a live knob and the ⚙️ panel can push it
 * past HARD_BRAKE, at which point a "hard" brake that stops the car *slower* than simply lifting
 * off is not a brake; the max is what keeps the pedal monotonic against its own tuning.
 */
export const hardBrake = () => Math.max(HARD_BRAKE, loco.brake) * grip;

/**
 * The top of the scatter lerp: a car fleeing the boosting taxi is pushed toward the taxi's own
 * punch, because a ceiling a car cannot climb to is not a ceiling (see the two `accel` sites).
 * Deliberately the same number as the boost punch rather than a copy of it — the flee is sized
 * against what it is fleeing, so raising the punch in the panel raises the scatter with it.
 */
const scatterAccel = () => loco.accel;

/**
 * How hard this car pulls away: its class's rate, lifted by the flee and again by the chase.
 *
 * The two lift the same number and the larger wins, rather than compounding. A fleeing cop is not
 * a thing — `mark` in the scatter block refuses to scatter a car that is chasing — so in practice
 * only one of the two terms is ever non-zero; taking the max rather than summing them is what keeps
 * that an implementation detail rather than a number nobody can predict.
 *
 * Factored out because **both** acceleration sites have to agree. The turn branch and the drive
 * branch each compute their own, and any difference between them is a rate that jumps at the
 * junction boundary — which the car then chases with real acceleration, four times a block. The
 * comment at the second site records that trap for the speed target; it is the same trap here.
 */
const chaseAccelFor = (car) => (car.robo ? ROBO_ACCEL_SCALE * (car.roboZip ?? 1) : 1) * Math.max(
  ACCEL + (scatterAccel() - ACCEL) * car.scatter,
  ACCEL + (CHASE_ACCEL - ACCEL) * car.chase + (PURSUIT_ACCEL - CHASE_ACCEL) * car.pursuit,
);

/**
 * Acceleration available to a car at full boost, which is not one number: full punch up to the
 * boost ceiling, then the overdrive taper. See the tuning block above for where 2.2 and the
 * 40 units of run-up it implies come from.
 */
const boostAccel = (v) => (v < boostCruise() ? loco.accel : loco.overdriveAccel);

// The taxi's motor (`gearFor` in game/upgrades.js): a multiplier on its Loco speeds alone. A cop driving
// the same Loco Mode keeps the stock one, which is what makes the upgrade worth something in a chase.
const motorOf = (car) => car.motor ?? 1;

/**
 * The ramp on a clear straight road, sampled — the ideal curve, which is exactly what the ⚙️
 * panel's preview draws and what docs/traffic.md's numbers describe. Nothing in the sim calls it:
 * it lives here so that the curve on screen and the physics the sim will actually run come from
 * one set of numbers, instead of a chart drifting away from the thing it claims to be a chart of.
 *
 * The press is at distance 0 from cruise, the release at `holdFor` units. Everything the city does
 * to the ramp — a leader inside LOOKAHEAD, a red the mode isn't holding, a corner — is absent by
 * construction; this is the ceiling those things spend, not a prediction of any real run.
 */
export function locoRamp({ holdFor = null, dt = 0.002 } = {}) {
  const top = overdriveTop();
  const kicked = Math.max(SPEED, SPEED * loco.kick);
  // Bail-outs, not tuning. A band acceleration near zero never reaches the top and a brake near
  // zero never comes back down from it, and the panel has to draw *something* rather than hang
  // inside a slider's own input event. MAX_S/MAX_T give up on the climb and coast home, which
  // still draws the honest curve; MAX_STEPS is the backstop under both.
  const MAX_S = 900, MAX_T = 60, MAX_STEPS = 60000;

  /**
   * One pass. `stride` null means "measure only" — the first pass finds how far the whole
   * manoeuvre runs so the second can sample it at a constant fraction of its own length, which
   * is what keeps the punch's shape at any acceleration without returning ten thousand points
   * for a slow one.
   */
  const run = (stride, hold) => {
    const out = stride ? [{ s: 0, t: 0, v: SPEED }, { s: 0, t: 0, v: kicked }] : null;
    let v = kicked, s = 0, t = 0, released = false, next = stride;
    let climbed = null;                       // distance at which the top was first reached
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (climbed === null && v >= top - 1e-4) climbed = s;
      const holdTo = hold ?? (climbed === null ? Infinity : climbed + Math.max(6, climbed * 0.12));
      if (!released && (s >= holdTo || s > MAX_S || t > MAX_T)) {
        released = true;
        if (out) out.push({ s, t, v, release: true });
      }
      if (released && v <= SPEED + 1e-6) break;
      v = released
        ? Math.max(SPEED, v - loco.brake * dt)
        : Math.min(top, v + boostAccel(v) * dt);
      s += v * dt;
      t += dt;
      if (out && s >= next) { out.push({ s, t, v }); next += stride; }
    }
    // A tail of cruise, so the curve visibly lands rather than stopping at the moment it arrives.
    const tail = Math.max(4, s * 0.06);
    if (out) {
      out.push({ s, t, v, settled: true });
      out.push({ s: s + tail, t: t + tail / SPEED, v: SPEED });
      return out;
    }
    return s + tail;
  };

  return run((holdFor === null ? run(null, null) : run(null, holdFor)) / 400, holdFor);
}

// Vehicles previously rode at KERB_H + 0.05, floating 0.4 above the tarmac — invisible without
// wheels, glaring with them. They now sit just clear of the road markings.
export const ROAD_Y = 0.04;

// Front-wheel steering. The angle is read back from the path the car actually described this
// frame — atan(WHEELBASE · dψ/ds) is the Ackermann angle that produces the curvature it is
// driving — rather than from the turn decision. One rule then covers the junction arc, the Loco
// Mode weave, and the straight in between, and nothing has to be kept in step with the turn
// state machine.
//
// Measured over 240s of traffic, on the raw angle: a right turn holds 38.7° all the way round the
// arc, a left 15.0°, the boost weave sits at 7° (p90), and going straight on through a junction is
// a flat 0. Right beats left by more than 2:1 because right-hand traffic cuts the near corner
// while a left sweeps the far diagonal — the tighter arc genuinely wants more lock, so the spread
// is the model being right rather than something to flatten out.
//
// The gain is for legibility, not physics. Even on the doubled wheel, 15° of a 10px tread moves
// the outline by about a pixel. 1.6× puts a right turn on the clamp (~34°, about where a real
// front wheel stops) and a left at 24°, and everything below the clamp keeps its relative size —
// a weave still reads as a flick and a corner as full lock.
//
// Unwinding is the ease and nothing else: measured, a car is down to 6.8° one unit out of the
// junction and under 3° by three, which is a driver straightening up as the car does.
const WHEELBASE = CAR_LEN * 0.6;   // hub to hub — the anchors sit at ±0.3·CAR_LEN
const STEER_GAIN = 1.6;
export const STEER_MAX = 0.6;      // ~34°, about where a real front wheel stops
const STEER_EASE = 1.2;            // units of road to reach the target, not seconds — see below

/**
 * Step a front-wheel angle toward the lock the path implies, and hand it back.
 *
 * Exported because the police cruiser runs the same rule from `sim/police.js`. It is not in the
 * `cars` array — it has no lane, no turn state and no collision coupling — so the only thing the
 * two vehicles can share is this, and sharing it is what stops the cruiser's wheels drifting out
 * of step with everyone else's the next time the gain is touched.
 *
 * Both yaws come in raw and the difference is taken the short way round, so a caller sweeping
 * through ±π (the cruiser's U-turn) needs no special case. Nothing happens on a stationary
 * vehicle: the wheels keep the lock they stopped with, and the divide is never reached.
 */
export function steerToward(angle, yaw, prevYaw, ds, wheelbase = WHEELBASE) {
  if (!(ds > 1e-4)) return angle;
  const dYaw = ((yaw - prevYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  const target = Math.max(-STEER_MAX, Math.min(STEER_MAX,
    Math.atan((wheelbase * dYaw) / ds) * STEER_GAIN));
  return angle + (target - angle) * Math.min(1, ds / STEER_EASE);
}
// The cabin, as named constants rather than literals inside `carGeometry()`, because the siren bar
// a cop car wears has to stand on its roof and nothing else in the file knew where that was. Same
// habit city/burgerjoint.js has for the three surfaces stacked on its lot: the module that *lays* a
// surface exports the height anything standing on it needs.
export const CABIN_X = -0.2;                 // set back from the car's own centre
const CABIN_H = 0.6;
const CABIN_Y = 1.45 + CHASSIS_LIFT;         // its centre
/** The roof: what a light bar is bolted to. */
export const CABIN_TOP = CABIN_Y + CABIN_H / 2;

// The glass, raked at both ends and drawn in a little to the roof (Tyler, 2027-01-02: "add a little bit of rake
// to the windshields and reverse rake to the rear"). How far the roof's edge stands inside the foot's.
export const SCREEN_RAKE = CAR_LOOK_CLASSIC ? 0 : 0.42;
export const REAR_RAKE = CAR_LOOK_CLASSIC ? 0 : 0.34;
const SIDE_RAKE = 0.07;

/**
 * The cabin from `t0` to `t1` of its height, `skin` outside the glass: rounded corners, and the top edge eased
 * over by `ease`. Non-indexed.
 */
function cabinLoft(t0, t1, { skin = 0, ease = 0.06, top = CABIN_TOP } = {}) {
  const foot = CABIN_TOP - CABIN_H;
  const ring = (y, inset) => {
    const t = (y - foot) / CABIN_H;
    const x1 = CABIN_X + CAR_LEN / 4 - SCREEN_RAKE * t + skin - inset;
    const x0 = CABIN_X - CAR_LEN / 4 + REAR_RAKE * t - skin + inset;
    const z = CAR_W * 0.43 - SIDE_RAKE * t + skin - inset;
    const r = Math.max(0.1 - inset, 0.03);
    const pts = [];
    for (const [sx, sz, a0] of [[1, 1, 0], [0, 1, 90], [0, -1, 180], [1, -1, 270]]) {
      for (const d of [0, 45, 90]) {
        const a = ((a0 + d) * Math.PI) / 180;
        pts.push(new THREE.Vector3((sx ? x1 - r : x0 + r) + r * Math.cos(a), y, sz * (z - r) + r * Math.sin(a)));
      }
    }
    return [...pts, pts[0]];
  };
  const y0 = foot + CABIN_H * t0;
  const y1 = t1 === 1 ? top : foot + CABIN_H * t1;
  const mid = new THREE.Vector3(CABIN_X + (REAR_RAKE - SCREEN_RAKE) / 2, y1, 0);
  const lid = ring(y1, ease);
  return convexGrid([ring(y0, 0), ring(y1 - ease, 0), ring(y1 - ease * 0.3, ease * 0.3), lid, lid.map(() => mid)],
    new THREE.Vector3(mid.x, (y0 + y1) / 2, 0));
}
const CAR_ROOF = typeof location === 'undefined' ? 'posts' : new URLSearchParams(location.search).get('carroof') ?? 'posts';

/** A painted post up one corner of the glass, foot to roof. */
function cabinPost(sx, sz) {
  const foot = CABIN_TOP - CABIN_H;
  const P = 0.055;
  const at = (t) => [CABIN_X + sx * (CAR_LEN / 4 - 0.05) - (sx > 0 ? SCREEN_RAKE : -REAR_RAKE) * t, sz * (CAR_W * 0.43 - 0.05 - SIDE_RAKE * t)];
  const ring = (t) => {
    const [x, z] = at(t);
    const y = foot + CABIN_H * t;
    const p = [[P * 1.4, P * 1.4], [-P * 1.4, P * 1.4], [-P * 1.4, -P * 1.4], [P * 1.4, -P * 1.4]].map(([a, b]) => new THREE.Vector3(x + a, y, z + b));
    return [...p, p[0]];
  };
  const [x, z] = at(0.5);
  return convexGrid([ring(0), ring(0.95)], new THREE.Vector3(x, foot + CABIN_H / 2, z));
}

export function carGeometry({ bumpers = true, wheels = true } = {}) {
  // Body is left white so the per-instance colour tints it; the glass is dark enough that the
  // same multiply leaves it dark whatever colour the car is.
  //
  // `bumpers: false` for the fleet, which draws them as instances of their own (`bumperMesh` in
  // createTraffic) so that a car the taxi has hit can wear one hanging off a corner — a bar merged
  // into the body could not be taken away from the end it left. `wheels: false` for the street
  // racer, whose body rides on hydraulics over wheels that stay on the road (game/hydraulics.js).
  const parts = [];

  // Body sits clear of the wheels so they actually show below the sill, and is arched over each
  // axle so the front pair has a well to steer in (geometry/wheels.js).
  parts.push(...archedBodyGeometries(CAR_LEN, CAR_W, 0.78 + CHASSIS_LIFT, 0.8, new THREE.Color(1, 1, 1), { soft: true }));

  if (CAR_LOOK_CLASSIC) {
    const cabin = bodyBox(CAR_LEN * 0.5, CABIN_H, CAR_W * 0.86, 0.12);
    cabin.translate(CABIN_X, CABIN_Y, 0);
    const glass = bakeColor(cabin, color('carGlass'));
    parts.push(setFinish(SMOOTH_BODY ? softenNormals(glass) : glass, FINISH.GLASS));
  } else {
    const white = new THREE.Color(1, 1, 1);
    const metal = CAR_ROOF !== 'glass';
    parts.push(setFinish(softenNormals(bakeColor(cabinLoft(0, metal ? 0.9 : 1), color('carGlass')), 50), FINISH.GLASS));
    if (metal) parts.push(setFinish(softenNormals(bakeColor(cabinLoft(0.8, 1, { skin: 0.03 }), white), 50), FINISH.PAINT));
    if (CAR_ROOF === 'posts') for (const sx of [1, -1]) for (const sz of [1, -1]) parts.push(setFinish(bakeColor(cabinPost(sx, sz), white), FINISH.PAINT));
  }
  // Wing mirrors (geometry/mirrors.js), white for the tint like the body: just behind the cabin's
  // sheer front at CABIN_X + CAR_LEN / 4.
  parts.push(...mirrorGeometries({
    x: CABIN_X + CAR_LEN * 0.25 - 0.12, top: CAR_BODY_TOP, flank: CAR_W / 2, glass: CAR_W * 0.43,
    paint: new THREE.Color(1, 1, 1),
  }));

  parts.push(...carLampGeometries(CAR_LEN, CAR_W));
  if (wheels) parts.push(...wheelGeometries(CAR_LEN, CAR_W));
  if (bumpers) parts.push(...bumperGeometries(CAR_LEN, CAR_W));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return srcTag(merged, 'src/sim/traffic.js · carGeometry (shared by every car: body, glass cabin)');
}

/**
 * The top half of the police two-tone: a white roof cap over the cabin, car-local.
 *
 * A cop car is an ordinary car underneath, and an ordinary car is one instanced mesh tinted by one
 * `instanceColor` — which can paint a body white but has no way to make its cabin a different
 * colour from it, since the glass is the same buffer multiplied by the same tint. So the cab is a
 * second shape laid over the first, drawn only on police (see `policeCabMesh` in createTraffic).
 *
 * Only the roof: it used to enclose the whole cabin, and the workshop bench asked for the sides to
 * be glass again, so it is now a `CAB_ROOF`-deep cap and the cabin's own glass shows below it. Still
 * `CAB_SKIN` proud of the cabin on its top, sides and ends, so no face of one lies on a face of the
 * other; its bottom face is buried inside the glass. The siren bar stands on `CABIN_TOP` and so sits
 * `CAB_SKIN` into this cap, which is a buried bottom face and not a coplanar pair.
 */
const CAB_SKIN = 0.02;
const CAB_ROOF = 0.12;
export function policeCabGeometry() {
  // On the raked cabin, its roof over again, `CAB_SKIN` outside whatever roof that has.
  if (!CAR_LOOK_CLASSIC) {
    const cap = bakeColor(cabinLoft(1 - CAB_ROOF / CABIN_H, 1, { skin: 0.03 + CAB_SKIN, top: CABIN_TOP + CAB_SKIN }), color('policeCab'));
    return srcTag(setFinish(softenNormals(cap, 50), FINISH.PAINT), 'src/sim/traffic.js · policeCabGeometry (the white roof cap)');
  }
  const cab = bodyBox(
    CAR_LEN * 0.5 + 2 * CAB_SKIN, CAB_ROOF + CAB_SKIN, CAR_W * 0.86 + 2 * CAB_SKIN, 0.12 + CAB_SKIN);
  cab.translate(CABIN_X, CABIN_Y + CABIN_H / 2 - CAB_ROOF / 2 + CAB_SKIN / 2, 0);
  const shell = bakeColor(cab, color('policeCab'));
  return srcTag(setFinish(SMOOTH_BODY ? softenNormals(shell) : shell, FINISH.PAINT), 'src/sim/traffic.js · policeCabGeometry (the white roof cap)');
}

// Shared by truckCabGeometry() and truckBoxGeometry() so the two pieces — drawn from separate
// InstancedMeshes, see the note by TRUCK_LEN/TRUCK_W and createTraffic below — line up on one
// chassis line without either function guessing the other's numbers.
const TRUCK_BASE_Y = 0.78 + CHASSIS_LIFT;     // top of the chassis a car's body would ride at
const TRUCK_CAB_LEN = TRUCK_LEN * 0.3;
const TRUCK_CAB_X = TRUCK_LEN / 2 - TRUCK_CAB_LEN / 2 - 0.1; // 0.1 nose gap
const TRUCK_CAB_Y = TRUCK_BASE_Y + 0.4 + 0.55;
const TRUCK_RAKE = 0.5;   // how far the cab's top front edge sits behind its bottom one
/** The middle of the cab's metal roof, on top of it: where a light would stand. */
export const TRUCK_ROOF = { x: TRUCK_CAB_X - TRUCK_RAKE / 2, y: TRUCK_CAB_Y + 0.55 + 0.14 - 0.04 };
// Exported for game/flatbed.js, which swaps one truck's box for an open deck in exactly this
// footprint: the deck has to sit on the chassis top the box sat on, or it floats or sinks.
// The box runs from its tail gap up to a set gap behind the cab, so its length follows the cab
// rather than being a fraction of its own. The gap was 0.42 (box at 0.58 of TRUCK_LEN) and read as
// two vehicles parked nose to tail; halved at the workshop bench, the box grows forward into it.
const TRUCK_TAIL_GAP = 0.15;
const TRUCK_CAB_GAP = 0.21;
export const TRUCK_BOX_LEN = (TRUCK_CAB_X - TRUCK_CAB_LEN / 2) - (-(TRUCK_LEN / 2) + TRUCK_TAIL_GAP) - TRUCK_CAB_GAP;
export const TRUCK_BOX_X = -(TRUCK_LEN / 2) + TRUCK_BOX_LEN / 2 + TRUCK_TAIL_GAP;
export const TRUCK_CHASSIS_TOP = TRUCK_BASE_Y + 0.4;

/**
 * A box truck's chassis and cab. Built at TRUCK_LEN/TRUCK_W rather than CAR_LEN/CAR_W — see the
 * note by those constants for why that is allowed to be a different number from every vehicle's
 * shared physics footprint.
 *
 * Only the chassis is left white for the instance tint, painted from PALETTE.carBody exactly like
 * an ordinary car's body — one fleet livery per vehicle. The cab sits on top of it baked dark,
 * same colour as the windshield glass, which is the other half of "looks like the cars in that
 * sense": a car's greenhouse is always dark regardless of its body colour, and a truck's cab reads
 * as the same kind of part rather than as more of the chassis livery. The cargo box is a further,
 * separate mesh: see truckBoxGeometry().
 */
export function truckCabGeometry({ bumpers = true } = {}) {
  const parts = [];
  const white = new THREE.Color(1, 1, 1);
  const cabDark = color('carGlass');

  parts.push(...archedBodyGeometries(TRUCK_LEN, TRUCK_W, TRUCK_BASE_Y, 0.8, white, { soft: true }));

  // The cab's side profile is a trapezoid: its front face leans back by TRUCK_RAKE over its height,
  // which is what gives the windscreen its slant. Extruded across the cab's width and centred on it.
  const cabW = TRUCK_W * 0.84;
  const profile = new THREE.Shape([
    new THREE.Vector2(-TRUCK_CAB_LEN / 2, -0.55),
    new THREE.Vector2(TRUCK_CAB_LEN / 2, -0.55),
    new THREE.Vector2(TRUCK_CAB_LEN / 2 - TRUCK_RAKE, 0.55),
    new THREE.Vector2(-TRUCK_CAB_LEN / 2, 0.55),
  ]);
  const cab = new THREE.ExtrudeGeometry(profile, { depth: cabW, bevelEnabled: false });
  cab.translate(TRUCK_CAB_X, TRUCK_CAB_Y, -cabW / 2);
  parts.push(setFinish(bakeColor(cab, cabDark), FINISH.GLASS));

  // A metal roof over the dark cab, left white so it takes the chassis' livery colour like the rest of
  // the body. It overhangs the glass a little all round, and sinks 0.04 into the cab's top so the
  // two never share a plane (the cab's top face would shimmer through a flush cap).
  const roof = new THREE.BoxGeometry(TRUCK_CAB_LEN - TRUCK_RAKE + 0.16, 0.14, cabW + 0.16);
  roof.translate(TRUCK_CAB_X - TRUCK_RAKE / 2, TRUCK_CAB_Y + 0.55 + 0.07 - 0.04, 0);
  parts.push(setFinish(bakeColor(roof, white), FINISH.PAINT));

  // The glass pane lies on the raked face, tilted by the same angle; as before it stands 0.01 proud
  // of the cab so the two never share a plane. Positive rotation about z swings +y toward -x, back.
  const lean = Math.atan2(TRUCK_RAKE, 1.1);
  const windshield = new THREE.BoxGeometry(0.12, 0.7 / Math.cos(lean), TRUCK_W * 0.7);
  windshield.rotateZ(lean);
  windshield.translate(
    TRUCK_CAB_X + TRUCK_CAB_LEN / 2 - TRUCK_RAKE / 2 - 0.05 * Math.cos(lean),
    TRUCK_CAB_Y - 0.05 * Math.sin(lean),
    0);
  parts.push(setFinish(bakeColor(windshield, cabDark), FINISH.GLASS));

  // Wing mirrors, up at the side windows rather than down on the chassis where the cab's foot is:
  // a truck's sit high. Set back from the cab's foot by what the rake has taken off its front by
  // that height, so the housing stays behind the glass.
  const mirrorTop = TRUCK_CHASSIS_TOP + 0.3;
  parts.push(...mirrorGeometries({
    x: TRUCK_CAB_X + TRUCK_CAB_LEN / 2 - TRUCK_RAKE * (0.3 + 0.15) / 1.1 - 0.14,
    top: mirrorTop, flank: TRUCK_W / 2, glass: cabW / 2, paint: white,
  }));

  parts.push(...carLampGeometries(TRUCK_LEN, TRUCK_W));
  parts.push(...wheelGeometries(TRUCK_LEN, TRUCK_W));
  if (bumpers) parts.push(...bumperGeometries(TRUCK_LEN, TRUCK_W));

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return srcTag(merged, 'src/sim/traffic.js · truckCabGeometry (shared by every box truck: chassis, cab, roof, windshield)');
}

/**
 * A box truck's cargo box — set back from the cab and taller than it, a real box truck's roofline
 * sitting above the cab's for exactly this reason.
 *
 * Its own InstancedMesh rather than a part of truckCabGeometry(), and the only vehicle part in the
 * game baked at an absolute colour instead of white: PALETTE.truckBox goes straight onto the mesh
 * and nothing ever calls setColorAt on it, so there is no instance colour to multiply it against.
 * One InstancedMesh only ever draws one tint per instance, so a cab that varies with PALETTE.carBody
 * and a box that never does are two meshes by construction, not by choice.
 */
export function truckBoxGeometry() {
  // The rear face carries a real recess so the sun and AO shade its reveal: the body stops
  // DOOR_DEPTH short of the tail, a frame of four slabs fills that depth round an opening, and a
  // thin darker plate closes the opening at the back of the pocket. The plate sits 0.02 proud of
  // the body's rear face (inside the pocket) so the two never share a plane. The spill's leaves
  // (geometry/truckdoors.js) stand outside the tail and cover all of it while they are drawn.
  const DOOR_DEPTH = 0.12;
  const MARGIN_X = 0.25;                // frame width at each side of the opening
  const MARGIN_Y = 0.15;                // frame height above and below it
  const cy = TRUCK_BASE_Y + 0.4 + 1.0;
  const tail = TRUCK_BOX_X - TRUCK_BOX_LEN / 2;
  const openW = TRUCK_W - 2 * MARGIN_X;
  const openH = 2.0 - 2 * MARGIN_Y;
  const slab = (x0, len, y, h, z, w, c) => {
    const g = new THREE.BoxGeometry(len, h, w);
    g.translate(x0 + len / 2, y, z);
    return bakeColor(g, c);
  };
  const boxColor = color('truckBox');
  const parts = [
    slab(tail + DOOR_DEPTH, TRUCK_BOX_LEN - DOOR_DEPTH, cy, 2.0, 0, TRUCK_W, boxColor),
    slab(tail, DOOR_DEPTH, cy + 1.0 - MARGIN_Y / 2, MARGIN_Y, 0, TRUCK_W, boxColor),
    slab(tail, DOOR_DEPTH, cy - 1.0 + MARGIN_Y / 2, MARGIN_Y, 0, TRUCK_W, boxColor),
    slab(tail, DOOR_DEPTH, cy, openH, TRUCK_W / 2 - MARGIN_X / 2, MARGIN_X, boxColor),
    slab(tail, DOOR_DEPTH, cy, openH, -(TRUCK_W / 2 - MARGIN_X / 2), MARGIN_X, boxColor),
    slab(tail + DOOR_DEPTH - 0.02, 0.02, cy, openH, 0, openW, color('truckBoxDoor')),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  return srcTag(setFinish(merged, FINISH.PAINT), 'src/sim/traffic.js · truckBoxGeometry (the cargo box)');
}

// --- Brake lights and turn signals -----------------------------------------------------------
//
// The geometry and materials (LIGHT_D/H/W, lightPodGeometry(), brakeLightAnchors(),
// brakeLightMaterial() and their turn-signal counterparts) live in geometry/lights.js, shared with
// the taxi's own lights (geometry/taxi.js) — see the note there for why a car's paint tint can't
// just be repurposed for this. What is here is the *state*: reading a car's braking and signalling levels off its physics
// each frame, and the InstancedMesh machinery that fleet of ambient vehicles needs and the taxi
// (an ordinary Group with ordinary Meshes) does not.
//
// A car's own pod is scaled by an eased 0..1 *level* rather than snapped between "there" and
// `ZERO_MATRIX` — the same collapse-to-nothing trick `wreckShell()` uses to retire an instance, just
// with the scale itself eased instead of stepped. There is no per-instance opacity to animate
// (`instanceColor` is RGB paint, full stop, and a real fade would need a custom per-instance
// attribute plus an `onBeforeCompile` patch), so scale is the one lever available — but at this
// camera's play zoom (1 unit ≈ 7.7px) a pod is only a handful of pixels across, where a shrinking
// box and a dimming light are close to indistinguishable. Easing the level rather than the boolean
// that drives it is also what kills flicker: a one-frame blip in the underlying signal (braking is
// read off noisy per-frame accel) no longer has time to visibly register before the target flips
// back.

// "Braking" is read off the same longitudinal accel the pitch spring already computes (search
// "Rocking" below) — losing speed for any real reason (a red, a leader, a corner) dips the nose
// and lights the lamp together, for free. BRAKE_ACCEL is well under BRAKE (11 u/s^2) so the light
// comes on with the first press rather than only under full deceleration; BRAKE_STOP_V keeps it lit
// on a car held dead still — queued at a line, accel reads a clean zero there — rather than letting
// it wink out the instant the car actually stops.
const BRAKE_ACCEL = 1.5;
const BRAKE_STOP_V = 0.2;

// The brake level's ease rates, in 1/s — an exponential approach, so "time to reach it" is the
// usual 3/rate for ~95%. Rise is quick, close to a real lamp's own on-switch; fall is deliberately
// much slower, both to read as a dramatic lingering glow rather than a lamp and to absorb a
// one-frame gap in the underlying accel signal, which is exactly what was flickering before.
const BRAKE_LIGHT_RISE = 20;    // ~0.15s to full
const BRAKE_LIGHT_FALL = 4;     // ~0.75s to dark

// Real turn signals flash at roughly 60-120 times a minute (1-2 Hz); 1.1 sits toward the slow end
// of that band on purpose — fast enough to read as blinking, slow enough that each phase holds long
// enough to actually register. TURN_SIGNAL_DUTY skews the cycle toward "on": a plain 50/50 square
// wave spends as long dark as lit, and at this size the dark half was reading as the light being
// broken rather than blinking. Unlike the brake level below, a signal's on/off is not eased — it is
// meant to read as a single blinker flashing, not a fade, so the level jumps straight to its target.
const TURN_SIGNAL_HZ = 1.1;
const TURN_SIGNAL_DUTY = 0.6;

// How long the indicator runs either side of the manoeuvre itself.
//
// Both ends used to be pinned to `state === 'turn'`, which is the arc plus its STOP_SETBACK
// run-up: the lamp came on 3.4 units short of the junction — 0.4s at cruise, under half a blink —
// and went out on the frame the car landed in the exit lane. That reads as a car flashing *because*
// it is cornering rather than to say it is about to.
//
// SIGNAL_LEAD is measured back from the hold line, so the whole warning is LEAD + STOP_SETBACK =
// 10.4 units, ~1.2s at cruise and a full blink cycle before the wheel moves at all. The lane is the
// real cap: an ordinary street's is 12 units end to end, so a car indicates over most of the block
// it is leaving and never over one it hasn't reached its decision for.
//
// SIGNAL_LINGER holds it on past the end of the window, and is longer than one cycle's dark half
// (0.36s) so there is always a visible flash on the way out.
export const SIGNAL_LEAD = 7;
export const SIGNAL_LINGER = 0.7;

/** Coordinate along the travel axis for a point. */
const along = (d, p) => (isXAxis(d) ? p.x : p.z);

/**
 * Yaw that points a +X-facing model along a heading, the tangent form of `dirYaw`.
 *
 * A lane hands back a tangent rather than one of four directions, which is the whole point — a
 * diagonal or a curve has a heading and no `d`. On the grid the two agree exactly: heading +Z is
 * tangent (0, 1), and atan2(-1, 0) is the -PI/2 `dirYaw` hard-codes.
 */
const yawOf = (t) => Math.atan2(-t.z, t.x);

/**
 * The turn out of `lane` that leaves in grid direction `d`, or null if there isn't one.
 *
 * The bridge between a route — still a list of grid directions — and the network's turns. It goes
 * when routes are lists of lanes.
 */
function exitToward(net, lane, d) {
  for (const id of lane.exits) {
    const turn = net.turnById.get(id);
    if (net.dirOfLane(net.laneById.get(turn.outLane)) === d) return turn;
  }
  return null;
}

/**
 * Refresh the grid-shaped fields other modules still read off a car.
 *
 * `car.lane` and `car.s` are the truth; `car.i`, `car.j` and `car.d` are a view of it, kept so
 * `game/routeline.js`, `game/fares.js`, `sim/police.js` and the probe keep working while the
 * network port moves through the codebase one file at a time. They go when nothing reads them.
 */
function syncGrid(car) {
  const net = cityNetwork();
  const to = net.nodeById.get(car.lane.to);
  car.i = to.gi;
  car.j = to.gj;
  car.d = net.dirOfLane(car.lane);
}

/**
 * How far ahead a car can be constrained by a leader, in world units.
 *
 * Not a tuning knob — it is derived, and it has been re-derived twice now because the thing it is
 * derived *from* moved. A car brakes toward `sqrt(2 * BRAKE * allowed)`, so a leader stops
 * mattering once that exceeds the car's top speed: at the overdrive top (34 u/s) against BRAKE
 * 17.5 that is 33.0 units of clear road, plus BOOST_GAP, so 37.5. Beyond it the leader is
 * invisible to the physics whether or not it is visible to the bookkeeping.
 *
 * The history is the point. It was 26 against the 18.7 ceiling, then 32 when the overdrive band
 * arrived and made the top 22.95, and 40 now the top is 34. Each time the horizon was left behind
 * for a while, and each time the symptom was the same: a leader appearing inside the taxi's own
 * stopping distance, which is a rear-end rather than a lift. **Anything that raises the ceiling or
 * softens the brake has to come back here**, including a session with the ⚙️ panel — which is why
 * the panel's own notes say so rather than leaving it to be discovered at 90mph.
 *
 * 40 leaves margin and is exactly two lanes plus the two junctions around them (12 + 8 + 12 + 8),
 * the same "land it on the road's own geometry" argument 32 was picked on. Ambient traffic is
 * unaffected: at cruise a leader stops constraining beyond 2.1 units of clear road, so the extra
 * reach only ever finds cars that were already invisible to it.
 *
 * The old model never needed this: `laneKey` was one *infinite* lane spanning the city, so a car
 * saw every leader in its row for free — including, as it happens, cars three blocks away it was
 * about to turn away from. Per-edge lanes end that, so the distance has to be walked.
 */
const LOOKAHEAD = 40;

/**
 * Draw `count` more cars onto the network, appending to `into`.
 *
 * `into` and `accept` exist so the same draw can mint a car mid-run as well as fill an empty city
 * at startup: the clash check already tests against whatever is in the array, so passing the live
 * one is all "don't spawn on top of existing traffic" needs. With the defaults the loop is
 * bit-for-bit the original, which is what keeps every seeded measurement in the suite comparable.
 *
 * @param accept optional (spot) -> boolean, a further filter on where a car may appear.
 * @param truckChance probability a spawned car is a box truck rather than an ordinary car.
 *                     Defaults to 0 — every scripted scenario in tools/ calls this (via
 *                     createTraffic) without passing it, and that has to keep drawing exactly the
 *                     stream it always has. main.js is the one caller that opts in, with
 *                     TRUCK_CHANCE.
 */
/**
 * How far from the taxi a mid-run arrival has to appear, in world units.
 *
 * Half the map's 100-unit span. The honest position: on a desktop the whole city is in frame at
 * once, so there is no such thing as spawning off-camera and this cannot pretend otherwise — what
 * it can do is put the new car where the player is not looking, which is anywhere but the junction
 * they are driving through. On a narrow viewport, where the camera actually follows the taxi, the
 * same distance does keep it out of shot.
 *
 * **It is also the ceiling on `GHOST_RADIUS`, and that is the half worth knowing.** The boost-mode
 * outlines (game/carghosts.js) trace every vehicle inside their radius; if that radius ever reached
 * this clearance, a car would materialise *already wearing an outline* — a ghost blinking into
 * existence next to the taxi with no vehicle having driven into view. That is indistinguishable
 * from the outline bug it exists to prevent, so `tools/probe.mjs` asserts the two stay apart.
 * Measured on the current pair (50 against a radius of 42): no spawn has ever landed inside the
 * radius, the nearest measured 52.6 units out — but the margin is 8 units, which is 0.43s at Loco
 * Mode's 18.7 u/s. Raise the radius and this has to move first.
 *
 * What the clearance does *not* buy: about a quarter of spawn points are hidden behind a building
 * at the moment they are used, and the nearest measured arrival reached the ghost radius 0.7s after
 * appearing. A car that did not exist a second ago cannot be warned about by any horizon; that is a
 * property of growing the traffic mid-run, not of the outlines.
 */
export const SPAWN_CLEARANCE = 50;

/**
 * The two rare classics (geometry/classics.js): an open-top convertible and a 1980s VW Westfalia.
 * Each turns up in place of an ordinary car at CLASSIC_CHANCE, so at the opening 16 cars about one
 * run in three has a camper on the map from the start and about half meet one by the end. They are
 * ordinary cars in every way the sim knows — same length, speed, envelope, lights, damage — and
 * `car.model` is read by nothing but the render pass.
 *
 * Zero by default like `truckChance`, so the scripted scenarios in tools/ draw exactly what they
 * always did; main.js opts in (`?classics=classic` turns them off, `?classics=0.3` floods them).
 */
export const CLASSIC_MODELS = ['convertible', 'westfalia'];
export const CLASSIC_CHANCE = 1 / 40;

/**
 * Read off the car's idle-bob `phase` rather than rolled: an extra `rng` draw per car would shift
 * every car spawned after it, and with it every seeded measurement in the suite. The fractional
 * part of `phase` scaled by a large odd number is uniform and independent of anything `phase` is
 * used for at the scale it is used at.
 */
function classicModel(phase, chance) {
  if (!(chance > 0)) return null;
  const u = ((phase / (Math.PI * 2)) * 997) % 1;
  const k = Math.floor(u / chance);
  return k < CLASSIC_MODELS.length ? CLASSIC_MODELS[k] : null;
}

function spawnCars(rng, count, into = [], accept = null, truckChance = 0, classicChance = 0) {
  const net = cityNetwork();
  const cars = into;
  const want = cars.length + count;
  const attempts = count * 12;

  for (let n = 0; n < attempts && cars.length < want; n++) {
    const d = rng.int(0, 3);
    // A car driving along X sits on a *j* line and steps between *i* junctions; one driving along
    // Z is the other way round. Both draws happen either way and in this order, so the random
    // stream is byte-for-byte what it was — every seeded measurement in the suite depends on that.
    const alongX = isXAxis(d);
    // From the north row's street in a city that has one; 0, and the same draw, in every other.
    const line = rng.int(alongX ? northRow() : 0, alongX ? GRID_J : GRID_I);   // the road the car drives along
    const seg = rng.int(alongX ? 0 : northRow(), (alongX ? GRID_I : GRID_J) - 1); // which gap between intersections

    // Target intersection is whichever end of the segment the car is heading for.
    const targetIndex = dirSign(d) > 0 ? seg + 1 : seg;
    const i = alongX ? targetIndex : line;
    const j = alongX ? line : targetIndex;

    // No lane means no road: that stretch was built over by a park district. Checked before any
    // further draw, exactly where the old `isSegmentClosed` guard sat, so a seed still produces
    // the same traffic.
    const lane = net.laneByGrid(d, i, j);
    if (!lane || lane.degenerate) continue;

    // `s` is now arc length along the lane rather than a world coordinate on an axis. The draw is
    // kept identical — one `rng.range` over the same span — and mirrored for the two negative
    // directions, where the old world coordinate ran backwards along the lane. Spawn positions
    // therefore land exactly where they used to, which is what keeps every seeded measurement in
    // the suite comparable across this change.
    const t = rng.range(0.5, lane.length - 0.5);
    const s = dirSign(d) > 0 ? t : lane.length - t;

    // This car's own isTruck isn't rolled until after the clash/accept checks below, so a possible
    // truck is assumed on this side of the pairing — conservative, but only when truckChance > 0:
    // at 0 (every scripted scenario in tools/) `followGap({isTruck: false}, c)` collapses back to
    // exactly MIN_GAP, so nothing there draws a different spawn position than it always has.
    const clash = cars.some((c) => c.lane === lane
      && Math.abs(c.s - s) < followGap({ isTruck: truckChance > 0 }, c) + 1);
    if (clash) continue;
    if (accept && !accept({ d, i, j, s, lane })) continue;

    // Rolled once per car, after everything that decides *whether* it spawns here — so a car that
    // fails the clash or accept check and retries elsewhere doesn't burn a truck roll on a spot it
    // never actually took.
    const isTruck = rng.range(0, 1) < truckChance;
    // Drawn here rather than inline in the literal below, in the order the literal drew them, so
    // the stream is byte-for-byte what it was — the classic is read off `phase` rather than given a
    // roll of its own for the same reason (see `classicModel`). A truck's barred paint is stepped
    // past rather than re-rolled, for the same reason.
    const rolled = rng.int(0, PALETTE.carBody.length - 1);
    const colorIndex = isTruck ? truckPaint(rolled) : rolled;
    const phase = rng.range(0, Math.PI * 2);

    cars.push({
      d, i, j, s, lane,
      // The turn being executed while `state === 'turn'`, straight off the network. Replaces the
      // `dIn -> dOut` pair the arc used to be rebuilt from every time.
      turn: null,
      state: 'drive',
      turnT: 0,
      turnLen: 1,
      entry: null, control: null, exit: null, hold: null, leadIn: 0, dOut: d,
      isTruck,
      // Is this one wearing police livery this moment? Set by `enterPolice` and cleared by
      // `leavePolice` while a
      // bank robbery is running (game/robbery.js) and false the rest of the time. It changes two
      // things and nothing else: the paint (see `paint` below) and whether the siren bar on the
      // roof is drawn. It is deliberately **not** a behaviour flag — a cop car queues, indicates,
      // stops at reds and can be crashed into exactly like the car it was a moment ago, which is
      // the whole of what the event asked for.
      police: false,
      // Same index, same array, whether this is a car or a truck's cab — see PALETTE.truckBox for
      // the one part of a truck that doesn't read this.
      colorIndex,
      // Which body draws it: null for the ordinary car, or one of CLASSIC_MODELS. Looks only —
      // see `classicModel`.
      model: isTruck ? null : classicModel(phase, classicChance),
      // Drives the idle bob. Per-car phase so a queue doesn't bounce in lockstep.
      travelled: 0,
      phase,
      speedFactor: 0,
      v: SPEED,     // already rolling, so the city doesn't lurch into motion on frame one
      prevV: SPEED, // paired with car.v so accel = Δv/dt on frame one is a clean zero, not a spike
      // Longitudinal-accel rocking. Spring-damped, so both a stop and a pull-away end on a bounce.
      pitch: 0,
      pitchV: 0,
      // The taxi's corner lean, sprung — see CORNER_ROLL_OMEGA. Ambient cars never touch these.
      cornerRoll: 0,
      cornerRollV: 0,
      // The drift (`driftTaxi`): the live one, the swing's spring, which way it swings, and a tally
      // of the ones that landed. Taxi only.
      drift: null,
      driftAmt: 0,
      driftAmtV: 0,
      driftSign: 0,
      drifts: 0,
      // The chain (DRIFT_CHAIN): the last kick's tier, the seconds left to start the next drift,
      // and the HP the car had at the last kick, so damage since breaks it.
      driftTier: 0,
      driftLapse: 0,
      driftHp: 0,
      // A tally of the taxi's pull-outs round a car, read by main.js for the overtake's haptic.
      overtakes: 0,
      // ...of which dodges round something stood in a junction (`findDodge`), for the tools.
      dodges: 0,
      // ...and peeks round the right of a car signalling left (`peeking`).
      peeks: 0,
      // 0..1 brightness for the brake and turn-signal light pods. brakeLevel is eased (see
      // BRAKE_LIGHT_RISE/FALL) — off frame one along with prevV/v agreeing there is no accel yet.
      // The turn-signal levels are not eased; they jump straight to their blink target.
      brakeLevel: 0,
      turnLeftLevel: 0,
      turnRightLevel: 0,
      // The hand being indicated, how long it has been up, and what is left of the tail past the
      // end of the manoeuvre. The clock is per-signal rather than off the global one so a blinker
      // always opens *lit* — over a window this short, coming on dark loses the first flash.
      signalHand: null,
      signalT: 0,
      signalHold: 0,
      // The turn this car means to take out of `intentLane`, rolled once on the approach so the
      // indicator can promise it before the line. The commit at the line reads it back.
      intentLane: null,
      intentTurn: null,
      boost: false,
      // True only during the taxi's post-release cooldown tail (see BOOST_COOLDOWN in
      // game/boost.js) — `boost` stays true through it so collision/police/red-light rules keep
      // applying, this is what tells the speed math the hold itself has already ended.
      boostEasing: false,
      wasBoosting: false,
      lateral: 0,      // world-unit offset from the lane centre; + is toward the road centreline
      steer: 0,        // yaw offset while sliding across, so the car points where it is going
      // Front-wheel angle, and the two values it is differenced from. Seeded straight, and paired
      // so that dψ/ds is measured over exactly the step the car took.
      wheelAngle: 0,
      prevSteerYaw: dirYaw(d),
      prevTravelled: 0,
      swerve: 0,       // 0..1 envelope on the Loco Mode weave, faded in and out with the boost
      swervePhase: 0,  // distance driven straight, the weave's argument — see SWERVE_* above
      // Overtaking. `pass` is 0 in lane and 1 out in the oncoming lane, paced by distance like
      // the weave; `passing` is whether the taxi is currently committed, which is what suppresses
      // the leader brake and the scatter that would otherwise outrun it. Ambient cars never pass.
      pass: 0,
      passing: false,
      passTarget: null,   // the car currently being overtaken, latched for the whole manoeuvre
      // May a pass start? Set by the overtake combo (game/overtake.js); undefined means yes.
      passArmed: undefined,
      passArmedFor: null, // the car the combo was armed behind (game/overtake.js)
      passGap: Infinity,  // the leader's gap as the pass block last saw it, for the combo
      passLeader: null,   // and who it is
      dodgeGap: Infinity, // road to a blocker the combo could dodge (`findDodge`)
      dodgeLateral: null, // the swing a dodge latched, while its offset is out
      // What `pass` is turned into: the smoothstepped offset the body is drawn at, the slope of
      // that offset (which *is* the tangent of the steering angle, since it is per unit of road),
      // and the roll that comes off its curvature. Derived every frame from `pass`; kept on the car
      // because the render pass, the rubber and the lab's readout all read them.
      passOffset: 0,
      passSlope: 0,
      passBank: 0,
      // Road a standing lane change was credited with this frame but did not cover — see the pass
      // block in `update`. Only the front wheels read it, and only the taxi ever writes it.
      passCredit: 0,
      // Ambient cars leave `route` empty and fall through to random turns. The taxi's route is
      // filled in by the game layer; see the turn decision below.
      route: [],
      routeConsumed: false,
      // A route planned from the junction the car is crossing straight over, offered by the game
      // layer while the car is still in the run-up to it — see `retakeCrossing` in `update`.
      lateTurn: null,
      // A taxi with a fare aboard waits at the kerb until the player says where to. Releasing on
      // "has a route" rather than on an explicit call means every caller — the game, the probe,
      // the auto-play soak — releases it just by giving the car somewhere to go.
      parked: false,
      // The brake pedal, held by the player from the HUD (main.js writes it, the same way it writes
      // `boost` — `sim/` may not import from `game/`). Only the taxi ever sets it; an ambient car
      // brakes by having its speed target lowered, never by being told to stop where it stands.
      //
      // Not the same thing as `parked`, which is a *hold at the kerb* the sim eases into off a
      // positional budget of zero: this overrides the budget entirely and is the only input that can
      // stop the taxi in the middle of a junction.
      braking: false,
      // Stopped by a hit it delivered, until the next press of Loco (sim/collisions.js BUMP_STOP).
      // Set by the collision pass, cleared by main.js; while it stands the taxi is held on the
      // brake below, whatever main.js wrote into `braking` this frame.
      stalled: false,
      // A survivable hit from the boosting taxi (src/sim/collisions.js, via `knockCar`). `knock` is
      // the shove — a world-space offset and a yaw offset, applied at render only — and `stun` is
      // how long the car sits on its brakes afterwards. Both clear themselves.
      knock: null,
      stun: 0,
      // A stop a chasing cop *chose*, in seconds left — a roadblock across a junction or a brake
      // check in the taxi's lane (game/robbery.js and the cop pass below). Rides the same
      // `braking` flag as `stun`, and for the same reason: a car standing inside a box holds cross
      // traffic. Separate from `stun` so the two cannot cancel each other — a rammed roadblock
      // keeps its hold, and a released one keeps its daze.
      roadblock: 0,
      // The road a cop's roadblock is across, as a grid direction, and how far it has swung to
      // 45° across it — see SLEW_* above. `slewTarget` is the latched heading, `slewLat` the slide
      // toward the centreline.
      blockAxis: null,
      slew: 0,
      slewTarget: null,
      slewLat: 0,
      // A cop that has cut in front of the taxi and is due to brake check it once its swing back
      // into the lane finishes. See the cop-pass block in `update`.
      brakeCheckArmed: false,
      // Sim time of this cop's last brake check, and how long the one being armed holds — see
      // COP_AHEAD_*. A brake check armed by going round the taxi holds plain BRAKE_CHECK.
      brakeCheckAt: -Infinity,
      brakeCheckHold: BRAKE_CHECK,
      brakeCheckAhead: false,
      isTaxi: false,
      instanceIndex: -1,
      x: 0, z: 0, yaw: dirYaw(d),
      // Impact state, set by src/sim/collisions.js on both cars in a crash and never cleared —
      // every loop below skips a crashed car, so it leaves the lane grid for good and its shell
      // is handed to the wreck effects while the run-end banner comes up.
      crashed: false,
      // Held out of the traffic model while something else drives this car by hand — the opening
      // vignette, where the taxi is inside its garage and off the road network entirely (see
      // game/opening.js). Every loop that skips a crashed car skips a staged one for the same
      // reason: it is not in traffic, so nothing may queue behind it, yield to it, or reserve a
      // junction against it.
      //
      // The **render** pass is the exception, and that is the whole difference from `crashed`. A
      // staged car still composes a transform — it just takes `x/z/yaw` from whoever is staging it
      // rather than from a lane. Everything hung off that transform (the speed bob, the pitch
      // spring, the landing bounce, the brake lights) therefore keeps working, which is where the
      // vignette's suspension jostle comes from.
      staged: false,
      // Extra ride height, in world units, while a staged car is up on the pavement. Ramped down
      // to zero as it comes off the dropped kerb. Ignored entirely for a car in traffic — nothing
      // in the sim ever leaves the road.
      kerbLift: 0,
      // Which indicator a staged car is running: 'left', 'right' or null. Ignored for a car in
      // traffic, which reads the hand off the turn it has committed to.
      stageSignal: null,
      // ...and whether it has its engine off: a staged car parked with this set shows no brake
      // lights. See the depot visit in game/opening.js.
      stageLampsOff: false,
      // Getting out of a brake-checking cop's way — see PULLOVER_* above.
      // Drives the pull-over, the kerb mount and a brake.
      pullover: 0,
      pulloverSlope: 0,   // d(offset)/d(road) while pulling over, the tangent of the steering angle
      // Pulled over for the taxi's fake siren, 0..1 — see SIREN_RANGE. How fast it is moving over, the steering
      // that goes with it, and how much longer it stays there.
      aside: 0,
      asideV: 0,
      asideSlope: 0,
      asideT: 0,
      // Getting out of the boosting taxi's way. Eased toward 1 while the taxi is behind this car
      // in its own lane; drives a higher speed cap and a turn-off-at-the-next-junction bias.
      scatter: 0,
      // Is the light bar running? Set with the livery and cleared when a robbery ends, which is a
      // beat *before* the car leaves the map — a stood-down cop drives off dark. Separate from
      // `police` because that is the paint, and paint does not switch off.
      siren: false,
      // Running the taxi *down* rather than away from it — a cop car during a bank robbery. 0 or
      // 1; see CHASE_SPEED. It lifts this car's cruise ceiling and nothing else: where it is going
      // is a `route`, which is the same mechanism that drives the player's own taxi, and every
      // other rule of the road applies to it unchanged.
      chase: 0,
      // The patrol cruiser's catch-up, 0..1 — see PURSUIT_LIFT. Only ever set by game/patrol.js.
      pursuit: 0,
      // A getaway's cop running from the taxi (game/spook.js): `spooked` while it is, `scared` while it
      // is painted for it (the two come apart as it blinks back), `beaten` once the taxi has caught it.
      spooked: false,
      scared: false,
      beaten: false,
      // A chasing patrol drives into the taxi rather than queueing behind it — see RAM_GAP.
      ram: false,
      // Asked to turn round in the road (game/patrol.js sets it, every frame of a chase), and the
      // swing once it has — see UTURN_SPEED. `uturn` is the arc the render pass draws; the sim
      // already has the car on the far lane.
      uturnWanted: false,
      uturn: null,
      // Seconds stood in the window waiting for the road to clear, and the lane it last gave up
      // waiting on — see UTURN_PATIENCE.
      uturnWait: 0,
      uturnGaveUp: null,
      // Someone else's mesh drawn in this car's place: `(pos, quat, car) => void`, handed the pose
      // the render pass composed, with the instance itself collapsed. The patrol cruiser
      // (sim/police.js), the racer (game/race.js) and the fire engine (game/fire.js) — always set
      // through `wearSkin`, never by hand, because the group it draws into has to be on the crash
      // replay's tape (see `drawnRoots`).
      skin: null,
      // 0..1: how much of this car's own lamps to draw while a skin draws its body. 0 hides them
      // with the body; the patrol cruiser sets its fade here (sim/police.js).
      skinLamps: 0,
      // ...the group that skin draws, which is what the tape records.
      skinRoot: null,
      // ...and the pose it was last handed, because the instance it would otherwise be read back
      // from is collapsed while a skin draws it. `wreckShell` builds the wreck from this.
      skinPose: null,
    });
  }

  return cars;
}

/** A carBody index a box truck's cab may wear: `index`, or the next one along that is not barred. */
export function truckPaint(index) {
  const n = PALETTE.carBody.length;
  for (let k = 0; k < n; k++) {
    const at = (index + k) % n;
    if (!PALETTE.truckCabBarred.includes(PALETTE.carBody[at])) return at;
  }
  return index;
}

/**
 * Put a car on the lane approaching (i, j) travelling `d`, `back` units short of the junction.
 *
 * Exported for the probe, which stages contrived situations — a leader eighteen units ahead of a
 * boosting taxi, a car mid-approach to a specific junction. `back` may exceed one lane, in which
 * case it walks backwards along the straight-through chain; the old `laneKey` allowed that for
 * free by being one infinite lane per row, and the tests were written against it.
 */
export function placeCar(car, d, i, j, back) {
  const net = cityNetwork();
  let lane = net.laneByGrid(d, i, j);
  let remaining = back;
  while (lane && remaining > lane.length) {
    const prev = net.laneByGrid(d, ...gridOf(net, lane.from));
    const turn = prev && net.turnById.get(prev.exits[0]);
    if (!prev || !turn || turn.hand !== 'straight') break;
    // One lane back along the chain, plus the junction between the two.
    const across = lane.length + turn.length;
    // Between the two is *inside* a junction box, which no lane position can express — the old
    // infinite row could. Stop at the near end of this lane rather than overshoot.
    if (remaining < across) break;
    remaining -= across;
    lane = prev;
  }
  if (!lane) return false;
  car.lane = lane;
  car.s = Math.max(0, lane.length - Math.min(remaining, lane.length));
  car.turn = null;
  car.state = 'drive';
  car.turnT = 0;
  car.stopAt = null;
  car.uturn = null;
  syncGrid(car);
  car.dOut = car.d;
  return true;
}

/**
 * Take `car` out of traffic and hand its position to whoever is staging it.
 *
 * The opening vignette is the only caller: the taxi starts inside its garage, which is not
 * anywhere on the road network, so for those few seconds the car has to be driven by hand. See
 * `staged` on the car factory above for the split — out of every simulation loop, still in the
 * render pass, so it keeps its suspension.
 *
 * What this actually does is *clear* things. Every lane-relative offset the render pass applies on
 * top of a car's position — the weave, the overtake, the pull-over — is eased
 * toward its target in the physics loop, which a staged car skips. Left alone they would be frozen
 * into the vignette at whatever value the warm-up left them at, and a taxi could sit in its garage
 * permanently shoved a unit to the left.
 */
export function stageCar(car, x, z, yaw) {
  car.staged = true;
  // Counted, so free driving can tell it was picked up even when it is let go again before the next
  // frame, as the street race's start and finish are (`place` in game/race.js).
  car.stagings = (car.stagings ?? 0) + 1;
  car.x = x;
  car.z = z;
  car.yaw = yaw;
  car.v = 0;
  car.prevV = 0;
  car.speedFactor = 0;
  car.state = 'drive';
  car.turn = null;
  car.turnT = 0;
  car.route = [];
  car.lateTurn = null;
  car.parked = false;
  car.stalled = false;
  car.lateral = 0;
  car.nudge = 0;
  car.steer = 0;
  car.pass = 0;
  car.passing = false;
  car.passTarget = null;
  car.dodgeLateral = null;
  car.passOffset = 0;
  car.passSlope = 0;
  car.passBank = 0;
  car.passCredit = 0;
  car.dragStart = false;
  car.racePass = false;
  car.parkedOut = false;
  car.pullover = 0;
  car.pulloverSlope = 0;
  car.aside = car.asideV = car.asideSlope = car.asideT = 0;
  car.brakeLevel = 0;
  car.turnLeftLevel = 0;
  car.turnRightLevel = 0;
  car.signalHand = null;
  car.signalT = 0;
  car.signalHold = 0;
  car.intentLane = null;
  car.intentTurn = null;
  car.pitch = 0;
  car.pitchV = 0;
  car.cornerRoll = 0;
  car.cornerRollV = 0;
  car.drift = null;
  car.driftTier = 0;
  car.driftAmt = 0;
  car.driftAmtV = 0;
  car.wheelAngle = 0;
  // Both differencers the render pass keeps, primed so the first staged frame reports no step.
  // `prevTravelled` feeds the steering ease and `prevSteerYaw` the wheel angle — a stale pair
  // there slams the front wheels lock to lock on the frame the car is staged.
  car.prevTravelled = car.travelled;
  car.prevSteerYaw = yaw;
  car.kerbLift = 0;
  car.kerbRoll = 0;
  car.kerbPitch = 0;
  car.stageSignal = null;
  car.stageLampsOff = false;
  car.knock = null;
  if (car.stun || car.roadblock) { car.stun = 0; car.roadblock = 0; car.braking = false; }
}

/**
 * Put a staged car back into traffic, on the lane approaching (i, j) travelling `d`. Returns false
 * — and leaves the car staged — if there is no such lane, so a caller can hold rather than drop a
 * car onto nothing.
 */
export function releaseCar(car, d, i, j, back) {
  if (!placeCar(car, d, i, j, back)) return false;
  car.staged = false;
  car.kerbLift = 0;
  car.kerbRoll = 0;
  car.kerbPitch = 0;
  car.stageSignal = null;
  car.stageLampsOff = false;
  return true;
}

const gridOf = (net, nodeId) => {
  const node = net.nodeById.get(nodeId);
  return [node.gi, node.gj];
};

/**
 * How much straight road runs back from junction (i, j) along approach `d`, junctions included.
 *
 * The probe stages cars a fixed distance short of a junction, and a junction one block from the
 * map edge simply does not have thirty units behind it. Under the old infinite `laneKey` row that
 * went unnoticed — the car was placed off the map and drove in. A lane cannot express that, which
 * is the model being right, so the room has to be asked for rather than assumed.
 */
export function approachRoom(d, i, j) {
  const net = cityNetwork();
  let lane = net.laneByGrid(d, i, j);
  let room = 0;
  while (lane) {
    room += lane.length;
    const prev = net.laneByGrid(d, ...gridOf(net, lane.from));
    const turn = prev && net.turnById.get(prev.exits[0]);
    if (!prev || !turn || turn.hand !== 'straight') break;
    room += turn.length;
    lane = prev;
  }
  return room;
}

// --- Bumps ------------------------------------------------------------------
//
// A survivable hit (src/sim/collisions.js). The sim keeps the car on its lane coordinate the whole
// time — it only stops, via `stun` — and the shove is a render offset on top, like the weave and
// the pull-over. That is what makes it safe: nothing is ever handed back to the lane model from a
// position it did not choose, so there is no `releaseCar` site to get wrong (see the stop-line trap
// in CLAUDE.md) and the queue behind a shunted car forms exactly where the car nominally is.
//
// So the shove has two phases. It **slides** and spins off the impact under drag — world-space
// physics, nobody at the wheel. Sized so the slide stays about a lane wide: the offset is
// `v / KNOCK_DRAG` at rest, so KNOCK_MAX_V 8 is 2.3 units, and a car shunted toward the kerb does
// not end up in a shop front.
//
// Then the driver **steers back**. The first cut eased the offset and the spin to zero on a clock,
// independently, and it looked like what it was: the car translated sideways into its lane while
// unwinding on the spot, and did it while stopped. Now the recovery is driven — paced by the road
// the car actually covers, so a stunned car sits askew where it came to rest until it pulls away,
// and it moves along its own nose: the heading offset is steered toward the lane (aiming at a point
// RECOVER_LOOK ahead on it) at no more than a turning circle allows, and the sideways offset only
// changes by `sin(heading) · ds`. So a car spun 40° first turns back past straight toward its lane,
// drives in, and straightens as it arrives — and the front wheels show the lock it is using.
export const KNOCK_DRAG = 3.5;         // 1/s, on both the slide and the spin
export const KNOCK_MAX_V = 8;          // u/s cap on the shove
export const KNOCK_MAX_SPIN = 4;       // rad/s cap, ~65° of slew before the drag takes it
const KNOCK_SLIDE = 0.45;              // s of slide before the driver has it back (drag leaves 21%)
/** The speed that slides a knocked car one unit, all told, before its driver has it back. */
export const KNOCK_TRAVEL = KNOCK_DRAG / (1 - Math.exp(-KNOCK_DRAG * KNOCK_SLIDE));
const RECOVER_LOOK = 3.5;              // units ahead on the lane the driver aims at
const RECOVER_MAX_HEADING = 0.6;       // rad, ~34°: the steepest line back in
const RECOVER_RADIUS = 3;              // units, the tightest circle the recovery turns on
const RECOVER_LON = 5;                 // units of road over which a fore-aft offset is shed

/**
 * Shove `car` by (vx, vz) u/s with `spin` rad/s of slew, and hold it stopped for `stun` seconds.
 * `maxV` lets the ram bar's plow past the usual cap: it has checked there is room.
 * A second knock on a car still reacting to the first adds to it rather than restarting it.
 */
const newKnock = () => ({ x: 0, z: 0, yaw: 0, vx: 0, vz: 0, spin: 0, t: 0 });

export function knockCar(car, vx, vz, spin, stun = 0, maxV = KNOCK_MAX_V) {
  const k = car.knock ?? (car.knock = newKnock());
  k.vx += vx;
  k.vz += vz;
  const v = Math.hypot(k.vx, k.vz);
  const cap = Math.max(maxV, KNOCK_MAX_V);
  if (v > cap) { k.vx *= cap / v; k.vz *= cap / v; }
  k.spin = Math.max(-KNOCK_MAX_SPIN, Math.min(KNOCK_MAX_SPIN, k.spin + spin));
  k.t = 0;
  car.stun = Math.max(car.stun ?? 0, stun);
}

/**
 * Push `car` bodily by (dx, dz) — contact resolution, called every frame the taxi is overlapping
 * it (sim/collisions.js), so a car can be bulldozed but never driven through.
 *
 * The part along the car's own lane is real road: it goes into `s`, so a rear-ended car is shoved
 * down its lane in the sim and the queue behind it moves with it. Everything else — the sideways
 * part, a car mid-turn, a car already at the end of its lane — goes into the knock offset, whose
 * clock is held at zero while the push lasts so it cannot start easing back into the taxi that is
 * still leaning on it.
 */
export function shoveCar(car, dx, dz) {
  if (car.state === 'drive' && !car.staged) {
    const t = car.lane.path.tangentAt(car.s);
    const along = dx * t.x + dz * t.z;
    if (along > 0) {
      const ds = Math.min(along, car.lane.length - car.s);
      car.s += ds;
      dx -= t.x * ds;
      dz -= t.z * ds;
    }
  }
  const k = car.knock ?? (car.knock = newKnock());
  k.x += dx;
  k.z += dz;
  k.t = 0;
}

// `car.yaw` on the way in is the heading the lane gave it, before the knock is added — so the lane
// frame is read straight off it.
function applyKnock(car, dt) {
  const k = car.knock;
  k.t += dt;
  if (k.t < KNOCK_SLIDE) {
    const drag = Math.exp(-KNOCK_DRAG * dt);
    k.vx *= drag;
    k.vz *= drag;
    k.spin *= drag;
    k.x += k.vx * dt;
    k.z += k.vz * dt;
    k.yaw += k.spin * dt;
  } else {
    k.vx = 0;
    k.vz = 0;
    k.spin = 0;
    // Into the lane's frame: `lat` + toward the car's right, `lon` + ahead.
    const fx = Math.cos(car.yaw);
    const fz = -Math.sin(car.yaw);
    const rx = Math.sin(car.yaw);
    const rz = Math.cos(car.yaw);
    let lat = k.x * rx + k.z * rz;
    let lon = k.x * fx + k.z * fz;
    const ds = Math.max(0, car.v) * dt;
    if (ds > 1e-5) {
      // A positive heading offset turns the nose left, which is toward −right — so a car sitting
      // right of its lane wants a positive one. Wrapped first: a spin can leave it past ±π.
      let h = Math.atan2(Math.sin(k.yaw), Math.cos(k.yaw));
      const aim = Math.max(-RECOVER_MAX_HEADING,
        Math.min(RECOVER_MAX_HEADING, Math.atan(lat / RECOVER_LOOK)));
      const turn = Math.max(-ds / RECOVER_RADIUS, Math.min(ds / RECOVER_RADIUS, aim - h));
      h += turn;
      lat -= Math.sin(h) * ds;
      // Never faster than the car is going, or one thrown a long way up its lane rolls backwards.
      lon -= Math.sign(lon) * Math.min(Math.abs(lon) * Math.min(1, ds / RECOVER_LON), ds * 0.6);
      k.yaw = h;
      // The lock that turn took, on the bicycle model the rest of the file steers by.
      car.wheelAngle = Math.max(-STEER_MAX, Math.min(STEER_MAX, Math.atan(WHEELBASE * turn / ds)));
    }
    k.x = rx * lat + fx * lon;
    k.z = rz * lat + fz * lon;
    // Aiming a fixed distance ahead makes the last of the approach an exponential tail, so it is
    // cut off where it stops being visible: 0.1 of a unit is under a pixel at play zoom (1 unit ≈
    // 7.7px), and 2° of heading on a 3.4-unit body moves a bumper by less than that.
    if (Math.abs(lat) < 0.1 && Math.abs(lon) < 0.2 && Math.abs(k.yaw) < 0.035) {
      car.knock = null;
      return;
    }
  }
  car.x += k.x;
  car.z += k.z;
  car.yaw += k.yaw;
}

const isCurvedLane = (lane) => !!lane?.path && lane.path.kind !== 'line';

/** Whether a turn joins the park road's bend at either end. Memoised on the network's turn. */
function curvedTurn(turn) {
  if (!turn) return false;
  if (turn.curved === undefined) {
    const net = cityNetwork();
    turn.curved = isCurvedLane(net.laneById.get(turn.inLane)) || isCurvedLane(net.laneById.get(turn.outLane));
  }
  return turn.curved;
}

/**
 * Where a car `u` of the way through its arc is — 0 at the junction boundary, 1 at the exit.
 *
 * On the grid that is the quadratic at parameter `u`, as it always has been: every grid turn is
 * symmetric about its middle, so the parameter runs at a steady pace near enough and changing it
 * would move every turn in the city. The bend's turns are not symmetric, and are not quadratics
 * either (they are the network's cubics, see buildTurns). Paced by parameter, its west exit's
 * quadratic once spent the first fifth of the turn on the first few centimetres — a taxi doing
 * 6.4 u/s moved 0.009 in a frame and then rushed to catch up. There the point is taken by arc
 * length along the network's own curve, so the car moves at its speed.
 */
export function turnPosition(car, u) {
  if (curvedTurn(car.turn)) return car.turn.path.at(u * car.turn.path.length);
  return bezier(car.entry, car.control, car.exit, u);
}

/**
 * The arc part of `turnLen`. A grid turn has always been paced by its control polygon, and every
 * timing on a corner was tuned against that; a turn onto the park road's bend is a cubic
 * (buildTurns in city/roadnet.js) with no single control point, so it is paced by its own length.
 */
function arcLength(entry, control, exit, turn) {
  if (curvedTurn(turn)) return Math.max(0.1, turn.path.length);
  return Math.max(
    0.1,
    Math.hypot(control.x - entry.x, control.z - entry.z) + Math.hypot(exit.x - control.x, exit.z - control.z),
  );
}

/**
 * The body's heading across a junction where one side is the park road's bend: the curve's own
 * tangent. Every other turn eases from one grid heading to the other, which is the whole story
 * between two lanes on grid axes; here the lanes meet the junction at an angle, and the grid
 * headings held the body due west while the car slid 24° off it, then snapped 16-20° in a frame
 * on landing (measured, driving the bend). The cubic is tangent to both lanes at its ends, so
 * following it hands over to each lane's heading with no step.
 */
function curvedTurnYaw(car, t) {
  return yawOf(car.turn.path.tangentAt(t * car.turn.path.length));
}

function bezier(p0, p1, p2, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    z: mt * mt * p0.z + 2 * mt * t * p1.z + t * t * p2.z,
  };
}

/**
 * Where a car mid-turn will be at arc parameter `t` (0 at the junction boundary, 1 at the exit
 * point), and how far along its turn that is — the same mapping the render pass uses, so a point
 * picked here is exactly where the car will be drawn when `turnT · turnLen` reaches `travelled`.
 * Read by game/robbery.js to stop a cop across the taxi's lane rather than wherever it happens to
 * finish braking.
 */
/**
 * The arc a car on its approach lane *will* drive through the junction ahead, in the shape
 * `turnPointAt` reads — built exactly as the arrival below builds it, off the turn `car.route[0]`
 * calls for. Null for a car already in a junction, without a route, or whose next step is not a
 * legal exit. game/robbery.js plans a paired roadblock with it before the cop reaches the line,
 * because by the time the sim has committed the car to its arc it is too late to decide the arc
 * runs through a cop already standing in the box.
 */
export function plannedTurn(car) {
  if (car.state !== 'drive' || !car.route?.length) return null;
  const net = cityNetwork();
  const turn = exitToward(net, car.lane, car.route[0]);
  if (!turn) return null;
  const entry = car.lane.path.at(car.lane.length);
  const exit = net.laneById.get(turn.outLane).path.at(0);
  const control = turn.control;
  const leadIn = runUp(car.lane);
  return { entry, control, exit, leadIn, turnLen: leadIn + arcLength(entry, control, exit, turn), turn };
}

/**
 * The straight run-up from the hold line to the junction: `STOP_SETBACK`, or the whole street where that is shorter.
 * The stub between the swept street and the next junction on the south ring is 2.78 long, so its hold line is behind
 * it, and every car that crossed it was put back there first: a hop of up to 0.7 the wrong way.
 */
const runUp = (lane) => Math.min(STOP_SETBACK, lane.length);

export function turnPointAt(car, t) {
  return {
    ...turnPosition(car, t),
    travelled: car.leadIn + t * (car.turnLen - car.leadIn),
  };
}

/** Road a non-taxi car covers stopping from `v` on the pedal — `roadblock` and `stun` use it. */
export const stopDistance = (v) => (v * v) / (2 * hardBrake());

/** Shortest-path angular interpolation, so a car turning past ±π doesn't spin the long way. */
function lerpAngle(a, b, t) {
  const delta = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + delta * t;
}

/**
 * @param count     vehicles to open with, taxi included
 * @param maxCars   vehicles the instanced meshes are sized for, taxi included. Density ramps over
 *                  a run (`difficulty.carCount`), and an InstancedMesh cannot be resized after
 *                  construction — so the pool is allocated for the ceiling up front and `count`
 *                  only decides how much of it is drawn. Costs one matrix and one colour per
 *                  unused slot, which is nothing next to rebuilding the mesh mid-run.
 * @param truckChance  see spawnCars — defaults to 0 so every existing caller is unaffected; main.js
 *                     passes TRUCK_CHANCE for the real game.
 * @param minTrucks    open with at least this many trucks, whatever the dice said. main.js asks
 *                     for one: game/flatbed.js needs a truck to load, and at TRUCK_CHANCE a
 *                     12-vehicle opener has none about a third of the time (measured: 2 runs in 6),
 *                     leaving the vignette to wait on the density ramp to roll one — minutes, or
 *                     never. Only honoured when `truckChance` is above zero, since that is what
 *                     makes spawnCars leave truck-sized gaps round every car.
 * @param classicChance  how often each of CLASSIC_MODELS stands in for an ordinary car. 0 by
 *                     default for the same reason `truckChance` is; main.js passes CLASSIC_CHANCE.
 */
export function createTraffic(
  rng, scene, count = 24, maxCars = count, truckChance = 0, minTrucks = 0, classicChance = 0,
) {
  const net = cityNetwork();
  const cars = spawnCars(rng, count, [], null, truckChance, classicChance);
  const MAX_CARS = Math.max(count, maxCars);

  // The player's taxi is an ordinary car in this same array — that is what subjects it to
  // following distance, signals and intersection reservations exactly like everyone else. It is
  // simply drawn as its own mesh instead of an instance, so it can be raycast and highlighted.
  //
  // Which one is the taxi is now a pick, not always index 0: whichever of this draw's cars is
  // heading for an intersection closest to the middle of the grid (an odd count has no single
  // centre, so
  // "closest" naturally lands in the 2×2 block at (2,2)-(3,3) — downtown, per layout.js's own
  // density falloff). A run used to open with the taxi anywhere on the map, including a corner,
  // which put the tutorial's first fare (biased to spawn near the taxi — see fares.js
  // `spawnBias`) anywhere too.
  //
  // Picked from the cars this draw already produced rather than drawn fresh with a centring
  // filter, so this closure's `rng` stays byte-for-byte what it was: nothing that reads from it
  // afterwards — the mid-run growth in `setCarCount`, any car's own turn choices during `update` —
  // consumes a different number of random values than it used to. `tools/probe.mjs`'s staged
  // two-car boost scenarios lean on that: they destructure `[taxi, other] = traffic.cars` and
  // reposition both by hand, so a shifted stream changed which random draw the *other* car got —
  // and with it, the scripted scenario's outcome — even though neither car's final position came
  // from the draw at all.
  let taxiIndex = 0;
  let centreDist = Infinity;
  for (let k = 0; k < cars.length; k++) {
    const dist = Math.abs(cars[k].i - GRID_I / 2) + Math.abs(cars[k].j - GRID_J / 2);
    if (dist < centreDist) { centreDist = dist; taxiIndex = k; }
  }
  if (taxiIndex !== 0) [cars[0], cars[taxiIndex]] = [cars[taxiIndex], cars[0]];
  const taxi = cars[0];
  taxi.isTaxi = true;
  // Whichever car this draw happened to be, it is never a truck once it's the taxi — the taxi
  // always renders through createTaxiMesh() regardless, but isTruck now also steers cruise speed
  // and pitch damping below, and the player's own car has to run at car physics whatever colour
  // its unused truck roll came up.
  taxi.isTruck = false;

  // Promoted from the back of the draw rather than rolled again, for the reason the taxi pick
  // above gives: this closure's `rng` has to stay byte-for-byte what it was. Safe to lengthen a
  // car here because spawnCars' clash check already cleared every car as if it might be a truck.
  if (truckChance > 0) {
    let short = minTrucks - cars.filter((c) => c.isTruck).length;
    for (let k = cars.length - 1; k > 0 && short > 0; k--) {
      if (cars[k].isTruck) continue;
      cars[k].isTruck = true;
      cars[k].colorIndex = truckPaint(cars[k].colorIndex);
      short -= 1;
    }
  }

  const {
    group: taxiGroup, setOccupied: setTaxiOccupied, lights: taxiLights,
    setHighlight: setTaxiHighlight, setSteer: setTaxiSteer, setLights: setTaxiLights,
    damage: taxiDamage, setDoor: setTaxiDoor, signLamp: taxiSignLamp, updateSign: updateTaxiSign,
    settleSign: settleTaxiSign, douseSign: douseTaxiSign, setParts: setTaxiParts, updatePaint: updateTaxiPaint,
    setGlove: setTaxiGlove, setSeat: setTaxiSeat, seatFrame, jet: taxiJet, magnetFrame, rockMagnet, poseGoose, poseOil, spinDisco, setBeacon, beaconLamp, setDog, tongueTip, setMohawk, setFez, setBobbles, setCoat: setTaxiCoat, setWash: setTaxiWash, setInk, partMesh: taxiPartMesh, trunkLoad, setTrunkLoose,
    rollWheels: rollTaxiWheels, noseReach: taxiNoseReach, rideHeight: taxiRideHeight, stockWheels: taxiStockWheels,
  } = createTaxiMesh();
  scene.add(inkAs(taxiGroup, 'taxi'));

  // Trucks get their own index space, into their own pair of instanced meshes below — an
  // InstancedMesh draws one geometry for every instance, so a visibly bigger vehicle can't share
  // the car body's buffer no matter how rare it is. `ambient` therefore stays car-only, and an
  // `instanceIndex` only means anything alongside the array it was handed out from: the same index
  // addresses a car in `mesh` and a truck in `truckMesh`. game/carghosts.js reads both arrays for
  // its boost-mode outlines and keeps a pool per class for exactly that reason — it used to read
  // `instanceIndex` straight into the car meshes with no type check, which is why trucks went
  // without an outline at all until it grew one.
  const ambient = cars.filter((c) => !c.isTaxi && !c.isTruck);
  const trucks = cars.filter((c) => !c.isTaxi && c.isTruck);
  // The pools as the city was built, before the density ramp grew them — what `trimToStart` cuts
  // back to.
  const startAmbient = ambient.length;
  const startTrucks = trucks.length;
  ambient.forEach((car, index) => { car.instanceIndex = index; });
  trucks.forEach((car, index) => { car.instanceIndex = index; });

  // Sized for the ceiling, drawn to the current count. `mesh.count` is what three renders, so an
  // unfilled slot costs a matrix in the buffer and nothing on screen. Both the car and the truck
  // meshes are sized for every ambient slot even though only a fraction of them will ever be
  // trucks — cheap insurance against the buffer running out mid-run, for the same "nothing next to
  // rebuilding the mesh" reason MAX_CARS itself is sized for the ceiling rather than the opener.
  //
  // Plus the cop fleet, which is headroom rather than density: a robbery brings its own cars (see
  // `enterPolice`), and they are on top of whatever the difficulty ramp has the city running at.
  // Reserved here rather than folded into `MAX_CARS` so that `setCarCount` — which clamps to
  // `MAX_CARS` — cannot spend the police reservation on ordinary traffic and leave a robbery with
  // nowhere to put its cars.
  // ...and one more for the patrol cruiser (game/patrol.js), which is a car in traffic for the whole
  // of its patrol and can be on the road when a robbery brings its own fleet in.
  const MAX_AMBIENT = Math.max(0, MAX_CARS - 1) + POLICE_FLEET + POLICE_REINFORCEMENTS + 1;

  /**
   * Take a vehicle mesh out of frustum culling, and say why.
   *
   * Three computes an InstancedMesh's bounding sphere **once**, lazily, on the first frame the
   * renderer culls it, from whatever the instance matrices held at that moment — and never again.
   * These meshes then drive off across the city under it. `game/carghosts.js` already turns culling
   * off for exactly this reason; the traffic meshes never did, and the trucks are where it showed:
   *
   *   - A run that opens with no trucks (27% of them: 11 ambient vehicles at TRUCK_CHANCE) latches
   *     an *empty* sphere off `count = 0`, radius −1, pinned to the world origin. Every truck for
   *     the rest of that run is drawn only while the middle of the map is in shot.
   *   - A run that opens with one truck latches a 3.1-unit bubble around wherever that truck stood
   *     at warmup, and loses it as soon as it drives out of it. Measured on a phone-shaped
   *     viewport: a truck visibly on screen was culled away in 27% of sampled frames.
   *   - The cab and the box are separate meshes with separate spheres — the box's is smaller and
   *     set back — so the box can fail the test on a frame the cab passes. That is the reported
   *     bug: a cab and two wheels driving down the street with no cargo box on the back.
   *
   * The shadow pass culls against the *sun's* frustum, which covers the whole city (game/scene.js),
   * so a stale sphere still inside the city keeps the shadow drawing at the instances' real
   * positions — an invisible truck towing a truck-shaped shadow.
   *
   * Culling these off is free: the scene is about ten draw calls, and every one of these meshes
   * spans the whole city once its instances spread out, so the test it skips is one it would pass.
   */
  const neverCull = (instanced) => {
    instanced.frustumCulled = false;
    return instanced;
  };

  // Every vehicle mesh below sets **both** shadow flags. `castShadow` was always here;
  // `receiveShadow` was not, and its absence read as a lighting bug rather than a missing feature:
  // a car drove through the long shade a tower throws across an arterial and stayed at full
  // afternoon brightness, which on a fixed camera over a five-block city is about as visible as a
  // lighting slip gets. Nothing else is exempt — ground, buildings and props all receive.
  //
  // It is on rather than behind a budget flag because it is very nearly free. These meshes are
  // already in the shadow map (they cast into it), so receiving adds no pass, no draw call and no
  // geometry — only the PCF tap block, on the pixels a vehicle actually covers. Measured at 16:24
  // on a 1280x800 frame: the vehicles cover 5,439 pixels against the 706,268 that already sample
  // the map, so this is 0.77% more shadow sampling (0.67% on a 390x844 phone — the framing is
  // tighter there, but the cars shrink with it). A third of those pixels change, by 12/255 on
  // average and 75/255 at the deepest.
  // Glossy paint: the sun glints off it and the city slides across it (`propMaterial({ gloss })`).
  // Smooth for the round of the wheels; every other face has a flat normal of its own.
  const SMOOTH = !CAR_LOOK_CLASSIC;
  const bodyGeometry = carGeometry({ bumpers: false });
  const mesh = neverCull(new THREE.InstancedMesh(
    bodyGeometry, propMaterial({ gloss: { geometry: bodyGeometry, floor: SILL_Y }, smooth: SMOOTH }), MAX_AMBIENT,
  ));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'cars';
  mesh.count = ambient.length;

  // The steered front wheels, as their own instanced mesh: two per ambient car, each carrying the
  // car's transform with a yaw of its own applied on top. They can't ride in the body geometry
  // because every instance of that shares one matrix, and these two have to turn independently
  // of it.
  const FRONT = wheelAnchors(CAR_LEN, CAR_W).filter((a) => a.front);
  // On the finish shader like the body, so the tyre and the hubcap take the tuning's tyre and
  // metal numbers on all four wheels rather than only the two baked into the body.
  const frontWheelGeometry = wheelGeometry();
  const wheelMesh = neverCull(new THREE.InstancedMesh(
    frontWheelGeometry, propMaterial({ gloss: { geometry: frontWheelGeometry }, smooth: SMOOTH }), MAX_AMBIENT * FRONT.length,
  ));
  wheelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  wheelMesh.castShadow = true;
  wheelMesh.receiveShadow = true;
  wheelMesh.name = 'carWheels';
  wheelMesh.count = ambient.length * FRONT.length;

  // The truck cab and its front wheels, as their own pair of instanced meshes — same shape as the
  // car pair above, just built from truckCabGeometry() at TRUCK_LEN/TRUCK_W and painted from the
  // same PALETTE.carBody a car is (see paintTruck below).
  const cabGeometry = truckCabGeometry({ bumpers: false });
  const truckMesh = neverCull(
    new THREE.InstancedMesh(cabGeometry, propMaterial({ gloss: { geometry: cabGeometry, floor: SILL_Y }, smooth: SMOOTH }), MAX_AMBIENT),
  );
  truckMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  truckMesh.castShadow = true;
  truckMesh.receiveShadow = true;
  truckMesh.name = 'trucks';
  truckMesh.count = trucks.length;

  const TRUCK_FRONT = wheelAnchors(TRUCK_LEN, TRUCK_W).filter((a) => a.front);
  const truckWheelGeometry = wheelGeometry();
  const truckWheelMesh = neverCull(new THREE.InstancedMesh(
    truckWheelGeometry, propMaterial({ gloss: { geometry: truckWheelGeometry }, smooth: SMOOTH }), MAX_AMBIENT * TRUCK_FRONT.length,
  ));
  truckWheelMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  truckWheelMesh.castShadow = true;
  truckWheelMesh.receiveShadow = true;
  truckWheelMesh.name = 'truckWheels';
  truckWheelMesh.count = trucks.length * TRUCK_FRONT.length;

  // The cargo box, a third instanced mesh sharing every truck's index space and transform but
  // never painted — see truckBoxGeometry() for why one InstancedMesh cannot hold both a tinted
  // cab and a fixed-colour box. `setColorAt` is never called on it, so `instanceColor` stays null
  // and the material draws the geometry's own baked PALETTE.truckBox untouched.
  const boxGeometry = truckBoxGeometry();
  const truckBoxMesh = neverCull(
    // A cargo box is a painted panel too, but a flatter, duller one than a cab: less coat, less curve.
    new THREE.InstancedMesh(boxGeometry, propMaterial({
      gloss: { geometry: boxGeometry, floor: SILL_Y, amount: 0.55 },
    }), MAX_AMBIENT),
  );
  truckBoxMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  truckBoxMesh.castShadow = true;
  truckBoxMesh.receiveShadow = true;
  truckBoxMesh.name = 'truckBoxes';
  truckBoxMesh.count = trucks.length;

  // The bumpers, out of the body geometry and into a pair of instanced meshes of their own: two
  // instances per vehicle, nose then tail, at the stride the steered wheels use. Merged into the
  // body they cost nothing, but they also cannot leave it — and a car the taxi has hit hangs one
  // off a corner (game/cardamage.js, through `car.wear`), which has to take the bar away from the
  // end it came off or the car wears two. Two more draw calls for the fleet; the matrices are two
  // multiplies a car, composed through the body matrix like the wheels so they ride the bob.
  // Unpainted: chrome on every car, so `instanceColor` is never made.
  const bumperGeometryFor = (width) => setFinish(bakeColor(
    new THREE.BoxGeometry(BUMPER_D, BUMPER_H, bumperLength(width)), color('bumperChrome')), FINISH.METAL);
  const bumperInstances = (width, name) => {
    const geometry = bumperGeometryFor(width);
    const inst = neverCull(new THREE.InstancedMesh(
      geometry, propMaterial({ gloss: { geometry } }), MAX_AMBIENT * 2,
    ));
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.name = name;
    return inst;
  };
  const bumperMesh = bumperInstances(CAR_W, 'carBumpers');
  bumperMesh.count = ambient.length * 2;
  const truckBumperMesh = bumperInstances(TRUCK_W, 'truckBumpers');
  truckBumperMesh.count = trucks.length * 2;
  const BUMPER_ENDS = [1, -1];

  // Brake lights and turn signals: three more instanced meshes per vehicle class, none of them
  // painted — see the note by lightPodGeometry() for why on/off is a matrix write (a scale, or
  // ZERO_MATRIX) rather than a colour change. No shadow: a couple of pixels of lamp casts nothing
  // worth the pass.
  //
  // **`LIGHT_PODS` instances per vehicle, not one**, indexed the same way the steered wheels are
  // (`instanceIndex * front.length + w`). The pod geometry is centred on its own origin and its
  // anchor rides the matrix, so the level scales each pod about *itself*; a pair merged into one
  // geometry could only be scaled about the car's origin, and a dimming lamp would walk up the
  // body toward it. See lightPodGeometry() for what that measured.
  const lightMeshes = [];
  // `bloomKind` rides on the mesh rather than being remembered by whoever marks it. `main.js` hands
  // every one of these to the bloom in a single loop, so a kind stated at the call site there would
  // have to be a second list to keep in step — and the one that went wrong is exactly this: a
  // cruiser's bar blooms at `siren` (4.2) and a brake pod at `pod` (3.4), and a cop car's bar
  // marked with the rest of the pods came out dimmer than the cruiser parked next to it for no
  // reason on screen. See BLOOM_INTENSITY in game/bloom.js.
  const lightMesh = (name, material, anchors, vehicles,
    geometry = lightPodGeometry, bloomKind = 'pod') => {
    const inst = neverCull(new THREE.InstancedMesh(
      geometry(), material(), MAX_AMBIENT * LIGHT_PODS,
    ));
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.name = name;
    inst.count = vehicles.length * LIGHT_PODS;
    inst.userData.podAnchors = anchors;
    inst.userData.bloomKind = bloomKind;
    lightMeshes.push(inst);
    return inst;
  };

  const brakeMesh = lightMesh(
    'carBrakeLights', brakeLightMaterial, brakeLightAnchors(CAR_LEN, CAR_W), ambient);
  const turnLeftMesh = lightMesh(
    'carTurnSignalsLeft', turnSignalMaterial, turnSignalAnchors(CAR_LEN, CAR_W, -1), ambient);
  const turnRightMesh = lightMesh(
    'carTurnSignalsRight', turnSignalMaterial, turnSignalAnchors(CAR_LEN, CAR_W, 1), ambient);
  const truckBrakeMesh = lightMesh(
    'truckBrakeLights', brakeLightMaterial, brakeLightAnchors(TRUCK_LEN, TRUCK_W), trucks);
  const truckTurnLeftMesh = lightMesh(
    'truckTurnSignalsLeft', turnSignalMaterial, turnSignalAnchors(TRUCK_LEN, TRUCK_W, -1), trucks);
  const truckTurnRightMesh = lightMesh(
    'truckTurnSignalsRight', turnSignalMaterial, turnSignalAnchors(TRUCK_LEN, TRUCK_W, 1), trucks);
  // The front indicator is narrower than the rear (`turnSignalShapes` in geometry/lights.js), and
  // both come off one geometry, so the shape rides the pod's scale with its level.
  for (const inst of [turnLeftMesh, turnRightMesh, truckTurnLeftMesh, truckTurnRightMesh]) {
    inst.userData.podShapes = turnSignalShapes();
  }
  for (const inst of [brakeMesh, truckBrakeMesh]) inst.userData.podShapes = brakeLightShapes();
  // Headlights (Rain Mode). Lamps like the rest, so they are in `lightMeshes` and the bloom; their
  // count is synced to the brake pods' once a frame rather than at every site that resizes the fleet.
  const headMesh = lightMesh('carHeadlights', headlightMaterial,
    headlightAnchors(CAR_LEN, CAR_W), ambient, headlightGeometry);
  const truckHeadMesh = lightMesh('truckHeadlights', headlightMaterial,
    headlightAnchors(TRUCK_LEN, TRUCK_W), trucks, headlightGeometry);
  const coneMeshes = [];
  // ...and the cone of light each lamp throws (`coneGeometry` in geometry/lights.js). Written
  // *through* the body matrix like a pod, so it leaves the lamp wherever the lamp is; kept out of
  // `lightMeshes`, so out of the bloom, which would turn a haze into a blob.
  const coneMesh_ = (name, anchors, vehicles) => {
    const inst = neverCull(new THREE.InstancedMesh(coneGeometry(), coneMaterial(), MAX_AMBIENT * LIGHT_PODS));
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.name = name;
    inst.count = vehicles.length * LIGHT_PODS;
    inst.renderOrder = 1;
    inst.userData.podAnchors = anchors;
    inst.userData.podQuats = anchors.map((a) => coneQuat(a.z));
    coneMeshes.push(inst);
    return inst;
  };
  const coneMesh = coneMesh_('carHeadlightCones', headlightAnchors(CAR_LEN, CAR_W), ambient);
  const truckConeMesh = coneMesh_('truckHeadlightCones', headlightAnchors(TRUCK_LEN, TRUCK_W), trucks);

  // The siren bar a cop car wears while a bank robbery is running — two more of exactly the same
  // thing, one mesh per colour and one lamp per mesh (red left, blue right), so the strobe is one
  // side lighting as the other collapses back to its painted lens. Cars
  // only: the robbery never paints a box truck, because a police box truck is not a thing and the
  // bar's anchor is measured off `CABIN_TOP`, which is a car's roof.
  //
  // Sized for every ambient slot like the rest of them, and drawn to `ambient.length` — an unlit
  // bar is a zero-scale matrix in a buffer that is already there, so the cost of a fleet that is
  // mostly *not* police is a matrix write per car per frame and nothing on screen.
  const roundSirenPod = () => sirenPodGeometry({ round: true });
  const sirenRedMesh = lightMesh(
    'carSirenRed', sirenRedMaterial, [sirenRedAnchor(CABIN_X, CABIN_TOP)], ambient,
    roundSirenPod, 'siren');
  const sirenBlueMesh = lightMesh(
    'carSirenBlue', sirenBlueMaterial, [sirenBlueAnchor(CABIN_X, CABIN_TOP)], ambient,
    roundSirenPod, 'siren');
  // One lamp in a stride of `LIGHT_PODS`, so the second slot of every car is never written — and an
  // InstancedMesh starts at the identity, which would park a lit pod at the world origin. Zeroed
  // once here; nothing writes those slots afterwards except the wreck, which writes zero too.
  {
    const collapsed = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const siren of [sirenRedMesh, sirenBlueMesh]) {
      for (let i = 0; i < MAX_AMBIENT * LIGHT_PODS; i++) siren.setMatrixAt(i, collapsed);
    }
  }
  // ...and the bar as it stands unlit — the housing and its two painted lenses — which is **not** a
  // lamp and so is not in `lightMeshes`: it is drawn by `police` rather than by `siren`, so it
  // stays on the roof for the whole stand-down, when the pods have gone dark. Without it a cop
  // driving away from a finished robbery was an ordinary car — see sirenBaseGeometry(). One per
  // car, scaled to zero on everything that is not police. The scale is only ever 0 or 1, so the
  // base keeps its offsets in its vertices and its anchor is the roof.
  const sirenHousingMesh = neverCull(new THREE.InstancedMesh(
    sirenBaseGeometry(), propMaterial(), MAX_AMBIENT,
  ));
  sirenHousingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  sirenHousingMesh.castShadow = true;
  sirenHousingMesh.receiveShadow = true;
  sirenHousingMesh.name = 'carSirenHousing';
  sirenHousingMesh.count = ambient.length;
  const SIREN_HOUSING_AT = sirenBaseAnchor(CABIN_X, CABIN_TOP);
  sirenHousingMesh.userData.anchor = SIREN_HOUSING_AT;
  // The white cab, on exactly the same switch. Car-local, so its matrix is the body's own.
  const policeCabMesh = neverCull(new THREE.InstancedMesh(
    policeCabGeometry(), propMaterial({ gloss: { geometry: bodyGeometry, floor: SILL_Y } }), MAX_AMBIENT,
  ));
  policeCabMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  policeCabMesh.castShadow = true;
  policeCabMesh.receiveShadow = true;
  policeCabMesh.name = 'carPoliceCab';
  policeCabMesh.count = ambient.length;

  // The rare classics (CLASSIC_MODELS): a body mesh each, in the same index space as `mesh`. A car
  // is drawn by exactly one of the three and the other two hold a zero matrix at its index, so
  // everything else hung off a car — the steered wheels, bumpers, lamps, the siren bar — is shared
  // and needs to know nothing about which body it is on. A whole mesh per model rather than a
  // shape switch inside one, because an InstancedMesh has one geometry; it costs a draw call per
  // model per pass, over a couple of dozen zero-scale instances.
  //
  // Every slot starts collapsed: an InstancedMesh's matrices default to the identity, which would
  // stand a camper at the origin in every slot no classic has written to.
  const classicMeshes = {};
  const collapsed = new THREE.Matrix4().makeScale(0, 0, 0);
  const white = new THREE.Color(1, 1, 1);
  for (const [model, build] of [['convertible', convertibleGeometry], ['westfalia', westfaliaGeometry]]) {
    const geometry = build(CAR_LEN, CAR_W);
    const classic = neverCull(new THREE.InstancedMesh(
      // Smooth for the wheels and the curl of the Westfalia's skis; every other face has a flat normal of its own.
      geometry, propMaterial({ gloss: { geometry, floor: SILL_Y }, smooth: SMOOTH || model === 'westfalia' }), MAX_AMBIENT,
    ));
    classic.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    classic.castShadow = true;
    classic.receiveShadow = true;
    classic.name = model === 'westfalia' ? 'carWestfalia' : 'carConvertible';
    classic.count = ambient.length;
    for (let i = 0; i < MAX_AMBIENT; i++) {
      classic.setMatrixAt(i, collapsed);
      // Seeded so `instanceColor` exists before the first compile (see game/carghosts.js).
      classic.setColorAt(i, white);
    }
    classicMeshes[model] = classic;
  }
  // The police car (geometry/copcar.js), on the same terms: a body of its own in the same index
  // space, drawn for a car while it is `police`. Its colours are baked, so its instance colour is
  // white, and it brings its own steered wheels and its own bumpers. Under `?copcar=classic` there
  // is none, and a cop is the ordinary car in blue under `policeCabMesh` again.
  //
  // **Its count is not the fleet's.** It is a few thousand triangles where a sedan is under one,
  // and an instanced mesh runs every instance through the vertex shader, collapsed or not. So the
  // pair is drawn to `ambient.length` only on a frame some instance of it is live, and to zero
  // otherwise, which is most of a run: see `copLive`.
  let copMesh = null;
  let copWheelMesh = null;
  if (!COP_CLASSIC) {
    const geometry = copCarGeometry();
    copMesh = neverCull(new THREE.InstancedMesh(
      geometry, propMaterial({ smooth: true, gloss: copCarGloss() }), MAX_AMBIENT));
    copMesh.name = 'carPolice';
    const wheel = copWheelGeometry();
    copWheelMesh = neverCull(new THREE.InstancedMesh(
      wheel, propMaterial({ smooth: true, gloss: { geometry: wheel } }), MAX_AMBIENT * FRONT.length));
    copWheelMesh.name = 'carPoliceWheels';
    for (const inst of [copMesh, copWheelMesh]) {
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.castShadow = true;
      inst.receiveShadow = true;
      for (let i = 0; i < inst.instanceMatrix.count; i++) inst.setMatrixAt(i, collapsed);
    }
    for (let i = 0; i < MAX_AMBIENT; i++) copMesh.setColorAt(i, white);
    copMesh.count = 0;
    copWheelMesh.count = 0;
    classicMeshes.police = copMesh;
    // The ghost outline masks a car's wheels from the mesh that draws them (game/carghosts.js).
    copMesh.userData.wheels = copWheelMesh;
  }
  /** Whether any cop car was drawn as an instance this frame. Set by `writeAmbient`. */
  let copLive = false;
  const classicList = Object.values(classicMeshes);
  // The convertible's interior and driver: untinted, so a mesh of their own rather than part of a
  // body the fleet paints (see convertibleInteriorGeometry). Rides the convertible's matrix and is collapsed
  // everywhere else, on the same terms as the bodies.
  const interiorMesh = neverCull(new THREE.InstancedMesh(
    convertibleInteriorGeometry(CAR_LEN, CAR_W), propMaterial(), MAX_AMBIENT,
  ));
  interiorMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  interiorMesh.castShadow = true;
  interiorMesh.receiveShadow = true;
  interiorMesh.name = 'carConvertibleInterior';
  interiorMesh.count = ambient.length;
  for (let i = 0; i < MAX_AMBIENT; i++) interiorMesh.setMatrixAt(i, collapsed);
  // Every mesh the classics add, for anything that has to treat them all alike (counts, the
  // per-frame upload, and main.js's occluder, outline and hide lists).
  const classicDrawn = [...classicList, interiorMesh, ...(copWheelMesh ? [copWheelMesh] : [])];
  // Which body of its own a car is drawn with, or null for the ordinary one. A cop is always the
  // police car, whatever classic it was drawn as, and a truck is always a truck.
  const modelOf = (car) => (car.isTruck ? null : car.police ? (copMesh ? 'police' : null) : car.model ?? null);
  /** The mesh that draws this car's steered front wheels. */
  const wheelMeshFor = (car) => (car.isTruck ? truckWheelMesh : modelOf(car) === 'police' ? copWheelMesh : wheelMesh);
  /** The instanced mesh that draws this car's body this frame. */
  const bodyMeshFor = (car) => (car.isTruck ? truckMesh : classicMeshes[modelOf(car)] ?? mesh);

  const tint = new THREE.Color();
  // A cop car is an ordinary car wearing `policeBody` instead of its own draw from `PALETTE.carBody`
  // — the same white the cruiser is built in, so the two read as the same force; the cab's blue is
  // `policeCabMesh`, laid over the top. Its `colorIndex` is
  // left alone, so a cop car still carries the ordinary draw it would have had — which costs
  // nothing and means a cop is never the only car in the city with no colour of its own.
  // ...unless it is running scared (game/spook.js), when the whole car is ghost purple.
  const bodyColor = (car) => (car.police ? PALETTE[car.scared ? 'copSpooked' : 'policeBody'] : PALETTE.carBody[car.colorIndex]);
  // The Westfalia's two-tone is baked, so its instance colour is white — and so are its front
  // wheels', to match the rear pair baked into the same untinted body. Every body mesh gets the
  // car's colour at its index, drawn or not, so a slot is right whichever body it next wears.
  // The police car's is baked too, and it goes ghost purple with the rest when it is running scared.
  const tintOf = (car) => (modelOf(car) === 'westfalia' || (modelOf(car) === 'police' && !car.scared)
    ? white : bodyColor(car));
  const paint = (car, index) => {
    tint.set(tintOf(car));
    mesh.setColorAt(index, tint);
    for (const classic of classicList) classic.setColorAt(index, tint);
    // Tinted with the body it belongs to, not left neutral. The tyre is baked dark and the
    // instance colour multiplies on top, so a front wheel that skipped this would sit a shade
    // off its own rear wheel on every car in the city.
    for (let w = 0; w < FRONT.length; w++) wheelMesh.setColorAt(index * FRONT.length + w, tint);
  };
  // Same PALETTE.carBody as an ordinary car, and the same index — a truck's cab wears whatever
  // livery its colorIndex would have painted a car in. Only the cab and its wheels: the cargo box
  // (truckBoxMesh) is never touched here, see the note where that mesh is constructed above.
  const paintTruck = (car, index) => {
    tint.set(bodyColor(car));
    truckMesh.setColorAt(index, tint);
    for (let w = 0; w < TRUCK_FRONT.length; w++) {
      truckWheelMesh.setColorAt(index * TRUCK_FRONT.length + w, tint);
    }
  };
  ambient.forEach(paint);
  trucks.forEach(paintTruck);

  /**
   * Grow the ambient traffic toward `n` total vehicles, taxi included.
   *
   * It only ever grows. Arcade's shifts, which take ordinary cars off the road for the cops and
   * robo-taxis they bring, go through `fitCarCount` below.
   *
   * Adds at most one car per call and gives up quietly when the draw can't find a legal spot, so
   * a saturated network just tries again on the next frame rather than looping.
   */
  function setCarCount(n) {
    const want = Math.max(cars.length, Math.min(MAX_CARS, Math.round(n)));
    if (cars.length < want) addCar();
  }

  /**
   * Take the *ordinary* traffic toward `n`, taxi included and police and guests left out, one car a
   * call: up the way `setCarCount` goes, and down by retiring the car furthest from the taxi.
   */
  function fitCarCount(n) {
    let have = 0;
    for (const car of cars) if (!car.police && !car.guest) have += 1;
    const want = Math.max(1, Math.min(MAX_CARS, Math.round(n)));
    if (have < want) addCar();
    else if (have > want) retireCar();
  }

  /**
   * Take one ordinary car off the road, out of sight: SPAWN_CLEARANCE from the taxi, the distance
   * cars arrive at. Only one that is plainly driving down a lane, so nothing a game module has in
   * hand (staged at the drive-through, wrecked, routed, mid-pass) goes from under it. Never a truck:
   * the flatbed is one. False when none qualifies, and the caller asks again next frame.
   *
   * The hole it leaves in the instance buffer is filled by the last ordinary car and that car's slot
   * by the last cop, which keeps the police a contiguous block at the tail; `policeCars` turns with
   * them, the other way round from `addCar`. Each slot is collapsed as it is vacated: a live car is
   * written again this frame, and a wrecked one is drawn by its shell and never is, so moved in on top
   * of somebody else's matrices it would leave a parked ghost of them there for the rest of the run.
   */
  function retireCar() {
    let car = null;
    let far = SPAWN_CLEARANCE;
    const end = ambient.length - policeCars.length;
    for (let k = 0; k < end; k++) {
      const c = ambient[k];
      if (c.state !== 'drive' || c.crashed || c.staged || c.flat || c.skin || c.passing || c.knock || c.route?.length) continue;
      const d = Math.hypot(c.x - taxi.x, c.z - taxi.z);
      if (d > far) { far = d; car = c; }
    }
    if (!car) return false;
    const fill = (from, to) => {
      if (from === to) return;
      const moved = ambient[from];
      ambient[to] = moved;
      moved.instanceIndex = to;
      paint(moved, to);
    };
    const last = ambient[end - 1];
    collapseInstances(car);
    if (last !== car) collapseInstances(last);
    fill(end - 1, car.instanceIndex);
    if (policeCars.length) {
      fill(ambient.length - 1, end - 1);
      policeCars.unshift(policeCars.pop());
    }
    ambient.pop();
    car.instanceIndex = -1;
    cars.splice(cars.indexOf(car), 1);
    countPolice();
    return true;
  }

  function addCar() {
    const before = cars.length;
    spawnCars(rng, 1, cars, ({ lane, s }) => {
      // A closed lane has no traffic *because* nothing turns into it, and a car materialising
      // inside one would be the one vehicle in the city that had to drive out through a barricade.
      if (closedLanes.has(lane.id)) return false;
      const at = lane.path.at(s);
      return Math.hypot(at.x - taxi.x, at.z - taxi.z) >= SPAWN_CLEARANCE;
    }, 0, classicChance);
    if (cars.length === before) return;

    const car = cars[cars.length - 1];
    if (car.isTruck) {
      car.instanceIndex = trucks.length;
      trucks.push(car);
      paintTruck(car, car.instanceIndex);
      if (truckMesh.instanceColor) truckMesh.instanceColor.needsUpdate = true;
      if (truckWheelMesh.instanceColor) truckWheelMesh.instanceColor.needsUpdate = true;
      truckMesh.count = trucks.length;
      truckWheelMesh.count = trucks.length * TRUCK_FRONT.length;
      truckBoxMesh.count = trucks.length;
      truckBumperMesh.count = trucks.length * 2;
      truckBrakeMesh.count = trucks.length * LIGHT_PODS;
      truckTurnLeftMesh.count = trucks.length * LIGHT_PODS;
      truckTurnRightMesh.count = trucks.length * LIGHT_PODS;
    } else {
      // The police live at the **tail** of `ambient` so that taking them off again is a count
      // decrement rather than surgery on the middle of an instance buffer (see the cop-car section
      // below). A density car appended behind them would break that, and be stranded above
      // `mesh.count` the moment they left — still in `cars`, still driving, no longer drawn.
      //
      // This used to answer that by not growing the fleet while any police were out, which was
      // cheap while a robbery was the only thing that brought any: once a run. The patrol cruiser
      // is on the road for a good part of every run now (game/patrol.js), so the density ramp
      // would have skipped its step on a delivery about half the time. Instead the new car takes
      // the police block's first slot and the cop that was in it moves to the end — the block stays
      // contiguous, and `policeCars` is rotated to keep naming it in the same order.
      const first = ambient.length - policeCars.length;
      if (policeCars.length) {
        const cop = policeCars.shift();
        policeCars.push(cop);
        cop.instanceIndex = ambient.length;
        ambient.push(cop);
        paint(cop, cop.instanceIndex);
        car.instanceIndex = first;
        ambient[first] = car;
      } else {
        car.instanceIndex = ambient.length;
        ambient.push(car);
      }
      paint(car, car.instanceIndex);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      for (const classic of classicList) classic.instanceColor.needsUpdate = true;
      if (wheelMesh.instanceColor) wheelMesh.instanceColor.needsUpdate = true;
      mesh.count = ambient.length;
      wheelMesh.count = ambient.length * FRONT.length;
      brakeMesh.count = ambient.length * LIGHT_PODS;
      turnLeftMesh.count = ambient.length * LIGHT_PODS;
      turnRightMesh.count = ambient.length * LIGHT_PODS;
      sirenRedMesh.count = ambient.length * LIGHT_PODS;
      sirenBlueMesh.count = ambient.length * LIGHT_PODS;
      sirenHousingMesh.count = ambient.length;
      policeCabMesh.count = ambient.length;
      for (const classic of classicDrawn) classic.count = ambient.length;
      bumperMesh.count = ambient.length * 2;
    }
  }

  // --- Cop cars -------------------------------------------------------------
  //
  // The bank robbery (game/robbery.js) asks for police on the streets while it runs. They are
  // ordinary cars in every respect that matters — they queue, indicate, stop at reds, yield and
  // can be crashed into — carrying police paint, a bar on the roof, a lifted cruise ceiling and a
  // route (see CHASE_SPEED).
  //
  // **They are spawned and despawned, not repainted**, and that is the second version of this.
  // The first took the ambient cars nearest the taxi and turned them blue for the length of the
  // event, which is cheap, needs no buffer headroom, and reads *wrong*: a car the player has been
  // following for half a block becomes a police car in front of them, and a police car that has
  // fallen behind turns back into a hatchback. Nothing in the world should change species. Reported
  // exactly that way — "one moment it's a normal car, the next it's a cop!" — and there is no
  // version of the repaint that fixes it, because the repaint *is* the bug.
  //
  // So a robbery brings its own cars. They enter from off screen (`enterPolice`), drive the event,
  // and are taken off the road again at the end.
  //
  // **They live at the tail of `ambient`, which is what makes taking them off cheap.** Removing a
  // car out of the *middle* of an instance buffer takes surgery (`retireCar`): the hole has to be
  // filled and whatever fills it repainted. At the tail
  // there is no index after it: the count comes down, the matrices beyond it are never read, and
  // nothing else moves. Keeping them contiguous is why `setCarCount` slots a new density car in at
  // the head of the police block rather than behind it.
  const policeCars = [];

  // Junctions closed to traffic by the game layer, as `"i,j"` keys — see `sealedFor` in `update`.
  const sealed = new Set();

  /**
   * Where a cop car may come onto the map.
   *
   * Two conditions, and they pull against each other. It has to be **far enough from the taxi that
   * the player does not watch it appear** — `SPAWN_CLEARANCE` is the 50 units this file already
   * uses for exactly that, about two and a half blocks, which is a little beyond the frame at play
   * zoom. And it should be **near the bank**, because that is where the event is and a police
   * response arriving from the far side of the city is a police response nobody sees.
   *
   * Those cannot both be fully satisfied, and it is worth being plain about why rather than
   * quietly picking one: the taxi *is* at the bank when a robbery starts. "Within two blocks of
   * the bank" is 40 units and "off screen" is 50, so the two sets do not intersect on the frame
   * the event fires. What this does is take the off-screen constraint as hard — a car appearing
   * out of nothing in frame is the one failure that has no defence — and then minimise distance to
   * the bank subject to it. In practice the police come in on the ring of streets just outside the
   * view, which is the nearest thing the camera allows to arriving from around the corner.
   *
   * `ENTRY_SPREAD` keeps them from stacking up on one street: each successive car is pushed to a
   * lane at least this far from the ones already placed, so a response of four arrives spread over
   * a couple of blocks rather than as a convoy down one road.
   */
  const ENTRY_SPREAD = PITCH;

  /**
   * Put `n` cop cars onto the map, entering from off screen near `near`.
   *
   * Answers how many actually made it. `spawnCars` gives up quietly when a draw cannot find a
   * legal spot, which on a saturated or heavily closed network is a real outcome — the caller
   * re-asks on a later frame rather than looping here.
   */
  function enterPolice(n, near = taxi, { behind = false } = {}) {
    let added = 0;
    // Where "behind" is, if the caller asked for it: the reverse of the taxi's own heading. A cop
    // brought in behind the player comes into frame in the mirror on the straight they are already
    // driving, which is what a pursuit looks like from the car in front; one brought in on a ring
    // around them is as likely to appear off to the side, where it reads as another cop car
    // existing rather than as a cop car chasing.
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    for (let k = 0; k < n; k++) {
      if (ambient.length >= MAX_AMBIENT) break;
      const before = cars.length;
      // Ranked rather than filtered: every acceptable lane is legal, and among the legal ones the
      // nearest to `near` wins. `spawnCars` takes the first lane its draw accepts, so the ranking
      // is expressed as a set of conditions that relax with each pass — start by asking for the
      // best lane available and give up one requirement at a time until something is found.
      // Twelve passes reaches right across the map, so this cannot fail for want of asking.
      for (let ring = 0; ring < 12 && cars.length === before; ring++) {
        const reach = PITCH + ring * PITCH * 0.5;
        spawnCars(rng, 1, cars, ({ lane, s }) => {
          if (closedLanes.has(lane.id)) return false;
          const at = lane.path.at(s);
          // Hard: never in frame.
          if (Math.hypot(at.x - taxi.x, at.z - taxi.z) < SPAWN_CLEARANCE) return false;
          // Behind the player, while that is still being asked for. Dropped after four passes:
          // a re-entry that cannot be placed behind is better placed *somewhere* than not at all,
          // and on a taxi that has just turned a corner the road behind it may be the river.
          if (behind && ring < 4
            && (at.x - taxi.x) * fx + (at.z - taxi.z) * fz > 0) return false;
          // Soft: as near `near` as this pass allows.
          if (Math.hypot(at.x - near.x, at.z - near.z) > reach) return false;
          // Spread: not on top of a cop already placed. Dropped once the search is wide enough
          // that it is competing with finding a lane at all.
          return ring >= 6
            || policeCars.every((cop) => Math.hypot(cop.x - at.x, cop.z - at.z) >= ENTRY_SPREAD);
        });
      }
      if (cars.length === before) break;
      enlist(cars[cars.length - 1]);
      added += 1;
    }

    if (added) countPolice();
    return added;
  }

  /**
   * Make a freshly built car a cop and put it on the end of the instance buffer.
   */
  function enlist(car) {
    // A cop is never a truck. `spawnCars` rolls `isTruck` off the `truckChance` it is handed and
    // this call passes none, so this is belt and braces — but the bar's anchor is measured off
    // a car's roof and a police box truck is not a thing.
    car.isTruck = false;
    car.police = true;
    car.siren = true;
    car.chase = 1;
    // Put it where it actually is, now, rather than leaving it at the origin until the first
    // physics tick writes a position. `spawnCars` builds a car at `x: 0, z: 0` because every
    // other caller either runs a warm-up or spawns before the first frame — this one spawns
    // *mid-run*, so an unplaced car is a cop car drawn at the middle of the map for one frame,
    // and anything measuring where it arrived (the probe's off-screen check, the wash in
    // game/coplights.js) reads the origin instead of the street.
    const at = car.lane.path.at(car.s);
    car.x = at.x;
    car.z = at.z;
    car.yaw = dirYaw(car.d);
    car.prevSteerYaw = car.yaw;
    car.instanceIndex = ambient.length;
    ambient.push(car);
    policeCars.push(car);
    paint(car, car.instanceIndex);
  }

  /** Repaint a cop as frightened, or back in its livery — game/spook.js. */
  function scareCop(car, on) {
    if (car.scared === on || ambient[car.instanceIndex] !== car) return;
    car.scared = on;
    paint(car, car.instanceIndex);
    mesh.instanceColor.needsUpdate = true;
    for (const classic of classicList) classic.instanceColor.needsUpdate = true;
    if (wheelMesh.instanceColor) wheelMesh.instanceColor.needsUpdate = true;
  }

  function countPolice() {
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const classic of classicList) classic.instanceColor.needsUpdate = true;
    if (wheelMesh.instanceColor) wheelMesh.instanceColor.needsUpdate = true;
    mesh.count = ambient.length;
    wheelMesh.count = ambient.length * FRONT.length;
    brakeMesh.count = ambient.length * LIGHT_PODS;
    turnLeftMesh.count = ambient.length * LIGHT_PODS;
    turnRightMesh.count = ambient.length * LIGHT_PODS;
    sirenRedMesh.count = ambient.length * LIGHT_PODS;
    sirenBlueMesh.count = ambient.length * LIGHT_PODS;
    sirenHousingMesh.count = ambient.length;
    policeCabMesh.count = ambient.length;
    for (const classic of classicDrawn) classic.count = ambient.length;
    bumperMesh.count = ambient.length * 2;
  }


  /**
   * Take one cop car off the road.
   *
   * Only ever the **last** one in `ambient`, for the reason in the section note above: anything
   * else is a hole in the middle of an instance buffer. The caller picks which cop to retire by
   * swapping it to the tail of `policeCars` first — see `recyclePolice` in game/robbery.js — which
   * is safe because the police are a contiguous block at the end and shuffling within it only ever
   * moves police indices.
   */
  function leavePolice(car) {
    const tail = ambient[ambient.length - 1];
    if (!car || car !== tail || !car.police) return false;
    ambient.pop();
    const at = cars.indexOf(car);
    if (at !== -1) cars.splice(at, 1);
    const cop = policeCars.indexOf(car);
    if (cop !== -1) policeCars.splice(cop, 1);
    // Belt and braces for anything still holding the object: a retired cop is not in `cars`, so
    // nothing drives it, but `sim/collisions.js` and the effects walk their own lists.
    car.police = false;
    car.siren = false;
    car.chase = 0;
    car.spooked = car.scared = car.beaten = false;
    car.pursuit = 0;
    car.ram = false;
    car.skin = null;
    car.patrol = false;
    if (car.route?.length) car.route.length = 0;
    countPolice();
    return true;
  }

  /**
   * Exchange two cars' places in `ambient`, instance indices and all.
   *
   * The one operation that makes `leavePolice`'s tail rule usable: the caller cannot choose *which*
   * cop leaves without being able to move one to the end first. Both cars are repainted at their
   * new indices, so the swap is invisible — the colour follows the car rather than the slot.
   *
   * Safe only between two cop cars, which is all it is used for. The police are a contiguous block
   * at the end of `ambient`, so exchanging two of them moves police indices past each other and
   * touches nothing an ordinary car owns; a swap that reached an ambient car would tear a hole in
   * the density ramp's own ordering instead.
   */
  function swapAmbient(a, b) {
    if (!a || !b || a === b || !a.police || !b.police) return false;
    const ia = a.instanceIndex;
    const ib = b.instanceIndex;
    if (ambient[ia] !== a || ambient[ib] !== b) return false;
    ambient[ia] = b;
    ambient[ib] = a;
    a.instanceIndex = ib;
    b.instanceIndex = ia;
    paint(a, ib);
    paint(b, ia);
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    for (const classic of classicList) classic.instanceColor.needsUpdate = true;
    if (wheelMesh.instanceColor) wheelMesh.instanceColor.needsUpdate = true;
    return true;
  }

  /**
   * Take *this* cop off the road, wherever it sits in the fleet: swapped to the tail, then retired.
   * The two steps every caller was spelling out — the robbery's recycling and stand-down, the
   * patrol's drive-off — once both of them could have cars in the fleet at the same time.
   */
  function retirePolice(car) {
    const at = policeCars.indexOf(car);
    if (at === -1) return false;
    const last = policeCars.length - 1;
    if (at !== last) {
      const tail = policeCars[last];
      policeCars[last] = car;
      policeCars[at] = tail;
      swapAmbient(car, tail);
    }
    return leavePolice(car);
  }

  /** Every cop car off the road at once — the end of an event. */
  function clearPolice() {
    // Backwards, so each one is the tail as it goes.
    for (let k = policeCars.length - 1; k >= 0; k--) leavePolice(policeCars[k]);
    policeCars.length = 0;
  }

  // --- Guests -----------------------------------------------------------------
  //
  // A vehicle a game module brings onto the road for an event and takes off again — the fire truck
  // (game/fire.js). It is a car in `cars` like any other: it follows its lane, queues, stops at
  // reds, takes a route, can be bumped, and everything behind it queues behind it. What it does not
  // have is an **instance**. It is in neither `ambient` nor `trucks`, so it never takes a slot in a
  // buffer, never touches the density ramp's ordering or the police block at the tail, and leaving
  // is a splice out of `cars` rather than the tail dance `leavePolice` has to do. Its owner draws it
  // through `car.skin`, which the render pass calls in place of `writeAmbient`, and hands over its
  // own wreck through `car.guestWreck` if the taxi ever writes it off.
  //
  // Not police, on purpose: the robbery and the patrol share the cop fleet and both of them clear,
  // recycle and re-route everything in `policeCars` at the end of an event.

  /**
   * Bring one guest onto the map, off screen and as near `near` as that allows — `enterPolice`'s
   * placement, for one car outside the fleet. Answers the car, or null when no lane would take it
   * this frame (a saturated or heavily closed network); the caller asks again later.
   *
   * `accept(lane)` narrows the lanes it may come in on — game/fire.js hands it the lanes a few legs
   * upstream of where the engine is going, since the nearest lane in a straight line is as often
   * as not pointed the wrong way.
   */
  // `tries` draws each ring that many times over: `spawnCars` samples twelve random stretches of road
  // per car, which finds *somewhere* within a block easily and one of the four lanes into a given
  // junction almost never (robotaxi.js `spawnBeside`, which asks for exactly that).
  // `accept(lane, s)` sees the spot as well as the lane, and `clearance` stands in for
  // SPAWN_CLEARANCE when the caller is about to point the camera at the spawn anyway.
  function enterGuest(near, {
    isTruck = true, accept = null, rings = 12, minReach = 0, tries = 1, clearance = SPAWN_CLEARANCE,
  } = {}) {
    const before = cars.length;
    for (let n = 0; n < rings * tries && cars.length === before; n++) {
      const ring = Math.floor(n / tries);
      const reach = PITCH + ring * PITCH * 0.5;
      spawnCars(rng, 1, cars, ({ lane, s }) => {
        if (closedLanes.has(lane.id)) return false;
        if (accept && !accept(lane, s)) return false;
        const at = lane.path.at(s);
        if (Math.hypot(at.x - taxi.x, at.z - taxi.z) < clearance) return false;
        const d = Math.hypot(at.x - near.x, at.z - near.z);
        return d <= reach && d >= minReach;
      });
    }
    if (cars.length === before) return null;
    const car = cars[cars.length - 1];
    car.guest = true;
    car.isTruck = isTruck;
    if (isTruck) car.colorIndex = truckPaint(car.colorIndex);
    // Where it actually is, now — see `enlist` for what an unplaced mid-run spawn draws as.
    const at = car.lane.path.at(car.s);
    car.x = at.x;
    car.z = at.z;
    car.yaw = dirYaw(car.d);
    car.prevSteerYaw = car.yaw;
    return car;
  }

  // --- Skins and the crash replay's tape ------------------------------------------
  //
  // Every vehicle on screen is either an instance in one of the fleet's InstancedMeshes, which the
  // tape (game/replay.js) finds on its own by walking the scene, or a group of ordinary meshes
  // somebody else draws — the taxi, and every car wearing a `skin`. Those it cannot find: a group
  // looks like scenery from the outside. So it used to be handed them as a list in main.js, and
  // every skin added after the list was written was missing from it — the cruiser first (rammed,
  // it was absent from every cut of its own crash), then the racer and the fire engine, which
  // shipped with the same hole. On the impact frame `wreckShell` hides the live group and a wreck
  // copy takes over from t0, so a group the tape never saw is hidden for the whole approach of
  // every replay cut and pops in with the fireball: reported as "the race car appeared out of
  // nowhere during the explosion".
  //
  // So the list is this Set, and the only way to dress a car is `wearSkin`, which adds to it.
  // A root once seen stays: a wrecked or retired guest is exactly what the replay is about to show.
  const drawnRoots = new Set([taxiGroup]);
  let unrootedSkins = 0;

  /** Draw `car` with `draw(pos, quat, car)` into `root` in place of its instance. */
  function wearSkin(car, draw, root) {
    if (!root?.isObject3D) throw new Error('wearSkin: a skin needs the group it draws into');
    car.skin = draw;
    car.skinRoot = root;
    car.skinLamps = 0;
    drawnRoots.add(root);
  }

  /** Take a guest off the road. Answers whether it was on it. */
  function retireGuest(car) {
    const at = cars.indexOf(car);
    if (!car?.guest || at === -1) return false;
    cars.splice(at, 1);
    car.skin = null;
    car.skinRoot = null;
    car.guestWreck = null;
    car.guestMend = null;
    car.roadblock = 0;
    if (car.route?.length) car.route.length = 0;
    return true;
  }
  // With ?cars=1 there are no ambient vehicles at all, so setColorAt is never called and
  // instanceColor is still null.
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  for (const classic of classicList) classic.instanceColor.needsUpdate = true;
  if (wheelMesh.instanceColor) wheelMesh.instanceColor.needsUpdate = true;
  if (truckMesh.instanceColor) truckMesh.instanceColor.needsUpdate = true;
  if (truckWheelMesh.instanceColor) truckWheelMesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  // `classicDrawn`, not `classicList`: the convertible's interior and driver are a mesh of their own,
  // and adding only the bodies left every convertible an empty tub of paint — driving itself — from
  // the day the classics landed (#711) until it was reported off a phone (2026-11-06).
  for (const classic of classicDrawn) scene.add(classic);
  scene.add(wheelMesh);
  scene.add(truckMesh);
  scene.add(truckWheelMesh);
  scene.add(truckBoxMesh);
  scene.add(bumperMesh);
  scene.add(truckBumperMesh);
  scene.add(sirenHousingMesh);
  scene.add(policeCabMesh);
  // What the ink outlines as traffic. The lamps, the beams and the bars stay out of it: they are light.
  for (const part of [mesh, ...classicDrawn, wheelMesh, truckMesh, truckWheelMesh, truckBoxMesh, bumperMesh, truckBumperMesh]) inkAs(part, 'traffic');
  for (const part of [sirenHousingMesh, policeCabMesh]) inkAs(part, 'cop');
  for (const light of lightMeshes) scene.add(light);
  for (const cone of coneMeshes) scene.add(cone);

  // --- Stop bars ------------------------------------------------------------
  //
  // The signal lives on the road, not on a pole. Corner-mounted heads were unreadable from this
  // camera: one head served two opposing approaches, it sat nearer the block corner than the road
  // it governed, and nothing about it said which direction it applied to. A bar painted across
  // the lane you are driving, at the point you would stop, removes both ambiguities — there is
  // exactly one bar for your approach and it is directly in front of you.
  //
  // Placed just outside the crosswalk, so a car holding at the line sits behind the bar rather
  // than on top of it.
  // Measured back from where the lane ends, which is the junction boundary. The old form measured
  // from the junction *centre* and subtracted HALF_ROAD to get here. Nudged out from 2.05: at that
  // setback the bar's near edge landed inside a hair of the crosswalk's outer edge (5.65 from the
  // junction centre, per traffic.md) and the two read as touching.
  const BAR_SETBACK = 2.4;

  // A long pill rather than a plain rectangle: fully round the fore-aft edges by setting the
  // corner radius to half the bar's own thickness, so the straight run only ever happens along the
  // length. 0.63 is 0.7 cut 10% for a slimmer strip.
  const BAR_W = 0.63;
  const BAR_LEN = 3.6;
  const barGeo = bakeColor(
    new THREE.ShapeGeometry(roundedRectShape(BAR_W, BAR_LEN, BAR_W / 2), 12),
    new THREE.Color(1, 1, 1),
  );
  barGeo.rotateX(-Math.PI / 2);

  // One bar per signalised approach. `node.inbound` *is* "traffic can arrive this way" — a lane
  // exists only where a road does — so the map-edge and closed-segment guards the grid loop needed
  // are not ported, they are simply gone. A junction the network left unsignalised has no bars,
  // which is the visible half of that difference.
  //
  // **Nothing painted over the channel**, which is the same rule `ground.js` already applies to
  // the centreline dashes and the crosswalks (`isRiverGap` there) and is enforced here on the
  // bar's own z rather than on the lane's topology — the question is where the paint lands, and
  // that is a position.
  //
  // It bites exactly one span. A lane crossing the river is trimmed to the *crossing* road's
  // half-width at each end, so the bridge lane and the deck are the same segment, and a bar
  // `BAR_SETBACK` back from the lane's end sits 2.4 units **onto** the bridge. The two fixed
  // spans escape it twice over — they are on the ring, which is signal-free, and they arch, so a
  // flat quad at 0.05 would sink into the deck anyway — which leaves the drawbridge as the only
  // span in the city that can display a bar, wearing two of them 5.9 apart on a 10.7-unit deck.
  //
  // The second half is worse and is not a matter of taste: this mesh is baked once and only its
  // *colour* is touched per frame, so a bar on the leaf stayed lying at y = 0.05 over open water
  // for the whole lift, still cycling red and green with nothing underneath it.
  //
  // The bank roads are safe by construction and do not need a special case: a bar on one of them
  // sits at `lineZ(bank) ± laneOffset`, and the lane offset is smaller than the half-road that
  // defines the bank, so it can never reach the water.
  const banks = riverBanks();
  const overWater = (z) => banks !== null && z > banks.z0 && z < banks.z1;
  const bars = [];
  for (const node of net.nodes) {
    if (!node.signal) continue;
    for (const lane of node.inbound) {
      if (lane.degenerate) continue;
      const at = Math.max(0, lane.length - BAR_SETBACK);
      const point = lane.path.at(at);
      if (overWater(point.z)) continue;
      bars.push({ lane, x: point.x, z: point.z, yaw: yawOf(lane.path.tangentAt(at)) });
    }
  }

  const barMesh = new THREE.InstancedMesh(barGeo, propMaterial(), bars.length);
  barMesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  barMesh.name = 'stopBars';
  const barDummy = new THREE.Object3D();
  bars.forEach((bar, index) => {
    barDummy.position.set(bar.x, 0.05, bar.z);
    barDummy.rotation.set(0, bar.yaw, 0);
    barDummy.updateMatrix();
    barMesh.setMatrixAt(index, barDummy.matrix);
  });
  barMesh.instanceMatrix.needsUpdate = true;
  scene.add(barMesh);

  // `distance` is the honest throughput measure. Counting how many cars are moving at one
  // instant is far too noisy to tune signal timing against — it swings with whatever the
  // phase happens to be at the moment you sample it.
  const stats = {
    time: 0, violations: 0, minGap: Infinity, moving: 0, waiting: 0,
    distance: 0, routeDesync: 0, routeRefused: 0, passDetours: 0, launchDetours: 0, rightOnRed: 0, chaseOnRed: 0,
    uturns: 0,
  };

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const barrelQuat = new THREE.Quaternion();
  const barrelAxis = new THREE.Vector3(1, 0, 0);
  const flipAxis = new THREE.Vector3(0, 0, 1);
  const barrelUp = new THREE.Vector3();
  const barrelPivot = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  // The body's, which everything bolted to a car composes through (geometry/wheels.js `CAR_SCALE`).
  const carScl = new THREE.Vector3(CAR_SCALE, CAR_SCALE, CAR_SCALE);
  const euler = new THREE.Euler();
  const ZERO_SCALE = new THREE.Vector3(0, 0, 0);
  const headColor = new THREE.Color();
  // A light pod that is "off" this frame is written this matrix instead of the body's — same
  // trick as ZERO_SCALE above, just precomputed once since every hidden pod collapses to the same
  // thing regardless of where its car actually is.
  const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);

  /**
   * Take a wrecked car off the road and hand its bodywork to the game layer, which crumples it,
   * scorches it and leaves it lying there — see game/wreckage.js. Called for both cars in a crash.
   *
   * The taxi owns its own group — steered wheels and all — so that comes straight back. An ambient
   * car is spread across two InstancedMeshes (body, plus one instance per steered front wheel),
   * neither of which has anywhere to put a colour of its own: `instanceColor` is one attribute
   * shared across the whole fleet, and a wreck has to be repainted as it burns. It is copied out
   * into a standalone group wearing one tinted material instead, and every instance behind it
   * collapses to zero scale.
   */
  // What a revived car keeps of itself: which instance it is drawn by and what it looks like.
  const REVIVE_KEEP = new Set(['isTruck', 'colorIndex', 'model', 'phase', 'instanceIndex', 'police', 'isTaxi']);

  /**
   * Put every written-off ambient car back on the road — Play again on the same page (main.js
   * `rerun`). During a run only a car the monster wheels flattened comes back (`reviveCar`), so without
   * this each run would start with the last one's wrecks missing from the traffic. Each is re-dealt onto a lane the way
   * the city's own cars were (`spawnCars`, so it clears its neighbours), off the taxi by
   * SPAWN_CLEARANCE, and keeps its instance, paint and model. Police and guests are their owners'
   * to clear. Answers how many came back.
   */
  function reviveWrecks() {
    let revived = 0;
    for (const car of cars) {
      if (!car.crashed || car.isTaxi || car.police || car.guest) continue;
      if (reviveCar(car)) revived += 1;
    }
    return revived;
  }
  /** One of them, mid-run: a car the monster wheels flattened (game/rollover.js). False if there was no room for it. */
  function reviveCar(car, accept = null) {
    const before = cars.length;
    spawnCars(rng, 1, cars, ({ lane, s }) => {
      if (closedLanes.has(lane.id)) return false;
      const at = lane.path.at(s);
      if (accept && !accept(at)) return false;
      return Math.hypot(at.x - taxi.x, at.z - taxi.z) >= SPAWN_CLEARANCE;
    });
    if (cars.length === before) return false;
    const fresh = cars.pop();
    for (const key of Object.keys(fresh)) if (!REVIVE_KEEP.has(key)) car[key] = fresh[key];
    car.flat = false;
    const at = car.lane.path.at(car.s);
    car.x = at.x;
    car.z = at.z;
    car.yaw = dirYaw(car.d);
    car.prevSteerYaw = car.yaw;
    return true;
  }

  /**
   * Put the ordinary cars within `r` of a spot somewhere else in town, for a scene about to cut to it
   * (main.js `startRoboIntro`). Only behind a black: they are gone between two frames.
   */
  function clearAround(x, z, r) {
    for (const car of [...cars]) {
      if (car.isTaxi || car.guest || car.police || car.crashed || car.staged || car.flat || car.parked) continue;
      if (Math.hypot(car.x - x, car.z - z) > r) continue;
      for (let n = 0; n < 6 && !reviveCar(car, (at) => Math.hypot(at.x - x, at.z - z) > r + 15); n++);
    }
  }

  /** Whether a flat car can drive on from where it lies: true, false for not yet, or null for one taken off the road (game/rollover.js). */
  function flatHasRoom(car) {
    if (!cars.includes(car)) return null;
    return !cars.some((o) => o !== car && !o.crashed && !o.staged && !o.isTaxi && Math.hypot(o.x - car.x, o.z - car.z) < CAR_LEN * 0.9);
  }
  /** ...and off it goes, from a standstill. */
  function unflatten(car) {
    Object.assign(car, { flat: false, crashed: false, v: 0, stun: 0.25, knock: null, prevSteerYaw: car.yaw });
    // A guest's body is somebody else's mesh, which `guestWreck` hid.
    car.guestMend?.();
  }

  /**
   * Cut the density ramp's cars back off — Play again on the same page (main.js `rerun`), where the
   * run starts at the bottom of the curve again and `setCarCount` regrows from there. Only the cars
   * the ramp appended, from the tails of the two pools, so every remaining instance index stays put.
   * The police block must be empty first (`clearPolice`): it lives at the tail of `ambient`.
   */
  function trimToStart() {
    if (policeCars.length) clearPolice();
    const drop = (car) => {
      const at = cars.indexOf(car);
      if (at !== -1) cars.splice(at, 1);
    };
    while (ambient.length > startAmbient) drop(ambient.pop());
    while (trucks.length > startTrucks) drop(trucks.pop());
    countPolice();
    truckMesh.count = trucks.length;
    truckWheelMesh.count = trucks.length * TRUCK_FRONT.length;
    truckBoxMesh.count = trucks.length;
    truckBumperMesh.count = trucks.length * 2;
    truckBrakeMesh.count = trucks.length * LIGHT_PODS;
    truckTurnLeftMesh.count = trucks.length * LIGHT_PODS;
    truckTurnRightMesh.count = trucks.length * LIGHT_PODS;
  }

  function wreckShell(car) {
    car.crashed = true;
    // A guest has no instance to copy a shell from — its body is somebody else's mesh, so its owner
    // hands one over (`guestWreck`). An empty group if it did not, so the wreck path still has a
    // shell to slide and scorch rather than a null to trip over.
    if (car.guest) {
      const shell = car.guestWreck?.() ?? new THREE.Group();
      scene.add(shell);
      return shell;
    }
    if (car.isTaxi) {
      // Its lamps, on the same terms as the ambient car's below: a crashed car stops reaching this
      // loop's render pass, so whatever level it last wrote would sit there for the rest of the
      // run — and the frame this fires on is exactly the one a taxi is hardest on the brakes.
      //
      // It went unnoticed for as long as the shell faded out in a third of a second. Left lying in
      // the road (game/wreckage.js) the wreck is held in a close-up for the whole run-end beat, and
      // two brake lamps at full level are the brightest thing in it — bloomed, an order of
      // magnitude wider than the pods themselves, and pulling the eye off the two cars the shot
      // exists to show.
      setTaxiLights(0, 0, 0);
      // ...and the roof sign's glow with them, for the same close-up's sake. The sign itself stays put.
      douseTaxiSign();
      return taxiGroup;
    }

    // A truck reads its body and wheels from its own mesh pair — everything below is identical to
    // an ordinary car's wreck, just aimed at whichever pair this car actually lives in. Both wear
    // PALETTE.carBody at this car's own colorIndex; a truck's cargo box is a second, separately
    // coloured mesh added below only for a truck.
    const bodyInst = bodyMeshFor(car);
    const wheelInst = wheelMeshFor(car);
    const front = car.isTruck ? TRUCK_FRONT : FRONT;

    // Copies of the fleet's own materials (`cloneProp`), so the wreck keeps the paint it was
    // driving in; a fresh `propMaterial()` here was the matte, unglossed variant and the car
    // visibly changed finish on the frame it was hit. Baked vertex colours multiply by
    // material.color exactly as they did by instanceColor, so the copy comes out the same car in
    // the same paint — the wheels take the tint too, as their instances did.
    const material = cloneProp(bodyInst.material);
    const wheelMaterial = cloneProp(wheelInst.material);
    // `bodyColor`, not `carBody` directly: a wrecked cop car is still a cop car, and a shell
    // painted from its `colorIndex` turned it back into whatever ordinary car it was drawn as.
    // `tintOf` for the one car whose paint is not its instance colour: the Westfalia's is baked.
    material.color.set(tintOf(car));
    wheelMaterial.color.copy(material.color);

    const shell = new THREE.Group();
    // A skinned car's instance is collapsed — the patrol cruiser draws it — so its pose comes off
    // the copy the render pass kept. Read off the instance, a wrecked patrol decomposed a zero
    // matrix into a NaN scale and the whole car vanished into its own fireball.
    if (car.skin && car.skinPose) matrix.copy(car.skinPose);
    else bodyInst.getMatrixAt(car.instanceIndex, matrix);
    matrix.decompose(shell.position, shell.quaternion, shell.scale);

    const body = new THREE.Mesh(bodyInst.geometry, material);
    body.castShadow = true;
    body.receiveShadow = true;
    shell.add(body);

    // The front wheels hang off the body matrix as separate instances — see writeAmbient. Copied
    // here at the lock the impact caught them at, since a wreck isn't steering any more.
    for (const anchor of front) {
      const wheel = new THREE.Mesh(wheelInst.geometry, wheelMaterial);
      wheel.position.set(anchor.x, anchor.y, anchor.z);
      wheel.rotation.y = car.wheelAngle;
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      shell.add(wheel);
    }

    // The bumpers, which are instances of their own now (see `bumperMesh`): both back at their
    // ends, unpainted, on a material of their own so the chrome is not tinted the car's colour.
    const bumperInst = car.isTruck ? truckBumperMesh : bumperMesh;
    const chrome = cloneProp(bumperInst.material);
    // The police car's bumpers are part of its body.
    for (const end of bodyInst === copMesh ? [] : BUMPER_ENDS) {
      const bar = new THREE.Mesh(bumperInst.geometry, chrome);
      bumperAt(car.isTruck ? TRUCK_LEN : CAR_LEN, end, bar.position);
      bar.castShadow = true;
      bar.receiveShadow = true;
      shell.add(bar);
    }

    // The cargo box: its own mesh, its own fixed-colour material — never tinted by colorIndex, on
    // the road or in the wreck. game/wreckage.js collects every distinct material under the shell,
    // so a second material here scorches in step with the cab's without extra wiring.
    // Not for the flatbed: its box was never drawn, and its load belongs to game/flatbed.js.
    if (car.isTruck && !car.flatbed) {
      const boxMaterial = cloneProp(truckBoxMesh.material);
      const box = new THREE.Mesh(truckBoxMesh.geometry, boxMaterial);
      box.castShadow = true;
      box.receiveShadow = true;
      shell.add(box);
    }
    // A cop's white cab, on the same terms as the cargo box: its own mesh and its own material,
    // so the wreck scorches it in step. Left out, a wrecked cop lay in the road as a blue hatchback
    // with a glass roof.
    // The convertible's interior goes with it, driver still in their seat: a material of its own,
    // so the shell's paint does not tint it, and it is collected and scorched with the rest (game/wreckage.js).
    if (bodyInst === classicMeshes.convertible) {
      const driver = new THREE.Mesh(interiorMesh.geometry, cloneProp(interiorMesh.material));
      driver.castShadow = true;
      driver.receiveShadow = true;
      shell.add(driver);
    }
    if (car.police && !car.isTruck) {
      // (The police car of geometry/copcar.js has its white roof in its body.)
      if (!copMesh) {
        const cab = new THREE.Mesh(policeCabMesh.geometry, cloneProp(policeCabMesh.material));
        cab.castShadow = true;
        cab.receiveShadow = true;
        shell.add(cab);
      }
      // ...and its siren bar, dark: the housing and its two painted lenses. The lit pods go (below)
      // because a bar still strobing on a wreck says the police are still coming, but the bar itself
      // is bolted to the roof and goes where the roof goes. Left out, it vanished on impact.
      const bar = new THREE.Mesh(sirenHousingMesh.geometry, cloneProp(sirenHousingMesh.material));
      bar.position.copy(SIREN_HOUSING_AT);
      bar.castShadow = true;
      bar.receiveShadow = true;
      shell.add(bar);
    }
    scene.add(shell);

    collapseInstances(car);
    return shell;
  }

  /** Take a fleet car's instances off the screen at its index: body, wheels, bumpers and every lamp. */
  function collapseInstances(car) {
    const bodyInst = bodyMeshFor(car);
    const wheelInst = wheelMeshFor(car);
    const front = car.isTruck ? TRUCK_FRONT : FRONT;
    const bumperInst = car.isTruck ? truckBumperMesh : bumperMesh;
    if (!car.isTruck) {
      interiorMesh.setMatrixAt(car.instanceIndex, ZERO_MATRIX);
      interiorMesh.instanceMatrix.needsUpdate = true;
    }
    // Everything the copy replaces — body instance and both wheel instances.
    matrix.compose(pos.set(car.x, ROAD_Y, car.z), quat.identity(), ZERO_SCALE);
    bodyInst.setMatrixAt(car.instanceIndex, matrix);
    for (let w = 0; w < front.length; w++) {
      wheelInst.setMatrixAt(car.instanceIndex * front.length + w, matrix);
    }
    bodyInst.instanceMatrix.needsUpdate = true;
    wheelInst.instanceMatrix.needsUpdate = true;
    bumperInst.setMatrixAt(car.instanceIndex * 2, matrix);
    bumperInst.setMatrixAt(car.instanceIndex * 2 + 1, matrix);
    bumperInst.instanceMatrix.needsUpdate = true;
    // The lights too — a crashed car stops reaching writeAmbient() (the main loop skips anything
    // `crashed`), so whatever it last wrote would otherwise sit there forever. A brake light lit at
    // the moment of impact is exactly the frame this fires on.
    const brakeInst = car.isTruck ? truckBrakeMesh : brakeMesh;
    const turnLeftInst = car.isTruck ? truckTurnLeftMesh : turnLeftMesh;
    const turnRightInst = car.isTruck ? truckTurnRightMesh : turnRightMesh;
    for (let p = 0; p < LIGHT_PODS; p++) {
      (car.isTruck ? truckHeadMesh : headMesh).setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      (car.isTruck ? truckConeMesh : coneMesh).setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      brakeInst.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      turnLeftInst.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      turnRightInst.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      // ...and the siren bar, for the same reason and with one of its own: a wrecked cop car is
      // lying in the road for the rest of the run, and a bar still strobing on it says the police
      // are still coming. Cars only — a truck has no bar to retire.
      if (!car.isTruck) {
        sirenRedMesh.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
        sirenBlueMesh.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, ZERO_MATRIX);
      }
    }
    // The bar's instance goes with it — the shell carries its own copy now (above), and the
    // instance left standing where the roof used to be would hang in the air over the wreck.
    if (!car.isTruck) {
      sirenHousingMesh.setMatrixAt(car.instanceIndex, ZERO_MATRIX);
      sirenHousingMesh.instanceMatrix.needsUpdate = true;
      // The cab is in the shell now (above), so the instance goes like the body's.
      policeCabMesh.setMatrixAt(car.instanceIndex, ZERO_MATRIX);
      policeCabMesh.instanceMatrix.needsUpdate = true;
    }
    brakeInst.instanceMatrix.needsUpdate = true;
    turnLeftInst.instanceMatrix.needsUpdate = true;
    turnRightInst.instanceMatrix.needsUpdate = true;
    for (const inst of [headMesh, truckHeadMesh, ...coneMeshes]) inst.instanceMatrix.needsUpdate = true;
    if (!car.isTruck) {
      sirenRedMesh.instanceMatrix.needsUpdate = true;
      sirenBlueMesh.instanceMatrix.needsUpdate = true;
    }
    if (car.isTruck) {
      truckBoxMesh.setMatrixAt(car.instanceIndex, matrix);
      truckBoxMesh.instanceMatrix.needsUpdate = true;
    }
  }

  // **Every part `wreckShell` can build, once, for the boot's warm-up to draw** (game/warmup.js).
  // A shell is a plain mesh on a copy of an instanced mesh's material — a shader the fleet itself
  // never draws with — and Crushin' It fades it out under its fireball (game/vanish.js), which is
  // `transparent` and no depth write: a render state that is its own pipeline under WebGPU. Left to
  // the run, the first crush built them, and the node build for the see-through copy came back on
  // every crush after it, because each shell's copy is freed with the shell (2026-11-23: Tyler,
  // "landed a Crushin' It ... the screen froze for like a second"). These stay in the scene,
  // hidden — the warm-up shows hidden meshes — so the nodes they build stay cached and every real
  // shell finds its program already made, opaque (a run-ending wreck, game/wreckage.js) and faded.
  {
    const warm = new THREE.Group();
    warm.name = 'wreckShellWarm';
    warm.visible = false;
    const parts = [mesh, truckMesh, ...classicList, wheelMesh, truckWheelMesh, bumperMesh, truckBumperMesh,
      truckBoxMesh, interiorMesh, policeCabMesh, sirenHousingMesh, ...(copWheelMesh ? [copWheelMesh] : [])];
    for (const inst of parts) {
      const part = new THREE.Mesh(inst.geometry, alsoWarmAs(cloneProp(inst.material), FADED_SHELL));
      part.castShadow = true;
      part.receiveShadow = true;
      // Never drawn in play, so never anything to fight with (tools/zfight.mjs).
      part.userData.zfight = false;
      warm.add(part);
    }
    scene.add(warm);
  }

  const wheelMatrix = new THREE.Matrix4();
  const wheelLocal = new THREE.Matrix4();
  const wheelQuat = new THREE.Quaternion();
  const wheelPos = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const lightMatrix = new THREE.Matrix4();
  const lightLocal = new THREE.Matrix4();
  const lightScale = new THREE.Vector3();
  // A pod is never turned relative to its car — only moved to its anchor and scaled by its level.
  const LIGHT_QUAT = new THREE.Quaternion();
  // ...unless its lamp is hanging loose, when it swings on the wire about the car's own z.
  const Z_AXIS = new THREE.Vector3(0, 0, 1);
  const lampAt = new THREE.Vector3();
  const lampQuat = new THREE.Quaternion();
  // `${end},${side}`, the key game/cardamage.js files a loose lamp under — read off the anchor's
  // signs, which is the corner it is pinned to (geometry/lights.js `lightPodAnchor`).
  const cornerKey = (anchor) => `${Math.sign(anchor.x)},${Math.sign(anchor.z)}`;
  const bumperLocal = new THREE.Matrix4();
  const bumperPos = new THREE.Vector3();
  const bumperEuler = new THREE.Euler();
  const bumperQuat = new THREE.Quaternion();
  // From the hinge to the middle of the bar: the hinge holds one end, and the bar runs along −z.
  const bumperDrop = (width) => new THREE.Matrix4().makeTranslation(0, 0, -bumperLength(width) / 2);
  const CAR_BUMPER_DROP = bumperDrop(CAR_W);
  const TRUCK_BUMPER_DROP = bumperDrop(TRUCK_W);

  /**
   * Write one lamp's pods for one car, at `level`.
   *
   * Composed *through* the body matrix, exactly as the steered wheels are, so a pod inherits the
   * bob, the corner lean and the pitch rock for free. The local part is the pod's own anchor with
   * the level as its scale — which makes that anchor the point the pod shrinks *about*, and that is
   * the whole of what keeps a fading lamp on the bumper it belongs to. See lightPodGeometry() in
   * geometry/lights.js for what it did when the anchor lived in the vertices instead.
   */
  function writeLight(inst, car, level, hangs = true) {
    const anchors = inst.userData.podAnchors;
    const shapes = inst.userData.podShapes;
    const quats = inst.userData.podQuats;
    // A lamp the taxi has knocked out of its socket (`car.wear.lamps`, game/cardamage.js) carries
    // its pods down the wire with it, so they still light, blink and brake from where it hangs —
    // the taxi's own loose lamps do the same (setLamp in geometry/taxi.js). Not the siren bar's:
    // its pods sit on the roof, and a corner test on their anchors would read them as a rear lamp.
    const loose = hangs ? car.wear?.lamps : null;
    for (let p = 0; p < anchors.length; p++) {
      if (shapes) lightScale.copy(shapes[p]).multiplyScalar(level);
      else lightScale.setScalar(level);
      const anchor = anchors[p];
      const angle = loose?.size ? loose.get(cornerKey(anchor)) : undefined;
      if (angle != null) {
        lampHang(lampSocket(anchor, Math.sign(anchor.x), lampAt), angle, lampAt);
        lampQuat.setFromAxisAngle(Z_AXIS, angle);
        if (quats) lampQuat.multiply(quats[p]);
        lightLocal.compose(lampAt, lampQuat, lightScale);
      } else {
        lightLocal.compose(anchor, quats ? quats[p] : LIGHT_QUAT, lightScale);
      }
      lightMatrix.multiplyMatrices(matrix, lightLocal);
      inst.setMatrixAt(car.instanceIndex * LIGHT_PODS + p, lightMatrix);
    }
  }

  /**
   * The car's brake, turn-signal and head lamps (and the cones they throw), through `matrix`, with
   * every level scaled by `k` — 1 for an instance, a skin's `skinLamps` for a car drawn by someone
   * else (see the skin branch in the render pass).
   */
  function writeLamps(car, k) {
    // brakeLevel/turnLeftLevel/turnRightLevel are 0..1 set once per frame, above ("Rocking" for the
    // eased brake level, the turn-signal block right after it for the un-eased blink levels) — this
    // just renders them. A level of exactly 0 collapses the pod the same way ZERO_MATRIX used to.
    const brakeInst = car.isTruck ? truckBrakeMesh : brakeMesh;
    const turnLeftInst = car.isTruck ? truckTurnLeftMesh : turnLeftMesh;
    const turnRightInst = car.isTruck ? truckTurnRightMesh : turnRightMesh;
    const running = runningFor(car);
    writeLight(brakeInst, car, k * Math.max(car.brakeLevel, running * TAIL_FLOOR));
    writeLight(car.isTruck ? truckHeadMesh : headMesh, car, k * running);
    writeLight(car.isTruck ? truckConeMesh : coneMesh, car, k * running);
    writeLight(turnLeftInst, car, k * car.turnLeftLevel);
    writeLight(turnRightInst, car, k * car.turnRightLevel);
  }

  /**
   * Write one ambient car's body matrix, the two front wheels hanging off it, and its brake/turn
   * lights. The wheels are composed *through* the body matrix rather than in world space, so they
   * inherit the bob, the corner lean and the pitch rock for free and stay bolted to the arches
   * through all three. The lights go through it the same way, and for a second reason on top of
   * that one: a lamp's on/off is a scale, so composing each pod at its own anchor is what decides
   * the point that scale shrinks about. See `writeLight` below.
   */
  function writeAmbient(car) {
    const bodyInst = bodyMeshFor(car);
    const wheelInst = wheelMeshFor(car);
    const front = car.isTruck ? TRUCK_FRONT : FRONT;
    const cop = bodyInst === copMesh;
    // A skinned cop's instance is collapsed (the patrol cruiser draws it), so it is not one to draw.
    if (cop && !car.skin) copLive = true;
    // For the ink's outlines (game/inkclass.js), and off again before the wheels compose through it.
    stampPolice(matrix, car);
    bodyInst.setMatrixAt(car.instanceIndex, matrix);
    // The two bodies a car is not wearing, collapsed at its index — every frame rather than on the
    // frame it changed, for the reason the siren bar below is written for every car.
    if (!car.isTruck) {
      for (const other of [mesh, ...classicList]) {
        if (other !== bodyInst) other.setMatrixAt(car.instanceIndex, ZERO_MATRIX);
      }
      interiorMesh.setMatrixAt(car.instanceIndex,
        bodyInst === classicMeshes.convertible ? matrix : ZERO_MATRIX);
    }
    // The cargo box rides the identical transform — its offset from the cab is baked into its own
    // geometry (see truckBoxGeometry()), not carried as a separate local matrix.
    //
    // The flatbed (game/flatbed.js) writes a collapsed box instead: its open deck and its load are
    // drawn by that module, off this same matrix, and the box has to be absent for them to show.
    // A scale rather than a hole in the index space, for the reason every retired instance here is.
    if (car.isTruck) truckBoxMesh.setMatrixAt(car.instanceIndex, car.flatbed ? ZERO_MATRIX : matrix);
    matrix.elements[3] = 0;
    wheelQuat.setFromAxisAngle(UP, car.wheelAngle);
    for (let w = 0; w < front.length; w++) {
      const anchor = front[w];
      wheelPos.set(anchor.x, anchor.y, anchor.z);
      wheelLocal.compose(wheelPos, wheelQuat, scl);
      wheelMatrix.multiplyMatrices(matrix, wheelLocal);
      wheelInst.setMatrixAt(car.instanceIndex * front.length + w, wheelMatrix);
      // ...and the pair it is not wearing, collapsed, like the bodies above.
      if (copWheelMesh && !car.isTruck) {
        (cop ? wheelMesh : copWheelMesh).setMatrixAt(car.instanceIndex * front.length + w, ZERO_MATRIX);
      }
    }

    writeLamps(car, 1);

    // The bumpers, each at its end — or, for one the taxi has knocked loose (`car.wear.bumper`,
    // game/cardamage.js), hanging by a corner with its free end on the road. The same bar either
    // way, so the end it left goes bare.
    const bumperInst = car.isTruck ? truckBumperMesh : bumperMesh;
    const len = car.isTruck ? TRUCK_LEN : CAR_LEN;
    const hanging = car.wear?.bumper;
    for (let e = 0; e < 2; e++) {
      const end = BUMPER_ENDS[e];
      if (cop) {
        // The police car's bumpers are part of its body.
        bumperInst.setMatrixAt(car.instanceIndex * 2 + e, ZERO_MATRIX);
        continue;
      }
      if (hanging && hanging.end === end) {
        bumperHinge(len, car.isTruck ? TRUCK_W : CAR_W, hanging.side, end, hanging.lift,
          bumperPos, bumperEuler);
        bumperLocal.compose(bumperPos, bumperQuat.setFromEuler(bumperEuler), scl)
          .multiply(car.isTruck ? TRUCK_BUMPER_DROP : CAR_BUMPER_DROP);
      } else {
        bumperLocal.makeTranslation(bumperAt(len, end, bumperPos));
      }
      lightMatrix.multiplyMatrices(matrix, bumperLocal);
      bumperInst.setMatrixAt(car.instanceIndex * 2 + e, lightMatrix);
    }

    // The siren bar. Written for **every** car rather than only the police ones, because the level
    // is what hides it: a car that is not a cop this frame writes zero and its pods collapse. A
    // loop that skipped the others would leave whatever they last wrote standing, which is the same
    // trap game/bloom.js records one layer up — skipping the write does not skip the draw.
    //
    // Cars only; a truck has no roof for one. Off the *sim*'s own clock rather than wallclock so a
    // screenshot reproduces, and off `sirenOn` rather than a second timer so a cop car and the
    // cruiser blink together if they meet on the same street.
    if (!car.isTruck) {
      // `siren`, not `police`. The two come apart for the length of the stand-down: a cop that has
      // been released from a finished robbery is still a police car — it keeps its paint, because
      // that is what it *is* — but it is off duty, and a car driving away from a scene with its bar
      // still going reads as an event that has not actually ended. See `stop` in game/robbery.js.
      const lit = car.siren ? 1 : 0;
      // Double-time while this one is running the taxi down. It is the same cue and the same
      // constant the cruiser uses for its own lock-on — eleven changes a second against six — and
      // there it is described as "the only cue the player gets that the run has become about
      // them". A cop car cruising past on its own business and one that has turned to come after
      // you are otherwise the same blue car.
      const red = sirenOn(stats.time, car.chase > 0) ? lit : 0;
      writeLight(sirenRedMesh, car, red, false);
      writeLight(sirenBlueMesh, car, lit - red, false);
      // The housing by `police`, not `siren` — it is the paint's half of the bar, not the lamps'.
      // Both off while it is running scared (game/spook.js): the ghost's face is up there instead.
      const cap = car.police && !car.scared ? 1 : 0;
      lightLocal.compose(SIREN_HOUSING_AT, LIGHT_QUAT, lightScale.setScalar(cap));
      lightMatrix.multiplyMatrices(matrix, lightLocal);
      sirenHousingMesh.setMatrixAt(car.instanceIndex, lightMatrix);
      // The white cab is the ordinary car's (`?copcar=classic`): the police car has its roof on.
      const cab = copMesh ? 0 : cap;
      lightLocal.makeScale(cab, cab, cab);
      lightMatrix.multiplyMatrices(matrix, lightLocal);
      policeCabMesh.setMatrixAt(car.instanceIndex, lightMatrix);
    }
  }

  /**
   * May a car joining the ring pull out? Only if nothing on the ring is bearing down on the
   * junction — the ring never stops, so the gap has to be a real one.
   */
  /**
   * Is every approach on `street` far enough from the junction to pull out in front of?
   *
   * Both yielding rules are this question with a different clearance. Asking it per *street* is
   * what removes the last place the sim assumed a junction is two axes with two approaches each:
   * `[0, 2]` / `[1, 3]` becomes "the inbound lanes belonging to that street", which a three-way or
   * a five-way answers just as readily.
   */
  // Note: a car can appear in its own scan, and is deliberately left there. During a yellow on its
  // own approach the moving street *is* this car's, so it finds itself at zero gap and refuses —
  // which is exactly what the pre-port form did, because `movingDirs` included the car's own
  // direction too. Skipping self here would grant right-on-red during one's own yellow, which is a
  // behaviour change and not this port's to make.
  function streetIsClear(car, street, clearance, approaching) {
    const node = net.nodeById.get(car.lane.to);
    for (const lane of node.inbound) {
      if (lane.phase !== street) continue;
      for (const other of approaching.get(lane.id) ?? []) {
        // How much lane the other car has left before the junction — which is all `s` now means.
        const gap = other.lane.length - other.s;
        if (gap >= 0 && gap < clearance) return false;
      }
    }
    return true;
  }

  /**
   * Is the cross traffic that currently holds the green far enough away to turn right on red?
   *
   * Takes the resolved signal rather than re-asking the network, so the answer respects the boost
   * hold. Asking `laneSignal` directly here meant that while Loco Mode held
   * a junction, a car denied by that hold scanned the phase plan's green street — which could be
   * its own — found itself sitting at the line with zero gap, and was never granted a turn it used
   * to be granted.
   */
  function rightOnRedClear(car, sig, approaching) {
    return streetIsClear(car, sig.street, RIGHT_ON_RED_YIELD, approaching);
  }

  /**
   * May a car standing at an all-way stop go?
   *
   * Three things, in the order a driver asks them. It has **stopped**, and stood for `STOP_DWELL`
   * — a police car only has to touch the line, which is its licence here the way the chase-on-red
   * is at a light. The **box** holds nobody from another street: the same street may run both
   * ways at once, exactly as it did on a shared green, and the left turn across it still yields
   * through `leftYieldBlocked`. And it is **its turn**: no front car on another street stopped
   * before it, unless that car has been stuck there for `STOP_PATIENCE` and cannot be what
   * everyone is waiting for.
   *
   * The box test reads live state, so two cars cleared on the same frame cannot both enter: the
   * first one is already `turn` by the time the second one asks.
   */
  function stopSignClear(car, t, approaching) {
    const node = net.nodeById.get(car.lane.to);
    if (car.stopAt && car.stopAt.node !== node.id) car.stopAt = null;
    if (car.v > 0.05) return false;
    if (!car.stopAt) car.stopAt = { node: node.id, t };
    // Any police car rolls it, standing down included: a cop leaving the scene has a backstop to
    // clear the map by (`STAND_DOWN_TIMEOUT`), and a full stop at every junction on the way out
    // left 3 or 4 of the fleet still in shot after it on four seeds out of five.
    // ...and so does the street race's rival (game/race.js), which is the whole of what makes it
    // a racer at an all-way stop rather than a fast car that stops at every corner: with the dwell,
    // an unboosted taxi beat it on 8 races in 16.
    const dwell = car.police || car.racer ? 0 : car.robo ? (car.roboDwell ?? ROBO_STOP_DWELL) : STOP_DWELL;
    if (t - car.stopAt.t < dwell) return false;

    const street = car.lane.phase;
    for (const other of cars) {
      if (other === car || other.crashed || other.staged) continue;
      if (other.state !== 'turn' || other.turn?.node !== node.id) continue;
      if (net.laneById.get(other.turn.inLane)?.phase !== street) return false;
    }

    for (const lane of node.inbound) {
      if (lane.phase === street) continue;
      let front = null;
      for (const other of approaching.get(lane.id) ?? []) {
        if (!front || other.s > front.s) front = other;
      }
      const since = front?.stopAt?.node === node.id ? front.stopAt.t : Infinity;
      if (t - since > STOP_DWELL + STOP_PATIENCE) continue;
      if (since < car.stopAt.t) return false;
      if (since === car.stopAt.t && cars.indexOf(front) < cars.indexOf(car)) return false;
    }
    return true;
  }

  /** The ring never stops, so a car joining it has to find a real gap. */
  function ringGapClear(car, approaching) {
    const node = net.nodeById.get(car.lane.to);
    // A car part way round the junction is past its lane's end, so `streetIsClear` cannot see it. Where a street crosses
    // the ring instead of ending at it (the north row, `boxFirst` in roadnet.js) that was 18 cars through each other in
    // 1000 crossings, and 4 with this (tools/northrow.mjs). The ring's T-junctions, at 15, were tuned without it and keep that.
    if (node.boxFirst && cars.some((other) => other !== car && !other.crashed && other.state === 'turn'
      && other.turn?.node === node.id && net.laneById.get(other.turn.inLane)?.phase !== car.lane.phase)) return false;
    return streetIsClear(car, node.priorityStreet, RING_YIELD, approaching);
  }

  /**
   * Roll one of `options` on the straight/right/left weights.
   *
   * Split out of the commit at the hold line so the approach can roll the same dice a second
   * earlier — an indicator that can only come on once the turn is committed is an indicator that
   * comes on too late to mean anything (see SIGNAL_LEAD).
   */
  function rollExit(car, options) {
    // Weight straight/right/left, then fall back to whatever is legal here. The hand comes off the
    // turn rather than out of direction arithmetic, which is what lets a three-way — where one
    // approach can have two distinct lefts — weight them both.
    const weighted = options.map((turn) => {
      const kind = turn.hand === 'straight' ? 0 : turn.hand === 'left' ? 2 : 1;
      // Fleeing the boosting taxi: carrying straight on keeps this car in the taxi's lane for
      // another whole block, so it barely rolls that option. Still a weight rather than a filter —
      // at a T-junction straight may be the only legal exit.
      let w = kind === 0 && car.scatter > 0.5 ? SCATTER_STRAIGHT_W : TURN_WEIGHTS[kind];
      // A road closed for roadworks, for the same reason and with a stronger version of the same
      // guarantee. With any open exit present `total` is positive, `roll` is strictly greater than
      // zero, and a zero-weight option can never win the walk below — so this reads as a hard ban.
      // With *every* exit closed `total` is zero, `roll` is zero, and the first iteration's
      // `roll -= 0` satisfies `roll <= 0`: the car takes `options[0]` and drives on. That
      // degenerate case is what makes a weight the right shape here. A filter would empty the list,
      // and a car with no exit holds at the line forever with the whole lane queued behind it.
      return { turn, w: closedLanes.has(turn.outLane) ? 0 : w };
    });
    const total = weighted.reduce((sum, o) => sum + o.w, 0);
    let roll = rng.next() * total;
    for (const option of weighted) {
      roll -= option.w;
      if (roll <= 0) return option.turn;
    }
    return options[0];
  }

  /**
   * The turn this car is going to ask for at the line, known SIGNAL_LEAD units early.
   *
   * A routed car answers off its plan every time it is asked: the player can redraw a route
   * mid-block and the indicator has to follow it there and then. Ambient traffic rolls once per
   * lane and keeps the answer, which is the whole change — the roll used to happen at the hold
   * line, so there was nothing to indicate before it. The commit reads this back, so the two
   * cannot disagree; a closure, a flee or a veto drops it and re-rolls under the
   * conditions that hold at the line.
   */
  /**
   * The drawbridge gate's say on the taxi's next turn, when that turn is onto the shut span — see
   * MEGA_AIR_HEIGHT and `gate` in game/drawbridge.js. Null for anything else, including a span that
   * is open, which is just a road.
   */
  function stuntVerdict(car) {
    if (!bridgeStunt || car !== taxi || !car.route?.length) return null;
    const onto = exitToward(net, car.lane, car.route[0]);
    if (!onto || !bridgeStunt.laneIds.has(onto.outLane) || !hardClosed(onto.outLane)) return null;
    // The far bank has to carry straight on, because the flight crosses its junction in the air.
    const deck = net.laneById.get(onto.outLane);
    const ahead = deck?.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
    if (!ahead) return { turn: onto, verdict: 'refuse' };
    return { turn: onto, ahead, verdict: bridgeStunt.gate(car) };
  }

  function intentFor(car) {
    if (car.route?.length) return exitToward(net, car.lane, car.route[0]);
    if (car.intentLane !== car.lane.id) {
      car.intentLane = car.lane.id;
      const turn = rollExit(car, car.lane.exits.map((id) => net.turnById.get(id)));
      car.intentTurn = turn ? turn.id : null;
    }
    return car.intentTurn ? net.turnById.get(car.intentTurn) : null;
  }

  // --- Touchdown, published --------------------------------------------------
  //
  // The taxi is launched off two different things now — a roadworks barricade and the crest of an
  // arched bridge under Loco Mode — and both land the same way, so the dust, the sparks and the
  // camera shake belong to the *landing* rather than to whichever ramp caused it. This is the one
  // event that says so.
  //
  // It has to be pushed rather than polled. `hopFrom` is cleared on the frame the arc ends, so a
  // module ticked after this one can only see a touchdown by holding the previous frame's value —
  // which is what game/roadwork.js used to do, and which silently misses the case where two things
  // in one frame want to know.
  //
  // `deck` is the height of the surface it came down on: 0 on a road, up to ARCH_RISE on the hump
  // of a fixed span. Effects that come off the tarmac need it, and it is not knowable from (x, z)
  // by anything that has not already imported the river.
  const landListeners = [];

  function emitLand(car, big = false, kind = null) {
    if (!landListeners.length) return;
    const event = {
      x: car.x, z: car.z, yaw: car.yaw, v: car.v, deck: deckHeightAt(car.x, car.z).y, big, kind,
    };
    for (const cb of landListeners) cb(event);
  }

  function update(dt) {
    stats.time += dt;
    const t = stats.time;

    // Set before any car evaluates a signal this frame. Ring junctions get an override too —
    // the ring-vs-cross branches below check `priorityCovers` and route the boosting taxi through
    // `canProceed`, which then yields the crossing ring traffic to the taxi's axis. A crashed
    // taxi is off the lane grid: releasing its priority hold lets signals run.
    // ...and a staged one is off it too — it is standing in its garage, off the road network
    // entirely — so it must claim no junction either.
    const taxiActive = !taxi.crashed && !taxi.staged && !taxi.free;
    const taxiTurningLeft = taxi.route?.length > 0 && taxi.route[0] === leftOf(taxi.d);
    // ...and a taxi on the drift launch keeps it however the pill is held: the far bank's junction
    // goes by underneath it, and a red there would stop a distance-paced arc in mid-air.
    setPriorityJunction(taxiActive && (taxi.boost || onDriftLaunch(taxi))
      ? {
        i: taxi.i,
        j: taxi.j,
        axis: isXAxis(taxi.d) ? 'x' : 'z',
        block: taxiTurningLeft ? opposite(taxi.d) : null,
      }
      : null);

    // The chasing patrol's hold — see `sirenHolds`. One junction, the one it is about to reach.
    sirenHolds = [];
    const holdFor = (car) => {
      if (car.crashed || car.state !== 'drive' || !car.lane) return;
      if (car.lane.length - car.s > SIREN_HOLD_REACH) return;
      if (priorityCovers(car.i, car.j) || sirenHoldAt(car.i, car.j)) return;
      const left = car.onCall && car.route?.length > 0 && car.route[0] === leftOf(car.d);
      sirenHolds.push({
        i: car.i, j: car.j, axis: isXAxis(car.d) ? 'x' : 'z', block: left ? opposite(car.d) : null, car,
      });
    };
    for (const cop of policeCars) if (cop.patrol && cop.siren) holdFor(cop);
    // ...and the street race's rival gets the same, where no patrol wants it (game/race.js). It is
    // racing a taxi that gets the boost hold every time Loco Mode is down, and without one of its own
    // it stopped dead at every all-way stop on the way: a boosting taxi beat it on 32 races in 32,
    // home in 6.4s against its 10-13. Same reach, same rule about the box at the arrival.
    //
    // ...and so does a fire engine on its way to a fire (`onCall`, game/fire.js), for as long as it has
    // a route: on the fire's own street it is not going to the next junction, and nobody at that one
    // should be waiting for it.
    const calling = (car) => car.onCall && car.route?.length > 0 && car.callStood < CALL_PATIENCE;
    for (const car of cars) {
      if (car.onCall) car.callStood = car.v < 0.1 ? (car.callStood ?? 0) + dt : 0;
      if (car.racer || calling(car)) holdFor(car);
      // ...and keeps it until it is out of the box. Let go at the line, an oncoming car set off into
      // the left the engine was still making across it.
      if (car.onCall && car.state === 'turn' && !car.crashed && !priorityCovers(car.i, car.j) && !sirenHoldAt(car.i, car.j)) {
        sirenHolds.push({
          i: car.i, j: car.j, axis: isXAxis(car.d) ? 'x' : 'z', block: car.turn.hand === 'left' ? opposite(car.d) : null, car,
        });
      }
    }
    // It gets the junction after that one too, once it is within reach of it down its route. A block
    // is 14 long, so a hold taken on arriving in the lane is about a second's notice, and a car that
    // had just set off across was still in the box: over 40 calls the engine was stopped at 26
    // junctions of 79 without this and 16 with it.
    for (const car of cars) {
      if (!calling(car) || car.crashed || !car.lane) continue;
      const turning = car.state === 'turn';
      const turn = turning ? car.turn : car.route?.length > 1 ? exitToward(net, car.lane, car.route[0]) : null;
      const at = turning ? 0 : 1;   // the turn it makes there, in its route: a turn is off it once begun
      if (!turn || !(car.route?.length > at)) continue;
      const lane = net.laneById.get(turn.outLane);
      const toTurn = turning ? (1 - car.turnT) * car.turnLen : car.lane.length - car.s + 2 * HALF_ROAD;
      if (toTurn + lane.length > SIREN_HOLD_REACH) continue;
      const to = net.nodeById.get(lane.to);
      if (priorityCovers(to.gi, to.gj) || sirenHoldAt(to.gi, to.gj)) continue;
      const d = net.dirOfLane(lane);
      sirenHolds.push({
        i: to.gi, j: to.gj, axis: isXAxis(d) ? 'x' : 'z', block: car.route[at] === leftOf(d) ? opposite(d) : null, car,
      });
    }

    if (taxiActive && taxi.boost && !taxi.wasBoosting) {
      taxi.v = Math.max(taxi.v, SPEED * loco.kick);
    }
    taxi.wasBoosting = taxi.boost;

    sirenRun = taxi.fakeSiren && !taxi.crashed && !taxi.staged && taxi.v > SIREN_MIN_V
      ? { x: taxi.x, z: taxi.z, fx: Math.cos(taxi.yaw), fz: -Math.sin(taxi.yaw) } : null;

    // Weave inside the lane while boosting — the "he is driving like a maniac" tell, now that the
    // taxi holds its own lane instead of straddling the centreline.
    //
    // Both the wave's argument and its envelope are paced by *distance travelled*, not by elapsed
    // time, and neither advances unless the car is running straight. The centreline version this
    // replaced learned that the hard way twice: a time-paced offset slid the car sideways while it
    // sat still at a red, and a ramp that ran through a corner pushed it off its own Bézier arc
    // partway round. Freezing the phase mid-turn also means the corner ends on the offset it
    // started on, with no jump back onto the wave on the way out.
    if (taxiActive) {
      if (taxi.state === 'drive') {
        const ds = taxi.v * dt;
        taxi.swervePhase += ds;
        // Not while dodging (`findDodge`): the weave's 0.52 is more than the kerb jink's whole
        // margin round a roadblock cop, and it bumped the cop it was squeezing past. Faded over the
        // same SWERVE_FADE, which the pull-out's DODGE_LEAD is longer than.
        const delta = (taxi.boost && taxi.dodgeLateral == null ? 1 : 0) - taxi.swerve;
        taxi.swerve += Math.sign(delta) * Math.min(Math.abs(delta), ds / loco.fade);
      } else if (taxi.dodgeLateral != null && taxi.swerve > 0) {
        // ...and on through the junction, where a dodge is always straight on. The state flips to
        // `turn` at the hold line, and on wider streets (`?streets=`) the hold line comes early
        // enough that the fade was frozen part done: the weave's last 0.17 put the kerb jink
        // inside a stopped car's envelope (2.28 against 2.31) and it bumped the car it was dodging.
        taxi.swerve = Math.max(0, taxi.swerve - (taxi.v * dt) / loco.fade);
      }

      const wave = locoWeave(taxi.swervePhase);
      // The stick's nudge, + toward the centreline like every lateral here. Frozen through a
      // junction, like the weave, so a corner ends on the offset it started on.
      let nudgeSlope = 0;
      if (taxi.state === 'drive') {
        const ds = taxi.v * dt;
        const want = Math.max(-1, Math.min(1, taxi.stickNudge ?? 0)) * NUDGE_MAX;
        const before = taxi.nudge ?? 0;
        taxi.nudge = before + (want - before) * Math.min(1, ds / NUDGE_EASE);
        nudgeSlope = ds > 1e-4 ? (taxi.nudge - before) / ds : 0;
      }
      const mid = taxi.sirenMid ?? 0;
      taxi.sirenMid = mid + Math.sign((sirenRun ? 1 : 0) - mid) * Math.min(Math.abs((sirenRun ? 1 : 0) - mid), (taxi.v * dt) / loco.fade);
      taxi.lateral = taxi.swerve * wave.lateral * (1 - 0.65 * mid) + SIREN_MID * mid * (1 - passEase(taxi.pass ?? 0)) + (taxi.nudge ?? 0);

      // Point where it is sliding. Without a yaw offset the car crabs — translating sideways
      // across the road while still aimed straight down it — and that is what read as broken
      // about the old overtake, not the offset itself. Because the offset is a function of
      // distance, its slope *is* the tangent of the steering angle at any speed, so there is
      // nothing to divide by v here: atan(0.40·k1 + 0.12·k2) ≈ 12° at the peak, against the 13°
      // the old lane change held. Mid-corner the yaw belongs to the arc, so the weave's share of
      // it eases out; the 0.1s ease is only so the wheel straightens instead of snapping.
      const slope = taxi.state === 'drive' ? taxi.swerve * wave.slope * (1 - 0.65 * mid) + nudgeSlope : 0;
      taxi.steer += (Math.atan(slope) - taxi.steer) * Math.min(1, dt / 0.1);
    }

    // --- Index cars by lane so each one can see the vehicle immediately ahead.
    // A car mid-turn keeps a presence in its entry lane for the first part of the turn,
    // otherwise following cars pile into the intersection behind it.
    // Lane id -> members, each at its arc length along that lane. `s` runs the same way on every
    // lane, so there is no travel-direction sign to carry around any more.
    const lanes = new Map();
    const approaching = new Map(); // inbound lane id -> cars on it, for the yielding rules
    // Intersections with a car stuck mid-turn, waiting for room to land. Cross traffic must not
    // be released into one of these or it drives straight through the stranded car.
    const heldAt = new Set();

    for (const car of cars) {
      // Not a staged car: it is off the network (see `stageCar`), and a taxi staged into the depot
      // on the frame it was mid-turn kept that junction held for as long as it stayed hidden — a
      // stand-down cop and an ordinary car sat at the line under it for the whole 90s the probe
      // watched, on the 5 × 5 island's first seed to put the depot beside a ring junction.
      if (car.state !== 'turn' || car.staged || car.free) continue;
      // The ordinary case: a car that has run out of arc and is waiting for room to land.
      // The brake pedal is the other way into the box and out of it — a taxi hauled to a stop
      // half way across a junction is stranded in exactly the sense this set means, at any `turnT`,
      // so the junction has to hold for it too. Keyed on the pedal rather than on `v === 0`: the
      // hold has to be in place while the car is still sliding to its stop, not a frame after it
      // has finished, because the cross traffic it protects itself from brakes on approach.
      // A cop's `roadblock` is read directly as well as through the pedal it drives, because the
      // pedal is derived from it further down this same frame: game/robbery.js sets the hold after
      // the step, and a taxi arriving at its line on the very next frame would otherwise be waved
      // into a box a cop has just begun to stop across.
      if (car.turnT >= 0.95 || car.braking || car.roadblock > 0) heldAt.add(`${car.i},${car.j}`);
    }

    const straightThrough = (car) => car.turn?.hand === 'straight';
    for (const car of cars) {
      // A crashed car is not in traffic at all. A *boosting* taxi used to be skipped here too, on
      // the grounds that it had left its lane; now that it only weaves within it, it belongs in
      // the bookkeeping like anyone else. That cuts both ways and both matter: it sees the car it
      // is closing on, and traffic behind it sees it when the car in front makes it brake — an
      // ambient car rear-ending the taxi ended the run through no fault of the player.
      //
      // A *staged* car is skipped on the crashed car's terms: it is off the network, so a queue
      // must not form behind the lane position it happens to still be holding. A free-driven taxi
      // is listed while it is in a lane (`freeInLane`), for the cars behind it, and nothing else.
      //
      // One the monster wheels flattened (`flat`, game/rollover.js) is still standing in its lane, and gets up and
      // drives on from there: the cars behind it wait.
      if ((car.crashed && !car.flat) || car.staged || (car.free && !freeInLane(car))) continue;

      let lane = car.lane;
      let laneS = car.s;

      if (car.free) {
        // Its lane and arc length are written each frame by game/freedrive.js (`project`).
      } else if (car.state === 'drive') {
        // Keyed by the lane, which already says both which junction is being approached and from
        // where — the two halves of the old `${i},${j},${d}` key.
        // Not a flat one, which no junction should wait for.
        if (!car.flat) {
          if (!approaching.has(car.lane.id)) approaching.set(car.lane.id, []);
          approaching.get(car.lane.id).push(car);
        }
      } else if (car.turnT < 0.6) {
        // First half of the turn: still queued behind in the lane it came from, nose past the line
        // and into the junction — hence a position beyond the lane's own end.
        //
        // **It starts at the hold line, not at the lane's end.** `state` flips to `turn` the moment
        // a car is cleared to go, and the first `leadIn` (= STOP_SETBACK, 3.4) units of the arc are
        // the straight run-up from the hold line to the junction boundary — the car is still
        // physically in the lane for all of it. Charging the crossing from `lane.length` therefore
        // *teleported* the leader 3.4 units forward on the frame it set off, and handed whoever was
        // queued behind it 3.4 units of road that did not exist.
        //
        // It never showed on ambient traffic: a car pulling away from a red is accelerating at
        // ACCEL from a standstill, so the phantom gap is spent long before the follower — also
        // pulling away from a standstill — could close it. A boosting taxi is a different animal.
        // `BOOST_KICK` puts it at 10.6 u/s on the frame the button goes down, and the phantom gap
        // reads straight into `leadCap` as sqrt(2 · BRAKE · 3.4) ≈ 11 u/s of permission. Measured:
        // pressing boost while queued at a red wrecked the taxi within 13 frames on **12 of 12**
        // runs, at a real separation of 3.35 units against the 2.31 envelope — the whole of the
        // "hit boost at a light" experience, and nothing to do with the overtake it looked like.
        //
        // 5 units of lane coordinate for the crossing is still a fiction (the box is 8 wide, and a
        // left turn's arc is 15). Keeping it and moving only where it *starts* is deliberate: the
        // defect is the discontinuity at `turnT === 0`, and this makes the handover exact — a car
        // at the line reads at `lane.length - STOP_SETBACK` in both states.
        //
        // **Except straight on**, where the fiction is not free. A straight crossing is the one turn
        // `ahead()` walks through, charging it the box's real `turn.length`, so a car reading 5
        // units across it here and 8 from the far side jumped 4.36 units at the 0.6 handover — in
        // whichever direction flatters nobody: the follower saw 4.36 units of road appear, then
        // vanish. Ambient traffic never spends it. A boosting taxi tailgating a car across a
        // junction at 23 u/s against 17 does: it closed on a gap that was not there and rear-ended
        // the car on the far side, every time on the probe's staging. It only became reachable once
        // the overtake wanted a combo (game/overtake.js) and holding Loco behind a car went back
        // to tailgating it. So straight on reads the real distance travelled, on both lists, and
        // the two meet exactly: `turnLen - leadIn` *is* that crossing's `turn.length`.
        laneS = straightThrough(car)
          ? car.lane.length - car.leadIn + Math.min(car.turnT, 1) * car.turnLen
          : car.lane.length - car.leadIn + car.turnT * (car.leadIn + 5);
      } else {
        // Second half: hand the car over to the lane it is about to land in, still short of that
        // lane's start. Without this it is invisible to that lane's traffic for the rest of the
        // turn, and then materialises on top of whatever drove into the gap.
        lane = net.laneById.get(car.turn.outLane);
        laneS = straightThrough(car)
          ? (Math.min(car.turnT, 1) - 1) * car.turnLen
          : -(1 - car.turnT) * 5;
      }

      if (!lanes.has(lane.id)) lanes.set(lane.id, []);
      lanes.get(lane.id).push({ car, laneS });
    }

    // Furthest along first, so each lane's list reads front to back.
    for (const members of lanes.values()) members.sort((a, b) => b.laneS - a.laneS);

    /** The turn that carries straight on out of a lane, if there is one. Exits are sorted. */
    const straightOn = (lane) => {
      const first = lane.exits.length ? net.turnById.get(lane.exits[0]) : null;
      return first && first.hand === 'straight' ? first : null;
    };

    /**
     * Every vehicle ahead of `s` on `lane`, out to `range`, carrying straight on through junctions.
     * Nearest first.
     *
     * This is the forward view the old `laneKey` gave for free by being one *infinite* lane per
     * row: a car saw the queue on the far side of a junction because that queue was in the same
     * list. Per-edge lanes end that, so the chain has to be walked — and both things that needed
     * the view need it walked the same way, car-following and the Loco Mode scatter alike.
     *
     * "Straight on" is the faithful continuation rather than an approximation of one: the old row
     * *was* the straight-through chain, and a car that turned off left the row and stopped being
     * seen by everyone behind it.
     */
    const ahead = (lane, s, range) => {
      const out = [];
      let base = -s;
      let cur = lane;
      // Three lanes and the two junctions between them span 52 units, comfortably past the
      // longest range asked of it (SCATTER_RANGE, 40).
      for (let hop = 0; hop <= 2; hop++) {
        for (const m of lanes.get(cur.id) ?? []) {
          const gap = base + m.laneS;
          if (gap > 0 && gap <= range) out.push({ car: m.car, gap });
        }
        const turn = straightOn(cur);
        if (!turn) break;
        base += cur.length + turn.length;
        if (base > range) break;
        cur = net.laneById.get(turn.outLane);
      }
      return out.sort((p, q) => p.gap - q.gap);
    };

    // Distance to the vehicle ahead, per car. A distance rather than the leader's position: with
    // the leader now possibly on a different lane, its coordinate is not comparable to this car's.
    const leaderDist = new Map();
    // And who it actually is, which the overtake needs: a car being passed must not turn across
    // the taxi while it is alongside — see `passTarget` below.
    const leaderOf = new Map();
    for (const [laneId, members] of lanes) {
      // The nearest member ahead that is actually *in* the lane. That is every member except a cop
      // out in the oncoming lane overtaking the taxi (`outOfLane`): it is still listed here at its
      // own arc length, and read as a leader it would have the taxi it is drawing level with brake
      // for a car in the other lane — and then stand on its brakes behind nothing. Skipped, the
      // taxi goes on following whatever really is in front of it until the cop cuts back in.
      let inLane = null;
      let standing = null;   // the nearest neither flat nor up on the kerb for the fake siren, which is all the taxi follows
      for (let k = 0; k < members.length; k++) {
        const behind = members[k];
        const front = behind.car.isTaxi ? standing : inLane;
        if (front) {
          const gap = front.laneS - behind.laneS;
          // Only measure real lane geometry. A turning car's lane position is a synthetic stand-in
          // used for queueing, so including it here reports overlaps that don't exist on screen.
          if (behind.car.state === 'drive' && front.car.state === 'drive' && !outOfLane(behind.car)
              && gap < stats.minGap) {
            stats.minGap = gap;
          }
          leaderDist.set(behind.car, gap);
          leaderOf.set(behind.car, front.car);
        } else {
          // Nothing in the lane in front of it: look past the junction — see below.
          const next = ahead(net.laneById.get(laneId), behind.laneS, LOOKAHEAD)
            .find((n) => !outOfLane(n.car) && !(behind.car.isTaxi && (n.car.flat || asideNow(n.car))));
          if (next) { leaderDist.set(behind.car, next.gap); leaderOf.set(behind.car, next.car); }
        }
        if (!outOfLane(behind.car)) {
          inLane = behind;
          if (!behind.car.flat && !asideNow(behind.car)) standing = behind;
        }
      }
      // The car at the front of a lane has to look past the junction for its leader.
      //
      // Asked of a *turning* car too, which it wasn't: the walk starts from the lane the car is
      // listed under rather than from `car.lane`, because those are the same thing only while the
      // car is driving. A car mid-turn appears in its entry lane's list at a position past that
      // lane's end for the first part of the arc and is handed to its exit lane's list at a
      // negative one for the rest, and `car.lane` stays pointed at the entry lane throughout — so
      // walking from `car.lane` with a laneS belonging to the exit lane measures from the wrong
      // end of the junction. `laneId` is what the position means, so it is what the walk uses.
      // For a driving car the two are identical and this is the call it always made.
      //
      // (Done in the loop above, for every member with no in-lane car in front of it — which is
      // `members[0]` alone unless a cop is out overtaking at the head of the lane.)
    }

    // --- The two entry tests that aren't the signal.
    //
    // Both are asked twice: once on approach, to fold into `allowed` so a refusal is *braked
    // into*, and again at the line, on the turn actually chosen. They live here rather than
    // inline at the line so the two askings cannot drift apart — an approach that slows for a
    // reason the arrival doesn't share is a car that stops for nothing.

    /**
     * Is the lane this car would land in too full to enter? Don't-block-the-box: without it a car
     * finishing a turn is teleported to the exit point regardless of what is already sitting there.
     *
     * Extra margin on top of the following distance, because the exit lane can back up during the
     * second or so the turn takes and holding mid-intersection is far more disruptive than simply
     * waiting at the line. That margin is priced in time, not distance: a boosting taxi crosses in
     * 0.35–0.7s rather than ~1.2s, so it has half as long to be overtaken by events and only needs
     * the plain following distance. Charging it the full 1.5× was the single biggest cause of a
     * dead stop under a green with the button held — 9.7% of boosted frames at ?cars=40.
     */
    const exitLaneFull = (car, exitLane) => {
      return (lanes.get(exitLane.id) ?? []).some(({ car: other, laneS }) => {
        if (other === car || other.state !== 'drive' || (car.isTaxi && asideNow(other))) return false;
        // An engine on a call only wants its following gap behind a car that is driving off ahead of it.
        const clearance = followGap(car, other) * (car.boost || (car.onCall && other.v > 3) ? 1 : 1.5);
        // The car lands at the exit lane's start, so `laneS` *is* the signed clearance. It is
        // needed on both sides: a car approaching from behind the landing point gets landed on
        // just as hard as one already sitting in front of it.
        return Math.abs(laneS) < clearance;
      });
    };

    /** Stopped at its line with a left next on its route. */
    const standingLeft = (car) => car.v < 0.05 && car.state === 'drive' && Boolean(car.route?.length)
      && car.lane.length - car.s < STOP_SETBACK + 0.1 && exitToward(net, car.lane, car.route[0])?.hand === 'left';

    /**
     * Is anything in the box ahead turning across `car`, and still going to be there in `within`
     * seconds? Not what is ahead on its own approach, which is its leader and already followed. And an
     * engine on a call passes an oncoming car that is not turning left, unless it is going left itself:
     * stopping for a car on the far side of the road is not running the sign.
     */
    const crossingFor = (car, within = 0) => cars.some((other) => other !== car && !other.crashed
      && other.state === 'turn' && other.i === car.i && other.j === car.j && other.d !== car.d
      && !(car.onCall && other.d === opposite(car.d) && other.turn.hand !== 'left' && car.route?.[0] !== leftOf(car.d))
      && (1 - other.turnT) * other.turnLen >= other.v * within);

    /** Left turns yield to oncoming traffic close to the same intersection. */
    const leftYieldBlocked = (car) => {
      if (car.boost && priorityCovers(car.i, car.j)) {
        // The oncoming lane is already being held at its own line by the priority hold (see
        // `block` on priorityJunction), so measuring the distance to it would mean waiting for a
        // car that is waiting for us — a deadlock that read on screen as the brakes coming on
        // under a green. Only a vehicle already inside the junction can still be turned into.
        return cars.some((other) => other !== car && other.state === 'turn'
          && other.i === car.i && other.j === car.j && !other.crashed
          && other.d === opposite(car.d));
      }
      // The same for an engine on a call turning left through its own hold, which blocks that lane
      // too. The box is checked at its line with the rest of the crossing traffic.
      if (car.onCall && sirenHoldAt(car.i, car.j)?.car === car) return false;
      const facing = net.laneByGrid(opposite(car.d), car.i, car.j);
      const oncoming = (facing && approaching.get(facing.id)) ?? [];
      return oncoming.some((other) => {
        // A car parked in its lane on purpose is not coming: the street race's rival waiting for a
        // taker, and the two cars stood side by side at its start (`holdsLine`, game/race.js).
        // Yielding to the rival deadlocked every left across it for the whole half-minute offer.
        if (other.holdsLine && other.v < 0.05) return false;
        // Two cars facing each other at a stand, each turning left on a route, each yielding to the
        // other for good. An unrouted car re-rolls its turn out of it; a routed one never does, and two
        // robo-taxis stood at one junction for 136 s and more with a street queued behind each (two of
        // them in tools/probe.mjs's `shift robos` run). The first in the fleet's order goes.
        if (standingLeft(other) && standingLeft(car) && cars.indexOf(car) < cars.indexOf(other)) return false;
        const otherDist = other.lane.length - other.s;
        return otherDist >= 0 && otherDist < YIELD_RANGE;
      });
    };

    /**
     * Loco Mode's premise is that **nothing stops the taxi**. The signal already yields to it —
     * that is the priority hold — but three things could still bring it to a dead halt at a line
     * it supposedly owned: a car stranded mid-turn in the box, a full exit lane, and an oncoming
     * car on a left. Those are the ambient rules for sharing a junction politely, and a car being
     * driven like this is not sharing it.
     *
     * So it barges through, and the consequence is the point: `sim/collisions.js` is armed for
     * exactly as long as this is true, so entering a junction that has something in it is a
     * *wreck*, not a wait. That is what makes the mode risky rather than merely fast — the reason
     * to lift off the button is that you can see what you are about to hit, not that the sim will
     * quietly stop you.
     *
     * `car.boost` rather than `fullPower`, so it stays true through the cooldown tail alongside
     * every other boost-only hazard rule. Letting go does not buy a car that starts yielding
     * again any more than it buys one that stops being crashable.
     *
     * ...and the drift launch and Mega Air barge however the pill is held, for the reason they
     * keep the priority hold: the far bank's junction goes by *underneath* them. Off the pill, a
     * stranded car in that box held the taxi at its line in mid-air — the arc is distance-paced, so
     * it hung at the apex with the hang's slow-mo at its deepest until the floor walked it down
     * (Tyler, 2026-10-27: "I get stuck in a slow mo version at the apex"). Measured over 150 staged
     * Mega Airs in traffic with Loco let go 0.3s in: the worst flight took 6.0s of wall clock
     * against 1.4s held, and after this none took more than 2.4s.
     */
    const bargesThrough = (car) => car.boost || onDriftLaunch(car);

    /**
     * A cop summoned to stand beside one already blocking this junction (`joinBlock`, set by
     * game/robbery.js) is let into the held box, on any light. That is the one car the hold is
     * *for*: nothing else can have entered since the first cop stopped — `heldAt` refused them and
     * the roadblock itself was refused while anything was mid-turn — so the box holds only that
     * cop, and robbery.js only sets `joinBlock` on a car whose arc it has already checked clear of
     * it. Counted with the chase's sanctioned reds, not as a violation.
     */
    const joinsBlock = (car) => car.joinBlock != null && car.joinBlock === `${car.i},${car.j}`
      && heldAt.has(car.joinBlock);

    /**
     * A junction the game layer has closed outright (`sealJunction`) — the robbery's arrest, where
     * the cops circle the robber inside the box. The circling cops are staged, so nothing in here
     * sees them; this is what keeps traffic from driving through them. Its own set rather than more
     * entries in `heldAt`, because a boosting taxi barges a stranded car and must not be let off a
     * seal on the same terms — see below. The patrol chasing the taxi away from the drop-off is held
     * like anyone else: it was let through at first, and followed the taxi straight through the
     * circling cars (measured, on 2 seeds in 12).
     *
     * The game layer only closes the box once the taxi is well clear of it (`TAXI_CLEAR` in
     * game/arrest.js), because the first cut sealed it on the frame the robber was delivered —
     * usually with the taxi still short of the line, which parked the getaway car at the scene of
     * its own arrest. A boosting taxi still barges through, into the cops, which is a bump.
     */
    const sealedFor = (car) => {
      const key = `${car.i},${car.j}`;
      return (sealed.has(key) && !bargesThrough(car)) || car.holdAt === key;
    };

    /**
     * Swap a crossing for the exit `car.lateTurn` asks for, if it still can be.
     *
     * The hold line is where a car commits, but it sits `STOP_SETBACK` short of the junction and the
     * run-up from one to the other is the same straight line whatever the car does next. So a
     * crossing still in its `leadIn` can take another exit by replacing everything *after* the run-up:
     * the arc, the exit, `dOut`. `hold` and `entry` are untouched and `turnT` is rescaled so the
     * distance travelled is too — the car does not move on the frame it changes its mind.
     *
     * Everything the line would have asked of that turn is asked again here, because skipping it is
     * the one way this could let the taxi do something the line would have refused: the left-turn
     * yield and don't-block-the-box, both waived for a boosting taxi exactly as at the line. The
     * signal needs no second look — the car crossed on the green for its approach, and a turn out of
     * that approach runs on the same one. A refusal leaves the crossing and the fallback route
     * `main.js` already installed, which plans from the junction after this one.
     *
     * Routed play only ever asks to turn a straight crossing (`crossingOrigin` in game/route.js).
     * The steered taxi asks for any change — a turn back to straight, a right for a left — because
     * a stick pushed a beat late used to be overruled by the turn already committed at the line,
     * and the car turned one way with the stick plainly pointing the other (Tyler, 2026-11-24).
     * Its ask is tagged `force` and skips the yield and the box check as a boosting taxi does —
     * "we should let users do that. they'll just ram into a car but they'll be in total control".
     */
    const retakeCrossing = (car) => {
      const late = car.lateTurn;
      car.lateTurn = null;
      if (!car.turn) return;
      // Not in the air on Big Air: the flight was launched on the promise of crossing straight on,
      // and the re-plan its own detour asks main.js for (`bigAirDetour`) offers exactly this swap —
      // in the game it took the corner back on the next frame and bent the arc sideways mid-air.
      if (car.hopBig && car.hopFrom != null) return;
      const travelled = Math.min(car.turnT, 1) * car.turnLen;
      if (travelled >= car.leadIn) return;
      const next = exitToward(net, car.lane, late[0]);
      if (!next || next === car.turn || next.hand === car.turn.hand
        || closedLanes.has(next.outLane)) return;
      const exitLane = net.laneById.get(next.outLane);
      if (!bargesThrough(car) && !late.force) {
        if (next.hand === 'left' && leftYieldBlocked(car)) return;
        if (exitLaneFull(car, exitLane)) return;
      }
      car.turn = next;
      car.exit = exitLane.path.at(0);
      car.control = next.control;
      car.dOut = net.dirOfLane(exitLane);
      car.turnLen = car.leadIn + arcLength(car.entry, car.control, car.exit, next);
      car.turnT = travelled / car.turnLen;
      car.route = late.slice(1);
      // The look-ahead past a pickup is tagged on the array as a count from its end (`carryOn` in
      // game/route.js), and `slice` makes a new array without it.
      if (late.onward) car.route.onward = late.onward;
      car.routeConsumed = false;
    };

    /**
     * Everything that can refuse this car at the line *other* than the signal, asked while it is
     * still far enough out to stop for the answer.
     *
     * The signal was always read on approach — that is what lets a car slow for a red rather than
     * arrive at it. The other three refusals were only ever asked on arrival, and the only way to
     * obey one there is to stop where you stand: the car is pinned to the hold line with its speed
     * untouched. Ambient traffic gets away with that because it arrives at cruise and the block
     * usually clears in a frame or two. A boosting taxi arrives at 18.7 u/s and does not: it froze
     * on the spot with the engine still at full, no nose dip, the wheels still turning and the Loco
     * weave still sliding it sideways, then snapped back to top speed the instant the box cleared.
     * That is the "gas being cut" stutter, and the multi-second version of it is the taxi looking
     * stuck at an intersection it supposedly owns.
     *
     * Asked only about a turn the car is actually committed to. A routed car — the taxi — knows its
     * next exit, so its answer is exact. An unrouted one has not rolled its dice yet, so it slows
     * only when *every* exit is blocked and no roll can save it; anything narrower would have cars
     * braking for a turn they were never going to take.
     */
    const entryRefused = (car) => {
      if (bargesThrough(car)) return false;
      // An engine on a call slows for a box that will not have emptied by the time it is there, and
      // rolls on as it does. Asked only at the line, it went from 10 u/s to nothing in one frame.
      if (car.onCall && sirenHoldAt(car.i, car.j)?.car === car
        && crossingFor(car, (car.lane.length - STOP_SETBACK - car.s) / Math.max(car.v, 1))) return true;
      // A car stranded mid-turn: cross traffic released into the junction drives through it.
      if (heldAt.has(`${car.i},${car.j}`) && !joinsBlock(car)) return true;
      if (sealedFor(car)) return true;

      const routed = car.route?.length ? exitToward(net, car.lane, car.route[0]) : null;
      if (routed) {
        if (routed.hand === 'left' && leftYieldBlocked(car)) return true;
        return exitLaneFull(car, net.laneById.get(routed.outLane));
      }
      // A junction with no legal exit at all holds forever, so `every` over an empty list
      // answering "refused" is the right answer rather than an edge case to special-case.
      return car.lane.exits.every((id) => exitLaneFull(
        car, net.laneById.get(net.turnById.get(id).outLane),
      ));
    };

    // --- Passing: the boosting taxi goes round, on the wrong side of the road.
    //
    // The offer stands only where a pass can physically finish — see PASS_* above. The player
    // takes it by *keeping the button down*, which is the whole control: holding through a car in
    // front means "go around it", and letting go means "tuck in behind". No new control on a HUD
    // that has deliberately few, and the button becomes a decision at the one moment it currently
    // makes none.
    //
    // Keyed on the button actually being held rather than on `car.boost`, which is the one place
    // in the file that wants the narrower flag: every other boost-only rule stays armed through
    // the cooldown tail because those are *hazards*, and hazards should outlive the release. This
    // is an input. Letting go has to steer the car back.
    /**
     * Is the oncoming lane empty for `sight` units in front of `car`, for a pass that swings it
     * `lateral` across? Asked by the taxi's overtake and by a cop's overtake *of* the taxi, which
     * borrow the same lane on the same terms.
     */
    const oncomingClearFor = (car, sight, lateral, turningIn = false) => {
      const sign = dirSign(car.d);
      const facing = opposite(car.d);
      for (const other of cars) {
        if (other === car || other.crashed) continue;
        // `turningIn` also counts a car part way round a corner onto this road, heading into the
        // borrowed lane. The cop's pass asks it; the taxi's was tuned without it and keeps that.
        const coming = other.d === facing
          || (turningIn && other.state === 'turn' && other.dOut === facing);
        if (!coming) continue;
        const along = isXAxis(car.d) ? (other.x - car.x) * sign : (other.z - car.z) * sign;
        if (along < 0 || along > sight) continue;
        // On this road rather than a parallel one. Measured against the far lane's centre plus
        // a body, *not* the road's half-width: on an ordinary street the opposing lane centres
        // are 2·LANE apart, which is exactly HALF_ROAD, so a bound of HALF_ROAD sat precisely
        // on the car being looked for and the weave alone was enough to push it out of sight.
        // The next road over is PITCH (20) away, so there is a lot of daylight before this
        // catches the wrong car — on a divided arterial too, where `lateral` is 6.67.
        const side = Math.abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x);
        if (side <= lateral + CAR_W) return false;
      }
      return true;
    };

    // The nearest truck in front of the boosting taxi, by its body rather than by lane bookkeeping.
    //
    // `leaderDist` walks the lanes straight on, so a truck crawling round the same corner the taxi
    // is about to take, or one whose tail is still in the box after it turned off, is not the
    // taxi's leader and nothing brakes for it. A car in that spot gets rammed and scatters; a truck
    // is heavy, takes the hit and keeps crawling, and the taxi recovers and hits it again (see
    // `rams`). So against trucks only, the taxi brakes for the body it can see: anything heading
    // within ~70° of its own heading, ahead of its nose and inside the collision envelope sideways.
    // Cross traffic is left out on purpose — barging a junction is the mode's own risk
    // ([nothing stops the taxi](docs/traffic.md#nothing-stops-the-taxi)).
    taxi.truckAhead = null;
    taxi.truckRoom = Infinity;
    if (taxiActive && taxi.boost && taxi.hp != null) {
      for (const other of cars) {
        if (!other.isTruck || other === taxi || other.crashed) continue;
        if (Math.abs(other.x - taxi.x) + Math.abs(other.z - taxi.z) > TRUCK_SCAN) continue;
        // Part way round a corner the taxi's own heading points off the side of the road it is
        // turning onto, so a truck headed for the same road — on it already, or crawling round the
        // same corner ahead — is measured as the crow flies from the taxi's nose instead.
        const exit = taxi.state === 'turn' ? taxi.turn?.outLane : undefined;
        // Not while the taxi is out in the oncoming lane, though: the lane bookkeeping still puts an
        // overtaking taxi on its own lane, so a truck it is passing straight across a junction is
        // "on the same exit", and `bodyClearance` — a straight line, blind to which side the truck
        // is on — measured it 1-2 units off the taxi's nose from four units across the road. That
        // held the taxi to the truck's speed plus a few u/s through every junction of a truck pass:
        // the biggest single loss of pace in one, measured, and the "hesitating alongside a truck"
        // Tyler reported (2026-10-14). Out of the lane, the heading test below asks properly.
        // `?passpace=classic` keeps the old reading.
        const onExit = exit !== undefined && (seesLeader(taxi) || !passPaced)
          && (other.state === 'turn' ? other.turn?.outLane : other.lane?.id) === exit;
        // In front, not alongside — and the test has to be one the truck would agree with, or the
        // two wait for each other. Two bodies shoved level by a bump share a lane at the same `s`,
        // the truck holds for the taxi as its leader, and a taxi that held for the truck in turn
        // parked the pair there for the rest of the run; the same happened with both merging onto
        // one exit lane (measured: 2 runs in 24, ~80s each). So on a shared exit the truck has to be
        // further round than the taxi, and otherwise the taxi's centre has to be behind its tail.
        if (onExit) {
          if (toExit(other) >= toExit(taxi)) continue;
        } else {
          if (Math.cos(other.yaw - taxi.yaw) < TRUCK_SAME_WAY) continue;
          const ahead = (other.x - taxi.x) * Math.cos(taxi.yaw) - (other.z - taxi.z) * Math.sin(taxi.yaw);
          if (ahead < vehicleHalfLen(other)) continue;
        }
        const room = onExit ? bodyClearance(taxi, other) : envelopeRoom(taxi, other);
        if (room < taxi.truckRoom) { taxi.truckRoom = room; taxi.truckAhead = other; }
      }
    }

    if (taxiActive) {
      const gap = leaderDist.get(taxi);
      // Published for the overtake combo, which arms only behind a car.
      taxi.passGap = gap ?? Infinity;
      taxi.passLeader = leaderOf.get(taxi) ?? null;
      // ...and round a corner it has to see the car it is turning *towards*. For the first part of
      // a real turn the taxi is still listed in the lane it came from (see the lane lists above),
      // whose look past the junction runs straight on — so the leader it reports is either nothing
      // or a car across the box it is not going to follow, and the car waiting just round the
      // corner is invisible until the arc is 60% done. The combo checks `passGap` at the release
      // and at the re-press, so a blip thrown on the way into a corner was dropped without a word:
      // staged with a car or a parked truck 3-10 units round a corner, a blip at the start or the
      // middle of the turn armed **0 of 24** times, against 15 of 12-and-12 thrown on the exit.
      // That is the fire engine parked just round the corner (Tyler, 2026-10-26) and "it's hard to
      // overtake a car around a corner". Only the combo's reading changes; car-following still
      // queues on the entry lane, and the pull-out itself still waits for the lane.
      //
      // The same holds on the run-up, while the route turns at the junction ahead: whatever the
      // straight-on look finds past the box is not on the taxi's way, and the car round the corner
      // is. A car still in the lane before the box is the leader either way and keeps it.
      const cornerTurn = taxi.state === 'turn'
        ? (taxi.turn && taxi.turn.hand !== 'straight' && taxi.turnT < 0.6 ? taxi.turn : null)
        : taxi.state === 'drive' && taxi.route?.length && taxi.route[0] !== taxi.d
          && !(gap <= taxi.lane.length - taxi.s)
          ? exitToward(net, taxi.lane, taxi.route[0])
          : null;
      const roundLane = cornerTurn && net.laneById.get(cornerTurn.outLane);
      if (roundLane) {
        // How far the taxi still has to go to reach the start of the lane it is turning onto.
        const toCorner = taxi.state === 'turn' ? toExit(taxi) : taxi.lane.length - taxi.s + cornerTurn.length;
        const round = ahead(roundLane, -toCorner, LOOKAHEAD).find((n) => !outOfLane(n.car));
        taxi.passGap = round?.gap ?? Infinity;
        taxi.passLeader = round?.car ?? null;
      }
      const locoHeld = taxi.boost && !taxi.boostEasing;
      // A dodge (`findDodge`) latches its own swing for as long as the offset is out, because it
      // may have to go wider than the lane centre, or the other way, to clear what it is going
      // round — see `passLateral` below the decision.
      if (!taxi.passing && !(taxi.pass > 0)) taxi.dodgeLateral = null;
      // Something stood in the junction ahead that the combo could dodge. Published, like
      // `passGap`, for game/overtake.js, which arms on either. Looked for only in Loco Mode
      // and the taxi in its lane — a pass under way is already out there. `boost` rather than
      // `locoHeld`, so the blip itself, the pill up, still sees it: the combo reads it on the re-press.
      const dodge = dodgeOn && taxi.boost && taxi.state === 'drive' && !taxi.passing && !(taxi.pass > 0)
        ? findDodge(cars, taxi, passLateralOn(taxi))
        : null;
      taxi.dodgeGap = dodge?.gap ?? Infinity;
      // A pass needs somewhere to go and somewhere to finish: an oncoming lane to borrow, and a
      // route that carries straight on rather than turning out of the manoeuvre half way through.
      // `route[0]` advances as each junction is consumed, so this goes false by itself on the far
      // side of the junction the pass crossed, and the tuck-in starts with a lane still to do it.
      // Somewhere to go and somewhere to finish: an oncoming lane to borrow, and a route that
      // carries straight on through the junction ahead rather than turning out of the manoeuvre
      // half way through. `route[0]` is consumed as each junction is crossed, so this goes false
      // by itself on the far side of the one the pass spanned — and the tuck-in gets a whole
      // lane to happen in, against the PASS_FADE it needs.
      //
      // One junction, not two. Two was tried, on the grounds that a pass wants more road than one
      // buys, and it is worse than either: a taxi with exactly two fails the test after crossing
      // the first and abandons the pass mid-manoeuvre — 3 of every 4, measured. Sizing the
      // manoeuvre to the road with PASS_TRIGGER is what fixed it instead.
      //
      // A taxi with no route at all is cruising on the dice, and it used to be refused outright —
      // `route[0]` is undefined — which made boosting between fares a rear-end every time. It
      // counts as carrying straight on wherever straight on exists, and the junction honours that
      // by sending an unrouted taxi that is out of its lane straight across (the exit roll below).
      //
      // **A route that turns does not refuse the pass any more.** It was the refusal behind 92% of
      // the frames a boosting taxi spent within PASS_TRIGGER of a car on a lane — measured over 24
      // cities — and every one of those frames was a rear-end, because a taxi with no way round
      // rams (`rams`). "Boost behind a car and you go round it" was the rule, and the route made
      // it a lie most of the time. Now the pass goes ahead, the taxi carries straight on through
      // the junction its route wanted to turn at (the exit roll below: a corner from the oncoming
      // lane still peels the car off its arc), and main.js re-plans from the far side
      // (`taxi.detoured`). Holding boost behind a car is the player choosing the detour.
      const turnsAhead = Boolean(taxi.route?.length) && taxi.route[0] !== taxi.d;
      // The back part of a corner is asked about the road it is turning onto, not the one it came
      // off: `car.lane` and the grid fields stay on the entry lane for the whole turn, and by here
      // the taxi is already listed on the exit lane and following whatever is on it (see the lane
      // lists). This is where a car parked just round a corner stops the taxi — nose in the box,
      // tail of the car at the start of the lane — so it is also where the combo has to be able to
      // pull out (`cornerOut` below).
      const cornerLane = taxi.state === 'turn' && taxi.turn && taxi.turn.hand !== 'straight'
        && taxi.turnT >= 0.6 ? net.laneById.get(taxi.turn.outLane) : null;
      const [roadI, roadJ] = cornerLane ? gridOf(net, cornerLane.to) : [taxi.i, taxi.j];
      const roadD = cornerLane ? net.dirOfLane(cornerLane) : taxi.d;
      const room = Boolean(exitToward(net, cornerLane ?? taxi.lane, roadD))
        && Boolean(net.laneByGrid(opposite(roadD), roadI, roadJ));
      // Hysteresis: pull out when the leader starts costing speed, stay out until it is properly
      // behind. Without the second number the taxi flutters in and out around the trigger. Not
      // with a turn ahead, though: staying out for whatever is next within PASS_SUSTAIN would chain
      // one detour into the next, so there the pass is for the car it pulled out for and nothing
      // further back than PASS_TRIGGER.
      const near = gap !== undefined
        && gap < (taxi.passing && !turnsAhead ? PASS_SUSTAIN : PASS_TRIGGER);
      // Only re-decided on a lane. Every pass spans a junction by construction — 32 units of
      // manoeuvre against a 12-unit lane — so re-deciding mid-crossing would drop the commitment
      // in the middle of exactly the manoeuvre it exists to hold, and hand the leader brake and
      // the scatter back at the worst possible moment. There is nothing to decide there anyway:
      // the offset is frozen through a junction, so the taxi comes out the far side on the side
      // of the road it went in on, and the next lane re-asks the question with `route[0]` already
      // advanced to the step beyond.
      // No judgement about the leader or the oncoming lane. There used to be two more gates here —
      // refuse to pull out around a leader turning across the borrowed lane, and refuse while an
      // oncoming car was within `PASS_SIGHT` — and between them they took a third of all passes
      // off the table. They were tuned while any contact ended the run; with hit points a bad pass
      // is a bump the player chose, and a pass that silently refuses reads as the button not
      // working and turns into a rear-end (`rams` below). Holding boost behind a car *is* the
      // decision to go round it, and what happens next is on the player. docs/traffic.md has the
      // measurements the gates were built on.
      const leader = leaderOf.get(taxi);

      // Still bodily alongside the car it pulled out for? Then the manoeuvre is not over, whatever
      // the lane arithmetic says. `leaderDist` stops reporting that car the instant the taxi's
      // *centre* goes past its centre, which drops `near`, which drops the commitment — and the
      // taxi then cut back across the nose of a car it was level with. Measured against the latched
      // target in world space instead, and held until it is `PASS_CLEAR` behind, which is the only
      // definition of "past it" a body has.
      const alongside = () => {
        const mark = taxi.passTarget;
        if (!mark || mark.crashed) return false;
        // A peek is over once the turner is out of the taxi's lane, wherever it is along it.
        if (peekOn && taxi.dodgeLateral < 0 && clearOfLane(taxi, mark)) return false;
        const sign = dirSign(taxi.d);
        const rel = isXAxis(taxi.d) ? (mark.x - taxi.x) * sign : (mark.z - taxi.z) * sign;
        // A truck's front circle is `truckExtra` further forward than a car's, so it is that much
        // further to clear.
        return rel > -(PASS_CLEAR + truckExtra(mark));
      };

      // Whether there is a way round the car in front right now — the same conditions the pull-out
      // below asks, minus `near`. Read by `rams()`: where this is false, a taxi with hit points
      // stops following the leader and drives into it. Only the road itself can say no now —
      // and, where main.js runs the overtake combo (game/overtake.js), the player: a taxi held
      // behind a car without throwing it rams the car, so the choice is the combo or the brake
      // (Tyler, 2026-10-06; it tailgated first and that let you sit there for free). A truck is
      // still tailgated rather than rammed (`rams`), for the reason given there.
      //
      // Two things are not rams even so (Tyler, 2026-10-06: "really hard to execute"). The blip
      // itself — the pill is up for it, and a taxi that drove into the car *because the player was
      // throwing the combo* was 1 in 6 of a bot's attempts at a clean 180ms blip. And an armed combo
      // waiting for a way round: the player asked to pass, and a ram there reads as the game eating
      // the input. Both tailgate instead, for as long as the blip or the arm lasts.
      //
      // And a car the taxi has only just caught (`passGrace`, game/
      // overtake.js): most cars come into range too late to react to before the ram.
      const asking = taxi.passArmed === true || taxi.passPending === true || taxi.passGrace === true;
      // The stick's lane (`stickLane`, game/steer.js): steered by the stick, the overtake is a flick
      // out and a flick back, and the lane is the player's. Out, the taxi has a way round whatever
      // is in front; in, behind a car with Loco held, it rams — as with the combo unthrown — once
      // the grace for a newly caught car is spent.
      const stickLane = taxi.stickLane;
      // The stick only needs a lane to borrow: the pass is free to end in a corner, taken from the
      // oncoming lane (game/steer.js), so a T ahead does not refuse it the way it refuses the combo.
      // The lane borrowed is this street's own oncoming one, the lane *leaving* the junction ahead
      // the other way. It asked `laneByGrid`, the lane arriving at that junction the other way, which
      // is the street on the far side of it: every street running into a T, or up to the river where
      // no bridge carries on, refused the stick out. tools/steer.mjs met it when the 22.5 pitch
      // sent its loop of lefts round a block with two such sides (6 of 11 lefts taken).
      const stickRoom = Boolean(net.laneOutByGrid(opposite(roadD), roadI, roadJ));
      taxi.canPass = stickLane !== undefined
        ? gap !== undefined && ((stickLane === 'out' && stickRoom) || taxi.passGrace === true)
        : (locoHeld || taxi.passPending === true) && gap !== undefined
          && (room || asking)
          && (taxi.passArmed !== false || taxi.passing || asking);

      // ...except a thrown combo (`setOvertakeStyle`), which may pull out half way across a
      // straight-through crossing as well as on a lane. Behind a truck the taxi spends a good
      // share of its time in the box — 8 units of crossing to a 12-unit lane — and a combo that
      // landed there armed and then waited for the far side read as the combo not working (Tyler,
      // 2026-10-19: "the combo can't be activated" behind a truck). A straight crossing has no arc
      // for the offset to peel the car off (see `crossingStraight` below), so nothing stops it.
      const thrownInBox = overtakeDumb && taxi.passArmed === true && !taxi.passing
        && taxi.state === 'turn' && taxi.turn?.hand === 'straight';
      // ...and on the back part of a corner, for the car parked just round it. Staged with a truck
      // stopped 3-6 units into the lane past a left turn, the taxi came to rest at turnT ~0.8 with
      // its nose on the truck's tail and an armed combo that could never fire, because it only
      // decides on a lane or a straight crossing and the taxi never reached either: "unable to
      // overtake the fire truck" (Tyler, 2026-10-26). By turnT 0.6 the heading is most of the way
      // round, and the offset is perpendicular to it, so what it draws is a curve parallel to the
      // arc, not a car peeled off it.
      //
      // Only for the car the combo was thrown at (`passArmedFor`, game/overtake.js), and only while
      // it is actually in the way: close, and parked or creeping (DODGE_CREEP, the swerve's test
      // for the same thing). Anything moving the taxi passes on the lane as before. Without both, a
      // combo armed behind one car and carried into the next corner on its OVERTAKE_ARM_WINDOW fired
      // there at whatever was ahead — a queue at the next red, mostly — and into the cars waiting at
      // the junction in the lane it borrows: the overtake bot (tools/overtakecases.mjs, 24 cities)
      // pulled out in 13 corners and bumped something in 6, and its bump rate went 15% to 25%.
      const cornerLeader = leaderOf.get(taxi);
      const cornerOut = overtakeDumb && taxi.passArmed === true && !taxi.passing && cornerLane !== null
        && near && cornerLeader !== undefined && cornerLeader === taxi.passArmedFor
        && cornerLeader.v < DODGE_CREEP;
      // Steered by the stick, out is out for as long as the player leaves it there and the road has
      // an oncoming lane: no leader needed, no Loco held, no `alongside` — tucking back in level with
      // a car is the player's call too. Decided on a lane or a straight crossing, like the thrown
      // combo; through a corner the offset stays frozen as for any pass.
      if (stickLane !== undefined) {
        const decides = taxi.state === 'drive' || (taxi.state === 'turn' && taxi.turn?.hand === 'straight');
        if (decides) {
          const was = taxi.passing;
          taxi.passing = stickLane === 'out' && stickRoom;
          if (taxi.passing && !was) {
            taxi.passTarget = leader ?? null;
            if (leader) taxi.overtakes += 1;
          }
          if (!taxi.passing) taxi.passTarget = null;
        }
      } else if (taxi.state === 'drive' || thrownInBox || cornerOut) {
        const was = taxi.passing;
        // Pulling out wants the overtake combo (game/overtake.js) where main.js runs one — a blip
        // off the pill and back on behind the car. `passArmed` undefined is the old rule, holding
        // is enough, which the passing lab and the probe still drive. Staying out does not ask.
        // Thrown dumb (`setOvertakeStyle`), the combo pulls out the frame it arms, whatever is
        // ahead and however far, and stays out on the same terms as any pass.
        const thrown = overtakeDumb && taxi.passArmed === true;
        // A car close ahead part way round a left (`peekOn`), with its tail still in the lane, is
        // peeked round. Anywhere else — a block ahead, or already out of the taxi's lane — the
        // combo goes into the oncoming lane like any other, across the turner's arc, and braking
        // or hitting it is the player's call (Tyler, 2026-10-25: "they are in control").
        //
        // Asked of every car off this lane as well as the leader, because the leader bookkeeping
        // lets go of a turner a little way into its arc, long before its tail is out of the lane.
        // Matched on the lane each came in on: a car part way across a junction may already be
        // carrying its exit lane as `lane`.
        const inLane = taxi.state === 'turn' ? taxi.turn?.inLane : taxi.lane.id;
        const turners = peekOn && thrown && !was
          ? cars.filter((c) => c !== taxi && !c.crashed && turningLeft(c)
            && (c === leader || c.turn.inLane === inLane))
          : [];
        const sign = dirSign(taxi.d);
        const aheadOf = (c) => (isXAxis(taxi.d) ? c.x - taxi.x : c.z - taxi.z) * sign;
        // A cop too (Tyler, 2026-10-25: "just treat all cars the same"): one part way round a left
        // is leaving the lane like anyone else.
        const turner = turners.find((c) => !clearOfLane(taxi, c)
          && aheadOf(c) < PASS_TRIGGER + CAR_LEN) ?? null;
        // And a peek stays out for its own turner only, never chaining on to the car behind it.
        const peekingOut = peekOn && taxi.dodgeLateral < 0;
        const passes = thrown
          ? room && (!was || (near && !peekingOut))
          : room && near && taxi.passArmed !== false && !turningAcross(leader);
        // A dodge wants the combo itself, never the lab's holding-is-enough rule, and pulls out
        // DODGE_LEAD short of the change's own length from the blocker — see `findDodge`.
        const dodges = !thrown && !passes && room && dodge !== null && taxi.passArmed === true
          && dodge.gap < PASS_FADE * (Math.abs(dodge.lateral) / PASS_LATERAL) + DODGE_LEAD;
        taxi.passing = locoHeld && ((taxi.passing && alongside()) || passes || dodges);
        // Latched on the frame the taxi pulls out and held for the whole manoeuvre, rather than
        // re-read per frame: half way through a pass the taxi is *ahead* of this car in lane
        // coordinates, so `leaderOf` has already moved on to whatever is in front of them both.
        if (taxi.passing && !was) {
          taxi.passTarget = (dodges ? dodge.car : turner ?? leader ?? dodge?.car) ?? null;
          if (dodges) {
            taxi.dodgeLateral = dodge.lateral;
            taxi.dodges += 1;
          }
          // Round a car actually turning left, the peek round its right instead (see `peeking`).
          // Only a car in its arc (`turner`, `peekOn`): never the blinker, which lingers
          // SIGNAL_LINGER after a turn and promises nothing the player can check — a car waiting
          // at its line to turn is passed in the oncoming lane like any other.
          //
          // `?peek=classic` is the blinker rule as first built, which left cops out: a peek waits
          // beside the turner's tail for it to swing away, and a cop blocking or chasing is not
          // going anywhere it signals (Tyler, 2026-10-20, a clip).
          const blinkerPeek = !peekOn && thrown && leader && taxi.passTarget === leader
            && leader.signalHand === 'left' && !leader.police;
          if (turner || blinkerPeek) {
            taxi.dodgeLateral = -peekLateral();
            taxi.peeks += 1;
          }
          taxi.overtakes += 1;
        }
        if (!taxi.passing) taxi.passTarget = null;
      }

      // Paced by distance, because a time-paced offset slides a stopped car sideways.
      //
      // Frozen through a *corner*, because a lane change running through one would peel the car off
      // its own Bézier arc — but **not** through a straight-through crossing, which is the trap
      // again: `state === 'turn'` covers every junction transition, and freezing on all of them
      // meant that since every pass spans a junction by construction, most passes stopped dead
      // half way across the road. Measured at the default gap, the taxi parked at `pass` 0.66 —
      // `z = −0.9`, near enough exactly the centreline, which docs/traffic.md calls the single
      // worst place on the road — and drove the whole 8 units of the junction like that before
      // resuming. That is most of what "the passing motion feels very angular" was: not the ramp's
      // shape but a hole punched in the middle of it.
      //
      // A straight-through crossing has no arc to peel off. Its path is a straight line and its
      // yaw is constant, so the offset composes with it exactly as it does on a lane.
      //
      // And not through the back part of a corner the combo pulled out on (`cornerOut`), for the
      // same reason: there the offset is a parallel curve, and freezing it would park the taxi
      // half out behind the car it is trying to get round.
      const crossingStraight = taxi.state === 'turn'
        && (taxi.turn?.hand === 'straight' || (cornerLane !== null && (taxi.passing || taxi.pass > 0)));
      const rolled = (taxi.state === 'drive' || crossingStraight) ? taxi.v * dt : 0;
      const delta = (taxi.passing ? 1 : 0) - taxi.pass;

      // --- Getting out of the lane from a standing start.
      //
      // Distance pacing has one hole in it, and it is exactly the hole this manoeuvre falls down:
      // a taxi held up by the car in front has no road to pace against, so the swing that would
      // free it can never begin. Behind a queue at a red that is a deadlock in both directions —
      // it cannot move because it is in the lane, and it cannot leave the lane because it cannot
      // move — and it is what "hitting boost at a light does nothing" actually is.
      //
      // So while the ramp is *in flight*, it is credited with road at `SPEED` however slowly the
      // taxi is really going: the swing takes about as long as it takes at ordinary cruise, 0.8s
      // for the full lane, whether the car is doing 22 u/s or standing still. That is the one place
      // a lane-relative offset may advance without the car moving, and the distinction from the
      // weave — which learned this lesson the other way round, twice — is that the weave is
      // *involuntary*: it has no business sliding a car sideways at a red, and a settled `pass` of
      // 0 or 1 has `delta === 0` and gets no credit here either. What moves is a lane change the
      // player is holding the button for, and a car that cannot start one is a car that cannot
      // overtake anything it is actually stuck behind.
      //
      // It is not a hovercraft in practice: `boostGap` lets the taxi nose forward as the offset
      // grows, so most of a standing pass is real road. The floor covers the first tenth of a
      // second, before there is any.
      const ds = delta !== 0 && (taxi.state === 'drive' || crossingStraight)
        ? Math.max(rolled, SPEED * dt)
        : rolled;
      // The fictional part of it, published so the front wheels can be paced by the same road the
      // crab angle is. Without this the body slews 40° out of the queue with the wheels pointing
      // dead ahead — `steerToward` is distance-paced too, and for its own good reason (a car held
      // at a red keeps the lock it rolled up with), which a standing lane change is the one thing
      // that falsifies.
      taxi.passCredit = ds - rolled;
      // Sized against the road under the taxi, not against a constant — see `PASS_LATERAL`. The
      // fade scales with the swing so the peak crab angle is the same 31° on a 6.67-unit lane
      // change as on a 4-unit one; the manoeuvre just takes proportionally more road (~51 units
      // on a divided arterial against ~32 on a side street), which the boost speed and the
      // straight-on gate below already give it. Read after the decision, so a dodge's first frame
      // swings by its own latched lateral rather than the lane's.
      // A corner taken from the oncoming lane on the stick (game/steer.js) holds its offset through
      // the arc, and the two roads can be different widths — an arterial's swing is 6.67 to a side
      // street's 4 — so it eases from one to the other across the turn. Read the exit road's swing
      // from 60% round instead, as the combo's corner pull-out does, and the taxi jumped 2.56 units
      // sideways on the frame it switched.
      const stickCorner = taxi.stickLane !== undefined && taxi.dodgeLateral == null
        && taxi.state === 'turn' && taxi.turn && taxi.turn.hand !== 'straight' && taxi.pass > 0;
      let stickLateral = null;
      if (stickCorner) {
        const exitLane = net.laneById.get(taxi.turn.outLane);
        const [ei, ej] = gridOf(net, exitLane.to);
        const from = passLateralOn(taxi);
        const to = 2 * laneOffsetFor(net.dirOfLane(exitLane), ei, ej);
        const u = Math.min(Math.max(taxi.turnT, 0), 1);
        stickLateral = from + (to - from) * u * u * (3 - 2 * u);
      }
      const passLateral = taxi.dodgeLateral
        ?? stickLateral
        ?? (cornerLane ? 2 * laneOffsetFor(roadD, roadI, roadJ) : passLateralOn(taxi));
      const passFade = PASS_FADE * (Math.abs(passLateral) / PASS_LATERAL);
      const step = Math.sign(delta) * Math.min(Math.abs(delta), ds / passFade);
      taxi.pass += step;

      // `pass` stays the linear 0..1 *progress* through the change — it is what every gate, test
      // and readout reads, and "how far through the manoeuvre" is a more useful thing for them to
      // ask than a position. The shape lives in what comes off it.
      //
      // The offset is smoothstepped. The yaw is the offset's slope — the same trick the weave uses,
      // and the reason there is nothing to ease here: because the offset is a function of *distance*
      // rather than of time, its slope is exactly the tangent of the steering angle at any speed. So
      // easing the offset eases the steering for free, and a smoothstep's slope starting and ending
      // at zero is precisely what stops the car snapping into and out of its crab angle.
      //
      // `rate` is d(pass)/d(road), which is ±1/PASS_FADE while ramping and 0 otherwise. Taking it
      // from the actual step rather than assuming the constant is what keeps the last, clamped
      // frame of a change honest instead of reporting a full-speed slope for a sliver of movement.
      const rate = ds > 0.0001 ? step / ds : 0;
      taxi.passOffset = passEase(taxi.pass) * passLateral;
      taxi.passSlope = passEaseSlope(taxi.pass) * passLateral * rate;

      // Body roll, from the curvature of that same offset. `passEase`'s second derivative is
      // `6 − 12t`, so this is +1 at the start of a change and −1 at the end whichever way the ramp
      // is running: thrown one way out of the lane, settling the other way into it, and mirrored on
      // the way back. Eased over PASS_BANK_EASE units of road rather than applied raw, because the
      // lateral input really does step and a body that stepped with it would be hinged, not sprung.
      // Mirrored for a dodge out to the kerb, which swings the other way.
      const bankTarget = rate === 0 ? 0 : (1 - 2 * taxi.pass) * Math.sign(passLateral);
      taxi.passBank += (bankTarget - taxi.passBank) * Math.min(1, ds / PASS_BANK_EASE);
    }

    // --- A chasing cop overtakes the taxi, cuts in, and stands on its brakes.
    //
    // The box-in's front half (game/robbery.js owns the junction half). A cop that has caught the
    // taxi from behind does not sit on its bumper: it pulls out into the oncoming lane, draws
    // past, cuts back in and brakes — `roadblock` for `BRAKE_CHECK` seconds — so the taxi is now
    // stopped with a cop in front of it and, as often as not, the stern-chase cops arriving behind.
    // From there the player's choices are the ones the rest of the game already offers: wait it
    // out on the robber's clock, go round it in Loco Mode if the oncoming lane is clear, or ram it
    // (sim/collisions.js — a bump that costs hit points, and the wreck once they are gone).
    //
    // It is the taxi's own overtake, not a second one. The same fields (`pass`, `passOffset`,
    // `passSlope`), the same smoothstepped swing paced by road, the same borrowed-lane test and
    // the same `PASS_CLEAR` before cutting back in — and `seesLeader` already reads the offset, so
    // a cop out of its lane stops following the taxi without being told. What is different is only
    // the gate, and every clause of it is a way this can look wrong:
    //
    //   - the taxi is the car directly in front, and is *slow*: a cop cruises a shade under a
    //     boosting taxi, so pulling out on one would park the cop in the oncoming lane for good;
    //   - both the cop's route and the taxi's carry straight on for two junctions, because a pass
    //     always spans one (see PASS_* above) and a corner mid-manoeuvre would peel the cop off its
    //     arc, or end the pass with the cop still out in the oncoming lane — the taxi turning off
    //     one junction early left a cop cutting back in across a car turning out of that lane;
    //   - there is road for it to cut back into in front of the taxi (`COP_PASS_CUT_IN`);
    //   - the oncoming lane is clear for as far as the whole manoeuvre takes;
    //   - and no other cop is already out there — each ignores its leader while out of its lane,
    //     so a second one following the first round would drive through it.
    //
    // Ambient traffic has no collision test at all (sim/collisions.js only tests the taxi), so
    // anything that went wrong here would be a cop driving *through* a car rather than into it.
    // That is why the gate is this fussy, and why a pass is abandoned — tucking back in *behind*
    // the taxi — if the taxi takes off in Loco Mode or the light ahead turns before the cop is
    // level with it.
    for (const cop of policeCars) {
      // Mid-U-turn it is across the road with its sim position on the far lane — nothing to pass,
      // and a brake check armed there would stop it broadside.
      if (cop.crashed || cop.staged || cop.uturn) continue;
      const lateral = passLateralOn(cop);
      const fade = PASS_FADE * (lateral / PASS_LATERAL);
      // Signed distance the cop is ahead of the taxi, along the cop's own heading.
      const sign = dirSign(cop.d);
      const rel = cop.d === taxi.d
        ? (isXAxis(cop.d) ? (cop.x - taxi.x) : (cop.z - taxi.z)) * sign
        : -Infinity;
      if (cop.state === 'drive') {
        const was = cop.passing;
        const hunting = cop.chase > 0 && !cop.spooked && taxiActive && cop.roadblock === 0;
        if (cop.passing) {
          // Committed: stay out until clear of the taxi's nose. A pass that has gone wrong — the
          // taxi took off on the pill, or the light ahead turned — is abandoned, but a cop that is
          // alongside cannot simply cut back in, because the taxi is in the lane it is cutting
          // into. So it stays out until it is a clear `PASS_CLEAR` behind (a boosting taxi pulls
          // away, which gets it there) or ahead (the light changes back and it is still the faster
          // car). Tucking in from alongside was measured: 1.7 units centre to centre with the taxi.
          // A body length back is enough, since the two cannot then be nearer than that.
          //
          // Something coming the other way is a reason to abandon too, for the same reason the
          // start gate looks so far: nothing but the taxi is ever collision-tested, so an oncoming
          // car meeting a cop out in its lane would drive through it. The gate cannot see a car that
          // turns into the road after the pass has begun.
          // A taxi that has turned off, on the other hand, is not in the lane any more.
          const abandon = !hunting || taxi.boost || !approachSignal(cop, t).open
            || !oncomingClearFor(cop, COP_PASS_ABORT, lateral, true);
          cop.passing = cop.d === taxi.d && rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN);
        } else if (hunting && leaderOf.get(cop) === taxi
            && leaderDist.get(cop) < COP_PASS_TRIGGER
            && taxi.v < cruiseCapFor(cop) * COP_PASS_SLOWER
            && !taxi.boost && taxi.passOffset < 0.5 && approachSignal(cop, t).open
            && cop.route?.length >= 2 && cop.route[0] === cop.d && cop.route[1] === cop.d
            && taxi.route?.length >= 2 && taxi.route[0] === taxi.d && taxi.route[1] === taxi.d
            && Boolean(net.laneByGrid(opposite(cop.d), cop.i, cop.j))
            && !((leaderDist.get(taxi) ?? Infinity) < COP_PASS_CUT_IN)
            && !policeCars.some((other) => other !== cop && other.passing)
            && oncomingClearFor(cop, COP_PASS_SIGHT, lateral, true)) {
          cop.passing = true;
          cop.passTarget = taxi;
        }
        // Back in, in front, having gone round: brake check. Only if it is still the car in front
        // of the taxi — a pass that ended with the taxi turning off has nothing left to block.
        //
        // And only where it can stop *on the lane*. A brake from chase speed takes 6 units and the
        // lane is 12, so a cop that finishes its swing late would otherwise come to rest inside
        // the next junction, where a car turning across it drove straight through it (measured).
        // Short of room it waits for the next lane, still armed.
        if (was && !cop.passing && rel >= PASS_CLEAR) {
          cop.brakeCheckArmed = true;
          cop.brakeCheckHold = BRAKE_CHECK;
          cop.brakeCheckAhead = false;
        }
        // Already in front, having never gone round: the same brake check — see COP_AHEAD_*.
        // Read off `leaderOf` rather than `rel`, so nothing is between the two and the cop is on
        // the taxi's own lane or the one it runs on into, never a parallel street.
        if (hunting && !cop.passing && cop.pass === 0 && !cop.brakeCheckArmed
            && cop.d === taxi.d && leaderOf.get(taxi) === cop
            && leaderDist.get(taxi) < COP_AHEAD_REACH
            && t - cop.brakeCheckAt > COP_AHEAD_GAP) {
          cop.brakeCheckArmed = true;
          cop.brakeCheckHold = BRAKE_CHECK
            + Math.min(COP_AHEAD_WAIT, leaderDist.get(taxi) / Math.max(taxi.v, SPEED));
          cop.brakeCheckAhead = true;
        }
        if (!cop.passing && cop.pass === 0 && cop.brakeCheckArmed) {
          const stopS = cop.s + stopDistance(cop.v);
          if (!hunting || leaderOf.get(taxi) !== cop) {
            cop.brakeCheckArmed = false;
          } else if (cop.brakeCheckAhead && (taxi.state !== 'drive'
              || leaderDist.get(taxi) < COP_AHEAD_NEAR || stopS < COP_AHEAD_MOUTH)) {
            // Not yet — see COP_AHEAD_NEAR/MOUTH. Still armed, so it goes on the first frame
            // both hold, or is dropped with the rest above when the taxi turns off.
          } else if (cop.lane.length - STOP_SETBACK - cop.s > stopDistance(cop.v) + 1) {
            cop.brakeCheckArmed = false;
            cop.roadblock = cop.brakeCheckHold;
            cop.blockAxis = cop.d;
            cop.brakeCheckAt = t;
          }
        }
        if (!cop.passing && cop.pass === 0) cop.passTarget = null;
      }
      // The same distance-paced swing as the taxi's, and frozen through a corner for the same
      // reason — but not through a straight-through crossing, which is where most of it happens.
      // Paced by the road the cop *actually* covered last frame rather than by `v · dt`: a cop
      // held up by the taxi it is tucking in behind keeps its speed but is not granted any road,
      // and pacing off the speed slid it sideways into the taxi while it stood still.
      const straight = cop.state === 'drive' || cop.turn?.hand === 'straight';
      const moved = Math.max(0, cop.travelled - (cop.passFrom ?? cop.travelled));
      cop.passFrom = cop.travelled;
      const ds = straight ? moved : 0;
      const delta = (cop.passing ? 1 : 0) - cop.pass;
      const step = Math.sign(delta) * Math.min(Math.abs(delta), ds / fade);
      cop.pass += step;
      const rate = ds > 0.0001 ? step / ds : 0;
      cop.passOffset = passEase(cop.pass) * lateral;
      cop.passSlope = passEaseSlope(cop.pass) * lateral * rate;
      const bankTarget = rate === 0 ? 0 : 1 - 2 * cop.pass;
      cop.passBank += (bankTarget - cop.passBank) * Math.min(1, ds / PASS_BANK_EASE);

      // Anything coming the other way stands on its brakes for a cop out in its lane. The gates
      // above keep that rare, but not impossible: a cop that is alongside the taxi when something
      // turns into the road cannot abandon, and one that has just got past still has its swing
      // back to do — measured once in 46 passes, an oncoming cop met one head on as it cut in.
      // Stopped, it is a car the cop has to miss rather than one closing at 30 u/s; and a car
      // braking for a police car on the wrong side of the road is what a real one would do.
      if (cop.passOffset > ENVELOPE) {
        const facing = opposite(cop.d);
        for (const other of cars) {
          if (other === cop || other.isTaxi || other.crashed || other.staged) continue;
          if (other.d !== facing && !(other.state === 'turn' && other.dOut === facing)) continue;
          const along = (isXAxis(cop.d) ? other.x - cop.x : other.z - cop.z) * sign;
          if (along < 0 || along > COP_PASS_YIELD) continue;
          const side = Math.abs(isXAxis(cop.d) ? other.z - cop.z : other.x - cop.x);
          if (side <= lateral + CAR_W) other.stun = Math.max(other.stun, 0.3);
        }
      }
    }

    // --- The street racer's drag start (game/race.js).
    //
    // Every street is one lane each way, so two cars facing the same way cannot stand side by side
    // on lanes of their own. The racer stands in the oncoming lane instead, on the taxi's lane at the
    // taxi's arc length with the cop pass's offset already full, and the drag to the first corner
    // decides who gets the lane: it cuts in once it is `PASS_CLEAR` ahead, and drops in behind once
    // the taxi is a body length clear of it. It is the cop's overtake with the trigger taken away —
    // the same fields, swing and `outOfLane` skip — so the two read the same on screen.
    //
    // Only the taxi's own lane counts: a block is 11-12 units of lane, so the drag is settled at the
    // first junction, and once the two are on different lanes the racer swings in wherever it is.
    // It keeps swinging through a corner (the cop freezes there), so a left out of the wrong side is
    // a racer cutting the apex. A *right* would cross the taxi's nose, so game/race.js never plans
    // one off the start; should one turn up while it is still level, it waits for the taxi.
    //
    // The first cut read `rel` off the two cars' headings alone, as the cop does, and braked for any
    // corner. A block is too short for that: the racer sat at the start line until the taxi drove by,
    // and a taxi that did not — the player hesitating, a cop pulling it over — left it there for good,
    // and with the race over it never drove off (Tyler: "racer never left"). Measured headless with an
    // idle taxi: 20 of 24 races stalled, 0 after.
    //
    // **The same swing overtakes mid-race** (`racePass`; Tyler: "can the racer use the overtake
    // combo?"). A racer closing on something slower pulls out into the oncoming lane and goes round
    // it, under the cop pass's gate with one straight junction rather than two (a race route turns
    // so often that two refused most of what it met): the light open, the borrowed lane clear for
    // COP_PASS_SIGHT, room in front of the car it passes, and never past one signalling a left
    // across it. It is measured off the passed car's
    // heading rather than its lane, as the cop's is, because a pass through a straight crossing
    // is on two lanes at once.
    for (const car of cars) {
      if (car.crashed || car.staged || car.free) continue;
      if (!car.dragStart && !car.racePass && car.racer && car.state === 'drive' && !car.uturn
          && car.pass === 0) {
        const leader = leaderOf.get(car);
        // A leader crossing the junction ahead counts if it is going straight on (`state === 'turn'`
        // covers that too — see CLAUDE.md): refusing those refused most of the cars the racer met.
        const ahead = leader && (leader.state === 'drive' || leader.turn?.hand === 'straight');
        if (ahead && !leader.crashed && leader.d === car.d
            && !leader.passing && leader.passOffset < 0.5
            && leaderDist.get(car) < RACER_PASS_TRIGGER
            && leader.v < cruiseCapFor(car) * COP_PASS_SLOWER
            && leader.signalHand !== 'left' && !(leader.isTaxi && leader.route?.[0] === leftOf(leader.d))
            && car.route?.length >= 1 && car.route[0] === car.d
            && approachSignal(car, t).open
            && Boolean(net.laneByGrid(opposite(car.d), car.i, car.j))
            && !((leaderDist.get(leader) ?? Infinity) < COP_PASS_CUT_IN)
            && oncomingClearFor(car, COP_PASS_SIGHT, passLateralOn(car), true)) {
          car.racePass = true;
          car.passing = true;
          car.passTarget = leader;
          car.passFrom = car.travelled;
          stats.racePasses = (stats.racePasses ?? 0) + 1;
        }
      }
      if (!car.dragStart && !car.racePass) continue;
      const lateral = passLateralOn(car);
      const fade = PASS_FADE * (lateral / PASS_LATERAL);
      const sign = dirSign(car.d);
      const target = car.racePass ? car.passTarget : taxi;
      const rel = car.racePass
        ? (target && !target.crashed && target.d === car.d
          ? (isXAxis(car.d) ? (car.x - target.x) : (car.z - target.z)) * sign : -Infinity)
        : car.state === 'drive' && taxi.state === 'drive' && car.lane === taxi.lane && !taxi.crashed
          ? (isXAxis(car.d) ? (car.x - taxi.x) : (car.z - taxi.z)) * sign
          : -Infinity;
      // Held out by game/race.js for the finish, side by side with the taxi facing the way they
      // raced: whatever the gate would say, it stays in the oncoming lane until let go.
      if (car.racePass && car.parkedOut) {
        car.passing = true;
      } else if (car.racePass && car.passing) {
        const abandon = !approachSignal(car, t).open || !oncomingClearFor(car, COP_PASS_ABORT, lateral, true);
        car.passing = rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN);
      } else if (car.state === 'drive' && car.passing) {
        const room = car.lane.length - STOP_SETBACK - car.s;
        // Only while the taxi is *moving*: a right from a standstill crosses the taxi's lane past the
        // hold line, a body length and more in front of a taxi that is level and stopped, and a racer
        // that waited on a taxi going nowhere waited for the rest of the race.
        const short = room < stopDistance(car.v) + CAR_LEN && car.route?.[0] === rightOf(car.d) && car.racer
          && taxi.v > 1;
        const abandon = short || !oncomingClearFor(car, COP_PASS_ABORT, lateral, true);
        car.passing = rel < PASS_CLEAR && !(abandon && rel < -CAR_LEN);
        if (car.passing && short) car.stun = Math.max(car.stun, 0.2);
      }
      const moved = Math.max(0, car.travelled - (car.passFrom ?? car.travelled));
      car.passFrom = car.travelled;
      const ds = moved;
      const delta = (car.passing ? 1 : 0) - car.pass;
      const step = Math.sign(delta) * Math.min(Math.abs(delta), ds / fade);
      car.pass += step;
      const rate = ds > 0.0001 ? step / ds : 0;
      car.passOffset = passEase(car.pass) * lateral;
      car.passSlope = passEaseSlope(car.pass) * lateral * rate;
      const bankTarget = rate === 0 ? 0 : 1 - 2 * car.pass;
      car.passBank += (bankTarget - car.passBank) * Math.min(1, ds / PASS_BANK_EASE);
      if (car.passOffset > ENVELOPE) {
        const facing = opposite(car.d);
        for (const other of cars) {
          if (other === car || other.isTaxi || other.crashed || other.staged) continue;
          if (other.d !== facing && !(other.state === 'turn' && other.dOut === facing)) continue;
          // Not a car already turning in while the racer stands at the line: held mid-junction, it
          // blocked the left the racer was waiting to make, and neither ever moved (1 race in 24).
          if (other.state === 'turn' && car.v < 1) continue;
          const along = (isXAxis(car.d) ? other.x - car.x : other.z - car.z) * sign;
          if (along < 0 || along > COP_PASS_YIELD) continue;
          const side = Math.abs(isXAxis(car.d) ? other.z - car.z : other.x - car.x);
          if (side <= lateral + CAR_W) other.stun = Math.max(other.stun, 0.3);
        }
      }
      if (!car.passing && car.pass === 0) { car.dragStart = false; car.racePass = false; car.passTarget = null; }
    }

    // --- Who is in the boosting taxi's way?
    //
    // Both the lane it is driving and the lane it is about to land in: a queue sitting on the
    // exit point is what turns the don't-block-the-box check below into a dead stop at a green
    // line, which is the second-biggest thing that took Loco Mode's speed away.
    const fleeing = new Set();
    const mark = (source, lane, fromS, range) => {
      for (const { car } of ahead(lane, fromS, range)) {
        // Trucks are exempt — too big to skitter. See the scatter tuning block up top.
        // A chasing cop never scatters *another* cop: four of them converging on the same
        // junction would spend the last block shoving each other down it.
        if (car === source || car.isTaxi || car.isTruck || car.chase > 0) continue;
        fleeing.add(car);
      }
    };

    // The exit lane is measured from behind its start by the same clearance the box check wants,
    // so the cars that would fail that check are exactly the ones told to move.
    const markExit = (source, lane, range) => mark(source, lane, -MIN_GAP * 1.5, range);

    // Whatever is in front of this car, on the lane it is on and the lane its route lands it on.
    // Factored out because two things now clear a lane — the boosting taxi and a chasing cop —
    // and they clear it by exactly the same rule.
    const clearAhead = (car, range) => {
      if (car.state === 'drive') {
        mark(car, car.lane, car.s, range);
        // Only once the junction is close enough to matter — otherwise every car on every road
        // the route touches is fleeing something two blocks away.
        if (car.lane.length - car.s <= range) {
          const turn = exitToward(net, car.lane, car.route?.length ? car.route[0] : car.d);
          if (turn) markExit(car, net.laneById.get(turn.outLane), range);
        }
      } else {
        markExit(car, net.laneById.get(car.turn.outLane), range);
      }
    };

    if (taxiScatter && taxiActive && taxi.boost) {
      // Nothing scatters while the taxi is passing. Scatter's premise is "the car in front is in
      // my way", and a taxi that has committed to going round it has answered that a different
      // way. Left on it defeats the pass outright: a fleeing car runs at SCATTER_SPEED (2.0x
      // cruise, 17 u/s) against the taxi's 18.7, so the ~15 units of relative displacement a pass
      // needs would take nine seconds, against the one a straightaway is worth.
      //
      // *Both* marks, which is not obvious and was got wrong first. Suppressing only the
      // same-lane one measured as an exact no-op — same passes, same completions, to the frame —
      // because on a straight route the "exit lane" *is* the taxi's own lane past the junction,
      // so `markExit` re-marked every car the first call had just been stopped from marking.
      // Skipping both is worth 2.6 -> 3.4 passes/min at ?cars=22.
      //
      // Suppressing here rather than lowering SCATTER_SPEED is what keeps the flee at full
      // strength everywhere it is still the right answer: every car the taxi is *not* going
      // round, which is nearly all of them.
      clearAhead(taxi, SCATTER_RANGE);
    }

    // --- Who is in a chasing cop's way?
    //
    // **This is what the chase actually needed**, and the reason is worth writing down because the
    // first cut got it wrong in a way that measured fine and played as nothing. `CHASE_SPEED` is a
    // *cruise ceiling*, and a ceiling only does something to a car that is otherwise free to reach
    // it — which a cop in this city almost never is. Measured over four events with the taxi
    // boosting: a chasing cop was at or above ordinary cruise for **25-44%** of the chase and
    // averaged **7 u/s against its own 16.1 ceiling**, because it spent the rest following the
    // same ambient queue as everybody else. The headline number said the cops were twice as fast
    // as traffic; on screen they were traffic. Raising the ceiling would not have moved any of it.
    //
    // So a cop clears its lane the same way the boosting taxi does — the same `scatter`, which is
    // already the city's whole vocabulary for "get out of the way". It reads better than it had
    // any right to: the siren is on the roof, the car in front pulls away, and the pack arrives
    // through a gap it opened rather than through one that happened to be there.
    //
    // Half the taxi's reach. Scatter is a *reaction*, and two blocks of it in front of four cars
    // empties the map ahead of the player, which reads as the city fleeing rather than as the
    // police coming. One block is a car noticing what is behind it.
    for (const car of policeCars) {
      if (car.chase > 0 && !car.crashed) clearAhead(car, SCATTER_RANGE / 2);
    }
    // ...and so does a guest answering a call on `chase` — the fire engine on its way in
    // (game/fire.js). Same reach and the same rule: the siren is on, the car in front gets out of it.
    // Not the street racer, which has no siren and goes round instead (RACER_PASS_TRIGGER), and not
    // the celebrity's photographers (game/paparazzi.js): nobody pulls over for a camera.
    for (const car of cars) {
      if (car.guest && car.chase > 0 && !car.crashed && !car.racer && !car.paparazzi) clearAhead(car, SCATTER_RANGE / 2);
    }

    for (const car of cars) {
      // Snaps on, lets go slowly. The flee has to start on the frame the taxi arrives behind, but
      // dropping it the instant the taxi turns off would visibly deflate the car mid-block.
      const target = fleeing.has(car) ? 1 : 0;
      // Pulling over for the siren it is not running for the next corner as well: the two together had cars doing
      // 20 along the kerb.
      if (car.asideT > 0) car.scatter = 0;
      else car.scatter += (target - car.scatter) * Math.min(1, dt * (target > car.scatter ? 12 : 1.2));
    }

    // Published before anyone moves, so every car this frame yields to the same set — see
    // `laneBlocks` above. Only a stop on a lane: a junction block holds the box instead (`heldAt`).
    laneBlocks = [];
    for (const cop of policeCars) {
      // Still swung counts: a cop let go drives out of its 45° over SLEW_RECOVER, and an oncoming
      // cop at chase speed met the body while it was still straightening (0.5 deep, one frame).
      if (cop.crashed || cop.staged || cop.state !== 'drive') continue;
      if (cop.roadblock <= 0 && !(cop.slew > 0)) continue;
      if (!blocksOnCentreline(cop)) continue;
      laneBlocks.push({
        axis: isXAxis(cop.d) ? 'x' : 'z',
        line: isXAxis(cop.d) ? cop.j : cop.i,
        s: along(cop.d, cop.lane.path.at(cop.s)),
        dir: dirSign(cop.d),
      });
    }

    stats.moving = 0;
    stats.waiting = 0;

    for (const car of cars) {
      // Staged alongside crashed: whoever is driving this car by hand owns its position, and the
      // physics below would drag it straight back onto a lane.
      if (car.crashed || car.staged || car.free) continue;

      // A car the taxi has just shunted sits on its brakes until it has gathered itself. Through
      // `braking` rather than a speed clamp of its own, so it gets everything the pedal already
      // means — a dead stop wherever it is, and a hold on the junction if that is inside a box, so
      // cross traffic is not released through it. The taxi's own `braking` belongs to main.js.
      //
      // A cop's `roadblock` is the same pedal held for a different reason. `braking` on a non-taxi
      // is owned entirely by these two timers, so it is re-derived whenever either is running *or*
      // the pedal is still down — the last clause is what lets game/robbery.js release a roadblock
      // early by zeroing it, rather than leaving the car parked on a pedal nobody is holding.
      if (!car.isTaxi && (car.stun > 0 || car.roadblock > 0 || car.braking)) {
        car.stun = Math.max(0, car.stun - dt);
        car.roadblock = Math.max(0, car.roadblock - dt);
        car.braking = car.stun > 0 || car.roadblock > 0;
      }

      // The pull-over, eased on every car every frame so it decays smoothly whether the car is
      // driving, turning, or otherwise skipped by the physics branch below — and its slope, which is what points the nose and the front wheels
      // into the manoeuvre. Taken over the step the car actually drove, so the angle is the one it
      // is really describing; a car shuffling over from a standstill has no slope and keeps its
      // wheels straight, which is exactly what a stopped car does.
      if (!car.isTaxi) stepAside(car, dt);
      const pulloverTarget = blockPulloverFor(car);
      const before = car.pullover;
      car.pullover += (pulloverTarget - car.pullover)
        * Math.min(1, dt * (pulloverTarget > car.pullover ? PULLOVER_RISE : PULLOVER_FALL));
      const pulloverStep = (car.pullover - before) * -PULLOVER_LATERAL;
      const pulloverDs = car.state === 'drive' ? car.v * dt : 0;
      car.pulloverSlope = pulloverDs > 0.0001 ? pulloverStep / pulloverDs : 0;

      // `car.boost` alone drives every boost-only *rule* (weave, tailgate gap, priority junction,
      // red-light running) all the way through the cooldown tail — that's what keeps the risk
      // alive after the button comes up. Actual boost *speed* is narrower: it drops the instant
      // the hold ends, so the taxi coasts back down under ordinary braking instead of holding
      // boost speed for the whole cooldown window — and the overdrive band goes with it, so the
      // top end is only ever held while the button is. That coast-down is also where the nose-dip
      // comes from — the pitch spring downstream reads the resulting deceleration off car.v
      // directly, and from the overdrive top it is a longer, deeper one.
      //
      // ...except on the drift launch, which flies at full power however the pill is held. Big Air
      // is a combo the player has already landed, and letting go once it had fired coasted the taxi
      // down to cruise in mid-air — measured over the far bank, 31 u/s at takeoff to 16 at touchdown
      // against 34 held (Tyler, 2026-10-19: "if the combo gets triggered, just follow all the way
      // through, even if loco gets let go"). The landing hands it back to the pill.
      const fullPower = (car.boost && !car.boostEasing) || onDriftLaunch(car);
      // A taxi stalled by a hit stands on the brake until the pill clears it (sim/collisions.js).
      // `braking` rather than a speed clamp of its own for the reason a stun is: a stall inside a
      // junction box then holds the cross traffic the way the pedal does.
      if (car.stalled) car.braking = true;
      // Nothing to brake against in the air — see DRIFT_LAUNCH_LEN. main.js rewrites the pedal
      // every frame, so this lasts exactly as long as the flight.
      if (hopFloorOn ? car.hopFrom != null : onDriftLaunch(car)) car.braking = false;
      if (car.drift || car.driftTier) stepDrift(car, dt);

      if (car.state === 'drive' && car.uturn?.kind === 'spin') {
        // --- Mid-spin (`spinTaxi`): on a clock rather than an arc speed, and deaf to the brake.
        car.uturn.t += dt / car.uturn.time;
        car.v = car.uturn.sp
          ? handbrakeAlong(car.uturn.sp, car.uturn.t).v
          : car.uturn.v0 + (car.uturn.v1 - car.uturn.v0) * Math.min(1, car.uturn.t);
        car.travelled += car.v * dt;
        car.speedFactor = car.v / SPEED;
        stats.distance += car.v * dt;
        stats.moving += 1;
        if (car.uturn.t >= 1) {
          const { sp } = car.uturn;
          car.v = car.uturn.v1;
          car.uturn = null;
          if (sp) powerOut(car);
        }
        continue;
      }

      if (car.state === 'drive' && car.uturn) {
        // --- Mid-U-turn. The car is already on the far lane, held at its landing point while the
        // arc is driven (see UTURN_SPEED), at the arc's own speed; the brake still means stop, so a
        // cop rammed half way round is stunned broadside like anywhere else.
        const target = car.braking ? 0 : UTURN_SPEED;
        car.v = car.v > target
          ? Math.max(target, car.v - hardBrake() * dt)
          : Math.min(target, car.v + chaseAccelFor(car) * dt);
        car.uturn.t += (car.v * dt) / car.uturn.len;
        car.travelled += car.v * dt;
        car.speedFactor = car.v / SPEED;
        stats.distance += car.v * dt;
        if (car.v > 0.0001) stats.moving += 1; else stats.waiting += 1;
        if (car.uturn.t >= 1) car.uturn = null;
        continue;
      }

      if (car.state === 'drive') {
        // A lane ends exactly at the junction boundary — that is where `buildLanes` trimmed it —
        // so the stop line is the lane's own length, pulled back by the crosswalk clearance. No
        // travel-direction sign: `s` counts forward along the lane whichever way it points.
        const holdS = car.lane.length - STOP_SETBACK;
        const distToLine = holdS - car.s;

        // --- How much road is this car actually allowed to use before it must be stopped?
        //
        // Two numbers, because the constraints are two different kinds of thing.
        //
        // `allowed` is the **positional budget**: road this car may consume this frame. Everything
        // contributes to it, the car in front included, and it is what stops anything driving
        // through anything else.
        //
        // `stopRoom` is the clear road to the nearest thing that is genuinely **standing still** —
        // a stop line, a refused entry, a kerb hold. It is what the speed target is computed from,
        // because `sqrt(2·BRAKE·room)` is the speed you can still *stop* inside `room`, and that is
        // only the right question about something that will still be there when you arrive.
        let allowed = Infinity;
        let stopRoom = Infinity;

        // The signal ahead, read now rather than on arrival — this is what lets it slow early.
        // A boosting-taxi priority hold temporarily signalises the junction, so
        // the taxi's approach reads green and cross traffic yields to it; `approachSignal` resolves
        // that before it asks the network.
        const sig = approachSignal(car, t);
        if (!sig.open && !taxiClearsYellow(car, sig, distToLine)) {
          allowed = Math.min(allowed, Math.max(0, distToLine));
          stopRoom = Math.min(stopRoom, Math.max(0, distToLine));
        }

        // The car ahead. A boosting taxi used to ignore this entirely — it was out on the
        // centreline and went round. In its own lane it has to see the leader or it drives into
        // the back of it, so it tailgates at BOOST_GAP instead: still visibly impatient, still
        // clear of the collision envelope, and it takes the gap the instant the leader turns off.
        // Not while committed to a pass: the taxi is going *round* this car, so measuring its
        // bumper is measuring the wrong lane. It comes straight back the moment the commitment
        // lapses, which is what makes letting go of the button a real abort — the taxi drops back
        // behind the car it was passing under ordinary braking instead of sitting alongside it
        // matching speed forever.
        //
        // **A moving leader is not a wall.** `sqrt(2·BRAKE·room)` is the speed you can still stop
        // from inside `room`, and against a car that is itself driving away that is the wrong
        // question — it prices in braking to a standstill for something that will not be there. The
        // cost was not subtle: the docs say the boosting taxi tailgates at `BOOST_GAP` (4.5 units),
        // and it did not. Behind a car fleeing at `SCATTER_SPEED` (17 u/s) the stopping rule
        // settles it **17.6 units** back, which is outside `PASS_TRIGGER`, so the overtake was
        // never even offered on an open road; and because the cap moves with the gap, the taxi
        // spent every lane braking and every junction accelerating — a sawtooth with a period of
        // one block, which is what "the taxi stutters on the approach" looks like from the outside.
        //
        // The fix is the leader's own speed plus what can be shed over the clear road between them:
        // you may out-run the car in front by exactly as much as you can give back before reaching
        // it. A *stopped* leader has `v = 0` and the expression collapses to the old rule exactly,
        // so queueing at a red — which everything else here is tuned around — is untouched.
        //
        let leadCap = Infinity;
        const ahead = followsLeader(car) && !rams(car, leaderOf.get(car))
          && !truckHoldsForPhantom(car, leaderOf.get(car)) ? leaderDist.get(car) : undefined;
        if (ahead !== undefined) {
          const leader = leaderOf.get(car);
          const gap = car.boost ? boostGap(car, leader) : followGap(car, leader);
          const room = Math.max(0, ahead - gap);
          allowed = Math.min(allowed, room);
          leadCap = Math.max((leader?.v ?? 0) + Math.sqrt(2 * brake() * room), swingCap(car, leader, ahead));
        }

        // A truck in front of the boosting taxi, measured by its body — see `truckRoom`.
        if (car.isTaxi && car.boost && car.truckAhead) {
          allowed = Math.min(allowed, car.truckRoom);
          leadCap = Math.min(leadCap,
            closingFloor(car, car.truckAhead) + Math.sqrt(2 * brake() * car.truckRoom));
        }

        // The rest of the entry test, on the same terms as the signal: read on approach so the
        // car brakes for it. Only worth asking once the line is inside braking range — outside it
        // `allowed = distToLine` is a ceiling above the speed the car is already doing, so the
        // answer cannot change anything and the scan is pure cost.
        // The drawbridge's gate holds the taxi at the line the same way, so it brakes for it.
        if (distToLine <= (car.v * car.v) / (2 * brake()) + 2
          && (entryRefused(car) || (car === taxi && stuntVerdict(car)?.verdict === 'hold'))) {
          allowed = Math.min(allowed, Math.max(0, distToLine));
          stopRoom = Math.min(stopRoom, Math.max(0, distToLine));
        }

        if (car.parked) {
          if (car.route.length) car.parked = false;
          else { allowed = 0; stopRoom = 0; }   // eases to a halt rather than stopping dead
        }

        // A cop asked to turn round: brake into the window, go if the road is clear, and stand in
        // the window until it is. Past the window it drives on and asks again on the next lane.
        // Only if it can still stop inside the window, though: a cop that is asked with the window
        // already under its wheels at chase speed was pinned to a dead stop in a fifth of a unit.
        let swing = car.uturnWanted && !car.braking && car.uturnGaveUp !== car.lane.id
          ? uturnWindow(car) : null;
        if (!swing) car.uturnWait = 0;
        if (swing && car.s >= swing.lo) {
          const room = Math.max(0, swing.hi - car.s);
          if (car.v <= UTURN_SPEED + UTURN_SLACK && uturnClear(car, swing, cars)) {
            startUturn(car, swing);
            stats.uturns += 1;
            stats.moving += 1;
            continue;
          }
          car.uturnWait = car.v < 0.5 ? (car.uturnWait ?? 0) + dt : 0;
          if (car.uturnWait > UTURN_PATIENCE) {
            car.uturnGaveUp = car.lane.id;
            swing = null;
          } else if (car.v * car.v <= 2 * hardBrake() * room + 1) {
            allowed = Math.min(allowed, room);
            stopRoom = Math.min(stopRoom, room);
          } else {
            swing = null;
          }
        }

        // Fastest speed still stoppable inside `allowed`, approached under real accel limits.
        // A car fleeing the boosting taxi lifts its ceiling and finds some urgency to go with it:
        // at ACCEL it would need 24 units to reach the scatter speed and the junction is 20 away,
        // so without the extra push the higher cap would never actually be reached.
        // A car pulling over for a brake check sheds speed as it does — see `cruiseCapFor`,
        // which is where all three factors live now.
        const cruiseCap = cruiseCapFor(car);
        // The ceiling at full boost is the *overdrive* top, not the BOOST_SPEED one — but the
        // acceleration tapers above BOOST_SPEED, so the band past 18.7 is only ever reached by a
        // car that has had 40 units of straight road and a clear `allowed` to spend it on.
        // A kicked drift holds its own speed: the brake tap released the pill, and the cruise cap
        // would haul the taxi down to 8.5 round the corner. An unkicked one holds nothing.
        const drifting = driftHolds(car);
        const topSpeed = drifting ? car.drift.v : fullPower ? overdriveTop() * motorOf(car) : cruiseCap;
        const accel = fullPower || drifting
          ? boostAccel(car.v / motorOf(car)) * motorOf(car)
          : chaseAccelFor(car);
        // The brake pedal outranks every one of them, including the boost ceiling: holding it means
        // stop, so the target is zero and the car sheds toward it at `hardBrake()` however much road
        // it has been granted. Nothing else needs to know — with a target of 0 the accelerate branch
        // below can never fire, so a braking taxi cannot pull away from a green, out of a queue or
        // into an overtake while the pedal is down.
        const desired = car.braking ? 0 : Math.min(
          topSpeed, leadCap, Math.sqrt(2 * brake() * Math.max(0, stopRoom)),
          // Arriving at the U-turn window at the arc's speed, on the hard brake: a cop at chase
          // speed needs ~3 units to shed it that way against ~5 at an ordinary one, which is most
          // of the way to the window on a 12-unit lane.
          swing ? Math.sqrt(UTURN_SPEED * UTURN_SPEED
            + 2 * hardBrake() * Math.max(0, swing.lo - UTURN_MARGIN / 2 - car.s)) : Infinity,
        );
        car.v = desired > car.v
          ? Math.min(desired, car.v + accel * dt)
          : Math.max(desired, car.v - (car.braking || swing ? hardBrake() : brake()) * dt);

        // Big Air on the physics (see AIR_G) keeps the speed it left with, and nothing on the road
        // under it is a budget: not a queue it is flying over (it comes down on the end of it, which
        // is Crushin' It), not the light ahead (the landing window stops it short of that line, see
        // `bigAirWindow`). Read as a budget, a queue at the next red held the taxi to the hop's
        // floor in mid-air and it sank onto the cars at walking pace (measured: 37.6 u/s at the
        // launch, 18 by the end of a flight that had another 4 units to go).
        const held = car.hopFrom == null ? null
          : car.hopKind === 'bridge' ? car.megaPlan : car.hopBig === true ? car.airPlan : null;
        const airHold = held != null;
        if (airHold) car.v = Math.max(car.v, held.v);
        let step = airHold ? car.v * dt : Math.min(car.v * dt, Math.max(0, allowed));
        // Braking only asymptotes toward the line; snap the last sliver so arrival happens. Keyed
        // on `stopRoom` rather than `allowed`, because "you have arrived, stop" is a statement
        // about a *line*. Against the car in front it was the freeze: a budget of zero behind a
        // leader still doing 16 u/s set `car.v = 0` outright, and the leader then drove away from a
        // car that had gone from 20.9 to nothing in one frame. Following is the speed cap's job and
        // it converges on its own; the budget's job here is only to stop the step overshooting.
        if (stopRoom < 0.05 && !airHold) { step = Math.max(0, allowed); car.v = 0; }

        // No `distToLine > 0` guard: with the hold line set back from the junction, a car can
        // spawn already beyond it, and requiring it to still be approaching meant the decision
        // never fired and the car drove off the map forever.
        if (distToLine - step <= 0) {
          // About to reach the stop line — decide whether to enter the intersection.
          // A boosting-taxi priority hold temporarily signalises the ring, so the taxi's green
          // path is unbroken.
          // Re-read on arrival. `signalised` is the branch, not `ringAxisAt`: a junction the
          // network left without a light — the ring, or one a closure reduced to a straight-through
          // — is yield-controlled, and asking `ringAxisAt` instead would hold cars at a junction
          // that has no phase for them to wait for.
          const arrive = approachSignal(car, t);

          let green;
          let viaRightOnRed = false;
          // A chasing cop waved through a red on a clear box — see the gate below. Tracked so the
          // crossing is counted as sanctioned rather than as a signal violation.
          let viaChaseOnRed = false;
          if (arrive.stop) {
            // An all-way stop: see `stopSignClear`. Same `held` guard as every other branch.
            const held = (heldAt.has(`${car.i},${car.j}`) && !bargesThrough(car) && !joinsBlock(car))
              || sealedFor(car);
            green = stopSignClear(car, t, approaching) && !held;
          } else if (!arrive.signalised) {
            // No signal here. The priority street runs; anyone joining waits for a real gap.
            //
            // ...and nobody drives into a box something is stopped in, which this branch did not
            // ask until a cop could park across one on purpose. The approach already refused it
            // (`entryRefused` reads `heldAt` on every junction), which stopped the car at the line
            // — and then the arrival, asking only about the priority street, waved it through into
            // the stopped car. A stranded car on the ring had the same hole; a roadblock just
            // stands there long enough to find it.
            const held = (heldAt.has(`${car.i},${car.j}`) && !bargesThrough(car) && !joinsBlock(car))
              || sealedFor(car);
            green = (arrive.open || ringGapClear(car, approaching)) && !held;
          } else {
            const held = (heldAt.has(`${car.i},${car.j}`) && !bargesThrough(car) && !joinsBlock(car))
              || sealedFor(car);
            green = (arrive.open || taxiClearsYellow(car, arrive, distToLine)) && !held;
            // A patrol through its own siren hold waits for the box to be empty of anything
            // turning across it: the hold stops the cross traffic at its line, not a car already
            // past it, and nothing but the taxi is collision-tested — see `sirenHolds`. Not a car
            // ahead on its own approach, which is its leader and already followed: counting that
            // one stopped the cop at every junction it chased the taxi through.
            if (green && sirenHoldAt(car.i, car.j)?.car === car && crossingFor(car)) {
              green = false;
            }

            // Right on red. Permitted only as a right turn, only with a gap in the traffic that
            // currently holds the green, and never into a junction already blocked by a stranded
            // car. Nor in front of an engine on a call: everybody waits for that one.
            const rightTurn = exitToward(net, car.lane, rightOf(car.d));
            if (!green && !held && !sirenHoldAt(car.i, car.j)?.car.onCall
                && rightTurn && !closedLanes.has(rightTurn.outLane)
                && rightOnRedClear(car, arrive, approaching)) {
              viaRightOnRed = true;
            }

            // **A chasing cop crosses a red when the junction is provably empty**, which is the
            // one thing that lifts its *average* speed rather than its ceiling — and the average is
            // what the player can see. A cop stopped at a light is stopped for 15-37% of a
            // getaway, and 20 u/s of ceiling is worth nothing during it.
            //
            // It is the licence this file spent a long time refusing, so the fencing is the
            // interesting part. `sim/collisions.js` only tests the taxi, so an unsafe crossing is
            // not a crash — it is a cop driving *through* a car, in full view, with nothing
            // logged. Every clause below is load-bearing:
            //
            //   - the crossing street clear by `CHASE_RED_YIELD`, which is `streetIsClear`, the
            //     same test right-on-red and the ring both use;
            //   - **nothing mid-turn in the box**, which that test cannot see: a car part-way round
             //    its arc is past its lane's end, so it is in neither `approaching` nor `heldAt`.
            //     This is the clause whose absence would have made the whole thing unshippable;
            //   - `!held` — nothing stranded or braking in the junction;
            //   - and a legal, open exit, checked below by the ordinary turn resolution.
            //
            // Counted separately from `stats.violations`, like right-on-red: this is a sanctioned
            // crossing, and folding it into the violation count would hide a real one.
            if (!green && !held && car.chase > 0
                && streetIsClear(car, arrive.street, CHASE_RED_YIELD, approaching)
                && !cars.some((other) => other !== car && !other.crashed
                  && other.state === 'turn' && other.i === car.i && other.j === car.j)) {
              green = true;
              viaChaseOnRed = true;
            }
          }
          // Pulled over for the taxi's fake siren at its stop line: it stays there. Rolling on over a green put
          // it back in the lane, right in front of the taxi it had just got out of the way of. One that hears it with
          // the line under its wheels goes on across, and is a car already in the junction.
          if (car.asideT > 0 && (car.aside > 0.3 || car.v < 4)) {
            green = false;
            viaRightOnRed = false;
            viaChaseOnRed = false;
          }
          if (!green && joinsBlock(car)) {
            green = true;
            viaRightOnRed = false;
            viaChaseOnRed = arrive.signalised;
          }

          // The drawbridge gate (see MEGA_AIR_HEIGHT). 'hold' is a red; 'go' is a green whatever the
          // junction says, because the boosting taxi barges anyway and the leaf will not wait;
          // 'pass' crosses the deck as a road while the arms are still up. 'refuse' falls through to
          // the refusal below, which drops the route.
          const stunt = car === taxi ? stuntVerdict(car) : null;
          if (stunt?.verdict === 'hold') {
            green = false;
            viaRightOnRed = false;
            viaChaseOnRed = false;
          } else if (stunt && (stunt.verdict === 'go' || stunt.verdict === 'pass')) {
            car.stuntLane = stunt.turn.outLane;
            car.stuntCycle = bridgeStunt.cycle();
            if (stunt.verdict === 'go') {
              green = true;
              viaRightOnRed = false;
              car.stuntGo = true;
              // Straight on at the far bank whatever the route wanted there: the flight crosses it.
              // main.js re-plans from wherever the taxi comes down.
              car.route = [car.route[0], net.dirOfLane(net.laneById.get(stunt.ahead.outLane))];
              bridgeStunt.knock(stunt.turn.outLane, { v: car.v, x: car.x });
            }
          }

          let chosen = null;
          // Whether a turn was picked and then *refused*, as opposed to never being offered one.
          // Only a refusal invalidates the approach intent — see the `!chosen` block below.
          let vetoed = false;

          if (viaRightOnRed) {
            // The only legal move is the right turn. A routed car takes it if its plan agrees;
            // an ambient one takes it unless it is currently indicating a *left*, which it would
            // then be turning right out of. Everyone else waits for the green like anyone else.
            //
            // That last clause is new with the approach indicator and is only about the lamp. The
            // free right used to go to whoever was at the front of the queue, which is fine as flow
            // and wrong as driving once the lamp runs SIGNAL_LEAD units early: a car that had been
            // showing left for a second swung right instead, 39 times in two minutes of a 24-car
            // city. Refusing only the left-handed ones takes that to zero for a seventh of the cost
            // — TURN_WEIGHTS rolls left 14% of the time, against the 62% that roll straight and
            // would otherwise have to give the free right up too.
            //
            // Gating on the *whole* intent was measured first and is the version not taken. Over
            // 40 soak runs (`node tools/soak.mjs 25 4 40`) it delivered a mean of 9.7 fares against
            // 11.1 for this rule and 10.3 for no rule at all: suppressing two thirds of the city's
            // right-on-reds queues traffic up in front of the taxi, and a lamp is not worth a fare
            // in ten. This rule still costs nothing measurable in fares — a soak mean of 10.6
            // against 10.3 with it off, each averaged over four 40-run sweeps (`node tools/soak.mjs
            // 25 4 40 <firstSeed>`), and a single sweep swings by more than that on its own.
            //
            // It does cost throughput, and that number moved once the intent stopped being
            // re-rolled every frame a car sat at a red (see the `!chosen` block below). It read as
            // free — 7.70 units/s per car on tools/signals.mjs against 7.73 — because the lamp it
            // tests was a fresh dice roll each frame, so `signalHand === 'left'` was true on 14% of
            // *frames* rather than for 14% of *cars*, and a left-turner slipped away on its next
            // frame instead of holding the queue for the length of the red. Honest, the rule costs
            // 7.26 against 7.66 with it off, and cars are stationary 15% of the time rather than
            // 10%. That is a left-turner blocking a queue, which is what left-turners do.
            //
            // What is left is a car that rolled straight taking the free right with no lamp lit at
            // all: 109 of them in the same two minutes, up from a measured 80 for the same reason —
            // a churning lamp happened to be showing right for a quarter of those and scored as
            // indicated. That is what every car in the city did before this change, and what
            // plenty of real ones do.
            const turn = exitToward(net, car.lane, rightOf(car.d));
            const indicatingLeft = !car.route?.length && car.signalHand === 'left';
            // Not for a taxi still out of its lane, which has to carry straight on (see the exit
            // roll below) — it waits the red out and tucks in while it does. Nor for one flying Big
            // Air over this junction (`bigAirDetour`), which goes straight on whatever its route said.
            const outOfItsLane = car === taxi && (car.pass > 0 || car.launchDetour === car.lane.id);
            if (turn && !indicatingLeft && !outOfItsLane
              && (!car.route?.length || car.route[0] === rightOf(car.d))) {
              chosen = turn;
              if (car.route?.length) car.routeConsumed = true;
            }
          } else if (green) {
            // Already in straight/right/left order — the order the weighted roll below walks, and
            // the one `legalExits` used to return.
            const options = car.lane.exits.map((id) => net.turnById.get(id));
            let routed = car.route?.length
              ? options.find((o) => net.dirOfLane(net.laneById.get(o.outLane)) === car.route[0])
              : null;
            // A route onto a shut span — or, for anything but the taxi, into roadworks — is stale,
            // not desynced: drop it and let the car roll an exit like anybody else (the closed
            // lanes weigh zero there). Whoever owns the route re-plans an empty one —
            // game/patrol.js does on its next frame, and its router cannot return either closure.
            // Not counted in `routeDesync`, which is the claim that this never happens for a route
            // that was valid when it was made.
            if (routed && refusesLane(car, routed.outLane)) {
              car.route.length = 0;
              routed = null;
              stats.routeRefused += 1;
            }

            // A routed car (the player's taxi) takes the next turn its route calls for; everyone
            // else rolls the weighted straight/right/left dice. This single branch is the entire
            // difference between ambient traffic and a directed vehicle — everything below it
            // (yielding, don't-block-the-box, signals, following distance) applies identically,
            // so the taxi cannot cheat its way to a destination.
            // ...except the taxi still out of its lane from a pass, whose route wanted a corner here.
            // It carries straight on (below, with the unrouted taxi) and main.js re-plans — see
            // `turnsAhead` in the pass block for why the pass was allowed to start at all.
            // Not on the stick: there a corner from the oncoming lane is the player's to take (Tyler,
            // 2026-11-24: "Why not just support turning left even when in the oncoming lane?"), and
            // the frozen offset rides the arc and fades on the lane after it.
            // ...and the taxi flying Big Air over this junction (`bigAirDetour`): it is in the air.
            const launched = car === taxi && car.launchDetour === car.lane.id;
            if (routed && car === taxi && ((car.pass > 0 && car.stickLane === undefined) || launched)
              && routed.hand !== 'straight' && options.some((o) => o.hand === 'straight' && !closedLanes.has(o.outLane))) {
              car.route.length = 0;
              car.detoured = true;
              routed = null;
              if (launched) stats.launchDetours += 1;
              else stats.passDetours += 1;
            }
            if (launched) car.launchDetour = null;
            if (routed) {
              chosen = routed;
              car.routeConsumed = true;
            } else {
              // A routed car whose next step is not a legal exit has desynced from its plan.
              // Silently falling through to a random turn would let it wander while still holding
              // a stale route, so drop the route and count it — this should never fire.
              if (car.route?.length) {
                stats.routeDesync += 1;
                car.route.length = 0;
              }
              // The hand the indicator has been promising since SIGNAL_LEAD units back — take
              // that turn if it is still there, so what the lamp said was true. Skipped while
              // fleeing: that collapses a whole class of weight (see `rollExit`) and can arrive
              // after the intent was rolled, so the roll has to be re-run under the conditions
              // that actually hold at the line.
              const intent = car.scatter > 0.5 ? null : intentFor(car);
              chosen = intent && !closedLanes.has(intent.outLane)
                ? intent
                : rollExit(car, options);
              // An unrouted taxi part way through a pass carries straight on — the promise
              // `room` made when it let the pass start. A corner taken from the oncoming lane
              // would peel the car off its own arc (the offset is frozen through one).
              if (car === taxi && car.pass > 0) {
                const ahead = options.find((o) => o.hand === 'straight' && !closedLanes.has(o.outLane));
                if (ahead) chosen = ahead;
              }
            }

            // A car being overtaken does not turn left across the car overtaking it. Same
            // courtesy `priorityJunction.block` already extends to oncoming traffic while the
            // taxi turns left, extended for the same reason: the sim has no way to resolve two
            // cars that occupy the same square metre, so the one manoeuvre neither of them can
            // avoid is the one that has to not happen.
            //
            // This is not softening the mode. A pass wants ~27 units of road and a lane is 12, so
            // the taxi is *always* still alongside when the leader reaches its junction — which
            // is exactly when the left-turn dice are rolled. That made a left across the taxi the
            // single most common way a pass ended: 6 of the 10 mid-pass wrecks measured over 28
            // overtakes, with every one of the other 4 also a car in the middle of a turn. It was
            // not a risk the player could read and dodge, it was the default outcome. What is
            // left is: oncoming traffic, cross traffic at a junction being run, and a car turning
            // out of the oncoming lane — all of which are in front of the player and avoidable.
            // Not while the taxi is peeking round its *right* (`peeking`), which is waiting on
            // exactly that left: vetoed, the turner stood at its line for good and the taxi, held
            // beside its tail, ran into it 2 of 2 times.
            //
            // And not at all under the dumb combo (`peekOn`; Tyler, 2026-10-25): traffic that
            // behaves one way for everyone is a rule the player can learn, and a car that waits
            // only when the taxi happens to be passing it is not. A car signalling left turns
            // left; the taxi out in the oncoming lane brakes for it or hits it.
            const courtesy = !(peekOn && overtakeDumb);
            if (courtesy && car === taxi.passTarget && chosen?.hand === 'left' && !(taxi.dodgeLateral < 0)) {
              chosen = null;
              vetoed = true;
            }

            // The same two tests the approach above already asked, now on the turn actually
            // chosen — a dice roll can land on an exit the "every exit blocked" form let through.
            if (!bargesThrough(car)) {
              if (chosen?.hand === 'left' && leftYieldBlocked(car)) { chosen = null; vetoed = true; }
              if (chosen && exitLaneFull(car, net.laneById.get(chosen.outLane))) {
                chosen = null;
                vetoed = true;
              }
            }
          }

          if (!chosen) {
            // Held at the line after all — the routed turn was never taken, so the route must not
            // advance. It will be reconsidered next frame, and a *refused* turn is re-rolled with
            // it: a veto that stands would otherwise leave the car indicating a turn it has been
            // told it cannot have.
            //
            // Only a refusal, though. Dropping the intent unconditionally re-rolled it on every
            // frame a car sat at a red — this branch runs each frame once `s` is pinned at the
            // line, and nothing about a red light refuses any particular turn — so the lamp
            // redecided at 60 Hz and the car flickered between left and right for the whole wait.
            // Measured at 21.31 changes of intent per held car-second, against 0.05 for this
            // version — the vetoes, which are a driver being told no rather than one dithering.
            // `tools/probe.mjs` holds that as "a car held at a red does not re-decide its turn".
            // The stale-intent cases a red light *can* hide behind it — a closure, a car
            // fleeing the boosting taxi — are re-rolled at the line anyway, by the `intentFor`
            // call in the green branch above, which drops the intent under each of them.
            car.routeConsumed = false;
            if (vetoed) car.intentLane = null;
            // Hold at the line, clear of the crosswalk, or where it is on a street with no room for one (`runUp`).
            if (holdS > 0) car.s = holdS - 0.02;
            // Pinning `s` stops the car; it does not stop the *car*. Everything downstream reads
            // `v` — the wheels, the body bob, the pitch spring's nose dip, the Loco weave, which
            // paces itself off `v · dt` and would otherwise keep sliding a stationary taxi
            // sideways. Left untouched, `v` said 18.7 u/s while the car sat still, and the release
            // then handed that speed straight back with no acceleration in between: the frame-scale
            // version of that is the stutter, the second-scale version is the taxi looking stuck.
            //
            // Bled off at BRAKE rather than zeroed for the same reason the approach test above
            // exists: a block that appears in the last few frames before the line can still be
            // arrived at fast, and a one-frame refusal must not cost the whole tank of speed. From
            // the overdrive top that is ~1.9s to a standstill, and a single refused frame costs
            // 0.18 u/s.
            car.v = Math.max(0, car.v - brake() * dt);
            car.speedFactor = car.v / SPEED;
            stats.waiting += 1;
            continue;
          }

          // The turn is now committed, so it is safe to consume the routed step.
          if (car.routeConsumed) {
            car.route.shift();
            car.routeConsumed = false;
          }

          // Structurally impossible given the gate above, but asserted so a future change to
          // the turn logic can't quietly start running red lights. Ring junctions are exempt —
          // they have no phase to obey.
          if (viaRightOnRed) stats.rightOnRed += 1;
          else if (viaChaseOnRed) stats.chaseOnRed += 1;
          else if (arrive.signalised && !arrive.open
              && !taxiClearsYellow(car, arrive, distToLine)) stats.violations += 1;

          // Straight off the network: the arc's ends are the two lanes' own endpoints and its
          // control point is where their tangents cross. `turnControl`'s "same axis falls back to
          // the midpoint" special case is that intersection being parallel, so one rule now covers
          // a right turn, a left, a straight-through and a sweep across a diagonal.
          const exitLane = net.laneById.get(chosen.outLane);
          car.turn = chosen;
          car.entry = car.lane.path.at(car.lane.length);
          car.exit = exitLane.path.at(0);
          car.control = chosen.control;
          car.dOut = net.dirOfLane(exitLane);
          car.turnT = 0;

          // The hold line is now behind the junction boundary, so crossing it is a straight
          // run-up followed by the arc. Keeping the arc itself anchored at the boundary is what
          // preserves crisp corners — starting the curve from the hold line instead would turn
          // every corner into a long lazy sweep.
          car.leadIn = runUp(car.lane);
          car.hold = car.lane.path.at(car.lane.length - car.leadIn);
          car.turnLen = car.leadIn + arcLength(car.entry, car.control, car.exit, chosen);
          // Whatever this step carried past the hold line is the first of the run-up, rather than
          // lost: the same hitch as the landing's, at the other end of the junction (see where
          // `turnT` reaches 1). Never more than the step itself — a car that spawned past its
          // line starts the run-up from the line, not from wherever it is. On a street that is all run-up
          // (`runUp`) the start of it is the line.
          const into = car.leadIn < STOP_SETBACK ? car.s + step : Math.max(0, Math.min(step, step - distToLine));
          car.turnT = Math.min(0.999, into / car.turnLen);
          car.state = 'turn';
          car.stopAt = null;
          stats.moving += 1;
          continue;
        }

        car.s += step;
        car.travelled += step;
        car.speedFactor = car.v / SPEED;
        stats.distance += step;
        if (step > 0.0001) stats.moving += 1; else stats.waiting += 1;
      } else {
        if (car.lateTurn) retakeCrossing(car);
        // --- Mid-turn: follow the arc through the intersection.
        // Corners are taken slower, and the car has to spend real time getting back up to speed
        // on the way out.
        // Crossing a junction is not the same as cornering. Every junction transition runs through
        // this state, including going straight on, and clamping all of them to a corner speed made
        // cars sag at every block — the boosting taxi especially, which would hit top speed on the
        // straight and then shed a third of it to cross an empty junction in a straight line.
        const straightOn = car.turn.hand === 'straight';
        // `cruiseCapFor`, not a bare SPEED — the same ceiling the drive branch uses, which is what
        // stops a car changing its mind about how fast it is going every time it crosses a road.
        // A car fleeing the boosting taxi runs at `SCATTER_SPEED` (2.0× cruise) on a lane and used
        // to drop to a flat 8.5 the moment it entered a junction, then spend the next lane climbing
        // back — a 17 ↔ 8.5 sawtooth with a period of exactly one block. That is what the taxi
        // behind it was faithfully braking for, and it is what "the taxi stutters on the approach"
        // turned out to be: the taxi was steady, the car in front was not.
        const cruise = fullPower ? boostCruise() * motorOf(car) : cruiseCapFor(car);
        // Going straight on is part of the straightaway, so it keeps the overdrive band and keeps
        // building through it; a junction crossed in a straight line is 8 units of the 40 the band
        // needs. Only a real turn is capped at `cruise`, which is what makes a corner cost the top
        // end rather than merely interrupt it.
        const straightTop = fullPower ? overdriveTop() : cruise;
        // Crazy mode doesn't lift for left-turns or straights — it goes round them at full pelt,
        // and the lean plus the rubber on the road sell it instead of a speed drop. Right turns
        // are the exception: with right-hand traffic they cut across the near corner (chord ≈
        // HALF_ROAD − LANE per leg) instead of the far diagonal a left turn sweeps, so at full
        // boost the whole arc completes in ~0.35s vs a left's ~0.7s and reads as *sped up*. A
        // softer target on rights (0.75× cruise) keeps the no-brakes feel while giving the tight
        // arc back its visual weight.
        const isRight = car.turn.hand === 'right';
        // A chasing cop corners between the two — see CHASE_CORNER_SPEED. Lerped on `car.chase`
        // rather than branched on it so a cop handed its own paint back at the end of an event
        // does not drop a corner's worth of speed on one frame; `chase` is 0 or 1 today, and the
        // lerp costs nothing while it is.
        const chaseTurn = CORNER_SPEED
          + (cruise * CHASE_CORNER_SPEED - CORNER_SPEED) * car.chase;
        const boostTurn = fullPower
          ? (isRight ? cruise * 0.75 : cruise)
          : car.isTruck
            ? (isRight ? TRUCK_RIGHT_TURN_SPEED : TRUCK_CORNER_SPEED) * (car.onCall ? CALL_CORNER : 1)
            : car.robo ? ROBO_CORNER_SPEED * (car.roboPace ?? 1) : chaseTurn;
        // A kicked drift goes round at the boost cruise, rights included.
        const cornerTarget = driftHolds(car) ? car.drift.v : straightOn ? straightTop : boostTurn;

        // Don't close on the car in front while crossing a junction.
        //
        // This branch had no following term at all, and for ambient traffic it never showed: a car
        // crosses at cruise and its `cornerTarget` *is* cruise, so it cannot gain on anyone in
        // here. A boosting taxi can. It enters the junction slow — because it has been tailgating
        // at `BOOST_GAP` on the approach — and then floors it to the overdrive top across the 8
        // units of junction with the brake simply absent, closing three units on a car it can see
        // the whole way. Staged on the lab's straight road (docs/lab.md), that was **43 of 160**
        // approaches ending as a rear-end at a dead stop with `pass` still 0.00: the taxi never got
        // to pull out, because it hit the car during the crossing before the straight it would have
        // passed on began. It is visible in `tools/probe.mjs`'s own overtake scenario too, where
        // the taxi drives clean through its leader — that scenario just doesn't run collisions.
        //
        // Exactly the drive branch's rule, and *exactly* matters: any difference between the two
        // is a speed target that jumps at the junction boundary, which the car then chases with
        // real acceleration — the taxi accelerating across every junction and braking down every
        // lane, four times a block. The first version of this cap applied only inside
        // `PASS_TRIGGER` and produced precisely that.
        //
        // Because the cap is the leader's own speed plus what can be shed in the clear road, it can
        // never demand a stop behind a moving car, so it stays a speed target and never becomes a
        // hold. That is what keeps `bargesThrough`'s guarantee intact: nothing stops the taxi
        // inside a junction.
        let target = cornerTarget;
        const lead = followsLeader(car) && !rams(car, leaderOf.get(car))
          && !truckHoldsForPhantom(car, leaderOf.get(car)) ? leaderOf.get(car) : undefined;
        const leadGap = lead === undefined ? undefined : leaderDist.get(car);
        if (leadGap !== undefined) {
          const room = Math.max(0, leadGap - (car.boost ? boostGap(car, lead) : followGap(car, lead)));
          target = Math.min(target, Math.max(lead.v + Math.sqrt(2 * brake() * room), swingCap(car, lead, leadGap)));
        }
        // And a truck in front, by its body — see `truckRoom`. This one can stop the taxi in the
        // box, which `bargesThrough` otherwise never does; it only does it with a truck physically
        // in front of the taxi's nose, going its way.
        if (car.isTaxi && car.boost && car.truckAhead) {
          target = Math.min(target,
            closingFloor(car, car.truckAhead) + Math.sqrt(2 * brake() * car.truckRoom));
        }
        // The brake pedal, on the same terms as the drive branch. A pedal that only worked on a
        // lane would ignore the player for up to a second at a time — a junction crossed at cruise
        // takes 0.9s — and the moment you most want the brake is the moment you are already in the
        // box. Stopping there is a real hazard rather than a free hold, and the `heldAt` set above
        // is what keeps cross traffic from being released through a taxi standing in the middle of
        // it (which is the same protection an ambient car stranded mid-turn already gets).
        if (car.braking) target = 0;

        // Same acceleration as the drive branch, scatter push included: a ceiling a car cannot
        // climb to is not a ceiling. At plain ACCEL a fleeing car needs 24 units to reach
        // SCATTER_SPEED and a junction is 8, so without this the cruise cap above would raise the
        // roof and the car would still cross at the speed it entered.
        const accel = fullPower || driftHolds(car) ? boostAccel(car.v) : chaseAccelFor(car);
        car.v = car.v > target
          ? Math.max(target, car.v - (car.braking ? hardBrake() : brake()) * dt)
          : Math.min(target, car.v + accel * dt);
        car.turnT += (car.v * dt) / car.turnLen;
        car.travelled += car.v * dt;
        car.speedFactor = car.v / SPEED;
        if (car.turnT < 1) stats.distance += SPEED * dt;

        if (car.turnT >= 1) {
          // Re-check the landing spot. Clearance was verified on entry, but the arc takes over
          // a second to traverse and the exit lane can back up in that time — completing
          // regardless is a teleport straight into the car in front.
          const exitLane = net.laneById.get(car.turn.outLane);
          const blocked = (lanes.get(exitLane.id) ?? []).some(({ car: other, laneS }) => {
            if (other === car || other.state !== 'drive') return false;
            return laneS > -0.1 && laneS < followGap(car, other);
          });

          if (blocked && !bargesThrough(car)) {
            // Hold just short of completion; the phantom lane entry keeps followers queued.
            // Not for a boosting taxi: stopping *inside* a junction is the one hold that would
            // strand it across live traffic, and it is landing on the car either way — better
            // that it lands on it at speed and the collision detector calls it.
            car.turnT = 0.999;
            stats.waiting += 1;
            continue;
          }

          car.lane = exitLane;
          // The exit point is where the landing lane begins, and whatever the last step carried
          // past it is road already driven. Dropping it lost up to a frame's travel at every
          // junction — a hitch of 0.08 units at 8.5 u/s that read as a stutter on the frame the
          // car straightened up, and was plainest on the park road's bend, where the body also
          // turns on that frame.
          car.s = Math.min((car.turnT - 1) * car.turnLen, exitLane.length);
          car.turn = null;
          syncGrid(car);
          car.state = 'drive';
          car.turnT = 0;
        }
        stats.moving += 1;
      }
    }

    // --- Resolve render transforms.
    for (let index = 0; index < cars.length; index++) {
      const car = cars[index];

      // A crashed car's shell belongs to the wreck effects now — `wreckShell()` handed the game
      // layer either the taxi group or a standalone copy of this instance to shrink and fade, and
      // collapsed the instance itself. Composing a transform here would resurrect it.
      if (car.crashed) continue;

      // A staged car keeps the transform it was handed. This is the one loop that does *not* skip
      // it — everything below the position derivation is suspension, and a car being driven by
      // hand should still bob, dip its nose under braking and bounce off a kerb. Only where its
      // `x/z/yaw` come from changes: from whoever is staging it rather than from a lane.
      if (car.staged || car.free) {
        // Nothing here — the position derivation is the whole of what is skipped. A `free` car is
        // the free-driven taxi (game/freedrive.js): off the network on the staged car's terms, but
        // not a cut scene's — collisions, boost and the fare loop all still see it.
      } else if (car.uturn?.sp) {
        // The handbrake turn: round the hairpin, the body on its heading plus the slip.
        const { p, h, dir, yaw0, sp } = car.uturn;
        const at = handbrakeAt(sp, Math.min(1, car.uturn.t));
        // `dir * (-h.z, h.x)` points at the far lane (see `spinTaxi`).
        car.x = p.x + h.x * at.x - dir * h.z * at.y;
        car.z = p.z + h.z * at.x + dir * h.x * at.y;
        car.yaw = yaw0 - dir * at.a;
      } else if (car.uturn?.kind === 'spin') {
        // The bootleg: slide from where it was to where it lands, decelerating, while the body
        // flicks out, swings round past the 180 and whips back to square (SPIN_KEYS).
        const { p, q, h, dir, yaw0, v0, reach } = car.uturn;
        const t = Math.min(1, car.uturn.t);
        // Down the road and across it on two clocks. Down the road starts at the speed the car was
        // doing — an ease-out whose opening slope is v0 — so there is no hitch on the frame the
        // spin begins; it was one shared ease, and the car started across and round at once, which
        // read as a pivot on the spot. Across waits for the run-in and the flick (SPIN_CROSS).
        const dx = q.x - p.x, dz = q.z - p.z;
        const down = dx * h.x + dz * h.z;
        // Out to `reach` by SPIN_PEAK, then back to where it lands.
        const k = reach > 0.1 ? Math.max(1.2, Math.min(4, (v0 * SPIN_TIME * SPIN_PEAK) / reach)) : 2;
        let along;
        if (t < SPIN_PEAK) {
          along = reach * (1 - (1 - t / SPIN_PEAK) ** k);
        } else {
          const b = (t - SPIN_PEAK) / (1 - SPIN_PEAK);
          along = reach + (down - reach) * b * b * (3 - 2 * b);
        }
        const c = Math.max(0, Math.min(1, (t - SPIN_CROSS[0]) / (SPIN_CROSS[1] - SPIN_CROSS[0])));
        const across = c * c * (3 - 2 * c);
        // The flick carries the body a little toward the near kerb before the slide takes it
        // across. `dir * (-h.z, h.x)` points at the far lane (see `spinTaxi`), so this is minus that,
        // on a hump that is over by the time the car is broadside.
        const f = Math.max(0, Math.min(1, (t - 0.14) / 0.5));
        const out = SPIN_FLICK_SHIFT * Math.sin(Math.PI * f) ** 2;
        car.x = p.x + h.x * along + (dx - h.x * down) * across + dir * h.z * out;
        car.z = p.z + h.z * along + (dz - h.z * down) * across - dir * h.x * out;
        // `dir` is +1 when the far lane is on the side a *negative* yaw turns toward (yawOf is
        // atan2(-z, x), so +yaw swings +X toward -Z): subtract it to put the nose into the far lane.
        car.yaw = yaw0 - dir * spinAngle(t).a;
      } else if (car.uturn) {
        // The swing: a semicircle from where it left its old lane to where it lands on the new
        // one, bulging forward by the radius. `h` is the old heading, `n` across to the far lane.
        const { p, n, h, r } = car.uturn;
        const a = Math.PI * Math.min(1, car.uturn.t);
        car.x = p.x + n.x * r * (1 - Math.cos(a)) + h.x * r * Math.sin(a);
        car.z = p.z + n.z * r * (1 - Math.cos(a)) + h.z * r * Math.sin(a);
        car.yaw = yawOf({ x: h.x * Math.cos(a) + n.x * Math.sin(a), z: h.z * Math.cos(a) + n.z * Math.sin(a) });
      } else if (car.state === 'drive') {
        const p = car.lane.path.at(car.s);
        car.x = p.x;
        car.z = p.z;
        car.yaw = yawOf(car.lane.path.tangentAt(car.s));
      } else {
        const travelled = Math.min(car.turnT, 1) * car.turnLen;
        if (travelled < car.leadIn) {
          // Straight run-up from the hold line to the junction boundary.
          const t = travelled / car.leadIn;
          if (isCurvedLane(car.lane)) {
            // On the park road's bend the run-up is still the curve. Drawn as the chord from the
            // hold line it was a kink at each end of it — 38 u/s² sideways at cruise, on the frames
            // the car crossed the hold line and the junction boundary — and the grid heading the
            // body held there was up to 16° off the road.
            const s = car.lane.length - car.leadIn + travelled;
            const p = car.lane.path.at(s);
            car.x = p.x;
            car.z = p.z;
            car.yaw = yawOf(car.lane.path.tangentAt(s));
          } else {
            car.x = car.hold.x + (car.entry.x - car.hold.x) * t;
            car.z = car.hold.z + (car.entry.z - car.hold.z) * t;
            car.yaw = dirYaw(car.d);
          }
        } else {
          const t = (travelled - car.leadIn) / (car.turnLen - car.leadIn);
          const p = turnPosition(car, t);
          car.x = p.x;
          car.z = p.z;
          if (curvedTurn(car.turn)) {
            car.yaw = curvedTurnYaw(car, t);
          } else {
            car.yaw = lerpAngle(dirYaw(car.d), dirYaw(car.dOut), t);
          }
        }
      }

      // The race's early start (`launchFishtail`): the tail out and back about the nose, the
      // power held off. Off on anything else taking over the pose — a U-turn, a hop, a wreck.
      if (car.fishtail) {
        car.fishtail.t += dt;
        if (car.fishtail.t >= FISHTAIL_TIME || car.uturn || car.hopFrom != null || car.parked) {
          car.fishtail = null;
        } else {
          const { yaw, cap } = fishtailAt(car.fishtail.t);
          car.v = Math.min(car.v, cap);
          const px = car.x + Math.cos(car.yaw) * FISHTAIL_PIVOT;
          const pz = car.z - Math.sin(car.yaw) * FISHTAIL_PIVOT;
          car.yaw += yaw;
          car.x = px - Math.cos(car.yaw) * FISHTAIL_PIVOT;
          car.z = pz + Math.sin(car.yaw) * FISHTAIL_PIVOT;
        }
      }

      // Snow (`setSlip`, game/snow.js): the taxi's tail steps out through a corner and wobbles
      // back. Render-side like the fishtail, about the nose, so the lane and `car.s` carry on.
      if (car.isTaxi) slipPose(car, dt);

      // --- Loco Mode over the hump -----------------------------------------
      //
      // A boosting taxi cresting an arched span leaves it. Same `launchHop` a roadworks barricade
      // fires, because it is the same event: a ramp, a hop, a landing that loads the pitch spring.
      // What differs is that this ramp is the road itself.
      //
      // **Only while boosting.** The arch is a road at cruise — cars drive over it, and a taxi that
      // took off every time it crossed the river would make the bridges an obstacle rather than a
      // reward. Loco Mode is the one state where the city is already bending its own rules.
      //
      // **Launched so the hop's own apex lands on the deck's crest**, which is a derived number
      // and not a tuned one: the arc is `sin(pi u)` over `HOP_LEN` of travel, so it peaks half a
      // hop-length after the launch, and firing `HOP_LEN / 2` short of the top puts the taxi in
      // the air *over* the summit.
      //
      // The first cut fired on the descending slope instead, and the reason it read as "the bounce
      // starts late, almost at the apex" is that it did: `y > 0.75 * ARCH_RISE` holds across the
      // middle third of a `sin^2`, and requiring a negative slope on top of it selects the first
      // frame past the exact peak, every time. The height test was doing nothing — the slope test
      // was the whole gate — and the hop then peaked 2.75 units *down* the far side, where the road
      // is already dropping away and there is no launch left to read.
      //
      // It also lands better. Off the crest the taxi touched down 11.5 units along a 12-unit deck,
      // half a unit short of the abutment; off the climb it comes down at 8.75 with three units of
      // deck in hand.
      //
      // Keyed to the lane so one crossing is one jump. Without it the car lands still inside the
      // launch window and immediately goes again, which is a taxi skipping across the river like a
      // stone.
      // --- Up the drawbridge's leaf ----------------------------------------
      //
      // The gate said go (see MEGA_AIR_HEIGHT), and the taxi is on the deck lane now. The arc is
      // measured here rather than fixed: from where the taxi is to `MEGA_AIR_PAST` into the street
      // beyond the far bank, which differs by the junction's width. And it leaves at Loco's top
      // speed whatever it had built up from the line — a distance-paced arc flown at a crawl is a
      // taxi hanging over the river, and the hop's floor would land it in the channel.
      if (car === taxi && car.stuntGo && car.state === 'drive' && car.hopFrom == null
        && car.lane.id === car.stuntLane && bridgeStunt) {
        car.stuntGo = false;
        const hinge = bridgeStunt.hingeFor(car.lane.id);
        const ahead = car.lane.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
        const beyond = ahead && net.laneById.get(ahead.outLane);
        if (hinge && beyond) {
          const land = beyond.path.at(0).z + hinge.dir * MEGA_AIR_PAST;
          car.v = Math.max(car.v, overdriveTop());
          launchHop(car, true);
          car.hopKind = 'bridge';
          car.stuntFree = false;
          car.airPlan = null;
          car.hopLen = Math.abs(land - car.z);
          car.stuntHinge = hinge.z;
          car.stuntDir = hinge.dir;
          car.stuntLand = land;
          car.stuntTip = null;
          car.archHopLane = car.lane.id;
        }
      }

      if (car.isTaxi && !car.free && car.boost && car.state === 'drive' && car.hopFrom == null
        && (!hopFloorOn || car.v >= HOP_MIN_V)) {
        // `toCrest` is signed in +z and the span runs along Z, so `dirSign` turns it into a
        // distance *ahead* to the top. Infinity off a bridge, so a flat road never satisfies it.
        const ahead = deckHeightAt(car.x, car.z).toCrest * dirSign(car.d);
        if (ahead > 0 && ahead <= HOP_LEN / 2 && car.archHopLane !== car.lane.id) {
          car.archHopLane = car.lane.id;
          // A kick still being carried is the drift launch, if the far bank lets the taxi fly
          // straight over it — see DRIFT_LAUNCH_LEN.
          // The rocket engine is a kick of its own (`archAir`, off the shop's `gearFor`), at its own top speed.
          const kicked = car.drift?.phase === 'carry' || car.archAir === true
            || (car.kickSpentAt != null && car.travelled - car.kickSpentAt <= DRIFT_LAUNCH_GRACE);
          // Free-driving, the far bank's exit is a dice roll the player never sees, and losing the
          // jackpot to it reads as the game forgetting the kick. With no route, fly straight on.
          if (kicked && !car.route?.length) {
            const on = car.lane.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
            if (on) { car.intentLane = car.lane.id; car.intentTurn = on.id; }
          }
          let big = kicked && intentFor(car)?.hand === 'straight';
          // A route turning at the far bank does not cancel the launch — see `bigAirDetour`. The
          // route stays as it is until the junction drops it; the intent is what the taxi takes
          // once it has, so it is set straight here, the same way as the free-driving branch above.
          if (kicked && !big && bigAirDetour && car === taxi && car.route?.length) {
            const on = car.lane.exits.map((id) => net.turnById.get(id))
              .find((tn) => tn.hand === 'straight' && !closedLanes.has(tn.outLane));
            if (on) {
              car.intentLane = car.lane.id;
              car.intentTurn = on.id;
              car.launchDetour = car.lane.id;
              big = true;
            }
          }
          car.kickSpentAt = null;
          if (big && car.archAir) car.v = Math.max(car.v, boostCruise() * motorOf(car));
          // The roll goes the way the drift threw the tail (`driftSign`), so a left-hander onto the
          // bridge and a right-hander spin the taxi opposite ways.
          launchHop(car, big, { spin: -(car.driftSign || -1) });
        }
      }

      // Weave offset, in world units, + toward the road centreline. Applied at render only: the
      // simulation keeps the car on its lane coordinate, so following distances, stop lines and
      // turn arcs are all measured against the lane the car is nominally in — which is what makes
      // it safe to move the body around inside that lane at all.
      //
      // Order matters — the offset is perpendicular to the *lane*, so it has to be taken off the
      // unsteered heading before the steering angle is added on top.
      // The weave and the overtake are the same kind of thing — a lane-relative offset the
      // simulation does not know about — so they compose here rather than fighting over one
      // field. Keeping them apart matters: the weave's yaw is eased toward its target every
      // frame, and folding a 4-unit lane change into that eased value would have the ease drag
      // the car back out of the pass.
      // The taxi's swipe onto the kerb at a post box or a hot dog cart (game/streetprops.js) is a
      // third of the same kind, set from outside before this step.
      const lateral = car.lateral + car.passOffset + (car.swipeOffset ?? 0);
      if (Math.abs(lateral) > 0.001) {
        car.x -= Math.sin(car.yaw) * lateral;
        car.z -= Math.cos(car.yaw) * lateral;
      }
      // The pull-over's slope rides in here rather than with its shove below, because it *is* a
      // steering input: the nose and the front wheels should both point at the
      // kerb the car is diving for.
      const steer = car.steer + (car.passSlope ? Math.atan(car.passSlope) : 0)
        + (car.pulloverSlope ? Math.atan(car.pulloverSlope) : 0)
        + (car.asideSlope ? Math.atan(car.asideSlope) : 0)
        + (car.swipeSlope ? Math.atan(car.swipeSlope) : 0);
      if (steer) car.yaw += steer;

      // --- Front wheels point where the car is going.
      //
      // Differenced against the heading the *lane* gave it — after the weave, which is a genuine
      // steering input, and deliberately before the knock below, which is not.
      //
      // Paced by distance, like the weave and for the same reason: a car held at a red keeps the
      // lock it rolled up to the line with instead of straightening under a time-based ease, and
      // one stopped mid-turn — waiting for room to land — holds its wheels round the corner. That
      // is also what makes the divide safe, since a stationary car never reaches it.
      // `passCredit` is the road a standing lane change was credited with but did not cover (see
      // the pass block above); it is 0 for every car that is not the taxi and for every frame the
      // taxi is actually rolling, so the rule below is unchanged everywhere it already worked.
      const ds = car.travelled - car.prevTravelled + (car.passCredit ?? 0);
      car.prevTravelled = car.travelled;
      car.wheelAngle = steerToward(car.wheelAngle, car.yaw, car.prevSteerYaw, ds);
      car.prevSteerYaw = car.yaw;

      // The drift's tail-out: the nose swung past the heading into the turn, on a spring so it
      // rocks back through straight once on the way out. After the wheel angle, because this is a
      // slide and not a steering input — the front wheels point back along the road instead
      // (`driftSteer`, read where the taxi's wheels are set).
      if (car.isTaxi) {
        // Only a kicked drift slides. Every boosted corner did for a while, and it made the combo
        // hard to tell apart from just holding the pill, so plain Loco corners went back to the
        // lean alone; and so did the tap alone, which is a brake until the pill comes back.
        const want = !driftHolds(car) ? 0 : car.drift.phase === 'arc' ? 1
          : car.drift.phase === 'approach' ? 0.2 : 0;
        car.driftAmtV += ((want - car.driftAmt) * DRIFT_OMEGA * DRIFT_OMEGA - car.driftAmtV * DRIFT_DAMP) * dt;
        car.driftAmt += car.driftAmtV * dt;
        if (!car.drift && Math.abs(car.driftAmt) < 1e-3 && Math.abs(car.driftAmtV) < 1e-2) {
          car.driftAmt = 0;
          car.driftAmtV = 0;
        }
        const swing = car.driftSign * DRIFT_ANGLE * car.driftAmt;
        car.yaw += swing;
        car.driftSteer = Math.max(-STEER_MAX, Math.min(STEER_MAX, -swing));
      }

      // The pull-over: shove kerb-ward. (car.right = (sin(yaw), cos(yaw)); the taxi's weave uses
      // the same basis with the sign flipped.) At full yield a body edge sits 4.34 off the road
      // centreline, inside the 4.85 where the building façades start.
      //
      // **It carries no state gate of its own.** A real turn is excluded at the *target* (see
      // blockPulloverFor), which lets the offset ease out across the front of the arc instead of
      // vanishing on the frame the car commits to it — and going straight through a junction keeps
      // the whole offset. That second part is the difference between a car moving over and a car
      // flickering: a straight-through is `state === 'turn'` too (see `dOut !== d`), so gating on
      // 'drive' snapped every yielding car back to the lane centre
      // for the eight units of each junction box, 212 of the 353 interpenetrating frames left
      // after the pull-over first landed.
      if (car.pullover > 0.001 || car.aside > 0.001) {
        const push = Math.max(PULLOVER_LATERAL * car.pullover, SIREN_LATERAL * car.aside);
        car.x += Math.sin(car.yaw) * push;
        car.z += Math.cos(car.yaw) * push;
      }

      // Round the parked ramp truck (`setParkedRigs`). A car already out in the oncoming lane is round it.
      if (parkedRigs.length && !car.free && !car.staged) {
        for (const rig of parkedRigs) {
          const s = rigSpot(car, rig);
          if (s === null) continue;
          const { level, slope } = skirtAt(s, rig, (car.len ?? CAR_LEN) / 2);
          if (level <= 0) continue;
          const skirt = skirtOf(car, rig);
          const over = skirt * level * (1 - (car.pass ?? 0));
          car.x -= Math.sin(car.yaw) * over;
          car.z -= Math.cos(car.yaw) * over;
          car.yaw += Math.atan(skirt * slope);
        }
      }

      // A cop holding a roadblock or a brake check swings across the road rather than sitting
      // square in its lane — see SLEW_* above. Before the knock, so a ram shoves the slewed body.
      if (car.police && !car.staged) {
        if (car.roadblock > 0 && car.blockAxis != null) {
          if (car.slewTarget == null) {
            // Latch the diagonal once, so a cop still sliding round its arc as it brakes does not
            // flip between two of them. Nearest of the four to where the car is pointing; a car
            // lying square along the road (the brake check) is equidistant from two, and takes the
            // one that swings its nose left — across the centreline, into the oncoming lane.
            const road = dirYaw(car.blockAxis);
            let best = null;
            for (let k = 0; k < 4; k++) {
              const target = road + Math.PI / 4 + k * Math.PI / 2;
              const off = Math.atan2(Math.sin(target - car.yaw), Math.cos(target - car.yaw));
              if (!best || Math.abs(off) < Math.abs(best.off) - 1e-6
                || (Math.abs(Math.abs(off) - Math.abs(best.off)) <= 1e-6 && off > 0)) {
                best = { target, off };
              }
            }
            car.slewTarget = best.target;
            const lane = laneOffsetFor(car.d, car.i, car.j);
            car.slewLat = car.state !== 'drive' ? 0 : blocksOnCentreline(car) ? lane : lane / 2;
          }
          car.slew = Math.min(1, car.slew + dt / SLEW_TIME);
        } else {
          // Driven out of, not unwound: paced by the road the car covers, so a cop that has been
          // let go straightens up as it pulls away rather than rotating on the spot.
          car.slew = Math.max(0, car.slew - ds / SLEW_RECOVER);
          if (car.slew === 0) car.slewTarget = null;
        }
        if (car.slew > 0 && car.slewTarget != null) {
          const e = passEase(car.slew);
          const lat = car.slewLat * e;
          car.x -= Math.sin(car.yaw) * lat;
          car.z -= Math.cos(car.yaw) * lat;
          car.yaw += Math.atan2(Math.sin(car.slewTarget - car.yaw),
            Math.cos(car.slewTarget - car.yaw)) * e;
        }
      }

      // The shove off a bump, last of the offsets so it lands on top of everything the lane said.
      // After the wheel angle because a spin is not a steering input, and
      // run through `steerToward` it would slam the front wheels lock to lock.
      // Not on a staged car: its position is not re-derived each frame, so the offset would add up.
      if (car.knock && !car.staged) applyKnock(car, dt);
      // The taxi going round on its own oil slick (game/oilslick.js). A free one adds this to its own heading.
      if (car.isTaxi && car.oilYaw && !car.free && !car.staged) car.yaw += car.oilYaw;

      // A little vertical bob, scaled by how fast the car is actually going, so stopped traffic
      // sits still instead of idling like a boat.
      const bob = Math.sin(car.travelled * 2.4 + car.phase) * 0.045 * car.speedFactor;

      // Body roll through a corner. Leans *outward* — away from the turn centre — because that
      // is what weight transfer does, and leaning inward reads as a motorbike.
      let roll = 0;
      // The taxi's right-hander opens its window at the hold line — see CORNER_ROLL_OMEGA. So does
      // a chasing cop's, which arrives at the same kind of speed.
      const hard = car.isTaxi ? car.boost : car.chase > 0;
      const early = (car.isTaxi || car.chase > 0) && car.state === 'turn' && car.turn.hand === 'right';
      if (car.state === 'turn') {
        const start = early ? 0 : car.leadIn;
        const along01 = (Math.min(car.turnT, 1) * car.turnLen - start)
          / Math.max(1e-6, car.turnLen - start);
        if (along01 > 0) {
          const turnDir = car.turn.hand === 'right' ? 1 : car.turn.hand === 'left' ? -1 : 0;
          const lean = 0.3 * Math.min(2.2, Math.max(0.7, car.v / SPEED));
          roll = -turnDir * lean * Math.sin(Math.PI * Math.min(1, along01));
        }
      } else if (car.uturn?.sp) {
        // Leaning outward off the rate the body turns at, as any corner — measured across a frame.
        const { sp, time, dir } = car.uturn;
        const e = 1 / 120;
        const t = Math.min(1 - e, Math.max(e, car.uturn.t));
        const rate = (handbrakeAt(sp, t + e).a - handbrakeAt(sp, t - e).a) / (2 * e * time);
        roll = -dir * HB_TILT * Math.tanh(rate / HB_TILT_RATE);
      } else if (car.uturn?.kind === 'spin') {
        // Off the rate the body is turning at, leaning outward like any corner — so it tips one way
        // on the flick, hard the other through the swing, and back again on the whip. Squashed
        // through a tanh so the two small beats still read beside the big one.
        const rate = spinAngle(car.uturn.t).rate / SPIN_TIME;
        roll = -car.uturn.dir * SPIN_TILT * Math.tanh(rate / SPIN_TILT_RATE);
      } else if (car.uturn) {
        const lean = 0.3 * Math.min(2.2, Math.max(0.7, car.v / SPEED));
        roll = -car.uturn.dir * lean * Math.sin(Math.PI * Math.min(1, car.uturn.t));
      } else if (car.free && suspensionOn) {
        // Joystick mode: lean off the turn itself — see FREE_ROLL. Positive roll tips the top
        // toward the car's right, and a right turn swings `yaw` negative (forward is
        // (cos, −sin)), so `v · rate` already has the outward sign. Nothing in the air: the body
        // holds what it left the ground with and the landing's own roll takes over.
        // The heading without free driving's drawn sidestep lean (`freeLean`), which is not a turn.
        const turned = car.leanYaw == null ? 0 : car.yaw - (car.freeLean ?? 0) - car.leanYaw;
        const swing = Math.atan2(Math.sin(turned), Math.cos(turned));
        const rate = dt > 1e-6 ? swing / dt : 0;
        const lat = car.hopFrom == null && Math.abs(rate) <= FREE_YAW_RATE_MAX ? car.v * rate : 0;
        // Half as much again up on the monster wheels: the same car, a head taller.
        roll = FREE_ROLL * (car.monster ? 1.5 : 1) * Math.tanh(lat / FREE_ROLL_LAT);
      }
      car.leanYaw = car.yaw - (car.freeLean ?? 0);
      // The road's bumps — see ROAD_BUMP_GAP. Kicks into both springs' velocities, before either
      // integrates, so each rings out on its own period. On the ground and moving only.
      if (car.isTaxi && suspensionOn && !car.staged && car.hopFrom == null && car.bounceT == null) {
        if (car.bumpAt == null || car.bumpN == null) {
          car.bumpN = 0;
          car.bumpAt = car.travelled + ROAD_BUMP_GAP * (1 + bumpHash(0, 0));
        }
        if (car.travelled >= car.bumpAt) {
          const n = ++car.bumpN;
          // `rough` (main.js `turfTyres`): a lawn is lumpier than a street — closer bumps, harder,
          // with the size capped at ROUGH_SIZE_MAX so a drift across the park rocks rather than bucks.
          const rough = car.rough ?? 1;
          const pace = Math.min(ROAD_BUMP_TOP, Math.max(0, car.v) / SPEED);
          const size = (0.6 + 0.8 * bumpHash(n, 1)) * Math.min(rough, ROUGH_SIZE_MAX);
          car.pitchV += (bumpHash(n, 2) < 0.5 ? -1 : 1) * ROAD_BUMP_PITCH * pace * size;
          car.cornerRollV += (bumpHash(n, 3) < 0.5 ? -1 : 1) * ROAD_BUMP_ROLL * pace * size;
          // Never more than one per frame, and none banked up behind a teleport.
          car.bumpAt = Math.max(car.bumpAt, car.travelled) + ROAD_BUMP_GAP * (1 + bumpHash(n, 4)) / rough;
        }
      }
      if (car.uturn?.kind === 'spin' && dt > 0) {
        // Driven directly rather than through the spring: its ~0.5s period would smear three beats
        // a tenth of a second apart into one lazy rock. The spring is handed the tilt and its rate
        // as it stands, so it picks the body up without a jolt the frame the spin lands.
        car.cornerRollV = (roll - car.cornerRoll) / dt;
        car.cornerRoll = roll;
      } else if (car.isTaxi || car.police) {
        // Semi-implicit Euler, as the pitch spring below: stable at any frame rate this game sees.
        const target = roll * (early && hard ? CORNER_ROLL_GAIN : 1);
        car.cornerRollV += ((target - car.cornerRoll) * CORNER_ROLL_OMEGA * CORNER_ROLL_OMEGA
          - car.cornerRollV * CORNER_ROLL_DAMP) * dt;
        car.cornerRoll += car.cornerRollV * dt;
        roll = Math.max(-CORNER_ROLL_LIMIT, Math.min(CORNER_ROLL_LIMIT, car.cornerRoll));
      }

      // And the lane change leans too — but the *other way* from the corner above it, and that is a
      // deliberate call rather than a sign slip, so it is worth pinning down before someone
      // "fixes" it.
      //
      // A corner leans **outward**, away from the turn centre, because that is where weight
      // transfer actually throws a body; leaning inward there reads as a motorbike. A lane change
      // is negated against that: the car dips onto the edge it is heading *for*, so pulling out to
      // overtake drops the driver's side and tucking back in drops the passenger's. Physically it
      // is the wrong way round, and it was chosen after looking at both — a lane change is over in
      // half a second, and an outward lean spends that half second tipping *away* from the
      // direction the eye is being asked to follow.
      //
      // Positive roll is a lean to the car's right — the top tips toward +Z, which is `right` at
      // any yaw — so the negation is the whole of the difference. Added to the corner roll rather
      // than replacing it, since they are two things happening to one suspension, though in
      // practice they never overlap: a pass is only offered where the route carries straight on,
      // and a straight-through crossing has `turnDir` 0. Measured over eight cities at ?cars=22, a
      // pass is displaced through a real corner for exactly 0 frames.
      //
      // Speed-scaled on the corner lean's own clamp, because a lane change at cruise and one at
      // the overdrive top are not the same event.
      if (car.passBank) {
        roll -= car.passBank * PASS_BANK * Math.min(2.2, Math.max(0.7, car.v / SPEED));
      }

      // Up on the kerb. The outer wheels are the ones that climb it, so the body leans *toward*
      // the road — the same sign as the lean into a right-hand corner, and away from the kerb the
      // car is parked against. Only part of KERB_H because only part of the body is up there.
      // Summed with the two above rather than replacing them: they are three different things
      // happening to one suspension, and only the taxi ever has more than one of them at once.
      // The taxi's peek round a left-turner (`peeking`) is all four wheels up on the pavement, so
      // the whole KERB_H and no lean, risen with the swing.
      const peek = car.isTaxi && car.dodgeLateral === -peekLateral() ? passEase(car.pass) : 0;
      // Over for the siren is the same two wheels on the same kerb, once the body is far enough across to be on it.
      const over = Math.max(car.pullover, car.aside > 0.4 ? (car.aside - 0.4) / 0.6 : 0);
      const mount = KERB_H * (PULLOVER_MOUNT * over + peek);
      if (over > 0.001) roll -= PULLOVER_ROLL * over;

      // Rocking. Pitch is a spring-damper driven by longitudinal acceleration: braking dips the
      // nose forward, easing off the brake lifts it, and the underdamping (ζ ≈ 0.4) makes both
      // events end on a small bounce so it reads as suspension travel. Impulse to pitchV works
      // out as K·SCALE·Δv, independent of dt — a one-frame velocity jump (boost kick, stop-line
      // snap) delivers the same rock at any frame rate.
      //
      // A truck gets a smaller impulse (TRUCK_PITCH_SCALE) and more damping — heavier, so the same
      // Δv moves the nose less, and what motion there is dies out instead of rocking back through
      // another cycle. See the note by TRUCK_SPEED for where the two constants are defined.
      const accel = dt > 1e-6 ? (car.v - car.prevV) / dt : 0;
      car.prevV = car.v;
      // Brake lights read the same signal the pitch dip does — see BRAKE_ACCEL above — plus a
      // near-standstill floor so a car queued at a line stays lit instead of going dark the instant
      // accel settles back to zero. Eased rather than snapped straight to the target — see
      // BRAKE_LIGHT_RISE/FALL — which is what keeps a one-frame gap in `accel` from reading as a
      // flicker: the level doesn't have time to fall before the target is true again.
      //
      // Except a staged car whose engine has been switched off. The taxi parked nose-in at the
      // depot has its tail a few tenths of a unit behind a shut door, and a lit pod that close gets
      // under the bloom's depth bias (DEPTH_BIAS in game/bloom.js, 0.28 units) and glows through it.
      const brakeTarget = car.staged && car.stageLampsOff ? 0
        : accel < -BRAKE_ACCEL || car.v < BRAKE_STOP_V ? 1 : 0;
      car.brakeLevel += (brakeTarget - car.brakeLevel)
        * Math.min(1, dt * (brakeTarget > car.brakeLevel ? BRAKE_LIGHT_RISE : BRAKE_LIGHT_FALL));

      // Turn signals: on for TURN_SIGNAL_DUTY of every cycle rather than a plain 50/50 square wave
      // (see the note by TURN_SIGNAL_DUTY). A real turn is `dOut !== d` (see the note near the top
      // of this file) and `hand` says which way — read off the committed turn while the car is
      // crossing the junction, and off `intentFor` before that, which is what buys the lamp its
      // SIGNAL_LEAD units of warning instead of lighting up as the wheel goes over.
      //
      // A staged car has no committed turn to read — it is off the network — so it names the hand
      // itself through `stageSignal`. That is how the taxi indicates right on its way out of the
      // garage in the opening vignette. A parked car names nothing: it is going nowhere, and the
      // dice `intentFor` would roll for it are for a line it is not driving to.
      let hand;
      if (car.staged) {
        hand = car.stageSignal;
      } else if (car.state === 'turn') {
        hand = car.turn && car.turn.hand !== 'straight' ? car.turn.hand : null;
      } else if (!car.parked && car.lane.length - STOP_SETBACK - car.s <= SIGNAL_LEAD) {
        const intent = intentFor(car);
        hand = intent && intent.hand !== 'straight' ? intent.hand : null;
      } else {
        hand = null;
      }

      // The tail, topped up for as long as the hand holds so it only starts running down once the
      // car has landed in the exit lane. It also covers an intent abandoned at the line — a driver
      // cancelling a beat late is the same thing to look at.
      if (hand !== null) car.signalHold = SIGNAL_LINGER;
      else if (car.signalHold > 0) {
        car.signalHold = Math.max(0, car.signalHold - dt);
        hand = car.signalHand;
      }

      // No easing, unlike the brake level above — a signal is meant to read as a single blinker
      // flashing, so the level jumps straight to target. The clock restarts on every change of
      // hand, which opens each window *lit*: over a window this short a dark start costs the first
      // flash, which is most of what "it signals too late" was. It desyncs a queue as well as
      // `car.phase` used to, since no two cars reach their decision on the same frame.
      if (hand !== car.signalHand) { car.signalHand = hand; car.signalT = 0; }
      const lit = hand !== null && (car.signalT * TURN_SIGNAL_HZ) % 1 < TURN_SIGNAL_DUTY;
      car.signalT = hand === null ? 0 : car.signalT + dt;
      car.turnLeftLevel = lit && hand === 'left' ? 1 : 0;
      car.turnRightLevel = lit && hand === 'right' ? 1 : 0;

      const pitchScale = car.isTruck ? TRUCK_PITCH_SCALE : 1;
      const targetPitch = Math.max(-0.13, Math.min(0.13, accel * 0.014 * pitchScale));
      const pitchDamping = car.isTruck ? 6 * TRUCK_PITCH_DAMPING_MULT : 6;
      car.pitchV += ((targetPitch - car.pitch) * 60 - car.pitchV * pitchDamping) * dt;
      car.pitch += car.pitchV * dt;

      // Loco Mode kickoff: a short, one-shot wheelie added on top of the pitch spring — see
      // locoWheelie() for why it is shaped by hand rather than run through the spring. Clearing
      // the timer at the end keeps the pitch bookkeeping out of a weird state.
      let wheelieBoost = 0;
      if (car.chompT != null) {
        car.chompT += dt;
        if (car.chompT >= CHOMP_DUR) car.chompT = null;
        else wheelieBoost = chompPitch(car.chompT);
      }
      if (car.wheelieT !== undefined && car.wheelieT !== null) {
        car.wheelieT += dt;
        if (car.wheelieT >= WHEELIE_DUR) car.wheelieT = null;
        else wheelieBoost = Math.max(wheelieBoost, locoWheelie(car.wheelieT));
      }
      // Off a roadworks ramp. Read off distance travelled rather than a clock — see HOP_LEN —
      // so the arc is the same shape at cruise and in overdrive. Down to a floor: a taxi that
      // slows under HOP_FLOOR_V in the air finishes the arc on a clock rather than hanging there.
      let airY = 0;
      let airPitch = 0;
      let barrel = 0;
      let flip = 0;
      // Riding the drawbridge's leaf up to its tip. Kept apart from `airY`/`airPitch` because the
      // body is *on* a surface here, like the arch's deck: the sagitta lift below is for a pitch the
      // road under the car does not share, and the leaf does share it.
      let rampY = 0;
      let rampPitch = 0;
      let rampLean = 0;
      if (car.hopFrom != null) {
        const big = car.hopBig === true;
        const bridge = car.hopKind === 'bridge';
        // The floor (see HOP_FLOOR_V): whatever the car fell short of the floor's pace this frame is
        // taken off the launch point, so every reader of the arc — `hopProgress` included — sees
        // the same progress without knowing the floor exists.
        // Not a free-driven drawbridge jump's: its speed is its own, and the leaf has a floor of its own.
        if (hopFloorOn && car.hopSeenAt != null && !(bridge && car.stuntFree)) {
          const short = HOP_FLOOR_V * dt - (car.travelled - car.hopSeenAt);
          if (short > 0) car.hopFrom -= short;
        }
        car.hopSeenAt = car.travelled;
        const u = (car.travelled - car.hopFrom) / hopLenOf(car);
        if (u >= 1) {
          car.hopFrom = null;
          car.hopBig = false;
          car.hopKind = null;
          car.hopSeenAt = null;
          car.stuntAir = 0;
          // Touchdown, and the only frame that can see it. Hand the landing to the bounce, load the
          // suspension, and tell anything outside the sim that it happened — see `onTaxiLand`.
          car.bounceT = 0;
          // A hop off a low leaf (`megaRamp`) lands like any other hop: no slam, no Mega Air.
          const stunt = big && !(bridge && car.megaPlan && !car.megaPlan.flip);
          // On the physics (see AIR_G) the slam is as hard as the taxi comes down: the squat scales
          // with the vertical speed at touchdown, which on a parabola is the pop it left with.
          car.bounceGain = !stunt ? 1
            : car.megaPlan?.phys ? DRIFT_SLAM * Math.min(1.4, Math.max(0.5, car.megaPlan.vyLand / JUMP_REF_VY))
            : !bridge && car.airPlan ? DRIFT_SLAM * Math.min(1.4, Math.max(0.75, car.airPlan.vy / AIR_POP))
              : bridge && car.megaPlan
                ? DRIFT_SLAM * Math.min(1.4, Math.max(0.75, car.megaPlan.vyLand / MEGA_REF_VY_LAND))
                : DRIFT_SLAM;
          car.airPlan = null;
          car.megaPlan = null;
          car.pitchV -= BOUNCE_PITCH * car.bounceGain;
          // Where Big Air came down, for Crushin' It's window past it (sim/collisions.js `crushing`).
          if (stunt) car.slamAt = car.travelled;
          if (car.isTaxi) emitLand(car, stunt, bridge ? 'bridge' : null);
        } else if (bridge) {
          // Horizontal distance from the leaf's hinge, live angle: the leaf is still rising.
          const th = bridgeStunt ? bridgeStunt.angle() : 0;
          const reach = (bridgeStunt?.leafLen ?? 0) * Math.cos(th);
          const h = (car.z - car.stuntHinge) * car.stuntDir;
          if (car.stuntTip == null && h < reach) {
            rampY = Math.max(0, h) * Math.tan(th);
            rampPitch = h > 0 ? th : 0;
          } else {
            // Off the tip: from its height and angle into an arc that peaks at MEGA_AIR_HEIGHT and
            // comes down at road level past the far bank. Steeper than the leaf at the lip, which
            // is the kick — on a 30-degree ramp the true projectile apex is ~5 units, and that is a
            // hop over a river rather than the biggest thing the taxi does.
            if (car.stuntTip == null) {
              car.stuntTip = { h: Math.max(reach, h), y: (bridgeStunt?.leafLen ?? 0) * Math.sin(th), th };
              if (car.stuntFree) {
                // Free driving (`planJump`): the speed it got up the leaf with and the leaf's own
                // angle, and it comes down where that puts it.
                const tip = car.stuntTip;
                const plan = planJump(car.rampV, th, tip.y, car.stuntRunway - tip.h);
                const farH = 2 * (bridgeStunt?.leafLen ?? 0);
                // Clear of the far bank and higher than an ordinary hop is the stunt (the slam, the
                // slow-mo, Mega Air +3); short of the bank it comes down on the far leaf.
                plan.flip = tip.h + plan.len > farH && plan.apex > HOP_HEIGHT;
                const landH = Math.max(tip.h + plan.len, farH);
                car.airFrom = car.travelled - (h - tip.h);
                car.hopLen = car.airFrom - car.hopFrom + landH - tip.h;
                car.stuntLand = car.stuntHinge + car.stuntDir * landH;
                car.megaPlan = plan;
              } else if (airPhysicsOn) {
                // Planned here, not at the launch: the leaf is still rising under the car, so its
                // angle and the tip's height are only known as the wheels leave it. The landing
                // moves with the plan, and the arc's length (`hopLen`, from the launch) with it.
                const tip = car.stuntTip;
                const tipZ = car.stuntHinge + car.stuntDir * tip.h;
                const plan = planMegaAir(car.v, th, tip.y, bigAirWindow(car.x, tipZ, car.stuntDir));
                // A hop that comes down on the far leaf rides it down to the far bank (see below).
                const farH = 2 * (bridgeStunt?.leafLen ?? 0);
                const landH = Math.max(tip.h + plan.len, plan.flip ? 0 : farH);
                const was = (car.stuntLand - car.stuntHinge) * car.stuntDir;
                car.hopLen = Math.max(1e-6, car.hopLen + landH - was);
                car.stuntLand = car.stuntHinge + car.stuntDir * landH;
                car.megaPlan = plan;
              }
            }
            const tip = car.stuntTip;
            const landH = (car.stuntLand - car.stuntHinge) * car.stuntDir;
            const span = Math.max(1e-6, landH - tip.h);
            const uNow = Math.min(1, (car.travelled - car.hopFrom) / car.hopLen);
            // Paced by `u` where the taxi itself falls behind it. Read off `z` alone, the pose
            // ignored the floor (HOP_FLOOR_V): a taxi held to nothing in the air drew at the apex
            // while `u` walked on to touchdown, then dropped fourteen units in one frame.
            const flown = Math.max(h, landH - car.hopLen * (1 - uNow));
            const v = Math.min(1, Math.max(0, (flown - tip.h) / span));
            const plan = car.megaPlan;
            if (plan) {
              // The projectile (see MEGA_G): one parabola through the tip, the apex and the landing,
              // the body pointed part-way along it like Big Air's. Measured in travel past the tip,
              // which is `v * plan.len` whenever the flight ends where the parabola does.
              const x = Math.max(0, flown - tip.h);
              if (plan.phys) {
                airY = jumpHeightAt(plan, x);
                airPitch = jumpPitchAt(plan, x);
              } else {
                airY = x <= plan.len ? plan.apex - plan.k * (x - plan.xp) ** 2 : 0;
                const climb = -2 * plan.k * (x - plan.xp);
                airPitch = Math.max(-AIR_PITCH_MAX, Math.min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * Math.atan(climb)));
              }
              // A hop short of the far bank comes down on the far leaf, which is rising (or
              // falling) at the same angle from its own hinge, and rides down it.
              const leafLen = bridgeStunt?.leafLen ?? 0;
              const fromFar = 2 * leafLen - flown;
              const farY = (plan.phys || !plan.flip) && fromFar >= 0 && fromFar <= leafLen * Math.cos(th)
                ? fromFar * Math.tan(th) : 0;
              if (farY >= airY) {
                airY = farY;
                airPitch = farY > 0 ? -th : 0;
              }
              airY = Math.max(0, airY);
            } else {
              airY = tip.y * (1 - v) + MEGA_AIR_HEIGHT * Math.sin(Math.PI * v);
              airPitch = tip.th * Math.cos(Math.PI * v);
            }
            flip = !plan || plan.flip ? megaFlipAt(v) : 0;
          }
          car.stuntAir = airY + rampY;
        } else if (car.hopKind === 'ramp') {
          // Up the ramp truck and off it (see `planRampAir`). On the deck it is a surface under the
          // wheels, like the leaf, so it goes in as `rampPitch` and skips the sagitta lift.
          const at = rampPose(car);
          if (at.up) { rampY = at.y; rampPitch = at.pitch; } else { airY = at.y; airPitch = at.pitch; }
          // The truck is half up on the kerb, so its deck leans: with it on the way up, level again soon after.
          const { run, roll: lean } = car.rampUp;
          const up = car.travelled - car.hopFrom;
          const on = at.up ? Math.min(1, up / Math.max(1e-3, run * 0.45)) : 1 - Math.min(1, at.u / RAMP_PITCH_BLEND);
          rampLean = -lean * on;
          rampY += (KERB_H / 2) * (lean ? on : 0);
          barrel = airRollAt(car.airPlan, at.u);
        } else if (big && car.airPlan) {
          // A projectile (see AIR_G): the parabola, the body pointed part-way along its velocity,
          // and the roll spun at a rate.
          const plan = car.airPlan;
          airY = airHeightAt(plan, u);
          const climb = (4 * plan.apex * (1 - 2 * u)) / plan.len;
          airPitch = Math.max(-AIR_PITCH_MAX, Math.min(AIR_PITCH_MAX, AIR_PITCH_FOLLOW * Math.atan(climb)));
          if (car.isTaxi) barrel = airRollAt(plan, u);
        } else {
          airY = (big ? DRIFT_LAUNCH_HEIGHT : HOP_HEIGHT) * Math.sin(Math.PI * u);
          // Nose up as it leaves the ramp, level at the apex, nose down into the landing. Positive
          // is nose-up here, the same sense as locoWheelie.
          airPitch = (big ? DRIFT_LAUNCH_PITCH : HOP_PITCH) * Math.cos(Math.PI * u);
          if (big && car.isTaxi) barrel = barrelRollAt(u);
        }
      } else if (car.bounceT != null) {
        // A separate field from `hopFrom` on purpose: everything that asks "is the taxi airborne"
        // — the barricade's landing event, the roadworks pack-up, the probe's hop assertions — is
        // asking about the *arc*, and a bounce that answered yes would move all of them.
        car.bounceT += dt;
        if (car.bounceT >= BOUNCE_DUR) car.bounceT = null;
        else {
          // The slam's gain goes into the squat and not the rebounds: a drop from ten units should
          // bottom the springs out, and rebounds scaled with it measured 1.1 units of hop off the
          // road afterwards, which reads as a rubber ball rather than as weight.
          const bounce = landingBounce(car.bounceT);
          airY = bounce < 0 ? bounce * (car.bounceGain ?? 1) : bounce;
          // Summed onto the corner and lane-change leans above rather than replacing them — three
          // things happening to one suspension, and landing out of a boosted turn is exactly when
          // two of them overlap.
          roll += landingRoll(car.bounceT) * (car.bounceGain ?? 1);
        }
      }

      // --- Over a bridge -------------------------------------------------------
      //
      // The fixed spans arch, and this is where a car goes up and over one. **Render-only**, on
      // exactly the terms the ramp above it is: `car.s`, `car.lane`, the turn decision, following
      // distance and the collision test all carry on as if the deck were flat, so a piece of
      // scenery cannot break the sim.
      //
      // Sampled at the **nose and the tail**, not at the centre. A rigid body pitched to the
      // tangent under its own origin floats at the crest and buries its nose at the foot — the
      // error is the sagitta of a 3.4-unit chord on a curve that rises 1.1 over 12, which is a
      // visible fraction of a wheel. Two lookups cost four rectangle tests each and are simply
      // correct.
      const ahead = CAR_LEN / 2;
      const nose = deckHeightAt(car.x + Math.cos(car.yaw) * ahead, car.z - Math.sin(car.yaw) * ahead);
      const tail = deckHeightAt(car.x - Math.cos(car.yaw) * ahead, car.z + Math.sin(car.yaw) * ahead);
      const deckY = (nose.y + tail.y) / 2 + rampY;
      // Positive is nose-up, the same sense as `locoWheelie` and the ramp's `airPitch`.
      const deckPitch = Math.atan2(nose.y - tail.y, 2 * ahead) + rampPitch;

      // A pothole, faked. game/flatbed.js writes these on the one truck it owns to jolt it over
      // bumps that are not in the road; render-only like everything else in this block, and 0 (or
      // absent) on every other car.
      roll += car.joltRoll || 0;
      const shownPitch = car.pitch + wheelieBoost + airPitch + deckPitch + (car.joltPitch || 0);
      // How far the body is off the road and how it is pitched, for anything drawn at the car's
      // tailpipe — the Loco plume used to burn at road height under a taxi ten units up.
      // The monster wheels hold the taxi up (`rideHeight`), and take it over cars (`over`, game/rollover.js).
      const ride = car.isTaxi ? taxiRideHeight() + (car.over?.lift ?? 0) : 0;
      car.shownLift = airY + deckY + ride;
      car.shownPitch = shownPitch;
      car.shownBarrel = barrel;
      car.shownFlip = flip;

      // Roll and pitch both pivot on the car's origin at road level, so tilting drives one edge
      // underground. Lifting by the sagitta of each keeps the low edge on the tarmac and reads as
      // suspension travel rather than clipping. Not for the deck's own pitch: `deckY` is already
      // the mean of the nose's and the tail's deck heights, so a body pitched to the deck has both
      // ends on it, and lifting by that sagitta too floated a car 0.32 off the foot of an arch —
      // the probe caught a front wheel 1.0 above the deck under it.
      const lift = Math.abs(Math.sin(roll)) * (CAR_W / 2)
        + Math.abs(Math.sin(shownPitch - deckPitch)) * (CAR_LEN / 2);

      if (car.isTaxi) {
        // `mount` is always 0 here — pulloverTargetFor skips the taxi — but it costs nothing to keep
        // the two position lines saying the same thing. `kerbLift` is the opening vignette's, and
        // is 0 for every frame of an ordinary run: it is how a staged taxi stands on the pavement
        // outside its garage and then comes down the dropped kerb onto the road.
        taxiGroup.position.set(car.x, ROAD_Y + bob + lift + airY + mount + car.kerbLift + deckY + ride, car.z);
        // 'YXZ' — not the default — for the same reason the ambient euler below says so. See the
        // note there: with the default order the roll is applied about the *world* X axis, which
        // only doubles as the car's own axis when it happens to be driving east.
        // The kerb lean (game/freedrive.js KERB_TRACK) goes on after the sagitta lift above, not into
        // `roll`/`shownPitch` before it: it is the road under the wheels tilting, like `deckPitch`,
        // and `kerbLift` is already the mean of the four wheels' heights, so lifting by its sagitta
        // too would float the low side off the road.
        taxiGroup.rotation.set(roll + rampLean + (car.kerbRoll || 0) + (car.over?.roll ?? 0), car.yaw,
          shownPitch + (car.kerbPitch || 0) + (car.over?.pitch ?? 0),
          BODY_EULER_ORDER);
        if (barrel !== 0) {
          // Post-multiplied, so the turn is about the body's own long axis *after* the pitch — a
          // roll folded into the euler's X turns about the unpitched axis and wobbles the nose.
          // Then the position moves by however far that swung BARREL_PIVOT, so the pivot stays put.
          barrelUp.set(0, BARREL_PIVOT, 0).applyQuaternion(taxiGroup.quaternion);
          taxiGroup.quaternion.multiply(barrelQuat.setFromAxisAngle(barrelAxis, barrel));
          barrelPivot.set(0, BARREL_PIVOT, 0).applyQuaternion(taxiGroup.quaternion);
          taxiGroup.position.add(barrelUp).sub(barrelPivot);
        }
        if (flip !== 0) {
          // The bridge jump's front flip: the same post-multiplied turn about the same pivot, about
          // the body's own lateral axis (local Z) instead of its long one. Negative is nose over.
          barrelUp.set(0, BARREL_PIVOT, 0).applyQuaternion(taxiGroup.quaternion);
          taxiGroup.quaternion.multiply(barrelQuat.setFromAxisAngle(flipAxis, flip));
          barrelPivot.set(0, BARREL_PIVOT, 0).applyQuaternion(taxiGroup.quaternion);
          taxiGroup.position.add(barrelUp).sub(barrelPivot);
        }
        updateTaxiPaint(car.yaw);
        rollTaxiWheels(car.v * dt);
        setTaxiSteer(car.driftAmt ? car.driftSteer : car.wheelAngle);
        updateTaxiSign(dt, car.v);
        setTaxiLights(Math.max(car.brakeLevel, runningFor(car) * TAIL_FLOOR),
          car.turnLeftLevel, car.turnRightLevel);
        continue;
      }

      // `kerbLift` is the drive-through's (game/drivethru.js): up the dropped kerb onto the joint's
      // lot and down the other. It was only ever read on the taxi's line above, so every car in the
      // drive-through crossed the lot at road height with its wheels sunk 0.38 into the slab —
      // invisible against dark asphalt, obvious once the lot was paved pale (2026-10-26).
      pos.set(car.x, ROAD_Y + bob + lift + mount + car.kerbLift + deckY + (car.jolt || 0)
        // Come down on the pavement, and driving off it again (game/tumble.js).
        + (car.toss?.y || 0), car.z);
      // The order is load-bearing and the default is wrong here. Three composes 'XYZ' as
      // Rx·Ry·Rz, so the roll lands *outside* the yaw and turns about the world X axis — which is
      // the car's own long axis only when the car is driving east. Head north or south and the
      // same number renders as pitch and the lean disappears; head west and it leans the wrong
      // way. 'YXZ' is Ry·Rx·Rz: yaw first, so the roll turns about the body, and the lean is the
      // same at every heading. (The two orders agree exactly at yaw 0, which is why the passing
      // lab — a road running due east — could never have caught this.)
      // A scared cop shakes in its tyres (game/spook.js). Drawn only.
      const shake = car.spooked ? SPOOK_SHAKE * Math.sin(stats.time * SPOOK_SHAKE_RATE + car.instanceIndex * 1.7) : 0;
      quat.setFromEuler(euler.set(roll + shake, car.yaw + shake * 0.8, shownPitch, BODY_EULER_ORDER));
      // Thrown by the boxing glove: a loose body with its own place and turn, and no springs under it.
      if (car.toss?.q) {
        pos.set(car.x + car.toss.x, ROAD_Y + car.toss.y, car.z + car.toss.z);
        quat.copy(car.toss.q);
      }
      matrix.compose(pos, quat, carScl);
      // A car the taxi has dented keeps its body pose for game/cardamage.js, which hangs its lids
      // and lamp housings off it. Before the skin below zeroes `matrix`: the cruiser is drawn by
      // its own group, and its lids still want the pose.
      if (car.wear) car.wear.matrix.copy(matrix);
      // Drawn by somebody else's mesh: hand it the pose, and collapse this car's instance — body,
      // wheels, pods and bar all compose through `matrix`, so zeroing it hides every part at once.
      // A guest has no instance at all (see `enterGuest`): its owner draws it, and there is no slot
      // in any buffer for `writeAmbient` to write.
      // A skin set by hand rather than through `wearSkin` draws a group the replay cannot see.
      // Counted rather than thrown: the probe fails on it, and a player is better off with the
      // pop-in than with a frame loop that stops.
      if (car.skin && !drawnRoots.has(car.skinRoot)) unrootedSkins += 1;
      if (car.guest) {
        car.skin?.(pos, quat, car);
        continue;
      }
      if (car.skin) {
        car.skin(pos, quat, car);
        (car.skinPose ??= new THREE.Matrix4()).copy(matrix);
        matrix.copy(ZERO_MATRIX);
      }
      writeAmbient(car);
      // ...except its lamps, for a skin that asks for them (`skinLamps`, 0..1). The patrol cruiser
      // has no brake, blinker or head lamps of its own, and collapsing the instance took these
      // with it: a cop car that cruised the whole city without once signalling or braking, beside
      // a robbery's cop car — the same car, as an instance — that did both (Tyler, 2026-10-26).
      // The skin sets the level to its own fade, so the pods dissolve in and out with the body.
      if (car.skin && car.skinLamps > 0) {
        matrix.copy(car.skinPose);
        writeLamps(car, car.skinLamps);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    wheelMesh.instanceMatrix.needsUpdate = true;
    truckMesh.instanceMatrix.needsUpdate = true;
    truckWheelMesh.instanceMatrix.needsUpdate = true;
    truckBoxMesh.instanceMatrix.needsUpdate = true;
    bumperMesh.instanceMatrix.needsUpdate = true;
    truckBumperMesh.instanceMatrix.needsUpdate = true;
    sirenHousingMesh.instanceMatrix.needsUpdate = true;
    policeCabMesh.instanceMatrix.needsUpdate = true;
    for (const classic of classicDrawn) classic.instanceMatrix.needsUpdate = true;
    if (copMesh) {
      // To the whole fleet while a cop is drawn, and to nothing while none is: see `copMesh`.
      copMesh.count = copLive ? ambient.length : 0;
      copWheelMesh.count = copMesh.count * FRONT.length;
      copLive = false;
    }
    headMesh.count = brakeMesh.count;
    truckHeadMesh.count = truckBrakeMesh.count;
    coneMesh.count = brakeMesh.count;
    truckConeMesh.count = truckBrakeMesh.count;
    for (const light of lightMeshes) light.instanceMatrix.needsUpdate = true;
    for (const cone of coneMeshes) cone.instanceMatrix.needsUpdate = true;

    // --- Stop bar colours, one per approach.
    for (let index = 0; index < bars.length; index++) {
      const bar = bars[index];
      const sig = displaySignal(bar.lane, t);
      headColor.set(sig.open
        ? PALETTE.lightGreen
        : sig.yellow ? PALETTE.lightYellow : PALETTE.lightRed);
      barMesh.setColorAt(index, headColor);
    }
    if (barMesh.instanceColor) barMesh.instanceColor.needsUpdate = true;
  }

  /** Fixed-step warm-up so screenshots show settled traffic, deterministically. */
  function warmup(seconds, step = 1 / 60) {
    for (let elapsed = 0; elapsed < seconds; elapsed += step) update(step);
  }

  return {
    /** The shop parts' own handles on the drawn taxi (geometry/taxi.js): the glove's stretch, a part's mesh. */
    setTaxiGlove, setTaxiSeat, seatFrame, taxiJet, magnetFrame, rockMagnet, poseGoose, poseOil, spinDisco, setBeacon, beaconLamp, setDog, tongueTip, setMohawk, setFez, setBobbles, setTaxiCoat, setTaxiWash, setInk, taxiPartMesh, trunkLoad, setTrunkLoose,
    cars, taxi, taxiGroup, taxiDamage, setTaxiOccupied, setTaxiHighlight, setTaxiDoor, setTaxiParts, taxiNoseReach, taxiRideHeight, taxiStockWheels, updateTaxiPaint, setCarCount, fitCarCount, mesh,
    settleTaxiSign,
    wheelMesh, barMesh, update, warmup,
    /**
     * The rare classics' body meshes, index-aligned with `mesh` — see `classicMeshes`. A car is
     * drawn by `bodyMeshFor(car)` and holds a zero matrix in the others, so anything that reads a
     * car's transform back off an instance (the ghost outlines) has to ask that, not `mesh`.
     */
    classicMeshes, bodyMeshFor, modelOf,
    /** The convertible's interior and driver, index-aligned with `mesh`, and every mesh the classics add. */
    classicInteriorMesh: interiorMesh, classicDrawn,
    /** The fleet's bumpers, drawn apart from the bodies — see `bumperMesh`. */
    bumperMesh, truckBumperMesh,
    /** A car's paint, cop or not: game/cardamage.js paints a lid it has knocked open with it. */
    bodyColor,
    /**
     * Bring `n` cop cars onto the map, entering from off screen as near `near` as the camera
     * allows. Answers how many actually arrived — a saturated network can legitimately place
     * fewer, and the caller re-asks on a later frame. They are cars the robbery *brought*, not
     * ambient cars repainted; see the cop-car section for why that distinction is the whole point.
     */
    enterPolice,
    scareCop,
    /** Take one cop car off the road. Only the last one placed — see the function itself. */
    leavePolice,
    /** Exchange two cop cars' places in the instance buffer, so either can be made the last. */
    swapAmbient,
    /** Take one particular cop off the road, wherever it is in the fleet. */
    retirePolice,
    /** Every cop car off the road at once: the end of an event. */
    clearPolice,
    /** A vehicle outside the fleet, drawn by its owner — see the guests section. */
    enterGuest,
    retireGuest,
    /**
     * Close junction (i, j) to traffic, or open it again. A closed box is held like one with a car
     * stranded in it, for everyone but a boosting taxi — see `sealedFor`. Cars
     * already inside finish their crossing; the caller waits for the box to empty.
     */
    sealJunction: (i, j, on = true) => {
      if (on) sealed.add(`${i},${j}`); else sealed.delete(`${i},${j}`);
    },
    /** Is junction (i, j) closed? For the probe. */
    isSealed: (i, j) => sealed.has(`${i},${j}`),
    /** The cars currently on it, for the probe and the tools. Live, not a copy. */
    policeCars,
    /**
     * The multiplier a chasing cop's cruise ceiling is lifted by — see CHASE_SPEED.
     *
     * Exported so `game/robbery.js` can state the gap it is relying on (a cop cruises under a
     * boosting taxi and over an unboosted one) against the number rather than against a copy of it,
     * and so the probe can assert the ordering rather than the constant.
     */
    chaseSpeed: () => CHASE_SPEED,
    /** What a frightened car runs at, as a multiple of cruise — the probe asserts CHASE_SPEED
     *  clears it, because a pursuer slower than what it scatters cannot use the gap it made. */
    scatterSpeed: () => SCATTER_SPEED,
    /** What a chasing cop takes a corner at, as a fraction of its own cruise. */
    chaseCornerSpeed: () => CHASE_CORNER_SPEED,
    /**
     * How hard a chasing cop pulls away, and the two rates the probe brackets it between.
     *
     * Exported as three because the *ordering* is what matters and it has been wrong twice: a cop
     * that accelerates like an ordinary car never reaches a raised ceiling, and one that
     * accelerates like the pill takes the point out of pressing it.
     */
    chaseAccel: () => CHASE_ACCEL,
    ambientAccel: () => ACCEL,
    boostAccelTop: () => BOOST_ACCEL,
    /** Called with `{ x, z, yaw, v, deck }` on the frame the taxi's hop touches down. */
    onTaxiLand: (cb) => { landListeners.push(cb); },
    wreckShell, stats,
    reviveWrecks,
    clearAround, flatHasRoom, unflatten,
    reviveCar,
    trimToStart,
    wearSkin,
    /** Every group drawn in a car's place, the taxi's included — the crash replay tapes these. */
    drawnRoots,
    /** For the probe: render passes that drew a skin `wearSkin` never saw. */
    unrootedSkins: () => unrootedSkins,
    lightPhase, displayPhase,
    // The instanced cars, index-aligned with `mesh`, and how `wheelMesh` is indexed off them
    // (`instanceIndex * wheelsPerCar + w`). Anything reading those matrices back needs both —
    // game/carghosts.js does. Passed out rather than derived, because `wheelMesh.count /
    // mesh.count` divides by zero under `?cars=1`, where there are no ambient cars at all.
    ambient, wheelsPerCar: FRONT.length,
    // Trucks, passed out the same shape so main.js can occlude them and wire up their AO
    // prepass — but not folded into `ambient`/`wheelsPerCar` above, since those are index-aligned
    // with the *car* meshes and game/carghosts.js reads them as such.
    truckMesh, truckWheelMesh, truckBoxMesh, trucks, truckWheelsPerCar: TRUCK_FRONT.length,
    // The unlit bar under a cop car's lamps, and its white cab, one instance per ambient car.
    // Out for the probe.
    sirenHousingMesh, policeCabMesh,
    /**
     * Every self-lit mesh this module owns — the fleet's six instanced pod meshes and the taxi's
     * six ordinary ones — for `main.js` to put in the bloom (`markEmissive` in game/bloom.js).
     *
     * Off `lightMeshes` rather than a list restated here, so a seventh lamp arrives in the bloom by
     * being built rather than by being remembered.
     *
     * Handed out rather than marked here because `sim/` may not import from `game/`, the same
     * reason the AO occluders are marked from `main.js`. The instanced ones need no per-frame
     * bookkeeping at all: a pod that is off has already had its instance matrix collapsed to a
     * zero scale by `writeAmbient`, and a degenerate triangle rasterises nothing whichever
     * material it is wearing — so the bloom switches off exactly when the lamp does.
     */
    emissiveMeshes: [...lightMeshes, ...taxiLights, ...(taxiSignLamp ? [taxiSignLamp] : [])],
  };
}
