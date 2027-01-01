import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial } from '../util/geo.js';
import { PEOPLE, color } from '../palette.js';
import { LAP_R, loftPerches } from '../city/pigeonloft.js';
import { birdBodyGeometry, birdWingGeometry, BIRD_STAND_Y, WING_ROOT } from '../geometry/bird.js';
import { stampGhostMask } from '../geometry/ghostoutline.js';
import { CAST } from '../geometry/people.js';
import { createPerson, PEOPLE_CLASSIC, PERSON_SCALE } from '../geometry/person.js';
import * as moves from '../geometry/blockmoves.js';
import { bodyQuaternion, FOLD_DROOP, FOLD_SWEEP } from './birds.js';

// Who lives on the pigeon roof (city/pigeonloft.js): a keeper with a long pole and a rag on the end
// of it, and the homing pigeons they fly. About once a minute the pole goes up, the birds go with
// it, and they turn laps over the block until it comes down again. Scenery: nothing is tappable,
// nothing in the game reads it, and it asks nothing of the taxi.
//
// **The flock is the picture, the keeper is why.** A figure is ~18 points tall at play zoom, and one
// quietly scattering seed would never be noticed; a dozen pale birds wheeling over a roof is seen
// from across the map, and the pole says whose they are. It is what real rooftop flyers do.
//
// **Every bird's flight is a closed form of the flight's own clock**: a blend from where it stood to
// a place on a turning ring, and a blend back. No steering, so nothing can wander off, a flight
// always ends with every bird on its own mark, and the native port is arithmetic.
//
// Three draws for the birds, one for the keeper, one for the pole and one for the rag.

export const PIGEONS = 11;
const { sin, cos, PI, min, max } = Math;
const TAU = PI * 2;
const { clamp, ease, lerp } = moves;

// --- The minute -------------------------------------------------------------------
const FIRST = [7, 12];           // s before the first flight of a run
const STAY = [24, 38];           // s on the roof between flights
const LIFT = 1.1;                // the pole coming up, before the first bird goes
const LAP_TIME = 4.6;            // s round the ring, about 7 units/s
const LAPS = [3, 4.2];
const UP = 2.0;                  // s for one bird to get from its mark onto the ring
const UP_STAGGER = 0.55;
const DOWN = 2.3;                // and back
const DOWN_STAGGER = 3.4;        // they come home in ones and twos

// --- The birds --------------------------------------------------------------------
// Standing on a roof beside a shed a park pigeon's 1.3 units is a goose, and up over the street
// anything less is a speck. So they are drawn smaller down here and grow as they climb.
const SIZE_DOWN = 0.66;
const SIZE_UP = 1;
const WALK = 0.5;
const PECK_TIME = 0.42;
const OVER = 3.1;               // how high over the deck a bird crosses the keeper

/** White birds: what a fancier keeps, what shows over a dark street, and not the park flock. */
const HOMER = Object.freeze({ body: 'homerBody', wing: 'homerWing', head: 'homerBody', hard: 'homerHard' });

const wrap = (a) => Math.atan2(sin(a), cos(a));

/** The keeper: a flat cap, a white mustache, sleeves rolled up and a waistcoat. */
const KEEPER = Object.freeze({ ...CAST.grandpa, ...PEOPLE.keeper, leg: 1.05, torso: 1.16, stoop: 0.06, move: { ...CAST.grandpa.move, bounce: 0.8 } });

const POLE = 5.0;
const GRIP = 0.95;               // how far up the pole the lower hand is

