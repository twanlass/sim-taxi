import { firstShift, planned } from './shiftplan.js';
import * as THREE from 'three';
import { inkAs } from './inkclass.js';
import { cityNetwork } from '../city/roadnet.js';
import { KERB_H } from '../city/ground.js';
import { lineX, lineZ } from '../city/grid.js';
import { cloneProp, unlitMaterial } from '../util/geo.js';
import { warmWreckOf } from './vanish.js';
import { stripGhostOutlines } from '../geometry/ghostoutline.js';
import { PALETTE } from '../palette.js';
import { CAR_LEN, CAR_W, ROBO_SPEED, ROBO_STOP_DWELL, STOP_DWELL, STOP_SETBACK, stopDistance } from '../sim/traffic.js';
import { createRoboTaxiMesh, ROBO_SCALE, ROBO_BAND_TIME, BALL_R } from '../geometry/robotaxi.js';
import { createFleetMesh, FLEET_LOOKS } from '../geometry/robofleet.js';
import { findRoute, planOrigin, serviceLaneCost } from './route.js';
import { BOARD_SECONDS, cornerFor, kerbFor } from './fares.js';
import { markOccluder } from './ssao.js';
import { createDiamond, DIAMOND_HALF_H } from '../geometry/diamond.js';
import { createRiderGlyph, glyphFloat } from '../geometry/riderglyph.js';
import { MARKER_BASE, turnGlyph } from './faremarker.js';
import { markEmissive } from './bloom.js';

// The robo-taxis: the city council's driverless cabs, arriving in town to take your riders.
//
// Each one is a guest car in traffic (`enterGuest`, sim/traffic.js) wearing the glass-topped pod
// of geometry/robotaxi.js, with `car.robo` set — which is everything the sim knows about it: it
// cruises at ROBO_SPEED, crawls round corners, pulls away gently and sits out the long stop at every
// junction (ROBO_STOP_DWELL). It queues, stops, can be bumped and can be wrecked like any car.
//
// What it does that a car does not is **hunt**. While its seat is empty it picks the waiting rider
// nearest to *itself* — never the one the player is heading for, never reacting to the taxi at all:
// traffic stays predictable and the player is the one who takes the risk — marks that rider with a
// cyan ring, and drives there. If it gets to their junction first it stops, the rider runs over and
// hops in (`fares.steal`), the fare leaves the board with no strike, and the robo-taxi drives them
// to the drop-off they would have asked the taxi for, where they get out and walk to the kerb on
// the delivered rider's own animation (`fares.robotDropoff`). Then it hunts again. (Tyler,
// 2026-11-07: "for all intents and purposes, look and feel like an AI taxi". The first cut just
// wandered for 20 s with the rider aboard.) Slow is the player's counterplay: a taxi
// that goes for the marked rider nearly always gets there first. One that ignores them does not.
//
//   off      not on the map yet, or written off and waiting to come back
//   hunt     seat empty: driving at its claimed rider, or wandering while there is none
//   board    stopped at the corner while the rider runs over and gets in
//   ride     carrying them to their drop-off, lamps steady
//   drop     stopped at the drop-off while they get out

/** How many are about at once. */
export const ROBO_COUNT = 2;

/**
 * Arcade's rider race (fares.js RACE_WAITING): quicker, so a rider one of them has claimed is a race
 * the taxi can lose, and **ramped** rather than all at once (Tyler, 2026-11-26: "starting with a few
 * is chaotic"): `ramp[n]` is the drop-offs it takes before the (n + 1)th comes on — one after the
 * first, a second after the fourth, a third after the eighth. Untuned; Tyler expects to tune it. The classic robot — ROBO_SPEED with a
 * two-second halt at every all-way stop — was so slow that "a rider marked cyan is a race the taxi
 * nearly always wins if it goes", which made the claim something to ignore. `pace` scales its
 * cruise and corner speed (sim/traffic.js `car.roboPace`); `dwell` is an ordinary car's halt.
 * Every number is still a fixed rule of the car, set when it arrives: it never reacts to the taxi.
 */
export const RACE = Object.freeze({ count: 3, ramp: Object.freeze([1, 4, 8]), pace: 0.78 / 0.55, dwell: STOP_DWELL });

/**
 * Arcade's timed shifts (game/waves.js): how many are out is the shift plan's (shiftplan.js), from shift
 * `from`, and every shift after makes them all keener (Tyler, 2026-12-24: "ramp them + make them more
 * agro as time goes on"). Keener is quicker — `paceStep` more of ROBO_SPEED per shift, up to
 * `paceMax`, which is an ordinary car's cruise (1 / 0.55), so they never tailgate traffic — and a
 * shorter halt at the all-way stops, down to `dwellMin` of a car's. It is still a rule of the shift
 * and never of the taxi: nothing here reads where the player is. First guesses, for tuning.
 */
export const SHIFT_ROBOS = Object.freeze({ from: firstShift('robos'), max: 4, paceStep: 0.12, paceMax: 1.8, dwellStep: 0.15, dwellMin: 0.4 });

/** How many robo-taxis shift `n` has out, and how they drive. */
export function shiftRobos(n) {
  const { from, paceStep, paceMax, dwellStep, dwellMin } = SHIFT_ROBOS;
  const past = n - from;
  if (past < 0) return { count: 0, pace: RACE.pace, dwell: RACE.dwell };
  return {
    count: planned('robos', n),
    pace: Math.min(paceMax, RACE.pace + paceStep * past),
    dwell: RACE.dwell * Math.max(dwellMin, 1 - dwellStep * past),
  };
}

/**
 * What each body is for (Tyler, 2026-12-28: "Make blade faster. Make prism for groups. Make arrow slower
 * than blade and able to pickup 2 riders"). `pace`, `zip` and `dwell` multiply the shift's own, so a later
 * shift still makes all three keener. A Blade can pass a car's cruise and then queues behind one.
 *
 *   Blade   first to the rider, one seat
 *   Arrow   an ordinary pace, and with someone aboard it goes for a second within SECOND_LEGS first
 *   Prism   slow to get going; takes a group whole, and heads for one before anybody else on the board
 */
