import * as THREE from 'three';
import { hash01 } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { createPerson } from '../geometry/person.js';
import { POND_WATER_Y, rinkSurface, roundRectDist } from '../city/pond.js';
import { createDodger } from './scatter.js';
import { KERB_H } from '../city/ground.js';

// The skaters on the frozen pond (city/pond.js, the holidays only): three or four people out on the
// ice, skating where they like — mostly round the way a rink goes round, anticlockwise, but each on
// a line of their own, drifting in and out from the boards and now and then cutting across the
// middle, swerving round each other and leaning into every turn. Some of them are girls, in a
// skating dress and earmuffs, and one of the girls is the show-off: every few seconds she finds
// some room and throws a spiral, a jump or a spin (`TRICKS`).
//
// Tyler, 2026-12-22: "a few less skaters, make a few girls, give them ear muffs, and have them skate
// around instead of being in a line? Maybe one can do tricks?" The lanes it replaced (four to six
// skaters, each going round a rounded rectangle of their own, all at one spacing) are still here
// under `?skating=classic` (`createLaneRink`), and they read as exactly that: a line.
//
// Scenery on the ducks' and the hoopers' terms: nothing collides with them, nothing in the fare loop
// knows about them, and a run seed rather than the city's, because who is out skating is the
// situation and not the map. Each lane is the rink's own rounded rectangle pulled in, so a skater
// never meets the boards; lanes are spaced so two skaters can share a straight side by side, and
// one passing another on the same lane is a rink with people on it.
//
// Each figure is the ordinary person (`createPerson`), posed by `iceSkate`; a few are drawn at
// three-quarter size, the children out with their parents.

/** How many, from the rink's own size: one per this many square units of ice, within the range. */
const AREA_PER = 12;
// 8 first: people are drawn at the game's 3-unit scale, and eight on a 15-unit rink was a crowd.
const COUNT = [4, 6];
/** Skating speed range in world units a second, and strokes per unit travelled. */
const SPEED = [1.5, 2.6];
const STRIDE = 1.15;
/** The lanes: in from the boards by at least this, and lanes at least this far apart. */
const LANE_IN = 0.75;
// 0.55 first, and side by side on two such lanes is two bodies a unit wide sharing a shoulder.
const LANE_GAP = 1.1;
/** The tightest corner a lane turns, whatever the rink's own radius pulled in comes to. */
const MIN_TURN = 0.9;
/** Lean per unit of lateral acceleration, and its cap. */
const LEAN_GAIN = 0.07;
const LEAN_MAX = 0.4;
/** Room kept behind the skater ahead on the same lane: closer than this and they ease to its pace. */
const FOLLOW = 2.2;
/** The share of skaters who are children. */
const KIDS = 0.3;
const KID_SCALE = 0.72;

const COATS = ['skaterCoatA', 'skaterCoatB', 'skaterCoatC', 'skaterCoatD', 'skaterCoatE'];
const HAIR = ['#2E2520', '#6B4A33', '#B8863B', '#1C1A1A', '#8C5A3C'];

/**
 * A point on a rounded rectangle about the origin, at arclength `s` round it from the middle of
 * the +x side, travelling toward +z: `{ x, z, dx, dz, k }`, `k` being the curvature (0 on a straight).
 */
