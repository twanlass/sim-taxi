import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { unlitMaterial } from '../util/geo.js';
import { BILLBOARD } from './camera.js';
import { createSparkles } from './sparkles.js';
import { laneOpen } from './route.js';
import { sightlineClear } from './sightline.js';
import { cityNetwork } from '../city/roadnet.js';
import { LANE, PITCH, laneOffsetFor } from '../city/grid.js';
import { deckHeightAt } from '../city/river.js';
import { touching } from '../sim/collisions.js';
import { POLICE_FLEET, POLICE_REINFORCEMENTS, airborneHeight, carGeometry, isLaneClosed } from '../sim/traffic.js';

/**
 * The getaway's easter egg (Tyler, 2026-12-26): "you hit a glowing orb/pellet in the road and then cops
 * visibly change and start running away from the taxi for a bit".
 *
 * One orb a getaway, floating in the road a couple of blocks off once the police are on the taxi. Nothing
 * announces it: no tip, no marker, no arrow. Driving through it turns the whole fleet candy pink, bars
 * dark, shaking, and running (`spook` in game/robbery.js, which does the driving). While that lasts the
 * taxi can catch them: any touch throws the cop through the air (game/tumble.js), costs the taxi nothing,
 * pays cash, and takes that car out of the chase.
 *
 * This module owns the orb and the catching. Heat chase only; `?spook=classic` has none of it.
 */

/** Seconds the police run for. */
export const SPOOK_TIME = 8;
/** What each cop caught on one orb pays. Four cars in the fleet, so $50 is the lot. */
export const SPOOK_PAY = [5, 10, 15, 20];
/** Seconds from the police first seeing the taxi to the orb turning up. */
const ORB_WAIT = 2;
/** How far off it is put, in world units, and how far off (and out of frame) it is moved nearer. */
const ORB_NEAR = 1.6 * PITCH;
const ORB_FAR = 3.4 * PITCH;
const ORB_LOST = 5 * PITCH;
/**
 * How near the taxi's middle has to come. The orb floats on the centreline of a street and a lane is
 * 2.25 off it, so driving past in either lane takes it.
 */
const ORB_REACH = 3;
const ORB_R = 0.95;
const ORB_Y = 1.5;
const GROW = 0.45;
/** Daylight at which a scared cop counts as caught: just before the bodies meet, so it is never a bump. */
const CATCH_SLACK = 0.35;

