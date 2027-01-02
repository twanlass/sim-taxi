import * as THREE from 'three';
import { DIR } from '../city/grid.js';
import { cityNetwork } from '../city/roadnet.js';
import { setClosedLanes, stopDistance, SPAWN_CLEARANCE } from '../sim/traffic.js';
import { findRouteOnto, planOrigin, setHazardLanes, serviceLaneCost } from './route.js';
import { cloneProp } from '../util/geo.js';
import { warmWreckOf } from './vanish.js';
import { stripGhostOutlines } from '../geometry/ghostoutline.js';
import { markOccluder } from './ssao.js';
import { createPerson } from '../geometry/person.js';
import { sirenOn } from '../geometry/lights.js';
import {
  AMB_BACK_X, AMB_BED_X, AMB_FLOOR_Y, BED_FOLD_Y, BED_LEN, BED_ROLL_Y, PARAMEDICS, createAmbulanceMesh, createStretcher,
} from '../geometry/ambulance.js';
import { SKATE_TOP_Y, onSkatepark } from '../city/skatepark.js';
import { bendLimbs, blendPose, snapPose } from './skaters.js';
import { createDodger, underTaxi } from './scatter.js';

// A skater goes down hard, and the ambulance comes for them (Tyler, 2026-12-31).
//
// With the taxi near the skatepark, one of the two skaters hangs up on the end of the rail and does not get
// up (`care` in game/skaters.js); the other waves from the deck. The ambulance drives over with its lights
// going, stops at the kerb, and two paramedics wheel a stretcher across, lift the skater on, wheel them back
// and drive them **to the hospital** (city/hospital.js), where they are wheeled in under EMERGENCY. Some time
// later, with nobody looking, the skater is back on the deck with a cast.
//
// **The ambulance is a car in traffic**, on the fire engine's terms (game/fire.js): a guest, routed, answering
// a call (`onCall`, `chase`), stopped by `roadblock`, its lane shut to newcomers while it stands there.
// Between calls it is parked under the hospital's bridge. The one cheat is that a call does not start from
// there: the two are at opposite ends of the map, half a minute apart, so it comes on off screen a few streets
// from the park instead, as the fire engine does. The drive back is real.
//
// **Everything on foot gets out of the taxi's way** (game/scatter.js), and the stretcher, which cannot, rolls
// when it is hit, passenger and all, until somebody catches up with it.
//
// No siren: the only recording there is belongs to the police (docs/audio.md).

const FIRST_WAIT = [40, 75];
const REPEAT_WAIT = [200, 320];
const SOON_WAIT = 2;              // ?ambulance=soon
/** How near the park the taxi has to be for anybody to fall over. */
const NEAR_PARK = 42;
/** ...and how long the session has to produce a bad one before it is let off. */
const SLAM_WAIT = 45;
/** From the fall to the call. Long enough for the one on the deck to be seen waving: at 1.6 it could turn up two seconds after. */
const DISPATCH = 5;
const RESPONSE_MAX = 50;
const HOME_MAX = 120;
const RESPONSE_CHASE = 0.6;
const FADE_TIME = 0.8;
/** The skater is back this long after being dropped off at the soonest, and only with the taxi this far away. */
const BACK_AFTER = 50;
const BACK_FAR = 48;

/** Where the ambulance stops, along the lane each place is reached by. */
// At the park as far up as the stop line lets it (9.6): the paramedic at the far end of the stretcher is then 1.5 clear
// of a car turning in the junction behind. At the hospital under the bridge, its back to the camera: on the other side
// of the street, the one by the door, everything at its back doors was hidden behind the ambulance and the wing.
const PARK_STOP = 8.6;
const HOSPITAL_STOP = 8.1;
/** The hospital's emergency door, off the middle of its main building. */
const DOOR = { x: 5.3, z: 1.6 };

const KERB_Y = 0.36;
/** The bed's middle once it is out of the back, in the ambulance's frame: room for a paramedic between them. */
const OUT_X = AMB_BACK_X - 1.3 - BED_LEN / 2 - 0.15;
const END = BED_LEN / 2 + 0.66;      // a paramedic's feet, off the bed's middle
const ROLL_OUT = 2.9;
const ROLL_BACK = 2.3;
const CREW_V = 5.4;
const TURN_RATE = 2.6;
const DOOR_TIME = 0.45;
const SLIDE_TIME = 1.0;
const HOP_TIME = 0.42;
const LIFT_TIME = 1.1;