export function lanePoint(lane, s) {
  const { hx, hz, r } = lane;
  const sx = 2 * (hz - r);       // the straight along the x sides (runs in z)
  const sz = 2 * (hx - r);       // the straight along the z sides (runs in x)
  const arc = (Math.PI / 2) * r;
  const legs = [sx / 2, arc, sz, arc, sx, arc, sz, arc, sx / 2];
  const P = 2 * sx + 2 * sz + 4 * arc;
  let u = ((s % P) + P) % P;
  // Corner centres, in the order the arcs are met.
  const centres = [[hx - r, hz - r], [-(hx - r), hz - r], [-(hx - r), -(hz - r)], [hx - r, -(hz - r)]];
  let leg = 0;
  while (leg < legs.length - 1 && u > legs[leg]) { u -= legs[leg]; leg += 1; }
  switch (leg) {
    case 0: return { x: hx, z: u, dx: 0, dz: 1, k: 0 };
    case 2: return { x: hx - r - u, z: hz, dx: -1, dz: 0, k: 0 };
    case 4: return { x: -hx, z: hz - r - u, dx: 0, dz: -1, k: 0 };
    case 6: return { x: -(hx - r) + u, z: -hz, dx: 1, dz: 0, k: 0 };
    case 8: return { x: hx, z: -(hz - r) + u, dx: 0, dz: 1, k: 0 };
    default: {
      const c = centres[(leg - 1) / 2];
      const a = ((leg - 1) / 2) * (Math.PI / 2) + u / r;
      return { x: c[0] + Math.cos(a) * r, z: c[1] + Math.sin(a) * r, dx: -Math.sin(a), dz: Math.cos(a), k: 1 / r };
    }
  }
}

/** A lane's length all the way round. */
export function laneLength(lane) {
  return 4 * (lane.hx - lane.r) + 4 * (lane.hz - lane.r) + 2 * Math.PI * lane.r;
}

/**
 * @param pond  the pond from city/pond.js, frozen — or null, or not the rink shape, in which case
 *              this is a quiet no-op the way the ducks are on a city with no pond.
 */
/**
 * @param watch  the taxi as game/scatter.js sees it: a skater in its way scrambles clear and skates
 *               back to their place on the lane once it has gone. Null (`?scatter=classic`) and the
 *               taxi drives through them.
 */
export function createRink(scene, rng, pond, { watch = null, classic = false } = {}) {
  return classic ? createLaneRink(scene, rng, pond, { watch }) : createFreeRink(scene, rng, pond, { watch });
}