/** A soft disc of light on the road: brightest in the middle, nothing at the rim, added on. */
function glowDisc(radius) {
  const geometry = new THREE.RingGeometry(0.01, radius, 32, 8);
  geometry.rotateX(-Math.PI / 2);
  const colour = new THREE.Color(PALETTE.spookGlow);
  const { position } = geometry.attributes;
  const rgb = new Float32Array(position.count * 3);
  for (let k = 0; k < position.count; k++) {
    const out = Math.min(1, Math.hypot(position.getX(k), position.getZ(k)) / radius);
    const level = 0.55 * (1 - out) ** 2;
    rgb.set([colour.r * level, colour.g * level, colour.b * level], k * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return new THREE.Mesh(geometry, unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
}

/** At most the whole getaway fleet, reinforcements and all. */
const SHELLS = POLICE_FLEET + POLICE_REINFORCEMENTS;

/**
 * The glow a scared cop wears: its own body again, a touch bigger, added on over the pink and put in the
 * bloom. The paint alone read as one more pink car, and the city has some of those.
 */
function glowShells() {
  const geometry = carGeometry({ bumpers: false, wheels: false });
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
  }
  geometry.translate(0, -0.7, 0).scale(1.05, 1.07, 1.1).translate(0, 0.7, 0);
  const mesh = new THREE.InstancedMesh(geometry, unlitMaterial({
    color: PALETTE.spookGlow, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending,
  }), SHELLS);
  mesh.name = 'spook-shells';
  mesh.frustumCulled = false;       // it moves (CLAUDE.md)
  mesh.renderOrder = 2;
  mesh.count = 0;
  return mesh;
}

/**
 * Everywhere the orb could float: the middle of every straight, open block of road the camera can see,
 * off the bridges. On the centreline of an ordinary street, and in the lane where a median is in the way.
 */
export function orbSpots() {
  const net = cityNetwork();
  const spots = [];
  for (const lane of net.lanes) {
    if (lane.degenerate || lane.length < 9 || isLaneClosed(lane.id) || !laneOpen(lane)) continue;
    const a = lane.path.at(lane.length * 0.4);
    const b = lane.path.at(lane.length * 0.6);
    const p = lane.path.at(lane.length / 2);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const fx = (b.x - a.x) / len;
    const fz = (b.z - a.z) / len;
    // Straight down an axis: the curved roads have centrelines of their own.
    if (Math.max(Math.abs(fx), Math.abs(fz)) < 0.999) continue;
    const d = net.dirOfLane(lane);
    const to = net.nodeById.get(lane.to);
    const off = to?.gi === undefined ? Infinity : laneOffsetFor(d, to.gi, to.gj);
    const side = off <= LANE + 1e-6 ? off : 0;
    const x = p.x + fz * side;
    const z = p.z - fx * side;
    if (deckHeightAt(x, z).y > 0.01 || !sightlineClear(x, ORB_Y, z)) continue;
    spots.push({ x, z });
  }
  return spots;
}

/**
 * @param robbery  game/robbery.js: `state`, `spook`, `beat`
 * @param launch   `(car, v, w, opts)`, the tumble's throw
 * @param inShot   `(x, z) => boolean`, could the player be looking at that point
 */
export function createSpook({ scene, taxi, traffic, robbery, launch, rng, inShot = () => false }) {
  const group = new THREE.Group();
  group.name = 'spook-orb';
  const core = new THREE.Mesh(new THREE.SphereGeometry(ORB_R, 24, 16), unlitMaterial({ color: PALETTE.spookOrb }));
  core.name = 'spook-orb-core';
  core.position.y = ORB_Y;
  const glow = glowDisc(3);
  glow.name = 'spook-orb-glow';
  glow.position.y = 0.06;
  const stars = createSparkles({ every: 0.3 });
  stars.mesh.name = 'spook-orb-stars';
  group.add(core, glow, stars.mesh);
  group.visible = false;
  const shells = glowShells();
  scene.add(group, shells);
  const at = new THREE.Matrix4();
  const middle = new THREE.Vector3(0, ORB_Y, 0);

  const state = {
    /** Where the orb is, or null. */
    orb: null,
    /** Has this getaway's been taken? */
    taken: false,
    /** Cops caught on it so far. */
    caught: 0,
    wait: ORB_WAIT,
    t: 0,
    age: 0,
  };
  const listeners = { take: [], catch: [] };
  const tell = (what, event) => { for (const cb of listeners[what]) cb(event); };
  const v = new THREE.Vector3();
  const w = new THREE.Vector3();

  /** Ahead of the taxi if it can be, two or three blocks off. Null if nowhere will do. */
  function pick() {
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    let best = null;
    for (const spot of orbSpots()) {
      const dx = spot.x - taxi.x;
      const dz = spot.z - taxi.z;
      const d = Math.hypot(dx, dz);
      if (d < ORB_NEAR || d > ORB_FAR) continue;
      const score = (dx * fx + dz * fz) / d + rng.next() * 0.7;
      if (!best || score > best.score) best = { ...spot, score };
    }
    return best;
  }

  function put(spot) {
    state.orb = spot ? { x: spot.x, z: spot.z } : null;
    state.age = 0;
    group.visible = Boolean(spot);
    if (spot) group.position.set(spot.x, 0, spot.z);
  }

  function pose(dt) {
    state.t += dt;
    state.age += dt;
    const k = Math.min(1, state.age / GROW);
    // In with a little overshoot, then a slow breath.
    const grown = 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
    const breath = 1 + 0.13 * Math.sin(state.t * 5);
    group.scale.setScalar(Math.max(0.001, grown));
    core.scale.setScalar(breath);
    glow.scale.setScalar(breath * breath);
    middle.y = core.position.y = ORB_Y + 0.18 * Math.sin(state.t * 2.4);
    stars.update(dt, { at: middle, radius: ORB_R * 1.3, face: BILLBOARD, size: 1.9 });
  }

  function take() {
    const { x, z } = state.orb;
    put(null);
    state.taken = true;
    state.caught = 0;
    tell('take', { x, z, cops: robbery.spook(SPOOK_TIME) });
  }

  /** Thrown the way the taxi was going, out to the side it was met on, end over end. */
  function toss(cop) {
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    const side = Math.sign((cop.x - taxi.x) * -fz + (cop.z - taxi.z) * fx) || 1;
    const on = Math.min(20, 7 + Math.max(0, taxi.v) * 0.45);
    v.set(fx * on - fz * side * 7, 11, fz * on + fx * side * 7);
    w.set(v.z * 0.55, -side * 3, -v.x * 0.55);
    launch(cop, v, w, { stun: 2 });
  }

  /** On every cop still painted scared, off the pose traffic drew it in this frame. */
  function glowCops() {
    let n = 0;
    for (const cop of traffic.policeCars) {
      if (!cop.scared || cop.crashed || n >= SHELLS) continue;
      traffic.mesh.getMatrixAt(cop.instanceIndex, at);
      at.elements[3] = 0;           // the ink's police mark (game/inkclass.js)
      shells.setMatrixAt(n++, at);
    }
    shells.count = n;
    if (n) shells.instanceMatrix.needsUpdate = true;
  }

  function catchCops() {
    if (taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.8) return;
    for (const cop of traffic.policeCars) {
      if (!cop.spooked || cop.crashed) continue;
      // One the boxing glove got to first counts, and is in the air already.
      if (!cop.gloved) {
        if (!touching(taxi, cop, CATCH_SLACK)) continue;
        toss(cop);
      }
      if (!robbery.beat(cop)) continue;
      const pay = SPOOK_PAY[Math.min(state.caught, SPOOK_PAY.length - 1)];
      state.caught += 1;
      tell('catch', { cop, pay, count: state.caught, x: (taxi.x + cop.x) / 2, z: (taxi.z + cop.z) / 2 });
    }
  }

  function update(dt) {
    const chase = robbery.state;
    if (!chase.active || !chase.heatChase) {
      if (state.orb || state.taken || state.wait !== ORB_WAIT) reset();
      return;
    }
    if (chase.spook > 0) catchCops();
    glowCops();
    if (state.taken || !chase.alarmed || !chase.spotted) return;
    if (!state.orb) {
      state.wait -= dt;
      if (state.wait <= 0) put(pick());
      return;
    }
    pose(dt);
    const d = Math.hypot(taxi.x - state.orb.x, taxi.z - state.orb.z);
    if (d < ORB_REACH && !taxi.crashed && !taxi.staged && airborneHeight(taxi) < 1.5) take();
    // Left behind: somewhere ahead again, so a getaway that went the other way still has one.
    else if (d > ORB_LOST && !inShot(state.orb.x, state.orb.z)) put(pick());
  }

  function reset() {
    put(null);
    shells.count = 0;
    state.taken = false;
    state.caught = 0;
    state.wait = ORB_WAIT;
  }

  return {
    state,
    group,
    update,
    reset,
    /** 'take' ({ x, z, cops }) and 'catch' ({ cop, pay, count, x, z }). */
    listen: (what, cb) => { listeners[what].push(cb); },
    /** The tools: put it here now, or wherever it would go. */
    put: (at = pick()) => { state.taken = false; put(at); },
    /** For the bloom (main.js). */
    emissiveMeshes: [{ mesh: core, kind: 'crystal' }, { mesh: shells, kind: 'ring' }],
  };
}