/** Across the flat to the skater, off the middle of the park toward the street. */
const LANE_Z = 2.05;

const PI = Math.PI;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const ease = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, k) => a + (b - a) * k;
const span = (t, from, len) => ease(clamp01((t - from) / len));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** The lane of heading `d` nearest (x, z) whose run passes it, with the grid key `findRouteOnto` wants. */
function laneBy(d, x, z, reach) {
  const net = cityNetwork();
  let best = null;
  for (let i = -1; i <= 8; i++) for (let j = -2; j <= 9; j++) {
    const lane = net.laneByGrid(d, i, j);
    if (!lane || lane.degenerate || lane.path.kind !== 'line') continue;
    const m = lane.path.at(lane.length / 2);
    const off = Math.hypot(m.x - x, m.z - z);
    if (off < reach && (!best || off < best.off)) best = { lane, key: { d, i, j }, off };
  }
  return best;
}

/**
 * Where this city would play it, or null: the street along the park's camera side with the skatepark near
 * enough to walk to, and the street by the hospital's emergency door.
 */
export function planAmbulance(park, hospital) {
  if (!park?.plot?.bounds || !hospital) return null;
  const b = park.plot.bounds;
  const kerb = laneBy(DIR.NX, park.x, b.z1 + 2.3, 4);
  const home = laneBy(DIR.NZ, hospital.x + DOOR.x + 8.6, hospital.z, 4);
  const near = laneBy(DIR.PZ, hospital.x + DOOR.x + 4.1, hospital.z, 4);
  if (!kerb || !home || !near || b.z1 - park.z > 14) return null;
  return {
    park: { ...kerb, stopS: PARK_STOP }, home: { ...home, stopS: HOSPITAL_STOP }, crossed: near.lane,
    bounds: b, door: { x: hospital.x + DOOR.x, z: hospital.z + DOOR.z },
  };
}