function createLaneRink(scene, rng, pond, { watch = null } = {}) {
  const group = new THREE.Group();
  group.name = 'rink-skaters';
  if (!pond || pond.shape !== 'rink') return { group, skaters: [], entryObjects: [], update: () => {} };
  scene.add(group);

  const ice = rinkSurface(pond);
  const area = 4 * ice.hx * ice.hz;
  const count = Math.max(COUNT[0], Math.min(COUNT[1], Math.round(area / AREA_PER)));
  const deepest = Math.min(ice.hx, ice.hz) - MIN_TURN - 0.1;
  const lanes = [];
  for (let d = LANE_IN; d <= deepest; d += LANE_GAP) {
    const hx = ice.hx - d;
    const hz = ice.hz - d;
    lanes.push({ hx, hz, r: Math.min(Math.max(ice.rc - d, MIN_TURN), hx, hz) });
  }
  if (!lanes.length) return { group, skaters: [], entryObjects: [], update: () => {} };

  const skaters = [];
  for (let i = 0; i < count; i++) {
    const kid = rng.chance(KIDS);
    const person = createPerson({
      body: PALETTE[COATS[i % COATS.length]], legs: PALETTE.skaterTrousers, hair: rng.pick(HAIR), tone: i, pickable: null,
    });
    const holder = new THREE.Group();
    holder.add(person.group);
    if (kid) holder.scale.setScalar(KID_SCALE);
    group.add(holder);
    // Dealt round the lanes and spread evenly round each, so nobody starts on top of anybody.
    const lane = lanes[i % lanes.length];
    const onLane = Math.ceil((count - (i % lanes.length)) / lanes.length);
    const slot = Math.floor(i / lanes.length);
    const speed = rng.range(SPEED[0], SPEED[1]) * (kid ? 0.8 : 1);
    skaters.push({
      person, holder, lane,
      s: laneLength(lane) * ((slot + rng.range(0.1, 0.4)) / Math.max(1, onLane)),
      speed, pace: speed,
      phase: rng.range(0, Math.PI * 2),
      lean: 0,
    });
  }
  /** On the ice, a skate's length in from the boards. */
  const onIce = (x, z) => Math.abs(x - pond.x) < ice.hx - 0.3 && Math.abs(z - pond.z) < ice.hz - 0.3;
  // Out of the taxi's way: the skater's place on the lane is held while they are off it, and is
  // where they go back to.
  for (const sk of skaters) {
    if (!watch) break;
    sk.dodge = createDodger({ person: sk.person });
    sk.home = () => {
      const p = lanePoint(sk.lane, sk.s);
      return { x: pond.x + p.x, z: pond.z + p.z };
    };
  }

  function update(dt) {
    for (const sk of skaters) {
      if (sk.dodge) {
        const at = sk.home();
        if (sk.dodge.update(dt, at.x, at.z, sk.holder.rotation.y, watch, { home: sk.home, free: onIce })) {
          const p = sk.dodge.position();
          sk.dodge.apply(sk.holder, onIce(p.x, p.z) ? POND_WATER_Y : KERB_H + 0.01);
          continue;
        }
      }
      // Catching someone on the same lane: ease to their pace rather than skate through them, and
      // back up to your own once they pull away.
      const L = laneLength(sk.lane);
      let ahead = null;
      let gap = Infinity;
      for (const other of skaters) {
        if (other === sk || other.lane !== sk.lane) continue;
        const d = (((other.s - sk.s) % L) + L) % L;
        if (d < gap) { gap = d; ahead = other; }
      }
      const want = ahead && gap < FOLLOW ? Math.min(sk.pace, ahead.speed * (gap / FOLLOW)) : sk.pace;
      sk.speed += (want - sk.speed) * Math.min(1, dt * 2);
      sk.s += sk.speed * dt;
      sk.phase += sk.speed * dt * STRIDE * Math.PI;
      const p = lanePoint(sk.lane, sk.s);
      // Into the turn: the lateral acceleration v²k, eased so the lean comes on through the entry
      // to a corner rather than snapping at the tangent point.
      const tilt = Math.min(LEAN_MAX, LEAN_GAIN * sk.speed * sk.speed * p.k * 4);
      sk.lean += (tilt - sk.lean) * Math.min(1, dt * 4);
      sk.holder.position.set(pond.x + p.x, POND_WATER_Y, pond.z + p.z);
      sk.holder.rotation.y = Math.atan2(p.dx, p.dz);
      // Every lane runs anticlockwise in plan from above (toward +z on the +x side), so the inside
      // of every turn is the skater's left: lean is a roll toward −X in the figure's frame.
      sk.person.iceSkate(sk.phase, -sk.lean);
    }
  }
  update(0);

  const entryObjects = skaters.map((sk) => ({
    object: sk.holder, x: pond.x, z: pond.z, rand: hash01(pond.x, pond.z),
  }));

  return { group, skaters, entryObjects, pond, update };
}

// --- Skating freely -------------------------------------------------------------------------------

/** How many, from the rink's own size, within the range. Four to six in lanes read as a crowd. */
const FREE_COUNT = [3, 4];
const FREE_AREA_PER = 16;
/** How far in from the boards a skater aims, and how far in they are held whatever happens. */
const AIM_IN = 1.0;
const HOLD_IN = 0.55;
/** Looking ahead this far for the boards, in units travelled. */
const LOOK = 1.3;
/** The tightest a skater turns, as a radius, and the slowest a turn is ever taken, in rad/s. */
const TURN_R = 0.9;
const TURN_MIN = 1.4;
/** Steering toward the next mark, and away from passing any other skater within `AVOID`. */
const STEER = 2.2;
const AVOID = 2.0;
/** How far ahead a meeting is looked for, in seconds, and how hard a skater turns from one. */
const MEET_T = 2;
const DODGE = 10;
/** Closer than this two skaters are pushed apart outright — what the steering is there to prevent. */
const APART = 0.95;
/** A mark is reached within this, and given up on after this long. */
const MARK_NEAR = 1.2;
const MARK_TIME = 7;
/** The share of marks that cut across the middle rather than carrying on round. */
const CROSS = 0.2;
/** The first two are girls (the first the show-off), the last is a boy, and this share between. */
const GIRLS = 0.3;
const MUFFS = ['earmuffWhite', 'earmuffPink'];
/**
 * The show-off's moves. Seconds between them, and each move's own length: a spiral glides with the
 * free leg up; a jump is a run-up, a turn and a half in the air and a spiral out of the landing (the
 * landing on one foot is what sells it); a spin is a curl to a stop, a scratch spin winding up as
 * the arms come in, and skating off.
 */