export const STYLES = Object.freeze({
  blade: Object.freeze({ pace: 1.3, zip: 2, dwell: 0.6, seats: 1, groups: false }),
  arrow: Object.freeze({ pace: 1, zip: 1, dwell: 1, seats: 2, groups: false }),
  prism: Object.freeze({ pace: 0.85, zip: 0.8, dwell: 1.1, seats: 1, groups: true }),
});
const POD_STYLE = Object.freeze({ pace: 1, zip: 1, dwell: 1, seats: 1, groups: false });
/**
 * An Arrow with a rider aboard only goes for another this many blocks of road away or nearer, and looks
 * round for one this often on the way to the first one's drop-off.
 */
const SECOND_LEGS = 5;
const SECOND_EVERY = 1;

/**
 * Rammed (Tyler, 2026-11-29: "ramming one takes it offline for 10 seconds"): it stands where the
 * hit left it with its lamps blinking orange and a spark popping off it now and then, and lets go of
 * the rider it was after, so their clock runs again. A rider aboard (or climbing in) pops out onto
 * the pavement ahead for the taxi to take (`spill`, fares.js `robotSpill`; Tyler, 2026-12-24); with
 * `?robospill=classic` they stay aboard and the ride carries on when it comes back up.
 */
export const DOWN_SECONDS = 10;
// The fleet's neon pulses between full orange and black over this many seconds (Tyler, 2026-12-28: "pulse
// orange on and off ... use black for off": a dim orange read as brown).
const DOWN_PULSE = 0.8;
// The old pod's blink: on for half of each period. And the sparks: one burst every SPARK_EVERY seconds or so,
// jittered so three of them down at once do not pop in step.
const DOWN_BLINK = 0.5;
const SPARK_EVERY = 0.45;
// The lurch (Tyler, 2026-11-29: "a little bit of a lurch to a side ... so it really looks like it's
// out of commission"): the pod rolls onto one side about its own long axis, on a spring so it
// overshoots and settles, twitches at every spark, and springs back upright when it comes back up.
const LURCH_ROLL = 0.16;
const LURCH_TWITCH = 0.06;
const LURCH_STIFF = 260;
const LURCH_DAMP = 9;
const LONG_AXIS = new THREE.Vector3(1, 0, 0);
const lurchQuat = new THREE.Quaternion();
const CROSS_AXIS = new THREE.Vector3(0, 0, 1);
const rampQuat = new THREE.Quaternion();

/** The robo-taxi stays stopped at the drop-off while the rider gets out and clears the car. */
const DROP_HOLD = 1.6;

/** Seconds between arrivals on the map, so two do not appear together. */
const ENTER_GAP = 8;
/** ...and out of the depot, where they come up one behind the other, off duty or not. */
const DEPOT_GAP = 3;
/**
 * The scene that brings them in (`introduce`): this many up the ramp, turning left and right by turns. One of each body
 * (Tyler, 2027-01-01: "I think we just need to show 1 of each taxi type"; it was six, over ten seconds). Two are the
 * shift's; the other is only for the look of it, and is gone when the scene is.
 */
const SHOW = FLEET_LOOKS.length;

/** Seconds the first one of a race waits for a rider to come on beside (`spawnNear`), one a try. */
const NEAR_TRIES = 6;
/** Its spot: at least this much of the lane into the rider's junction ahead of it (`spawnBeside`). */
const NEAR_LEFT = 8.5;
/** And no nearer the taxi than this, so it never lands on the cab. */
const NEAR_CLEARANCE = 12;

/** Heading home for this long and this far from the taxi, it is taken to have got there. */
const HOME_MAX = 75;
const HOME_UNSEEN = 50;

/** After a wreck, how long before a replacement turns up. */
const RESPAWN_WAIT = 25;

/** The robo-taxi stops for the rider for the boarding run and a beat after it. */
const BOARD_HOLD = BOARD_SECONDS + 0.4;

/** The claim ring under a marked rider: wider than the kerb disc (3.5 across), thin, pulsing. */
const CLAIM_R = 2.3;
const CLAIM_W = 0.22;
// Over the pavement (KERB_H + 0.01) and over the rider's own disc, clear of both.
const CLAIM_Y = KERB_H + 0.07;

const FADE_TIME = 0.8;

// The gull-wing door (geometry/robotaxi.js `setDoor`), timed off the phase clock: up as the rider
// closes in, down once they are aboard; up as the car stops at the drop-off, down once they are
// out. ~72 degrees open. Pure flourish, so render-only: nothing waits on it.
const DOOR_OPEN = 1.25;
const DOOR_BOARD_FROM = 0.3 * BOARD_SECONDS;   // opening, as the rider sets off
const DOOR_BOARD_TO = 0.6 * BOARD_SECONDS;
const DOOR_SHUT = 0.25;                        // seconds to close
const DOOR_DROP_OPEN = 0.25;                   // at the drop-off: open over this...
const DOOR_DROP_SHUT_AT = 1.1;                 // ...and start closing here (DROP_HOLD 1.6)

// The mark over a robo-taxi with a rider aboard: the same head the player's taxi carries, one per rider,
// in teal (Tyler, 2026-12-31: "robo taxis should use the same person icon marker as the taxi when they
// have a rider, albeit in teal"; a deeper teal was drawn first and he took the car's own neon), floating and turning as that one does.
//
// Where riders still wear the pie (`fares.headsWorn`: no timed shift, or `?riderpin=classic`) so does it
// (Tyler, 2026-11-27: "show when a robo is occupied. maybe show the pie above them"), in the robot's cyan,
// at the height a rider's pie hangs. **Always full.** It drained by distance to the drop-off for a build, and a
// draining pie is this game's word for a clock running out, so it read as a robo ride that could
// time out (Tyler, 2026-11-27: "slow down the urgency ... so that a robo dropoff never fails"). It
// never could: a robo ride has no clock. Full and still says "occupied" and nothing else.
const PIE_Y = MARKER_BASE + DIAMOND_HALF_H;
/** Seconds between one car's float and the next one's, so they do not nod together. */
const HEADS_APART = 0.7;


/**
 * @param traffic  the sim — `enterGuest`, `retireGuest`, `wearSkin`, `taxi`
 * @param fares    the fare board — `stealable`, `steal`, `state`
 * @param blocked  () => true while nothing should come on (shot mode, the opening vignette)
 * @param soon     `?robotaxi=soon`: on the map from the start rather than after the first delivery
 * @param looks    which bodies the fleet wears, dealt round in order (geometry/robofleet.js), or null
 *                 for the silver pod they all wore before (`?robolook=classic`)
 */