export function createPigeonKeeper(site, rng) {
  const { anchor, bounds, keep, y: deckY } = site;
  // Everything here is in world units under one group at the building's own anchor, which the
  // entrance wave grows out of the ground with it.
  const group = new THREE.Group();
  group.name = 'pigeon-keeper';
  group.position.set(anchor.x, 0, anchor.z);
  const world = new THREE.Group();
  world.position.set(-anchor.x, 0, -anchor.z);
  group.add(world);

  // --- The keeper -----------------------------------------------------------------
  // `?people=classic` has no hands to hold a pole with, so there the birds look after themselves.
  const person = PEOPLE_CLASSIC ? null : createPerson({ look: KEEPER, pickable: null });
  const root = new THREE.Group();
  root.position.set(site.keeper.x, deckY, site.keeper.z);
  // Facing the middle of the roof, held round toward the camera so there is a face to see.
  const toMid = Math.atan2(site.centre.x - site.keeper.x, site.centre.z - site.keeper.z);
  const yaw = PI / 4 + clamp(wrap(toMid - PI / 4), -0.7, 0.7);
  root.rotation.y = yaw;
  if (person) root.add(person.group);
  world.add(root);

  const pole = new THREE.Mesh((() => {
    const g = new THREE.CylinderGeometry(0.06, 0.09, POLE, 6);
    g.translate(0, POLE / 2, 0);
    return bakeColor(g, color('loftPole'));
  })(), propMaterial({ ao: false }));
  pole.name = 'pigeon-pole';
  pole.castShadow = true;
  // The rag: three strips hinged by bending one geometry's far edge would want a shader; at this
  // size a flat cloth that swings late behind the tip already reads as cloth.
  const rag = new THREE.Mesh((() => {
    const a = new THREE.BoxGeometry(0.8, 0.84, 0.05);
    a.translate(0.4, -0.42, 0);
    const b = new THREE.BoxGeometry(0.55, 0.58, 0.045);
    b.translate(1.03, -0.38, 0.02);
    const g = mergeGeometries([bakeColor(a, color('loftRag')), bakeColor(b, color('loftRag'))], false);
    return g;
  })(), propMaterial({ ao: false }));
  rag.name = 'pigeon-rag';
  pole.visible = Boolean(person);
  rag.visible = Boolean(person);
  world.add(pole, rag);

  // --- The flock ------------------------------------------------------------------
  const material = stampGhostMask(propMaterial({ ao: false }));
  const body = new THREE.InstancedMesh(birdBodyGeometry(HOMER), material, PIGEONS);
  body.name = 'pigeons-body';
  const wings = [-1, 1].map((side) => {
    const mesh = new THREE.InstancedMesh(birdWingGeometry(side, HOMER), material, PIGEONS);
    mesh.userData.side = side;
    mesh.name = `pigeons-wing-${side < 0 ? 'left' : 'right'}`;
    return mesh;
  });
  const meshes = [body, ...wings];
  const tint = new THREE.Color();
  // Fancier's birds: nearly all white, two dark ones so the white reads as a choice.
  for (let i = 0; i < PIGEONS; i++) {
    const c = i === 3 || i === 8 ? 0.22 : rng.range(0.92, 1.05);
    for (const mesh of meshes) mesh.setColorAt(i, tint.setRGB(c, c, c));
  }
  for (const mesh of meshes) {
    mesh.frustumCulled = false;   // a moving InstancedMesh latches its first bounds (CLAUDE.md)
    mesh.receiveShadow = true;
    world.add(mesh);
  }

  for (const mesh of [...meshes, ...(person?.meshes ?? []), pole, rag]) mesh.userData.dynamicShadow = true;

  const { perches, solid } = loftPerches(site);
  const PAD = 0.38;
  const blocked = [...keep, solid, {
    x0: site.keeper.x - 0.55, x1: site.keeper.x + 0.55, z0: site.keeper.z - 0.55, z1: site.keeper.z + 0.55,
  }].map((k) => ({ x0: k.x0 - PAD, x1: k.x1 + PAD, z0: k.z0 - PAD, z1: k.z1 + PAD }));
  const inside = (x, z) => x > bounds.x0 + 0.75 && x < bounds.x1 - 0.75 && z > bounds.z0 + 0.75 && z < bounds.z1 - 0.75
    && !blocked.some((k) => x > k.x0 && x < k.x1 && z > k.z0 && z < k.z1);
  const birds = [];
  /** Somewhere on the deck nobody is standing, or null. */
  function spot(self = null, near = null) {
    for (let tries = 0; tries < 30; tries++) {
      const x = near ? near.x + rng.jitter(1.6) : rng.range(bounds.x0, bounds.x1);
      const z = near ? near.z + rng.jitter(1.6) : rng.range(bounds.z0, bounds.z1);
      if (!inside(x, z)) continue;
      if (birds.some((b) => b !== self && b.walks && Math.hypot(b.tx - x, b.tz - z) < 0.62)) continue;
      // And nothing in the way of the walk there.
      if (near && ![0.25, 0.5, 0.75].every((k) => inside(lerp(near.x, x, k), lerp(near.z, z, k)))) continue;
      return { x, z, y: deckY };
    }
    return null;
  }
  for (let i = 0; i < PIGEONS; i++) {
    const on = (i < PIGEONS - perches.length ? spot() : null) ?? perches[i % perches.length];
    birds.push({
      i, walks: on.y === deckY, x: on.x, y: on.y, z: on.z, tx: on.x, tz: on.z, yaw: rng.range(0, TAU), hx: on.x, hy: on.y, hz: on.z,
      dwell: rng.range(0, 2.5), peck: 0, step: rng.range(0, TAU), moving: false, beat: rng.range(0, TAU),
      roll: 0, pitch: 0, flap: FOLD_DROOP, sweep: FOLD_SWEEP, size: SIZE_DOWN,
      // Where in the flock it flies: back along the ring, out from its middle, and up.
      back: (i / PIGEONS) * 1.5 + rng.jitter(0.07), out: ((i * 0.618) % 1) * 2 - 1, lift: rng.range(-0.7, 0.7),
      go: 0, home: 0, air: 0,
    });
  }

  const state = { mode: 'down', t: 0, wait: rng.range(...FIRST), clock: rng.range(0, 30), flights: 0, landings: 0, rising: false, dir: 1, from: 0, end: 0, up: 0 };

  function launch() {
    state.mode = 'up';
    state.t = 0;
    state.rising = true;
    state.dir = rng.chance(0.5) ? 1 : -1;
    state.from = rng.range(0, TAU);
    state.end = LIFT + UP + rng.range(...LAPS) * LAP_TIME;
    for (const b of birds) {
      b.go = LIFT + rng.range(0, UP_STAGGER);
      b.home = state.end + (b.i / PIGEONS) * DOWN_STAGGER + rng.range(0, 0.3);
      b.hx = b.x; b.hy = b.y; b.hz = b.z;
      b.peck = 0;
      // A bird off the deck comes back to some other bit of it.
      b.next = (b.walks && spot(b)) || null;
    }
  }

  /** Where bird `b` belongs on the ring at `t`. */
  const ring = { x: 0, y: 0, z: 0 };
  function onRing(b, t) {
    const a = state.from + state.dir * ((t / LAP_TIME) * TAU - b.back);
    // Not quite a circle, and it tips and breathes, or eleven birds read as a fairground ride.
    const r = LAP_R + b.out * 1.1 + 0.5 * sin(2 * a + 1);
    ring.x = site.centre.x + cos(a) * r;
    ring.z = site.centre.z + sin(a) * r;
    ring.y = site.lapY + b.lift + 0.45 * sin(a + t * 0.25) + 0.12 * sin(t * 2.3 + b.beat);
    return ring;
  }

  function strut(b, dt) {
    b.size = SIZE_DOWN;
    b.flap = FOLD_DROOP;
    b.sweep = FOLD_SWEEP;
    b.moving = false;
    if (b.dwell > 0) {
      b.dwell -= dt;
      if (b.peck > 0) b.peck = max(0, b.peck - dt);
      else if (b.walks && b.dwell > PECK_TIME && rng.chance(1.5 * dt)) b.peck = PECK_TIME;
      else if (!b.walks && rng.chance(0.35 * dt)) b.yaw += rng.jitter(1.2);
    } else if (!b.walks) {
      b.dwell = 3;
    } else {
      const dx = b.tx - b.x;
      const dz = b.tz - b.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.06) {
        b.dwell = rng.range(0.6, 3.2);
        const to = spot(b, b);
        if (to) { b.tx = to.x; b.tz = to.z; }
      } else {
        const turn = wrap(Math.atan2(-dz, dx) - b.yaw);
        b.yaw += clamp(turn, -6 * dt, 6 * dt);
        // Straight at the mark once it is facing it: a bird that walks its own nose can orbit one.
        if (Math.abs(turn) < 0.5) {
          const s = min(d, WALK * dt);
          b.x += (dx / d) * s;
          b.z += (dz / d) * s;
          b.step += s * 22;
          b.moving = true;
        }
      }
    }
    b.y = b.hy + (b.moving ? 0.02 * Math.abs(sin(b.step)) : 0);
    b.roll = b.moving ? 0.11 * sin(b.step) : 0;
    b.pitch = b.peck > 0 ? -0.8 * sin(PI * (1 - b.peck / PECK_TIME)) : 0;
  }

  function soar(b, t, dt) {
    // From wherever its walk had got to, not where it stood when the pole went up.
    if (!b.air) { b.air = 1; b.hx = b.x; b.hz = b.z; }
    const k = clamp((t - b.go) / UP);
    const j = clamp((t - b.home) / DOWN);
    const p = onRing(b, t);
    const px = b.x;
    const py = b.y;
    const pz = b.z;
    if (j > 0) {
      const to = b.next ?? { x: b.hx, y: b.hy, z: b.hz };
      const e = ease(j);
      b.x = lerp(p.x, to.x, e);
      b.z = lerp(p.z, to.z, e);
      // Over the roof before coming down onto it, so nobody lands through the keeper.
      b.y = lerp(p.y, to.y, ease((j - 0.35) / 0.65));
    } else {
      // Straight up off the roof first, then out.
      const e = ease((k - 0.22) / 0.78);
      b.x = lerp(b.hx, p.x, e);
      b.z = lerp(b.hz, p.z, e);
      b.y = lerp(b.hy, p.y, ease(k * 1.7));
    }
    // Over the keeper rather than through them. Lifted, not pushed aside: a push has to choose a side,
    // and a path dead over the middle changed its mind in one frame.
    const near = Math.hypot(b.x - site.keeper.x, b.z - site.keeper.z);
    const held = ease(k * 4) * (1 - ease((j - 0.82) / 0.18));
    b.y = max(b.y, deckY + OVER * held * (1 - ease((near - 0.5) / 1.5)));
    const vx = (b.x - px) / dt;
    const vz = (b.z - pz) / dt;
    const vy = (b.y - py) / dt;
    const v = Math.hypot(vx, vz);
    const turn = v > 0.4 ? wrap(Math.atan2(-vz, vx) - b.yaw) : 0;
    b.yaw += clamp(turn, -9 * dt, 9 * dt);
    const aloft = ease(k * 1.3) * (1 - ease(j));
    // Banked into the turn, all of them together: that flash of eleven backs at once is the flock.
    b.roll = state.dir * 0.62 * aloft;
    // Nose up off the roof, and up again to brake onto it.
    b.pitch = clamp(vy * 0.11, -0.4, 0.7) + 0.5 * sin(PI * clamp((j - 0.55) / 0.45));
    b.size = lerp(SIZE_DOWN, SIZE_UP, aloft);
    // Hard beats going up and coming in, easy ones with a glide in them between.
    const hard = max(1 - k, j);
    b.beat += lerp(13, 24, hard) * dt;
    const glide = 0.55 + 0.45 * sin(t * 1.9 + b.i * 0.5);
    b.flap = lerp(0.25 + 0.55 * glide * sin(b.beat), 1.0 * sin(b.beat), hard);
    b.sweep = 0;
    if (j >= 1) {
      const to = b.next;
      if (to) { b.hx = to.x; b.hz = to.z; }
      b.x = b.hx; b.y = b.hy; b.z = b.hz;
      b.tx = b.x; b.tz = b.z;
      b.dwell = rng.range(0.4, 1.8);
      b.air = 0;
    }
  }

  const M = new THREE.Matrix4();
  const W = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const E = new THREE.Euler();
  const P = new THREE.Vector3();
  const S = new THREE.Vector3();
  const ONE = new THREE.Vector3(1, 1, 1);
  function drawBirds() {
    let high = 0;
    for (const b of birds) {
      high = max(high, b.y - b.hy);
      // Instances are placed by the body's middle; its feet are BIRD_STAND_Y under that.
      M.compose(P.set(b.x, b.y + BIRD_STAND_Y * b.size, b.z), bodyQuaternion(b.roll, b.yaw, b.pitch, Q), S.setScalar(b.size));
      body.setMatrixAt(b.i, M);
      for (const wing of wings) {
        const { side } = wing.userData;
        W.compose(P.set(WING_ROOT.x, WING_ROOT.y, side * WING_ROOT.z),
          Q.setFromEuler(E.set(-side * b.flap, -side * b.sweep, 0, 'YXZ')), ONE);
        wing.setMatrixAt(b.i, W.premultiply(M));
      }
    }
    for (const mesh of meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      // On the roof only: a shadow off a bird this high lands a street away (game/birds.js).
      mesh.castShadow = high < 0.9;
    }
  }

  // --- The keeper's two jobs --------------------------------------------------------
  const tip = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const upper = new THREE.Vector3();
  const lower = new THREE.Vector3();
  const staff = new THREE.Vector3();
  const UPRIGHT = new THREE.Vector3(0, 1, 0);
  const inverse = new THREE.Matrix4();
  const lag = { x: 0, z: 0, ready: false };

  /** Scattering seed: the pole stood on the deck like a staff, the other hand in the bag and out. */
  function scatter(t) {
    const u = (t % 3.4) / 3.4;
    const dip = sin(PI * clamp(u / 0.35));
    const cast = sin(PI * clamp((u - 0.35) / 0.4));
    return moves.pose({
      ...moves.idle(t), ln: 0.1 + 0.08 * cast, tw: -0.2 * dip + 0.35 * cast, hp: 0.28 + 0.06 * sin(t * 1.3), hy: 0.3 * sin(t * 0.6),
      Rx: 0.5 - 0.5 * dip + 0.5 * cast, Ry: -0.55 + 0.1 * dip + 0.2 * cast, Rz: 0.25 + 0.15 * dip + 0.6 * cast,
      Lx: 0.5, Ly: -0.2, Lz: 0.5,
    });
  }
  /** Flying them: both hands on the pole, and the whole body swinging it round. */
  function swing(t) {
    const w = t * 3.1;
    return moves.pose({
      cr: 0.06 + 0.03 * sin(w * 2), hx: 0.1 * sin(w), ht: 0.12 * sin(w), sd: -0.12 * sin(w), tw: 0.22 * sin(w), ln: -0.06,
      hp: -0.5, hy: 0.25 * sin(w), lx: 0.16, rx: 0.16, lz: 0.08, rz: -0.06,
      Rx: -0.3 + 0.34 * sin(w), Ry: 0.5 + 0.06 * cos(w), Rz: 0.55 + 0.16 * cos(w),
      Lx: -0.28 - 0.08 * sin(w), Ly: -0.12, Lz: 0.55, open: 1.1,
    });
  }

  function drawKeeper(dt) {
    if (!person) return;
    const k = ease(state.up);
    const t = state.clock;
    person.strike(k <= 0 ? scatter(t) : k >= 1 ? swing(t) : moves.mix(scatter(t), swing(t), k));
    // The pole goes where the hands are, in this group's own frame (the entrance scales the world one).
    world.updateWorldMatrix(true, true);
    inverse.copy(world.matrixWorld).invert();
    person.joints.handR.getWorldPosition(upper).applyMatrix4(inverse);
    person.joints.handL.getWorldPosition(lower).applyMatrix4(inverse);
    axis.subVectors(upper, lower);
    if (axis.y < 0.15) axis.y = 0.15;
    axis.normalize();
    axis.lerpVectors(UPRIGHT, axis, ease(k * 1.15)).normalize();
    foot.copy(lower).addScaledVector(axis, -GRIP * PERSON_SCALE);
    staff.set(lower.x, deckY + 0.01, lower.z);
    foot.lerpVectors(staff, foot, k);
    pole.position.copy(foot);
    pole.quaternion.setFromUnitVectors(UPRIGHT, axis);
    tip.copy(foot).addScaledVector(axis, POLE - 0.08);
    // The rag trails the tip: a point on a short spring behind it, and the cloth lies toward that.
    if (!lag.ready) { lag.x = tip.x - 0.2; lag.z = tip.z - 0.2; lag.ready = true; }
    const f = 1 - Math.exp(-dt * 5);
    lag.x += (tip.x - lag.x) * f;
    lag.z += (tip.z - lag.z) * f;
    // With no wind but its own it hangs; a breeze keeps it from ever being edge on and still.
    const bx = lag.x - tip.x - 0.16 + 0.05 * sin(t * 1.7);
    const bz = lag.z - tip.z + 0.16 + 0.05 * sin(t * 2.3);
    const fly = clamp(Math.hypot(bx, bz) * 1.1);
    rag.position.copy(tip);
    rag.rotation.set(0, Math.atan2(-bz, bx), -1.15 * (1 - fly) + 0.12 * sin(t * 7), 'YXZ');
  }

  function update(dt) {
    dt = min(dt, 0.1);
    if (dt <= 0) return;
    state.clock += dt;
    state.t += dt;
    if (state.mode === 'down') {
      state.wait -= dt;
      state.up = max(0, state.up - dt / 0.9);
      for (const b of birds) strut(b, dt);
      if (state.wait <= 0) launch();
    } else {
      // Up before they go, and down as the first of them comes home.
      const flying = state.t < state.end + 0.4;
      state.up = clamp(state.up + (flying ? dt / 0.8 : -dt / 1.2));
      // Counted as the first bird leaves, not as the pole goes up: it is what the sound is read off.
      if (state.rising && state.t >= LIFT) { state.rising = false; state.flights += 1; }
      let out = 0;
      for (const b of birds) {
        if (state.t < b.go || state.t - dt >= b.home + DOWN) strut(b, dt);
        else { soar(b, state.t, dt); out += 1; }
      }
      if (!out && state.t > state.end) {
        state.mode = 'down';
        state.wait = rng.range(...STAY);
        state.landings += 1;
      }
    }
    drawKeeper(dt);
    drawBirds();
  }
  for (const b of birds) strut(b, 1e-3);
  drawKeeper(1e-3);
  drawBirds();

  return {
    site, group, meshes, birds, state, person, launch, update,
    /** Grown on the CPU by the entrance, like the crane's jib (game/cityentry.js). */
    entryObject: { object: group, x: anchor.x, z: anchor.z, rand: anchor.rand },
  };
}