const TRICK_GAP = [3, 6];
const TRICKS = ['spiral', 'jump', 'spin'];
const SPIRAL_TIME = 2.0;
const JUMP_AIR = 0.6;
const JUMP_HIGH = 0.75;
const JUMP_TURNS = 1.5;
const LAND_TIME = 1.0;
const SPIN_STOP = 0.7;
const SPIN_TIME = 2.6;
const SPIN_OUT = 0.5;
/** Spin rate in turns a second, from the arms out to the arms overhead. */
const SPIN_RATE = [1.0, 2.6];
/** Room a move needs: this far from every other skater, and (a jump) clear ice ahead for the flight. */
const TRICK_ROOM = 1.8;

const angleTo = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const smooth = (k) => k * k * (3 - 2 * k);

/** Back inside a rounded rectangle (half-extents hx, hz, corner rc, about the origin) if outside it. */
function clampIn(x, z, hx, hz, rc) {
  const cx = hx - rc;
  const cz = hz - rc;
  const qx = Math.abs(x) - cx;
  const qz = Math.abs(z) - cz;
  if (qx > 0 && qz > 0) {
    const d = Math.hypot(qx, qz);
    if (d > rc) return { x: Math.sign(x) * (cx + (qx * rc) / d), z: Math.sign(z) * (cz + (qz * rc) / d) };
    return { x, z };
  }
  return { x: Math.max(-hx, Math.min(hx, x)), z: Math.max(-hz, Math.min(hz, z)) };
}