export function createRoboTaxis({
  rng, scene, traffic, fares, blocked = () => false, soon = false, count = ROBO_COUNT, race = () => false,
  occupiedPie = true, claimRing = true, fleetSize = null, spawnGap = null, onDelivered = () => {}, onSpark = () => {},
  spawnNear = () => false, shiftFleet = null, spill = false, offDuty = () => false, looks = FLEET_LOOKS, depot = null,
}) {
  // Built for the biggest fleet; the race (or the shift) decides how many of them come on.
  const built = Math.max(count, RACE.count, shiftFleet ? SHIFT_ROBOS.max : 0, depot ? SHOW : 0);
  // Timed shifts (`shiftFleet`, main.js off waves.js): the shift's own count and drive, or null
  // when there is no shift running this mode.
  const shiftNow = () => (race() && shiftFleet ? shiftFleet() : null);
  // In the race the fleet follows the ride share when main.js hands one over (`fleetSize`,
  // game/rideshare.js), else the drop-off ramp. `?robotaxi=soon` is for looking at them, so it skips
  // both.
  const fleet = () => (!race() ? count
    : soon ? RACE.count
      : shiftNow() ? Math.min(built, shiftNow().count)
      : fleetSize ? Math.min(built, fleetSize())
        : RACE.ramp.filter((at) => fares.state.delivered >= at).length);
  // How long until the next one comes on, or one written off comes back.
  const respawnWait = () => (race() && spawnGap ? spawnGap() : RESPAWN_WAIT);
  // Down to fewer than are out: the surplus finishes the ride it has and then leaves.
  const surplus = (robo) => race() && Boolean(fleetSize || shiftNow()) && !soon && robo.k >= fleet();
  const ringGeo = new THREE.RingGeometry(CLAIM_R - CLAIM_W, CLAIM_R, 48);
  ringGeo.rotateX(-Math.PI / 2);

  const robos = Array.from({ length: built }, (_, k) => {
    const rig = looks?.length ? createFleetMesh(looks[k % looks.length]) : createRoboTaxiMesh(CAR_LEN, CAR_W);
    scene.add(inkAs(rig.group, 'traffic'));
    markOccluder(rig.group);
    const ringMat = unlitMaterial({
      color: PALETTE.roboGlow, transparent: true, opacity: 0.85, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.visible = false;
    ring.renderOrder = 2;
    scene.add(ring);
    const pie = createDiamond(PALETTE.roboGlow);
    pie.mesh.visible = false;
    scene.add(pie.mesh);
    return {
      pie, heads: new Map(), marked: false, door: { side: 0, angle: 0 },
      style: STYLES[rig.look] ?? POD_STYLE,
      // Who is aboard (fares.js `steal`'s handles), and which of them it is driving home.
      rides: [], trip: null, filled: false, lookAt: 0,
      get ride() { return this.rides[0] ?? null; },
      lurch: 0, lurchV: 0, lurchSide: 1, twitch: 0, bandDown: false,
      k, rig, ring, car: null, phase: 'off', t: 0, target: null, arrived: false, fade: 0, fading: 0,
      wait: soon ? 1 + k * 3 : k * (depot ? DEPOT_GAP : ENTER_GAP), prefer: null, nearTries: 0, glyph: null, markAt: new THREE.Vector3(),
    };
  });
  const state = { show: null, robos, stolen: 0, delivered: 0, spilled: 0, clock: 0 };
  // Every look is built of the same few materials, so one wreck warms them all (game/vanish.js).
  if (robos.length) warmWreckOf(scene, robos[0].rig.shell, 'robotaxi');

  const skinFor = (robo) => (pos, quat, car) => {
    robo.rig.group.position.copy(pos);
    robo.rig.group.quaternion.copy(quat);
    // On the depot's ramp.
    const ramp = depot?.pitchOf(car);
    if (ramp) robo.rig.group.quaternion.multiply(rampQuat.setFromAxisAngle(CROSS_AXIS, ramp));
    if (robo.lurch) robo.rig.group.quaternion.multiply(lurchQuat.setFromAxisAngle(LONG_AXIS, robo.lurch));
    // The wheels roll by the ground covered since the last frame (each by its own radius), forward
    // being +x, which is a turn about -z (they are drawn at the rig's scale, so the radius is too). Measured off the pose rather than v·dt so a shove rolls
    // them too, but capped so a re-placement does not spin them into a blur.
    const moved = robo.lastPos ? Math.min(pos.distanceTo(robo.lastPos), 1) : 0;
    robo.lastPos = (robo.lastPos ?? new THREE.Vector3()).copy(pos);
    robo.roll = (robo.roll ?? 0) - Math.sign(car.v || 1) * moved / (robo.rig.scale ?? ROBO_SCALE);
    for (const wheel of robo.rig.wheels) {
      wheel.rotation.z = robo.roll / (wheel.userData.radius ?? BALL_R);
      wheel.rotation.y = wheel.userData.steers ? car.wheelAngle : 0;
    }
  };

  /** The body for the wreck effects, if the taxi writes one off. */
  const wreckFor = (robo) => () => {
    const { rig } = robo;
    rig.group.updateMatrixWorld(true);
    const shell = stripGhostOutlines(rig.shell.clone(true));
    shell.traverse((o) => {
      if (o.isMesh) {
        // `cloneProp`, not `clone()`: a plain clone drops the paint patch (see util/geo.js).
        o.material = cloneProp(o.material);
        o.material.alphaHash = false;
        o.material.opacity = 1;
      }
    });
    // A wreck's lamps are dark.
    const glow = shell.children[rig.shell.children.indexOf(rig.glow)];
    if (glow) glow.visible = false;
    shell.traverse((o) => { if (o.userData.roboLamp) o.visible = false; });
    shell.visible = true;
    rig.group.matrixWorld.decompose(shell.position, shell.quaternion, shell.scale);
    rig.shell.visible = false;
    return shell;
  };

  function spawn(robo) {
    // The one main.js is about to show the player (`spawnNear`, the first lock-on's follow-cam):
    // within a block of a rider and set on them, so the camera can follow it to a pickup in a few
    // seconds rather than across town (Tyler, 2026-11-30: "spawn it a block away at most").
    // `rings: 1` holds `enterGuest` to its first ring, PITCH from the kerb.
    // No rider placed for it yet (an empty board, or no free lane into their corner): `update` asks
    // again a second later, and after NEAR_TRIES it comes on anywhere, as any other would.
    if (spawnNear() && robo.nearTries < NEAR_TRIES) {
      const car = spawnBeside(robo);
      robo.nearTries = car ? 0 : robo.nearTries + 1;
      if (!car) return false;
      place(robo, car);
      // From a standstill, so it pulls out under the camera rather than arriving before it: at
      // speed, half a block is under a second and it was boarding as the camera got there. main.js
      // holds it there (`roadblock`) until the camera has caught up (`startLockBeat`).
      car.v = 0;
      car.prevV = 0;
      return true;
    }
    robo.nearTries = 0;
    return depot ? emerge(robo) : place(robo, spawnAnywhere(robo));
  }

  /** Up out of the depot and onto the street by `hand`, or by the side its first rider is on. */
  function emerge(robo, hand = null) {
    if (!depot.roomBelow()) return false;
    // Anywhere there is a gap for it, and off it again before anybody sees: on the ramp it has no lane.
    const car = traffic.enterGuest(traffic.taxi, { isTruck: false, rings: 24, clearance: 0 });
    if (!car) return false;
    place(robo, car);
    depot.leave(car, hand ?? sideFor(), () => setPhase(robo, state.show ? 'show' : 'hunt'));
    robo.phase = 'emerge';
    robo.fade = 1;
    robo.fading = 0;
    // `place` stood it on the road for the frame before the traffic model next poses it.
    robo.rig.group.position.set(car.x, car.kerbLift, car.z);
    robo.lastPos = null;
    return true;
  }

  /** Which way out is fewer legs to somebody waiting. */
  function sideFor() {
    const legs = (w) => Math.min(Infinity, ...fares.stealable({ groups: true }).map(({ pickup: { i, j } }) => {
      const route = findRoute({ i: w.i, j: w.j, d: w.d }, { i, j }, serviceLaneCost);
      return route ? route.length : Infinity;
    }));
    const [right, left] = [legs(depot.outs.right.way), legs(depot.outs.left.way)];
    return right === left ? (rng.chance(0.5) ? 'right' : 'left') : right < left ? 'right' : 'left';
  }

  function spawnBeside(robo) {
    const order = wanted(robo).map((fare) => ({ fare, key: rng.next() })).sort((a, b) => a.key - b.key);
    for (const { fare } of order) {
      if (robos.some((r) => r.target === fare)) continue;
      const kerb = kerbFor(fare);
      // On a lane straight into the rider's junction, so the drive is one approach and one stop,
      // and on its far half (NEAR_LEFT of lane still ahead of it): half a block from the rider
      // (Tyler, 2026-12-02: "literally, half a block away from the rider"). Lanes run 12.2-15.2.
      // Anywhere within the block, the first follow-cam run spawned it two legs out and it spent
      // nine seconds at all-way stops and turns without reaching the corner.
      //
      // NEAR_CLEARANCE, not SPAWN_CLEARANCE, from the taxi: the camera is on its way to it, so
      // appearing on screen is fine, and the full 50 units ruled out every rider near the taxi —
      // which on Tyler's phone sent it to the anywhere fallback, a lap away and never arriving.
      const { i, j } = fare.pickup;
      const into = (lane, s) => {
        const node = cityNetwork().nodeById.get(lane.to);
        return node?.gi === i && node?.gj === j && lane.length - s >= NEAR_LEFT;
      };
      const car = traffic.enterGuest({ x: kerb.x, z: kerb.z },
        { isTruck: false, rings: 1, accept: into, tries: 80, clearance: NEAR_CLEARANCE });
      if (car) { robo.prefer = fare; return car; }
    }
    return null;
  }

  function spawnAnywhere(robo) {
    // In somewhere near a rider it could take, or anywhere in town if there is none — off screen
    // either way (`enterGuest` keeps SPAWN_CLEARANCE from the taxi).
    const riders = wanted(robo);
    const near = riders.length ? kerbFor(rng.pick(riders)) : randomJunction();
    return traffic.enterGuest({ x: near.x, z: near.z }, { isTruck: false });
  }

  /** The shift's (or the race's) drive, in this body's own style. */
  function drive(robo, car, { pace, dwell }) {
    car.roboPace = pace * robo.style.pace;
    car.roboDwell = dwell * robo.style.dwell;
  }

  /** Who this one may take: only a Prism has the seats for a group. */
  const wanted = (robo) => fares.stealable({ groups: robo.style.groups });

  function place(robo, car) {
    if (!car) return false;
    car.robo = true;
    car.roboZip = robo.style.zip;
    // Longer than the car the traffic model takes it for, so it queues and is hit at its own length.
    if (robo.rig.len) car.len = robo.rig.len;
    if (race()) {
      drive(robo, car, shiftNow() ?? RACE);
    } else if (robo.style !== POD_STYLE) {
      drive(robo, car, { pace: 1, dwell: ROBO_STOP_DWELL });
    }
    car.v = ROBO_SPEED * (car.roboPace ?? 1);
    car.prevV = car.v;
    car.route = [];
    traffic.wearSkin(car, skinFor(robo), robo.rig.group);
    car.guestWreck = wreckFor(robo);
    car.guestMend = () => { robo.rig.shell.visible = true; };
    robo.car = car;
    robo.rig.group.position.set(car.x, 0, car.z);
    robo.rig.shell.visible = true;
    robo.rig.tickSign?.(true, Infinity);
    robo.fade = 0;
    robo.fading = 1;
    setPhase(robo, 'hunt');
    return true;
  }

  function randomJunction() {
    const nodes = cityNetwork().nodes.filter((n) => n.gi != null);
    const n = rng.pick(nodes);
    return { x: lineX(n.gi), z: lineZ(n.gj), i: n.gi, j: n.gj };
  }

  function setPhase(robo, phase) {
    robo.phase = phase;
    robo.t = 0;
    robo.lookAt = SECOND_EVERY;
    if (!robo.rides.length) robo.filled = false;
    robo.target = null;
    robo.arrived = false;
    robo.goal = null;
    if (robo.car) {
      robo.car.route = [];
      robo.car.routeConsumed = false;
    }
  }

  /**
   * Legs of road to junction (i, j) from the junction ahead. Robo-taxis never turn round in the
   * road (Tyler, 2026-11-07: a U-turn tried for one did not suit it), so a rider behind costs the
   * lap it really costs, and the choice below weighs that.
   */
  function legsTo(car, i, j) {
    const route = findRoute(planOrigin(car), { i, j }, serviceLaneCost);
    return route ? route.length : Infinity;
  }

  /** Seats taken, a group counting once: it is one booking. */
  const full = (robo) => robo.rides.length >= robo.style.seats;

  /**
   * Whether to go for somebody else before the ones aboard get home. Once it has filled up it takes
   * everybody home first (`filled`): topping up again on the way could keep a rider aboard all shift.
   */
  const roomFor = (robo) => robo.rides.length > 0 && !full(robo) && !robo.filled && !offDuty();

  /**
   * Boarded, dropped somebody off, or lost the rider it was after: what now? A second rider if there is
   * a seat and one close by, then everybody aboard to where they are going, then hunting again.
   */
  function next(robo) {
    const second = roomFor(robo) ? choose(robo, SECOND_LEGS) : null;
    setPhase(robo, robo.rides.length && !second ? 'ride' : 'hunt');
    if (second) { robo.target = second; robo.claimedAt = state.clock; }
  }

  /**
   * The rider this robo-taxi can reach soonest, by road, that no other one has claimed, no more than
   * `most` legs away. A Prism puts any group ahead of anybody on their own. By road,
   * not as the crow flies: by distance it went for a rider just behind it and, unable to turn
   * round, drove a lap of the island to get there (Tyler, 2026-11-07).
   */
  function choose(robo, most = Infinity) {
    const car = robo.car;
    const taken = new Set(robos.filter((r) => r !== robo && r.target).map((r) => r.target));
    // The rider it was spawned beside (`spawnBeside`), while there is still one to have.
    const prefer = robo.prefer;
    robo.prefer = null;
    if (prefer && !taken.has(prefer) && wanted(robo).includes(prefer)) return prefer;
    let best = null;
    let bestLegs = Infinity;
    let bestD = Infinity;
    const open = wanted(robo).filter((fare) => !taken.has(fare));
    const groups = open.filter((fare) => fare.party > 1);
    for (const fare of groups.length ? groups : open) {
      const legs = legsTo(car, fare.pickup.i, fare.pickup.j);
      if (legs > most) continue;
      const kerb = kerbFor(fare);
      const d = Math.hypot(kerb.x - car.x, kerb.z - car.z);
      if (legs < bestLegs || (legs === bestLegs && d < bestD)) { bestLegs = legs; bestD = d; best = fare; }
    }
    return best;
  }

  /** The junction ahead of a robo-taxi with an empty seat and nobody to go for, or null. */
  function hailer() {
    if (offDuty()) return null;
    const robo = robos.find((r) => r.car && r.phase === 'hunt' && !r.target && !r.rides.length && !r.car.flat && !surplus(r));
    return robo ? { i: robo.car.i, j: robo.car.j } : null;
  }

  /** Re-plan only once it has run out of route, never per frame (CLAUDE.md). */
  function steer(car, goal) {
    if (car.route?.length) return;
    // The non-taxi cost: the roadworks discount is a lure for the player, not for the robots.
    const route = findRoute(planOrigin(car), goal, serviceLaneCost);
    if (route?.length) { car.route = route; car.routeConsumed = false; }
  }

  /** Off to a junction picked at random — what "busy" and an empty board both look like. */
  function wander(robo) {
    const car = robo.car;
    if (car.route?.length) return;
    const j = randomJunction();
    robo.goal = { x: j.x, z: j.z };
    steer(car, { i: j.i, j: j.j });
  }

  function hunt(robo, dt) {
    const car = robo.car;
    // A claim lapses when the rider leaves the board any way at all — picked up, given up, taken
    // by the other robo-taxi — and the next one is chosen fresh.
    if (robo.target && !wanted(robo).includes(robo.target)) {
      robo.target = null;
      car.route = [];
      car.routeConsumed = false;
      car.roadblock = 0;
      robo.arrived = false;
      // Beaten to a second rider: the first is still waiting to get where they are going.
      if (robo.rides.length) { next(robo); return; }
    }
    // Off duty (Arcade's break between shifts): nobody is theirs to take, so they cruise.
    if (offDuty()) {
      if (robo.target) {
        robo.target = null;
        car.route = [];
        car.routeConsumed = false;
        car.roadblock = 0;
        robo.arrived = false;
      }
      if (robo.rides.length) { next(robo); return; }
      wander(robo);
      return;
    }
    if (!robo.target) {
      robo.target = choose(robo);
      // A fresh claim, for the race's claim line (main.js): the band's rollout sweep keys on this,
      // so each new claim draws itself out from the car to the rider.
      if (robo.target) robo.claimedAt = state.clock;
    }
    const fare = robo.target;
    if (!fare) { wander(robo); return; }
    const { i, j } = fare.pickup;
    robo.goal = kerbFor(fare);
    if (stoppedAt(robo, i, j)) {
      // Standing at the corner: the rider is theirs.
      const ride = fares.steal(fare, car);
      if (ride) {
        robo.door.side = sideToward(robo, kerbFor(fare));
        robo.target = null;
        robo.arrived = false;
        robo.rides.push(ride);
        if (full(robo)) robo.filled = true;
        state.stolen += 1;
        robo.phase = 'board';
        robo.t = 0;
      }
      return;
    }
    robo.t += dt;
  }

  /**
   * Drive at junction (i, j) and stop at its hold line. Answers true once standing there.
   *
   * Arrival is on a lane into the junction, close enough that braking now stops it at the hold
   * line, where the all-way stop would have stood it anyway. Measured along the lane rather than as
   * a radius from the junction: an arterial's hold line is ~10 units out, past the taxi's own
   * ARRIVE_RADIUS, and a robot that never counted as arrived drove laps round its rider.
   */
  function stoppedAt(robo, i, j) {
    const car = robo.car;
    const left = car.lane ? car.lane.length - car.s : Infinity;
    // Latched: once it has braked for the corner it has arrived, even though standing still it is
    // a touch further back than the test reads on the move (the stopping distance it had is gone).
    robo.arrived ||= car.state === 'drive' && car.i === i && car.j === j
      && left - stopDistance(car.v) < STOP_SETBACK + 1;
    if (!robo.arrived) {
      steer(car, { i, j });
      return false;
    }
    car.roadblock = Infinity;
    return car.v < 0.1;
  }

  /** Aboard: to the rider's drop-off, and out they get. */
  function ride(robo) {
    if (!robo.arrived && roomFor(robo) && robo.t >= (robo.lookAt ?? 0)) {
      robo.lookAt = robo.t + SECOND_EVERY;
      const second = choose(robo, SECOND_LEGS);
      if (second) {
        setPhase(robo, 'hunt');
        robo.trip = null;
        robo.target = second;
        robo.claimedAt = state.clock;
        return;
      }
    }
    // With two aboard, whoever is nearer to home, settled once and kept to.
    robo.trip ??= robo.rides.length < 2 ? robo.rides[0] : robo.rides
      .map((r) => ({ r, legs: legsTo(robo.car, r.dropoff.i, r.dropoff.j) })).sort((a, b) => a.legs - b.legs)[0].r;
    const { i, j } = robo.trip.dropoff;
    robo.goal = cornerFor(i, j);
    if (!stoppedAt(robo, i, j)) return;
    fares.robotDropoff(robo.trip, robo.car);
    robo.door.side = sideToward(robo, robo.goal);
    robo.rides.splice(robo.rides.indexOf(robo.trip), 1);
    robo.trip = null;
    robo.phase = 'drop';
    robo.t = 0;
    state.delivered += 1;
    onDelivered(robo);
  }

  /** Which flank of the pod faces world point `p`: +1 its +z flank, -1 the other. */
  const local = new THREE.Vector3();
  function sideToward(robo, p) {
    robo.rig.group.updateMatrixWorld(true);
    return robo.rig.group.worldToLocal(local.set(p.x, 0, p.z)).z < 0 ? -1 : 1;
  }

  /** The door's angle for this frame, off the phase clock. */
  function doorAngle(robo) {
    const t = robo.t;
    const ease = (u) => 1 - (1 - u) * (1 - u);
    if (robo.phase === 'board') {
      if (t < DOOR_BOARD_FROM) return 0;
      if (t < BOARD_SECONDS) return DOOR_OPEN * ease(Math.min(1, (t - DOOR_BOARD_FROM) / (DOOR_BOARD_TO - DOOR_BOARD_FROM)));
      return DOOR_OPEN * Math.max(0, 1 - (t - BOARD_SECONDS) / DOOR_SHUT) ** 2;
    }
    if (robo.phase === 'drop') {
      if (t < DOOR_DROP_SHUT_AT) return DOOR_OPEN * ease(Math.min(1, t / DOOR_DROP_OPEN));
      return DOOR_OPEN * Math.max(0, 1 - (t - DOOR_DROP_SHUT_AT) / DOOR_SHUT) ** 2;
    }
    return 0;
  }

  /** The heads for `n` riders over this one, built the first time it carries that many. */
  function headsFor(robo, n) {
    if (!robo.heads.has(n)) {
      const glyph = createRiderGlyph(`group${n}`, PALETTE.roboGlow);
      glyph.mesh.name = `robo-heads-${n}`;
      scene.add(glyph.mesh);
      markEmissive(glyph.mesh, 'crystal');
      robo.heads.set(n, glyph);
    }
    return robo.heads.get(n).mesh;
  }

  /** The mark over a car with a rider aboard, from boarding to the drop-off: a head each, or the pie. */
  function poseOccupied(robo) {
    robo.glyph = null;
    const aboard = occupiedPie && robo.car && !fares.state.gameOver
      && (robo.rides.length > 0 || robo.phase === 'board');
    robo.marked = Boolean(aboard);
    const heads = robo.marked && fares.headsWorn();
    robo.pie.mesh.visible = robo.marked && !heads;
    for (const glyph of robo.heads.values()) glyph.mesh.visible = false;
    if (!robo.marked) return;
    if (heads) {
      const riders = robo.rides.reduce((n, r) => n + (r.fare.party ?? 1), 0);
      const n = Math.min(3, Math.max(1, riders));
      const mesh = headsFor(robo, n);
      const t = state.clock + robo.k * HEADS_APART;
      mesh.visible = true;
      mesh.position.set(robo.car.x, PIE_Y + glyphFloat(t), robo.car.z);
      turnGlyph(mesh, t);
      robo.glyph = robo.heads.get(n);
      robo.markAt.copy(mesh.position);
      return;
    }
    robo.pie.setFill(1);
    robo.pie.mesh.position.set(robo.car.x, PIE_Y, robo.car.z);
  }

  /**
   * The heads over each car with a rider aboard, as the off-screen marks read a waiting rider
   * (game/farepointers.js): its own icon slides to the edge of the frame while the car is out of it, so with
   * nobody on the street there is still somebody to go after. Only while the street is rationed (main.js).
   */
  const anchor = new THREE.Vector3();
  const edgeMarks = robos.map((robo) => ({
    stage: 'waiting',
    robo,
    stand: { x: 0, z: 0 },
    slot: {
      index: 100 + robo.k,
      marker: {
        group: { get visible() { return Boolean(robo.glyph); } },
        hasIcon: () => true,
        anchorPoint: () => anchor.set(robo.car.x, PIE_Y, robo.car.z),
        setShift(x, y, z, scale = 1, faded = 0) {
          for (const glyph of robo.heads.values()) {
            glyph.mesh.scale.setScalar(scale);
            glyph.setOpacity(1 - faded);
          }
          if (robo.glyph) robo.glyph.mesh.position.set(x, y, z).add(robo.markAt);
        },
      },
    },
  }));
  function marks() {
    return edgeMarks.filter(({ robo, stand }) => {
      if (!robo.glyph || !robo.car) return false;
      stand.x = robo.car.x;
      stand.z = robo.car.z;
      return true;
    });
  }

  /** Out they come, each onto a corner of their own; whoever there is no corner for stays aboard. */
  function spillAll(robo, car) {
    robo.trip = null;
    if (!spill) return;
    robo.rides = robo.rides.filter((ride) => {
      const out = fares.robotSpill(ride, car, traffic.taxi.yaw);
      if (out) state.spilled += 1;
      return !out;
    });
  }

  /** Rammed: stand still for DOWN_SECONDS, letting go of any claim. See DOWN_SECONDS. */
  function disable(car, seconds = DOWN_SECONDS) {
    const robo = robos.find((r) => r.car === car);
    if (!robo || (car.crashed && !car.flat) || robo.phase === 'off' || (robo.phase === 'leaving' && !depot) || car.staged) return false;
    // Hit again while down: the clock starts over, the way a second ram should read.
    // Everybody aboard, or on their way in, tumbles out for the taxi to take.
    spillAll(robo, car);
    robo.resume = robo.rides.length ? 'ride' : 'hunt';
    robo.phase = 'down';
    robo.t = 0;
    robo.down = seconds;
    robo.target = null;
    robo.arrived = false;
    robo.sparkIn = SPARK_EVERY;
    robo.lurchSide = rng.chance(0.5) ? 1 : -1;
    robo.lurchV += robo.lurchSide * 2.5;
    robo.rig.zap?.(0);
    onSpark(car, robo, true);
    car.route = [];
    car.routeConsumed = false;
    car.roadblock = Infinity;
    return true;
  }

  function downTick(robo, dt) {
    // Under the monster wheels (game/rollover.js) it is down for as long as it is flat, and off as it pops up.
    if (!robo.car.flat) robo.down -= dt;
    robo.sparkIn -= dt;
    if (robo.sparkIn <= 0) {
      robo.sparkIn = SPARK_EVERY * (0.5 + rng.next());
      robo.twitch = LURCH_TWITCH * (0.5 + rng.next());
      robo.rig.zap?.(robo.t);
      onSpark(robo.car, robo, false);
    }
    if (robo.down > 0) return;
    robo.down = 0;
    robo.car.roadblock = 0;
    setPhase(robo, robo.resume ?? 'hunt');
  }

  /** One too many for the shift (or the ride share): home to the depot, or with none in town fade out where it is. */
  function leave(robo) {
    robo.target = null;
    robo.car.route = [];
    robo.car.routeConsumed = false;
    robo.phase = 'leaving';
    robo.t = 0;
    if (!depot) robo.fading = -1;
  }

  /** On its way home: `homing` once it has turned in, when there is no more calling it back. */
  function leaving(robo) {
    if (!depot) {
      wander(robo);
      if (robo.fade === 0) retire(robo);
      return;
    }
    const { car } = robo;
    if (!surplus(robo)) { car.roadblock = 0; setPhase(robo, 'hunt'); return; }
    if (depot.home(car, () => retire(robo))) { robo.phase = 'homing'; return; }
    // Something has kept it from getting there. Nobody is looking, so it is there now.
    if (robo.t > HOME_MAX && Math.hypot(car.x - traffic.taxi.x, car.z - traffic.taxi.z) > HOME_UNSEEN) retire(robo);
  }

  /**
   * The scene a shift's first robo-taxis come on with (Tyler, 2027-01-01: "a couple of them come out of the garage and turn
   * opposite directions, like they're going to start roaming the street"): one of each body up the ramp, left and right by
   * turns, for main.js to point a camera at. The shift's own are the last out, so they are still in the street when it
   * ends; the extra goes with `endShow`, behind its cut. Nobody takes a rider while it is on.
   */
  function introduce() {
    if (!depot || state.show) return false;
    for (const robo of robos) clearOff(robo);
    // The bodies are dealt round in order, so the first SHOW of them are one of each.
    const cast = robos.slice(0, SHOW);
    state.show = { next: 0, order: [...cast.filter((r) => r.k >= fleet()), ...cast.filter((r) => r.k < fleet())] };
    return true;
  }
  function showTick() {
    const { show } = state;
    const robo = show.order[show.next];
    if (robo && emerge(robo, show.next % 2 ? 'right' : 'left')) show.next += 1;
  }
  function endShow() {
    if (!state.show) return;
    state.show = null;
    for (const robo of robos) {
      if (robo.k >= fleet()) { if (robo.car) retire(robo); robo.wait = 0; continue; }
      if (robo.phase === 'show') setPhase(robo, 'hunt');
      // Not out yet: next up.
      if (!robo.car) robo.wait = 0;
    }
  }

  function clearOff(robo) {
    for (const ride of robo.rides) fares.robotLose(ride);
    robo.rides = [];
    robo.trip = null;
    if (robo.car) retire(robo);
  }

  /** Every one of them off the road, for Play again on the same page (main.js `resetRun`). */
  function reset() {
    state.show = null;
    for (const robo of robos) {
      clearOff(robo);
      robo.wait = soon ? 1 : robo.k * (depot ? DEPOT_GAP : ENTER_GAP);
    }
  }

  function retire(robo) {
    depot?.drop(robo.car);
    traffic.retireGuest(robo.car);
    robo.car = null;
    robo.phase = 'off';
    robo.fading = 0;
    robo.rig.shell.visible = false;
    robo.wait = respawnWait();
  }

  function update(dt) {
    state.clock += dt;
    ROBO_BAND_TIME.value = state.clock;
    // A new shift's drive reaches the ones already out as well as the next to arrive.
    const shift = shiftNow();
    if (state.show) showTick();
    depot?.update(dt);
    for (const robo of robos) {
      const car = robo.car;
      if (shift && car && !car.crashed) {
        drive(robo, car, shift);
      }
      // The taxi wrote it off. The wreck path has the body; another one comes along later.
      if (car?.crashed && !car.flat) {
        // Written off with a rider in it: out they come too, unless there is nowhere to put them.
        spillAll(robo, car);
        for (const ride of robo.rides) fares.robotLose(ride);
        robo.rides = [];
        robo.car = null;
        robo.target = null;
        robo.phase = 'off';
        robo.wait = respawnWait();
        robo.down = 0;
      }
      if (robo.phase === 'off') {
        const ready = (soon || fares.state.delivered >= 1) && robo.k < fleet();
        if (ready && !state.show && !blocked() && !fares.state.gameOver) {
          robo.wait -= dt;
          if (robo.wait <= 0 && !spawn(robo)) robo.wait = 1;
        }
      } else if (robo.car) {
        robo.t += robo.phase === 'hunt' ? 0 : dt;
        if (robo.phase === 'down') downTick(robo, dt);
        else if (robo.car.flat) { /* Not going anywhere until it is up again. */ }
        else if (robo.phase === 'emerge' || robo.phase === 'homing') { /* The depot is driving it. */ }
        else if (robo.phase === 'show') wander(robo);
        else if (robo.phase === 'leaving') leaving(robo);
        else if (robo.phase === 'hunt' && !robo.rides.length && surplus(robo)) leave(robo);
        else if (robo.phase === 'hunt') hunt(robo, dt);
        else if (robo.phase === 'board') {
          if (robo.t >= BOARD_HOLD) {
            robo.car.roadblock = 0;
            next(robo);
          }
        } else if (robo.phase === 'ride') {
          ride(robo);
        } else if (robo.phase === 'drop') {
          if (robo.t >= DROP_HOLD) {
            robo.car.roadblock = 0;
            next(robo);
          }
        }
      }

      if (robo.fading) {
        robo.fade = Math.min(1, Math.max(0, robo.fade + robo.fading * dt / FADE_TIME));
        if (robo.fade === 1) robo.fading = 0;
      }
      for (const material of robo.rig.faders) material.opacity = robo.fade;
      if (robo.car) robo.car.skinLamps = robo.fade;
      if (!robo.car && robo.phase === 'off') robo.rig.shell.visible = false;

      const angle = robo.car ? doorAngle(robo) : 0;
      if (angle !== robo.door.angle) {
        robo.door.angle = angle;
        robo.rig.setDoor(robo.door.side, angle);
      }
      poseOccupied(robo);
      // Lit on the glass once the door has shut behind them, until it opens again at the far end.
      // One head a rider, so how many are in it is what a ram would tip out.
      const seated = robo.phase === 'board' ? robo.rides.slice(0, -1) : robo.rides;
      const heads = robo.car ? seated.reduce((n, r) => n + (r.fare.party ?? 1), 0) : 0;
      robo.rig.setAboard?.(heads);
      // The sign says what the player's own does: up while it is free, away with somebody aboard. A
      // ram brings it back up, since that is what the static shows on.
      robo.rig.tickSign?.(heads === 0 || robo.phase === 'down', dt);

      // The lurch's spring: toward its side (plus the latest twitch) while down, upright otherwise.
      robo.twitch *= Math.exp(-8 * dt);
      const lean = robo.phase === 'down' ? robo.lurchSide * (LURCH_ROLL + robo.twitch) : 0;
      robo.lurchV += (lean - robo.lurch) * LURCH_STIFF * dt;
      robo.lurchV *= Math.exp(-LURCH_DAMP * dt);
      robo.lurch += robo.lurchV * dt;
      if (!robo.car || (lean === 0 && Math.abs(robo.lurch) < 1e-4 && Math.abs(robo.lurchV) < 1e-3)) {
        robo.lurch = 0;
        robo.lurchV = 0;
      }

      // The lamps: a slow breathe while it hunts, steady once it has someone aboard, and blinking
      // orange while it is down.
      const hunting = robo.phase === 'hunt';
      const breathe = 0.55 + 0.45 * Math.sin(state.clock * 3 + robo.k * 1.7);
      if (robo.phase === 'down') {
        if (robo.rig.setDown) {
          // Held at each end and quick between them, so it is on, then out, and never long at brown.
          const wave = 0.5 + 0.9 * Math.cos(robo.t * 2 * Math.PI / DOWN_PULSE);
          const level = Math.min(1, Math.max(0, wave)) ** 1.5;
          robo.rig.band.material.color.set(PALETTE.roboDown).multiplyScalar(level);
          robo.rig.setDown(true, robo.t);
        } else {
          const on = (robo.t % (2 * DOWN_BLINK)) < DOWN_BLINK;
          robo.rig.glow.material.color.set(PALETTE.roboDown).multiplyScalar(on ? 1 : 0.12);
          // The belly band too, the whole strip round the car (Tyler, 2026-11-29).
          robo.rig.band.material.color.set(PALETTE.roboDown).multiplyScalar(on ? 1 : 0.25);
        }
        robo.bandDown = true;
      } else {
        if (robo.bandDown) {
          robo.rig.band.material.color.set(PALETTE.roboGlow);
          robo.rig.setDown?.(false);
          robo.bandDown = false;
        }
        robo.rig.glow.material.color.set(PALETTE.roboGlow).multiplyScalar(hunting ? breathe : 0.85);
      }

      // The ring under the claimed rider, breathing on the same beat. Off unless main.js asks for it
      // (`claimRing`: `?roboclaim=classic`, `?riders=classic`).
      const fare = robo.phase === 'hunt' ? robo.target : null;
      // In the race the claim is the rider's own disc turning cyan (main.js, `setClaimed` on the
      // marker), not a second ring round it.
      robo.ring.visible = claimRing && Boolean(fare) && !fares.state.gameOver && !race();
      if (fare) {
        const kerb = kerbFor(fare);
        robo.ring.position.set(kerb.x, CLAIM_Y, kerb.z);
        const s = 1 + 0.06 * Math.sin(state.clock * 3 + robo.k * 1.7);
        robo.ring.scale.set(s, 1, s);
        robo.ring.material.opacity = 0.5 + 0.35 * breathe;
      }
    }
  }

  return {
    state,
    update,
    /** The cyan lamps, for main.js to put in the bloom. */
    emissiveMeshes: robos.flatMap((r) => [r.rig.glow, r.rig.band, r.rig.ends, r.rig.arcs].filter(Boolean)),
    /** Bring every robo-taxi on now, for the probe and `__taxi`. Answers how many are on. */
    introduce,
    endShow,
    reset,
    spawnAll: () => robos.filter((r) => r.car || spawn(r)).length,
    /** The traffic cars, for the probe. */
    cars: () => robos.map((r) => r.car).filter(Boolean),
    disable,
    hailer,
    marks,
    /** Whether this traffic car is a robo-taxi standing down after a ram. */
    isDown: (car) => robos.some((r) => r.car === car && r.phase === 'down'),
    /** The robo-taxi hunting `fare`, or null — the race's price tag wears its colour. */
    claimOf: (fare) => robos.find((r) => r.phase === 'hunt' && r.target === fare && r.car) ?? null,
  };
}