export function createAmbulance({
  rng, scene, traffic, skaters, hospital, watch = null, blocked = () => false, soon = false,
}) {
  const plan = skaters?.care ? planAmbulance(skaters.park, hospital) : null;
  const taxi = traffic.taxi;
  const care = skaters?.care;
  const park = skaters?.park;

  const van = createAmbulanceMesh();
  const people = new THREE.Group();
  people.name = 'ambulance-crew';
  const bed = createStretcher();
  people.add(bed.group);
  const crew = PARAMEDICS.map((look, n) => {
    const person = createPerson({ look, pickable: null });
    const root = new THREE.Group();
    root.name = `paramedic-${n}`;
    root.add(person.group);
    people.add(root);
    const c = { n, person, root, x: 0, y: 0, z: 0, yaw: 0, cadence: n * 2, speed: 0, dodging: false, hop: null, home: { x: 0, z: 0 } };
    c.dodge = createDodger({ person, onEnd: (p) => { c.x = p.x; c.z = p.z; c.yaw = p.yaw; } });
    return c;
  });
  if (plan) {
    scene.add(van.group, people);
    warmWreckOf(scene, van.shell, 'ambulance');
    markOccluder(van.group);
    for (const m of bed.meshes) markOccluder(m);
  }
  people.visible = false;

  const state = {
    /**
     * waiting    counting down; the ambulance parked at the hospital
     * asked      a skater has been told to fall over
     * coming     they have; the ambulance is called and on its way
     * unload     doors open, the crew and the stretcher out
     * out        across to the skater
     * lift       onto the stretcher
     * back       and back to the ambulance
     * stow       in, doors shut
     * home       driving to the hospital
     * arrive     doors open, out again
     * inside     across to the door and in
     */
    phase: 'waiting',
    t: 0,
    cooldown: soon ? SOON_WAIT : rng.range(...FIRST_WAIT),
    truck: null,
    /** This fall's ambulance is on its way, or has been. */
    called: false,
    /** Parked at the hospital, its lane shut. */
    resting: false,
    fade: 0, fading: 0, doors: 0, flash: 0,
    /** The skater off the skatepark, aboard or at the hospital, and when they may come back. */
    patient: null, aboard: false, backIn: 0,
    lift: null,
    /** What the stretcher is rolling through, and which point it is heading for. */
    way: [], leg: 0,
    x: 0, z: 0, yaw: 0, out: 0, knock: null,
    calls: 0, pickups: 0, delivered: 0, knocked: 0,
  };

  const setPhase = (phase) => {
    state.phase = phase;
    state.t = 0;
    // Nobody drops in on top of the crew.
    care?.hold(['coming', 'unload', 'out', 'lift', 'back'].includes(phase));
  };

  // --- The ground ------------------------------------------------------------------

  const groundAt = (x, z) => {
    if (onSkatepark(park, x, z)) return SKATE_TOP_Y;
    const b = plan.bounds;
    if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return KERB_Y;
    return Math.abs(z - plan.door.z) < 8 && x < plan.door.x + 1.85 && x > plan.door.x - 12 ? KERB_Y : 0;
  };

  // --- The ambulance on the road -----------------------------------------------------

  function skin(pos, quat, car) {
    van.group.position.copy(pos);
    van.group.quaternion.copy(quat);
    for (const wheel of van.wheels) wheel.rotation.y = car.wheelAngle;
  }

  function wreck() {
    van.group.updateMatrixWorld(true);
    const shell = stripGhostOutlines(van.shell.clone(true));
    shell.traverse((o) => {
      if (!o.isMesh) return;
      o.material = cloneProp(o.material);
      o.material.alphaHash = false;
      o.material.opacity = 1;
      if (/pod/.test(o.name)) o.visible = false;
    });
    shell.visible = true;
    van.group.matrixWorld.decompose(shell.position, shell.quaternion, shell.scale);
    van.shell.visible = false;
    return shell;
  }

  function enter(near, options) {
    const truck = traffic.enterGuest(near, options);
    if (!truck) return null;
    traffic.wearSkin(truck, skin, van.group);
    truck.guestWreck = wreck;
    truck.route = [];
    van.group.position.set(truck.x, 0, truck.z);
    van.shell.visible = true;
    state.truck = truck;
    return truck;
  }

  function retire() {
    if (state.truck) traffic.retireGuest(state.truck);
    state.truck = null;
    state.resting = false;
    van.shell.visible = false;
    van.setLights(null);
    shut(null);
  }

  /** Shut the lane it is standing in to anybody else, and price it for the taxi. Null opens it again. */
  function shut(stop, also = null) {
    const ids = stop ? [stop.lane.id] : [];
    if (also) ids.push(also.id);
    setClosedLanes(ids, 'ambulance');
    setHazardLanes(ids, 'ambulance');
  }

  /** Stood at the hospital between calls. Only ever put there out of sight. */
  function rest() {
    const { lane, stopS } = plan.home;
    const at = lane.path.at(stopS);
    if (Math.hypot(at.x - taxi.x, at.z - taxi.z) < SPAWN_CLEARANCE) return;
    const truck = enter(at, { accept: (l) => l === lane, tries: 4 });
    if (!truck) return;
    Object.assign(truck, { s: stopS, v: 0, x: at.x, z: at.z, roadblock: Infinity });
    state.resting = true;
    state.fade = 1;
    shut(plan.home);
  }

  /** The lanes a route of a few legs onto `goal` starts from, nearest first. */
  function upstream(goal, legs) {
    let front = [goal];
    const seen = new Set(front);
    for (let k = 0; k < legs; k++) {
      front = cityNetwork().lanes.filter((l) => !seen.has(l) && (l.onward ?? []).some((n) => front.includes(n)));
      for (const l of front) seen.add(l);
    }
    seen.delete(goal);
    return seen;
  }

  function dispatch() {
    if (state.truck) retire();
    const at = plan.park.lane.path.at(plan.park.stopS);
    let truck = null;
    for (const legs of [2, 3, 4, 6]) {
      const lanes = upstream(plan.park.lane, legs);
      truck = enter(at, { accept: (l) => lanes.has(l) });
      if (truck) break;
    }
    truck ??= enter(at, {});
    if (!truck) return false;
    truck.chase = RESPONSE_CHASE;
    truck.onCall = true;
    state.fade = 0;
    state.fading = 1;
    state.calls += 1;
    return true;
  }

  /** Towards `stop`, and the pedal down and held once it is within braking distance. True when stood there. */
  function driveTo(stop) {
    const truck = state.truck;
    if (truck.roadblock > 0) return truck.v < 0.05;
    const on = truck.lane === stop.lane && truck.state === 'drive';
    if (on && truck.s <= stop.stopS + 0.5) {
      if (truck.s + stopDistance(truck.v) >= stop.stopS) truck.roadblock = Infinity;
      return false;
    }
    if (truck.route?.length) return false;
    const route = findRouteOnto(planOrigin(truck), { i: stop.key.i, j: stop.key.j }, stop.key.d, serviceLaneCost);
    if (route?.length) { truck.route = route; truck.routeConsumed = false; }
    return false;
  }

  function stand(stop, also = null) {
    state.truck.chase = 0;
    state.truck.onCall = false;
    shut(stop, also);
  }

  function pullAway() {
    const truck = state.truck;
    truck.roadblock = 0;
    truck.braking = false;
    truck.route = [];
    truck.chase = RESPONSE_CHASE;
    truck.onCall = true;
    shut(null);
  }

  // --- The stretcher and the crew --------------------------------------------------------

  /** A point `along` the ambulance and `across` it, in the world. */
  const offVan = (along, across = 0) => {
    const { x, z, yaw } = state.truck;
    return { x: x + Math.cos(yaw) * along + Math.sin(yaw) * across, z: z - Math.sin(yaw) * along + Math.cos(yaw) * across };
  };
  /** And off the middle of the bed: its ends, and the far side of it. */
  const offBed = (along, across = 0) => ({
    x: state.x + Math.cos(state.yaw) * along + Math.sin(state.yaw) * across,
    z: state.z - Math.sin(state.yaw) * along + Math.cos(state.yaw) * across,
  });

  /** `k` 0 in the back of the ambulance, 1 stood on the road behind it with its legs down. */
  function slide(k) {
    const at = offVan(lerp(AMB_BED_X, OUT_X, k));
    state.x = at.x;
    state.z = at.z;
    state.yaw = state.truck.yaw;
    const ground = groundAt(at.x, at.z);
    bed.setHeight(
      lerp(AMB_FLOOR_Y + BED_FOLD_Y, ground + BED_ROLL_Y, span(k, 0.72, 0.28)),
      lerp(AMB_FLOOR_Y, ground, span(k, 0.5, 0.4)),
    );
    bed.group.position.set(at.x, 0, at.z);
    bed.group.rotation.y = state.yaw;
    state.out = k;
  }

  /** Roll along `way`. `lead` is which end goes first: 1 the head, -1 the feet. True at the end of it. */
  function roll(dt, speed, lead) {
    const hit = watch && !state.knock && underTaxi(state.x, state.z, watch);
    if (hit) {
      // Hit: off it goes the way the taxi was going, turning as it rolls.
      state.knock = { vx: watch.vx * 0.9, vz: watch.vz * 0.9, spin: rng.range(1.5, 4) * (rng.chance(0.5) ? 1 : -1) };
      state.knocked += 1;
    }
    let done = false;
    if (state.knock) {
      const k = state.knock;
      const keep = Math.exp(-1.5 * dt);
      state.x += k.vx * dt;
      state.z += k.vz * dt;
      state.yaw = wrap(state.yaw + k.spin * dt);
      k.vx *= keep; k.vz *= keep; k.spin *= keep;
      if (Math.hypot(k.vx, k.vz) < 0.35) state.knock = null;
    } else {
      const to = state.way[state.leg];
      if (!to) done = true;
      else if (crew.every((c) => !c.dodging && c.lag < 0.9)) {
        const dx = to.x - state.x;
        const dz = to.z - state.z;
        const d = Math.hypot(dx, dz);
        const want = to.yaw ?? Math.atan2(-dz * lead, dx * lead);
        const off = wrap(want - state.yaw);
        // Swinging round to face the way it is going slows it down; the last turn is made on the spot.
        const step = speed * clamp01(1.15 - Math.abs(off) * 0.55) * dt;
        state.yaw = wrap(state.yaw + Math.sign(off) * Math.min(Math.abs(off), TURN_RATE * dt));
        if (d <= Math.max(step, 0.03)) {
          state.x = to.x;
          state.z = to.z;
          if (to.yaw === undefined || Math.abs(off) < 0.03) state.leg += 1;
        } else {
          state.x += (dx / d) * step;
          state.z += (dz / d) * step;
        }
        if (state.leg >= state.way.length) done = true;
      }
    }
    const y = groundAt(state.x, state.z);
    state.y = lerp(state.y ?? y, y, clamp01(dt * 9));
    bed.setHeight(state.y + BED_ROLL_Y, state.y);
    bed.group.position.set(state.x, 0, state.z);
    bed.group.rotation.y = state.yaw;
    return done;
  }

  /** Where each of them belongs beside the bed, and which way they look: the way it is going, both of them. */
  function posts(lead) {
    return crew.map((c) => {
      const end = c.n === 0 ? 1 : -1;
      const p = offBed(end * END);
      return { x: p.x, z: p.z, yaw: Math.atan2(Math.cos(state.yaw) * lead, -Math.sin(state.yaw) * lead), grip: end === lead ? -1 : 1 };
    });
  }

  /** Out of the back, or into it: an arc between the floor and the road. */
  function hop(c, k, out) {
    const a = offVan(AMB_BACK_X + 0.5, 0);
    const post = offVan(OUT_X + (c.n === 0 ? END : -END), 0);
    // The one at the far end jumps down beside the door and runs round; nobody goes through the bed.
    const b = c.n === 0 ? post : offVan(AMB_BACK_X - 0.9, 0.9);
    const from = out ? { ...a, y: AMB_FLOOR_Y } : { ...b, y: groundAt(b.x, b.z) };
    const to = out ? { ...b, y: groundAt(b.x, b.z) } : { ...a, y: AMB_FLOOR_Y };
    c.x = lerp(from.x, to.x, k);
    c.z = lerp(from.z, to.z, k);
    c.y = lerp(from.y, to.y, k) + 0.45 * Math.sin(PI * k);
    c.yaw = state.truck.yaw + PI / 2 + (out ? PI : 0);
    c.hop = k;
    c.lag = 0;
    c.home = { x: c.x, z: c.z };
  }

  const show = (c, on) => { c.root.visible = on; };

  /** Walk `c` to its post, out of the taxi's way first. `hands` 1 holds the bar it is standing at. */
  function walkTo(c, post, dt, { grip = 0, busy = false } = {}) {
    c.home = { x: post.x, z: post.z };
    c.hop = null;
    if (c.dodging) return;
    const dx = post.x - c.x;
    const dz = post.z - c.z;
    const d = Math.hypot(dx, dz);
    const step = Math.min(d, CREW_V * dt);
    c.lag = d - step;
    if (d > 1e-4) { c.x += (dx / d) * step; c.z += (dz / d) * step; }
    c.speed = lerp(c.speed, dt > 0 ? step / dt : 0, clamp01(dt * 10));
    const far = c.lag > 0.5;
    const want = far ? Math.atan2(dx, dz) : post.yaw;
    c.yaw = wrap(c.yaw + wrap(want - c.yaw) * clamp01(dt * 11));
    const y = groundAt(c.x, c.z);
    c.y = lerp(c.y, y, clamp01(dt * 12));
    c.grip = far ? 0 : grip;
    c.busy = busy;
  }

  function poseCrew(c) {
    if (!c.root.visible) return;
    if (c.dodging) { const p = c.dodge.position(); c.dodge.apply(c.root, groundAt(p.x, p.z)); return; }
    const { person, root } = c;
    root.position.set(c.x, c.y, c.z);
    root.rotation.y = c.yaw;
    person.rest();
    const J = person.joints;
    if (c.hop !== null && c.hop < 1) {
      person.walk(1.2, 0);
      bendLimbs(person, 0.9, 0.5, -0.5, -0.5);
    } else if (c.speed > 0.35) {
      root.position.y += person.walk(c.cadence, 0);
    } else person.stand(state.flash, { phase: c.n * 2 });
    if (c.grip) {
      // Hands on the bar: ahead of the one pushing, behind the one pulling.
      for (const [arm, side] of [['L', -1], ['R', 1]]) {
        J[`arm${arm}`].rotation.set(c.grip > 0 ? -0.75 : 0.5, 0, side * 0.04);
        J[`fore${arm}`].rotation.set(c.grip > 0 ? -0.3 : -0.05, 0, 0);
      }
    }
    if (c.busy) {
      // Down over the skater, both hands on them.
      J.chest.rotation.set(0.75, 0, 0);
      bendLimbs(person, 0.5, 0.5, -0.35, -0.35);
      J.legL.rotation.set(-0.3, 0, -0.08);
      J.legR.rotation.set(-0.3, 0, 0.08);
      for (const arm of ['L', 'R']) J[`arm${arm}`].rotation.set(-1.25 + 0.15 * Math.sin(state.flash * 7 + c.n), 0, 0);
      person.group.position.y -= 0.06;
    }
  }

  // --- The skater -----------------------------------------------------------------------

  /** From where they sit to flat on the bed: the figure, then the blanket, with the board across their knees. */
  function startLift(hurt) {
    const r = hurt.rider;
    care.takeAway(r);
    state.patient = r;
    state.aboard = true;
    state.pickups += 1;
    people.updateMatrixWorld(true);
    bed.bed.attach(r.bodyRoot);
    bed.bed.attach(r.holder);
    const from = { pos: r.bodyRoot.position.clone(), quat: r.bodyRoot.quaternion.clone(), pose: snapPose(r.person) };
    const board = { pos: r.holder.position.clone(), quat: r.holder.quaternion.clone() };
    bed.lay(r.bodyRoot);
    state.lift = { from, board, pos: r.bodyRoot.position.clone(), quat: r.bodyRoot.quaternion.clone() };
  }

  const boardAt = new THREE.Vector3(-0.72, 0.46, 0);
  const boardQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.18, 0));
  function lifting(k) {
    const r = state.patient;
    const { from, board, pos, quat } = state.lift;
    const a = ease(clamp01(k / 0.75));
    r.bodyRoot.position.lerpVectors(from.pos, pos, a);
    r.bodyRoot.position.y += 0.5 * Math.sin(PI * a);
    r.bodyRoot.quaternion.slerpQuaternions(from.quat, quat, a);
    r.person.rest();
    r.person.stand(0);
    blendPose(r.person, from.pose, a);
    const b = ease(clamp01((k - 0.35) / 0.65));
    r.holder.position.lerpVectors(board.pos, boardAt, b);
    r.holder.position.y += 0.9 * Math.sin(PI * b);
    r.holder.quaternion.slerpQuaternions(board.quat, boardQuat, b);
    bed.blanket.visible = k > 0.72;
  }

  function handBack() {
    if (!state.patient) return;
    care.bringBack(state.patient);
    state.patient = null;
    state.aboard = false;
    bed.blanket.visible = false;
  }

  /** The ambulance is gone from under it, wrecked or given up on: everybody off the board at once. */
  function callOff() {
    care.cancel();
    const hurt = care.hurt();
    if (hurt) care.walkItOff(hurt.rider);
    if (state.aboard) state.backIn = 20;
    state.aboard = false;
    people.visible = false;
    shut(null);
    state.truck = state.truck?.crashed ? null : state.truck;
    retire();
    done();
  }

  function done() {
    setPhase('waiting');
    // Here and not only on arrival: a wreck left it set, and every later call unloaded at the hospital.
    state.called = false;
    state.cooldown = rng.range(...REPEAT_WAIT);
  }

  // --- Frame ------------------------------------------------------------------------------

  /** Doors, stretcher and crew out of the back over the first couple of seconds. True when stood ready to go. */
  function comeOut(t, dt, lead) {
    people.visible = true;
    bed.blanket.visible = state.aboard;
    state.doors = span(t, 0, DOOR_TIME);
    const slid = span(t, DOOR_TIME + 0.35, SLIDE_TIME);
    slide(slid);
    state.y = groundAt(state.x, state.z);
    const [near, far] = crew;
    const at = posts(lead);
    const farT = t - DOOR_TIME * 0.8;
    show(far, farT > 0);
    if (farT < HOP_TIME) hop(far, clamp01(farT / HOP_TIME), true);
    else walkTo(far, slid < 0.98 ? { ...offVan(OUT_X + 0.4, 1.35), yaw: state.truck.yaw + PI } : at[1], dt);
    const nearT = t - DOOR_TIME - 0.35 - SLIDE_TIME;
    show(near, nearT > 0);
    if (nearT < HOP_TIME) hop(near, clamp01(nearT / HOP_TIME), true);
    else walkTo(near, at[0], dt);
    return nearT > HOP_TIME + 0.1 && crew.every((c) => !c.dodging && c.lag < 0.3);
  }

  /** And back in again. */
  function goIn(t, dt) {
    const slid = span(t, 0.3, SLIDE_TIME);
    slide(1 - slid);
    const [near, far] = crew;
    // The one between the bed and the doors steps out of its way, then they follow it in.
    const wait = offVan(AMB_BACK_X - 1.0, -1.35);
    if (t < 0.3 + SLIDE_TIME) {
      walkTo(near, { ...wait, yaw: Math.atan2(state.x - near.x, state.z - near.z) }, dt);
      walkTo(far, { ...offBed(-END), yaw: Math.atan2(Math.cos(state.yaw), -Math.sin(state.yaw)) }, dt, { grip: 1 });
    } else {
      for (const [c, from] of [[far, 0.3 + SLIDE_TIME], [near, 0.5 + SLIDE_TIME]]) {
        const k = clamp01((t - from) / HOP_TIME);
        if (c.dodging) continue;
        if (k > 0) {
          c.into ??= { x: c.x, z: c.z, y: c.y };
          const a = offVan(AMB_BACK_X + 0.5);
          c.x = lerp(c.into.x, a.x, k);
          c.z = lerp(c.into.z, a.z, k);
          c.y = lerp(c.into.y, AMB_FLOOR_Y, ease(k)) + 0.4 * Math.sin(PI * k);
          c.yaw = state.truck.yaw + PI / 2;
          c.hop = k;
          show(c, k < 1);
        }
      }
    }
    const end = 0.6 + SLIDE_TIME + HOP_TIME;
    state.doors = 1 - span(t, end, DOOR_TIME);
    return t > end + DOOR_TIME;
  }

  function startWay(points) {
    state.way = points;
    state.leg = 0;
    state.knock = null;
  }

  function wayToSkater(hurt) {
    const b = plan.bounds;
    const x = b.x1 - 1.15;
    // In over the kerb at the corner, up the walk past the slab, and across the flat in front of the ramp.
    // `LANE_Z` is between the end of the rail and the foot of the ramp, which leaves the bed 0.2 clear of each.
    const z = park.z + LANE_Z;
    const last = { x: Math.min(hurt.x + 1.0, x - 1.5), z: Math.abs(hurt.z - z) > 1.6 ? hurt.z : z, yaw: 0 };
    return [{ x: x + 0.1, z: b.z1 - 0.2 }, { x, z: b.z1 - 2.4 }, { x, z: z + 0.9 }, { x: x - 1.4, z }, { x: last.x, z }, last];
  }

  function step(dt) {
    const { truck, phase, t } = state;
    if (phase === 'waiting') {
      if (!truck) rest();
      if (state.patient && !state.aboard) {
        state.backIn -= dt;
        if (state.backIn <= 0 && Math.hypot(taxi.x - park.x, taxi.z - park.z) > BACK_FAR) handBack();
      }
      if (blocked() || state.patient) return;
      state.cooldown -= dt;
      if (state.cooldown <= 0 && Math.hypot(taxi.x - park.x, taxi.z - park.z) < NEAR_PARK && care.request(0, 1)) setPhase('asked');
    } else if (phase === 'asked') {
      if (care.hurt()) setPhase('coming');
      else if (t > SLAM_WAIT) { care.cancel(); setPhase('waiting'); state.cooldown = 10; }
    } else if (phase === 'coming') {
      if (!state.called) {
        if (t > DISPATCH && dispatch()) state.called = true;
      } else if (driveTo(plan.park)) {
        stand(plan.park);
        setPhase('unload');
      }
      if (t > RESPONSE_MAX) callOff();
    } else if (phase === 'unload') {
      const hurt = care.hurt();
      if (comeOut(t, dt, -1) && hurt) { startWay(wayToSkater(hurt)); setPhase('out'); }
    } else if (phase === 'out') {
      const hurt = care.hurt();
      const there = roll(dt, ROLL_OUT, -1);
      posts(-1).forEach((p, n) => walkTo(crew[n], p, dt, { grip: p.grip }));
      if (!hurt) { callOff(); return; }
      if (there) {
        // They may have had to shift since. Go to where they are now.
        if (Math.hypot(hurt.x - state.x, hurt.z - state.z) > 2.2) startWay(wayToSkater(hurt));
        else if (hurt.ready) { startLift(hurt); setPhase('lift'); }
      }
    } else if (phase === 'lift') {
      const k = clamp01((t - 0.5) / LIFT_TIME);
      // One either side of them, off the end of the bed.
      const side = [offBed(-0.1, 1.15), offBed(-END - 0.1, -0.1)];
      crew.forEach((c, n) => walkTo(c, { ...side[n], yaw: Math.atan2(state.x - side[n].x, state.z - side[n].z) }, dt, { busy: k < 0.95 && c.speed < 1 }));
      lifting(k);
      if (t > 0.5 + LIFT_TIME + 0.35) {
        const end = offVan(OUT_X);
        const b = plan.bounds;
        const x = b.x1 - 1.15;
        startWay([{ x: x - 1.2, z: state.z }, { x, z: state.z + 1.2 }, { x, z: b.z1 - 2.4 }, { x: x + 0.1, z: b.z1 - 0.2 }, { ...end, yaw: truck.yaw }]);
        setPhase('back');
      }
    } else if (phase === 'back') {
      const there = roll(dt, ROLL_BACK, 1);
      posts(1).forEach((p, n) => walkTo(crew[n], p, dt, { grip: p.grip }));
      if (there && crew.every((c) => !c.dodging)) { for (const c of crew) c.into = null; setPhase('stow'); }
    } else if (phase === 'stow') {
      if (goIn(t, dt)) { people.visible = false; pullAway(); setPhase('home'); }
    } else if (phase === 'home') {
      if (driveTo(plan.home)) { stand(plan.home, plan.crossed); setPhase('arrive'); }
      else if (t > HOME_MAX) { state.fading = -1; if (state.fade <= 0) arrived(); }
    } else if (phase === 'arrive') {
      if (comeOut(t, dt, 1)) {
        const d = plan.door;
        startWay([{ x: d.x + 6.4, z: d.z + 3.0 }, { x: d.x + 2.6, z: d.z + 0.3 }, { x: d.x - 2.8, z: d.z }]);
        setPhase('inside');
      }
    } else if (phase === 'inside') {
      const through = roll(dt, ROLL_BACK, 1);
      posts(1).forEach((p, n) => walkTo(crew[n], p, dt, { grip: p.grip }));
      if (through) { people.visible = false; state.doors = 0; state.resting = true; shut(plan.home); arrived(); }
    }
  }

  function arrived() {
    if (!state.resting) retire();
    people.visible = false;
    state.aboard = false;
    state.delivered += 1;
    state.backIn = BACK_AFTER;
    done();
  }

  function update(dt) {
    if (!plan || dt <= 0) return;
    state.t += dt;
    state.flash += dt;
    if (state.truck?.crashed) callOff();
    const onFoot = people.visible;
    for (const c of crew) {
      c.cadence += dt * (2.5 + 2.6 * c.speed);
      // Out of the taxi's way, except while they are in the air between the road and the ambulance.
      const live = onFoot && c.root.visible && watch && !(c.hop !== null && c.hop < 1);
      c.dodging = Boolean(live && c.dodge.update(dt, c.x, c.z, c.yaw, watch, { home: () => c.home }));
      if (c.dodging) { const p = c.dodge.position(); c.x = p.x; c.z = p.z; c.lag = 9; c.speed = 0; }
    }
    step(dt);
    if (people.visible) for (const c of crew) poseCrew(c);

    if (state.fading) {
      state.fade = clamp01(state.fade + state.fading * dt / FADE_TIME);
      if (state.fade === 1 && state.fading > 0) state.fading = 0;
    }
    for (const m of van.faders) m.opacity = state.fade;
    van.setDoors(state.doors);
    const lit = state.truck && !['waiting', 'asked', 'inside'].includes(state.phase) && state.fade > 0.5;
    van.setLights(lit ? (sirenOn(state.flash) ? 1 : 0) : null);
  }

  return {
    state, update, plan, van, bed, crew, people,
    emissiveMeshes: van.pods,
    /** Anything on the go: a skater down, or the ambulance out on a call. */
    active: () => !['waiting', 'asked'].includes(state.phase),
    /** Start one at the next chance, for the tools and the clip. */
    call() { state.cooldown = 0; },
  };
}