function createFreeRink(scene, rng, pond, { watch = null } = {}) {
  const group = new THREE.Group();
  group.name = 'rink-skaters';
  if (!pond || pond.shape !== 'rink') return { group, skaters: [], entryObjects: [], update: () => {} };
  scene.add(group);

  const ice = rinkSurface(pond);
  const area = 4 * ice.hx * ice.hz;
  const count = Math.max(FREE_COUNT[0], Math.min(FREE_COUNT[1], Math.round(area / FREE_AREA_PER)));
  // The ice the skaters are held on, and the ice their marks are picked from.
  const hold = { hx: ice.hx - HOLD_IN, hz: ice.hz - HOLD_IN, rc: Math.max(ice.rc - HOLD_IN, 0.05) };
  const aim = { hx: Math.max(0.3, ice.hx - AIM_IN), hz: Math.max(0.3, ice.hz - AIM_IN) };
  const inside = (x, z, margin) => roundRectDist(x, z, ice.hx, ice.hz, ice.rc) < -margin;

  /** The next mark: on round the rink anticlockwise from where they are, or now and then across it. */
  function nextMark(sk) {
    if (rng.chance(CROSS)) return { x: rng.range(-aim.hx, aim.hx), z: rng.range(-aim.hz, aim.hz) };
    const here = Math.atan2(sk.z / aim.hz, sk.x / aim.hx);
    const a = here + rng.range(0.8, 1.7);
    const f = rng.range(0.45, 1);
    return { x: Math.cos(a) * aim.hx * f, z: Math.sin(a) * aim.hz * f };
  }

  const skaters = [];
  for (let i = 0; i < count; i++) {
    const showOff = i === 0;
    const girl = i < 2 || (i < count - 1 && rng.chance(GIRLS));
    const kid = !showOff && rng.chance(KIDS);
    const coat = PALETTE[COATS[i % COATS.length]];
    const person = createPerson({
      body: coat, legs: girl ? PALETTE.skaterTights : PALETTE.skaterTrousers, hair: rng.pick(HAIR), tone: i, pickable: null,
      ...(girl ? { hairdo: rng.chance(0.5) ? 'long' : 'ponytail', skirt: true, earmuffs: PALETTE[rng.pick(MUFFS)] } : {}),
    });
    const holder = new THREE.Group();
    holder.add(person.group);
    if (kid) holder.scale.setScalar(KID_SCALE);
    group.add(holder);
    // Spread round the rink so nobody starts on anybody, each already going the way the rink goes.
    const a = (i / count) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const f = rng.range(0.5, 0.95);
    const x = Math.cos(a) * aim.hx * f;
    const z = Math.sin(a) * aim.hz * f;
    const pace = rng.range(SPEED[0], SPEED[1]) * (kid ? 0.8 : 1);
    const sk = {
      person, holder, girl, kid, showOff,
      x, z, heading: Math.atan2(-Math.sin(a) * aim.hx, Math.cos(a) * aim.hz),
      speed: pace, pace, turn: 0,
      s: 0, lift: 0, phase: rng.range(0, Math.PI * 2), lean: 0,
      mark: null, markFor: 0,
      trick: null, trickT: 0, nextTrick: rng.range(2, TRICK_GAP[1]), spinYaw: 0, nextKind: rng.int(0, TRICKS.length - 1),
    };
    sk.mark = nextMark(sk);
    skaters.push(sk);
  }

  /** On the ice, a skate's length in from the boards. */
  const onIce = (x, z) => inside(x - pond.x, z - pond.z, 0.3);
  // Out of the taxi's way: where the skater was is held while they are off the ice, and is where
  // they come back to, and whatever move was under way is dropped.
  for (const sk of skaters) {
    if (!watch) break;
    sk.dodge = createDodger({ person: sk.person, onBegin: () => { sk.trick = null; sk.spinYaw = 0; } });
    sk.home = () => ({ x: pond.x + sk.x, z: pond.z + sk.z });
  }

  /** Whether the show-off has the room for a move here: clear of the boards and of everybody. */
  function room(sk, kind) {
    if (!inside(sk.x, sk.z, 1.0)) return false;
    for (const o of skaters) if (o !== sk && Math.hypot(o.x - sk.x, o.z - sk.z) < TRICK_ROOM) return false;
    if (kind === 'jump') {
      const run = sk.speed * (JUMP_AIR + LAND_TIME * 0.6) + 0.5;
      if (!inside(sk.x + Math.sin(sk.heading) * run, sk.z + Math.cos(sk.heading) * run, 1.0)) return false;
    }
    return sk.speed > 1.4;
  }

  /** Free skating: steer for the mark, round the others, off the boards; returns the wanted pace. */
  function steer(sk, dt) {
    sk.markFor += dt;
    if (Math.hypot(sk.mark.x - sk.x, sk.mark.z - sk.z) < MARK_NEAR || sk.markFor > MARK_TIME) {
      sk.mark = nextMark(sk);
      sk.markFor = 0;
    }
    // Round the others, by where each pair will be at its closest rather than where they are now —
    // two skaters level and converging look clear on distance alone until they are shoulder to
    // shoulder. Each turns away from the side the other will pass on, harder the nearer and sooner,
    // and eases off for a threat ahead; the mark gives way while anybody is that close.
    let dodge = 0;
    let threat = 0;
    let pace = sk.pace;
    const vx = Math.sin(sk.heading) * sk.speed;
    const vz = Math.cos(sk.heading) * sk.speed;
    for (const o of skaters) {
      if (o === sk) continue;
      const rx = o.x - sk.x;
      const rz = o.z - sk.z;
      if (Math.hypot(rx, rz) > AVOID + 1.5) continue;
      const ux = Math.sin(o.heading) * o.speed - vx;
      const uz = Math.cos(o.heading) * o.speed - vz;
      const uu = ux * ux + uz * uz;
      const t = uu > 1e-6 ? Math.max(0, Math.min(MEET_T, -(rx * ux + rz * uz) / uu)) : 0;
      const cx = rx + ux * t;
      const cz = rz + uz * t;
      const miss = Math.hypot(cx, cz);
      if (miss > AVOID) continue;
      const w = (1 - miss / AVOID) * (1 - 0.6 * (t / MEET_T));
      const bearing = angleTo(sk.heading, Math.atan2(cx, cz));
      if (Math.abs(bearing) > 2.2) continue;   // behind: theirs to avoid
      dodge -= (bearing >= 0 ? 1 : -1) * w * DODGE;
      threat = Math.max(threat, w);
      if (Math.abs(bearing) < 1.1) pace = Math.min(pace, sk.pace * Math.max(0.3, 1 - 1.4 * w));
    }
    let want = angleTo(sk.heading, Math.atan2(sk.mark.x - sk.x, sk.mark.z - sk.z)) * STEER * (1 - Math.min(1, threat * 1.5)) + dodge;
    // The boards: if the line ahead runs out of ice, turn in toward the middle.
    const ax = sk.x + Math.sin(sk.heading) * LOOK;
    const az = sk.z + Math.cos(sk.heading) * LOOK;
    const edge = roundRectDist(ax, az, ice.hx, ice.hz, ice.rc) + AIM_IN;
    if (edge > 0) want += angleTo(sk.heading, Math.atan2(-sk.x, -sk.z)) * STEER * (1 + edge * 3);
    const max = Math.max(TURN_MIN, sk.speed / TURN_R);
    const turn = Math.max(-max, Math.min(max, want));
    sk.turn += (turn - sk.turn) * Math.min(1, dt * 5);
    // A hard turn is taken a little slower.
    return pace * (1 - 0.25 * Math.min(1, Math.abs(sk.turn) / max));
  }

  /** The show-off's move under way: moves her, poses her, and says when it is over. */
  function trickStep(sk, dt) {
    sk.trickT += dt;
    const t = sk.trickT;
    let k = 0;
    let lift = 0;
    let done = false;
    let glide = 0.15;           // the ice's drag on a glide, as a fraction of speed a second
    if (sk.trick === 'spiral') {
      k = smooth(Math.min(1, t / 0.4, (SPIRAL_TIME - t) / 0.5));
      sk.person.iceTrick('spiral', k);
      done = t >= SPIRAL_TIME;
    } else if (sk.trick === 'jump') {
      if (t < JUMP_AIR) {
        const u = t / JUMP_AIR;
        lift = 4 * JUMP_HIGH * u * (1 - u);
        sk.spinYaw = JUMP_TURNS * Math.PI * 2 * smooth(u);
        sk.person.iceTrick('tuck', 1);
        glide = 0;
      } else {
        // Down on the one skate, the free leg straight out behind: a spiral, easing out.
        sk.spinYaw = 0;
        const u = (t - JUMP_AIR) / LAND_TIME;
        sk.person.iceTrick('spiral', smooth(Math.min(1, (1 - u) * 1.6)));
        done = u >= 1;
      }
    } else if (sk.trick === 'spin') {
      const a = SPIN_STOP;
      const b = a + SPIN_TIME;
      if (t < a) {
        // Curl in to a stop: the speed bleeds off as the turn tightens.
        sk.speed *= Math.max(0, 1 - dt * 3.5);
        sk.turn += (2.5 - sk.turn) * Math.min(1, dt * 6);
        sk.person.iceTrick('spin', 0);
      } else if (t < b) {
        const u = (t - a) / SPIN_TIME;
        // Arms come in over the first two thirds and out again at the very end.
        k = smooth(Math.min(1, u * 1.5, (1 - u) * 6));
        const rate = SPIN_RATE[0] + (SPIN_RATE[1] - SPIN_RATE[0]) * k;
        sk.speed *= Math.max(0, 1 - dt * 6);
        sk.spinYaw += rate * Math.PI * 2 * dt;
        sk.person.iceTrick('spin', k);
      } else {
        // Unwind to where the spin happens to face and push off that way.
        if (sk.spinYaw) {
          sk.heading += sk.spinYaw;
          sk.spinYaw = 0;
          sk.turn = 0;
          sk.mark = nextMark(sk);
          sk.markFor = 0;
        }
        const u = (t - b) / SPIN_OUT;
        sk.speed += (sk.pace - sk.speed) * Math.min(1, dt * 2.5);
        sk.phase += sk.speed * dt * STRIDE * Math.PI;
        sk.person.iceSkate(sk.phase, 0);
        done = u >= 1;
      }
    }
    sk.speed *= Math.max(0, 1 - glide * dt);
    sk.turn *= sk.trick === 'spin' && t < SPIN_STOP ? 1 : Math.max(0, 1 - dt * 2);
    return { lift, done };
  }

  function update(dt) {
    for (const sk of skaters) {
      if (sk.dodge && sk.dodge.update(dt, pond.x + sk.x, pond.z + sk.z, sk.holder.rotation.y, watch, { home: sk.home, free: onIce })) {
        const p = sk.dodge.position();
        sk.dodge.apply(sk.holder, onIce(p.x, p.z) ? POND_WATER_Y : KERB_H + 0.01);
        continue;
      }
      sk.lift = 0;
      if (sk.trick) {
        const r = trickStep(sk, dt);
        sk.lift = r.lift;
        if (r.done) {
          sk.trick = null;
          sk.nextTrick = rng.range(TRICK_GAP[0], TRICK_GAP[1]);
        }
      } else {
        const pace = steer(sk, dt);
        sk.speed += (pace - sk.speed) * Math.min(1, dt * 1.5);
        sk.phase += sk.speed * dt * STRIDE * Math.PI;
        if (sk.showOff) {
          sk.nextTrick -= dt;
          const kind = TRICKS[sk.nextKind];
          if (sk.nextTrick <= 0 && room(sk, kind)) {
            sk.trick = kind;
            sk.trickT = 0;
            sk.spinYaw = 0;
            sk.nextKind = (sk.nextKind + 1 + rng.int(0, TRICKS.length - 2)) % TRICKS.length;
          }
        }
      }
      sk.heading += sk.turn * dt;
      sk.x += Math.sin(sk.heading) * sk.speed * dt;
      sk.z += Math.cos(sk.heading) * sk.speed * dt;
      sk.s += sk.speed * dt;
    }
    // What the steering is there to prevent, made certain: nobody within `APART` of anybody, and
    // nobody nearer the boards than `HOLD_IN`. A skater off the ice dodging the taxi is left alone.
    for (let n = 0; n < 2; n++) {
      for (let a = 0; a < skaters.length; a++) {
        for (let b = a + 1; b < skaters.length; b++) {
          const p = skaters[a];
          const q = skaters[b];
          if (p.dodge?.active() || q.dodge?.active()) continue;
          const dx = q.x - p.x;
          const dz = q.z - p.z;
          const d = Math.hypot(dx, dz);
          if (d >= APART) continue;
          const nx = d > 1e-6 ? dx / d : 1;
          const nz = d > 1e-6 ? dz / d : 0;
          const push = (APART - d) / 2;
          p.x -= nx * push; p.z -= nz * push;
          q.x += nx * push; q.z += nz * push;
        }
      }
      for (const sk of skaters) {
        if (sk.dodge?.active()) continue;
        const c = clampIn(sk.x, sk.z, hold.hx, hold.hz, hold.rc);
        sk.x = c.x;
        sk.z = c.z;
      }
    }
    for (const sk of skaters) {
      if (sk.dodge?.active()) continue;
      if (!sk.trick) {
        // Into the turn: the lateral acceleration, speed times turn rate. A turn to the skater's
        // left (heading falling) is a roll toward −X in the figure's frame, as in the lanes.
        const tilt = Math.max(-LEAN_MAX, Math.min(LEAN_MAX, LEAN_GAIN * 4 * sk.speed * sk.turn));
        sk.lean += (tilt - sk.lean) * Math.min(1, dt * 4);
        sk.person.iceSkate(sk.phase, sk.lean);
      } else sk.lean = 0;
      sk.holder.position.set(pond.x + sk.x, POND_WATER_Y + (sk.lift ?? 0), pond.z + sk.z);
      sk.holder.rotation.y = sk.heading + sk.spinYaw;
    }
  }
  update(0);

  const entryObjects = skaters.map((sk) => ({
    object: sk.holder, x: pond.x, z: pond.z, rand: hash01(pond.x, pond.z),
  }));

  return { group, skaters, entryObjects, pond, update };
}
